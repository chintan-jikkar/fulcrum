"""JWT verification, production start-up checks and CORS (CLAUDE.md §7; D-055, D-058).

Tokens are signed here with throwaway keys; only the JWKS download is faked.
"""

import base64
import hmac
import http.client
import json
import os
import subprocess
import sys
import time
import uuid
from collections.abc import Iterator
from pathlib import Path
from typing import Any

import jwt
import pytest
from cryptography.hazmat.primitives import serialization
from cryptography.hazmat.primitives.asymmetric import ec, ed25519, rsa
from fastapi.routing import APIRoute
from fastapi.testclient import TestClient
from sqlalchemy import Engine, text

from app import auth
from app.config import settings
from app.main import app
from tests.test_idempotency import client_for

ISSUER, AUDIENCE = "https://auth.example/v1", "authenticated"
ES, OTHER = (ec.generate_private_key(ec.SECP256R1()) for _ in range(2))
RSA = rsa.generate_private_key(65537, 2048)
ED = ed25519.Ed25519PrivateKey.generate()


def jwk(key: Any, alg: str, kid: str) -> dict[str, Any]:
    out: dict[str, Any] = jwt.get_algorithm_by_name(alg).to_jwk(key.public_key(), as_dict=True)
    return {**out, "kid": kid, "alg": alg}


class Provider:
    def __init__(self) -> None:
        self.keys = [jwk(ES, "ES256", "es"), jwk(RSA, "RS256", "rs"), jwk(ED, "EdDSA", "ed")]
        self.down = False
        self.fetches = 0

    def download(self) -> bytes:
        self.fetches += 1
        if self.down:
            raise OSError("unreachable")
        return json.dumps({"keys": self.keys}).encode()


@pytest.fixture
def provider(monkeypatch: pytest.MonkeyPatch) -> Provider:
    p = Provider()
    monkeypatch.setattr(settings, "dev_auth_sub", None)
    monkeypatch.setattr(settings, "auth_issuer", ISSUER)
    monkeypatch.setattr(settings, "auth_audience", AUDIENCE)
    monkeypatch.setattr(settings, "auth_jwks_url", f"https://auth.example/{uuid.uuid4()}")
    monkeypatch.setattr(auth.SigningKeys, "_download", lambda self: p.download())
    return p


@pytest.fixture
def real(engine: Engine, provider: Provider) -> Iterator[TestClient]:
    with client_for(engine, fake_auth=False) as c:
        yield c


def token(key: Any = ES, alg: str = "ES256", kid: str | None = "es", **claims: Any) -> str:
    body = {"iss": ISSUER, "aud": AUDIENCE, "sub": f"t|{uuid.uuid4()}", "exp": time.time() + 600}
    body |= claims
    body = {k: v for k, v in body.items() if v is not None}
    return jwt.encode(body, key, algorithm=alg, headers={"kid": kid} if kid else None)


def b64(raw: bytes) -> str:
    return base64.urlsafe_b64encode(raw).rstrip(b"=").decode()


def status(c: TestClient, tok: str) -> int:
    code: int = c.get("/me", headers={"Authorization": f"Bearer {tok}"}).status_code
    return code


def users(engine: Engine) -> int:
    with engine.connect() as c:
        return int(c.execute(text("SELECT count(*) FROM users")).scalar_one())


def test_valid_tokens_sign_in_and_the_sub_picks_the_user(real: TestClient) -> None:
    for key, alg, kid in ((ES, "ES256", "es"), (RSA, "RS256", "rs"), (ED, "EdDSA", "ed")):
        assert status(real, token(key, alg, kid)) == 200, alg

    a, b = ({"Authorization": f"Bearer {token(sub=str(uuid.uuid4()))}"} for _ in range(2))
    real.post("/me", json={"display_name": "Alex"}, headers={**a, "Idempotency-Key": "k"})
    assert real.get("/me", headers=a).json()["display_name"] == "Alex"
    assert real.get("/me", headers=b).json()["display_name"] == "You"


def test_name_and_email_claims_are_not_copied(real: TestClient) -> None:
    tok = token(name="Mallory", email="m@example.com", user_metadata={"full_name": "Mallory"})
    me = real.get("/me", headers={"Authorization": f"Bearer {tok}"}).json()
    assert me["display_name"] == "You"


def test_bad_tokens_are_401_with_one_message_and_write_nothing(
    real: TestClient, engine: Engine
) -> None:
    good = token()
    head, body, sig = good.split(".")
    # By hand: PyJWT refuses to sign with a public key, an attacker's tool does not.
    public_pem = ES.public_key().public_bytes(
        serialization.Encoding.PEM, serialization.PublicFormat.SubjectPublicKeyInfo
    )
    hs_head = b64(json.dumps({"alg": "HS256", "typ": "JWT", "kid": "es"}).encode())
    hs_sig = b64(hmac.digest(public_pem, f"{hs_head}.{body}".encode(), "sha256"))
    list_head = b64(json.dumps({"alg": "ES256", "typ": "JWT", "kid": ["es"]}).encode())
    bad = {
        "wrong key": token(OTHER),
        "kid of another key": token(ES, kid="rs"),
        "unknown kid": token(kid="nope"),
        "no kid": token(kid=None),
        "hs256 signed with the public key": f"{hs_head}.{body}.{hs_sig}",
        "kid that is a list": f"{list_head}.{body}.{sig}",
        "alg none": token(None, "none"),
        "other rsa hash": token(RSA, "RS512", "rs"),
        "expired": token(exp=time.time() - 60),
        "no exp": token(exp=None),
        "wrong issuer": token(iss="https://evil.example"),
        "no issuer": token(iss=None),
        "wrong audience": token(aud="anon"),
        "no audience": token(aud=None),
        "no sub": token(sub=None),
        "empty sub": token(sub=""),
        "blank sub": token(sub="  "),
        "not yet valid": token(nbf=time.time() + 600),
        "swapped payload": ".".join([head, token().split(".")[1], sig]),
        "no signature": f"{head}.{body}.",
        "garbage": "abc",
        "empty": "",
    }
    before = users(engine)
    for name, tok in bad.items():
        r = real.get("/me", headers={"Authorization": f"Bearer {tok}"})
        assert (r.status_code, r.json()) == (401, {"detail": "not signed in"}), name
    assert real.get("/me", headers={"Authorization": f"Basic {good}"}).status_code == 401
    assert real.get("/me").headers["WWW-Authenticate"] == "Bearer"
    assert users(engine) == before


def test_keys_are_cached_and_unknown_kids_cannot_flood_the_provider(
    real: TestClient, provider: Provider
) -> None:
    for _ in range(3):
        assert status(real, token()) == 200
    for i in range(5):
        assert status(real, token(kid=f"made-up-{i}")) == 401
    assert provider.fetches == 1


def test_a_rotated_key_is_picked_up(
    real: TestClient, provider: Provider, monkeypatch: pytest.MonkeyPatch
) -> None:
    assert status(real, token()) == 200
    provider.keys = [jwk(OTHER, "ES256", "new")]
    monkeypatch.setattr(auth.SigningKeys, "RETRY", 0.0)

    assert status(real, token(OTHER, kid="new")) == 200
    assert status(real, token()) == 401  # the retired key stops working


def test_provider_outage_is_503_never_a_pass(
    real: TestClient, provider: Provider, monkeypatch: pytest.MonkeyPatch
) -> None:
    provider.down = True
    assert status(real, token()) == 503
    assert status(real, token()) == 503  # still 503, without asking again at once
    assert provider.fetches == 1

    monkeypatch.setattr(auth.SigningKeys, "RETRY", 0.0)
    provider.down = False
    assert status(real, token()) == 200
    provider.down = True
    assert status(real, token()) == 200  # the cached key is still good
    monkeypatch.setattr(auth.SigningKeys, "TTL", 0.0)
    assert status(real, token()) == 503  # and is not used past its time


def test_every_route_but_the_public_ones_needs_a_token(real: TestClient) -> None:
    public = {"/health", "/brands/{key}/logo"}
    docs = {"/openapi.json", "/docs", "/docs/oauth2-redirect", "/redoc"}  # off in production
    checked = set()
    for path, operations in app.openapi()["paths"].items():
        for method in operations:
            if path in public:
                continue
            url = path
            while "{" in url:
                url = f"{url[: url.index('{')]}{uuid.uuid4()}{url[url.index('}') + 1 :]}"
            r = real.request(method, url)
            assert r.status_code == 401, f"{method} {path} gave {r.status_code}"
            checked.add(path)
    assert len(checked) > 20
    # Nothing hides from the walk by leaving itself out of the schema.
    for route in app.routes:
        if isinstance(route, APIRoute):
            assert route.include_in_schema, route.path
        elif hasattr(route, "path"):
            assert route.path in docs, route.path


# --- Start-up: settings are read once per process, so each case is its own process -----------

PROD = {
    "ENVIRONMENT": "production",
    "AUTH_ISSUER": ISSUER,
    "AUTH_AUDIENCE": AUDIENCE,
    "AUTH_JWKS_URL": "https://auth.example/jwks.json",
    "SUPABASE_SECRET_KEY": "sb_secret_hunter2",
}
PROBE = """
from fastapi.testclient import TestClient
from app.main import app
c = TestClient(app)
print([c.get(p).status_code for p in ("/health", "/docs", "/redoc", "/openapi.json", "/me")])
def allowed(origin):
    h = c.options("/me", headers={"Origin": origin, "Access-Control-Request-Method": "GET"}).headers
    return h.get("access-control-allow-origin"), h.get("access-control-allow-credentials")
print(allowed("https://app.example"), allowed("https://evil.example"))
"""


def start(**env: str) -> subprocess.CompletedProcess[str]:
    drop = {"DEV_AUTH_SUB", "ENVIRONMENT", "CORS_ORIGINS"} | {k for k in PROD}
    base = {k: v for k, v in os.environ.items() if k not in drop}
    return subprocess.run(
        [sys.executable, "-c", PROBE],
        cwd=Path(__file__).resolve().parents[1],
        env=base | env,
        capture_output=True,
        text=True,
    )


def test_production_hides_the_docs_and_allows_only_listed_origins() -> None:
    r = start(**PROD, CORS_ORIGINS="https://app.example, https://b.example")
    assert r.returncode == 0, r.stderr
    assert r.stdout.splitlines() == [
        "[200, 404, 404, 404, 401]",
        "('https://app.example', None) (None, None)",
    ]


@pytest.mark.parametrize(
    ("change", "message"),
    [
        ({"DEV_AUTH_SUB": "dev-owner"}, "DEV_AUTH_SUB"),
        ({"AUTH_ISSUER": ""}, "AUTH_ISSUER"),
        ({"SUPABASE_SECRET_KEY": ""}, "SUPABASE_SECRET_KEY"),
        ({"AUTH_JWKS_URL": "http://auth.example/jwks.json"}, "https"),
        ({"CORS_ORIGINS": "*"}, "CORS_ORIGINS"),
        ({"ENVIRONMENT": "prod"}, "environment"),
    ],
)
def test_an_unsafe_configuration_refuses_to_start(change: dict[str, str], message: str) -> None:
    r = start(**{**PROD, "DATABASE_URL": "postgresql+psycopg://u:hunter2@db/x", **change})
    assert r.returncode != 0
    assert message in r.stderr
    assert "hunter2" not in r.stderr


@pytest.mark.parametrize(
    ("url", "ok"),
    [
        ("postgresql+psycopg://u:p@localhost/x", True),
        ("postgresql+psycopg://u:p@db.example.com/x", False),
        ("postgresql+psycopg://u:p@localhost/x?host=db.example.com", False),
    ],
)
def test_the_dev_user_needs_a_local_database_even_outside_production(url: str, ok: bool) -> None:
    r = start(DEV_AUTH_SUB="dev-owner", DATABASE_URL=url)
    assert ("DEV_AUTH_SUB works only" not in r.stderr) is ok, r.stderr


def test_a_malformed_provider_reply_is_an_outage(
    provider: Provider, monkeypatch: pytest.MonkeyPatch
) -> None:
    def garbage(*_: object) -> bytes:
        raise http.client.BadStatusLine("x")

    monkeypatch.setattr(auth.SigningKeys, "_download", garbage)
    with pytest.raises(auth.ProviderDown):
        auth.SigningKeys("https://auth.example").get("es")


def test_migrations_take_a_url_encoded_password_and_never_print_it() -> None:
    r = subprocess.run(
        [sys.executable, "-m", "alembic", "current"],
        cwd=Path(__file__).resolve().parents[1],
        env=os.environ | {"DATABASE_URL": "postgresql+psycopg://u:hunter2%40x@127.0.0.1:1/x"},
        capture_output=True,
        text=True,
    )
    assert "OperationalError" in r.stderr  # got as far as connecting
    assert "hunter2" not in r.stderr + r.stdout

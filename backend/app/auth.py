"""Who is calling (CLAUDE.md §7). The provider handles sign-in; this only verifies its JWT.

Nothing here is specific to one provider: any that signs with an asymmetric key and publishes a
JWKS works. A token that fails any check is 401 with one fixed message. When the provider's keys
cannot be fetched the answer is 503: an outage never lets anyone in.
"""

import http.client
import json
import threading
import time
import urllib.request
import uuid
from functools import cache
from typing import Annotated

import jwt
from fastapi import Depends, HTTPException
from fastapi.security import HTTPAuthorizationCredentials, HTTPBearer
from sqlalchemy import Engine
from sqlalchemy.orm import Session

from app.config import APP_SLUG, settings
from app.db import get_engine
from app.models.ledger import AccountDeletion
from app.services.users import provision_user

# Asymmetric only. HS256 would let anyone holding the public key sign tokens; "none" needs no key.
ALGORITHMS = ["ES256", "RS256", "EdDSA"]
LEEWAY = 10  # seconds of clock difference with the provider


class ProviderDown(Exception):
    """The signing keys could not be fetched."""


class SigningKeys:
    """The provider's public keys by `kid`, cached for TTL.

    An unknown kid refetches, because the provider may have rotated its keys, but at most once per
    RETRY, so made-up kids cannot turn this API into traffic against the provider.
    """

    TTL = 600.0
    RETRY = 10.0

    def __init__(self, url: str) -> None:
        self.url = url
        self._lock = threading.Lock()
        self._keys: dict[str, jwt.PyJWK] = {}
        self._fetched = self._tried = float("-inf")

    def _download(self) -> bytes:
        request = urllib.request.Request(self.url, headers={"User-Agent": f"{APP_SLUG}-api"})
        with urllib.request.urlopen(request, timeout=5) as r:  # noqa: S310 (configured URL)
            body: bytes = r.read(1_000_000)
            return body

    def _refresh(self) -> None:
        self._tried = time.monotonic()
        try:
            found = json.loads(self._download())["keys"]
            keys = {}
            for data in found:
                try:
                    key = jwt.PyJWK(data)
                except jwt.PyJWTError:
                    continue  # a key type this API does not use
                if key.key_id and key.algorithm_name in ALGORITHMS:
                    keys[key.key_id] = key
        except (
            OSError,
            http.client.HTTPException,
            ValueError,
            KeyError,
            TypeError,
            AttributeError,
        ) as e:
            raise ProviderDown from e
        self._keys, self._fetched = keys, self._tried

    def get(self, kid: str) -> jwt.PyJWK | None:
        """The key, or None if the provider has no such key."""
        keys = self._keys
        if kid in keys and time.monotonic() - self._fetched < self.TTL:
            return keys[kid]
        with self._lock:
            now = time.monotonic()
            fresh = now - self._fetched < self.TTL
            if not (fresh and kid in self._keys):
                if now - self._tried >= self.RETRY:
                    self._refresh()
                elif not fresh or self._tried != self._fetched:
                    raise ProviderDown  # the last fetch failed moments ago
            return self._keys.get(kid)


@cache
def signing_keys(url: str) -> SigningKeys:
    return SigningKeys(url)


def verify(token: str) -> str:
    """The `sub` of a valid token. Raises InvalidTokenError or ProviderDown."""
    if not (settings.auth_issuer and settings.auth_audience and settings.auth_jwks_url):
        raise jwt.InvalidTokenError("no auth provider is configured")
    header = jwt.get_unverified_header(token)
    kid = header.get("kid")
    # Checked before the key lookup, so a token that can never pass costs no fetch.
    if header.get("alg") not in ALGORITHMS or not kid:
        raise jwt.InvalidTokenError("algorithm or key id")
    key = signing_keys(settings.auth_jwks_url).get(kid)
    if key is None:
        raise jwt.InvalidTokenError("unknown key id")
    claims = jwt.decode(
        token,
        key,
        algorithms=[key.algorithm_name],  # the key decides, not the token
        issuer=settings.auth_issuer,
        audience=settings.auth_audience,
        leeway=LEEWAY,
        options={"require": ["exp", "iss", "aud", "sub"]},
    )
    sub: str = claims["sub"]
    if not sub.strip():
        raise jwt.InvalidTokenError("empty sub")
    return sub


Bearer = Annotated[HTTPAuthorizationCredentials | None, Depends(HTTPBearer(auto_error=False))]


def current_sub(bearer: Bearer) -> str:
    """The provider's id for the caller. DEV_AUTH_SUB (D-058) stands in for it locally."""
    if settings.dev_auth_sub is not None:
        return settings.dev_auth_sub
    try:
        if bearer is None:
            raise jwt.InvalidTokenError("no token")
        return verify(bearer.credentials)
    except ProviderDown:
        raise HTTPException(503, "sign-in is temporarily unavailable") from None
    except (jwt.PyJWTError, ValueError):
        raise HTTPException(401, "not signed in", {"WWW-Authenticate": "Bearer"}) from None


def current_user_id(
    sub: Annotated[str, Depends(current_sub)], engine: Annotated[Engine, Depends(get_engine)]
) -> uuid.UUID:
    """The caller's user id. Every route that touches a tenant's data depends on this.

    The name is a placeholder the user edits (POST /me): nothing else in the token is trusted.

    A deleted account answers 410 while its old token lasts, instead of quietly starting an empty
    one. The check comes after provisioning, which waits for a deletion in progress.
    """
    with Session(engine) as s:
        user_id = provision_user(s, sub, "You", "America/New_York").id
        if s.get(AccountDeletion, sub) is not None:
            raise HTTPException(410, "this account was deleted")
        s.commit()
        return user_id

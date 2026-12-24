"""Deleting a login at the auth provider, so account deletion is complete (App Store 5.1.1(v)).

This is the one provider-specific piece: Supabase's admin API. Another provider (O-1) replaces
`delete_identity` and its secret, nothing else.
"""

import http.client
import json
import logging
import urllib.error
import urllib.parse
import urllib.request

from app.config import APP_SLUG, settings

log = logging.getLogger(__name__)


class IdentityNotDeleted(Exception):
    """The login may still exist. Safe to try again."""


def _send(url: str, headers: dict[str, str]) -> tuple[int, bytes]:
    """One DELETE: (status, body). The tests replace this. urllib never redirects a DELETE, so
    the secret goes to the configured host only."""
    request = urllib.request.Request(
        url, method="DELETE", headers={"User-Agent": f"{APP_SLUG}-api", **headers}
    )
    try:
        with urllib.request.urlopen(request, timeout=10) as r:  # noqa: S310 (configured URL)
            return r.status, r.read(10_000)
    except urllib.error.HTTPError as e:
        return e.code, e.read(10_000)


def delete_identity(sub: str) -> None:
    """Delete the login, or raise IdentityNotDeleted. Already gone counts as deleted."""
    secret = settings.supabase_secret_key
    if settings.auth_issuer is None or secret is None:
        log.error("login not deleted: AUTH_ISSUER or SUPABASE_SECRET_KEY is not set")
        raise IdentityNotDeleted
    key = secret.get_secret_value()
    headers = {"apikey": key}
    if not key.startswith("sb_secret_"):  # the older service_role key is a JWT and goes in both
        headers["Authorization"] = f"Bearer {key}"
    # Supabase's issuer is also its auth API's base URL.
    url = f"{settings.auth_issuer.rstrip('/')}/admin/users/{urllib.parse.quote(sub, safe='')}"
    try:
        status, body = _send(url, headers)
    except (OSError, http.client.HTTPException) as e:
        log.error("login not deleted: provider unreachable (%s)", type(e).__name__)
        raise IdentityNotDeleted from e
    if status in (200, 204):
        return
    # A bare 404 could be a wrong URL, so only the provider saying "no such user" counts.
    if status == 404 and _error_code(body) == "user_not_found":
        return
    log.error("login not deleted: provider answered %s", status)
    raise IdentityNotDeleted


def _error_code(body: bytes) -> object:
    try:
        data = json.loads(body)
    except ValueError:
        return None
    return data.get("error_code") if isinstance(data, dict) else None

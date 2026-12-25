import re
from pathlib import Path
from typing import Annotated, Literal, Self

from pydantic import SecretStr, field_validator, model_validator
from pydantic_settings import BaseSettings, NoDecode, SettingsConfigDict
from sqlalchemy import make_url

# The product name (docs/RUNBOOK.md, "Renaming the app"). The slug goes in file names and headers.
APP_NAME = "Fulcrum"
APP_SLUG = re.sub(r"[^a-z0-9]+", "-", APP_NAME.lower())


class Settings(BaseSettings):
    # Values come from the environment, or from backend/.env (git-ignored) for local secrets.
    # hide_input_in_errors: a bad setting must not print the others, secrets included.
    model_config = SettingsConfigDict(
        extra="ignore",
        env_file=Path(__file__).resolve().parents[1] / ".env",
        hide_input_in_errors=True,
    )

    # "production" turns on the checks in `_safe_for_production`. Every deployed API sets it.
    environment: Literal["development", "production"] = "development"

    # Default matches docker-compose.yml's local-only database. Real deployments set DATABASE_URL.
    database_url: str = "postgresql+psycopg://fulcrum:fulcrum@localhost:5432/fulcrum"

    # The auth provider (O-1), whose JWTs the API verifies. For Supabase Auth:
    #   AUTH_ISSUER    https://<project>.supabase.co/auth/v1
    #   AUTH_AUDIENCE  authenticated
    #   AUTH_JWKS_URL  https://<project>.supabase.co/auth/v1/.well-known/jwks.json
    auth_issuer: str | None = None
    auth_audience: str | None = None
    auth_jwks_url: str | None = None

    # Deletes a user's login when they delete their account (app/identity.py). Full admin rights
    # over the provider project: server only, never in the app or the repo.
    supabase_secret_key: SecretStr | None = None

    # Browser origins allowed to call the API (§7), comma separated. Native apps need none.
    cors_origins: Annotated[list[str], NoDecode] = []

    # Local development only (D-058): every request is this user, with no token. Never set
    # DEV_AUTH_SUB on a deployed API.
    dev_auth_sub: str | None = None

    # Brand logos (D-067). The secret key (sk_...) stays on the server; without it the web
    # shows brand-colour tiles. Stored logos go in logo_dir, which is never committed.
    logo_dev_secret_key: str | None = None
    logo_dir: Path = Path(__file__).resolve().parents[1] / ".logos"

    @field_validator("cors_origins", mode="before")
    @classmethod
    def _split_origins(cls, value: object) -> object:
        if isinstance(value, str):
            return [o.strip() for o in value.split(",") if o.strip()]
        return value

    @field_validator("cors_origins")
    @classmethod
    def _exact_origins(cls, value: list[str]) -> list[str]:
        for origin in value:
            scheme, _, host = origin.partition("://")
            if scheme not in ("http", "https") or not host or set(host) & set("*/?#@"):
                raise ValueError("CORS_ORIGINS takes exact origins like https://example.com")
        return value

    @model_validator(mode="after")
    def _safe_for_production(self) -> Self:
        """A production process that could serve data without real sign-in must not start."""
        if self.dev_auth_sub is not None:
            # Whatever ENVIRONMENT says, or forgets to say: no sign-in only on this machine's data.
            db = make_url(self.database_url)
            hosts = {db.host, db.query.get("host")} - {None}
            if not hosts <= {"localhost", "127.0.0.1", "::1"}:
                raise ValueError("DEV_AUTH_SUB works only with a database on localhost")
        if self.environment != "production":
            return self
        if self.dev_auth_sub is not None:
            raise ValueError("DEV_AUTH_SUB must not be set in production")
        if not (self.auth_issuer and self.auth_audience and self.auth_jwks_url):
            raise ValueError("production needs AUTH_ISSUER, AUTH_AUDIENCE and AUTH_JWKS_URL")
        if not (self.supabase_secret_key and self.supabase_secret_key.get_secret_value()):
            raise ValueError("production needs SUPABASE_SECRET_KEY, or logins cannot be deleted")
        for url in (self.auth_issuer, self.auth_jwks_url, *self.cors_origins):
            if not url.startswith("https://"):
                raise ValueError("production needs https:// auth URLs and CORS origins")
        return self


settings = Settings()

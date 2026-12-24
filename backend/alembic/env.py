from logging.config import fileConfig

from alembic import context
from sqlalchemy import engine_from_config, pool

import app.models.ledger  # noqa: F401  (registers the models on Base.metadata)
from app.config import settings
from app.db import Base

config = context.config
if config.config_file_name is not None:
    fileConfig(config.config_file_name)

# Tests point alembic at a throwaway database by setting sqlalchemy.url; otherwise use DATABASE_URL.
if not config.get_main_option("sqlalchemy.url"):
    # % starts an interpolation here, and a URL-encoded password has them. Unescaped, the error
    # would print the password into the deploy log.
    config.set_main_option("sqlalchemy.url", settings.database_url.replace("%", "%%"))

# Models register themselves on Base.metadata when imported (above). Migrations are written
# and reviewed by hand; never trust autogenerate blindly.
target_metadata = Base.metadata


# Online only: migrations always run against a live database, never as generated SQL scripts.
connectable = engine_from_config(
    config.get_section(config.config_ini_section, {}),
    prefix="sqlalchemy.",
    poolclass=pool.NullPool,
)
with connectable.connect() as connection:
    context.configure(connection=connection, target_metadata=target_metadata)
    with context.begin_transaction():
        context.run_migrations()

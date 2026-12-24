FROM python:3.12-slim

RUN pip install --no-cache-dir uv==0.11.23
WORKDIR /app

COPY pyproject.toml uv.lock ./
RUN uv sync --frozen --no-dev
ENV PATH="/app/.venv/bin:$PATH"

COPY . .

# Not root. The logo cache (D-067) is the only thing the API writes.
RUN useradd --system app && install -d -o app .logos
USER app

# Only the API, connecting as parity_api. Migrations are a separate step run with the owner's
# DATABASE_URL: `alembic upgrade head` (docs/RUNBOOK.md).
CMD ["uvicorn", "app.main:app", "--host", "0.0.0.0", "--port", "8000"]

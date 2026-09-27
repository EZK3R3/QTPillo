# syntax=docker/dockerfile:1.7
# API de custodia (services/api, FastAPI) con el entorno exacto de uv.lock (sin dependencias de desarrollo).
# La configuración llega por variables de entorno (services/api/README.md, .env.example) y la clave privada de firma
# como archivo montado en QTPILLO_FIRMA_PRIVADA_PATH; nada de eso entra en la imagen. Contexto: raíz del monorepo.

FROM python:3.13-slim-bookworm
COPY --from=ghcr.io/astral-sh/uv:0.12.12 /uv /uvx /bin/
ENV PYTHONUNBUFFERED=1 PYTHONDONTWRITEBYTECODE=1 \
    UV_COMPILE_BYTECODE=1 UV_LINK_MODE=copy UV_PYTHON_DOWNLOADS=never \
    UV_PROJECT_ENVIRONMENT=/app/.venv PATH=/app/.venv/bin:$PATH
WORKDIR /app

# uv valida el workspace completo: todos los pyproject.toml de sus miembros, con el lock.
COPY pyproject.toml uv.lock ./
COPY services/api/pyproject.toml services/api/
COPY services/worker/pyproject.toml services/worker/
COPY services/mcp/pyproject.toml services/mcp/
COPY services/sim-externo/pyproject.toml services/sim-externo/
COPY services/simulador/pyproject.toml services/simulador/
COPY packages/contracts/generated/py/pyproject.toml packages/contracts/generated/py/
COPY packages/pixelguard/pyproject.toml packages/pixelguard/
COPY packages/clasificador/pyproject.toml packages/clasificador/
COPY packages/dominio/pyproject.toml packages/dominio/
COPY packages/adaptadores/pyproject.toml packages/adaptadores/
RUN --mount=type=cache,id=qtpillo-uv,target=/root/.cache/uv \
    uv sync --frozen --no-dev --package qtpillo-api --no-install-workspace

COPY packages packages
COPY services/api services/api
RUN --mount=type=cache,id=qtpillo-uv,target=/root/.cache/uv \
    uv sync --frozen --no-dev --package qtpillo-api

RUN useradd --uid 10001 --create-home --shell /usr/sbin/nologin qtpillo
USER qtpillo
EXPOSE 8000
HEALTHCHECK --interval=30s --timeout=5s --start-period=20s --retries=3 \
  CMD python -c "import urllib.request,sys; sys.exit(0 if urllib.request.urlopen('http://127.0.0.1:8000/v1/salud', timeout=4).status == 200 else 1)"
# Detrás del proxy TLS de Dokploy (Traefik): confía en X-Forwarded-* del proxy de la red interna.
CMD ["uvicorn", "--app-dir", "services/api/src", "qtpillo_api.composicion:crear_app_desde_entorno", "--factory", \
     "--host", "0.0.0.0", "--port", "8000", "--proxy-headers", "--forwarded-allow-ips", "*", "--no-server-header"]

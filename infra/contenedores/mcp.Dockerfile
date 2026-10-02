# syntax=docker/dockerfile:1.7
# Servidor MCP de QTPillo (services/mcp, FastMCP) en transporte HTTP streamable, publicado solo detrás del proxy TLS
# de Dokploy. Misma base que la API: entorno exacto de uv.lock sin dependencias de desarrollo; configuración por
# variables de entorno (services/mcp/README.md) y clave de firma montada. Contexto: raíz del monorepo.

FROM python:3.13-slim-bookworm
COPY --from=ghcr.io/astral-sh/uv:0.12.12 /uv /uvx /bin/
# FORWARDED_ALLOW_IPS: solo Traefik (red overlay dokploy-network, 10.0.1.0/24) puede fijar la IP del cliente con
# X-Forwarded-For; es la IP de la auditoría y del límite por IP. Otra red de proxy se declara en el despliegue.
ENV PYTHONUNBUFFERED=1 PYTHONDONTWRITEBYTECODE=1 \
    UV_COMPILE_BYTECODE=1 UV_LINK_MODE=copy UV_PYTHON_DOWNLOADS=never \
    UV_PROJECT_ENVIRONMENT=/app/.venv PATH=/app/.venv/bin:$PATH \
    QTPILLO_MCP_TRANSPORTE=http QTPILLO_MCP_HOST=0.0.0.0 QTPILLO_MCP_PORT=8100 \
    FORWARDED_ALLOW_IPS=10.0.1.0/24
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
    uv sync --frozen --no-dev --package qtpillo-mcp --no-install-workspace

COPY packages packages
COPY services/mcp services/mcp
RUN --mount=type=cache,id=qtpillo-uv,target=/root/.cache/uv \
    uv sync --frozen --no-dev --package qtpillo-mcp

RUN useradd --uid 10001 --create-home --shell /usr/sbin/nologin qtpillo
USER qtpillo
EXPOSE 8100
HEALTHCHECK --interval=30s --timeout=5s --start-period=20s --retries=3 \
  CMD python -c "import urllib.request,sys; sys.exit(0 if urllib.request.urlopen('http://127.0.0.1:8100/salud', timeout=4).status == 200 else 1)"
CMD ["python", "-m", "qtpillo_mcp"]

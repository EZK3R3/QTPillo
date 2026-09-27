# syntax=docker/dockerfile:1.7
# Worker de análisis de QTPillo (services/worker): toma corridas de la cola `analisis` y ejecuta PixelGuard, la
# redacción NeuralMask/EgoBlur y NeuroCNT. Dos entornos en la misma imagen:
#   - el del workspace (Python 3.13, uv.lock exacto, torch 2.8.0);
#   - el runtime aislado de EgoBlur (Python 3.12, runtime-egoblur/requirements.linux-cpu.lock con hashes), que el
#     worker invoca como proceso y nunca importa.
# Los pesos (DINOv2, par JIT de EgoBlur y su manifiesto operativo) se montan en /modelos en tiempo de ejecución; los
# secretos llegan por variables de entorno. Nada de eso entra en la imagen. Contexto: raíz del monorepo.

FROM python:3.13-slim-bookworm
COPY --from=ghcr.io/astral-sh/uv:0.12.12 /uv /uvx /bin/
ENV PYTHONUNBUFFERED=1 PYTHONDONTWRITEBYTECODE=1 \
    UV_COMPILE_BYTECODE=1 UV_LINK_MODE=copy UV_PYTHON_INSTALL_DIR=/opt/uv-python \
    UV_PROJECT_ENVIRONMENT=/app/.venv PATH=/app/.venv/bin:$PATH \
    HF_HOME=/tmp/huggingface \
    EGOBLUR_RUNTIME_DIR=/app/services/worker/runtime-egoblur \
    EGOBLUR_RUNTIME_PYTHON=/opt/egoblur/.venv/bin/python
WORKDIR /app

# Runtime aislado de EgoBlur primero: cambia menos que el código del worker.
COPY services/worker/runtime-egoblur services/worker/runtime-egoblur
RUN --mount=type=cache,id=qtpillo-uv,target=/root/.cache/uv \
    uv python install 3.12 \
 && EGOBLUR_RUNTIME_VENV=/opt/egoblur/.venv PYTHON312="$(uv python find 3.12)" \
    bash services/worker/runtime-egoblur/bootstrap.sh

# Workspace: uv valida todos los pyproject.toml de sus miembros con el lock.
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
    UV_PYTHON=/usr/local/bin/python3.13 uv sync --frozen --no-dev --package qtpillo-worker --no-install-workspace

COPY modelos/MANIFIESTO.json modelos/CATNET_MANIFIESTO.json modelos/
COPY packages packages
COPY services/worker services/worker
RUN --mount=type=cache,id=qtpillo-uv,target=/root/.cache/uv \
    UV_PYTHON=/usr/local/bin/python3.13 uv sync --frozen --no-dev --package qtpillo-worker

RUN useradd --uid 10001 --create-home --shell /usr/sbin/nologin qtpillo
USER qtpillo
WORKDIR /app/services/worker
# Sin readiness (Postgres, Storage, PixelGuard, NeuralMask y DINOv2) no toma corridas; SIGTERM deja la corrida
# activa recuperable. `python -m qtpillo_worker --preflight` comprueba sin tocar la cola.
CMD ["python", "-m", "qtpillo_worker"]

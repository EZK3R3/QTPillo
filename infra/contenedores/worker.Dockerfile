# syntax=docker/dockerfile:1.7
# Worker de análisis de QTPillo (services/worker): toma corridas de la cola `analisis` y ejecuta PixelGuard, la
# redacción NeuralMask/EgoBlur, CAT-Net y NeuroCNT. Tres entornos en la misma imagen:
#   - el del workspace (Python 3.13, uv.lock exacto, torch 2.8.0);
#   - el runtime aislado de EgoBlur (Python 3.12, runtime-egoblur/requirements.linux-cpu.lock con hashes);
#   - el runtime aprobado de CAT-Net v2 (Python 3.6, torch 1.1.0, torchvision 0.3.0, CPU), un sistema de archivos
#     python:3.6-slim-buster en /opt/catnet/root que se ejecuta con su propio cargador (catnet-python.sh).
# El worker invoca los dos runtimes aislados como procesos y nunca los importa. Los pesos (DINOv2, par JIT de
# EgoBlur, checkout y pesos de CAT-Net y sus manifiestos operativos) se montan en tiempo de ejecución; los secretos
# llegan por variables de entorno. Nada de eso entra en la imagen. Contexto: raíz del monorepo.

# Runtime de CAT-Net: jpegio se compila en la imagen completa (con compilador) y se instala en la slim.
FROM python:3.6-buster AS catnet-construccion
RUN pip install --no-cache-dir "pip==21.3.1" "setuptools==59.6.0" "wheel==0.37.1" \
 && pip install --no-cache-dir "numpy==1.19.5" "Cython==0.29.36" \
 && pip wheel --no-cache-dir --no-build-isolation -w /ruedas "jpegio==0.2.8"

FROM python:3.6-slim-buster AS catnet-runtime
COPY --from=catnet-construccion /ruedas /ruedas
RUN pip install --no-cache-dir "pip==21.3.1" \
 && pip install --no-cache-dir /ruedas/*.whl \
      https://download.pytorch.org/whl/cpu/torch-1.1.0-cp36-cp36m-linux_x86_64.whl \
      https://download.pytorch.org/whl/cpu/torchvision-0.3.0-cp36-cp36m-linux_x86_64.whl \
      "numpy==1.19.5" "scipy==1.5.4" "Pillow==8.4.0" "opencv-python-headless==4.5.5.64" \
      "PyYAML==6.0" "yacs==0.1.8" "tqdm==4.64.1" "torch-dct==0.1.6" "Cython==0.29.36" \
      "tensorboardX==2.5.1" "protobuf==3.19.6" "matplotlib==3.3.4" "seaborn==0.11.2" \
 && rm -rf /ruedas \
 && python -c "import torch, torchvision, jpegio, cv2, torch_dct, yacs, scipy; assert torch.__version__ == '1.1.0' and torchvision.__version__ == '0.3.0'"

FROM python:3.13-slim-bookworm
COPY --from=ghcr.io/astral-sh/uv:0.12.12 /uv /uvx /bin/
ENV PYTHONUNBUFFERED=1 PYTHONDONTWRITEBYTECODE=1 \
    UV_COMPILE_BYTECODE=1 UV_LINK_MODE=copy UV_PYTHON_INSTALL_DIR=/opt/uv-python \
    UV_PROJECT_ENVIRONMENT=/app/.venv PATH=/app/.venv/bin:$PATH \
    HF_HOME=/tmp/huggingface \
    EGOBLUR_RUNTIME_DIR=/app/services/worker/runtime-egoblur \
    EGOBLUR_RUNTIME_PYTHON=/opt/egoblur/.venv/bin/python \
    CATNET_RUNTIME_DIR=/app/services/worker/runtime-catnet \
    CATNET_RUNTIME_PYTHON=/opt/catnet/python
WORKDIR /app

# Runtimes aislados primero: cambian menos que el código del worker.
COPY --from=catnet-runtime / /opt/catnet/root
COPY infra/contenedores/catnet-python.sh /opt/catnet/python
RUN chmod 755 /opt/catnet/python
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
# El runtime de CAT-Net confirma sus versiones exactas con el check.py versionado.
RUN echo "{}" | /opt/catnet/python services/worker/runtime-catnet/check.py

RUN useradd --uid 10001 --create-home --shell /usr/sbin/nologin qtpillo
USER qtpillo
WORKDIR /app/services/worker
# Sin readiness (Postgres, Storage, PixelGuard, NeuralMask y DINOv2) no toma corridas; SIGTERM deja la corrida
# activa recuperable. `python -m qtpillo_worker --preflight` comprueba sin tocar la cola.
CMD ["python", "-m", "qtpillo_worker"]

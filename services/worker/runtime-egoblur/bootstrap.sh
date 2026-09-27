#!/usr/bin/env bash
# Bootstrap del runtime aislado EgoBlur Gen2 (T1 del plan).
#
# Crea un venv Python 3.12 e instala el lock propio con hashes
# (--require-hashes). No toca el workspace global (services/worker/pyproject.toml
# + uv.lock quedan intactos), no descarga pesos y no usa cache oculta.
#
# Uso:
#   EGOBLUR_RUNTIME_DIR=$(pwd)/services/worker/runtime-egoblur bash \
#     services/worker/runtime-egoblur/bootstrap.sh
#
# Variables:
#   EGOBLUR_RUNTIME_DIR   directorio con infer.py, check.py y el lock (default: este directorio)
#   EGOBLUR_RUNTIME_VENV  venv a crear o reutilizar (default: $EGOBLUR_RUNTIME_DIR/.venv). Fuera
#                         de ese directorio, el worker lo recibe en EGOBLUR_RUNTIME_PYTHON.
#   PYTHON312             interprete 3.12 para crear el venv (default: python3.12)
#
# Windows (Git Bash): el interprete del venv es Scripts/python.exe y se instala el
# mismo lock con sus hashes salvo `vrs` (lectura de grabaciones VRS de Aria): no
# publica rueda para Windows e infer.py no lo importa. Se instala sin resolver
# dependencias (--no-deps): el lock ya es el cierre completo y las dependencias
# solo-Windows que no fija (colorama de tqdm) son opcionales.
#
# Linux x86_64 (servidor y contenedor del worker): la rueda de torch de PyPI declara
# los paquetes nvidia-* de CUDA, que requirements.lock no fija, y --require-hashes la
# rechaza. Se instala requirements.linux-cpu.lock: las mismas versiones en su rueda
# CPU (torch 2.9.1+cpu, torchvision 0.24.1+cpu) desde el índice de PyTorch, con
# hashes y sin CUDA. check.py compara versiones sin la etiqueta local.
#
# Sales: 0 + JSON de versiones en stdout | !=0 fail-closed en stderr.
set -euo pipefail

AQUI="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
RUNTIME_DIR="${EGOBLUR_RUNTIME_DIR:-$AQUI}"
PYTHON312="${PYTHON312:-python3.12}"
VENV="${EGOBLUR_RUNTIME_VENV:-$RUNTIME_DIR/.venv}"
case "$(uname -s 2>/dev/null || echo desconocido)" in
  MINGW*|MSYS*|CYGWIN*) ES_WINDOWS=1; PYBIN="$VENV/Scripts/python.exe" ;;
  *)                    ES_WINDOWS=0; PYBIN="$VENV/bin/python" ;;
esac
ES_LINUX_X86=0
if [ "$(uname -s 2>/dev/null)" = "Linux" ] && [ "$(uname -m 2>/dev/null)" = "x86_64" ]; then
  ES_LINUX_X86=1
fi
# uv como binario o, si no está en el PATH, como módulo del Python del sistema.
if command -v uv >/dev/null 2>&1; then
  UV=(uv)
else
  UV=(python -m uv)
fi

if [ ! -f "$RUNTIME_DIR/requirements.lock" ]; then
  echo "bootstrap: falta requirements.lock en $RUNTIME_DIR (codigo=MODELO_NO_DISPONIBLE)" >&2
  exit 3
fi
if ! command -v "$PYTHON312" >/dev/null 2>&1; then
  echo "bootstrap: interprete $PYTHON312 no disponible (codigo=MODELO_NO_DISPONIBLE)" >&2
  exit 3
fi
"$PYTHON312" -c "import sys; raise SystemExit(0 if (sys.version_info[0], sys.version_info[1]) == (3, 12) else 1)" \
  || { echo "bootstrap: $PYTHON312 no es 3.12.x (codigo=SALIDA_INVALIDA)" >&2; exit 3; }

if [ ! -x "$PYBIN" ]; then
  "$PYTHON312" -m venv "$VENV"
fi
# Instalacion reproducible del lock propio (con hashes, sin pesos).
if [ "$ES_WINDOWS" = "1" ]; then
  LOCK_WINDOWS="$(mktemp)"
  trap 'rm -f "$LOCK_WINDOWS"' EXIT
  # Un bloque del lock empieza en una línea sin sangría; se omite el de vrs completo.
  awk '/^[^[:space:]#]/ { omitir = ($0 ~ /^vrs==/) } !omitir' \
    "$RUNTIME_DIR/requirements.lock" > "$LOCK_WINDOWS"
  "${UV[@]}" pip install --python "$PYBIN" --no-deps --require-hashes -r "$LOCK_WINDOWS"
  rm -f "$LOCK_WINDOWS"
  trap - EXIT
elif [ "$ES_LINUX_X86" = "1" ]; then
  if [ ! -f "$RUNTIME_DIR/requirements.linux-cpu.lock" ]; then
    echo "bootstrap: falta requirements.linux-cpu.lock en $RUNTIME_DIR (codigo=MODELO_NO_DISPONIBLE)" >&2
    exit 3
  fi
  "${UV[@]}" pip install --python "$PYBIN" --torch-backend cpu --require-hashes \
    -r "$RUNTIME_DIR/requirements.linux-cpu.lock"
else
  "${UV[@]}" pip install --python "$PYBIN" --require-hashes -r "$RUNTIME_DIR/requirements.lock"
fi

# Verificacion de versiones exactas (falla cerrado si difiere alguna).
exec "$PYBIN" "$RUNTIME_DIR/check.py"

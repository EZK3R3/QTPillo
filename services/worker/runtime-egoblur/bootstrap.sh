#!/usr/bin/env bash
# Bootstrap del runtime aislado EgoBlur Gen2 (T1 del plan).
#
# Crea un venv Python 3.12 DENTRO de EGOBLUR_RUNTIME_DIR e instala el lock
# propio con hashes (--require-hashes). No toca el workspace global
# (services/worker/pyproject.toml + uv.lock quedan intactos), no descarga
# pesos y no usa cache oculta.
#
# Uso:
#   EGOBLUR_RUNTIME_DIR=$(pwd)/services/worker/runtime-egoblur bash \
#     services/worker/runtime-egoblur/bootstrap.sh
#
# Sales: 0 + JSON de versiones en stdout | !=0 fail-closed en stderr.
set -euo pipefail

AQUI="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
RUNTIME_DIR="${EGOBLUR_RUNTIME_DIR:-$AQUI}"
PYTHON312="${PYTHON312:-python3.12}"
VENV="$RUNTIME_DIR/.venv"
PYBIN="$VENV/bin/python"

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
uv pip install --python "$PYBIN" --require-hashes -r "$RUNTIME_DIR/requirements.lock"

# Verificacion de versiones exactas (falla cerrado si difiere alguna).
exec "$PYBIN" "$RUNTIME_DIR/check.py"

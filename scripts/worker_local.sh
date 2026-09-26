#!/usr/bin/env bash
# =============================================================================
# QTPillo · arranca el worker con la configuración local centralizada.
#
# Uso:  bash scripts/worker_local.sh [--comprobar] [argumentos de qtpillo_worker]
#   --comprobar   solo informa qué variables del perfil worker están presentes (sin valores) y sale
#
# Carga el perfil `worker` de scripts/entorno.sh (directorio de `entorno.sh --dir`): conexión como
# qtpillo_worker, Storage, proveedores remotos y parámetros. El worker toma corridas de la cola del
# proyecto al que apunte SUPABASE_URL: contra el remoto compite con los demás workers (SKIP LOCKED).
# =============================================================================
set -euo pipefail
set +x
RAIZ="$(cd "$(dirname "$0")/.." && pwd)"

if [ "${1:-}" = "--comprobar" ]; then
  exec bash "$RAIZ/scripts/entorno.sh" --comprobar worker
fi

# shellcheck source=entorno.sh
source "$RAIZ/scripts/entorno.sh" worker

if [ -n "${DINOV2_MODELO_DIR:-}" ] && [ ! -d "$DINOV2_MODELO_DIR" ]; then
  echo "worker_local: DINOV2_MODELO_DIR no existe; descárgalo con:" >&2
  echo "  python -m uv run --frozen --directory services/worker python scripts/descargar_dinov2.py --provision --model-dir \"\$DINOV2_MODELO_DIR\"" >&2
  exit 2
fi

cd "$RAIZ"
if command -v uv >/dev/null 2>&1; then
  exec uv run --frozen --directory services/worker python -m qtpillo_worker "$@"
else
  exec python -m uv run --frozen --directory services/worker python -m qtpillo_worker "$@"
fi

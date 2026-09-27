#!/usr/bin/env bash
# =============================================================================
# QTPillo · instala EgoBlur Gen2 para el worker en un solo paso (Git Bash, Linux, macOS).
#
# Uso:  bash scripts/instalar_egoblur.sh [--desde <carpeta|zip> ...]     (pnpm worker:egoblur:instalar)
#
#   1. Runtime aislado (Python 3.12 + lock con hashes de runtime-egoblur) en
#      ~/.qtpillo/runtimes/egoblur-gen2 si el worker no tiene uno; instala Python 3.12 con uv si falta.
#   2. Par JIT desde la descarga oficial, suelto o en sus zip (por defecto, la carpeta de descargas),
#      verificado contra el par homologado y copiado fuera del repo; añade al .env.worker.local las
#      rutas que falten (services/worker/scripts/instalar_egoblur.py).
#   3. Smoke sin red que homologa el par y materializa MANIFIESTO.local.json.
#
# Los pesos se descargan en https://www.projectaria.com/tools/egoblur/ (formulario y licencia
# Apache-2.0) y nunca entran en git. Después: bash scripts/worker_local.sh --preflight
# =============================================================================
set -euo pipefail
set +x
RAIZ="$(cd "$(dirname "$0")/.." && pwd)"
if command -v uv >/dev/null 2>&1; then UV=(uv); else UV=(python -m uv); fi

# Instalar no necesita la conexión a la base: el perfil se carga aunque falten sus obligatorias.
# shellcheck source=entorno.sh
source "$RAIZ/scripts/entorno.sh" worker 2>/dev/null || true
ENV_WORKER="$(qtp_env_dir)/.env.worker.local"

# 1. Runtime aislado --------------------------------------------------------------------------
RUNTIME_ARG=()
if [ -z "${EGOBLUR_RUNTIME_PYTHON:-}" ] || [ ! -f "$EGOBLUR_RUNTIME_PYTHON" ]; then
  VENV="$HOME/.qtpillo/runtimes/egoblur-gen2/.venv"
  case "$(uname -s 2>/dev/null || echo desconocido)" in
    MINGW*|MSYS*|CYGWIN*) PY_VENV="$VENV/Scripts/python.exe" ;;
    *)                    PY_VENV="$VENV/bin/python" ;;
  esac
  if [ ! -f "$PY_VENV" ]; then
    echo "instalar_egoblur: creando el runtime aislado en $VENV (descarga torch; tarda varios minutos)" >&2
    PY312="$(command -v python3.12 || true)"
    if [ -z "$PY312" ]; then
      "${UV[@]}" python install 3.12 >&2
      PY312="$("${UV[@]}" python find 3.12)"
    fi
    EGOBLUR_RUNTIME_VENV="$VENV" PYTHON312="$PY312" \
      bash "$RAIZ/services/worker/runtime-egoblur/bootstrap.sh" >&2
  fi
  export EGOBLUR_RUNTIME_PYTHON; EGOBLUR_RUNTIME_PYTHON="$(_qtp_ruta_nativa "$PY_VENV")"
  RUNTIME_ARG=(--runtime-python "$EGOBLUR_RUNTIME_PYTHON")
fi

# 2. Pesos ------------------------------------------------------------------------------------
"${UV[@]}" run --frozen --directory "$RAIZ/services/worker" python scripts/instalar_egoblur.py \
  --cwd "$(_qtp_ruta_nativa "$PWD")" --env-archivo "$(_qtp_ruta_nativa "$ENV_WORKER")" \
  ${RUNTIME_ARG[@]+"${RUNTIME_ARG[@]}"} "$@"

# 3. Smoke con las rutas que quedaron configuradas ---------------------------------------------
source "$RAIZ/scripts/entorno.sh" worker 2>/dev/null || true
echo "instalar_egoblur: smoke del par (un par de minutos en CPU)" >&2
"${UV[@]}" run --frozen --directory "$RAIZ/services/worker" python scripts/smoke_egoblur.py \
  --manifiesto "$NEURALMASK_EGOBLUR_MANIFIESTO" --modelos-dir "$MODELOS_DIR" --artefacto todos \
  --timeout-ms "${NEURALMASK_EGOBLUR_TIMEOUT_MS:-120000}"
echo "instalar_egoblur: listo. Siguiente paso: bash scripts/worker_local.sh --preflight" >&2

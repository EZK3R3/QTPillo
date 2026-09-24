#!/usr/bin/env bash
# =============================================================================
# QTPillo · recorrido E2E local del pipeline completo (T5)
# =============================================================================
# Uso:
#   pnpm worker:pipeline:e2e
#
# Levanta el stack local de Supabase, rehace la base desde cero (migraciones +
# seed), extrae las credenciales locales de `supabase status -o env` sin `eval` y
# corre el arnés E2E del pipeline completo contra Postgres, cola, RPC de perfil,
# Storage y persistencia locales, con la IA congelada por semilla del registro.
#
# Requisitos: Docker Desktop activo y la CLI de Supabase (docs/instalacion.md §0).
# La imagen del corpus se toma de `QTPILLO_E2E_IMAGEN` o del default documentado
# (docs/pipeline-e2e.md). Ninguna credencial viaja al repositorio.
#
# Exits del arnés: 0 conforme, 2 desvío o guarda, 3 sin opt-in. El comando
# propaga el exit del módulo.
# =============================================================================
set -euo pipefail
set +x

ROOT="$(cd "$(dirname "$0")/.." && pwd)"
cd "$ROOT"

if ! command -v supabase >/dev/null 2>&1; then
  echo 'pipeline_e2e: falta la CLI de Supabase (docs/instalacion.md §0).' >&2
  exit 2
fi
if ! command -v uv >/dev/null 2>&1; then
  echo 'pipeline_e2e: falta uv (docs/instalacion.md §0).' >&2
  exit 2
fi

echo 'pipeline_e2e: levantando el stack local (supabase start)...' >&2
pnpm db:start >&2

echo 'pipeline_e2e: rehaciendo la base desde cero (supabase db reset)...' >&2
pnpm db:reset >&2

SALIDA_STATUS="$(supabase status -o env)"

# Extrae el valor de una clave del bloque KEY="valor" sin `eval`.
_leer_env() {
  printf '%s\n' "$SALIDA_STATUS" | awk -F= -v k="$1" '
    $1 == k {
      sub(/^[^=]*=/, "")
      gsub(/^"|"$/, "")
      print
      exit
    }'
}

API_URL="$(_leer_env API_URL)"
DB_URL="$(_leer_env DB_URL)"
SERVICE_ROLE_KEY="$(_leer_env SERVICE_ROLE_KEY)"
if [ -z "$SERVICE_ROLE_KEY" ]; then
  SERVICE_ROLE_KEY="$(_leer_env SERVICE_KEY)"
fi

if [ -z "$API_URL" ] || [ -z "$DB_URL" ] || [ -z "$SERVICE_ROLE_KEY" ]; then
  echo 'pipeline_e2e: supabase status no devolvió API_URL, DB_URL y SERVICE_ROLE_KEY/SERVICE_KEY.' >&2
  exit 2
fi

export QTPILLO_ENTORNO=desarrollo
export QTPILLO_DATABASE_URL="$DB_URL"
export SUPABASE_URL="$API_URL"
export SUPABASE_SERVICE_ROLE_KEY="$SERVICE_ROLE_KEY"
export PIPELINE_E2E=1

echo 'pipeline_e2e: ejecutando el recorrido E2E local del pipeline...' >&2
uv run --directory services/worker python -m qtpillo_worker.pipeline_e2e_cli

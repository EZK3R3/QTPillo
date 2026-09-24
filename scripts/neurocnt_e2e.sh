#!/usr/bin/env bash
# =============================================================================
# QTPillo · recorrido E2E aislado de NeuroCNT en local (CA-neurocnt-e2e)
# =============================================================================
# Uso:
#   pnpm worker:neurocnt:e2e
#
# Levanta el stack local de Supabase, rehace la base desde cero (migraciones +
# seed), extrae las credenciales locales de `supabase status -o env` sin `eval` y
# corre el arnés E2E con la operación durable real contra Postgres y Storage
# locales y las dos llamadas de IA y la fuente normativa simuladas congeladas.
#
# Requisitos: Docker Desktop activo y la CLI de Supabase (docs/instalacion.md §0).
# Sin Docker o sin CLI el comando falla con el mensaje de la herramienta.
#
# Exits del arnés: 0 conforme, 2 desvío o guarda, 3 sin opt-in. El comando
# propaga el exit del módulo. Ninguna credencial viaja al repositorio.
# =============================================================================
set -euo pipefail
set +x

ROOT="$(cd "$(dirname "$0")/.." && pwd)"
cd "$ROOT"

if ! command -v supabase >/dev/null 2>&1; then
  echo 'neurocnt_e2e: falta la CLI de Supabase (docs/instalacion.md §0).' >&2
  exit 2
fi
if ! command -v uv >/dev/null 2>&1; then
  echo 'neurocnt_e2e: falta uv (docs/instalacion.md §0).' >&2
  exit 2
fi

echo 'neurocnt_e2e: levantando el stack local (supabase start)...' >&2
pnpm db:start >&2

echo 'neurocnt_e2e: rehaciendo la base desde cero (supabase db reset)...' >&2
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
  echo 'neurocnt_e2e: supabase status no devolvió API_URL, DB_URL y SERVICE_ROLE_KEY/SERVICE_KEY.' >&2
  exit 2
fi

export QTPILLO_ENTORNO=desarrollo
export QTPILLO_DATABASE_URL="$DB_URL"
export SUPABASE_URL="$API_URL"
export SUPABASE_SERVICE_ROLE_KEY="$SERVICE_ROLE_KEY"
export NEUROCNT_E2E=1

echo 'neurocnt_e2e: ejecutando el recorrido E2E aislado...' >&2
uv run --directory services/worker python -m qtpillo_worker.neurocnt_e2e_cli

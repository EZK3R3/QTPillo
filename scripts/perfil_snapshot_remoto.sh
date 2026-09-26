#!/usr/bin/env bash
# =============================================================================
# QTPillo · captura read-only del snapshot congelado del perfil vigente (T2)
# =============================================================================
# Uso:
#   bash scripts/perfil_snapshot_remoto.sh [--env <archivo>] [--salida <ruta>]
#                                          [--origen remoto|local] [--sobrescribir]
#
# La URL se resuelve según `--origen`, sin fallback ambiguo: remoto →
# `SUPABASE_DB_URL`, local → `SUPABASE_LOCAL_DB_URL`; configuración ausente o
# inconsistente es exit 2. Se lee del env file sin imprimir credenciales ni usar
# `eval`, y se escribe un único JSON con `_meta`, `perfil` (salida de
# antifraude.perfil_por_id) y `catalogo` (clave/familia/etapa/política de
# antifraude.senales_catalogo).
#
# La captura es SIEMPRE read-only (solo SELECT). El bootstrap del rol
# `qtpillo_worker` (GRANT) se ejecuta únicamente contra una base local verificada
# (loopback); contra el remoto no se emite ninguna sentencia de escritura.
#
# Defaults: env file `.env.supabase-runtime.local` del directorio que resuelve
# `scripts/entorno.sh --dir` (QTPILLO_ENV_DIR si está definido), salida el
# fixture del worker, clave `perfil-2026-09-v10`. Sin `--sobrescribir` no pisa un
# destino existente. Exits: 0 captura, 2 guarda/entorno.
# =============================================================================
set -euo pipefail
set +x

ROOT="$(cd "$(dirname "$0")/.." && pwd)"
ENV_FILE="${QTPILLO_ENV_FILE:-$(bash "$ROOT/scripts/entorno.sh" --dir)/.env.supabase-runtime.local}"
SALIDA="$ROOT/services/worker/tests/fixtures/perfil_v10_produccion.json"
CLAVE="perfil-2026-09-v10"
ORIGEN="remoto"
SOBRESCRIBIR=0

uso() {
  cat >&2 <<'AYUDA'
perfil_snapshot: captura read-only del perfil vigente.
  --env <archivo>      env file (default <directorio de scripts/entorno.sh --dir>/.env.supabase-runtime.local)
  --salida <ruta>      destino del JSON (default services/worker/tests/fixtures/perfil_v10_produccion.json)
  --origen <o>         remoto (SUPABASE_DB_URL) | local (SUPABASE_LOCAL_DB_URL); default remoto
  --sobrescribir       permite pisar un destino existente
AYUDA
}

while [ $# -gt 0 ]; do
  case "$1" in
    --env) ENV_FILE="$2"; shift 2 ;;
    --salida) SALIDA="$2"; shift 2 ;;
    --origen) ORIGEN="$2"; shift 2 ;;
    --sobrescribir) SOBRESCRIBIR=1; shift ;;
    -h|--help) uso; exit 0 ;;
    *) echo "perfil_snapshot: argumento desconocido: $1" >&2; uso; exit 2 ;;
  esac
done

if [ "$ORIGEN" != "remoto" ] && [ "$ORIGEN" != "local" ]; then
  echo "perfil_snapshot: --origen debe ser remoto|local." >&2
  exit 2
fi

if [ -e "$SALIDA" ] && [ "$SOBRESCRIBIR" != "1" ]; then
  echo "perfil_snapshot: el destino ya existe ($SALIDA); usá --sobrescribir." >&2
  exit 2
fi

if [ ! -f "$ENV_FILE" ]; then
  echo "perfil_snapshot: env file inexistente ($ENV_FILE)." >&2
  exit 2
fi

if ! command -v psql >/dev/null 2>&1; then
  echo "perfil_snapshot: falta psql (docs/instalacion.md §0)." >&2
  exit 2
fi

# Extrae el valor de una clave `KEY=valor` sin `eval` ni imprimir el valor.
_leer_env_file() {
  awk -F= -v k="$1" '
    $1 == k {
      sub(/^[^=]*=/, "")
      gsub(/^"|"$/, "")
      gsub(/^'\''|'\''$/, "")
      print
      exit
    }' "$ENV_FILE"
}

# La URL depende del origen: cada modo exige SU variable, sin fallback ambiguo.
if [ "$ORIGEN" = "remoto" ]; then
  DB_VAR="SUPABASE_DB_URL"
else
  DB_VAR="SUPABASE_LOCAL_DB_URL"
fi
DB_URL="$(_leer_env_file "$DB_VAR")"
if [ -z "$DB_URL" ]; then
  echo "perfil_snapshot: --origen $ORIGEN requiere $DB_VAR en el env file." >&2
  exit 2
fi

# Host del destino, para verificar que el bootstrap de rol solo toca lo local.
_host_de_url() {
  local url="$1"
  url="${url#*://}"
  url="${url##*@}"
  url="${url%%/*}"
  if [[ "$url" == \[*\]* ]]; then
    url="${url#[}"
    url="${url%%]*}"
  else
    url="${url%%:*}"
  fi
  printf '%s' "$url"
}

_es_loopback() {
  case "$(_host_de_url "$1")" in
    127.0.0.1|localhost|::1) return 0 ;;
    *) return 1 ;;
  esac
}

COMMIT="$(git -C "$ROOT" rev-parse --short HEAD 2>/dev/null || echo desconocido)"
CAPTURADO="$(date -u +%Y-%m-%dT%H:%M:%SZ)"

SQL_FILE="$(mktemp)"
trap 'rm -f "$SQL_FILE"' EXIT

cat > "$SQL_FILE" <<'SQL'
\set ON_ERROR_STOP on
set role qtpillo_worker;
select jsonb_pretty(jsonb_build_object(
  '_meta', jsonb_build_object(
    'origen', :'origen',
    'perfil_id', p.id::text,
    'clave', p.clave,
    'capturado_en', :'capturado',
    'commit', :'commit'
  ),
  'perfil', to_jsonb(pp),
  'catalogo', coalesce((
    select jsonb_agg(jsonb_build_object(
      'clave', sc.clave,
      'familia', sc.familia::text,
      'etapa', sc.etapa::text,
      'politica', sc.politica::text
    ) order by sc.clave)
    from antifraude.senales_catalogo sc), '[]'::jsonb)
))
from antifraude.perfiles_ejecucion p
cross join lateral antifraude.perfil_por_id(p.id) pp
where p.clave = :'clave';
SQL

# El rol worker habilita la RPC `perfil_por_id`. El bootstrap de rol SOLO corre
# contra una base local verificada (loopback): el remoto es estrictamente
# read-only y nunca recibe un GRANT. La consulta de abajo es solo SELECT.
if [ "$ORIGEN" = "local" ]; then
  if ! _es_loopback "$DB_URL"; then
    echo "perfil_snapshot: --origen local exige un destino loopback (base local verificada)." >&2
    exit 2
  fi
  psql "$DB_URL" -q -At -c "grant qtpillo_worker to current_user" >/dev/null 2>&1 || true
fi

TMP_SALIDA="$(mktemp)"
if ! psql "$DB_URL" -q -At -v ON_ERROR_STOP=1 \
      -v origen="$ORIGEN" -v capturado="$CAPTURADO" -v commit="$COMMIT" -v clave="$CLAVE" \
      -f "$SQL_FILE" > "$TMP_SALIDA"; then
  rm -f "$TMP_SALIDA"
  echo "perfil_snapshot: la consulta falló (revisá el env file y la conectividad)." >&2
  exit 2
fi

if [ ! -s "$TMP_SALIDA" ]; then
  rm -f "$TMP_SALIDA"
  echo "perfil_snapshot: la consulta no devolvió el perfil $CLAVE." >&2
  exit 2
fi

mkdir -p "$(dirname "$SALIDA")"
mv "$TMP_SALIDA" "$SALIDA"
echo "perfil_snapshot: snapshot escrito en $SALIDA (origen=$ORIGEN, clave=$CLAVE)." >&2

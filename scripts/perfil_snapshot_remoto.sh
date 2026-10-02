#!/usr/bin/env bash
# =============================================================================
# QTPillo · captura read-only del snapshot congelado de un perfil de ejecución
# =============================================================================
# Uso:
#   bash scripts/perfil_snapshot_remoto.sh [--env <archivo>] [--salida <ruta>]
#                                          [--origen remoto|local] [--perfil <clave>]
#                                          [--sobrescribir]
#
# La URL se resuelve según `--origen`, sin fallback ambiguo: remoto →
# `SUPABASE_DB_URL`, local → `SUPABASE_LOCAL_DB_URL`; configuración ausente o
# inconsistente es exit 2. Se lee del env file sin imprimir credenciales ni usar
# `eval`, y se escribe un único JSON con `_meta`, `perfil` (salida de
# antifraude.perfil_por_id) y `catalogo` (clave/familia/etapa/política de
# antifraude.senales_catalogo).
#
# Conexión: la URL se descompone en variables PG* del entorno de psql; la
# contraseña nunca va en la línea de comandos (no aparece en `ps`). Contra el
# remoto el transporte exige TLS (`sslmode` require, verify-ca o verify-full;
# sin `sslmode` en la URL se usa require) y cualquier otro valor es exit 2.
#
# La captura es SIEMPRE read-only: la sesión fija `transaction read only` y la
# consulta corre dentro de `begin transaction read only` (el pooler ignora
# PGOPTIONS, por eso se fija en la sesión). El bootstrap del rol
# `qtpillo_worker` (GRANT) se ejecuta únicamente contra una base local
# verificada (loopback); contra el remoto no se emite ninguna sentencia de
# escritura.
#
# Perfil: `--perfil <clave>` (formato perfil-AAAA-MM-vN); sin él, el perfil
# vigente (`estado = 'vigente'`) del destino. Defaults: env file
# `.env.supabase-runtime.local` del directorio que resuelve
# `scripts/entorno.sh --dir` (QTPILLO_ENV_DIR si está definido) y salida el
# fixture del worker. Sin `--sobrescribir` no pisa un destino existente.
# Exits: 0 captura, 2 guarda/entorno.
# =============================================================================
set -euo pipefail
set +x

ROOT="$(cd "$(dirname "$0")/.." && pwd)"
ENV_FILE="${QTPILLO_ENV_FILE:-$(bash "$ROOT/scripts/entorno.sh" --dir)/.env.supabase-runtime.local}"
SALIDA="$ROOT/services/worker/tests/fixtures/perfil_v10_produccion.json"
CLAVE=""
ORIGEN="remoto"
SOBRESCRIBIR=0

uso() {
  cat >&2 <<'AYUDA'
perfil_snapshot: captura read-only de un perfil de ejecución.
  --env <archivo>      env file (default <directorio de scripts/entorno.sh --dir>/.env.supabase-runtime.local)
  --salida <ruta>      destino del JSON (default services/worker/tests/fixtures/perfil_v10_produccion.json)
  --origen <o>         remoto (SUPABASE_DB_URL, TLS obligatorio) | local (SUPABASE_LOCAL_DB_URL); default remoto
  --perfil <clave>     clave perfil-AAAA-MM-vN; default el perfil vigente del destino
  --sobrescribir       permite pisar un destino existente
AYUDA
}

while [ $# -gt 0 ]; do
  case "$1" in
    --env|--salida|--origen|--perfil)
      if [ $# -lt 2 ]; then echo "perfil_snapshot: falta el valor de $1." >&2; uso; exit 2; fi ;;
  esac
  case "$1" in
    --env) ENV_FILE="$2"; shift 2 ;;
    --salida) SALIDA="$2"; shift 2 ;;
    --origen) ORIGEN="$2"; shift 2 ;;
    --perfil) CLAVE="$2"; shift 2 ;;
    --sobrescribir) SOBRESCRIBIR=1; shift ;;
    -h|--help) uso; exit 0 ;;
    *) echo "perfil_snapshot: argumento desconocido: $1" >&2; uso; exit 2 ;;
  esac
done

if [ "$ORIGEN" != "remoto" ] && [ "$ORIGEN" != "local" ]; then
  echo "perfil_snapshot: --origen debe ser remoto|local." >&2
  exit 2
fi

if [ -n "$CLAVE" ] && [[ ! "$CLAVE" =~ ^perfil-[0-9]{4}-[0-9]{2}-v[0-9]+$ ]]; then
  echo "perfil_snapshot: --perfil debe tener el formato perfil-AAAA-MM-vN." >&2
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

if [ -n "${PYTHON:-}" ]; then
  :
elif command -v python >/dev/null 2>&1; then
  PYTHON=python
elif command -v python3 >/dev/null 2>&1; then
  PYTHON=python3
else
  echo "perfil_snapshot: falta python o python3 (descompone la URL sin imprimirla)." >&2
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

# Descompone la URL en pares PG*=valor separados por NUL (sin eval). Remoto:
# sslmode ausente → require; disable/allow/prefer → rechazo. Local: el sslmode
# de la URL, si lo trae (Supabase local no ofrece TLS). Imprime LOOPBACK=1|0.
_pg_desde_url() {
  DB_URL="$DB_URL" ORIGEN="$ORIGEN" "$PYTHON" - <<'PY'
import os, sys
from urllib.parse import parse_qs, unquote, urlsplit

def fallar(motivo):
    sys.stderr.write("perfil_snapshot: " + motivo + "\n")
    sys.exit(2)

try:
    u = urlsplit(os.environ["DB_URL"])
    puerto = u.port
    query = parse_qs(u.query, keep_blank_values=True)
except ValueError:
    fallar("la URL de la base no es analizable.")
if u.scheme not in ("postgres", "postgresql"):
    fallar("la URL de la base no es postgres:// ni postgresql://.")
host = (u.hostname or "").lower()
if not host:
    fallar("la URL de la base no trae host.")
modos = query.get("sslmode", [])
if len(modos) > 1:
    fallar("sslmode duplicado en la URL.")
modo = modos[0] if modos else ""
if os.environ["ORIGEN"] == "remoto":
    modo = modo or "require"
    if modo not in ("require", "verify-ca", "verify-full"):
        fallar("--origen remoto exige TLS: sslmode require, verify-ca o verify-full.")
valores = {
    "PGHOST": host,
    "PGPORT": str(puerto or 5432),
    "PGUSER": unquote(u.username or ""),
    "PGPASSWORD": unquote(u.password or ""),
    "PGDATABASE": (u.path or "/postgres").lstrip("/") or "postgres",
}
valores = {k: v for k, v in valores.items() if v}
if modo:
    valores["PGSSLMODE"] = modo
raiz = query.get("sslrootcert", [])
if len(raiz) > 1:
    fallar("sslrootcert duplicado en la URL.")
if raiz:
    valores["PGSSLROOTCERT"] = unquote(raiz[0])
valores["LOOPBACK"] = "1" if host in ("127.0.0.1", "localhost", "::1") else "0"
for clave, valor in valores.items():
    if "\0" in valor:
        fallar("la URL de la base contiene un byte nulo.")
    sys.stdout.buffer.write(clave.encode() + b"=" + valor.encode("utf-8") + b"\0")
PY
}

PARES="$(mktemp)"
SQL_FILE="$(mktemp)"
TMP_SALIDA=""
trap 'rm -f "$PARES" "$SQL_FILE" ${TMP_SALIDA:+"$TMP_SALIDA"}' EXIT
_pg_desde_url > "$PARES" || exit 2
unset DB_URL

# Solo estas claves salen del analizador; cualquier otra se ignora.
unset PGHOST PGPORT PGUSER PGPASSWORD PGDATABASE PGSSLMODE PGSSLROOTCERT PGOPTIONS PGSERVICE
LOOPBACK=0
while IFS= read -r -d '' par; do
  clave="${par%%=*}"
  valor="${par#*=}"
  case "$clave" in
    PGHOST|PGPORT|PGUSER|PGPASSWORD|PGDATABASE|PGSSLMODE|PGSSLROOTCERT) export "$clave=$valor" ;;
    LOOPBACK) LOOPBACK="$valor" ;;
  esac
done < "$PARES"
unset par clave valor
export PGCLIENTENCODING=UTF8   # psql en Windows toma el codepage de consola
export PGCONNECT_TIMEOUT=10

COMMIT="$(git -C "$ROOT" rev-parse --short HEAD 2>/dev/null || echo desconocido)"
CAPTURADO="$(date -u +%Y-%m-%dT%H:%M:%SZ)"

cat > "$SQL_FILE" <<'SQL'
\set ON_ERROR_STOP on
set session characteristics as transaction read only;
begin transaction read only;
set local role qtpillo_worker;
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
where p.clave = coalesce(
  nullif(:'clave', ''),
  (select v.clave from antifraude.perfiles_ejecucion v where v.estado = 'vigente')
);
commit;
SQL

# El rol worker habilita la RPC `perfil_por_id`. El bootstrap de rol SOLO corre
# contra una base local verificada (loopback): el remoto es estrictamente
# read-only y nunca recibe un GRANT. La consulta de abajo es solo SELECT.
if [ "$ORIGEN" = "local" ]; then
  if [ "$LOOPBACK" != "1" ]; then
    echo "perfil_snapshot: --origen local exige un destino loopback (base local verificada)." >&2
    exit 2
  fi
  psql -X -w -q -At -c "grant qtpillo_worker to current_user" >/dev/null 2>&1 || true
fi

TMP_SALIDA="$(mktemp)"
if ! psql -X -w -q -At -v ON_ERROR_STOP=1 \
      -v origen="$ORIGEN" -v capturado="$CAPTURADO" -v commit="$COMMIT" -v clave="$CLAVE" \
      -f "$SQL_FILE" > "$TMP_SALIDA"; then
  echo "perfil_snapshot: la consulta falló (revisá el env file y la conectividad)." >&2
  exit 2
fi

if [ ! -s "$TMP_SALIDA" ]; then
  echo "perfil_snapshot: la consulta no devolvió el perfil ${CLAVE:-vigente}." >&2
  exit 2
fi

mkdir -p "$(dirname "$SALIDA")"
mv "$TMP_SALIDA" "$SALIDA"
TMP_SALIDA=""
echo "perfil_snapshot: snapshot escrito en $SALIDA (origen=$ORIGEN, perfil=${CLAVE:-vigente})." >&2

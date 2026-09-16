#!/usr/bin/env bash
# =============================================================================
# QTPillo · pgTAP contra el proyecto Supabase del reto (tbfavkyhghnxzjtbtedt)
# =============================================================================
# Uso (Git Bash, desde cualquier carpeta):
#   scripts/pgtap_remoto.sh --comprobar            # valida credenciales y ref sin conectar
#   scripts/pgtap_remoto.sh                        # todos los supabase/tests/*.sql
#   scripts/pgtap_remoto.sh 26_x.sql 31_y.sql      # solo los archivos indicados
# Metodo (docs/VERIFICACION-SUPABASE-2026-09-10.md): psql 17 con -X -w -v ON_ERROR_STOP=1 -A -t,
# TLS requerido y contrasena por variable de entorno, nunca en argumentos ni en pantalla.
# Cada archivo conserva su transaccion y ROLLBACK; tras su primer begin; se anade solo:
#   create extension if not exists pgtap with schema extensions;
#   set local search_path = public, extensions;
#   set local statement_timeout = '60s';
# La salida se valida con infra/pg-harness/tap_check.py. Nada de stubs: PostGIS, pgvector y
# pg_jsonschema son los reales. Credencial: SUPABASE_POOL de .env.supabase-deploy.local o,
# si falta, SUPABASE_DB_URL de .env.supabase-runtime.local cuando su usuario es postgres.
# =============================================================================
set -euo pipefail
set +x

REF_PERMITIDO=tbfavkyhghnxzjtbtedt
ROOT="$(cd "$(dirname "$0")/.." && pwd)"
PYTHON="${PYTHON:-python}"
export PGCLIENTENCODING=UTF8
export PGCONNECT_TIMEOUT=10

COMPROBAR=0
ARCHIVOS=()
for a in "$@"; do
  case "$a" in
    --comprobar) COMPROBAR=1;;
    -*) printf 'Argumento desconocido: %s\n' "$a" >&2; exit 2;;
    *) ARCHIVOS+=("$a");;
  esac
done

# Lee una variable de un .env sin ejecutarlo ni imprimirla.
leer_env() {
  local archivo="$1" clave="$2"
  [ -f "$archivo" ] || return 0
  sed -n "s/^${clave}=//p" "$archivo" | tail -n 1 | sed -e 's/^"\(.*\)"$/\1/' -e "s/^'\(.*\)'$/\1/" | tr -d '\r'
}

DEPLOY="$ROOT/.env.supabase-deploy.local"
RUNTIME="$ROOT/.env.supabase-runtime.local"
URL="$(leer_env "$DEPLOY" SUPABASE_POOL)"
REF="$(leer_env "$DEPLOY" SUPABASE_PROJECT_REF)"
if [ -z "$URL" ]; then
  URL="$(leer_env "$RUNTIME" SUPABASE_DB_URL)"
  REF="$(leer_env "$RUNTIME" SUPABASE_PROJECT_REF)"
fi
[ -n "$URL" ] || { echo 'Sin credencial: falta SUPABASE_POOL o SUPABASE_DB_URL.' >&2; exit 2; }
[ "$REF" = "$REF_PERMITIDO" ] || { echo "SUPABASE_PROJECT_REF no es $REF_PERMITIDO: se detiene." >&2; exit 2; }

# Descompone la URI en variables PG* (la contrasena va decodificada y solo al entorno de psql).
# Exige usuario postgres del proyecto, host de Supabase con TLS y el ref permitido.
PARSEADO="$(URL="$URL" REF="$REF_PERMITIDO" "$PYTHON" - <<'PY'
import os, shlex, sys
from urllib.parse import urlsplit, unquote, parse_qs
u = urlsplit(os.environ["URL"])
ref = os.environ["REF"]
user = unquote(u.username or "")
host = u.hostname or ""
if u.scheme not in ("postgres", "postgresql"):
    sys.exit("esquema de URI no soportado")
if user not in ("postgres", "postgres." + ref):
    sys.exit("la credencial no es del usuario postgres del proyecto")
if not (host.endswith(".pooler.supabase.com") or host == "db." + ref + ".supabase.co"):
    sys.exit("el host no es de Supabase")
if host.endswith(".pooler.supabase.com") and user != "postgres." + ref:
    sys.exit("el usuario del pooler no corresponde al ref permitido")
modo = parse_qs(u.query).get("sslmode", ["require"])[0]
if modo not in ("require", "verify-ca", "verify-full"):
    sys.exit("TLS requerido: sslmode debe ser require, verify-ca o verify-full")
valores = {
    "PGHOST": host, "PGPORT": str(u.port or 5432), "PGUSER": user,
    "PGDATABASE": (u.path or "/postgres").lstrip("/") or "postgres",
    "PGPASSWORD": unquote(u.password or ""), "PGSSLMODE": modo,
}
if not valores["PGPASSWORD"]:
    sys.exit("la URI no trae contrasena")
for k, v in valores.items():
    print(f"export {k}={shlex.quote(v)}")
PY
)" || { echo 'Credencial rechazada.' >&2; exit 2; }
eval "$PARSEADO"
unset PARSEADO URL

printf 'Destino: %s (usuario %s, sslmode %s)\n' "$PGHOST" "$PGUSER" "$PGSSLMODE"
if [ "$COMPROBAR" = 1 ]; then
  echo 'Credencial y ref validos; no se conecto.'
  exit 0
fi

if [ "${#ARCHIVOS[@]}" -eq 0 ]; then
  for t in "$ROOT"/supabase/tests/*.sql; do ARCHIVOS+=("$t"); done
fi

WORK="$(mktemp -d)"
trap 'rm -rf "$WORK"' EXIT

total_ok=0; total_nok=0; fallidos=()
for t in "${ARCHIVOS[@]}"; do
  [ -f "$t" ] || t="$ROOT/supabase/tests/$t"
  [ -f "$t" ] || { printf 'No existe: %s\n' "$t" >&2; exit 2; }
  nombre="$(basename "$t")"
  preparado="$WORK/$nombre"
  salida="$WORK/$nombre.tap"
  "$PYTHON" - "$t" "$preparado" <<'PY'
import re, sys
from pathlib import Path
origen, destino = map(Path, sys.argv[1:])
sql = origen.read_text(encoding="utf-8")
cabecera = ("begin;\n"
            "create extension if not exists pgtap with schema extensions;\n"
            "set local search_path = public, extensions;\n"
            "set local statement_timeout = '60s';")
sql, n = re.subn(r"(?im)^begin;", lambda _: cabecera, sql, count=1)
if n != 1:
    sys.exit(f"{origen.name}: falta begin;")
destino.write_text(sql, encoding="utf-8", newline="\n")
PY
  fallo=0
  psql -X -w -v ON_ERROR_STOP=1 -A -t -q -f "$preparado" >"$salida" 2>&1 || fallo=1
  ok=$(grep -c '^ok ' "$salida" || true)
  nok=$(grep -c '^not ok ' "$salida" || true)
  printf '  %-45s ok=%-4s not_ok=%s\n' "$nombre" "$ok" "$nok"
  total_ok=$((total_ok + ok)); total_nok=$((total_nok + nok))
  if [ "$fallo" != 0 ] || ! "$PYTHON" "$ROOT/infra/pg-harness/tap_check.py" "$salida" >/dev/null 2>&1; then
    fallidos+=("$nombre")
    grep -A4 -E '^not ok |ERROR:|FATAL:' "$salida" | head -40 | sed 's/^/      /' || true
  fi
done

unset PGPASSWORD
printf '\nREMOTO TOTAL ok=%s not_ok=%s archivos con fallos=%s\n' "$total_ok" "$total_nok" "${#fallidos[@]}"
[ "${#fallidos[@]}" -eq 0 ]

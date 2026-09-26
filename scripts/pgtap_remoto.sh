#!/usr/bin/env bash
# =============================================================================
# QTPillo · pgTAP remoto seguro para CA5
# =============================================================================
# Uso:
#   scripts/pgtap_remoto.sh --comprobar
#   scripts/pgtap_remoto.sh --preflight --gate database
#   scripts/pgtap_remoto.sh --preflight --gate pgtap
#   scripts/pgtap_remoto.sh --preflight --gate activation
#   scripts/pgtap_remoto.sh --pgtap-mode strict supabase/tests/37_*.sql
#
# Las tres capas de TLS se informan por separado:
#   tls_transport  = el cliente exige un transporte TLS permitido y psql conecta.
#   tls_identity   = nivel de autenticacion del certificado del servidor.
#   ssl_enforcement = la politica local impide sslmode=disable/prefer/allow.
# pg_stat_ssl solo se reporta como backend_tls. Detras de un pooler no se usa
# para afirmar como viajo la conexion cliente -> endpoint.
#
# Por defecto los tests usan pgTAP en modo strict: la extension debe estar
# prehabilitada. El modo isolated-transactional instala la extension dentro de
# la transaccion de cada archivo y rollbackea la instalacion; requiere
# QTPILLO_PGTAP_ALLOW_INSTALL=1 y nunca se permite con QTPILLO_ENTORNO=produccion.
# =============================================================================
set -euo pipefail
set +x

REF_PRINCIPAL=tbfavkyhghnxzjtbtedt
ROOT="$(cd "$(dirname "$0")/.." && pwd)"
# Directorio de configuración: el que resuelve `scripts/entorno.sh --dir` (QTPILLO_ENV_DIR si está definido).
ENV_DIR="$(bash "$ROOT/scripts/entorno.sh" --dir)"
if [ -n "${PYTHON:-}" ]; then
  PYTHON="$PYTHON"
elif command -v python >/dev/null 2>&1; then
  PYTHON=python
elif command -v python3 >/dev/null 2>&1; then
  PYTHON=python3
else
  echo 'No se encontro python ni python3.' >&2
  exit 2
fi
export PGCLIENTENCODING=UTF8
export PGCONNECT_TIMEOUT=10

COMPROBAR=0
PREFLIGHT=0
GATE=database
PGTAP_MODE="${QTPILLO_PGTAP_MODE:-strict}"
ARCHIVOS=()
EXPECT_VALUE=''
for a in "$@"; do
  if [ -n "$EXPECT_VALUE" ]; then
    case "$EXPECT_VALUE:$a" in
      gate:database|gate:pgtap|gate:activation) GATE="$a";;
      pgtap:strict|pgtap:isolated-transactional) PGTAP_MODE="$a";;
      *) echo "Valor invalido para --$EXPECT_VALUE." >&2; exit 2;;
    esac
    EXPECT_VALUE=''
    continue
  fi
  case "$a" in
    --comprobar) COMPROBAR=1;;
    --preflight) PREFLIGHT=1;;
    --gate=database|--gate=pgTAP|--gate=pgtap|--gate=activation)
      GATE="${a#--gate=}"
      [ "$GATE" = pgTAP ] && GATE=pgtap
      ;;
    --gate) EXPECT_VALUE=gate;;
    --pgtap-mode=strict|--pgtap-mode=isolated-transactional)
      PGTAP_MODE="${a#--pgtap-mode=}"
      ;;
    --pgtap-mode) EXPECT_VALUE=pgtap;;
    -*) printf 'Argumento desconocido: %s\n' "$a" >&2; exit 2;;
    *) ARCHIVOS+=("$a");;
  esac
done
[ -z "$EXPECT_VALUE" ] || { echo "Falta valor para --$EXPECT_VALUE." >&2; exit 2; }

if [ "$PGTAP_MODE" != strict ] && [ "$PGTAP_MODE" != isolated-transactional ]; then
  echo 'Modo pgTAP invalido: use strict o isolated-transactional.' >&2
  exit 2
fi
if [ "$PGTAP_MODE" = isolated-transactional ]; then
  if [ "${QTPILLO_PGTAP_ALLOW_INSTALL:-}" != 1 ]; then
    echo 'Modo isolated-transactional requiere QTPILLO_PGTAP_ALLOW_INSTALL=1.' >&2
    exit 2
  fi
  if [ "${QTPILLO_ENTORNO:-}" = produccion ]; then
    echo 'Modo isolated-transactional no esta permitido en produccion.' >&2
    exit 2
  fi
fi

if [ "$PREFLIGHT" = 1 ] && [ "${#ARCHIVOS[@]}" -ne 0 ]; then
  echo '--preflight no acepta archivos de pruebas.' >&2
  exit 2
fi
if [ "$PREFLIGHT" = 1 ] && [ "$COMPROBAR" = 1 ]; then
  echo '--comprobar y --preflight son excluyentes.' >&2
  exit 2
fi
if [ "$GATE" = activation ] && [ "$PREFLIGHT" != 1 ]; then
  echo '--gate activation requiere --preflight.' >&2
  exit 2
fi

# Lee una variable de un .env sin ejecutarlo ni imprimirla.
leer_env() {
  local archivo="$1" clave="$2"
  [ -f "$archivo" ] || return 0
  sed -n "s/^${clave}=//p" "$archivo" | tail -n 1 \
    | sed -e 's/^"\(.*\)"$/\1/' -e "s/^'\(.*\)'$/\1/" | tr -d '\r'
}

DEPLOY="$ENV_DIR/.env.supabase-deploy.local"
RUNTIME="$ENV_DIR/.env.supabase-runtime.local"
URL="${SUPABASE_POOL:-}"
REF="${SUPABASE_PROJECT_REF:-}"
REFS="${QTPILLO_SUPABASE_REFS_PERMITIDOS:-}"
if [ -z "$URL" ]; then URL="$(leer_env "$DEPLOY" SUPABASE_POOL)"; fi
if [ -z "$REF" ]; then REF="$(leer_env "$DEPLOY" SUPABASE_PROJECT_REF)"; fi
if [ -z "$REFS" ]; then REFS="$(leer_env "$DEPLOY" QTPILLO_SUPABASE_REFS_PERMITIDOS)"; fi
if [ -z "$URL" ]; then URL="$(leer_env "$RUNTIME" SUPABASE_DB_URL)"; fi
if [ -z "$REF" ]; then REF="$(leer_env "$RUNTIME" SUPABASE_PROJECT_REF)"; fi
if [ -z "$REFS" ]; then REFS="$(leer_env "$RUNTIME" QTPILLO_SUPABASE_REFS_PERMITIDOS)"; fi
[ -n "$URL" ] || { echo 'Sin credencial: falta SUPABASE_POOL o SUPABASE_DB_URL.' >&2; exit 2; }
[ -n "$REFS" ] || REFS="$REF_PRINCIPAL"

# Descompone la URI en variables PG*. La contrasena y sslrootcert solo viven
# en el entorno de psql; no se imprimen ni se guardan en el repositorio.
PARSEADO="$(URL="$URL" REF="$REF" REFS="$REFS" REF_PRINCIPAL="$REF_PRINCIPAL" "$PYTHON" - <<'PY'
import os, re, shlex, sys
from urllib.parse import parse_qs, unquote, urlsplit

u = urlsplit(os.environ["URL"])
ref = os.environ["REF"].strip()
refs = frozenset(r.strip() for r in os.environ["REFS"].split(",") if r.strip())
principal = os.environ["REF_PRINCIPAL"]
refs = refs | {principal}
if not re.fullmatch(r"[a-z]{20}", ref) or ref not in refs:
    sys.exit("SUPABASE_PROJECT_REF ausente, invalido o fuera de la lista cerrada")
if not refs or any(not re.fullmatch(r"[a-z]{20}", r) for r in refs):
    sys.exit("QTPILLO_SUPABASE_REFS_PERMITIDOS invalido")
user = unquote(u.username or "")
host = (u.hostname or "").lower()
if u.scheme not in ("postgres", "postgresql"):
    sys.exit("esquema de URI no soportado")
if user not in ("postgres", "postgres." + ref):
    sys.exit("la credencial no es del usuario postgres del proyecto")
hosts_directos = ("db." + ref + ".supabase.co", ref + ".supabase.co")
es_pooler = host.endswith(".pooler.supabase.com")
if not es_pooler and host not in hosts_directos:
    sys.exit("el host no es de Supabase del ref permitido")
if es_pooler and user != "postgres." + ref:
    sys.exit("el usuario del pooler no corresponde al ref permitido")
try:
    query = parse_qs(u.query, keep_blank_values=True)
except ValueError:
    sys.exit("query de URI no analizable")
modo = query.get("sslmode", ["require"])
if len(modo) != 1 or modo[0] not in ("require", "verify-ca", "verify-full"):
    sys.exit("TLS requerido: sslmode debe ser require, verify-ca o verify-full")
modo = modo[0]
rootcert = query.get("sslrootcert", [""])
if len(rootcert) > 1:
    sys.exit("sslrootcert duplicado")
rootcert = rootcert[0] if rootcert else ""
password = unquote(u.password or "")
if not password:
    sys.exit("la URI no trae contrasena")
valores = {
    "PGHOST": host,
    "PGPORT": str(u.port or 5432),
    "PGUSER": user,
    "PGDATABASE": (u.path or "/postgres").lstrip("/") or "postgres",
    "PGPASSWORD": password,
    "PGSSLMODE": modo,
}
if rootcert:
    valores["PGSSLROOTCERT"] = unquote(rootcert)
for k, v in valores.items():
    print(f"export {k}={shlex.quote(v)}")
print(f"export QTPILLO_REF={shlex.quote(ref)}")
print(f"export QTPILLO_TLS_IDENTITY={shlex.quote({'require': 'not-verified', 'verify-ca': 'chain-verified', 'verify-full': 'verified'}[modo])}")
print("export QTPILLO_TLS_TRANSPORT=ok")
print("export QTPILLO_SSL_ENFORCEMENT=ok")
PY
)" || { echo 'Credencial, ref o TLS rechazados.' >&2; exit 2; }
eval "$PARSEADO"
unset PARSEADO URL REFS

printf 'Destino: %s (usuario %s, sslmode %s)\n' "$PGHOST" "$PGUSER" "$PGSSLMODE"
if [ "$COMPROBAR" = 1 ]; then
  echo 'Credencial, ref, host, usuario y TLS validos; no se conecto.'
  exit 0
fi

WORK="$(mktemp -d)"
trap 'rm -rf "$WORK"' EXIT

run_preflight() {
  local gate="$1" preflight_line
  if ! preflight_line="$(psql -X -w -v ON_ERROR_STOP=1 -v "expected_ref=$QTPILLO_REF" -A -t -q -F '|' 2>"$WORK/preflight.err" <<'SQL'
begin;
set transaction read only;
select
  case when current_user = 'postgres'
         and (session_user = 'postgres' or session_user = 'postgres.' || :'expected_ref')
       then 'ok' else 'fail' end,
  case when coalesce((select ssl from pg_stat_ssl where pid = pg_backend_pid()), false)
       then 'ok' else 'fail' end,
  current_setting('server_version'),
  case when (select count(*) from pg_extension
              where extname in ('pg_jsonschema', 'postgis', 'vector')) = 3
       then 'ok' else 'fail' end,
  case when exists (select 1 from pg_extension where extname = 'pgtap')
       then 'ok' else 'missing' end,
  case when (select count(*) from supabase_migrations.schema_migrations
              where version in ('20260916000400', '20260916000500')) = 2
       then 'ok' else 'fail' end,
  case when
       exists (select 1 from information_schema.columns
                where table_schema = 'public' and table_name = 'reportes'
                  and column_name = 'cliente_integracion_id')
       and exists (select 1 from information_schema.columns
                    where table_schema = 'antifraude'
                      and table_name = 'evidencia_embeddings'
                      and column_name = 'revision_modelo')
       and to_regprocedure('antifraude._ca5_modelo_perfil(uuid,uuid,text)') is not null
       and to_regprocedure('antifraude._ca5_validar_contexto(uuid,uuid,uuid,text)') is not null
       and to_regprocedure('antifraude.fijar_embedding_ca5(uuid,uuid,uuid,text,extensions.vector)') is not null
       and to_regprocedure('antifraude.obtener_embedding_ca5(uuid,uuid,uuid,text)') is not null
       and to_regprocedure('antifraude.buscar_near_duplicates_ca5(uuid,uuid,uuid,text,integer)') is not null
       and to_regprocedure('public.marcar_analisis_incompleto_definitivo(uuid,text,text)') is not null
       and to_regprocedure('antifraude.perfil_vigente()') is not null
       and to_regprocedure('antifraude.perfil_por_id(uuid)') is not null
       then 'ok' else 'fail' end,
  case when
       (select count(*) from public.modelos_ia
         where clave = 'embedding-dinov2-base-f9e44c8'
           and version = 'f9e44c814b77203eaa57a6bdbbd535f21ede1415'
           and dimension_embedding = 768 and licencia = 'Apache-2.0') = 1
       and (select count(*) from public.configuraciones
             where clave = 'pipeline' and version = 5
               and vigente_hasta is null) = 1
       and (select count(*) from antifraude.perfiles_ejecucion
             where clave = 'perfil-2026-09-v5' and estado = 'vigente') = 1
       and (select count(*) from antifraude.perfil_modelos pm
             join antifraude.perfiles_ejecucion p on p.id = pm.perfil_id
             join public.modelos_ia m on m.id = pm.modelo_id
             where p.clave = 'perfil-2026-09-v5'
               and m.clave = 'embedding-dinov2-base-f9e44c8'
               and pm.etapa in ('embeddings', 'duplicados')) = 2
       then 'ok' else 'fail' end;
rollback;
SQL
  )"; then
    echo "Preflight bloqueado ($gate): no se pudo completar la consulta read-only." >&2
    return 1
  fi

  local identidad backend_tls version extensiones pgtap migraciones objetos readiness
  IFS='|' read -r identidad backend_tls version extensiones pgtap migraciones objetos readiness <<<"$preflight_line"
  if [ -z "${identidad:-}" ] || [ -z "${backend_tls:-}" ] || [ -z "${version:-}" ] \
      || [ -z "${extensiones:-}" ] || [ -z "${pgtap:-}" ] \
      || [ -z "${migraciones:-}" ] || [ -z "${objetos:-}" ] || [ -z "${readiness:-}" ]; then
    echo "Preflight bloqueado ($gate): respuesta incompleta." >&2
    return 1
  fi

  local snapshot=not_required smoke=not_required db_ok=1 gate_ok=1
  [ "$identidad" = ok ] || db_ok=0
  [ "${QTPILLO_TLS_TRANSPORT:-fail}" = ok ] || db_ok=0
  [ "${QTPILLO_SSL_ENFORCEMENT:-fail}" = ok ] || db_ok=0
  [ "$extensiones" = ok ] || db_ok=0
  [ "$migraciones" = ok ] || db_ok=0
  [ "$objetos" = ok ] || db_ok=0

  if [ "$gate" = pgtap ] && [ "$PGTAP_MODE" = strict ] && [ "$pgtap" != ok ]; then
    gate_ok=0
  fi
  if [ "$gate" = activation ]; then
    [ "$readiness" = ok ] || gate_ok=0
    if [ -n "${DINOV2_MODELO_DIR:-}" ]; then
      if PYTHONPATH="$ROOT/services/worker/src${PYTHONPATH:+:$PYTHONPATH}" \
          "$PYTHON" "$ROOT/services/worker/scripts/descargar_dinov2.py" \
          --check-only --model-dir "$DINOV2_MODELO_DIR" \
          >"$WORK/dinov2.out" 2>"$WORK/dinov2.err"; then
        snapshot=ok
      else
        snapshot=fail
      fi
    else
      snapshot=missing
    fi
    if [ "$snapshot" = ok ]; then
      if PYTHONPATH="$ROOT/services/worker/src${PYTHONPATH:+:$PYTHONPATH}" \
          DINOV2_MODELO_DIR="$DINOV2_MODELO_DIR" \
          "$PYTHON" -m pytest "$ROOT/services/worker/tests/test_dinov2_smoke.py" -m model -q \
          >"$WORK/dinov2-smoke.out" 2>"$WORK/dinov2-smoke.err"; then
        smoke=ok
      else
        smoke=fail
      fi
    else
      smoke=not_run
    fi
    [ "$snapshot" = ok ] || gate_ok=0
    [ "$smoke" = ok ] || gate_ok=0
  fi
  [ "$db_ok" = 1 ] || gate_ok=0

  printf 'Preflight gate=%s identidad=%s tls_transport=%s tls_identity=%s ssl_enforcement=%s backend_tls=%s version=%s extensiones=%s pgtap=%s migraciones_ca5=%s objetos_ca5=%s readiness_ca5=%s snapshot_dinov2=%s smoke_dinov2=%s\n' \
    "$gate" "$identidad" "${QTPILLO_TLS_TRANSPORT:-fail}" "${QTPILLO_TLS_IDENTITY:-unknown}" \
    "${QTPILLO_SSL_ENFORCEMENT:-fail}" "$backend_tls" "$version" "$extensiones" "$pgtap" \
    "$migraciones" "$objetos" "$readiness" "$snapshot" "$smoke"

  if [ "$gate_ok" != 1 ]; then
    echo "Preflight bloqueado ($gate): no se cumplen los guards del gate solicitado." >&2
    return 1
  fi
  echo "Preflight aprobado ($gate); no se ejecutaron migraciones ni pruebas pgTAP."
}

if [ "$PREFLIGHT" = 1 ]; then
  run_preflight "$GATE"
  exit $?
fi

# Un gate pgTAP explícito separa la disponibilidad de la base y pgTAP del
# snapshot local. Por eso T2/T3 nunca exigen DINOV2_MODELO_DIR ni el smoke.
run_preflight pgtap

if [ "${#ARCHIVOS[@]}" -eq 0 ]; then
  for t in "$ROOT"/supabase/tests/*.sql; do ARCHIVOS+=("$t"); done
fi

total_ok=0; total_nok=0; fallidos=()
for t in "${ARCHIVOS[@]}"; do
  [ -f "$t" ] || t="$ROOT/supabase/tests/$t"
  [ -f "$t" ] || { printf 'No existe: %s\n' "$t" >&2; exit 2; }
  nombre="$(basename "$t")"
  preparado="$WORK/$nombre"
  salida="$WORK/$nombre.tap"
  "$PYTHON" - "$t" "$preparado" "$PGTAP_MODE" <<'PY'
import re, sys
from pathlib import Path

origen = Path(sys.argv[1])
destino = Path(sys.argv[2])
modo = sys.argv[3]
sql = origen.read_text(encoding="utf-8")
cabecera = "begin;\n"
if modo == "isolated-transactional":
    cabecera += "create extension if not exists pgtap with schema extensions;\n"
cabecera += "set local search_path = public, extensions;\nset local statement_timeout = '60s';"
sql, n = re.subn(r"(?im)^begin;", lambda _: cabecera, sql, count=1)
if n != 1:
    raise SystemExit(f"{origen.name}: falta begin;")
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

unset PGPASSWORD PGSSLROOTCERT
printf '\nREMOTO TOTAL ok=%s not_ok=%s archivos con fallos=%s\n' "$total_ok" "$total_nok" "${#fallidos[@]}"
[ "${#fallidos[@]}" -eq 0 ]

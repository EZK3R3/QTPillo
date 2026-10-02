#!/usr/bin/env bash
# =============================================================================
# QTPillo · arnés local: aplica las migraciones sobre un PostgreSQL 17 sin Docker
# =============================================================================
# Uso (desde la raíz del repo, en Git Bash):
#   PGPASSWORD=<pwd> infra/pg-harness/run.sh            # migraciones + seed + idempotencia
#   PGPASSWORD=<pwd> infra/pg-harness/run.sh --tests    # ... y además las pruebas pgTAP
#   PGPASSWORD=<pwd> infra/pg-harness/run.sh --keep     # no borra la base al terminar
# Variables: PGHOST (127.0.0.1) PGPORT (5432) PGUSER (postgres) HARNESS_DB (qtpillo_harness)
#            HARNESS_PASSES (3) — pasadas de idempotencia
#            HARNESS_ORDEN (estandar | remoto) — orden de aplicación de las migraciones
#            HARNESS_HASTA (<version>) — última versión que se aplica
#            HARNESS_REMOTO_ULTIMA (20260910000100) y HARNESS_REMOTO_OMITIDAS
#            (20260909000099) — historial aplicado en el remoto, para HARNESS_ORDEN=remoto
#            HARNESS_REMOTO_REPARADAS (vacía) — versiones registradas en el historial remoto sin
#            ejecutar su archivo (`supabase migration repair --status applied`); en orden remoto
#            no se aplican nunca
#            HARNESS_HUELLA (<archivo>) — escribe la huella del catálogo tras las migraciones
#            HARNESS_PRUEBAS (vacía = todas) — con --tests, solo los archivos de supabase/tests
#            cuyo nombre casa con alguno de estos patrones separados por espacio
#            (p. ej. "04_* 48_* 104_*"); la suite completa la corre el CI
#            HARNESS_POSTGIS (stubs | real) — stubs (por defecto): stubs_postgis.sql y
#            adapt_postgis.sed; real: la extensión postgis del clúster, sin stubs ni
#            sustituciones de PostGIS
# Con --tests, además de pgTAP, carga cada perfil con qtpillo_pixelguard.perfil.cargar_perfil.
# Qué verifica y qué no: infra/pg-harness/README.md
# =============================================================================
set -euo pipefail

export PGCLIENTENCODING=UTF8          # psql en Windows toma el codepage de consola; sin esto falla con «WIN1252»
export PGHOST="${PGHOST:-127.0.0.1}"
export PGPORT="${PGPORT:-5432}"
export PGUSER="${PGUSER:-postgres}"
export PGCONNECT_TIMEOUT=5
DB="${HARNESS_DB:-qtpillo_harness}"
PASSES="${HARNESS_PASSES:-3}"
ORDEN="${HARNESS_ORDEN:-estandar}"
HASTA="${HARNESS_HASTA:-}"
REMOTO_ULTIMA="${HARNESS_REMOTO_ULTIMA:-20260910000100}"
REMOTO_OMITIDAS="${HARNESS_REMOTO_OMITIDAS-20260909000099}"
REMOTO_REPARADAS="${HARNESS_REMOTO_REPARADAS:-}"
HUELLA="${HARNESS_HUELLA:-}"
POSTGIS="${HARNESS_POSTGIS:-stubs}"
# read -a no expande comodines: los patrones se comparan con [[ == ]] contra cada nombre.
read -r -a PATRONES_PRUEBAS <<< "${HARNESS_PRUEBAS:-}"
RUN_TESTS=0; KEEP=0
for a in "$@"; do
  case "$a" in
    --tests) RUN_TESTS=1;;
    --keep) KEEP=1;;
    *) printf 'Argumento desconocido: %s\n' "$a" >&2; exit 2;;
  esac
done
# Solo bases desechables locales. El nombre también se interpola como identificador SQL.
[[ "$PGHOST" =~ ^(127\.0\.0\.1|localhost|::1)$ ]] || { echo 'El arnés exige PostgreSQL local.' >&2; exit 2; }
[[ "$DB" =~ ^qtpillo_harness(_[a-z0-9_]+)?$ ]] || { echo 'HARNESS_DB debe ser qtpillo_harness o qtpillo_harness_<sufijo>.' >&2; exit 2; }
[[ "$PASSES" =~ ^[1-9][0-9]*$ ]] || { echo 'HARNESS_PASSES debe ser un entero positivo.' >&2; exit 2; }
[[ "$ORDEN" =~ ^(estandar|remoto)$ ]] || { echo 'HARNESS_ORDEN debe ser estandar o remoto.' >&2; exit 2; }
[[ -z "$HASTA" || "$HASTA" =~ ^[0-9]{14}$ ]] || { echo 'HARNESS_HASTA debe ser una versión de 14 dígitos.' >&2; exit 2; }
[[ "$REMOTO_ULTIMA" =~ ^[0-9]{14}$ ]] || { echo 'HARNESS_REMOTO_ULTIMA debe ser una versión de 14 dígitos.' >&2; exit 2; }
[[ "$REMOTO_OMITIDAS" =~ ^([0-9]{14}( [0-9]{14})*)?$ ]] || { echo 'HARNESS_REMOTO_OMITIDAS debe ser una lista de versiones de 14 dígitos separadas por espacio.' >&2; exit 2; }
[[ "$REMOTO_REPARADAS" =~ ^([0-9]{14}( [0-9]{14})*)?$ ]] || { echo 'HARNESS_REMOTO_REPARADAS debe ser una lista de versiones de 14 dígitos separadas por espacio.' >&2; exit 2; }
[[ "$POSTGIS" =~ ^(stubs|real)$ ]] || { echo 'HARNESS_POSTGIS debe ser stubs o real.' >&2; exit 2; }
PYTHON="${PYTHON:-python}"
if [ "$RUN_TESTS" = 1 ]; then "$PYTHON" --version >/dev/null; fi

ROOT="$(cd "$(dirname "$0")/../.." && pwd)"
HARNESS="$ROOT/infra/pg-harness"
CACHE="$HARNESS/.cache"
WORK="$CACHE/work/$DB"          # por base: dos corridas simultáneas con HARNESS_DB distinto no comparten salidas
mkdir -p "$WORK"

psql_db() { psql -w -v ON_ERROR_STOP=1 -q -d "$DB" -c "set client_min_messages = warning" "$@"; }
log() { printf '\n== %s ==\n' "$*"; }

log "Base $DB (recreada)"
psql -w -v ON_ERROR_STOP=1 -q -d postgres -c "drop database if exists $DB with (force)"
psql -w -v ON_ERROR_STOP=1 -q -d postgres -c "create database $DB encoding 'UTF8'"

log "Stubs de plataforma · PostGIS $POSTGIS"
psql_db -f "$HARNESS/stubs.sql"
if [ "$POSTGIS" = stubs ]; then
  psql_db -f "$HARNESS/stubs_postgis.sql"
else
  # La extensión la crea el lote 01 (`create extension if not exists postgis with schema
  # extensions`); aquí solo se comprueba que el clúster la tiene instalada.
  if [ "$(psql_db -Atc "select count(*) from pg_available_extensions where name = 'postgis'")" != 1 ]; then
    echo 'HARNESS_POSTGIS=real exige la extensión postgis instalada en el clúster.' >&2
    exit 2
  fi
fi

# pgTAP como SQL plano en el esquema `tap` (sin instalar la extensión). El SQL corre como superusuario:
# el archivo de PGXN se comprueba contra su SHA-256 fijado antes de descomprimirlo, y la caché se regenera
# desde el archivo verificado si no coincide. Fuente del hash: sha256sum del pgtap-1.3.3.zip descargado de
# api.pgxn.org (idéntico en dos descargas independientes); al cambiar de versión se recalcula y se fija aquí.
PGTAP_VERSION=1.3.3
PGTAP_ZIP_SHA256=64f38f994d92435a7277327ef153e9cd1531fa8e0990e7d6c06dda448c7d41f3
sha256_de() {
  if command -v sha256sum >/dev/null 2>&1; then sha256sum "$1" | awk '{print $1}'
  else shasum -a 256 "$1" | awk '{print $1}'; fi
}
if [ "$RUN_TESTS" = 1 ]; then
  PGTAP_ZIP="$CACHE/pgtap.zip"
  PGTAP_SQL="$CACHE/pgtap.sql"
  PGTAP_SQL_SELLO="$CACHE/pgtap.sql.sha256"   # hash del zip del que se generó pgtap.sql
  if [ ! -f "$PGTAP_ZIP" ] || [ "$(sha256_de "$PGTAP_ZIP")" != "$PGTAP_ZIP_SHA256" ]; then
    log "Descargando pgTAP $PGTAP_VERSION"
    rm -f "$PGTAP_ZIP" "$PGTAP_SQL" "$PGTAP_SQL_SELLO"
    curl --fail --silent --show-error --location -o "$PGTAP_ZIP.tmp" \
      "https://api.pgxn.org/dist/pgtap/$PGTAP_VERSION/pgtap-$PGTAP_VERSION.zip"
    if [ "$(sha256_de "$PGTAP_ZIP.tmp")" != "$PGTAP_ZIP_SHA256" ]; then
      rm -f "$PGTAP_ZIP.tmp"
      echo "pgTAP $PGTAP_VERSION: el SHA-256 del archivo descargado no coincide con el fijado en run.sh." >&2
      exit 2
    fi
    mv "$PGTAP_ZIP.tmp" "$PGTAP_ZIP"
  fi
  if [ ! -f "$PGTAP_SQL" ] || [ "$(cat "$PGTAP_SQL_SELLO" 2>/dev/null)" != "$PGTAP_ZIP_SHA256" ]; then
    rm -rf "$CACHE/pgtap-$PGTAP_VERSION"
    (cd "$CACHE" && unzip -o -q pgtap.zip)
    sed -e 's/__OS__/linux/g' -e 's/__VERSION__/1.3/g' "$CACHE/pgtap-$PGTAP_VERSION/sql/pgtap.sql.in" > "$PGTAP_SQL"
    printf '%s\n' "$PGTAP_ZIP_SHA256" > "$PGTAP_SQL_SELLO"
  fi
  log "pgTAP"
  psql_db -c "create schema if not exists tap" -c "set search_path = tap, public" -f "$PGTAP_SQL" >/dev/null
  # Los roles de cliente (set local role ...) tienen que poder resolver ok(), is(), etc.
  psql_db -c "grant usage on schema tap to public"
fi

# Migraciones adaptadas
SED_SCRIPTS=(-f "$HARNESS/adapt.sed")
if [ "$POSTGIS" = stubs ]; then SED_SCRIPTS+=(-f "$HARNESS/adapt_postgis.sed"); fi
adapt() { sed "${SED_SCRIPTS[@]}" "$1" > "$WORK/$(basename "$1")"; echo "$WORK/$(basename "$1")"; }

version() { local b; b="$(basename "$1")"; printf '%s' "${b%%_*}"; }

# Orden estándar: por nombre de archivo, como `supabase db reset`.
# Orden remoto: primero las versiones ya aplicadas en el remoto (<= HARNESS_REMOTO_ULTIMA
# y fuera de HARNESS_REMOTO_OMITIDAS) y después las pendientes, ambas por nombre; es el
# orden en que `supabase db push --include-all` deja el historial remoto. Las versiones de
# HARNESS_REMOTO_REPARADAS figuran como aplicadas en el remoto sin haber ejecutado su archivo
# (su contenido entró por otra migración): no se aplican en orden remoto.
# HARNESS_HASTA excluye en ambos órdenes toda versión posterior.
migraciones() {
  local f v
  local todas=("$ROOT"/supabase/migrations/*.sql)
  if [ "$ORDEN" = estandar ]; then
    for f in "${todas[@]}"; do
      v="$(version "$f")"
      [[ -n "$HASTA" && "$v" > "$HASTA" ]] && continue
      printf '%s\n' "$f"
    done
    return
  fi
  for f in "${todas[@]}"; do
    v="$(version "$f")"
    [[ -n "$HASTA" && "$v" > "$HASTA" ]] && continue
    [[ " $REMOTO_REPARADAS " == *" $v "* ]] && continue
    [[ "$v" > "$REMOTO_ULTIMA" ]] && continue
    [[ " $REMOTO_OMITIDAS " == *" $v "* ]] && continue
    printf '%s\n' "$f"
  done
  for f in "${todas[@]}"; do
    v="$(version "$f")"
    [[ -n "$HASTA" && "$v" > "$HASTA" ]] && continue
    [[ " $REMOTO_REPARADAS " == *" $v "* ]] && continue
    if [[ "$v" > "$REMOTO_ULTIMA" || " $REMOTO_OMITIDAS " == *" $v "* ]]; then
      printf '%s\n' "$f"
    fi
  done
}

apply_all() {
  local f
  while IFS= read -r f; do
    printf '  %s\n' "$(basename "$f")"
    psql_db -f "$(adapt "$f")" >/dev/null
  done < <(migraciones)
}

for ((p = 1; p <= PASSES; p++)); do
  log "Migraciones · pasada $p de $PASSES · orden $ORDEN${HASTA:+ · hasta $HASTA}"
  apply_all
done

if [ -n "$HUELLA" ]; then
  log "Huella del catálogo → $HUELLA"
  psql -X -w -v ON_ERROR_STOP=1 -q -d "$DB" -f "$HARNESS/huella_catalogo.sql" > "$HUELLA"
  printf '  %s líneas\n' "$(wc -l < "$HUELLA" | tr -d ' ')"
fi

log "Seed de demo (2 pasadas: la segunda debe ser un no-op)"
psql_db -f "$(adapt "$ROOT/supabase/seed.sql")" >/dev/null
psql_db -f "$(adapt "$ROOT/supabase/seed.sql")" >/dev/null

log "Inventario"
psql_db -Atc "select 'tablas ' || n.nspname || ': ' || count(*) from pg_tables t join pg_namespace n on n.nspname = t.schemaname where n.nspname in ('public','antifraude') group by n.nspname order by 1" \
        -Atc "select 'enums public: ' || count(*) from pg_type t join pg_namespace n on n.oid = t.typnamespace where n.nspname = 'public' and t.typtype = 'e'" \
        -Atc "select 'vistas: ' || count(*) from pg_views where schemaname in ('public','antifraude')" \
        -Atc "select 'funciones: ' || count(*) from pg_proc p join pg_namespace n on n.oid = p.pronamespace where n.nspname in ('public','antifraude')" \
        -Atc "select 'politicas RLS: ' || count(*) from pg_policies where schemaname in ('public','antifraude')" \
        -Atc "select 'jobs cron: ' || count(*) from cron.job" \
        -Atc "select 'reportes demo: ' || count(*) from public.reportes"

EXIT_STATUS=0
if [ "$RUN_TESTS" = 1 ]; then
  log "Pruebas pgTAP"
  "$PYTHON" "$ROOT/packages/contracts/check_contracts.py" --export-query > "$WORK/contracts-query.sql"
  total_ok=0; total_fail=0; failed_files=()
  for t in "$ROOT"/supabase/tests/*.sql; do
    if [ "${#PATRONES_PRUEBAS[@]}" -gt 0 ]; then
      incluida=0
      for patron in "${PATRONES_PRUEBAS[@]}"; do
        # shellcheck disable=SC2053 — el patrón se compara como glob a propósito.
        [[ "$(basename "$t")" == $patron ]] && incluida=1
      done
      [ "$incluida" = 1 ] || continue
    fi
    # -At: sin alineacion ni cabeceras, para que cada linea TAP empiece en la columna 0.
    output_file="$WORK/$(basename "$t").tap"
    export_file="$WORK/$(basename "$t").jsonl"
    test_file="$WORK/test_$(basename "$t")"
    "$PYTHON" "$HARNESS/prepare_test.py" "$(adapt "$t")" "$test_file" "$WORK/contracts-query.sql" "$export_file"
    process_failed=0
    psql -X -w -q -At -d "$DB" -v ON_ERROR_STOP=1 -c "set search_path = public, tap, extensions" -f "$test_file" >"$output_file" 2>&1 || process_failed=1
    out="$(cat "$output_file")"
    ok=$(printf '%s\n' "$out" | grep -c '^ok ' || true)
    nok=$(printf '%s\n' "$out" | grep -c '^not ok ' || true)
    # 'ERROR:' con dos puntos: las descripciones de los tests contienen «error_codigo».
    err=$(printf '%s\n' "$out" | grep -c 'ERROR:' || true)
    printf '  %-40s ok=%-3s not_ok=%-3s errores=%s\n' "$(basename "$t")" "$ok" "$nok" "$err"
    total_ok=$((total_ok + ok)); total_fail=$((total_fail + nok))
    if ! "$PYTHON" "$HARNESS/tap_check.py" "$output_file" >/dev/null || [ "$process_failed" != 0 ] || ! "$PYTHON" "$ROOT/packages/contracts/check_contracts.py" --validate-export "$export_file"; then
      failed_files+=("$(basename "$t")")
      EXIT_STATUS=1
      printf '%s\n' "$out" | tail -40 | sed 's/^/      /'
    fi
  done
  printf '\nTOTAL ok=%s not_ok=%s archivos con fallos=%s\n' "$total_ok" "$total_fail" "${#failed_files[*]}"

  # Cada perfil vigente o retirado, leido como el worker, pasa por el loader de PixelGuard.
  log "Perfiles con el loader de PixelGuard (cargar_perfil)"
  psql -X -w -q -At -d "$DB" -v ON_ERROR_STOP=1 -c "set role qtpillo_worker" \
       -c "select coalesce(json_agg(to_jsonb(p) || jsonb_build_object('estado', pe.estado) order by pe.clave), '[]'::json)
             from antifraude.perfiles_ejecucion pe
            cross join lateral antifraude.perfil_por_id(pe.id) p
            where pe.estado in ('vigente', 'retirado')" > "$WORK/perfiles.json"
  "$PYTHON" "$HARNESS/cargar_perfiles.py" "$WORK/perfiles.json" || EXIT_STATUS=1
fi
if [ "$KEEP" = 0 ]; then
  psql -w -q -d postgres -c "drop database if exists $DB with (force)"
  log "Base $DB eliminada (usa --keep para conservarla)"
fi
exit "$EXIT_STATUS"

#!/usr/bin/env bash
# Arranque y pruebas de Supabase local en CI con reintentos ante límites del registro de imágenes.
#
# Los runners compartidos de GitHub descargan muchas imágenes a la vez y los registros limitan ráfagas
# por IP ("toomanyrequests"), así que el arranque se corta aunque el código esté bien. La acción
# supabase/setup-cli fija SUPABASE_INTERNAL_IMAGE_REGISTRY=ghcr.io; sin esa variable, el CLI usa su
# registro por defecto (public.ecr.aws) con su propio respaldo por imagen. Cada reintento rota el
# registro: el del CLI, ghcr.io y Docker Hub, cada uno con su propia cuota. Las imágenes ya descargadas
# quedan en caché.
#
# Uso: scripts/supabase_ci.sh start | test
#   start  arranca solo los servicios que usan las pruebas de base (reintenta ante cualquier fallo).
#   test   corre pgTAP; reintenta únicamente si el fallo es de descarga de imágenes, nunca si falla una
#          prueba (un fallo real de pgTAP sale a la primera con su código).
set -uo pipefail

INTENTOS="${SUPABASE_CI_INTENTOS:-5}"
# Servicios que las pruebas de base no necesitan: interfaz, correo, imágenes, funciones, analítica y
# pooler. Postgres, Auth, Storage, Kong, PostgREST y Realtime siguen arrancando.
EXCLUIDOS="imgproxy,mailpit,studio,edge-runtime,logflare,vector,supavisor,postgres-meta"

espera() { sleep $(( $1 * 30 )); }

# Registro por intento: vacío = el del CLI (sin la variable); después los registros con cuota propia.
REGISTROS=("" "ghcr.io" "docker.io")

usar_registro() {
  local registro="${REGISTROS[$(( ($1 - 1) % ${#REGISTROS[@]} ))]}"
  if [ -n "$registro" ]; then
    export SUPABASE_INTERNAL_IMAGE_REGISTRY="$registro"
  else
    unset SUPABASE_INTERNAL_IMAGE_REGISTRY
  fi
  echo "intento $1: registro de imágenes ${registro:-por defecto del CLI}" >&2
}

# Cada paso de un workflow corre en una shell nueva y hereda GITHUB_ENV, donde setup-cli dejó ghcr.io:
# el registro que funcionó se escribe siempre (vacío = el del CLI) para que `supabase db reset` y
# `supabase test db` usen las mismas imágenes ya descargadas.
fijar_registro_para_pasos_siguientes() {
  [ -n "${GITHUB_ENV:-}" ] || return 0
  echo "SUPABASE_INTERNAL_IMAGE_REGISTRY=${SUPABASE_INTERNAL_IMAGE_REGISTRY:-}" >> "$GITHUB_ENV"
}

arrancar() {
  for intento in $(seq 1 "$INTENTOS"); do
    usar_registro "$intento"
    if supabase start -x "$EXCLUIDOS"; then
      fijar_registro_para_pasos_siguientes
      return 0
    fi
    echo "supabase start falló (intento ${intento}/${INTENTOS}); se detiene y se reintenta" >&2
    supabase stop --no-backup >/dev/null 2>&1 || true
    [ "$intento" -lt "$INTENTOS" ] && espera "$intento"
  done
  return 1
}

probar() {
  local salida estado
  salida="$(mktemp)"
  for intento in $(seq 1 "$INTENTOS"); do
    # El primer intento usa el registro heredado del arranque (vacío = el del CLI); los siguientes rotan.
    if [ "$intento" -gt 1 ]; then
      usar_registro "$intento"
    elif [ -z "${SUPABASE_INTERNAL_IMAGE_REGISTRY:-}" ]; then
      unset SUPABASE_INTERNAL_IMAGE_REGISTRY
    fi
    supabase test db 2>&1 | tee "$salida"
    estado=${PIPESTATUS[0]}
    [ "$estado" -eq 0 ] && return 0
    if ! grep -q "toomanyrequests" "$salida"; then
      return "$estado"
    fi
    echo "supabase test db no pudo descargar su imagen (intento ${intento}/${INTENTOS}); se reintenta" >&2
    [ "$intento" -lt "$INTENTOS" ] && espera "$intento"
  done
  return 1
}

case "${1:-}" in
  start) arrancar ;;
  test) probar ;;
  *) echo "uso: $0 start | test" >&2; exit 2 ;;
esac

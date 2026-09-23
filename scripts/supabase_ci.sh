#!/usr/bin/env bash
# Arranque y pruebas de Supabase local en CI con reintentos ante límites del registro de imágenes.
#
# Los runners compartidos de GitHub descargan las imágenes de Supabase desde ghcr.io, que limita
# ráfagas por IP ("toomanyrequests"). El CLI pide muchas imágenes a la vez, así que la ráfaga se corta
# aunque el código esté bien. Las imágenes que ya bajaron quedan en la caché de Docker, de modo que
# cada intento descarga menos y el siguiente suele pasar.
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

arrancar() {
  for intento in $(seq 1 "$INTENTOS"); do
    if supabase start -x "$EXCLUIDOS"; then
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

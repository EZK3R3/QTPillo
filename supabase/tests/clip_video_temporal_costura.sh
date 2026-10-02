#!/usr/bin/env bash
# =============================================================================
# QTPillo · costura productiva del video anonimizado temporal (CA-backoffice-visor-secuencia, T6)
# =============================================================================
# Corre contra una base Postgres REAL (local tras `supabase db reset`), no dobles:
#   - migración 128 aplicada (tabla + bucket + 3 RPCs);
#   - reporte con clip y 6 fotogramas (5 clave + 1 recibida);
#   - `solicitar_video_temporal` crea pendiente y REUTILIZA sin extender;
#   - `registrar_acceso_fotograma_clip` audita y devuelve la ruta;
#   - `url_video_temporal` falla en proceso, entrega listo/vigente y marca+falla vencido;
#   - un rol no validador es denegado;
#   - la auditoría no lleva ruta/sha/URL.
#
# Uso: ./supabase/tests/clip_video_temporal_costura.sh
# Requiere: psql y una base local (SUPABASE_DB_URL o el default de `supabase start`).
set -euo pipefail

DB_URL="${SUPABASE_DB_URL:-postgresql://postgres:postgres@127.0.0.1:54322/postgres}"
PSQL=(psql "$DB_URL" -v ON_ERROR_STOP=1 -qtA)

VALIDADOR="22222222-2222-4222-8222-222222222222"
CIUDADANO="11111111-1111-4111-8111-111111111111"
# Ids frescos por corrida: el trigger del reporte emite custodia y no se borra en cascada.
REP=$(uuidgen | tr 'A-Z' 'a-z')
CLIP_FILE=$(uuidgen | tr 'A-Z' 'a-z')
# El aviso vigente lo genera el seed con id aleatorio: se resuelve en runtime.
AVISO=$("${PSQL[@]}" -c "select id from public.avisos_legales where vigente_hasta is null order by version desc limit 1")

CLAIMS_VAL="{\"sub\":\"$VALIDADOR\",\"role\":\"authenticated\"}"
CLAIMS_CIU="{\"sub\":\"$CIUDADANO\",\"role\":\"authenticated\"}"

paso() { printf '  · %s\n' "$1"; }
ok()   { printf '  ✔ %s\n' "$1"; }
fallo(){ printf '  ✘ %s\n' "$1" >&2; exit 1; }

echo "== costura clip_video_temporal (db=$(printf '%s' "$DB_URL" | sed -E 's#//[^@]*@#//***@#')) =="

# 0) migración aplicada
[[ "$("${PSQL[@]}" -c "select to_regclass('public.clips_videos_temporales')::text")" == "clips_videos_temporales" ]] \
  || fallo "falta la tabla clips_videos_temporales (¿supabase db reset?)"
[[ "$("${PSQL[@]}" -c "select public from storage.buckets where id='evidencias-videos-temporales'")" == "f" ]] \
  || fallo "el bucket evidencias-videos-temporales no es privado"
paso "migración 128 aplicada (tabla + bucket privado)"

# 1) datos: reporte + clip + fotogramas
SHA_AVISO=$("${PSQL[@]}" -c "select sha256 from public.avisos_legales where id='$AVISO' and vigente_hasta is null")
[[ -n "$SHA_AVISO" ]] || fallo "no hay aviso legal vigente $AVISO"
"${PSQL[@]}" <<SQL
begin;
do \$\$ begin perform set_config('request.jwt.claims', '$CLAIMS_CIU', true); end \$\$;
delete from public.clips_videos_temporales where reporte_id = '$REP';
delete from public.clips_fotogramas where reporte_id = '$REP';
delete from public.reportes_clips where reporte_id = '$REP';
delete from public.reportes where id = '$REP';
insert into public.reportes (id, autor_id, ubicacion, aviso_legal_id, consentimiento_hash, origen_captura)
values ('$REP', '$CIUDADANO', st_setsrid(st_makepoint(-75.5, 6.2), 4326)::geography, '$AVISO', '$SHA_AVISO', 'live');
insert into public.reportes_clips
  (reporte_id, ruta_storage, ruta_sha256, sha256_servidor, tamano_bytes, mime, duracion_s, estado)
values ('$REP', '$CIUDADANO/$REP/$CLIP_FILE.mp4', 'ruta-sha', repeat('a', 64), 1000, 'video/mp4', 10, 'procesado');
insert into public.clips_fotogramas
  (reporte_id, tipo, indice, ruta_storage, sha256, tamano_bytes, ancho_px, alto_px)
select '$REP', 'clave', i, '$CIUDADANO/$REP/' || gen_random_uuid() || '_clave_' || i || '.jpg',
       repeat('b', 64), 1000, 640, 480 from generate_series(0, 4) i;
insert into public.clips_fotogramas
  (reporte_id, tipo, indice, ruta_storage, sha256, tamano_bytes, ancho_px, alto_px)
values ('$REP', 'recibida', 0, '$CIUDADANO/$REP/' || gen_random_uuid() || '_recibida_0.jpg', repeat('c', 64), 1000, 640, 480);
commit;
SQL
[[ "$("${PSQL[@]}" -c "select count(*) from public.clips_fotogramas where reporte_id='$REP'")" == "6" ]] \
  || fallo "no se sembraron los 6 fotogramas"
ok "reporte con clip y 6 fotogramas (5 clave + 1 recibida)"

# 2) solicitud: crea pendiente y reutiliza sin extender
SOL=$("${PSQL[@]}" <<SQL
begin;
do \$\$ begin perform set_config('request.jwt.claims', '$CLAIMS_VAL', true); end \$\$;
set local role authenticated;
select solicitud_id from public.solicitar_video_temporal('$REP');
commit;
SQL
)
[[ -n "$SOL" ]] || fallo "no se creó la solicitud"
[[ "$("${PSQL[@]}" -c "select estado from public.clips_videos_temporales where id='$SOL'")" == "pendiente" ]] \
  || fallo "la solicitud no quedó pendiente"

REUTILIZADA=$("${PSQL[@]}" <<SQL
begin;
do \$\$ begin perform set_config('request.jwt.claims', '$CLAIMS_VAL', true); end \$\$;
set local role authenticated;
select reutilizada from public.solicitar_video_temporal('$REP');
commit;
SQL
)
[[ "$REUTILIZADA" == "t" ]] || fallo "la segunda solicitud no reutilizó la activa"
ok "solicitar crea pendiente y reutiliza la activa"

# 3) acceso a fotograma: devuelve bucket/ruta y audita sin sensible
ACCESO=$("${PSQL[@]}" <<SQL
begin;
do \$\$ begin perform set_config('request.jwt.claims', '$CLAIMS_VAL', true); end \$\$;
set local role authenticated;
select bucket || '|' || ttl_segundos from public.registrar_acceso_fotograma_clip(
  (select id from public.clips_fotogramas where reporte_id='$REP' order by tipo, indice limit 1));
commit;
SQL
)
[[ "$ACCESO" == "evidencias-derivadas|300" ]] || fallo "acceso a fotograma inesperado: $ACCESO"
DETALLE=$("${PSQL[@]}" -c "select detalle::text from public.auditoria_log where accion='api.fotograma_clip_accedido' and reporte_id='$REP' order by id desc limit 1")
[[ "$DETALLE" == *"fotograma_id"* && "$DETALLE" != *".jpg"* && "$DETALLE" != *"sha256"* ]] \
  || fallo "la auditoría del fotograma expone datos sensibles: $DETALLE"
ok "acceso a fotograma auditado sin ruta/sha/URL"

# 4) url en proceso -> error
if "${PSQL[@]}" <<SQL >/dev/null 2>&1
begin;
do \$\$ begin perform set_config('request.jwt.claims', '$CLAIMS_VAL', true); end \$\$;
set local role authenticated;
select * from public.url_video_temporal('$SOL');
commit;
SQL
then fallo "url de una solicitud pendiente no falló"; fi
ok "url en proceso falla (no entrega parcial)"

# 5) marcar listo y vigente -> url entrega con ttl <= 300
"${PSQL[@]}" -c "update public.clips_videos_temporales set estado='listo', sha256=repeat('d',64), tamano_bytes=2048, expira_en=now()+interval '15 min' where id='$SOL'" >/dev/null
URL_OK=$("${PSQL[@]}" <<SQL
begin;
do \$\$ begin perform set_config('request.jwt.claims', '$CLAIMS_VAL', true); end \$\$;
set local role authenticated;
select bucket || '|' || (ttl_segundos <= 300)::text from public.url_video_temporal('$SOL');
commit;
SQL
)
[[ "$URL_OK" == "evidencias-videos-temporales|true" ]] || fallo "url vigente inesperada: $URL_OK"
ok "url listo/vigente entrega bucket temporal con ttl <= 300"

# 6) vencida -> devuelve estado vencido (sin re-firmar) y la marca persiste
"${PSQL[@]}" -c "update public.clips_videos_temporales set expira_en=now()-interval '1 min' where id='$SOL'" >/dev/null
VENCIDO=$("${PSQL[@]}" <<SQL
begin;
do \$\$ begin perform set_config('request.jwt.claims', '$CLAIMS_VAL', true); end \$\$;
set local role authenticated;
select estado || '|' || (bucket is null)::text from public.url_video_temporal('$SOL');
commit;
SQL
)
[[ "$VENCIDO" == "vencido|true" ]] || fallo "url vencida inesperada: $VENCIDO"
[[ "$("${PSQL[@]}" -c "select estado from public.clips_videos_temporales where id='$SOL'")" == "vencido" ]] \
  || fallo "la solicitud vencida no quedó marcada"
ok "url vencida devuelve estado vencido sin re-firmar y la marca persiste"

# 7) no validador -> denegado (sentinel) y auditado
DENEGADO=$("${PSQL[@]}" <<SQL
begin;
do \$\$ begin perform set_config('request.jwt.claims', '$CLAIMS_CIU', true); end \$\$;
set local role authenticated;
select estado || '|' || (solicitud_id is null)::text from public.solicitar_video_temporal('$REP');
commit;
SQL
)
[[ "$DENEGADO" == "denegado|true" ]] || fallo "un ciudadano pudo solicitar el video: $DENEGADO"
[[ "$("${PSQL[@]}" -c "select count(*) from public.auditoria_log where accion='api.video_temporal_denegado' and reporte_id='$REP'")" -ge 1 ]] \
  || fallo "la denegación no quedó auditada"
ok "no validador denegado (sentinel) y auditado"

# 8) estado final coherente: no queda copia listo retenida
[[ "$("${PSQL[@]}" -c "select count(*) from public.clips_videos_temporales where reporte_id='$REP' and estado='listo'")" == "0" ]] \
  || fallo "quedó una copia listo al final de la costura"
ok "estado final coherente (sin copias listo retenidas)"

echo "== costura clip_video_temporal OK =="

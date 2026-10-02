#!/usr/bin/env bash
# =============================================================================
# QTPillo · costura productiva de CA-ingesta-clip-video
# =============================================================================
# Ejercita el formato REAL de la base migrada (lotes 119-123) con conexiones como
# produccion (psql a la base local/remota, no un doble): sube un clip + 1-3 fotos
# por la RPC crear_reporte_clip con el JWT de la sesion (request.jwt.claims), y
# comprueba:
#   * 2 reportes (clip + 1 foto y clip + 3 fotos) con numero de expediente y estado recibido;
#   * idempotencia POR MATERIAL: el reintento identico devuelve ya_recibido sin filas nuevas;
#   * material distinto -> reporte_ya_recibido (nunca se informa exito);
#   * WORM del bucket del clip: sin SELECT/UPDATE/DELETE para authenticated, INSERT en la
#     propia carpeta permitido;
#   * aislamiento clip <-> fotogramas por reporte_id (sin mezcla entre reportes);
#   * los originales sembrados en storage.objects dejan pasar la validacion del lote 124
#     (evidencia_no_subida) y la ingesta sigue su curso;
#   * constancia de auditoria reporte_clip.ingerido.
#
# Uso:   bash supabase/tests/clip_costura.sh
#        QTPILLO_COSTURA_DB_URL=postgresql://... bash supabase/tests/clip_costura.sh
# Todo corre en una transaccion que termina en ROLLBACK: no deja filas.
# =============================================================================
set -euo pipefail

DB_URL="${QTPILLO_COSTURA_DB_URL:-postgresql://postgres:postgres@127.0.0.1:54322/postgres}"
TMP="$(mktemp -d)"
trap 'rm -rf "$TMP"' EXIT

UID1="c1c1c1c1-0001-4000-8000-000000000001"
UID2="c1c1c1c1-0002-4000-8000-000000000002"
REP1="d1d1d1d1-0001-4000-8000-000000000001"
REP2="d1d1d1d1-0002-4000-8000-000000000002"

# Bytes con la FIRMA REAL de cada contenedor (ftyp isom / EBML / SOI JPEG); el resto relleno.
mkbox() { local f="$1" magic="$2" n="$3"; printf '%b' "$magic" > "$f"; head -c "$n" /dev/zero >> "$f"; }
mkbox "$TMP/clip1.mp4" '\x00\x00\x00\x18ftypisom' 200000
mkbox "$TMP/clip2.webm" '\x1a\x45\xdf\xa3' 180000
mkbox "$TMP/foto1.jpg" '\xff\xd8\xff\xe0' 120000
mkbox "$TMP/foto2a.jpg" '\xff\xd8\xff\xe0' 110000
mkbox "$TMP/foto2b.jpg" '\xff\xd8\xff\xe0' 130000
mkbox "$TMP/foto2c.jpg" '\xff\xd8\xff\xe0' 140000

# sha256 y tamano REALES de los bytes, calculados como los calcularia el servidor.
sha_of() { if command -v shasum >/dev/null 2>&1; then shasum -a 256 "$1" | awk '{print $1}'; else sha256sum "$1" | awk '{print $1}'; fi; }
size_of() { wc -c < "$1" | tr -d ' '; }
SHA_C1="$(sha_of "$TMP/clip1.mp4")"; TAM_C1="$(size_of "$TMP/clip1.mp4")"
SHA_C2="$(sha_of "$TMP/clip2.webm")"; TAM_C2="$(size_of "$TMP/clip2.webm")"
SHA_F1="$(sha_of "$TMP/foto1.jpg")"; TAM_F1="$(size_of "$TMP/foto1.jpg")"
SHA_F2A="$(sha_of "$TMP/foto2a.jpg")"; TAM_F2A="$(size_of "$TMP/foto2a.jpg")"
SHA_F2B="$(sha_of "$TMP/foto2b.jpg")"; TAM_F2B="$(size_of "$TMP/foto2b.jpg")"
SHA_F2C="$(sha_of "$TMP/foto2c.jpg")"; TAM_F2C="$(size_of "$TMP/foto2c.jpg")"

echo "== costura clip contra $DB_URL =="

psql "$DB_URL" -X -v ON_ERROR_STOP=1 \
  -v uid1="$UID1" -v uid2="$UID2" -v rep1="$REP1" -v rep2="$REP2" \
  -v sha_c1="$SHA_C1" -v tam_c1="$TAM_C1" -v sha_c2="$SHA_C2" -v tam_c2="$TAM_C2" \
  -v sha_f1="$SHA_F1" -v tam_f1="$TAM_F1" \
  -v sha_f2a="$SHA_F2A" -v tam_f2a="$TAM_F2A" \
  -v sha_f2b="$SHA_F2B" -v tam_f2b="$TAM_F2B" \
  -v sha_f2c="$SHA_F2C" -v tam_f2c="$TAM_F2C" \
  -f - <<'SQL'
begin;

-- 0. Precondiciones de los objetos del CA.
select 1 / (case when
       (select public from storage.buckets where id = 'evidencias-clips-originales') = false
   and (select file_size_limit from storage.buckets where id = 'evidencias-clips-originales') = 33554432
   and (select allowed_mime_types from storage.buckets where id = 'evidencias-clips-originales')
       = array['video/mp4','video/webm']
   and exists (select 1 from pg_policies where schemaname='storage' and tablename='objects'
                and policyname='clips_insert_propia_carpeta')
   and to_regclass('public.reportes_clips') is not null
   and to_regprocedure('public.crear_reporte_clip(uuid,jsonb,uuid,text,text,jsonb,jsonb,numeric,timestamptz,jsonb,public.tipo_vehiculo,text,text,text,text,jsonb)') is not null
   and to_regprocedure('public.constancia_clip(uuid,text)') is not null
  then 1 else 0 end) as precondiciones;

insert into auth.users (instance_id, id, aud, role, email, created_at, updated_at)
values ('00000000-0000-0000-0000-000000000000', :'uid1', 'authenticated', 'authenticated', 'costura1@clip.test', now(), now()),
       ('00000000-0000-0000-0000-000000000000', :'uid2', 'authenticated', 'authenticated', 'costura2@clip.test', now(), now())
on conflict (id) do nothing;

-- 0.b) Sembrar en Storage los originales que la PWA sube ANTES de crear el reporte, con
-- la misma sesion autenticada y la carpeta productiva <uid>/<reporte_id>/. Desde el lote
-- 124 crear_reporte_clip() exige que cada original exista en storage.objects, vigente y
-- con el tamano declarado (evidencia_no_subida, P0001); sin esta siembra la RPC de ingesta
-- no podria ejercitar su costura.
set local role authenticated;
select set_config('request.jwt.claims', json_build_object('sub', :'uid1', 'role', 'authenticated')::text, true);
insert into storage.objects (bucket_id, name, owner, metadata)
values ('evidencias-originales',
        :'uid1' || '/' || :'rep1' || '/aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa.jpg',
        :'uid1', jsonb_build_object('size', :'tam_f1'::int, 'mimetype', 'image/jpeg'));
reset role; select set_config('request.jwt.claims', '', true);

set local role authenticated;
select set_config('request.jwt.claims', json_build_object('sub', :'uid2', 'role', 'authenticated')::text, true);
insert into storage.objects (bucket_id, name, owner, metadata)
values ('evidencias-originales',
        :'uid2' || '/' || :'rep2' || '/aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa.jpg',
        :'uid2', jsonb_build_object('size', :'tam_f2a'::int, 'mimetype', 'image/jpeg')),
       ('evidencias-originales',
        :'uid2' || '/' || :'rep2' || '/bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb.jpg',
        :'uid2', jsonb_build_object('size', :'tam_f2b'::int, 'mimetype', 'image/jpeg')),
       ('evidencias-originales',
        :'uid2' || '/' || :'rep2' || '/cccccccc-cccc-4ccc-8ccc-cccccccccccc.jpg',
        :'uid2', jsonb_build_object('size', :'tam_f2c'::int, 'mimetype', 'image/jpeg'));
reset role; select set_config('request.jwt.claims', '', true);

-- 1. Reporte 1: clip mp4 + 1 foto, con el JWT del ciudadano.
set local role authenticated;
select set_config('request.jwt.claims', json_build_object('sub', :'uid1', 'role', 'authenticated')::text, true);
select * from public.crear_reporte_clip(
  :'rep1'::uuid,
  jsonb_build_object('lat', 6.25, 'lon', -75.56),
  (select id from public.avisos_legales where vigente_hasta is null limit 1),
  (select sha256 from public.avisos_legales where vigente_hasta is null limit 1),
  'live',
  jsonb_build_array(jsonb_build_object(
    'ruta_storage', :'uid1' || '/' || :'rep1' || '/aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa.jpg',
    'mime', 'image/jpeg', 'tamano_bytes', :'tam_f1'::int, 'ancho_px', 640, 'alto_px', 480,
    'hash_cliente', :'sha_f1', 'orden', 1, 'sha256_servidor', :'sha_f1')),
  jsonb_build_object(
    'ruta_storage', :'uid1' || '/' || :'rep1' || '/bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb.mp4',
    'mime', 'video/mp4', 'tamano_bytes', :'tam_c1'::int, 'duracion_s', 5,
    'hash_cliente', :'sha_c1', 'sha256_servidor', :'sha_c1')
) \gset res1_
reset role; select set_config('request.jwt.claims', '', true);

select 1 / (case when :'res1_estado' = 'recibido' and :'res1_ya_recibido' = 'f'
             and :'res1_numero_expediente' <> '' and :'res1_reporte_id' = :'rep1'
       then 1 else 0 end) as "reporte 1 recibido con numero de expediente";

-- 2. Reporte 2: clip webm + 3 fotos.
set local role authenticated;
select set_config('request.jwt.claims', json_build_object('sub', :'uid2', 'role', 'authenticated')::text, true);
select * from public.crear_reporte_clip(
  :'rep2'::uuid,
  jsonb_build_object('lat', 6.26, 'lon', -75.57),
  (select id from public.avisos_legales where vigente_hasta is null limit 1),
  (select sha256 from public.avisos_legales where vigente_hasta is null limit 1),
  'live',
  jsonb_build_array(
    jsonb_build_object('ruta_storage', :'uid2' || '/' || :'rep2' || '/aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa.jpg',
      'mime', 'image/jpeg', 'tamano_bytes', :'tam_f2a'::int, 'ancho_px', 640, 'alto_px', 480,
      'hash_cliente', :'sha_f2a', 'orden', 1, 'sha256_servidor', :'sha_f2a'),
    jsonb_build_object('ruta_storage', :'uid2' || '/' || :'rep2' || '/bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb.jpg',
      'mime', 'image/jpeg', 'tamano_bytes', :'tam_f2b'::int, 'ancho_px', 640, 'alto_px', 480,
      'hash_cliente', :'sha_f2b', 'orden', 2, 'sha256_servidor', :'sha_f2b'),
    jsonb_build_object('ruta_storage', :'uid2' || '/' || :'rep2' || '/cccccccc-cccc-4ccc-8ccc-cccccccccccc.jpg',
      'mime', 'image/jpeg', 'tamano_bytes', :'tam_f2c'::int, 'ancho_px', 640, 'alto_px', 480,
      'hash_cliente', :'sha_f2c', 'orden', 3, 'sha256_servidor', :'sha_f2c')),
  jsonb_build_object(
    'ruta_storage', :'uid2' || '/' || :'rep2' || '/dddddddd-dddd-4ddd-8ddd-dddddddddddd.webm',
    'mime', 'video/webm', 'tamano_bytes', :'tam_c2'::int, 'duracion_s', 23,
    'hash_cliente', :'sha_c2', 'sha256_servidor', :'sha_c2')
) \gset res2_
reset role; select set_config('request.jwt.claims', '', true);

select 1 / (case when :'res2_estado' = 'recibido' and :'res2_ya_recibido' = 'f' and :'res2_numero_expediente' <> ''
       then 1 else 0 end) as "reporte 2 recibido con 3 fotos";

-- 3. Idempotencia POR MATERIAL: reintento identico -> ya_recibido, sin filas nuevas.
set local role authenticated;
select set_config('request.jwt.claims', json_build_object('sub', :'uid1', 'role', 'authenticated')::text, true);
select * from public.crear_reporte_clip(
  :'rep1'::uuid,
  jsonb_build_object('lat', 6.25, 'lon', -75.56),
  (select id from public.avisos_legales where vigente_hasta is null limit 1),
  (select sha256 from public.avisos_legales where vigente_hasta is null limit 1),
  'live',
  jsonb_build_array(jsonb_build_object(
    'ruta_storage', :'uid1' || '/' || :'rep1' || '/aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa.jpg',
    'mime', 'image/jpeg', 'tamano_bytes', :'tam_f1'::int, 'ancho_px', 640, 'alto_px', 480,
    'hash_cliente', :'sha_f1', 'orden', 1, 'sha256_servidor', :'sha_f1')),
  jsonb_build_object(
    'ruta_storage', :'uid1' || '/' || :'rep1' || '/bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb.mp4',
    'mime', 'video/mp4', 'tamano_bytes', :'tam_c1'::int, 'duracion_s', 5,
    'hash_cliente', :'sha_c1', 'sha256_servidor', :'sha_c1')
) \gset ret1_
reset role; select set_config('request.jwt.claims', '', true);

select 1 / (case when :'ret1_ya_recibido' = 't' and :'ret1_reporte_id' = :'rep1' then 1 else 0 end)
  as "reintento identico devuelve ya_recibido";
select 1 / (case when (select count(*) from public.reportes where id in (:'rep1', :'rep2')) = 2
             and (select count(*) from public.reportes_clips where reporte_id in (:'rep1', :'rep2')) = 2
       then 1 else 0 end) as "el reintento no creo filas nuevas";

-- 4. Material distinto -> reporte_ya_recibido (nunca exito).
select set_config('costura.rep1', :'rep1', false),
       set_config('costura.uid1', :'uid1', false),
       set_config('costura.tam_c1', :'tam_c1', false),
       set_config('costura.tam_f1', :'tam_f1', false),
       set_config('costura.sha_c1', :'sha_c1', false),
       set_config('costura.sha_f1', :'sha_f1', false);
set local role authenticated;
select set_config('request.jwt.claims', json_build_object('sub', :'uid1', 'role', 'authenticated')::text, true);
do $$
declare v_aviso uuid; v_cons text;
begin
  select id, sha256 into v_aviso, v_cons from public.avisos_legales where vigente_hasta is null limit 1;
  begin
    perform public.crear_reporte_clip(
      current_setting('costura.rep1')::uuid,
      jsonb_build_object('lat', 6.25, 'lon', -75.56), v_aviso, v_cons, 'live',
      jsonb_build_array(jsonb_build_object(
        'ruta_storage', current_setting('costura.uid1') || '/' || current_setting('costura.rep1') || '/aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa.jpg',
        'mime', 'image/jpeg', 'tamano_bytes', current_setting('costura.tam_f1')::int, 'ancho_px', 640, 'alto_px', 480,
        'hash_cliente', current_setting('costura.sha_f1'), 'orden', 1, 'sha256_servidor', current_setting('costura.sha_f1'))),
      jsonb_build_object(
        'ruta_storage', current_setting('costura.uid1') || '/' || current_setting('costura.rep1') || '/bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb.mp4',
        'mime', 'video/mp4', 'tamano_bytes', current_setting('costura.tam_c1')::int, 'duracion_s', 5,
        'hash_cliente', current_setting('costura.sha_f1'), 'sha256_servidor', current_setting('costura.sha_f1')));
    raise exception 'FALLO: el material distinto no fue rechazado';
  exception when others then
    if sqlerrm not like '%reporte_ya_recibido%' then raise; end if;
  end;
end $$;
reset role; select set_config('request.jwt.claims', '', true);
select 1 / (case when (select count(*) from public.reportes where id = :'rep1') = 1
       then 1 else 0 end) as "el material distinto no creo un segundo reporte";

-- 5. WORM del bucket del clip: sin lectura/actualizacion/borrado para authenticated.
set local role authenticated;
select set_config('request.jwt.claims', json_build_object('sub', :'uid1', 'role', 'authenticated')::text, true);
select 1 / (case when (select count(*) from storage.objects where bucket_id = 'evidencias-clips-originales') = 0
       then 1 else 0 end) as "authenticated no lee objetos del clip";
insert into storage.objects (bucket_id, name, owner)
values ('evidencias-clips-originales', :'uid1' || '/' || :'rep1' || '/eeeeeeee-eeee-4eee-8eee-eeeeeeeeeeee.mp4', :'uid1');
do $$
declare v_n int;
begin
  begin
    with u as (update storage.objects set updated_at = now()
                where bucket_id = 'evidencias-clips-originales' returning 1)
    select count(*) into v_n from u;
  exception when others then v_n := 0; end;
  if v_n <> 0 then raise exception 'FALLO: UPDATE del clip no fue denegado'; end if;
  begin
    with d as (delete from storage.objects
                where bucket_id = 'evidencias-clips-originales' returning 1)
    select count(*) into v_n from d;
  exception when others then v_n := 0; end;
  if v_n <> 0 then raise exception 'FALLO: DELETE del clip no fue denegado'; end if;
end $$;
reset role; select set_config('request.jwt.claims', '', true);
select 1 as "INSERT en la propia carpeta permitido; UPDATE/DELETE denegados";

-- 6. Aislamiento clip <-> fotogramas por reporte_id.
select 1 / (case when (select count(*) from public.reportes_clips where reporte_id = :'rep1') = 1
             and (select count(*) from public.evidencias where reporte_id = :'rep1' and tipo = 'original') = 1
             and (select count(*) from public.reportes_clips where reporte_id = :'rep2') = 1
             and (select count(*) from public.evidencias where reporte_id = :'rep2' and tipo = 'original') = 3
             and (select count(*) from public.reportes_clips c join public.evidencias e on e.reporte_id = c.reporte_id
                   where c.reporte_id = :'rep1' and e.reporte_id = :'rep2') = 0
       then 1 else 0 end) as "1 clip + 1 foto y 1 clip + 3 fotos, sin mezcla";
select 1 / (case when (select count(*) from public.auditoria_log
                   where accion = 'reporte_clip.ingerido' and reporte_id in (:'rep1', :'rep2')) = 2
       then 1 else 0 end) as "constancia reporte_clip.ingerido por cada reporte";

\echo 'costura clip: TODAS las comprobaciones pasaron'
rollback;
SQL

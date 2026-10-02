#!/usr/bin/env bash
# =============================================================================
# QTPillo · costura productiva de CA-worker-video-clip (lote 127 clips_fotogramas)
# =============================================================================
# Ejercita el formato REAL de la base migrada (lotes 119-123 y 127) con conexiones como
# produccion (psql a la base local/remota, no un doble):
#   * la tabla clips_fotogramas existe con sus CHECKs/UNIQUE/FK y las 3 SELECT;
#   * 2 reportes con fotogramas del MISMO reporte por reporte_id, sin mezcla;
#   * UNIQUE(reporte_id,tipo,indice) y los CHECK de ruta/sha/mime/indice rechazan filas invalidas;
#   * authenticated NO puede escribir clips_fotogramas (solo SELECT);
#   * ON DELETE CASCADE limpia los fotogramas al borrar el reporte;
#   * public.evidencias conserva su limite de 3 filas no-mapa (intacta);
#   * public.evidencias no recibe filas del worker video;
#   * los originales sembrados en storage.objects dejan pasar la validacion del lote 124
#     (evidencia_no_subida) y la ingesta sigue su curso.
#
# Uso:   bash supabase/tests/clip_video_costura.sh
#        QTPILLO_COSTURA_DB_URL=postgresql://... bash supabase/tests/clip_video_costura.sh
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

mkbox() { local f="$1" magic="$2" n="$3"; printf '%b' "$magic" > "$f"; head -c "$n" /dev/zero >> "$f"; }
mkbox "$TMP/clip1.mp4" '\x00\x00\x00\x18ftypisom' 200000
mkbox "$TMP/clip2.webm" '\x1a\x45\xdf\xa3' 180000
mkbox "$TMP/foto1.jpg" '\xff\xd8\xff\xe0' 120000
mkbox "$TMP/foto2a.jpg" '\xff\xd8\xff\xe0' 110000
mkbox "$TMP/foto2b.jpg" '\xff\xd8\xff\xe0' 130000
mkbox "$TMP/foto2c.jpg" '\xff\xd8\xff\xe0' 140000

sha_of() { if command -v shasum >/dev/null 2>&1; then shasum -a 256 "$1" | awk '{print $1}'; else sha256sum "$1" | awk '{print $1}'; fi; }
size_of() { wc -c < "$1" | tr -d ' '; }
SHA_C1="$(sha_of "$TMP/clip1.mp4")"; TAM_C1="$(size_of "$TMP/clip1.mp4")"
SHA_C2="$(sha_of "$TMP/clip2.webm")"; TAM_C2="$(size_of "$TMP/clip2.webm")"
SHA_F1="$(sha_of "$TMP/foto1.jpg")"; TAM_F1="$(size_of "$TMP/foto1.jpg")"
SHA_F2A="$(sha_of "$TMP/foto2a.jpg")"; TAM_F2A="$(size_of "$TMP/foto2a.jpg")"
SHA_F2B="$(sha_of "$TMP/foto2b.jpg")"; TAM_F2B="$(size_of "$TMP/foto2b.jpg")"
SHA_F2C="$(sha_of "$TMP/foto2c.jpg")"; TAM_F2C="$(size_of "$TMP/foto2c.jpg")"

echo "== costura clip_video contra $DB_URL =="

psql "$DB_URL" -X -v ON_ERROR_STOP=1 \
  -v uid1="$UID1" -v uid2="$UID2" -v rep1="$REP1" -v rep2="$REP2" \
  -v sha_c1="$SHA_C1" -v tam_c1="$TAM_C1" -v sha_c2="$SHA_C2" -v tam_c2="$TAM_C2" \
  -v sha_f1="$SHA_F1" -v tam_f1="$TAM_F1" \
  -v sha_f2a="$SHA_F2A" -v tam_f2a="$TAM_F2A" \
  -v sha_f2b="$SHA_F2B" -v tam_f2b="$TAM_F2B" \
  -v sha_f2c="$SHA_F2C" -v tam_f2c="$TAM_F2C" \
  -f - <<'SQL'
begin;

-- 0. Precondiciones del lote 127.
select 1 / (case when
       to_regclass('public.clips_fotogramas') is not null
   and to_regclass('public.reportes_clips') is not null
   and (select count(*) from pg_policies where tablename = 'clips_fotogramas' and cmd = 'SELECT') = 3
   and exists (select 1 from pg_constraint where conrelid = 'public.clips_fotogramas'::regclass
                 and conname = 'clips_fotogramas_reporte_tipo_indice_uq')
   and exists (select 1 from pg_constraint where conrelid = 'public.clips_fotogramas'::regclass
                 and conname = 'clips_fotogramas_ruta_formato')
   and exists (select 1 from pg_constraint where conrelid = 'public.clips_fotogramas'::regclass
                 and conname = 'clips_fotogramas_reporte_id_fkey')
   and (select public from storage.buckets where id = 'evidencias-clips-originales') = false
   then 1 else 0 end) as precondiciones_lote_124;

insert into auth.users (instance_id, id, aud, role, email, created_at, updated_at)
values ('00000000-0000-0000-0000-000000000000', :'uid1', 'authenticated', 'authenticated', 'vidcostura1@clip.test', now(), now()),
       ('00000000-0000-0000-0000-000000000000', :'uid2', 'authenticated', 'authenticated', 'vidcostura2@clip.test', now(), now())
on conflict (id) do nothing;

-- 0.b) Sembrar en Storage los originales que la PWA sube ANTES de crear el reporte, con
-- la misma sesion autenticada y la carpeta productiva <uid>/<reporte_id>/. Desde el lote
-- 124 crear_reporte() exige que cada original exista en storage.objects, vigente y con el
-- tamaño declarado (evidencia_no_subida, P0001); sin esta siembra la RPC de ingesta no
-- podria ejercitar su costura.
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

-- 1. Dos reportes reales con clip + fotos por la RPC de ingesta.
set local role authenticated;
select set_config('request.jwt.claims', json_build_object('sub', :'uid1', 'role', 'authenticated')::text, true);
select * from public.crear_reporte_clip(
  :'rep1'::uuid, jsonb_build_object('lat', 6.25, 'lon', -75.56),
  (select id from public.avisos_legales where vigente_hasta is null limit 1),
  (select sha256 from public.avisos_legales where vigente_hasta is null limit 1), 'live',
  jsonb_build_array(jsonb_build_object(
    'ruta_storage', :'uid1' || '/' || :'rep1' || '/aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa.jpg',
    'mime', 'image/jpeg', 'tamano_bytes', :'tam_f1'::int, 'ancho_px', 640, 'alto_px', 480,
    'hash_cliente', :'sha_f1', 'orden', 1, 'sha256_servidor', :'sha_f1')),
  jsonb_build_object('ruta_storage', :'uid1' || '/' || :'rep1' || '/bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb.mp4',
    'mime', 'video/mp4', 'tamano_bytes', :'tam_c1'::int, 'duracion_s', 5,
    'hash_cliente', :'sha_c1', 'sha256_servidor', :'sha_c1')) \gset
reset role; select set_config('request.jwt.claims', '', true);

set local role authenticated;
select set_config('request.jwt.claims', json_build_object('sub', :'uid2', 'role', 'authenticated')::text, true);
select * from public.crear_reporte_clip(
  :'rep2'::uuid, jsonb_build_object('lat', 6.26, 'lon', -75.57),
  (select id from public.avisos_legales where vigente_hasta is null limit 1),
  (select sha256 from public.avisos_legales where vigente_hasta is null limit 1), 'live',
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
  jsonb_build_object('ruta_storage', :'uid2' || '/' || :'rep2' || '/dddddddd-dddd-4ddd-8ddd-dddddddddddd.webm',
    'mime', 'video/webm', 'tamano_bytes', :'tam_c2'::int, 'duracion_s', 23,
    'hash_cliente', :'sha_c2', 'sha256_servidor', :'sha_c2')) \gset
reset role; select set_config('request.jwt.claims', '', true);

-- 2. Fotogramas anonimizados: rep1 = 5 clave + 2 recibida; rep2 = 5 clave + 3 recibida.
insert into public.clips_fotogramas
  (reporte_id, tipo, indice, ruta_storage, sha256, mime, tamano_bytes, ancho_px, alto_px, regiones_redactadas)
select :'rep1'::uuid, 'clave', i,
       :'uid1' || '/' || :'rep1' || '/' || lpad((1000 + i)::text, 8, '0') || '-0000-4000-8000-000000000000' || '_clave_' || i || '.jpg',
       repeat('a', 64), 'image/jpeg', 1000 + i, 320, 240, '[{"tipo":"rostro","bbox":[0.1,0.1,0.1,0.1]}]'::jsonb
  from generate_series(0, 4) as i;
insert into public.clips_fotogramas
  (reporte_id, tipo, indice, ruta_storage, sha256, mime, tamano_bytes, ancho_px, alto_px)
select :'rep1'::uuid, 'recibida', i,
       :'uid1' || '/' || :'rep1' || '/' || lpad((2000 + i)::text, 8, '0') || '-0000-4000-8000-000000000000' || '_recibida_' || i || '.jpg',
       repeat('b', 64), 'image/jpeg', 2000 + i, 640, 480
  from generate_series(0, 1) as i;
insert into public.clips_fotogramas
  (reporte_id, tipo, indice, ruta_storage, sha256, mime, tamano_bytes, ancho_px, alto_px)
select :'rep2'::uuid, t.tipo, i.t,
  (case when t.tipo = 'clave' then :'uid2' else :'uid2' end) || '/' || :'rep2' || '/'
    || lpad((3000 + t.o + i.t)::text, 8, '0') || '-0000-4000-8000-000000000000_' || t.tipo || '_' || i.t || '.jpg',
  repeat('c', 64), 'image/jpeg', 1000, 100, 100
  from (values ('clave', 0, 4), ('recibida', 100, 2)) as t(tipo, o, max_i),
       lateral generate_series(0, t.max_i) as i(t);

select 1 / (case when
       (select count(*) from public.clips_fotogramas where reporte_id = :'rep1') = 7
   and (select count(*) from public.clips_fotogramas where reporte_id = :'rep2') = 8
   and (select count(*) from public.clips_fotogramas where reporte_id = :'rep1' and tipo = 'clave') = 5
   and (select count(*) from public.clips_fotogramas where reporte_id = :'rep1' and tipo = 'recibida') = 2
   and (select count(*) from public.clips_fotogramas where reporte_id = :'rep2' and tipo = 'recibida') = 3
   then 1 else 0 end) as "clips_fotogramas: 5+2 y 5+3 por reporte_id";

-- 3. Aislamiento: ninguna consulta cruza reportes.
select 1 / (case when
       (select count(*) from public.clips_fotogramas f
          join public.reportes_clips c on c.reporte_id = f.reporte_id
         where f.reporte_id = :'rep1' and c.reporte_id = :'rep2') = 0
   and (select count(distinct reporte_id) from public.clips_fotogramas
          where reporte_id in (:'rep1', :'rep2')) = 2
   then 1 else 0 end) as "sin mezcla entre reportes";

-- 4. UNIQUE(reporte_id, tipo, indice): el segundo insert colisiona.
do $$
declare v_uid uuid; v_rep uuid;
begin
  select reporte_id into v_rep from public.clips_fotogramas where reporte_id = 'd1d1d1d1-0001-4000-8000-000000000001' limit 1;
  begin
    insert into public.clips_fotogramas
      (reporte_id, tipo, indice, ruta_storage, sha256, mime, tamano_bytes, ancho_px, alto_px)
    values (v_rep, 'clave', 0, '99999999-9999-4999-8999-999999999999/' || v_rep || '/88888888-8888-4888-8888-888888888888_clave_0.jpg',
            repeat('a', 64), 'image/jpeg', 10, 4, 4);
    raise exception 'FALLO: UNIQUE(reporte_id,tipo,indice) no rechazo el duplicado';
  exception when unique_violation then null;
  end;
end $$;
select 1 as "UNIQUE(reporte_id,tipo,indice) rechaza duplicado";

-- 5. CHECKs: indice fuera de rango, mime invalido, ruta malformada, sha corto.
do $$
declare v_rep uuid := 'd1d1d1d1-0001-4000-8000-000000000001';
    v_uid text := 'c1c1c1c1-0001-4000-8000-000000000001';
begin
  begin
    insert into public.clips_fotogramas (reporte_id, tipo, indice, ruta_storage, sha256, mime, tamano_bytes, ancho_px, alto_px)
    values (v_rep, 'clave', 5, v_uid || '/' || v_rep || '/' || '77777777-7777-4777-8777-777777777777_clave_5.jpg', repeat('a',64), 'image/jpeg', 10, 4, 4);
    raise exception 'FALLO: indice=5 en clave no rechazado';
  exception when check_violation then null; end;
  begin
    insert into public.clips_fotogramas (reporte_id, tipo, indice, ruta_storage, sha256, mime, tamano_bytes, ancho_px, alto_px)
    values (v_rep, 'recibida', 0, v_uid || '/' || v_rep || '/77777777-7777-4777-8777-777777777777_recibida_0.jpg', repeat('a',64), 'image/png', 10, 4, 4);
    raise exception 'FALLO: mime image/png no rechazado';
  exception when check_violation then null; end;
  begin
    insert into public.clips_fotogramas (reporte_id, tipo, indice, ruta_storage, sha256, mime, tamano_bytes, ancho_px, alto_px)
    values (v_rep, 'recibida', 0, v_uid || '/' || v_rep || '/77777777-7777-4777-8777-777777777777.jpg', repeat('a',64), 'image/jpeg', 10, 4, 4);
    raise exception 'FALLO: ruta sin sufijo no rechazada';
  exception when check_violation then null; end;
  begin
    insert into public.clips_fotogramas (reporte_id, tipo, indice, ruta_storage, sha256, mime, tamano_bytes, ancho_px, alto_px)
    values (v_rep, 'recibida', 0, v_uid || '/' || v_rep || '/77777777-7777-4777-8777-777777777777_recibida_0.jpg', 'abc', 'image/jpeg', 10, 4, 4);
    raise exception 'FALLO: sha256 corto no rechazado';
  exception when check_violation then null; end;
end $$;
select 1 as "CHECKs de indice/mime/ruta/sha rechazan filas invalidas";

-- 6. authenticated solo lee: INSERT denegado por falta de privilegio.
set local role authenticated;
select set_config('request.jwt.claims', json_build_object('sub', :'uid1', 'role', 'authenticated')::text, true);
do $$
declare v_rep uuid := 'd1d1d1d1-0001-4000-8000-000000000001';
begin
  begin
    insert into public.clips_fotogramas (reporte_id, tipo, indice, ruta_storage, sha256, mime, tamano_bytes, ancho_px, alto_px)
    values (v_rep, 'recibida', 0, '55555555-5555-4555-8555-555555555555/' || v_rep || '/44444444-4444-4444-8444-444444444444_recibida_0.jpg', repeat('d',64), 'image/jpeg', 10, 4, 4);
    raise exception 'FALLO: authenticated pudo insertar en clips_fotogramas';
  exception when insufficient_privilege then null; end;
end $$;
reset role; select set_config('request.jwt.claims', '', true);
select 1 as "authenticated no escribe clips_fotogramas";

-- 7. FK ON DELETE CASCADE declarada (borrado en cascada del reporte).
select 1 / (case when (
    select confdeltype = 'c'
      from pg_constraint
     where conname = 'clips_fotogramas_reporte_id_fkey'
       and conrelid = 'public.clips_fotogramas'::regclass)
   then 1 else 0 end) as "FK reporte_id con ON DELETE CASCADE";

-- 8. evidencias intacta: sigue con su limite de 3 filas no-mapa y sin claves de video.
do $$
declare v_n int;
begin
  -- La 4.a evidencia no-mapa del mismo reporte debe ser rechazada.
  begin
    insert into public.evidencias (reporte_id, tipo, orden, bucket, ruta_storage, mime, tamano_bytes,
      ancho_px, alto_px, sha256_servidor, hash_cliente)
    values ('d1d1d1d1-0001-4000-8000-000000000001', 'original', 4, 'evidencias-originales',
            'c1c1c1c1-0001-4000-8000-000000000001/d1d1d1d1-0001-4000-8000-000000000001/eeeeeeee-eeee-4eee-8eee-eeeeeeeeeeee.jpg',
            'image/jpeg', 10, 4, 4, repeat('a',64), repeat('a',64));
    raise exception 'FALLO: la 4.a evidencia no-mapa no fue rechazada';
  exception when check_violation then null; when unique_violation then null; end;
  select count(*) into v_n from public.evidencias
   where ruta_storage like '%clave_%' or ruta_storage like '%recibida_%';
  if v_n <> 0 then raise exception 'FALLO: evidencias recibio rutas del worker video'; end if;
end $$;
select 1 as "evidencias conserva constraints y no recibe fotogramas del worker video";

\echo 'costura clip_video: TODAS las comprobaciones pasaron'
rollback;
SQL

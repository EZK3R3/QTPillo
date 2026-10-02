-- =============================================================================
-- QTPillo · test 73 · metadatos de captura del reporte
-- Cubre sdd/reto1-expediente-captura-demo (metadatos_captura.v1 en crear_reporte,
-- inmutabilidad, lectura por rol y contrato) · valida lote 96
-- Garantia: reportes.metadatos_captura es jsonb nullable validado por el CHECK
-- reportes_metadatos_captura_esquema, copia literal de metadatos_captura.v1; crear_reporte
-- (una sola sobrecarga de 16 argumentos) lo recibe como argumento opcional (el 15, antes de
-- p_excluir_fotos_entrenamiento del lote 133), exige que
-- su via corresponda al origen declarado (camara con live, galeria con galeria) y lo guarda;
-- el CHECK reportes_metadatos_origen_coherente exige esa correspondencia en toda escritura,
-- tambien de postgres; una sesion de Auth (autenticada o anonima) no tiene INSERT sobre
-- reportes, evidencias ni analisis ni politica que lo admita: la ingesta entra solo por
-- crear_reporte; una vez escritos no cambian (metadatos_inmutables, P0001), ni siquiera a
-- null, salvo la anonimizacion de la retencion al purgar (sin marca ni modelo del
-- telefono), que ningun otro UPDATE puede imitar; lo leen el autor, el backoffice, la API y
-- el worker, y no otro ciudadano ni anon.
-- En el arnes pg_jsonschema es un stub: el rechazo de un JSON invalido se salta y lo
-- comprueba Supabase local; los valores validos los valida el export de contratos.
-- =============================================================================
begin;
-- Preparacion exclusiva de pruebas: postgres alojado no es superusuario.
-- Membresia y acceso a pgTAP se revierten con el ROLLBACK final.
grant qtpillo_worker, qtpillo_api to postgres;
grant usage on schema extensions to qtpillo_worker, qtpillo_api;
select plan(66);

-- El autor crea varios reportes seguidos: limite de ingesta holgado, revertido al final.
update public.configuraciones set vigente_hasta = now()
 where clave = 'limites_ingesta' and vigente_hasta is null;
insert into public.configuraciones (clave, version, valor, descripcion)
select 'limites_ingesta', max(version) + 1,
       '{"version":1,"ventana_minutos":60,"max_por_autor":1000,"max_por_dispositivo":1000}',
       'limite de prueba 73'
  from public.configuraciones where clave = 'limites_ingesta';

insert into auth.users (instance_id, id, aud, role, email, created_at, updated_at)
select '00000000-0000-0000-0000-000000000000', ('72000000-0000-4000-8000-00000000000' || n)::uuid,
       'authenticated', 'authenticated', 'u' || n || '@t72.test', now(), now()
  from generate_series(1, 4) as n
on conflict (id) do nothing;
insert into auth.users (instance_id, id, aud, role, email, created_at, updated_at, is_anonymous)
values ('00000000-0000-0000-0000-000000000000', '72000000-0000-4000-8000-000000000005',
        'authenticated', 'authenticated', null, now(), now(), true)
on conflict (id) do nothing;
-- 1 autor · 2 otro ciudadano · 3 validador · 4 administrador · 5 sesion anonima
update public.perfiles set rol = 'validador'     where id = '72000000-0000-4000-8000-000000000003';
update public.perfiles set rol = 'administrador' where id = '72000000-0000-4000-8000-000000000004';

-- Metadatos validos por via (ejemplo valido de packages/contracts y su par de galeria).
create function pg_temp.meta_camara() returns jsonb language sql immutable as $f$
  select '{"version":1,"via":"camara","dispositivo":{"plataforma":"Android","modelo":"Pixel 8","movil":true},"camara":{"ancho_px":1920,"alto_px":1440,"fps":30,"facing_mode":"environment","zoom":1,"torch":false},"exif_escrito":{"make":"Google","model":"Pixel 8","datetime_original":"2026:09:14 08:42:07","orientation":1,"software":"QTPillo PWA 1.0.0","gps":true},"campos":{"capturado_en":"camara","ubicacion":"gps_dispositivo","make":"generado","model":"generado","orientacion":"camara"},"campos_completados":["make","model"],"objetivo":{"bbox":[0.31,0.42,0.28,0.22],"clase":"motorcycle","confianza":0.87,"detector":"efficientdet-lite0","seleccion":"detector"}}'::jsonb
$f$;
create function pg_temp.meta_galeria() returns jsonb language sql immutable as $f$
  select '{"version":1,"via":"galeria","dispositivo":{"plataforma":"iOS","movil":true},"archivo":{"mime_origen":"image/heic","exif_presente":false,"convertido":true},"exif_escrito":{"datetime_original":"2026:09:14 08:42:07","gps":true},"campos":{"capturado_en":"generado","ubicacion":"manual"},"campos_completados":["capturado_en","ubicacion"]}'::jsonb
$f$;
-- crear(id, origen, metadatos) llama a crear_reporte como el autor 1 y devuelve el numero.
create function pg_temp.crear(p_id uuid, p_origen public.origen_captura, p_meta jsonb) returns text
language plpgsql as $f$
declare v text;
begin
  -- El original ya esta subido por el autor con el tamano declarado (crear_reporte lo comprueba).
  insert into storage.objects (bucket_id, name, owner, metadata)
  select 'evidencias-originales', '72000000-0000-4000-8000-000000000001/' || p_id || '/' || p_id || '.jpg', '72000000-0000-4000-8000-000000000001', '{"size": 1000}'
   where not exists (select 1 from storage.objects o
                      where o.bucket_id = 'evidencias-originales'
                        and o.name = '72000000-0000-4000-8000-000000000001/' || p_id || '/' || p_id || '.jpg');
  perform set_config('request.jwt.claims',
    '{"sub":"72000000-0000-4000-8000-000000000001","role":"authenticated"}', true);
  set local role authenticated;
  select r.numero_expediente into v from public.crear_reporte(
    p_id, '{"lat":6.2442,"lon":-75.5812}', 8.0, now() - interval '1 minute', null, 'carro', null,
    (select id from public.avisos_legales where vigente_hasta is null),
    (select sha256 from public.avisos_legales where vigente_hasta is null),
    'test/72',
    jsonb_build_array(jsonb_build_object(
      'orden', 1, 'mime', 'image/jpeg', 'tamano_bytes', 1000,
      'ruta_storage', '72000000-0000-4000-8000-000000000001/' || p_id || '/' || p_id || '.jpg',
      'sha256_servidor', repeat('72', 32))),
    p_origen, null, null, p_meta) r;
  reset role;
  perform set_config('request.jwt.claims', '', true);
  return v;
exception when others then
  reset role;
  perform set_config('request.jwt.claims', '', true);
  raise;
end $f$;

-- crear_anonimo(id) llama a crear_reporte con la sesion anonima 5 (is_anonymous) y devuelve el numero.
create function pg_temp.crear_anonimo(p_id uuid) returns text
language plpgsql as $f$
declare
  v      text;
  v_meta jsonb := pg_temp.meta_camara();  -- antes de cambiar de rol: pg_temp no concede EXECUTE
begin
  -- El original ya esta subido por el autor con el tamano declarado (crear_reporte lo comprueba).
  insert into storage.objects (bucket_id, name, owner, metadata)
  select 'evidencias-originales', '72000000-0000-4000-8000-000000000005/' || p_id || '/' || p_id || '.jpg', '72000000-0000-4000-8000-000000000005', '{"size": 1000}'
   where not exists (select 1 from storage.objects o
                      where o.bucket_id = 'evidencias-originales'
                        and o.name = '72000000-0000-4000-8000-000000000005/' || p_id || '/' || p_id || '.jpg');
  perform set_config('request.jwt.claims',
    '{"sub":"72000000-0000-4000-8000-000000000005","role":"authenticated","is_anonymous":true}', true);
  set local role authenticated;
  select r.numero_expediente into v from public.crear_reporte(
    p_id, '{"lat":6.2442,"lon":-75.5812}', 8.0, now() - interval '1 minute', null, 'carro', null,
    (select id from public.avisos_legales where vigente_hasta is null),
    (select sha256 from public.avisos_legales where vigente_hasta is null),
    'test/73',
    jsonb_build_array(jsonb_build_object(
      'orden', 1, 'mime', 'image/jpeg', 'tamano_bytes', 1000,
      'ruta_storage', '72000000-0000-4000-8000-000000000005/' || p_id || '/' || p_id || '.jpg',
      'sha256_servidor', repeat('73', 32))),
    'live', null, null, v_meta) r;
  reset role;
  perform set_config('request.jwt.claims', '', true);
  return v;
exception when others then
  reset role;
  perform set_config('request.jwt.claims', '', true);
  raise;
end $f$;
-- privilegiado(id, origen, metadatos) inserta como postgres, sin crear_reporte.
create function pg_temp.privilegiado(p_id uuid, p_origen public.origen_captura, p_meta jsonb) returns void
language sql as $f$
  insert into public.reportes (id, autor_id, ubicacion, aviso_legal_id, consentimiento_hash,
                               origen_captura, metadatos_captura)
  values (p_id, '72000000-0000-4000-8000-000000000001',
    extensions.st_setsrid(extensions.st_makepoint(-75.5812, 6.2442), 4326)::extensions.geography,
    (select id from public.avisos_legales where vigente_hasta is null),
    (select sha256 from public.avisos_legales where vigente_hasta is null),
    p_origen, p_meta);
$f$;

-- =============================================================================
-- 1. Columna, firma de crear_reporte y contrato
-- =============================================================================
select has_column('public', 'reportes', 'metadatos_captura', 'reportes.metadatos_captura existe');
select col_type_is('public', 'reportes', 'metadatos_captura', 'jsonb', 'y es jsonb');
select col_is_null('public', 'reportes', 'metadatos_captura',
  'y admite null: una integracion que no captura no los declara');
select is(
  (select count(*)::int from pg_proc p join pg_namespace n on n.oid = p.pronamespace
    where n.nspname = 'public' and p.proname = 'crear_reporte'), 1,
  'crear_reporte tiene una sola sobrecarga');
select is(
  (select pronargs::int || '|' || (proargnames)[15] || '|' || pronargdefaults::int
     from pg_proc p join pg_namespace n on n.oid = p.pronamespace
    where n.nspname = 'public' and p.proname = 'crear_reporte'),
  '16|p_metadatos_captura|14',
  'de 16 argumentos (14 con valor por defecto), con p_metadatos_captura en el 15 y opcional');
select ok(
  (select array['numero_expediente'] <@ proargnames from pg_proc p join pg_namespace n on n.oid = p.pronamespace
    where n.nspname = 'public' and p.proname = 'crear_reporte'),
  'crear_reporte devuelve numero_expediente');
select ok(
  not has_column_privilege('authenticated', 'public.reportes', 'metadatos_captura', 'INSERT')
  and not has_column_privilege('authenticated', 'public.reportes', 'metadatos_captura', 'UPDATE')
  and not has_column_privilege('anon', 'public.reportes', 'metadatos_captura', 'SELECT'),
  'authenticated no inserta ni actualiza la columna (la escribe crear_reporte); anon no la lee');

select is(
  (select replace((regexp_match(pg_get_expr(conbin, conrelid), $re$json_matches_schema\('((?:[^']|'')*)'::json$re$))[1], $q$''$q$, $q$'$q$)::jsonb
     from pg_constraint
    where conrelid = 'public.reportes'::regclass and conname = 'reportes_metadatos_captura_esquema'),
  ('{"$schema":"https://json-schema.org/draft/2020-12/schema","$id":"https://qtpillo.quipux.com/schemas/metadatos_captura.v1.json","title":"metadatos_captura.v1","description":"Metadatos de la captura que la PWA declara junto al reporte: via (camara en vivo o archivo de galeria), plataforma y modelo del dispositivo por UA Client Hints (nunca el User-Agent completo), ajustes de la pista de camara (track.getSettings()), formato del archivo de origen (nunca su nombre), espejo de las etiquetas EXIF que la PWA escribio en el JPEG y la procedencia de cada dato. Sin coordenadas: la ubicacion viaja solo en ingesta_reporte.v1.ubicacion; exif_escrito.gps dice unicamente si el JPEG lleva GPS. Coherencia: via camara exige camara y excluye archivo; via galeria exige archivo y excluye camara (if/then/else, aplicado por pg_jsonschema). Sin placa, correo, nombre, documento, IP ni coordenadas. dispositivo.modelo y exif_escrito.make/model identifican el telefono del autor: la retencion los elimina al purgar el expediente.","type":"object","additionalProperties":false,"required":["version","via","dispositivo","exif_escrito","campos","campos_completados"],"properties":{"version":{"type":"integer","const":1},"via":{"description":"camara: foto tomada con getUserMedia en la PWA; galeria: archivo elegido por el ciudadano.","type":"string","enum":["camara","galeria"]},"dispositivo":{"description":"UA Client Hints (navigator.userAgentData): plataforma y movil son de baja entropia; modelo es de alta entropia (getHighEntropyValues) e identifica el telefono del autor, por eso la retencion lo elimina al purgar el expediente. Nunca el User-Agent completo.","type":"object","additionalProperties":false,"properties":{"plataforma":{"type":"string","minLength":1,"maxLength":40},"modelo":{"type":"string","minLength":1,"maxLength":60},"movil":{"type":"boolean"}}},"camara":{"description":"Ajustes efectivos de la pista de video (MediaStreamTrack.getSettings()) al tomar la foto.","type":"object","additionalProperties":false,"required":["ancho_px","alto_px"],"properties":{"ancho_px":{"type":"integer","minimum":1,"maximum":8192},"alto_px":{"type":"integer","minimum":1,"maximum":8192},"fps":{"type":"number","minimum":0,"maximum":240},"facing_mode":{"type":"string","enum":["user","environment","left","right"]},"zoom":{"type":"number","minimum":0,"maximum":100},"torch":{"type":"boolean"}}},"archivo":{"description":"Archivo de galeria de origen: MIME declarado, si traia EXIF y si la PWA lo convirtio a JPEG. Nunca el nombre del archivo.","type":"object","additionalProperties":false,"required":["mime_origen","exif_presente","convertido"],"properties":{"mime_origen":{"type":"string","enum":["image/jpeg","image/png","image/webp","image/heic","image/heif"]},"exif_presente":{"type":"boolean"},"convertido":{"type":"boolean"}}},"exif_escrito":{"description":"Espejo de las etiquetas EXIF que la PWA escribio en el JPEG subido. Nunca coordenadas: gps solo indica si el JPEG lleva el bloque GPS.","type":"object","additionalProperties":false,"required":["gps"],"properties":{"make":{"type":"string","minLength":1,"maxLength":60},"model":{"type":"string","minLength":1,"maxLength":60},"datetime_original":{"description":"DateTimeOriginal con el formato EXIF ''YYYY:MM:DD HH:MM:SS'' (hora local del dispositivo, sin zona).","type":"string","pattern":"^[0-9]{4}:[0-9]{2}:[0-9]{2} [0-9]{2}:[0-9]{2}:[0-9]{2}$"},"orientation":{"type":"integer","minimum":1,"maximum":8},"software":{"type":"string","minLength":1,"maxLength":60},"gps":{"type":"boolean"}}},"campos":{"description":"Procedencia de cada dato de la captura: camara (sensor en vivo), exif_archivo (EXIF del archivo de galeria), gps_dispositivo (Geolocation API), generado (la PWA lo completo) o manual (lo declaro el ciudadano).","type":"object","additionalProperties":false,"required":["capturado_en","ubicacion"],"properties":{"capturado_en":{"type":"string","enum":["camara","exif_archivo","gps_dispositivo","generado","manual"]},"ubicacion":{"type":"string","enum":["camara","exif_archivo","gps_dispositivo","generado","manual"]},"make":{"type":"string","enum":["camara","exif_archivo","gps_dispositivo","generado","manual"]},"model":{"type":"string","enum":["camara","exif_archivo","gps_dispositivo","generado","manual"]},"orientacion":{"type":"string","enum":["camara","exif_archivo","gps_dispositivo","generado","manual"]}}},"campos_completados":{"description":"Datos que la PWA completo porque el origen no los traia (por ejemplo, una foto de galeria sin EXIF).","type":"array","maxItems":5,"uniqueItems":true,"items":{"type":"string","enum":["capturado_en","ubicacion","make","model","orientacion"]}},"escenario_demo":{"description":"Clave del escenario de demostracion que origino la captura; ausente en capturas reales.","type":"string","pattern":"^[a-z0-9_]{3,40}$"},"objetivo":{"description":"Vehiculo objetivo elegido en la PWA: caja del detector en el navegador (misma forma que detecciones.v1) o la caja bajo el tap del ciudadano.","type":"object","additionalProperties":false,"required":["bbox","clase","confianza","detector","seleccion"],"properties":{"bbox":{"description":"[x, y, ancho, alto] desde la esquina superior izquierda, normalizado en [0, 1], con items de un solo esquema como detecciones.v1.","type":"array","minItems":4,"maxItems":4,"items":{"type":"number","minimum":0,"maximum":1}},"clase":{"type":"string","enum":["car","truck","bus","motorcycle","bicycle"]},"confianza":{"type":"number","minimum":0,"maximum":1},"detector":{"type":"string","const":"efficientdet-lite0"},"seleccion":{"type":"string","enum":["detector","tap"]}}}},"if":{"required":["via"],"properties":{"via":{"const":"camara"}}},"then":{"required":["camara"],"not":{"required":["archivo"]}},"else":{"required":["archivo"],"not":{"required":["camara"]}}}'::json)::jsonb,
  'reportes_metadatos_captura_esquema: copia literal exacta de metadatos_captura.v1');
select ok(
  (select pg_get_constraintdef(c.oid) ~ '\(metadatos_captura IS NULL\) OR'
     from pg_constraint c
    where c.conrelid = 'public.reportes'::regclass and c.conname = 'reportes_metadatos_captura_esquema'),
  'el CHECK deja pasar null: solo juzga los metadatos presentes');

-- =============================================================================
-- 2. crear_reporte guarda los metadatos coherentes con el origen
-- =============================================================================
select lives_ok(
  $$select set_config('qtpillo.t72_n1',
      pg_temp.crear('72000000-0000-4000-8000-0000000000a1', 'live', pg_temp.meta_camara()), true)$$,
  'via camara con origen live se acepta');
select matches(current_setting('qtpillo.t72_n1'), '^QTP-[0-9]{4}-[0-9]{6}$',
  'y crear_reporte devuelve el numero de expediente');
select is(
  (select metadatos_captura from public.reportes where id = '72000000-0000-4000-8000-0000000000a1'),
  pg_temp.meta_camara(), 'los metadatos quedan tal como los declaro la PWA');
select is(
  (select numero_expediente from public.reportes where id = '72000000-0000-4000-8000-0000000000a1'),
  current_setting('qtpillo.t72_n1'), 'y el numero devuelto es el de la columna');

select lives_ok(
  $$select pg_temp.crear('72000000-0000-4000-8000-0000000000a2', 'galeria', pg_temp.meta_galeria())$$,
  'via galeria con origen galeria se acepta');
select is(
  (select metadatos_captura ->> 'via' || '|' || origen_captura::text
     from public.reportes where id = '72000000-0000-4000-8000-0000000000a2'),
  'galeria|galeria', 'y se guarda con su origen');

select lives_ok(
  $$select pg_temp.crear('72000000-0000-4000-8000-0000000000a3', 'desconocido', null)$$,
  'sin metadatos (null) se acepta con cualquier origen');
select ok(
  (select metadatos_captura is null and numero_expediente is not null
     from public.reportes where id = '72000000-0000-4000-8000-0000000000a3'),
  'la columna queda null y el reporte tiene igual su numero');

-- Incoherencias: la via declarada no corresponde al origen.
select throws_ok(
  $$select pg_temp.crear('72000000-0000-4000-8000-0000000000b1', 'live', pg_temp.meta_galeria())$$,
  'P0001', 'metadatos_incoherentes: via galeria no corresponde a origen_captura live',
  'via galeria con origen live: metadatos_incoherentes');
select throws_ok(
  $$select pg_temp.crear('72000000-0000-4000-8000-0000000000b2', 'galeria', pg_temp.meta_camara())$$,
  'P0001', 'metadatos_incoherentes: via camara no corresponde a origen_captura galeria',
  'via camara con origen galeria: metadatos_incoherentes');
select throws_ok(
  $$select pg_temp.crear('72000000-0000-4000-8000-0000000000b3', 'live', pg_temp.meta_camara() - 'via')$$,
  'P0001', 'metadatos_incoherentes: via ausente no corresponde a origen_captura live',
  'metadatos sin via: metadatos_incoherentes');
select throws_like(
  $$select pg_temp.crear('72000000-0000-4000-8000-0000000000b4', 'desconocido', pg_temp.meta_camara())$$,
  '%metadatos_incoherentes%', 'metadatos con origen desconocido: metadatos_incoherentes');
select is(
  (select count(*)::int from public.reportes where id::text like '72000000-0000-4000-8000-0000000000b%'), 0,
  'ninguna llamada incoherente deja reporte');

-- El CHECK rechaza un JSON fuera del contrato (con coordenadas en el EXIF).
select case when current_setting('qtpillo.harness', true) = 'true'
  then skip('pg_jsonschema no disponible en arnes; lo comprueba Supabase local', 1)
  else throws_ok(
    $$select pg_temp.crear('72000000-0000-4000-8000-0000000000c1', 'live',
        jsonb_set(pg_temp.meta_camara(), '{exif_escrito,gps_lat}', '6.2442'))$$,
    '23514', null, 'el CHECK rechaza metadatos con coordenadas (exif_escrito.gps_lat)') end;
select case when current_setting('qtpillo.harness', true) = 'true'
  then skip('pg_jsonschema no disponible en arnes; lo comprueba Supabase local', 1)
  else throws_ok(
    $$select pg_temp.crear('72000000-0000-4000-8000-0000000000c2', 'live',
        pg_temp.meta_camara() || '{"archivo":{"mime_origen":"image/jpeg","exif_presente":true,"convertido":false}}')$$,
    '23514', null, 'el CHECK rechaza via camara con archivo de galeria (if/then/else)') end;

-- Otro ciudadano tampoco inserta un reporte a nombre del autor: no hay INSERT de sesiones.
set local role authenticated;
set local request.jwt.claims to '{"sub":"72000000-0000-4000-8000-000000000002","role":"authenticated"}';
select throws_ok(
  $$insert into public.reportes (id, autor_id, ubicacion, aviso_legal_id, consentimiento_hash, metadatos_captura)
    values ('72000000-0000-4000-8000-0000000000d1', '72000000-0000-4000-8000-000000000001',
      extensions.st_setsrid(extensions.st_makepoint(-75.5812, 6.2442), 4326)::extensions.geography,
      (select id from public.avisos_legales where vigente_hasta is null),
      (select sha256 from public.avisos_legales where vigente_hasta is null),
      pg_temp.meta_camara())$$,
  '42501', null, 'otro ciudadano no inserta un reporte con metadatos a nombre del autor');
reset role; set local request.jwt.claims to '';

-- =============================================================================
-- 2b. La ingesta de una sesion entra solo por crear_reporte; coherencia en la tabla
-- =============================================================================
set local role authenticated;
set local request.jwt.claims to '{"sub":"72000000-0000-4000-8000-000000000001","role":"authenticated"}';
select throws_ok(
  $$insert into public.reportes (id, ubicacion, aviso_legal_id, consentimiento_hash, origen_captura, metadatos_captura)
    values ('72000000-0000-4000-8000-0000000000d2',
      extensions.st_setsrid(extensions.st_makepoint(-75.5812, 6.2442), 4326)::extensions.geography,
      (select id from public.avisos_legales where vigente_hasta is null),
      (select sha256 from public.avisos_legales where vigente_hasta is null),
      'live', pg_temp.meta_galeria())$$,
  '42501', null, 'el autor no inserta en reportes por fuera de crear_reporte: sin evidencias ni corrida no hay expediente');
select throws_ok(
  $$insert into public.evidencias (reporte_id, tipo, orden, bucket, ruta_storage, mime, tamano_bytes, sha256_servidor)
    values ('72000000-0000-4000-8000-0000000000a1', 'original', 2, 'evidencias-originales',
      '72000000-0000-4000-8000-000000000001/72000000-0000-4000-8000-0000000000a1/72000000-0000-4000-8000-0000000000e2.jpg',
      'image/jpeg', 1000, repeat('72', 32))$$,
  '42501', null, 'ni agrega evidencias a su propio reporte');
select throws_ok(
  $$insert into public.analisis (reporte_id, version) values ('72000000-0000-4000-8000-0000000000a1', 2)$$,
  '42501', null, 'ni crea corridas');
reset role; set local request.jwt.claims to '';
select ok(
  not has_any_column_privilege('authenticated', 'public.reportes', 'INSERT')
  and not has_any_column_privilege('authenticated', 'public.evidencias', 'INSERT')
  and not has_any_column_privilege('authenticated', 'public.analisis', 'INSERT')
  and not has_any_column_privilege('anon', 'public.reportes', 'INSERT'),
  'authenticated y anon no tienen INSERT, ni de tabla ni por columna, sobre reportes, evidencias y analisis');
select is(
  (select count(*)::int from pg_policies
    where schemaname = 'public' and tablename in ('reportes', 'evidencias', 'analisis')
      and cmd in ('INSERT', 'ALL')
      and ('authenticated' = any(roles) or 'anon' = any(roles) or 'public' = any(roles))), 0,
  'ni politica de INSERT para sesiones: un GRANT futuro seguiria denegado por la RLS');

select throws_like(
  $$select pg_temp.privilegiado('72000000-0000-4000-8000-0000000000e1', 'live', pg_temp.meta_galeria())$$,
  '%reportes_metadatos_origen_coherente%',
  'reportes_metadatos_origen_coherente rechaza via galeria con origen live aun en un INSERT de postgres');
select throws_like(
  $$select pg_temp.privilegiado('72000000-0000-4000-8000-0000000000e2', 'galeria', pg_temp.meta_camara())$$,
  '%reportes_metadatos_origen_coherente%', 'y via camara con origen galeria');
select throws_ok(
  $$select pg_temp.privilegiado('72000000-0000-4000-8000-0000000000e3', 'live', pg_temp.meta_camara() - 'via')$$,
  '23514', null, 'y metadatos sin via: sin via no hay correspondencia que afirmar');
select throws_like(
  $$update public.reportes set origen_captura = 'galeria' where id = '72000000-0000-4000-8000-0000000000a1'$$,
  '%reportes_metadatos_origen_coherente%', 'un UPDATE del origen que rompe la correspondencia tambien se rechaza');
select lives_ok(
  $$select pg_temp.privilegiado('72000000-0000-4000-8000-0000000000e4', 'desconocido', null)$$,
  'sin metadatos, cualquier origen');

-- =============================================================================
-- 3. Inmutabilidad
-- =============================================================================
select has_trigger('public', 'reportes', 'trg_reportes_metadatos_inmutables',
  'trg_reportes_metadatos_inmutables existe');
select trigger_is('public', 'reportes', 'trg_reportes_metadatos_inmutables', 'public', 'reportes_metadatos_inmutables',
  'y ejecuta public.reportes_metadatos_inmutables()');
select throws_ok(
  $$update public.reportes set metadatos_captura = jsonb_set(metadatos_captura, '{dispositivo,plataforma}', '"iOS"')
     where id = '72000000-0000-4000-8000-0000000000a1'$$,
  'P0001', 'metadatos_inmutables: los metadatos de captura se fijan al crear el reporte',
  'cambiar los metadatos falla con metadatos_inmutables');
select throws_ok(
  $$update public.reportes set metadatos_captura = null where id = '72000000-0000-4000-8000-0000000000a1'$$,
  'P0001', 'metadatos_inmutables: los metadatos de captura se fijan al crear el reporte',
  'ni siquiera se pueden borrar a null');
select throws_ok(
  $$update public.reportes set metadatos_captura = pg_temp.meta_camara() where id = '72000000-0000-4000-8000-0000000000a3'$$,
  'P0001', 'metadatos_inmutables: los metadatos de captura se fijan al crear el reporte',
  'ni escribirlos despues en un reporte que nacio sin ellos');
select lives_ok(
  $$update public.reportes set metadatos_captura = metadatos_captura where id = '72000000-0000-4000-8000-0000000000a1'$$,
  'un UPDATE que no cambia el valor pasa');
select is(
  (select metadatos_captura from public.reportes where id = '72000000-0000-4000-8000-0000000000a1'),
  pg_temp.meta_camara(), 'y los metadatos siguen siendo los declarados');

-- =============================================================================
-- 4. Lectura por rol
-- =============================================================================
set local role authenticated;
set local request.jwt.claims to '{"sub":"72000000-0000-4000-8000-000000000001","role":"authenticated"}';
select is(
  (select metadatos_captura ->> 'via' from public.reportes where id = '72000000-0000-4000-8000-0000000000a1'),
  'camara', 'el autor lee sus metadatos de captura');
set local request.jwt.claims to '{"sub":"72000000-0000-4000-8000-000000000002","role":"authenticated"}';
select is(
  (select count(*)::int from public.reportes where id = '72000000-0000-4000-8000-0000000000a1'), 0,
  'otro ciudadano no ve la fila');
select is(
  (select count(*)::int from public.reportes
    where metadatos_captura is not null and autor_id <> '72000000-0000-4000-8000-000000000002'), 0,
  'ni los metadatos de captura de nadie mas: 0 filas');
set local request.jwt.claims to '{"sub":"72000000-0000-4000-8000-000000000003","role":"authenticated"}';
select is(
  (select metadatos_captura ->> 'via' from public.reportes where id = '72000000-0000-4000-8000-0000000000a1'),
  'camara', 'el validador los lee');
set local request.jwt.claims to '{"sub":"72000000-0000-4000-8000-000000000004","role":"authenticated"}';
select is(
  (select metadatos_captura ->> 'via' from public.reportes where id = '72000000-0000-4000-8000-0000000000a1'),
  'camara', 'el administrador los lee');
reset role; set local request.jwt.claims to '';

set local role anon;
select throws_ok(
  $$select metadatos_captura from public.reportes where id = '72000000-0000-4000-8000-0000000000a1'$$,
  '42501', null, 'anon no tiene SELECT sobre reportes');
reset role;

-- Una sesion anonima de Auth es un ciudadano: crea por crear_reporte y lee solo lo suyo.
select lives_ok(
  $$select set_config('qtpillo.t73_anon', pg_temp.crear_anonimo('72000000-0000-4000-8000-0000000000f1'), true)$$,
  'una sesion anonima (is_anonymous) crea su reporte con crear_reporte');
set local role authenticated;
set local request.jwt.claims to '{"sub":"72000000-0000-4000-8000-000000000005","role":"authenticated","is_anonymous":true}';
select is(
  (select string_agg(id::text || '|' || coalesce(metadatos_captura ->> 'via', '-'), ',') from public.reportes),
  '72000000-0000-4000-8000-0000000000f1|camara',
  'y lee solo lo suyo: su reporte con sus metadatos, ninguno ajeno');
reset role; set local request.jwt.claims to '';

set local role qtpillo_api;
select is(
  (select metadatos_captura ->> 'via' from public.reportes where id = '72000000-0000-4000-8000-0000000000a2'),
  'galeria', 'qtpillo_api los lee');
reset role;
set local role qtpillo_worker;
select is(
  (select metadatos_captura ->> 'via' from public.reportes where id = '72000000-0000-4000-8000-0000000000a2'),
  'galeria', 'qtpillo_worker los lee: son una entrada del analisis');
reset role;

-- =============================================================================
-- 5. Retencion: la purga anonimiza los metadatos y ningun otro UPDATE los cambia
-- =============================================================================
select has_function('public', 'metadatos_captura_anonimizados', array['jsonb'],
  'metadatos_captura_anonimizados(jsonb) existe');
select is(public.metadatos_captura_anonimizados(null), null::jsonb, 'null queda null');
select is(public.metadatos_captura_anonimizados(pg_temp.meta_galeria()), pg_temp.meta_galeria(),
  'sin marca ni modelo del telefono no cambia nada');
select ok(
  (select not (m -> 'dispositivo' ? 'modelo') and not (m -> 'exif_escrito' ? 'make')
      and not (m -> 'exif_escrito' ? 'model') and not (m -> 'campos' ? 'make')
      and not (m -> 'campos' ? 'model') and m -> 'campos_completados' = '[]'::jsonb
     from (select public.metadatos_captura_anonimizados(pg_temp.meta_camara()) as m) x),
  'quita dispositivo.modelo, exif_escrito.make/model, campos.make/model y su mencion en campos_completados');
select is(
  public.metadatos_captura_anonimizados(pg_temp.meta_camara())
    - 'dispositivo' - 'exif_escrito' - 'campos' - 'campos_completados',
  pg_temp.meta_camara() - 'dispositivo' - 'exif_escrito' - 'campos' - 'campos_completados',
  'y conserva todo lo demas: version, via, camara y objetivo');

-- El owner no puede imitar la retencion con otro valor, ni el worker tocar la columna.
update public.reportes set estado = 'en_analisis' where id = '72000000-0000-4000-8000-0000000000a2';
update public.reportes set estado = 'descartado'  where id = '72000000-0000-4000-8000-0000000000a2';
select throws_ok(
  $$update public.reportes set estado = 'purgado', metadatos_captura = null where id = '72000000-0000-4000-8000-0000000000a2'$$,
  'P0001', 'metadatos_inmutables: los metadatos de captura se fijan al crear el reporte',
  'ni el owner, al purgar, deja un valor distinto del anonimizado');
set local role qtpillo_worker;
select throws_ok(
  $$update public.reportes set metadatos_captura = null where id = '72000000-0000-4000-8000-0000000000a1'$$,
  '42501', null, 'qtpillo_worker no tiene UPDATE sobre la columna');
reset role;

-- El expediente del autor vence y la retencion lo purga.
update public.reportes set estado = 'en_analisis' where id = '72000000-0000-4000-8000-0000000000a1';
update public.reportes set estado = 'descartado'  where id = '72000000-0000-4000-8000-0000000000a1';
update public.reportes
   set decision_final_en = now() - interval '400 days', estado_cambiado_en = now() - interval '400 days'
 where id = '72000000-0000-4000-8000-0000000000a1';
select lives_ok($$select public.ejecutar_retencion(true)$$, 'ejecutar_retencion purga el expediente vencido');
select is((select estado from public.reportes where id = '72000000-0000-4000-8000-0000000000a1'), 'purgado'::public.estado_reporte,
  'el reporte queda purgado');
select is((select metadatos_captura from public.reportes where id = '72000000-0000-4000-8000-0000000000a1'),
  public.metadatos_captura_anonimizados(pg_temp.meta_camara()),
  'con los metadatos anonimizados: sin marca ni modelo del telefono');
select is(
  (select metadatos_captura ->> 'via' || '|' || origen_captura::text from public.reportes where id = '72000000-0000-4000-8000-0000000000a1'),
  'camara|live', 'la via y el origen siguen correspondiendose');
select ok(
  (select bool_or((payload -> 'campos') ? 'metadatos_captura') from public.custodia_eventos
    where reporte_id = '72000000-0000-4000-8000-0000000000a1' and accion = 'retencion_datos_anonimizados'
      and objeto_tipo = 'politica_retencion'),
  'retencion_datos_anonimizados declara metadatos_captura entre los campos anonimizados');
select ok((select integra from public.verificar_cadena('72000000-0000-4000-8000-0000000000a1')), 'la cadena sigue integra tras la purga');
select throws_ok(
  $$update public.reportes set metadatos_captura = null where id = '72000000-0000-4000-8000-0000000000a1'$$,
  'P0001', 'metadatos_inmutables: los metadatos de captura se fijan al crear el reporte',
  'tras la purga, un UPDATE normal sigue rechazado');

select * from finish();
rollback;

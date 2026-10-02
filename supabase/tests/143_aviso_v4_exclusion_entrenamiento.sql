-- =============================================================================
-- QTPillo · test 143 · aviso 2026-10-v4 y exclusion de las fotos del entrenamiento
-- Cubre RD-01, RD-03, RD-04 y RD-05 (sdd/reto1-expediente-validador/spec; DA-68, DA-92, DA-94)
-- · valida lote 143
-- Garantia: 2026-10-v4 es el unico aviso vigente, con el titulo y el texto revisado byte a
-- byte (su huella es la de referencia), y 2026-09-v3 queda cerrado sin borrarse, sin intervalo
-- sin aviso; v4 declara la finalidad de entrenar y mejorar el sistema con las fotos difuminadas,
-- la placa leida, los datos del reporte y las correcciones del personal, con seudonimo y sin
-- original, ubicacion exacta, descripcion ni contacto; nombra a Cloudflare R2; y reconoce el
-- derecho a excluir las fotos al reportar y despues, de forma irreversible; un consentimiento
-- v3 exige reconsentimiento. crear_reporte tiene una sola firma de 16 parametros con
-- p_excluir_fotos_entrenamiento boolean default false al final, SECURITY DEFINER y EXECUTE
-- solo para authenticated (los mismos grants que antes); sin el parametro el reporte nace con
-- las fotos incluidas y con true nace excluido por la via captura. crear_reporte_clip tiene una
-- sola firma de 17 parametros con el mismo parametro al final, el EXECUTE del lote 122
-- (authenticated y qtpillo_api) y pasa la eleccion a crear_reporte. La exclusion solo pasa de
-- false a true (P0001 exclusion_entrenamiento_irreversible en otro caso) y la fecha la fija la
-- base. excluir_reporte_entrenamiento() y preferencia_entrenamiento() son solo del autor,
-- tambien con su sesion anonima (42501 exclusion_no_autorizada a cualquier otro, sin revelar si
-- el reporte existe); la exclusion es idempotente y deja una sola fila entrenamiento.exclusion
-- en auditoria_log sin datos personales.
-- En el arnes pg_jsonschema es un stub: la validacion de preferencia_entrenamiento.v1 se omite
-- con skip y corre en Supabase con la copia literal.
-- =============================================================================
begin;
select plan(98);

-- Preparacion exclusiva de pruebas: membresias para ejecutar como los roles de conexion y un
-- limite de ingesta holgado; se revierten con el ROLLBACK final.
grant qtpillo_worker, qtpillo_api to postgres;
update public.configuraciones set vigente_hasta = now()
 where clave = 'limites_ingesta' and vigente_hasta is null;
insert into public.configuraciones (clave, version, valor, descripcion)
select 'limites_ingesta', max(version) + 1,
       '{"version":1,"ventana_minutos":60,"max_por_autor":1000,"max_por_dispositivo":1000}',
       'limite de prueba 121'
  from public.configuraciones where clave = 'limites_ingesta';

-- 1 ciudadano registrado · 2 validador · 3 ciudadano con sesion anonima · 4 otro ciudadano
insert into auth.users (instance_id, id, aud, role, email, created_at, updated_at, is_anonymous)
select '00000000-0000-0000-0000-000000000000', ('12100000-0000-4000-8000-00000000000' || n)::uuid,
       'authenticated', 'authenticated', case when n = 3 then null else 'u' || n || '@t121.test' end,
       now(), now(), n = 3
  from generate_series(1, 4) as n
on conflict (id) do nothing;
update public.perfiles set rol = 'validador' where id = '12100000-0000-4000-8000-000000000002';

create temp table t121 (clave text primary key, valor text);

-- como(rol, sub, sql, anonimo) ejecuta sql con ese rol y esos claims; devuelve el texto o
-- 'ERROR <sqlstate>: <mensaje>'.
create function pg_temp.como(p_rol text, p_sub text, p_sql text, p_anonimo boolean default false)
returns text language plpgsql as $f$
declare v text;
begin
  begin
    perform set_config('request.jwt.claims',
      case when p_sub is null then ''
           else json_build_object('sub', p_sub, 'role', 'authenticated', 'is_anonymous', p_anonimo)::text end,
      true);
    execute format('set local role %I', p_rol);
    execute p_sql into v;
    reset role;
    perform set_config('request.jwt.claims', '', true);
    return v;
  exception when others then
    reset role;
    perform set_config('request.jwt.claims', '', true);
    return 'ERROR ' || sqlstate || ': ' || sqlerrm;
  end;
end $f$;
create function pg_temp.u(p_n integer) returns text
language sql immutable as $f$ select '12100000-0000-4000-8000-00000000000' || p_n $f$;
create function pg_temp.x(p_sufijo text) returns text
language sql immutable as $f$ select '12100000-0000-4000-8000-' || lpad(p_sufijo, 12, '0') $f$;
create function pg_temp.guardar(p_clave text, p_valor text) returns text
language sql as $f$
  insert into t121 (clave, valor) values (p_clave, p_valor)
  on conflict (clave) do update set valor = excluded.valor
  returning valor;
$f$;
create function pg_temp.j(p_clave text) returns jsonb
language plpgsql as $f$
declare v text;
begin
  select t.valor into v from t121 t where t.clave = p_clave;
  return v::jsonb;
exception when others then
  return null;
end $f$;
-- crear(persona, id, aviso, hash, excluir, forma, anonimo): crear_reporte como esa persona con el
-- aviso y el hash de esas versiones (vigente = el vigente). forma: 'omitido' (15 argumentos
-- posicionales), 'posicional' (16) o 'nombre' (p_excluir_fotos_entrenamiento => ...). Devuelve
-- el numero de expediente o el error.
create function pg_temp.crear(p_n integer, p_id text, p_aviso text, p_hash text, p_excluir boolean default null,
                              p_forma text default 'omitido', p_anonimo boolean default false,
                              p_sembrar boolean default true)
returns text language plpgsql as $f$
begin
  -- El original ya subido a Storage por su autor, con su tamano: crear_reporte lo exige (lote 124).
  insert into storage.objects (bucket_id, name, owner, metadata)
  select 'evidencias-originales', pg_temp.u(p_n) || '/' || p_id || '/' || p_id || '.jpg', pg_temp.u(p_n)::uuid,
         '{"size": 1000, "mimetype": "image/jpeg"}'
   where p_sembrar and not exists (select 1 from storage.objects o where o.bucket_id = 'evidencias-originales'
                        and o.name = pg_temp.u(p_n) || '/' || p_id || '/' || p_id || '.jpg');
  return pg_temp.como('authenticated', pg_temp.u(p_n), format(
    $s$select coalesce(r.numero_expediente, r.reporte_id::text) from public.crear_reporte(
         %L::uuid, '{"lat":6.2442,"lon":-75.5812}'::jsonb, 8.0, now() - interval '1 minute', null, 'carro', null,
         (select id from public.avisos_legales where %s), (select sha256 from public.avisos_legales where %s),
         'test/121',
         jsonb_build_array(jsonb_build_object('orden', 1, 'mime', 'image/jpeg', 'tamano_bytes', 1000,
           'ruta_storage', %L, 'sha256_servidor', repeat('12', 32))),
         'desconocido', null, null, null%s) r$s$,
    p_id,
    case when p_aviso = 'vigente' then 'vigente_hasta is null' else format('version = %L', p_aviso) end,
    case when p_hash = 'vigente' then 'vigente_hasta is null' else format('version = %L', p_hash) end,
    pg_temp.u(p_n) || '/' || p_id || '/' || p_id || '.jpg',
    case p_forma when 'omitido' then ''
                 when 'posicional' then ', ' || coalesce(p_excluir::text, 'null') || '::boolean'
                 else ', p_excluir_fotos_entrenamiento => ' || coalesce(p_excluir::text, 'null') || '::boolean' end),
    p_anonimo);
end $f$;
-- excl(persona, id, anonimo) y pref(persona, id, anonimo): las dos RPC del autor.
create function pg_temp.excl(p_n integer, p_id text, p_anonimo boolean default false) returns text
language sql as $f$
  select pg_temp.como('authenticated', pg_temp.u(p_n),
                      format('select public.excluir_reporte_entrenamiento(%L::uuid)::text', p_id), p_anonimo)
$f$;
create function pg_temp.pref(p_n integer, p_id text, p_anonimo boolean default false) returns text
language sql as $f$
  select pg_temp.como('authenticated', pg_temp.u(p_n),
                      format('select public.preferencia_entrenamiento(%L::uuid)::text', p_id), p_anonimo)
$f$;
-- estado(id): la exclusion persistida de un reporte.
create function pg_temp.estado(p_id text) returns jsonb
language sql as $f$
  select jsonb_build_object('excluidas', r.entrenamiento_fotos_excluidas,
                            'con_fecha', r.entrenamiento_excluido_en is not null,
                            'via', r.entrenamiento_exclusion_via)
    from public.reportes r where r.id = p_id::uuid
$f$;

-- =============================================================================
-- 1. Un solo aviso vigente: 2026-10-v4; v3 cerrado sin borrarse
-- =============================================================================
-- RD-01
select is((select array_agg(version order by vigente_desde) from public.avisos_legales where vigente_hasta is null),
          array['2026-10-v4'], 'el unico aviso vigente es 2026-10-v4');
select is((select count(*)::int from public.avisos_legales
            where version in ('2026-09-v1', '2026-09-v2', '2026-09-v3') and vigente_hasta is not null), 3,
          'v1, v2 y v3 siguen existiendo y estan cerrados');
select is((select v4.vigente_desde from public.avisos_legales v4 where v4.version = '2026-10-v4'),
          (select v3.vigente_hasta from public.avisos_legales v3 where v3.version = '2026-09-v3'),
          'v4 empieza cuando termina v3: no hay un intervalo sin aviso');
select is((select titulo from public.avisos_legales where version = '2026-10-v4'),
          'Autorización de tratamiento de datos personales — QTPillo', 'titulo del aviso v4');
select is((select sha256 from public.avisos_legales where version = '2026-10-v4'),
          '8fae2211db6d6cc3fe2a285dbd0ce9b6a0cf983c7a9130d1abc8d0560c34f505',
          'la huella de v4 es la del texto revisado: se copio byte a byte');
select ok((select right(contenido_md, 1) <> E'\n' from public.avisos_legales where version = '2026-10-v4'),
          'el texto no termina en salto de linea: la huella de la PWA se calcula sobre los mismos bytes');
select ok((select contenido_md like '%' || v.texto || '%' from public.avisos_legales where version = '2026-10-v4'),
          'v4 ' || v.descripcion)
  from (values
    ('**Ley 1581 de 2012**', 'cita la Ley 1581 de 2012'),
    ('usamos tu reporte para entrenar y mejorar el sistema', 'declara la finalidad de entrenar y mejorar el sistema'),
    ('las fotos difuminadas, la placa leída del vehículo reportado, los datos del reporte y las correcciones que hace el personal',
     'nombra lo que entra: fotos difuminadas, placa leida, datos del reporte y correcciones del personal'),
    ('lleva un seudónimo en lugar de tu identificación y nunca incluye la foto original, tu ubicación exacta, la descripción que escribes ni tus datos de contacto',
     'excluye original, ubicacion exacta, descripcion y contacto, con seudonimo'),
    ('Cloudflare guarda, en su servicio R2, la copia para entrenar y mejorar el sistema',
     'nombra a Cloudflare R2 como quien guarda la copia'),
    ('«Excluir mis fotos del entrenamiento»', 'nombra la casilla de la captura'),
    ('o después, desde Mis reportes', 'reconoce la exclusion posterior desde Mis reportes'),
    ('La exclusión no se puede deshacer', 'declara que la exclusion es irreversible'),
    ('retiramos también su copia del entrenamiento', 'retira la copia cuando se borra el expediente'),
    ('excluir tus fotos del entrenamiento', 'incluye la exclusion entre los derechos')
  ) as v(texto, descripcion);
select is((select array_agg(m[1] order by o)
             from public.avisos_legales a,
                  regexp_matches(a.contenido_md, '^### (.+)$', 'gn') with ordinality as r(m, o)
            where a.version = '2026-10-v4'),
          array['Quién trata tus datos', 'Qué datos tratamos', 'Para qué los usamos',
                'Excluir tus fotos del entrenamiento', 'Proveedores y envío fuera de Colombia',
                'Cuánto tiempo los guardamos', 'Tus derechos', 'Más información'],
          'v4 tiene sus ocho secciones en orden, con la de la exclusion');
select is(pg_temp.como('anon', null, 'select version from public.avisos_legales where vigente_hasta is null'),
          '2026-10-v4', 'anon lee el aviso vigente antes de aceptarlo');
select throws_like(
  $$update public.avisos_legales set contenido_md = contenido_md || ' ' where version = '2026-10-v4'$$,
  '%avisos_legales_inmutable%', 'el texto de v4 no cambia: una version nueva es otro aviso');
select throws_ok(
  $$update public.avisos_legales set vigente_hasta = null where version = '2026-09-v3'$$,
  '23505', null, 'v3 no se reabre: nunca hay dos avisos vigentes');

-- RD-01 · reconsentimiento
select matches(pg_temp.crear(1, pg_temp.x('a0'), '2026-09-v3', '2026-09-v3'), '^ERROR P0001: aviso_legal_no_vigente',
               'un consentimiento v3 falla con aviso_legal_no_vigente');
select matches(pg_temp.crear(1, pg_temp.x('a0'), 'vigente', '2026-09-v3'), 'consentimiento_invalido',
               'el aviso vigente con el hash de v3 falla con consentimiento_invalido');
select is((select count(*)::int from public.reportes where id = pg_temp.x('a0')::uuid), 0,
          'ningun consentimiento v3 deja reporte');

-- =============================================================================
-- 2. crear_reporte: una sola firma, los mismos grants, la eleccion al reportar
-- =============================================================================
-- RD-03
select is((select array_agg(p.pronargs::int) from pg_proc p join pg_namespace n on n.oid = p.pronamespace
            where n.nspname = 'public' and p.proname = 'crear_reporte'),
          array[16], 'crear_reporte tiene una sola firma, de 16 parametros');
select ok(to_regprocedure('public.crear_reporte(uuid,jsonb,numeric,timestamptz,jsonb,public.tipo_vehiculo,text,uuid,text,text,jsonb,public.origen_captura,text,text,jsonb)') is null,
          'la firma de 15 parametros ya no existe');
select ok(pg_get_function_arguments('public.crear_reporte(uuid,jsonb,numeric,timestamptz,jsonb,public.tipo_vehiculo,text,uuid,text,text,jsonb,public.origen_captura,text,text,jsonb,boolean)'::regprocedure)
            ~ 'p_metadatos_captura jsonb DEFAULT NULL::jsonb, p_excluir_fotos_entrenamiento boolean DEFAULT false$',
          'p_excluir_fotos_entrenamiento va al final con default false');
select ok((select p.prosecdef and p.proconfig = array['search_path=""']
             from pg_proc p where p.oid = 'public.crear_reporte(uuid,jsonb,numeric,timestamptz,jsonb,public.tipo_vehiculo,text,uuid,text,text,jsonb,public.origen_captura,text,text,jsonb,boolean)'::regprocedure),
          'crear_reporte sigue SECURITY DEFINER con search_path vacio');
select is(
  (select coalesce(array_agg(r order by r), '{}')
     from unnest(array['anon', 'authenticated', 'service_role', 'qtpillo_api', 'qtpillo_worker',
                       'qtpillo_simulador']) as r
    where has_function_privilege(r, 'public.crear_reporte(uuid,jsonb,numeric,timestamptz,jsonb,public.tipo_vehiculo,text,uuid,text,text,jsonb,public.origen_captura,text,text,jsonb,boolean)', 'EXECUTE')),
  array['authenticated'], 'EXECUTE de crear_reporte solo para authenticated, como antes');
select ok(not exists (
  select 1 from pg_proc p
   join pg_namespace n on n.oid = p.pronamespace
   cross join lateral aclexplode(coalesce(p.proacl, acldefault('f', p.proowner))) as a
   where n.nspname = 'public' and p.proname = 'crear_reporte' and a.grantee = 0 and a.privilege_type = 'EXECUTE'),
  'PUBLIC no conserva EXECUTE sobre crear_reporte');

select ok(pg_temp.crear(1, pg_temp.x(v.id), 'vigente', 'vigente', v.excluir, v.forma) !~ '^ERROR',
          'crear_reporte acepta la llamada ' || v.descripcion)
  from (values ('a1', null::boolean, 'omitido',    'sin el parametro (15 argumentos)'),
               ('a2', true,          'posicional', 'con true en la posicion 16'),
               ('a3', true,          'nombre',     'con p_excluir_fotos_entrenamiento => true'),
               ('a4', false,         'nombre',     'con p_excluir_fotos_entrenamiento => false'),
               ('a5', null,          'nombre',     'con p_excluir_fotos_entrenamiento => null')) as v(id, excluir, forma, descripcion);
select is(pg_temp.estado(pg_temp.x(v.id)), v.esperado, v.descripcion)
  from (values
    ('a1', '{"excluidas": false, "con_fecha": false, "via": null}'::jsonb, 'sin el parametro las fotos quedan incluidas'),
    ('a2', '{"excluidas": true, "con_fecha": true, "via": "captura"}'::jsonb, 'con true nace excluido por la via captura'),
    ('a3', '{"excluidas": true, "con_fecha": true, "via": "captura"}'::jsonb, 'por nombre, igual'),
    ('a4', '{"excluidas": false, "con_fecha": false, "via": null}'::jsonb, 'con false quedan incluidas'),
    ('a5', '{"excluidas": false, "con_fecha": false, "via": null}'::jsonb, 'con null quedan incluidas')
  ) as v(id, esperado, descripcion);
select is((select a.version from public.reportes r join public.avisos_legales a on a.id = r.aviso_legal_id
            where r.id = pg_temp.x('a1')::uuid), '2026-10-v4', 'el reporte nuevo queda vinculado a v4');
select ok((select count(*) = 1 from public.analisis where reporte_id = pg_temp.x('a2')::uuid and estado = 'pendiente'),
          'la ingesta sigue siendo write-first: el reporte excluido tambien encola su analisis');
select matches(pg_temp.crear(1, pg_temp.x('a8'), 'vigente', 'vigente', true, 'nombre', false, false), 'evidencia_no_subida',
               'con la firma nueva sigue la comprobacion de Storage del lote 124: un original que no se subio es evidencia_no_subida');
select is((select count(*)::int from public.reportes where id = pg_temp.x('a8')::uuid), 0, 'y no deja reporte');
select ok(pg_temp.crear(3, pg_temp.x('a6'), 'vigente', 'vigente', true, 'nombre', true) !~ '^ERROR',
          'una sesion anonima tambien elige excluir al reportar');

-- =============================================================================
-- 2b. crear_reporte_clip: una sola firma, el EXECUTE del lote 122 y la misma eleccion
-- =============================================================================
-- clip(persona, id, excluir, forma): crear_reporte_clip con una foto y un clip de 10 s bajo
-- <uid>/<id>/. forma: 'omitido' (16 argumentos posicionales), 'posicional' (17) o 'nombre'.
-- Devuelve el numero de expediente (con ' ya_recibido' si es un reenvio) o el error.
create function pg_temp.clip(p_n integer, p_id text, p_excluir boolean default null,
                             p_forma text default 'omitido')
returns text language plpgsql as $f$
begin
  insert into storage.objects (bucket_id, name, owner, metadata)
  select 'evidencias-originales', pg_temp.u(p_n) || '/' || p_id || '/' || p_id || '.jpg', pg_temp.u(p_n)::uuid,
         '{"size": 1000, "mimetype": "image/jpeg"}'
   where not exists (select 1 from storage.objects o where o.bucket_id = 'evidencias-originales'
                        and o.name = pg_temp.u(p_n) || '/' || p_id || '/' || p_id || '.jpg');
  return pg_temp.como('authenticated', pg_temp.u(p_n), format(
    $s$select coalesce(r.numero_expediente, r.reporte_id::text) || case when r.ya_recibido then ' ya_recibido' else '' end
         from public.crear_reporte_clip(
         %L::uuid, '{"lat":6.2442,"lon":-75.5812}'::jsonb,
         (select id from public.avisos_legales where vigente_hasta is null),
         (select sha256 from public.avisos_legales where vigente_hasta is null),
         'desconocido',
         jsonb_build_array(jsonb_build_object('orden', 1, 'mime', 'image/jpeg', 'tamano_bytes', 1000,
           'ruta_storage', %L, 'sha256_servidor', repeat('12', 32))),
         jsonb_build_object('mime', 'video/mp4', 'ruta_storage', %L, 'sha256_servidor', %L,
           'tamano_bytes', 2000, 'duracion_s', 10),
         8.0, now() - interval '1 minute', null, 'carro', null, 'test/121', null, null, null%s) r$s$,
    p_id,
    pg_temp.u(p_n) || '/' || p_id || '/' || p_id || '.jpg',
    pg_temp.u(p_n) || '/' || p_id || '/' || p_id || '.mp4',
    encode(extensions.digest(p_id, 'sha256'), 'hex'),
    case p_forma when 'omitido' then ''
                 when 'posicional' then ', ' || coalesce(p_excluir::text, 'null') || '::boolean'
                 else ', p_excluir_fotos_entrenamiento => ' || coalesce(p_excluir::text, 'null') || '::boolean' end));
end $f$;

select is((select array_agg(p.pronargs::int) from pg_proc p join pg_namespace n on n.oid = p.pronamespace
            where n.nspname = 'public' and p.proname = 'crear_reporte_clip'),
          array[17], 'crear_reporte_clip tiene una sola firma, de 17 parametros');
select ok(to_regprocedure('public.crear_reporte_clip(uuid,jsonb,uuid,text,text,jsonb,jsonb,numeric,timestamptz,jsonb,public.tipo_vehiculo,text,text,text,text,jsonb)') is null,
          'la firma de 16 parametros de crear_reporte_clip ya no existe');
select ok(pg_get_function_arguments('public.crear_reporte_clip(uuid,jsonb,uuid,text,text,jsonb,jsonb,numeric,timestamptz,jsonb,public.tipo_vehiculo,text,text,text,text,jsonb,boolean)'::regprocedure)
            ~ 'p_metadatos_captura jsonb DEFAULT NULL::jsonb, p_excluir_fotos_entrenamiento boolean DEFAULT false$',
          'en crear_reporte_clip p_excluir_fotos_entrenamiento tambien va al final con default false');
select ok((select p.prosecdef and p.proconfig = array['search_path=""']
             from pg_proc p where p.oid = 'public.crear_reporte_clip(uuid,jsonb,uuid,text,text,jsonb,jsonb,numeric,timestamptz,jsonb,public.tipo_vehiculo,text,text,text,text,jsonb,boolean)'::regprocedure),
          'crear_reporte_clip sigue SECURITY DEFINER con search_path vacio');
select is(
  (select coalesce(array_agg(r order by r), '{}')
     from unnest(array['anon', 'authenticated', 'qtpillo_api', 'qtpillo_worker', 'qtpillo_simulador']) as r
    where has_function_privilege(r, 'public.crear_reporte_clip(uuid,jsonb,uuid,text,text,jsonb,jsonb,numeric,timestamptz,jsonb,public.tipo_vehiculo,text,text,text,text,jsonb,boolean)', 'EXECUTE')),
  array['authenticated', 'qtpillo_api'], 'EXECUTE de crear_reporte_clip para authenticated y qtpillo_api, como en el lote 122');

select ok(pg_temp.clip(1, pg_temp.x(v.id), v.excluir, v.forma) !~ '^ERROR',
          'crear_reporte_clip acepta la llamada ' || v.descripcion)
  from (values ('c1', null::boolean, 'omitido',    'sin el parametro (16 argumentos)'),
               ('c2', true,          'posicional', 'con true en la posicion 17'),
               ('c3', true,          'nombre',     'con p_excluir_fotos_entrenamiento => true')) as v(id, excluir, forma, descripcion);
select is(pg_temp.estado(pg_temp.x(v.id)), v.esperado, v.descripcion)
  from (values
    ('c1', '{"excluidas": false, "con_fecha": false, "via": null}'::jsonb, 'un clip sin el parametro deja las fotos incluidas'),
    ('c2', '{"excluidas": true, "con_fecha": true, "via": "captura"}'::jsonb, 'un clip con true nace excluido por la via captura'),
    ('c3', '{"excluidas": true, "con_fecha": true, "via": "captura"}'::jsonb, 'por nombre, igual')
  ) as v(id, esperado, descripcion);
select ok((select count(*) = 1 from public.reportes_clips where reporte_id = pg_temp.x('c2')::uuid)
          and (select count(*) = 1 from public.analisis where reporte_id = pg_temp.x('c2')::uuid and estado = 'pendiente'),
          'el clip excluido deja su clip y encola su analisis en la misma transaccion');
select matches(pg_temp.clip(1, pg_temp.x('c2'), true, 'posicional'), ' ya_recibido$',
               'el reenvio identico de un clip excluido devuelve ya_recibido sin crear nada');

-- =============================================================================
-- 3. Irreversibilidad
-- =============================================================================
-- RD-04
select is((select array_agg(column_name::text || ':' || data_type || ':' || is_nullable || ':' || coalesce(column_default, 'null')
                            order by column_name)
             from information_schema.columns
            where table_schema = 'public' and table_name = 'reportes' and column_name like 'entrenamiento_%'),
          array['entrenamiento_excluido_en:timestamp with time zone:YES:null',
                'entrenamiento_exclusion_via:text:YES:null',
                'entrenamiento_fotos_excluidas:boolean:NO:false'],
          'reportes lleva la exclusion, su fecha y su via; incluidas por defecto');
select trigger_is('public', 'reportes', 'trg_reportes_exclusion_entrenamiento',
                  'public', 'reportes_exclusion_entrenamiento',
                  'trg_reportes_exclusion_entrenamiento ejecuta reportes_exclusion_entrenamiento()');
select matches(pg_temp.como('postgres', null, v.sql), v.error, v.descripcion)
  from (values
    (format('update public.reportes set entrenamiento_fotos_excluidas = false where id = %L returning id::text', pg_temp.x('a2')),
     '^ERROR P0001: exclusion_entrenamiento_irreversible:', 'excluido no vuelve a incluido, ni por el owner'),
    (format('update public.reportes set entrenamiento_excluido_en = now() - interval ''1 day'' where id = %L returning id::text', pg_temp.x('a2')),
     '^ERROR P0001: exclusion_entrenamiento_irreversible:', 'la fecha de la exclusion no cambia'),
    (format('update public.reportes set entrenamiento_exclusion_via = ''mis_reportes'' where id = %L returning id::text', pg_temp.x('a2')),
     '^ERROR P0001: exclusion_entrenamiento_irreversible:', 'la via de la exclusion no cambia'),
    (format('update public.reportes set entrenamiento_exclusion_via = ''captura'' where id = %L returning id::text', pg_temp.x('a1')),
     '^ERROR P0001: exclusion_entrenamiento_irreversible:', 'sin exclusion no hay via'),
    (format('update public.reportes set entrenamiento_excluido_en = now() where id = %L returning id::text', pg_temp.x('a1')),
     '^ERROR P0001: exclusion_entrenamiento_irreversible:', 'sin exclusion no hay fecha'),
    (format('update public.reportes set entrenamiento_fotos_excluidas = true, entrenamiento_exclusion_via = ''otra'' where id = %L returning id::text', pg_temp.x('a4')),
     '^ERROR 23514', 'la via es captura o mis_reportes')
  ) as v(sql, error, descripcion);
select is(pg_temp.estado(pg_temp.x('a2')), '{"excluidas": true, "con_fecha": true, "via": "captura"}'::jsonb,
          'los intentos rechazados no cambian la exclusion');
select matches(pg_temp.como('authenticated', pg_temp.u(1),
                 format('update public.reportes set entrenamiento_fotos_excluidas = true where id = %L returning id::text',
                        pg_temp.x('a1'))),
               '^ERROR 42501', 'el autor no actualiza la columna directamente: solo por la RPC');

-- =============================================================================
-- 4. excluir_reporte_entrenamiento y preferencia_entrenamiento
-- =============================================================================
-- RD-05
select is(
  (select array_agg(p.proname || ':' || p.prosecdef::text || ':' || p.provolatile::text || ':'
                    || (p.proconfig = array['search_path=""'])::text || ':'
                    || (obj_description(p.oid, 'pg_proc') is not null)::text order by p.proname collate "C")
     from pg_proc p join pg_namespace n on n.oid = p.pronamespace
    where n.nspname = 'public'
      and p.proname in ('excluir_reporte_entrenamiento', 'preferencia_entrenamiento', 'reportes_exclusion_entrenamiento')),
  array['excluir_reporte_entrenamiento:true:v:true:true', 'preferencia_entrenamiento:true:s:true:true',
        'reportes_exclusion_entrenamiento:true:v:true:true'],
  'una firma cada una, SECURITY DEFINER, search_path vacio y comentario');
select is(
  (select coalesce(array_agg(r order by r), '{}')
     from unnest(array['anon', 'authenticated', 'service_role', 'qtpillo_api', 'qtpillo_worker',
                       'qtpillo_simulador']) as r
    where has_function_privilege(r, f, 'EXECUTE')),
  e, 'EXECUTE de ' || f)
  from (values ('public.excluir_reporte_entrenamiento(uuid)', array['authenticated']),
               ('public.preferencia_entrenamiento(uuid)', array['authenticated']),
               ('public.reportes_exclusion_entrenamiento()', '{}'::text[])) as v(f, e);

select pg_temp.guardar('pref_a1_antes', pg_temp.pref(1, pg_temp.x('a1')));
select is(pg_temp.j('pref_a1_antes') - 'excluidas_en',
          jsonb_build_object('version', 1, 'reporte_id', pg_temp.x('a1'), 'fotos_excluidas', false, 'via', null,
                             'fotos_en_entrenamiento', true, 'retiro_fotos', 'no_aplica'),
          'preferencia: con v4 y sin exclusion las fotos entran en el entrenamiento');
select pg_temp.guardar('excl_a1', pg_temp.excl(1, pg_temp.x('a1')));
select is(pg_temp.j('excl_a1') - 'excluidas_en',
          jsonb_build_object('version', 1, 'reporte_id', pg_temp.x('a1'), 'fotos_excluidas', true, 'via', 'mis_reportes',
                             'fotos_en_entrenamiento', false, 'retiro_fotos', 'no_aplica'),
          'el autor excluye las fotos despues: via mis_reportes y fuera del entrenamiento');
select is(pg_temp.estado(pg_temp.x('a1')), '{"excluidas": true, "con_fecha": true, "via": "mis_reportes"}'::jsonb,
          'la exclusion queda persistida con su fecha');
select is(pg_temp.j('excl_a1') ->> 'excluidas_en',
          (select to_jsonb(entrenamiento_excluido_en) #>> '{}' from public.reportes where id = pg_temp.x('a1')::uuid),
          'la respuesta trae la fecha que fijo la base');
select pg_temp.guardar('excl_a1_bis', pg_temp.excl(1, pg_temp.x('a1')));
select is(pg_temp.j('excl_a1_bis'), pg_temp.j('excl_a1'), 'excluir otra vez es idempotente: misma respuesta y misma fecha');
select is((select array_agg(jsonb_build_object('actor_tipo', a.actor_tipo, 'actor_id', a.actor_id, 'objeto_tipo', a.objeto_tipo,
                                               'objeto_id', a.objeto_id, 'resultado', a.resultado, 'detalle', a.detalle))
             from public.auditoria_log a
            where a.accion = 'entrenamiento.exclusion' and a.reporte_id = pg_temp.x('a1')::uuid),
          array[jsonb_build_object('actor_tipo', 'ciudadano', 'actor_id', pg_temp.u(1), 'objeto_tipo', 'reporte',
                                   'objeto_id', pg_temp.x('a1'), 'resultado', 'ok', 'detalle', '{"via": "mis_reportes"}'::jsonb)],
          'una sola fila entrenamiento.exclusion, sin datos personales en el detalle');
select is((select count(*)::int from public.auditoria_log
            where accion = 'entrenamiento.exclusion' and reporte_id = pg_temp.x('a2')::uuid), 0,
          'la exclusion al reportar no se audita como exclusion posterior');
select pg_temp.guardar('excl_a6', pg_temp.excl(3, pg_temp.x('a6'), true));
select is(pg_temp.j('excl_a6') ->> 'via', 'captura',
          'la sesion anonima del autor tambien gestiona su reporte (ya excluido al reportar: idempotente)');
select ok(pg_temp.crear(3, pg_temp.x('a7'), 'vigente', 'vigente', null, 'omitido', true) !~ '^ERROR',
          'fixture: la sesion anonima crea a7 con las fotos incluidas');
select is(pg_temp.excl(3, pg_temp.x('a7'), true)::jsonb ->> 'via', 'mis_reportes',
          'la sesion anonima del autor excluye despues');
select is((select actor_tipo::text from public.auditoria_log
            where accion = 'entrenamiento.exclusion' and reporte_id = pg_temp.x('a7')::uuid), 'anonimo',
          'y la auditoria la registra como anonimo');
select matches(v.res, '^ERROR 42501', v.descripcion)
  from (values
    (pg_temp.excl(4, pg_temp.x('a4')), 'otro ciudadano no excluye un reporte ajeno'),
    (pg_temp.excl(2, pg_temp.x('a4')), 'un validador no excluye fotos de un reporte ajeno'),
    (pg_temp.excl(4, pg_temp.x('ff')), 'un reporte inexistente responde igual que uno ajeno'),
    (pg_temp.pref(4, pg_temp.x('a4')), 'otro ciudadano no lee la preferencia'),
    (pg_temp.pref(2, pg_temp.x('a4')), 'un validador no lee la preferencia'),
    (pg_temp.como('authenticated', null, format('select public.excluir_reporte_entrenamiento(%L::uuid)::text', pg_temp.x('a4'))),
     'sin sesion no se excluye'),
    (pg_temp.como('anon', null, format('select public.excluir_reporte_entrenamiento(%L::uuid)::text', pg_temp.x('a4'))),
     'anon no ejecuta excluir_reporte_entrenamiento'),
    (pg_temp.como('qtpillo_api', null, format('select public.preferencia_entrenamiento(%L::uuid)::text', pg_temp.x('a4'))),
     'qtpillo_api no ejecuta preferencia_entrenamiento'),
    (pg_temp.como('qtpillo_worker', null, format('select public.excluir_reporte_entrenamiento(%L::uuid)::text', pg_temp.x('a4'))),
     'qtpillo_worker no ejecuta excluir_reporte_entrenamiento')
  ) as v(res, descripcion);
select ok(pg_temp.excl(4, pg_temp.x('a4')) ~ 'exclusion_no_autorizada' and pg_temp.excl(4, pg_temp.x('ff')) ~ 'exclusion_no_autorizada',
          'el mensaje es exclusion_no_autorizada en los dos casos');
select is(pg_temp.estado(pg_temp.x('a4')), '{"excluidas": false, "con_fecha": false, "via": null}'::jsonb,
          'los rechazos no excluyen nada');
-- Un reporte que acepto v3 (simulado: su aviso se cambia como owner) no entra con fotos.
update public.reportes set aviso_legal_id = (select id from public.avisos_legales where version = '2026-09-v3'),
                           consentimiento_hash = (select sha256 from public.avisos_legales where version = '2026-09-v3')
 where id = pg_temp.x('a5')::uuid;
select is(pg_temp.pref(1, pg_temp.x('a5'))::jsonb ->> 'fotos_en_entrenamiento', 'false',
          'con un aviso anterior a v4 las fotos no entran en el entrenamiento');
select is((select array_agg(k order by k) from jsonb_object_keys(pg_temp.j('excl_a1')) as k),
          array['excluidas_en', 'fotos_en_entrenamiento', 'fotos_excluidas', 'reporte_id', 'retiro_fotos', 'version', 'via'],
          'la respuesta tiene las propiedades de preferencia_entrenamiento.v1');
select case when current_setting('qtpillo.harness', true) = 'true'
  then skip('pg_jsonschema no disponible en arnes; lo comprueba Supabase', 1)
  else ok(extensions.json_matches_schema('{"$schema":"https://json-schema.org/draft/2020-12/schema","$id":"https://qtpillo.quipux.com/schemas/preferencia_entrenamiento.v1.json","title":"preferencia_entrenamiento.v1","description":"Uso de las fotos de un reporte en el entrenamiento, para su autor: salida de public.preferencia_entrenamiento(p_reporte_id) y de public.excluir_reporte_entrenamiento(p_reporte_id), que solo ejecuta el autor (también con su sesión anónima). fotos_excluidas solo pasa de false a true (via captura si se eligió al reportar, mis_reportes si se excluyó después). fotos_en_entrenamiento es true cuando el aviso aceptado declara la finalidad (2026-10-v4 o posterior) y las fotos no están excluidas. retiro_fotos dice si las fotos de un reporte ya exportado esperan su retiro del dataset o ya se retiraron; no_aplica si nunca se exportaron.","type":"object","additionalProperties":false,"required":["version","reporte_id","fotos_excluidas","excluidas_en","via","fotos_en_entrenamiento","retiro_fotos"],"properties":{"version":{"type":"integer","const":1},"reporte_id":{"type":"string","minLength":36,"maxLength":36,"pattern":"^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$"},"fotos_excluidas":{"type":"boolean"},"excluidas_en":{"anyOf":[{"type":"string","minLength":1,"maxLength":40,"format":"date-time"},{"type":"null"}]},"via":{"anyOf":[{"type":"string","enum":["captura","mis_reportes"]},{"type":"null"}]},"fotos_en_entrenamiento":{"type":"boolean"},"retiro_fotos":{"type":"string","enum":["no_aplica","pendiente","completado"]}},"allOf":[{"if":{"required":["fotos_excluidas"],"properties":{"fotos_excluidas":{"const":true}}},"then":{"properties":{"excluidas_en":{"type":"string"},"via":{"type":"string"},"fotos_en_entrenamiento":{"const":false}}},"else":{"properties":{"excluidas_en":{"type":"null"},"via":{"type":"null"},"retiro_fotos":{"const":"no_aplica"}}}}]}'::json, pg_temp.j(c)::json),
          c || ' cumple preferencia_entrenamiento.v1') end
  from unnest(array['pref_a1_antes', 'excl_a1', 'excl_a6']) as c;

select * from finish();
rollback;

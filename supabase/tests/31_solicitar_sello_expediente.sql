-- =============================================================================
-- QTPillo · test 31 · solicitud de sellos de tiempo del expediente
-- Cubre E12 (sdd/reto1-bo-base-datos/spec) · valida lote 43
-- Garantia: solo qtpillo_api ejecuta solicitar_sello_expediente(); la solicitud inserta un
-- sello OpenTimestamps pendiente de un hash que ya pertenece a la cadena de ese expediente,
-- es idempotente, emite sello_solicitado y deja la cadena integra y el sello visible en la
-- verificacion publica; hash no hex, hash ajeno, detalle con claves extra o grande y prueba
-- de mas de 8192 bytes se rechazan con 22023.
-- =============================================================================
begin;
-- Preparacion exclusiva de pruebas: postgres alojado no es superusuario.
-- Membresia y acceso a pgTAP se revierten con el ROLLBACK final.
grant qtpillo_worker, qtpillo_api to postgres;
grant usage on schema extensions to qtpillo_worker, qtpillo_api;
do $$
begin
  if exists (select 1 from pg_roles where rolname = 'qtpillo_simulador') then
    execute 'grant qtpillo_simulador to postgres';
    execute 'grant usage on schema extensions to qtpillo_simulador';
  end if;
end
$$;
select plan(36);

create function pg_temp.como(p_rol text, p_sub text, p_sql text) returns text
language plpgsql as $f$
declare v text;
begin
  if to_regrole(p_rol) is null then
    return 'ERROR rol_inexistente: ' || p_rol;
  end if;
  begin
    perform set_config('request.jwt.claims',
      case when p_sub is null then '' else json_build_object('sub', p_sub, 'role', 'authenticated')::text end, true);
    execute format('set local role %I', p_rol);
    if p_sql ~* '^\s*(insert|update|delete)\M' and p_sql !~* '\mreturning\M' then
      execute p_sql;
    else
      execute p_sql into v;
    end if;
    reset role;
    perform set_config('request.jwt.claims', '', true);
    return v;
  exception when others then
    return 'ERROR ' || sqlstate || ': ' || sqlerrm;
  end;
end $f$;
create function pg_temp.puede(p_rol text, p_firma text) returns boolean
language sql stable as $f$
  select case when to_regrole(p_rol) is null or to_regprocedure(p_firma) is null then null
              else has_function_privilege(p_rol::name, to_regprocedure(p_firma)::oid, 'EXECUTE') end
$f$;

-- ── Identidades y expedientes ───────────────────────────────────────────────
insert into auth.users (instance_id, id, aud, role, email, created_at, updated_at)
values
 ('00000000-0000-0000-0000-000000000000','31000000-0000-4000-8000-000000000001','authenticated','authenticated','ciu@t31.test',now(),now()),
 ('00000000-0000-0000-0000-000000000000','31000000-0000-4000-8000-000000000002','authenticated','authenticated','val@t31.test',now(),now())
on conflict (id) do nothing;
update public.perfiles set rol = 'validador' where id = '31000000-0000-4000-8000-000000000002';

insert into public.reportes (id, autor_id, ubicacion, aviso_legal_id, consentimiento_hash)
select v.id::uuid, '31000000-0000-4000-8000-000000000001',
       extensions.st_setsrid(extensions.st_makepoint(-75.5812, 6.2442), 4326)::extensions.geography,
       (select id from public.avisos_legales where vigente_hasta is null),
       (select sha256 from public.avisos_legales where vigente_hasta is null)
  from (values ('31000000-0000-4000-8000-0000000000a1'), ('31000000-0000-4000-8000-0000000000a2')) as v(id);
update public.reportes set estado = 'en_analisis' where id = '31000000-0000-4000-8000-0000000000a1';
update public.reportes set estado = 'en_revision' where id = '31000000-0000-4000-8000-0000000000a1';

select set_config('qtpillo.t31_h1', (select hash from public.custodia_eventos
  where reporte_id = '31000000-0000-4000-8000-0000000000a1' order by secuencia limit 1), true);
select set_config('qtpillo.t31_ajeno', (select hash from public.custodia_eventos
  where reporte_id = '31000000-0000-4000-8000-0000000000a2' order by secuencia limit 1), true);
select set_config('qtpillo.t31_numero', (select numero_expediente from public.reportes
  where id = '31000000-0000-4000-8000-0000000000a1'), true);

select ok(current_setting('qtpillo.t31_h1') ~ '^[0-9a-f]{64}$' and current_setting('qtpillo.t31_ajeno') ~ '^[0-9a-f]{64}$'
          and current_setting('qtpillo.t31_numero') <> '',
  'fixture: dos expedientes con cadena; el primero con numero de expediente');

-- =============================================================================
-- 1. EXECUTE
-- =============================================================================
-- E12: solo qtpillo_api
select is(pg_temp.puede('qtpillo_api', 'public.solicitar_sello_expediente(uuid,text,bytea,jsonb)'), true,
  'qtpillo_api ejecuta solicitar_sello_expediente');
select is(pg_temp.puede(r, 'public.solicitar_sello_expediente(uuid,text,bytea,jsonb)'), false,
  r || ' no ejecuta solicitar_sello_expediente')
  from (values ('authenticated'), ('anon'), ('qtpillo_worker'), ('qtpillo_simulador'), ('service_role')) as v(r);
select is_definer('public', 'solicitar_sello_expediente', array['uuid','text','bytea','jsonb'],
  'solicitar_sello_expediente es SECURITY DEFINER: el EXECUTE es la guarda');
select matches(pg_temp.como('authenticated', '31000000-0000-4000-8000-000000000002',
  $$select public.solicitar_sello_expediente('31000000-0000-4000-8000-0000000000a1', current_setting('qtpillo.t31_h1'))::text$$),
  '^ERROR 42501', 'un validador no solicita sellos');
select matches(pg_temp.como('qtpillo_worker', null,
  $$select public.solicitar_sello_expediente('31000000-0000-4000-8000-0000000000a1', current_setting('qtpillo.t31_h1'))::text$$),
  '^ERROR 42501', 'el worker tampoco');
select matches(pg_temp.como('qtpillo_simulador', null,
  $$select public.solicitar_sello_expediente('31000000-0000-4000-8000-0000000000a1', current_setting('qtpillo.t31_h1'))::text$$),
  '^ERROR 42501', 'ni el simulador');
select matches(pg_temp.como('qtpillo_api', null,
  $$insert into public.sellos_tiempo (objetivo_tipo, objetivo_id, hash_sellado, proveedor)
    values ('expediente', '31000000-0000-4000-8000-0000000000a1', current_setting('qtpillo.t31_h1'), 'opentimestamps')$$),
  '^ERROR 42501', 'qtpillo_api no escribe sellos_tiempo directamente');

-- =============================================================================
-- 2. Solicitud
-- =============================================================================
-- E12: pendiente e idempotente
do $$ begin
  perform set_config('qtpillo.t31_s1', pg_temp.como('qtpillo_api', null,
    $q$select public.solicitar_sello_expediente('31000000-0000-4000-8000-0000000000a1', current_setting('qtpillo.t31_h1'),
                                                null, '{"calendario":"https://a.pool.opentimestamps.org"}')::text$q$), true);
end $$;
select matches(current_setting('qtpillo.t31_s1'), '^[0-9a-f]{8}-[0-9a-f]{4}-', 'qtpillo_api solicita el sello y recibe su id');
select is((select objetivo_tipo || ':' || objetivo_id || ':' || proveedor || ':' || estado || ':' || hash_sellado
             from public.sellos_tiempo where id::text = current_setting('qtpillo.t31_s1')),
  'expediente:31000000-0000-4000-8000-0000000000a1:opentimestamps:pendiente:' || current_setting('qtpillo.t31_h1'),
  'el sello nace pendiente, de OpenTimestamps, sobre el expediente y el hash pedido');
select is((select detalle from public.sellos_tiempo where id::text = current_setting('qtpillo.t31_s1')),
  '{"calendario":"https://a.pool.opentimestamps.org"}'::jsonb, 'con el detalle recibido');
select is(pg_temp.como('qtpillo_api', null,
  $$select public.solicitar_sello_expediente('31000000-0000-4000-8000-0000000000a1', current_setting('qtpillo.t31_h1'))::text$$),
  current_setting('qtpillo.t31_s1'), 'repetir la solicitud devuelve el mismo id');
select is((select count(*)::int from public.sellos_tiempo
            where objetivo_tipo = 'expediente' and objetivo_id = '31000000-0000-4000-8000-0000000000a1'), 1,
  'y no duplica el sello');
select is((select count(*)::int from public.custodia_eventos
            where reporte_id = '31000000-0000-4000-8000-0000000000a1' and accion = 'sello_solicitado'
              and actor_tipo = 'sistema' and payload ->> 'hash_sellado' = current_setting('qtpillo.t31_h1')
              and payload ->> 'sello_id' = current_setting('qtpillo.t31_s1')), 1,
  'la solicitud emite un unico sello_solicitado en la cadena');

-- =============================================================================
-- 3. Rechazos 22023
-- =============================================================================
-- E12
select matches(pg_temp.como('qtpillo_api', null, f.sql_texto), '^ERROR 22023: ' || f.codigo, f.descripcion)
  from (values
    ($$select public.solicitar_sello_expediente('31000000-0000-4000-8000-0000000000a1', 'ABC')::text$$,
     'sello_hash_invalido', 'un hash que no es SHA-256 hex se rechaza'),
    ($$select public.solicitar_sello_expediente('31000000-0000-4000-8000-0000000000a1', upper(current_setting('qtpillo.t31_h1')))::text$$,
     'sello_hash_invalido', 'un hash en mayusculas tambien'),
    ($$select public.solicitar_sello_expediente('31000000-0000-4000-8000-0000000000a1', null)::text$$,
     'sello_hash_invalido', 'y un hash nulo'),
    ($$select public.solicitar_sello_expediente('31000000-0000-4000-8000-0000000000a1', current_setting('qtpillo.t31_ajeno'))::text$$,
     'sello_hash_ajeno', 'el hash de la cadena de otro expediente es ajeno'),
    ($$select public.solicitar_sello_expediente('31000000-0000-4000-8000-0000000000a1', repeat('ab', 32))::text$$,
     'sello_hash_ajeno', 'un hash que no esta en ninguna cadena es ajeno'),
    ($$select public.solicitar_sello_expediente(null, current_setting('qtpillo.t31_h1'))::text$$,
     'sello_hash_ajeno', 'sin expediente el hash es ajeno'),
    ($$select public.solicitar_sello_expediente('31000000-0000-4000-8000-0000000000a1', current_setting('qtpillo.t31_h1'),
         null, '{"ip":"10.0.0.1"}')::text$$,
     'sello_detalle_invalido', 'un detalle con claves fuera de calendario, http_status y error se rechaza'),
    ($$select public.solicitar_sello_expediente('31000000-0000-4000-8000-0000000000a1', current_setting('qtpillo.t31_h1'),
         null, '[]')::text$$,
     'sello_detalle_invalido', 'un detalle que no es objeto se rechaza'),
    ($$select public.solicitar_sello_expediente('31000000-0000-4000-8000-0000000000a1', current_setting('qtpillo.t31_h1'),
         null, jsonb_build_object('error', repeat('x', 1100)))::text$$,
     'sello_detalle_invalido', 'un detalle de mas de 1024 bytes se rechaza'),
    ($$select public.solicitar_sello_expediente('31000000-0000-4000-8000-0000000000a1', current_setting('qtpillo.t31_h1'),
         decode(repeat('ab', 9000), 'hex'))::text$$,
     'sello_prueba_invalida', 'una prueba de mas de 8192 bytes se rechaza'),
    ($$select public.solicitar_sello_expediente('31000000-0000-4000-8000-0000000000a1', 'ABC', null, '{"ip":"10.0.0.1"}')::text$$,
     'sello_hash_invalido', 'el hash se valida antes que el detalle')
  ) as f(sql_texto, codigo, descripcion);

-- =============================================================================
-- 4. Un segundo hash de la cadena y la verificacion
-- =============================================================================
-- E12: la cabeza tras sello_solicitado tambien se sella, con prueba de 8192 bytes
select set_config('qtpillo.t31_h2', (select hash from public.custodia_eventos
  where reporte_id = '31000000-0000-4000-8000-0000000000a1' order by secuencia desc limit 1), true);
do $$ begin
  perform set_config('qtpillo.t31_s2', pg_temp.como('qtpillo_api', null,
    $q$select public.solicitar_sello_expediente('31000000-0000-4000-8000-0000000000a1', current_setting('qtpillo.t31_h2'),
         decode(repeat('ab', 8192), 'hex'), '{"http_status":200}')::text$q$), true);
end $$;
select matches(current_setting('qtpillo.t31_s2'), '^[0-9a-f]{8}-[0-9a-f]{4}-',
  'la cabeza de la cadena se sella con una prueba de 8192 bytes');
select is((select octet_length(prueba) from public.sellos_tiempo where id::text = current_setting('qtpillo.t31_s2')), 8192,
  'y la prueba queda guardada');
select is((select count(*)::int from public.sellos_tiempo
            where objetivo_tipo = 'expediente' and objetivo_id = '31000000-0000-4000-8000-0000000000a1'), 2,
  'el expediente lleva dos sellos');
select ok((select integra from public.verificar_cadena('31000000-0000-4000-8000-0000000000a1')),
  'verificar_cadena sigue integra tras las solicitudes');
do $$ begin
  perform set_config('qtpillo.t31_verif', pg_temp.como('anon', null,
    $q$select public.verificar_expediente(current_setting('qtpillo.t31_numero'))::text$q$), true);
end $$;
select ok(exists (select 1 from jsonb_array_elements(current_setting('qtpillo.t31_verif')::jsonb -> 'sellos') as s
                   where s ->> 'hash_sellado' = current_setting('qtpillo.t31_h1') and s ->> 'estado' = 'pendiente'
                     and s ->> 'proveedor' = 'opentimestamps'),
  'verificar_expediente publica el sello pendiente con su hash');
select is(jsonb_array_length(current_setting('qtpillo.t31_verif')::jsonb -> 'sellos'), 2,
  'y lista los dos sellos del expediente');
select ok(current_setting('qtpillo.t31_verif') !~ 'calendario|http_status|prueba',
  'sin el detalle ni la prueba del sello');

select * from finish();
rollback;

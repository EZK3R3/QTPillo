-- =============================================================================
-- QTPillo · test 64 · modo demo de la consola de integracion
-- Cubre DA-53 (sdd/reto1-consola-integracion/design) · valida lote 87
-- Garantia: el dominio de configuraciones admite integracion_demo sin perder ninguna de
-- las nueve claves anteriores; config_integracion_demo_esquema es copia exacta de
-- packages/contracts/schemas/integracion_demo.v1.json y en Supabase rechaza el ejemplo
-- invalido, claves ajenas, opciones fuera del catalogo o repetidas, la falta de ocultar y
-- un expediente sin la forma QTP-AAAA-NNNNNN; la migracion siembra una sola version 1
-- {version:1, activo:false, ocultar:[]} sin autor; la leen validacion y administracion y
-- no la leen el ciudadano ni anon; nadie la escribe directamente y solo la administracion
-- publica una version nueva con publicar_configuracion, que cierra la vigente y queda
-- auditada como configuracion.publicada con clave y version. Las versiones y la auditoria
-- se miden relativas al estado de partida: la prueba vale igual sobre la base recien
-- sembrada que sobre una en la que la administracion ya publico otras versiones. En el
-- arnes (sin pg_jsonschema) los rechazos del CHECK se omiten con skip y el valor publicado
-- lo valida Python contra el mismo esquema antes del rollback.
-- =============================================================================
begin;
select plan(31);

-- arnes() distingue el PostgreSQL local sin pg_jsonschema de Supabase. como() ejecuta con un
-- rol y un sub de JWT y devuelve el resultado como texto o 'ERROR <sqlstate>: <mensaje>'.
create function pg_temp.arnes() returns boolean
language sql stable as $f$
  select coalesce(current_setting('qtpillo.harness', true), '') = 'true'
$f$;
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
-- publicar() publica integracion_demo como la administradora de la prueba.
create function pg_temp.publicar(p_valor text) returns text
language sql as $f$
  select pg_temp.como('authenticated', '57000000-0000-4000-8000-000000000001',
    format('select public.publicar_configuracion(%L, %L::jsonb, %L)::text',
           'integracion_demo', p_valor, 'prueba 57'))
$f$;

-- ── Identidades ─────────────────────────────────────────────────────────────
insert into auth.users (instance_id, id, aud, role, email, created_at, updated_at)
select '00000000-0000-0000-0000-000000000000', ('57000000-0000-4000-8000-00000000000' || n)::uuid,
       'authenticated', 'authenticated', 'u' || n || '@t57.test', now(), now()
  from generate_series(1, 3) as n
on conflict (id) do nothing;
update public.perfiles set rol = 'administrador' where id = '57000000-0000-4000-8000-000000000001';
update public.perfiles set rol = 'validador'     where id = '57000000-0000-4000-8000-000000000002';

-- Estado de partida: versiones existentes y publicaciones auditadas de la clave.
do $$ begin
  perform set_config('qtpillo.t64_versiones',
    (select coalesce(max(version), 0)::text from public.configuraciones where clave = 'integracion_demo'), true);
  perform set_config('qtpillo.t64_auditorias',
    (select count(*)::text from public.auditoria_log
      where accion = 'configuracion.publicada' and detalle ->> 'clave' = 'integracion_demo'), true);
end $$;

-- =============================================================================
-- 1. Dominio y contrato
-- =============================================================================
select ok(
  (select pg_get_constraintdef(c.oid) ~ '''integracion_demo'''
     from pg_constraint c
    where c.conrelid = 'public.configuraciones'::regclass and c.conname = 'configuraciones_clave_dominio'),
  'configuraciones_clave_dominio admite integracion_demo');
select is(
  (select count(*)::int
     from unnest(array['umbrales_score', 'pesos_senales', 'umbrales_senales', 'limites_captura', 'pipeline',
                       'limites_ingesta', 'mapa_calor', 'metas_reto', 'dataset_limites']) as k
     join pg_constraint c on c.conrelid = 'public.configuraciones'::regclass
                         and c.conname = 'configuraciones_clave_dominio'
    where pg_get_constraintdef(c.oid) ~ ('''' || k || '''')),
  9, 'y conserva las nueve claves anteriores');
select ok(
  (select pg_get_constraintdef(c.oid) ~ 'clave <> ''integracion_demo'''
     from pg_constraint c
    where c.conrelid = 'public.configuraciones'::regclass and c.conname = 'config_integracion_demo_esquema'),
  'config_integracion_demo_esquema solo juzga las filas de integracion_demo');
select is((select replace((regexp_match(pg_get_expr(conbin, conrelid), $re$json_matches_schema\('((?:[^']|'')*)'::json$re$))[1], $q$''$q$, $q$'$q$)::jsonb from pg_constraint where conrelid='public.configuraciones'::regclass and conname='config_integracion_demo_esquema'), ('{"$schema":"https://json-schema.org/draft/2020-12/schema","$id":"https://qtpillo.quipux.com/schemas/integracion_demo.v1.json","title":"integracion_demo.v1","description":"Modo demo de la consola de integración del backoffice (DA-53): valor de la configuración integracion_demo, publicado por publicar_configuracion. Con activo = true la consola muestra los escenarios de un clic sobre expediente_demo con el cliente cliente_demo y oculta las opciones de ocultar; con activo = false los escenarios de un clic no se muestran. Sin claves ni JWT: la api key se introduce en la consola y vive solo en memoria de la pestaña.","type":"object","additionalProperties":false,"required":["version","activo","ocultar"],"properties":{"version":{"type":"integer","const":1},"activo":{"type":"boolean"},"cliente_demo":{"type":"string","minLength":1,"maxLength":80,"description":"Nombre del cliente de integración de la demo (clientes_integracion.nombre); nunca su clave."},"expediente_demo":{"type":"string","minLength":15,"maxLength":15,"pattern":"^QTP-[0-9]{4}-[0-9]{6}$","description":"Expediente designado para la demo: el único sobre el que los escenarios de un clic deciden."},"ocultar":{"type":"array","maxItems":4,"uniqueItems":true,"items":{"type":"string","enum":["rotar_clave","desactivar_cliente","rechazar","playground_libre"]}}}}'::json)::jsonb, 'config_integracion_demo_esquema: exact canonical schema');
select case when pg_temp.arnes()
  then skip('pg_jsonschema no existe en el arnes: la fila inicial la valida Python', 1)
  else ok(extensions.json_matches_schema(
         (select replace((regexp_match(pg_get_expr(conbin, conrelid), $re$json_matches_schema\('((?:[^']|'')*)'::json$re$))[1], $q$''$q$, $q$'$q$)::json
            from pg_constraint where conrelid = 'public.configuraciones'::regclass
             and conname = 'config_integracion_demo_esquema'),
         '{"version":1,"activo":false,"ocultar":[]}'::json),
       'el esquema instalado acepta la fila inicial') end;

-- =============================================================================
-- 2. Fila inicial
-- =============================================================================
select is((select valor from public.configuraciones where clave = 'integracion_demo' and version = 1),
  '{"version":1,"activo":false,"ocultar":[]}'::jsonb, 'integracion_demo v1: modo demo apagado y nada oculto');
select is((select count(*)::int from public.configuraciones
            where clave = 'integracion_demo' and version = 1
              and creado_por is null and length(descripcion) > 0), 1,
  'la v1 es la sembrada: sin autor y con descripcion');
select is((select count(*)::int from public.configuraciones
            where clave = 'integracion_demo' and creado_por is null), 1,
  'una sola version sembrada: reaplicar la migracion no duplica');
select is((select count(*)::int from public.configuraciones
            where clave = 'integracion_demo' and vigente_hasta is null), 1,
  'exactamente una version vigente, la sembrada o la ultima publicada');
select ok(obj_description('public.publicar_configuracion(text, jsonb, text)'::regprocedure, 'pg_proc')
            ~ 'integracion_demo',
  'publicar_configuracion declara integracion_demo entre sus claves');

-- =============================================================================
-- 3. Lectura por rol
-- =============================================================================
select is(pg_temp.como('authenticated', '57000000-0000-4000-8000-000000000002',
  $$select valor::text from public.configuraciones where clave = 'integracion_demo' and vigente_hasta is null$$),
  (select valor::text from public.configuraciones where clave = 'integracion_demo' and vigente_hasta is null),
  'validacion lee el modo demo vigente');
select is(pg_temp.como('authenticated', '57000000-0000-4000-8000-000000000001',
  $$select valor::text from public.configuraciones where clave = 'integracion_demo' and vigente_hasta is null$$),
  (select valor::text from public.configuraciones where clave = 'integracion_demo' and vigente_hasta is null),
  'administracion lo lee');
select is(pg_temp.como('authenticated', '57000000-0000-4000-8000-000000000003',
  $$select count(*)::text from public.configuraciones where clave = 'integracion_demo'$$),
  '0', 'un ciudadano no lo ve');
select matches(pg_temp.como('anon', null,
  $$select count(*)::text from public.configuraciones where clave = 'integracion_demo'$$),
  '^ERROR 42501', 'anon no lee configuraciones');

-- =============================================================================
-- 4. Escritura: solo publicar_configuracion
-- =============================================================================
select matches(pg_temp.como('authenticated', '57000000-0000-4000-8000-000000000001',
  $$insert into public.configuraciones (clave, version, valor)
    values ('integracion_demo', 99, '{"version":1,"activo":true,"ocultar":[]}')$$),
  '^ERROR 42501', 'ni la administracion inserta directamente');
select matches(pg_temp.como('authenticated', '57000000-0000-4000-8000-000000000001',
  $$update public.configuraciones set vigente_hasta = now() where clave = 'integracion_demo'$$),
  '^ERROR 42501', 'ni cierra la vigente con un update');
select matches(pg_temp.como('authenticated', '57000000-0000-4000-8000-000000000002',
  $$select public.publicar_configuracion('integracion_demo', '{"version":1,"activo":true,"ocultar":[]}')::text$$),
  '^ERROR 42501: publicar_configuracion_no_autorizado', 'validacion no publica el modo demo');
select matches(pg_temp.como('authenticated', '57000000-0000-4000-8000-000000000003',
  $$select public.publicar_configuracion('integracion_demo', '{"version":1,"activo":true,"ocultar":[]}')::text$$),
  '^ERROR 42501: publicar_configuracion_no_autorizado', 'un ciudadano tampoco');

-- La administracion publica el ejemplo valido de packages/contracts.
do $$ begin
  perform set_config('qtpillo.t57_id', pg_temp.publicar(
    '{"version":1,"activo":true,"cliente_demo":"innti-demo","expediente_demo":"QTP-2026-000123","ocultar":["rotar_clave","desactivar_cliente"]}'), true);
end $$;
select matches(current_setting('qtpillo.t57_id'), '^[0-9a-f]{8}-[0-9a-f]{4}-',
  'la administracion publica integracion_demo y recibe el id');
select is((select string_agg(version::text || ':' || (vigente_hasta is null)::text, ',' order by version)
             from public.configuraciones where clave = 'integracion_demo'),
  (select string_agg(n::text || ':' || (n = current_setting('qtpillo.t64_versiones')::int + 1)::text, ',' order by n)
     from generate_series(1, current_setting('qtpillo.t64_versiones')::int + 1) as n),
  'la version publicada es la siguiente y la unica vigente; las anteriores quedan cerradas');
select is((select creado_por from public.configuraciones where id::text = current_setting('qtpillo.t57_id')),
  '57000000-0000-4000-8000-000000000001'::uuid, 'con la administradora como autora');
select is((select actor_id::text || '|' || rol::text || '|' || resultado::text || '|' || detalle::text
             from public.auditoria_log
            where accion = 'configuracion.publicada' and objeto_id::text = current_setting('qtpillo.t57_id')),
  '57000000-0000-4000-8000-000000000001|administrador|ok|{"clave": "integracion_demo", "version": '
    || (current_setting('qtpillo.t64_versiones')::int + 1)::text || '}',
  'auditoria configuracion.publicada con autora, clave y version, sin el valor');
select is(pg_temp.como('authenticated', '57000000-0000-4000-8000-000000000002',
  $$select valor ->> 'expediente_demo' from public.configuraciones where clave = 'integracion_demo' and vigente_hasta is null$$),
  'QTP-2026-000123', 'validacion lee al instante el expediente designado');

-- =============================================================================
-- 5. El CHECK rechaza lo que no es integracion_demo.v1 (solo en Supabase)
-- =============================================================================
select case when pg_temp.arnes()
  then skip('pg_jsonschema no existe en el arnes: config_integracion_demo_esquema solo rechaza en Supabase', 1)
  else matches(pg_temp.publicar(
    '{"version":2,"activo":true,"expediente_demo":"123","api_key":"qtp_00","ocultar":["borrar_auditoria"]}'),
    '^ERROR 23514', 'el ejemplo invalido de packages/contracts no se publica') end;
select case when pg_temp.arnes()
  then skip('pg_jsonschema no existe en el arnes: config_integracion_demo_esquema solo rechaza en Supabase', 1)
  else matches(pg_temp.publicar('{"version":1,"activo":true,"ocultar":[],"api_key":"qtp_00"}'),
    '^ERROR 23514', 'una clave ajena al esquema (api_key) no se publica') end;
select case when pg_temp.arnes()
  then skip('pg_jsonschema no existe en el arnes: config_integracion_demo_esquema solo rechaza en Supabase', 1)
  else matches(pg_temp.publicar('{"version":1,"activo":true,"ocultar":["borrar_auditoria"]}'),
    '^ERROR 23514', 'una opcion de ocultar fuera del catalogo no se publica') end;
select case when pg_temp.arnes()
  then skip('pg_jsonschema no existe en el arnes: config_integracion_demo_esquema solo rechaza en Supabase', 1)
  else matches(pg_temp.publicar('{"version":1,"activo":true,"ocultar":["rechazar","rechazar"]}'),
    '^ERROR 23514', 'una opcion de ocultar repetida no se publica') end;
select case when pg_temp.arnes()
  then skip('pg_jsonschema no existe en el arnes: config_integracion_demo_esquema solo rechaza en Supabase', 1)
  else matches(pg_temp.publicar('{"version":1,"activo":true}'),
    '^ERROR 23514', 'sin ocultar no se publica') end;
select case when pg_temp.arnes()
  then skip('pg_jsonschema no existe en el arnes: config_integracion_demo_esquema solo rechaza en Supabase', 1)
  else matches(pg_temp.publicar('{"version":1,"activo":true,"expediente_demo":"QTP-26-123","ocultar":[]}'),
    '^ERROR 23514', 'un expediente sin la forma QTP-AAAA-NNNNNN no se publica') end;
select is((select count(*)::int from public.configuraciones where clave = 'integracion_demo'),
  current_setting('qtpillo.t64_versiones')::int + 1,
  'los rechazos no dejan versiones');
select is((select count(*)::int from public.auditoria_log
            where accion = 'configuracion.publicada' and detalle ->> 'clave' = 'integracion_demo'),
  current_setting('qtpillo.t64_auditorias')::int + 1,
  'ni filas de auditoria');

select * from finish();
rollback;

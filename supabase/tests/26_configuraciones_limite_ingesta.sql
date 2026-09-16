-- =============================================================================
-- QTPillo · test 26 · configuraciones del backoffice y limite de ingesta
-- Cubre E6 y E10 (sdd/reto1-bo-base-datos/spec) · valida lotes 37, 38 y 41
-- Garantia: el dominio de configuraciones admite limites_ingesta, mapa_calor y metas_reto,
-- sembradas en su version 1; solo la administracion publica una version nueva, que cierra
-- la vigente y queda auditada; ningun camino de ingesta supera max_por_autor ni
-- max_por_dispositivo dentro de ventana_minutos, y el rechazo (P0001 limite_ingesta) no
-- lleva datos personales; la configuracion publicada rige al instante.
-- =============================================================================
begin;
select plan(47);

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
-- reporte() inserta un reporte como postgres (sin sesion: el autor es el indicado) y
-- devuelve NULL o {sqlstate, message, detail} del rechazo.
create function pg_temp.reporte(p_id uuid, p_autor uuid, p_huella text) returns jsonb
language plpgsql as $f$
declare v_estado text; v_mensaje text; v_detalle text;
begin
  insert into public.reportes (id, autor_id, ubicacion, aviso_legal_id, consentimiento_hash,
                               fingerprint_dispositivo)
  values (p_id, p_autor,
          extensions.st_setsrid(extensions.st_makepoint(-75.5812, 6.2442), 4326)::extensions.geography,
          (select id from public.avisos_legales where vigente_hasta is null),
          (select sha256 from public.avisos_legales where vigente_hasta is null),
          p_huella);
  return null;
exception when others then
  get stacked diagnostics v_estado = returned_sqlstate, v_mensaje = message_text, v_detalle = pg_exception_detail;
  return jsonb_build_object('sqlstate', v_estado, 'message', v_mensaje, 'detail', v_detalle);
end $f$;

-- ── Identidades ─────────────────────────────────────────────────────────────
insert into auth.users (instance_id, id, aud, role, email, created_at, updated_at)
select '00000000-0000-0000-0000-000000000000', ('26000000-0000-4000-8000-00000000000' || n)::uuid,
       'authenticated', 'authenticated', 'u' || n || '@t26.test', now(), now()
  from generate_series(1, 8) as n
on conflict (id) do nothing;
update public.perfiles set rol = 'administrador' where id = '26000000-0000-4000-8000-000000000001';
update public.perfiles set rol = 'validador'     where id = '26000000-0000-4000-8000-000000000002';

-- =============================================================================
-- 1. Dominio y siembra
-- =============================================================================
-- E6: el dominio admite las tres claves del backoffice
select ok(
  (select pg_get_constraintdef(c.oid) ~ 'limites_ingesta' and pg_get_constraintdef(c.oid) ~ 'mapa_calor'
          and pg_get_constraintdef(c.oid) ~ 'metas_reto'
     from pg_constraint c
    where c.conrelid = 'public.configuraciones'::regclass and c.conname = 'configuraciones_clave_dominio'),
  'configuraciones_clave_dominio admite limites_ingesta, mapa_calor y metas_reto');
select throws_ok(
  $$insert into public.configuraciones (clave, version, valor) values ('clave_inventada', 1, '{}')$$,
  '23514', null, 'una clave fuera del dominio no entra');

-- E6: version 1 sembrada de cada clave
select is((select valor from public.configuraciones where clave = 'limites_ingesta' and version = 1),
  '{"version":1,"ventana_minutos":60,"max_por_autor":10,"max_por_dispositivo":20}'::jsonb,
  'limites_ingesta v1: 10 por autor y 20 por dispositivo en 60 minutos');
select is((select valor from public.configuraciones where clave = 'mapa_calor' and version = 1),
  '{"version":1,"k_minimo":5}'::jsonb, 'mapa_calor v1: k_minimo 5');
select is((select (valor -> 'metas' -> 0 ->> 'metrica') || ':' || (valor -> 'metas' -> 0 ->> 'objetivo')
                  || ':' || jsonb_array_length(valor -> 'metas')
             from public.configuraciones where clave = 'metas_reto' and version = 1),
  'tasa_integridad:1:1', 'metas_reto v1: solo la meta verificable, integridad 100 %');
select is((select count(*)::int from public.configuraciones
            where clave in ('limites_ingesta', 'mapa_calor', 'metas_reto') and version = 1
              and vigente_hasta is null and creado_por is null and length(descripcion) > 0), 3,
  'las tres nacen vigentes, sin autor y con descripcion');

-- =============================================================================
-- 2. publicar_configuracion: guardas
-- =============================================================================
-- E6 · E9: solo la administracion publica
select matches(pg_temp.como('authenticated', '26000000-0000-4000-8000-000000000002',
  $$select public.publicar_configuracion('mapa_calor', '{"version":1,"k_minimo":6}')::text$$),
  '^ERROR 42501: publicar_configuracion_no_autorizado', 'un validador no publica configuraciones');
select matches(pg_temp.como('authenticated', '26000000-0000-4000-8000-000000000003',
  $$select public.publicar_configuracion('mapa_calor', '{"version":1,"k_minimo":6}')::text$$),
  '^ERROR 42501: publicar_configuracion_no_autorizado', 'un ciudadano tampoco');
select matches(pg_temp.como('anon', null,
  $$select public.publicar_configuracion('mapa_calor', '{"version":1,"k_minimo":6}')::text$$),
  '^ERROR 42501', 'anon no ejecuta publicar_configuracion');
select matches(pg_temp.como('authenticated', '26000000-0000-4000-8000-000000000001',
  $$select public.publicar_configuracion(null, '{"version":1}')::text$$),
  '^ERROR 23514', 'la clave es obligatoria (23514)');
select matches(pg_temp.como('authenticated', '26000000-0000-4000-8000-000000000001',
  $$select public.publicar_configuracion('clave_inventada', '{"version":1}')::text$$),
  '^ERROR 23514', 'una clave fuera del dominio no se publica (23514)');
select matches(pg_temp.como('authenticated', '26000000-0000-4000-8000-000000000001',
  $$select public.publicar_configuracion('mapa_calor', '[]')::text$$),
  '^ERROR 22023: configuracion_valor_invalido', 'el valor debe ser un objeto JSON');
select matches(pg_temp.como('authenticated', '26000000-0000-4000-8000-000000000001',
  $$select public.publicar_configuracion('metas_reto',
      '{"version":1,"metas":[{"familia":"integridad","metrica":"tasa_integridad","dimension_tipo":"total","dimension_valor":"total","objetivo":1,"sentido":"mayor_mejor","fuente":null},
                             {"familia":"integridad","metrica":"tasa_integridad","dimension_tipo":"total","dimension_valor":"total","objetivo":0.9,"sentido":"mayor_mejor","fuente":null}]}')::text$$),
  '^ERROR 22023: metas_reto_duplicadas', 'dos metas con la misma familia, metrica y dimension se rechazan');

-- =============================================================================
-- 3. publicar_configuracion: versiones
-- =============================================================================
-- E6: publicar cierra la vigente e inserta max + 1, auditado
do $$ begin
  perform set_config('qtpillo.t26_li', pg_temp.como('authenticated', '26000000-0000-4000-8000-000000000001',
    $q$select public.publicar_configuracion('limites_ingesta',
         '{"version":1,"ventana_minutos":60,"max_por_autor":2,"max_por_dispositivo":3}', 'limite de la prueba 26')::text$q$), true);
end $$;
select matches(current_setting('qtpillo.t26_li'), '^[0-9a-f]{8}-[0-9a-f]{4}-',
  'la administracion publica limites_ingesta y recibe el id');
select is((select version from public.configuraciones where id::text = current_setting('qtpillo.t26_li')), 2,
  'la nueva version es max + 1');
select is((select id::text from public.configuraciones where clave = 'limites_ingesta' and vigente_hasta is null),
  current_setting('qtpillo.t26_li'), 'y es la unica vigente de su clave: la v1 queda cerrada');
select is((select creado_por from public.configuraciones where id::text = current_setting('qtpillo.t26_li')),
  '26000000-0000-4000-8000-000000000001'::uuid, 'con la administradora como autora');
select is((select detalle from public.auditoria_log
            where accion = 'configuracion.publicada' and objeto_id::text = current_setting('qtpillo.t26_li')),
  '{"clave":"limites_ingesta","version":2}'::jsonb, 'auditoria configuracion.publicada con clave y version');
select matches(pg_temp.como('authenticated', '26000000-0000-4000-8000-000000000001',
  $$select public.publicar_configuracion('mapa_calor', '{"version":1,"k_minimo":7}')::text$$),
  '^[0-9a-f]{8}-', 'la administracion publica mapa_calor');
select matches(pg_temp.como('authenticated', '26000000-0000-4000-8000-000000000001',
  $$select public.publicar_configuracion('mapa_calor', '{"version":1,"k_minimo":8}')::text$$),
  '^[0-9a-f]{8}-', 'y otra version de mapa_calor');
select is((select string_agg(version::text || ':' || (vigente_hasta is null)::text, ',' order by version)
             from public.configuraciones where clave = 'mapa_calor'),
  '1:false,2:false,3:true', 'mapa_calor lleva tres versiones y solo la ultima es vigente');
select matches(pg_temp.como('authenticated', '26000000-0000-4000-8000-000000000001',
  $$select public.publicar_configuracion('metas_reto',
      '{"version":1,"metas":[{"familia":"integridad","metrica":"tasa_integridad","dimension_tipo":"total","dimension_valor":"total","objetivo":1,"sentido":"mayor_mejor","fuente":null},
                             {"familia":"latencia","metrica":"p95_ms","dimension_tipo":"total","dimension_valor":"total","objetivo":5000,"sentido":"menor_mejor","fuente":null}]}')::text$$),
  '^[0-9a-f]{8}-', 'la administracion publica metas_reto');
select is((select jsonb_array_length(valor -> 'metas') from public.configuraciones
            where clave = 'metas_reto' and vigente_hasta is null), 2, 'la meta publicada es la vigente');

-- E6: un valor fuera de su esquema no se publica (CHECK con pg_jsonschema, solo en Supabase)
select case when pg_temp.arnes()
  then skip('pg_jsonschema no existe en el arnes: config_limites_ingesta_esquema solo rechaza en Supabase', 1)
  else matches(pg_temp.como('authenticated', '26000000-0000-4000-8000-000000000001',
    $$select public.publicar_configuracion('limites_ingesta',
        '{"version":1,"ventana_minutos":0,"max_por_autor":2,"max_por_dispositivo":3}')::text$$),
    '^ERROR 23514', 'limites_ingesta con ventana 0 incumple limites_ingesta.v1 y no se publica') end;
select case when pg_temp.arnes()
  then skip('pg_jsonschema no existe en el arnes: config_mapa_calor_esquema solo rechaza en Supabase', 1)
  else matches(pg_temp.como('authenticated', '26000000-0000-4000-8000-000000000001',
    $$select public.publicar_configuracion('mapa_calor', '{"version":1,"k_minimo":0}')::text$$),
    '^ERROR 23514', 'mapa_calor con k_minimo 0 incumple mapa_calor.v1 y no se publica') end;
select case when pg_temp.arnes()
  then skip('pg_jsonschema no existe en el arnes: config_metas_reto_esquema solo rechaza en Supabase', 1)
  else matches(pg_temp.como('authenticated', '26000000-0000-4000-8000-000000000001',
    $$select public.publicar_configuracion('metas_reto',
        '{"version":1,"metas":[{"familia":"integridad","metrica":"tasa_integridad","dimension_tipo":"total","dimension_valor":"total","objetivo":1,"sentido":"cualquiera","fuente":null}]}')::text$$),
    '^ERROR 23514', 'metas_reto con un sentido fuera del enum incumple metas_reto.v1 y no se publica') end;

-- =============================================================================
-- 4. Limite por autor (vigente: 2 por autor y 3 por dispositivo en 60 minutos)
-- =============================================================================
-- E10: el maximo por autor dentro de la ventana
select is(pg_temp.reporte('26000000-0000-4000-8000-0000000000a1', '26000000-0000-4000-8000-000000000003', null),
  null::jsonb, 'primer reporte del autor en la ventana');
select is(pg_temp.reporte('26000000-0000-4000-8000-0000000000a2', '26000000-0000-4000-8000-000000000003', null),
  null::jsonb, 'segundo reporte del autor en la ventana');
do $$ begin
  perform set_config('qtpillo.t26_err', coalesce(pg_temp.reporte('26000000-0000-4000-8000-0000000000a3',
    '26000000-0000-4000-8000-000000000003', null)::text, '{}'), true);
end $$;
select is(current_setting('qtpillo.t26_err')::jsonb ->> 'sqlstate', 'P0001',
  'el tercero del mismo autor dentro de la ventana se rechaza con P0001');
select matches(current_setting('qtpillo.t26_err')::jsonb ->> 'message', '^limite_ingesta: ',
  'con el prefijo limite_ingesta que la API traduce a HTTP 429');
select is((current_setting('qtpillo.t26_err')::jsonb ->> 'detail')::jsonb,
  '{"eje":"autor","ventana_minutos":60,"maximo":2}'::jsonb, 'el detalle declara eje, ventana y maximo');
select ok(current_setting('qtpillo.t26_err') !~ '[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}',
  'mensaje y detalle sin uuid del autor ni del reporte');
select is((select count(*)::int from public.reportes where id = '26000000-0000-4000-8000-0000000000a3'), 0,
  'el reporte rechazado no existe');

-- E10: la ventana es deslizante sobre recibido_en
update public.reportes set recibido_en = now() - interval '2 hours'
 where id in ('26000000-0000-4000-8000-0000000000a1', '26000000-0000-4000-8000-0000000000a2');
select is(pg_temp.reporte('26000000-0000-4000-8000-0000000000a4', '26000000-0000-4000-8000-000000000003', null),
  null::jsonb, 'los reportes recibidos fuera de la ventana no cuentan');
select is(pg_temp.reporte('26000000-0000-4000-8000-0000000000a5', '26000000-0000-4000-8000-000000000003', null),
  null::jsonb, 'el segundo dentro de la nueva ventana tambien entra');
select is(pg_temp.reporte('26000000-0000-4000-8000-0000000000a6', '26000000-0000-4000-8000-000000000003', null)
            ->> 'sqlstate', 'P0001', 'y el tercero dentro de la ventana vuelve a rechazarse');

-- =============================================================================
-- 5. Limite por dispositivo
-- =============================================================================
-- E10: la misma huella con autores distintos
select is(pg_temp.reporte('26000000-0000-4000-8000-0000000000b1', '26000000-0000-4000-8000-000000000004', 'abcdef0123456789abcdef01'),
  null::jsonb, 'primer reporte de la huella');
select is(pg_temp.reporte('26000000-0000-4000-8000-0000000000b2', '26000000-0000-4000-8000-000000000005', 'abcdef0123456789abcdef01'),
  null::jsonb, 'segundo reporte de la huella, otro autor');
select is(pg_temp.reporte('26000000-0000-4000-8000-0000000000b3', '26000000-0000-4000-8000-000000000006', 'abcdef0123456789abcdef01'),
  null::jsonb, 'tercer reporte de la huella, otro autor');
do $$ begin
  perform set_config('qtpillo.t26_err', coalesce(pg_temp.reporte('26000000-0000-4000-8000-0000000000b4',
    '26000000-0000-4000-8000-000000000007', 'abcdef0123456789abcdef01')::text, '{}'), true);
end $$;
select is((current_setting('qtpillo.t26_err')::jsonb ->> 'detail')::jsonb,
  '{"eje":"dispositivo","ventana_minutos":60,"maximo":3}'::jsonb,
  'el cuarto de la misma huella se rechaza por el eje dispositivo aunque el autor sea nuevo');
select ok(current_setting('qtpillo.t26_err') !~ 'abcdef0123456789',
  'la huella del dispositivo no aparece en el mensaje ni en el detalle');
select is(pg_temp.reporte('26000000-0000-4000-8000-0000000000b5', '26000000-0000-4000-8000-000000000007', '0123456789abcdef'),
  null::jsonb, 'el mismo autor con otra huella si reporta');

-- =============================================================================
-- 6. La configuracion publicada rige al instante; crear_reporte tambien se limita
-- =============================================================================
-- E6 · E10
select matches(pg_temp.como('authenticated', '26000000-0000-4000-8000-000000000001',
  $$select public.publicar_configuracion('limites_ingesta',
      '{"version":1,"ventana_minutos":60,"max_por_autor":3,"max_por_dispositivo":3}')::text$$),
  '^[0-9a-f]{8}-', 'la administracion sube el maximo por autor a 3');
select is(pg_temp.reporte('26000000-0000-4000-8000-0000000000a7', '26000000-0000-4000-8000-000000000003', null),
  null::jsonb, 'la nueva version rige al instante: el autor admite un reporte mas');

set local role authenticated;
set local request.jwt.claims to '{"sub":"26000000-0000-4000-8000-000000000003","role":"authenticated"}';
select throws_ok($$
  select * from public.crear_reporte(
    '26000000-0000-4000-8000-0000000000a8',
    '{"lat":6.2442,"lon":-75.5812}', 8.0, now() - interval '2 minutes', '{"x":0.5,"y":0.5}',
    'carro', 'Sobre el anden',
    (select id from public.avisos_legales where vigente_hasta is null),
    (select sha256 from public.avisos_legales where vigente_hasta is null),
    'test/1.0',
    '[{"orden":1,
       "ruta_storage":"26000000-0000-4000-8000-000000000003/26000000-0000-4000-8000-0000000000a8/26000000-0000-4000-8000-0000000000e8.jpg",
       "mime":"image/jpeg","tamano_bytes":500000,"ancho_px":2048,"alto_px":1536,
       "sha256_servidor":"abababababababababababababababababababababababababababababababab",
       "hash_cliente":"abababababababababababababababababababababababababababababababab"}]',
    'live', 'fedcba9876543210', null)
$$, 'P0001', null, 'crear_reporte del ciudadano tambien choca con el limite por autor');
reset role; set local request.jwt.claims to '';
select is((select count(*)::int from public.reportes where id = '26000000-0000-4000-8000-0000000000a8')
          + (select count(*)::int from public.evidencias where reporte_id = '26000000-0000-4000-8000-0000000000a8')
          + (select count(*)::int from public.analisis where reporte_id = '26000000-0000-4000-8000-0000000000a8'), 0,
  'y no deja reporte, evidencias ni corrida');

-- E10: sin configuracion vigente la ingesta write-first no falla por configuracion
update public.configuraciones set vigente_hasta = now() where clave = 'limites_ingesta' and vigente_hasta is null;
select is(pg_temp.reporte('26000000-0000-4000-8000-0000000000a9', '26000000-0000-4000-8000-000000000003', null),
  null::jsonb, 'sin configuracion vigente no se limita');

select * from finish();
rollback;

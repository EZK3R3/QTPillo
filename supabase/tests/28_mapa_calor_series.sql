-- =============================================================================
-- QTPillo · test 28 · mapa de calor por celdas y series de reportes
-- Cubre E7 y E8 (sdd/reto1-bo-base-datos/spec) · valida lotes 40 y 41
-- Garantia: solo validacion y administracion consultan el mapa y las series; el rango es
-- de hasta 366 dias de America/Bogota, las celdas son de 250, 500, 1000 o 2000 m y la
-- ciudad debe tener limite; el mapa publica celdas hexagonales con n >= max(5, k_minimo),
-- cuenta las suprimidas y nunca devuelve puntos ni identificadores; las series agregan por
-- dia o semana de Bogota, estado y codigo y excluyen los purgados.
-- En el arnes, mapa_calor_reportes llega hasta sus guardas: el calculo de celdas exige
-- PostGIS real (st_transform, st_hexagongrid) y se verifica en Supabase.
-- =============================================================================
begin;
select plan(34);

-- Limite de prueba (lote 38): este archivo crea mas reportes por autor que el limite de
-- ingesta sembrado. La configuracion de prueba se revierte con el ROLLBACK final.
update public.configuraciones set vigente_hasta = now()
 where clave = 'limites_ingesta' and vigente_hasta is null;
insert into public.configuraciones (clave, version, valor, descripcion)
select 'limites_ingesta', max(version) + 1,
       '{"version":1,"ventana_minutos":1,"max_por_autor":1000,"max_por_dispositivo":1000}',
       'limite de prueba'
  from public.configuraciones where clave = 'limites_ingesta';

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
-- Reporte en un punto con recibido_en fijado a una hora de Bogota.
create function pg_temp.reporte_en(p_id uuid, p_lon double precision, p_lat double precision, p_recibido timestamptz)
returns void language plpgsql as $f$
begin
  insert into public.reportes (id, autor_id, ubicacion, aviso_legal_id, consentimiento_hash)
  values (p_id, '28000000-0000-4000-8000-000000000003',
          extensions.st_setsrid(extensions.st_makepoint(p_lon, p_lat), 4326)::extensions.geography,
          (select id from public.avisos_legales where vigente_hasta is null),
          (select sha256 from public.avisos_legales where vigente_hasta is null));
  update public.reportes set recibido_en = p_recibido where id = p_id;
end $f$;

-- ── Identidades ─────────────────────────────────────────────────────────────
insert into auth.users (instance_id, id, aud, role, email, created_at, updated_at)
values
 ('00000000-0000-0000-0000-000000000000','28000000-0000-4000-8000-000000000001','authenticated','authenticated','admin@t28.test',now(),now()),
 ('00000000-0000-0000-0000-000000000000','28000000-0000-4000-8000-000000000002','authenticated','authenticated','val@t28.test',now(),now()),
 ('00000000-0000-0000-0000-000000000000','28000000-0000-4000-8000-000000000003','authenticated','authenticated','ciu@t28.test',now(),now())
on conflict (id) do nothing;
update public.perfiles set rol = 'administrador' where id = '28000000-0000-4000-8000-000000000001';
update public.perfiles set rol = 'validador'     where id = '28000000-0000-4000-8000-000000000002';

-- ── Reportes en Medellin, semana del lunes 10 de marzo de 2025 ──────────────
-- P (-75.5700, 6.2500): 6 el 10-mar a mediodia, 1 el 10-mar a las 23:30 de Bogota (04:30 UTC
-- del 11), 1 purgado el 10-mar y 1 el 12-mar. F (-75.6500, 6.3500), a unos 14 km: 2 el 10-mar.
select pg_temp.reporte_en(('28000000-0000-4000-8000-0000000000c' || n)::uuid, -75.5700, 6.2500,
                          timestamptz '2025-03-10 12:00:00-05')
  from generate_series(1, 6) as n;
select pg_temp.reporte_en('28000000-0000-4000-8000-0000000000c7', -75.5700, 6.2500, timestamptz '2025-03-10 23:30:00-05');
select pg_temp.reporte_en('28000000-0000-4000-8000-0000000000f1', -75.6500, 6.3500, timestamptz '2025-03-10 09:00:00-05');
select pg_temp.reporte_en('28000000-0000-4000-8000-0000000000f2', -75.6500, 6.3500, timestamptz '2025-03-10 09:00:00-05');
select pg_temp.reporte_en('28000000-0000-4000-8000-0000000000b1', -75.5700, 6.2500, timestamptz '2025-03-12 10:00:00-05');
select pg_temp.reporte_en('28000000-0000-4000-8000-0000000000d1', -75.5700, 6.2500, timestamptz '2025-03-20 10:00:00-05');
select pg_temp.reporte_en('28000000-0000-4000-8000-0000000000e1', -75.5700, 6.2500, timestamptz '2025-03-10 12:00:00-05');
-- en_revision -> duplicado -> purgado
update public.reportes set estado = 'en_analisis' where id = '28000000-0000-4000-8000-0000000000e1';
update public.reportes set estado = 'en_revision' where id = '28000000-0000-4000-8000-0000000000e1';
update public.reportes set duplicado_de = '28000000-0000-4000-8000-0000000000d1', estado = 'duplicado'
 where id = '28000000-0000-4000-8000-0000000000e1';
update public.reportes set estado = 'purgado', purgado_en = now() where id = '28000000-0000-4000-8000-0000000000e1';

select is((select string_agg(coalesce(ciudad_id, '-') || ':' || estado, ',' order by estado)
             from (select distinct ciudad_id, estado from public.reportes
                    where autor_id = '28000000-0000-4000-8000-000000000003') s),
  '05001:recibido,05001:purgado', 'fixture: once reportes en Medellin, uno purgado');

-- =============================================================================
-- 1. serie_reportes
-- =============================================================================
-- E8: guardas (las de E7.2)
select matches(pg_temp.como('authenticated', '28000000-0000-4000-8000-000000000003',
  $$select count(*)::text from public.serie_reportes(date '2025-03-10', date '2025-03-16')$$),
  '^ERROR 42501: serie_no_autorizada', 'un ciudadano no consulta series');
select matches(pg_temp.como('anon', null,
  $$select count(*)::text from public.serie_reportes(date '2025-03-10', date '2025-03-16')$$),
  '^ERROR 42501', 'anon tampoco');
select matches(pg_temp.como('authenticated', '28000000-0000-4000-8000-000000000002',
  $$select count(*)::text from public.serie_reportes(date '2025-03-16', date '2025-03-10')$$),
  '^ERROR 22023: rango_fechas_invalido', 'hasta anterior a desde es un rango invalido');
select matches(pg_temp.como('authenticated', '28000000-0000-4000-8000-000000000002',
  $$select count(*)::text from public.serie_reportes(date '2025-01-01', date '2026-01-03')$$),
  '^ERROR 22023: rango_fechas_invalido', 'mas de 366 dias es un rango invalido');
select matches(pg_temp.como('authenticated', '28000000-0000-4000-8000-000000000002',
  $$select count(*)::text from public.serie_reportes(date '2025-03-01', date '2026-03-02')$$),
  '^[0-9]+$', '366 dias exactos son un rango valido');
select matches(pg_temp.como('authenticated', '28000000-0000-4000-8000-000000000002',
  $$select count(*)::text from public.serie_reportes(date '2025-03-10', date '2025-03-16', 'mes')$$),
  '^ERROR 22023: granularidad_no_permitida', 'la granularidad es dia o semana');

-- E8: por dia de Bogota, estado y codigo, sin purgados
select is(pg_temp.como('authenticated', '28000000-0000-4000-8000-000000000002',
  $$select string_agg(periodo || ':' || estado || ':' || coalesce(codigo_infraccion, '-') || ':' || n, ','
                      order by periodo, estado)
      from public.serie_reportes(date '2025-03-10', date '2025-03-16', 'dia', '05001')$$),
  '2025-03-10:recibido:-:9,2025-03-12:recibido:-:1',
  'por dia: 9 reportes el 10 y 1 el 12, sin codigo porque no hay clasificacion vigente');
select is(pg_temp.como('authenticated', '28000000-0000-4000-8000-000000000002',
  $$select count(*)::text from public.serie_reportes(date '2025-03-11', date '2025-03-11', 'dia', '05001')$$),
  '0', 'el reporte de las 23:30 de Bogota (04:30 UTC del dia siguiente) cuenta en su dia de Bogota');
select is(pg_temp.como('authenticated', '28000000-0000-4000-8000-000000000002',
  $$select count(*)::text from public.serie_reportes(date '2025-03-10', date '2025-03-16', 'dia', '05001')
     where estado = 'purgado'$$),
  '0', 'ningun periodo cuenta reportes purgados');
select is(pg_temp.como('authenticated', '28000000-0000-4000-8000-000000000002',
  $$select string_agg(periodo || ':' || estado || ':' || n || ':' || extract(isodow from periodo), ',')
      from public.serie_reportes(date '2025-03-10', date '2025-03-16', 'semana', '05001')$$),
  '2025-03-10:recibido:10:1', 'por semana: un periodo que empieza el lunes, con los 10 reportes no purgados');
select is(pg_temp.como('authenticated', '28000000-0000-4000-8000-000000000002',
  $$select count(*)::text from public.serie_reportes(date '2025-03-10', date '2025-03-16', 'dia', '05001',
                                                     array['en_revision']::public.estado_reporte[])$$),
  '0', 'filtra por estado');
select is(pg_temp.como('authenticated', '28000000-0000-4000-8000-000000000002',
  $$select count(*)::text from public.serie_reportes(date '2025-03-10', date '2025-03-16', 'dia', '05001',
                                                     null, array['C.02'])$$),
  '0', 'filtra por codigo de la clasificacion vigente');
select is(pg_temp.como('authenticated', '28000000-0000-4000-8000-000000000002',
  $$select count(*)::text from public.serie_reportes(date '2025-03-10', date '2025-03-16', 'dia', '11001')$$),
  '0', 'filtra por ciudad');
select is(pg_temp.como('authenticated', '28000000-0000-4000-8000-000000000001',
  $$select string_agg(periodo || ':' || estado || ':' || coalesce(codigo_infraccion, '-') || ':' || n, ','
                      order by periodo, estado)
      from public.serie_reportes(date '2025-03-10', date '2025-03-16', 'dia', '05001')$$),
  '2025-03-10:recibido:-:9,2025-03-12:recibido:-:1', 'la administracion consulta la misma serie');

-- =============================================================================
-- 2. mapa_calor_reportes: guardas
-- =============================================================================
-- E7.2
select matches(pg_temp.como('authenticated', '28000000-0000-4000-8000-000000000003',
  $$select public.mapa_calor_reportes('05001', date '2025-03-10', date '2025-03-10')::text$$),
  '^ERROR 42501: mapa_calor_no_autorizado', 'un ciudadano no consulta el mapa');
select matches(pg_temp.como('anon', null,
  $$select public.mapa_calor_reportes('05001', date '2025-03-10', date '2025-03-10')::text$$),
  '^ERROR 42501', 'anon tampoco');
select matches(pg_temp.como('authenticated', '28000000-0000-4000-8000-000000000003',
  $$select public.mapa_calor_reportes('05001', date '2025-03-10', date '2024-01-01', 300)::text$$),
  '^ERROR 42501: mapa_calor_no_autorizado', 'la autorizacion se comprueba antes que los argumentos');
select matches(pg_temp.como('authenticated', '28000000-0000-4000-8000-000000000002',
  $$select public.mapa_calor_reportes('05001', date '2025-03-10', date '2025-03-09')::text$$),
  '^ERROR 22023: rango_fechas_invalido', 'hasta anterior a desde es un rango invalido');
select matches(pg_temp.como('authenticated', '28000000-0000-4000-8000-000000000002',
  $$select public.mapa_calor_reportes('05001', date '2025-01-01', date '2026-01-03')::text$$),
  '^ERROR 22023: rango_fechas_invalido', 'mas de 366 dias es un rango invalido');
select matches(pg_temp.como('authenticated', '28000000-0000-4000-8000-000000000002',
  $$select public.mapa_calor_reportes('05001', date '2025-03-10', date '2025-03-10', 300)::text$$),
  '^ERROR 22023: tamano_celda_no_permitido', 'una celda de 300 m no esta permitida');
select matches(pg_temp.como('authenticated', '28000000-0000-4000-8000-000000000002',
  $$select public.mapa_calor_reportes('99999', date '2025-03-10', date '2025-03-10', 500)::text$$),
  '^ERROR P0002: ciudad_inexistente', 'una ciudad inexistente falla con P0002');
select matches(pg_temp.como('authenticated', '28000000-0000-4000-8000-000000000002',
  $$select public.mapa_calor_reportes('11001', date '2025-03-10', date '2025-03-10', 500)::text$$),
  '^ERROR 22023: ciudad_sin_limite', 'una ciudad sin poligono no tiene mapa');

-- =============================================================================
-- 3. mapa_calor_reportes: celdas con supresion k (PostGIS real)
-- =============================================================================
-- E7.1: con k_minimo = 2 configurado la base aplica 5
select matches(pg_temp.como('authenticated', '28000000-0000-4000-8000-000000000001',
  $$select public.publicar_configuracion('mapa_calor', '{"version":1,"k_minimo":2}')::text$$),
  '^[0-9a-f]{8}-', 'la administracion configura k_minimo = 2');
do $$ begin
  perform set_config('qtpillo.t28_mapa', case when pg_temp.arnes() then '{}' else pg_temp.como('authenticated',
    '28000000-0000-4000-8000-000000000002',
    $q$select public.mapa_calor_reportes('05001', date '2025-03-10', date '2025-03-10', 500)::text$q$) end, true);
  perform set_config('qtpillo.t28_mapa_admin', case when pg_temp.arnes() then '{}' else pg_temp.como('authenticated',
    '28000000-0000-4000-8000-000000000001',
    $q$select public.mapa_calor_reportes('05001', date '2025-03-10', date '2025-03-10', 500)::text$q$) end, true);
end $$;
select case when pg_temp.arnes() then skip('mapa_calor_reportes exige PostGIS real (st_transform, st_hexagongrid)', 1)
  else is((current_setting('qtpillo.t28_mapa')::jsonb -> 'meta' ->> 'k_minimo')::int, 5,
          'con k_minimo = 2 configurado la base aplica el piso de 5') end;
select case when pg_temp.arnes() then skip('mapa_calor_reportes exige PostGIS real (st_transform, st_hexagongrid)', 1)
  else is((current_setting('qtpillo.t28_mapa')::jsonb -> 'meta' ->> 'reportes_filtrados')::int, 9,
          'el universo son los 9 reportes no purgados del dia de Bogota') end;
select case when pg_temp.arnes() then skip('mapa_calor_reportes exige PostGIS real (st_transform, st_hexagongrid)', 1)
  else is(jsonb_array_length(current_setting('qtpillo.t28_mapa')::jsonb -> 'features'), 1,
          'se publica una sola celda') end;
select case when pg_temp.arnes() then skip('mapa_calor_reportes exige PostGIS real (st_transform, st_hexagongrid)', 1)
  else is((current_setting('qtpillo.t28_mapa')::jsonb -> 'features' -> 0 -> 'properties' ->> 'n')::int, 7,
          'la celda del grupo con 7 reportes') end;
select case when pg_temp.arnes() then skip('mapa_calor_reportes exige PostGIS real (st_transform, st_hexagongrid)', 1)
  else is((current_setting('qtpillo.t28_mapa')::jsonb -> 'meta' ->> 'celdas_suprimidas')::int
          || ':' || (current_setting('qtpillo.t28_mapa')::jsonb -> 'meta' ->> 'reportes_en_celdas_publicadas'),
          '1:7', 'la celda con 2 reportes se suprime y se cuenta en meta') end;
select case when pg_temp.arnes() then skip('mapa_calor_reportes exige PostGIS real (st_transform, st_hexagongrid)', 1)
  else is((current_setting('qtpillo.t28_mapa')::jsonb -> 'features' -> 0 -> 'geometry' ->> 'type')
          || ':' || (select string_agg(k, ',' order by k)
                       from jsonb_object_keys(current_setting('qtpillo.t28_mapa')::jsonb -> 'features' -> 0 -> 'properties') as k),
          'Polygon:celda,n', 'cada celda es un poligono con solo celda y n') end;
select case when pg_temp.arnes() then skip('mapa_calor_reportes exige PostGIS real (st_transform, st_hexagongrid)', 1)
  else ok(current_setting('qtpillo.t28_mapa') !~ '28000000-|"Point"|autor|placa',
          'la salida no lleva puntos, identificadores, autores ni placas') end;
select case when pg_temp.arnes() then skip('mapa_calor_reportes exige PostGIS real (st_transform, st_hexagongrid)', 1)
  else is(current_setting('qtpillo.t28_mapa_admin')::jsonb -> 'features',
          current_setting('qtpillo.t28_mapa')::jsonb -> 'features', 'la administracion recibe las mismas celdas') end;

-- E7.1: un k configurado por encima del piso rige
select matches(pg_temp.como('authenticated', '28000000-0000-4000-8000-000000000001',
  $$select public.publicar_configuracion('mapa_calor', '{"version":1,"k_minimo":8}')::text$$),
  '^[0-9a-f]{8}-', 'la administracion configura k_minimo = 8');
do $$ begin
  perform set_config('qtpillo.t28_mapa', case when pg_temp.arnes() then '{}' else pg_temp.como('authenticated',
    '28000000-0000-4000-8000-000000000002',
    $q$select public.mapa_calor_reportes('05001', date '2025-03-10', date '2025-03-10', 500)::text$q$) end, true);
end $$;
select case when pg_temp.arnes() then skip('mapa_calor_reportes exige PostGIS real (st_transform, st_hexagongrid)', 1)
  else is((current_setting('qtpillo.t28_mapa')::jsonb -> 'meta' ->> 'k_minimo')
          || ':' || jsonb_array_length(current_setting('qtpillo.t28_mapa')::jsonb -> 'features')
          || ':' || (current_setting('qtpillo.t28_mapa')::jsonb -> 'meta' ->> 'celdas_suprimidas'),
          '8:0:2', 'con k_minimo = 8 no se publica ninguna celda y se suprimen las dos') end;

select * from finish();
rollback;

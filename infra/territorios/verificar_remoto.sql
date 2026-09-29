-- =============================================================================
-- QTPillo · verificación de solo lectura de los territorios y del mapa territorial
-- =============================================================================
-- Uso, desde una carpeta de trabajo (ahí quedan las respuestas JSON de las funciones):
--   psql -X -d "<conexión>" -v desde=2026-09-01 -v hasta=2026-09-28 \
--        -f <repo>/infra/territorios/verificar_remoto.sql
--   python <repo>/packages/contracts/mapa_territorial_contracts.py --validar territorios_geojson.v1 geojson_n3.json
--   (igual geojson_n1.json; mapa_n1_real.json, mapa_n1_simulado.json, mapa_n1_todos.json y
--    mapa_n3_todos.json con mapa_territorial.v1; detalle_m05001_todos.json con detalle_territorial.v1)
--   python <repo>/packages/contracts/mapa_territorial_contracts.py --cruzar geojson_n1.json mapa_n1_todos.json detalle_m05001_todos.json
-- desde y hasta son opcionales (por defecto, los últimos 30 días de Bogotá).
-- Todo corre en una transacción READ ONLY que termina en ROLLBACK, sin crear objetos. Las
-- funciones se llaman como authenticated con los claims del primer validador activo.
-- =============================================================================
\set ON_ERROR_STOP 1
\pset footer off
\if :{?hasta}
\else
  select (now() at time zone 'America/Bogota')::date as hasta \gset
\endif
\if :{?desde}
\else
  select (:'hasta'::date - 29) as desde \gset
\endif
begin transaction read only;

\echo '== PostGIS =='
select extensions.postgis_lib_version() as postgis, extensions.postgis_geos_version() as geos;

\echo '== Conteos: 10/23/332 por nivel; nivel 3 249 barrio, 53 vereda, 20 area_institucional, 10 area_especial; 3 fuentes =='
select nivel, tipo, count(*) from public.territorios where ciudad_id = '05001' group by 1, 2 order by 1, 2;
select count(*) as fuentes from public.fuentes_geograficas;

\echo '== Geometrías: todo en 0 =='
select count(*) as territorios,
       count(*) filter (where extensions.geometrytype(geom) <> 'MULTIPOLYGON' or extensions.st_srid(geom) <> 4326)
         as tipo_o_srid_distinto,
       count(*) filter (where not extensions.st_isvalid(geom)) as invalidas,
       count(*) filter (where extensions.st_isempty(geom)) as vacias,
       count(*) filter (where not extensions.st_covers(geom, extensions.st_setsrid(extensions.st_makepoint(
         etiqueta_lon::double precision, etiqueta_lat::double precision), 4326))) as etiqueta_fuera,
       count(*) filter (where abs(area_km2 - extensions.st_area(geom::extensions.geography)::numeric / 1e6) > 0.0005)
         as area_fuera_de_redondeo
  from public.territorios;

\echo '== Área de los hijos frente al padre: 0 padres por encima del 1 % =='
select count(*) filter (where s.dif > 0.01) as padres_por_encima, count(*) as padres,
       round((max(s.dif) * 100)::numeric, 6) as max_dif_pct
  from (select p.id,
               abs(sum(extensions.st_area(h.geom::extensions.geography)) - extensions.st_area(p.geom::extensions.geography))
                 / extensions.st_area(p.geom::extensions.geography) as dif
          from public.territorios p join public.territorios h on h.padre_id = p.id
         group by p.id, p.geom) s;

\echo '== Conteo independiente por municipio (todos los orígenes, sin purgados), para cotejar con mapa_n1_todos.json =='
select split_part(a.hoja, '-', 1) as municipio, count(*) as reportes
  from (select distinct on (r.id) r.id, t.id as hoja
          from public.reportes r
          join public.territorios t
            on t.ciudad_id = '05001'
           and not exists (select 1 from public.territorios h where h.padre_id = t.id)
           and extensions.st_covers(t.geom, r.ubicacion::extensions.geometry)
         where r.ciudad_id = '05001' and r.estado <> 'purgado'
           and r.recibido_en >= :'desde'::date::timestamp at time zone 'America/Bogota'
           and r.recibido_en <  (:'hasta'::date + 1)::timestamp at time zone 'America/Bogota'
         order by r.id, t.id) a
 group by 1 order by 1;

select p.id as validador from public.perfiles p where p.rol = 'validador' and p.activo order by p.id limit 1 \gset
select set_config('request.jwt.claims', json_build_object('sub', :'validador', 'role', 'authenticated')::text, true)
  as claims \gset
set local role authenticated;

\echo '== Respuestas de las funciones (archivos JSON en la carpeta actual) =='
\pset tuples_only on
\pset format unaligned
\o geojson_n1.json
select public.territorios_geojson('05001', 1::smallint);
\o geojson_n3.json
select public.territorios_geojson('05001', 3::smallint);
\o mapa_n1_real.json
select public.mapa_territorial_reportes('05001', :'desde', :'hasta', 1::smallint);
\o mapa_n1_simulado.json
select public.mapa_territorial_reportes('05001', :'desde', :'hasta', 1::smallint, null, '{simulado}');
\o mapa_n1_todos.json
select public.mapa_territorial_reportes('05001', :'desde', :'hasta', 1::smallint, null, '{real,simulado,sin_origen}');
\o mapa_n3_todos.json
select public.mapa_territorial_reportes('05001', :'desde', :'hasta', 3::smallint, null, '{real,simulado,sin_origen}');
\o detalle_m05001_todos.json
select public.detalle_territorial_reportes('M05001', :'desde', :'hasta', '{real,simulado,sin_origen}');
\o
\pset tuples_only off
\pset format aligned

\echo '== Tiempos (ms) con el volumen real =='
\timing on
select octet_length(public.territorios_geojson('05001', 3::smallint)::text) as bytes_geojson_n3;
select octet_length(public.mapa_territorial_reportes('05001', :'desde', :'hasta', 3::smallint, null,
                                                     '{real,simulado,sin_origen}')::text) as bytes_mapa_n3;
select octet_length(public.detalle_territorial_reportes('M05001', :'desde', :'hasta',
                                                        '{real,simulado,sin_origen}')::text) as bytes_detalle;
\timing off
reset role;
rollback;

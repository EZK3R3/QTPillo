-- =============================================================================
-- QTPillo · test 41 · proyección conductual del perfil geotemporal v6 y snapshot v5
-- Cubre CA6 (CA-pixelguard-contexto-geotemporal) · valida lotes 60 y 61
-- Garantia: el pipeline v6 y el perfil v6 se publicaron una sola vez y quedaron
-- cerrados por su sucesor con vigencia contigua; hay un único perfil vigente y
-- perfil_vigente() lo proyecta con el último pipeline; perfil_por_id(v6) proyecta el
-- pipeline v6; desde v6 las tres señales geotemporales tienen un único productor,
-- contexto_geotemporal_reporte (insumo contexto), y el motor de pico conserva
-- gps_en_ciudad sin reclamarlas; la proyección histórica de v5 no cambia. Todo revierte.
-- =============================================================================
begin;
select plan(17);
grant qtpillo_worker to postgres;
grant usage on schema extensions to qtpillo_worker;

select ok((select count(*) = 1 from public.configuraciones
            where clave='pipeline' and version=6)
          and (select vigente_hasta is not null from public.configuraciones
                where clave='pipeline' and version=6),
          'pipeline v6 es único y quedó cerrado por su sucesor');
select ok((select count(*) = 1
                  and bool_and(p6.estado = 'retirado')
                  and bool_and(upper(p6.vigencia) = lower(p7.vigencia))
                  and bool_and(p6.configuracion_pipeline_id =
                        (select id from public.configuraciones where clave='pipeline' and version=6))
             from antifraude.perfiles_ejecucion p6
             join antifraude.perfiles_ejecucion p7 on p7.clave = 'perfil-2026-09-v7'
            where p6.clave='perfil-2026-09-v6'),
          'perfil v6 es único, sobre pipeline v6, retirado por v7 con vigencia contigua');
select is((select count(*)::int from public.modelos_ia
           where clave='contexto-geotemporal-reporte'),1,
           'modelo geotemporal del reporte es único');
select ok(not exists(select 1 from public.modelos_ia where clave in ('nominatim','mapillary')),
          'Nominatim y Mapillary no se activan');
select ok(exists (select 1 from antifraude.perfil_modelos pm
                    join antifraude.perfiles_ejecucion p on p.id = pm.perfil_id
                    join public.modelos_ia m on m.id = pm.modelo_id
                   where p.estado = 'vigente' and m.clave = 'contexto-geotemporal-reporte'),
          'el perfil vigente conserva el productor geotemporal');

set local role qtpillo_worker;
select is((select clave from antifraude.perfil_vigente()),
          (select clave from antifraude.perfiles_ejecucion where estado = 'vigente'),
           'perfil_vigente proyecta el perfil geotemporal real');
select is((select pipeline from antifraude.perfil_vigente()),
          (select valor from public.configuraciones where clave='pipeline' and vigente_hasta is null),
          'perfil_vigente devuelve el pipeline vigente');
select is((select pipeline->>'version' from antifraude.perfil_por_id(
            (select id from antifraude.perfiles_ejecucion where clave='perfil-2026-09-v6'))),'v6',
          'perfil_por_id(v6) devuelve el pipeline v6');
select is((select count(*)::int from jsonb_array_elements((select modelos from antifraude.perfil_vigente())) m
            where m->>'productor_id'='contexto_geotemporal_reporte'),1,
           'la proyección vigente expone una sola fuente de señales geotemporales');
select is((select (m->'senales_esperadas') ? 'hora_vs_sol'
           from jsonb_array_elements((select modelos from antifraude.perfil_vigente())) m
             where m->>'productor_id'='contexto_geotemporal_reporte'),true,
            'el productor geotemporal declara las tres señales no evaluables');
select is((select (m->'senales_esperadas') ? 'clima_coherente'
           from jsonb_array_elements((select modelos from antifraude.perfil_vigente())) m
             where m->>'productor_id'='contexto_geotemporal_reporte'),true,
            'el productor geotemporal conserva la señal de clima');
select is((select (m->'senales_esperadas') ? 'osm_coherente'
           from jsonb_array_elements((select modelos from antifraude.perfil_vigente())) m
             where m->>'productor_id'='contexto_geotemporal_reporte'),true,
            'el productor geotemporal conserva la señal OSM');
select is((select (m->'senales_esperadas') ? 'gps_en_ciudad'
           from jsonb_array_elements((select modelos from antifraude.perfil_vigente())) m
           where m->>'clave'='motor-reglas-pico-placa'),true,
          'el motor de pico conserva gps_en_ciudad en v6');
select is((select (m->'senales_esperadas') ? 'hora_vs_sol'
           from jsonb_array_elements((select modelos from antifraude.perfil_vigente())) m
           where m->>'clave'='motor-reglas-pico-placa'),false,
           'el motor de pico no reclama las señales geotemporales en v6');
select is((select count(*)::int from jsonb_array_elements((select modelos from antifraude.perfil_por_id(
           (select id from antifraude.perfiles_ejecucion where clave='perfil-2026-09-v5' limit 1)))) m
           where m->>'clave'='motor-reglas-pico-placa'
             and (m->'senales_esperadas') ? 'hora_vs_sol'),1,
          'perfil_por_id conserva la proyección histórica de v5');
select is((select count(*)::int from jsonb_array_elements((select modelos from antifraude.perfil_por_id(
           (select id from antifraude.perfiles_ejecucion where clave='perfil-2026-09-v6' limit 1)))) m
             where m->>'productor_id'='contexto_geotemporal_reporte'
              and (m->'insumos') @> '["contexto"]'::jsonb),1,
            'perfil_por_id proyecta el contexto geotemporal con el insumo contexto');
select is((select m->'senales_esperadas' from jsonb_array_elements((select modelos from antifraude.perfil_por_id(
           (select id from antifraude.perfiles_ejecucion where clave='perfil-2026-09-v6' limit 1)))) m
             where m->>'productor_id'='contexto_geotemporal_reporte'),
          '["hora_vs_sol","clima_coherente","osm_coherente"]'::jsonb,
          'perfil_por_id conserva las tres señales geotemporales');
reset role;

select * from finish();
rollback;

-- =============================================================================
-- QTPillo · test 41 · proyección conductual del perfil geotemporal v6 y snapshot v5
-- =============================================================================
begin;
select plan(15);
grant qtpillo_worker to postgres;
grant usage on schema extensions to qtpillo_worker;

select is((select count(*)::int from public.configuraciones
           where clave='pipeline' and version=6 and vigente_hasta is null),1,
          'pipeline v6 es único y vigente');
select is((select count(*)::int from antifraude.perfiles_ejecucion
           where clave='perfil-2026-09-v6' and estado='vigente'),1,
          'perfil v6 es único y vigente');
select is((select count(*)::int from public.modelos_ia
           where clave='contexto-geotemporal-reporte'),1,
           'modelo geotemporal del reporte es único');
select ok(not exists(select 1 from public.modelos_ia where clave in ('nominatim','mapillary')),
          'Nominatim y Mapillary no se activan');

set local role qtpillo_worker;
select is((select clave from antifraude.perfil_vigente()),'perfil-2026-09-v6',
           'perfil_vigente proyecta el perfil geotemporal real');
select is((select pipeline->>'version' from antifraude.perfil_vigente()),'v6',
          'perfil_vigente devuelve el pipeline v6');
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

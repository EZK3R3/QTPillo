-- =============================================================================
-- QTPillo · test 51 · proyeccion reproducible de los perfiles y su lectura por rol
-- Cubre la lectura de configuracion del worker y del simulador (modelo-datos.md §7.2, §9.1)
-- · valida lote 73
-- Garantia: perfil_por_id() entrega TODOS los perfiles sembrados, vigente y retirados, y
-- cada uno con una lista de modelos en la que ninguna senal tiene dos productores, todo
-- modelo declara productor_id, senales_esperadas e insumos autorizados, y el presupuesto
-- (timeout_ms) es una clave entera del objeto del modelo y nunca parte de los insumos. Un
-- perfil retirado se sigue leyendo como se publico: v4 solo presupuesta duplicados_hashes,
-- v5 separa los dos productores DINOv2, antes del v9 splicing publica su clave sin
-- presupuesto y el motor de pico y placa cede las tres senales geotemporales solo en los
-- perfiles que tienen el productor de contexto. perfil_vigente() y perfil_por_id() del
-- perfil vigente coinciden. Lo leen el worker, el simulador y el backoffice; la ciudadania
-- no. config_pipeline_esquema es la copia del contrato pipeline.v1 y exige el bloque
-- contexto_geotemporal al pipeline v6.
-- =============================================================================
begin;
-- Preparacion exclusiva de pruebas: postgres alojado no es superusuario.
-- Membresia y acceso a pgTAP se revierten con el ROLLBACK final.
grant qtpillo_worker, qtpillo_simulador to postgres;
grant usage on schema extensions to qtpillo_worker, qtpillo_simulador;
select * from no_plan();

insert into auth.users (instance_id, id, aud, role, email, created_at, updated_at)
values ('00000000-0000-0000-0000-000000000000','51000000-0000-4000-8000-000000000001',
        'authenticated','authenticated','ciudadano@t51.test',now(),now()),
       ('00000000-0000-0000-0000-000000000000','51000000-0000-4000-8000-000000000002',
        'authenticated','authenticated','validador@t51.test',now(),now())
on conflict (id) do nothing;
update public.perfiles set rol = 'validador' where id = '51000000-0000-4000-8000-000000000002';

-- Proyeccion de todos los perfiles, leida como el worker.
create temporary table t51_perfiles (clave text, estado public.estado_perfil, pipeline_version text, modelos jsonb)
  on commit drop;
grant insert on t51_perfiles to qtpillo_worker;
set local role qtpillo_worker;
insert into t51_perfiles
select p.clave, pe.estado, p.pipeline ->> 'version', p.modelos
  from antifraude.perfiles_ejecucion pe
 cross join lateral antifraude.perfil_por_id(pe.id) p;
reset role;
create temporary table t51_modelos on commit drop as
select t.clave as perfil, t.pipeline_version, m
  from t51_perfiles t, lateral jsonb_array_elements(t.modelos) m;

-- ── 1. Todos los perfiles, cada senal con un solo productor ─────────────────
select is((select count(*)::int from t51_perfiles),
          (select count(*)::int from antifraude.perfiles_ejecucion where estado in ('vigente', 'retirado')),
  'perfil_por_id() entrega al worker cada perfil vigente o retirado');
select is((select count(*)::int from t51_perfiles where clave like 'perfil-2026-09-v_'), 9,
  'los nueve perfiles sembrados, de v1 a v9');
select is(
  (select string_agg(perfil || ':' || senal, ', ' order by perfil, senal) from (
     select perfil, e.senal
       from t51_modelos, lateral jsonb_array_elements_text(m -> 'senales_esperadas') e(senal)
      group by perfil, e.senal
     having count(distinct m ->> 'productor_id') > 1) x),
  null, 'ningun perfil publica una senal con dos productores');
select ok((select bool_and(jsonb_typeof(m -> 'productor_id') = 'string' and length(m ->> 'productor_id') > 0
                           and jsonb_typeof(m -> 'senales_esperadas') = 'array'
                           and jsonb_typeof(m -> 'insumos') = 'array')
             from t51_modelos),
  'todo modelo declara productor_id, senales_esperadas e insumos');
select is(
  (select count(*)::int from t51_modelos, lateral jsonb_array_elements(m -> 'insumos') i
    where jsonb_typeof(i) <> 'string'
       or i #>> '{}' not in ('original', 'metadatos', 'vecinos', 'resultados_previos', 'near_duplicates', 'contexto')),
  0, 'los insumos son solo claves de contexto autorizadas: nunca un objeto de metadatos');
select ok((select bool_and(not (m ? 'timeout_ms') or jsonb_typeof(m -> 'timeout_ms') = 'number') from t51_modelos),
  'timeout_ms, cuando existe, es un numero en el objeto del modelo');
select is(
  (select count(*)::int from t51_modelos
    where m ->> 'clave' = 'hash-phash-imagehash' and not (m -> 'insumos') @> '["vecinos"]'::jsonb),
  0, 'el productor de hashes recibe siempre los vecinos del autor');

-- ── 2. Cada perfil retirado se lee como se publico ──────────────────────────
select is(
  (select jsonb_object_agg(m ->> 'productor_id', m -> 'timeout_ms') from t51_modelos
    where perfil = 'perfil-2026-09-v4' and m ? 'timeout_ms'),
  '{"duplicados_hashes": 1000}'::jsonb,
  'v4 solo presupuesta duplicados_hashes, con 1000 ms');
select is(
  (select m -> 'senales_esperadas' from t51_modelos
    where perfil = 'perfil-2026-09-v4' and m ->> 'productor_id' = 'duplicados_hashes'),
  '["sha256_dup","phash_dup"]'::jsonb, 'desde v4 duplicados_hashes produce sha256_dup y phash_dup');
select is(
  (select m -> 'senales_esperadas' from t51_modelos
    where perfil = 'perfil-2026-09-v3' and m ->> 'clave' = 'hash-phash-imagehash'),
  '["phash_dup"]'::jsonb, 'v3 publica el hash perceptual con su clave y solo phash_dup');
select ok(
  (select m ->> 'etapa' = 'embeddings' and m -> 'insumos' = '["original"]'::jsonb and m -> 'senales_esperadas' = '[]'::jsonb
     from t51_modelos where perfil = 'perfil-2026-09-v5' and m ->> 'productor_id' = 'dinov2_embeddings'),
  'v5: dinov2_embeddings genera el vector desde el original y no produce senales');
select ok(
  (select m ->> 'etapa' = 'duplicados' and m -> 'insumos' = '["near_duplicates"]'::jsonb
      and m -> 'senales_esperadas' = '["embedding_near_dup"]'::jsonb
     from t51_modelos where perfil = 'perfil-2026-09-v5' and m ->> 'productor_id' = 'dinov2_near_duplicates'),
  'v5: dinov2_near_duplicates produce embedding_near_dup desde la consulta de vecinos');
select is(
  (select m -> 'senales_esperadas' from t51_modelos
    where perfil = 'perfil-2026-09-v5' and m ->> 'clave' = 'motor-reglas-pico-placa'),
  '["gps_en_ciudad","hora_vs_sol","exif_gps_desvio","clima_coherente","osm_coherente"]'::jsonb,
  'sin productor de contexto (v5), el motor de pico y placa produce las cinco senales de gps y hora');
-- Sobre los perfiles sembrados por migracion: uno que publique la administracion copia la
-- lista de modelos del vigente.
select is(
  (select array_agg(distinct perfil order by perfil) from t51_modelos
    where m ->> 'clave' = 'splicing-catnet' and (m ->> 'productor_id' <> 'splicing-catnet' or m ? 'timeout_ms')
      and perfil in (select clave from antifraude.perfiles_ejecucion where aprobacion_origen = 'migracion')),
  array['perfil-2026-09-v10','perfil-2026-09-v12','perfil-2026-09-v13','perfil-2026-09-v14','perfil-2026-09-v9'],
  'solo v9, v10, v12, v13 y v14 publican splicing-catnet con productor_id y presupuesto');

-- ── 3. El perfil vigente ────────────────────────────────────────────────────
select is(
  (select m -> 'senales_esperadas' from t51_modelos
    where perfil = 'perfil-2026-09-v10' and m ->> 'clave' = 'motor-reglas-pico-placa'),
  '["gps_en_ciudad","exif_gps_desvio"]'::jsonb,
  'v10: el motor de pico y placa cede hora_vs_sol, clima y OSM al productor de contexto');
select is(
  (select m -> 'senales_esperadas' from t51_modelos
    where perfil = 'perfil-2026-09-v10' and m ->> 'productor_id' = 'contexto_geotemporal_reporte'),
  '["hora_vs_sol","clima_coherente","osm_coherente"]'::jsonb,
  'y contexto_geotemporal_reporte las produce desde el insumo contexto');
select is(
  (select jsonb_object_agg(m ->> 'productor_id', m -> 'timeout_ms') from t51_modelos
    where perfil = 'perfil-2026-09-v10' and m ? 'timeout_ms'),
  '{"duplicados_hashes": 1000, "recaptura_pantalla_shadow": 1500, "ia_generada_remota_shadow": 30000, "catnet_splicing_shadow": 450000}'::jsonb,
  'v10 presupuesta hashes, recaptura, IA generada y CAT-Net');
select is(
  (select m ->> 'productor_id' from t51_modelos
    where perfil = 'perfil-2026-09-v10' and m ->> 'clave' = 'splicing-trufor'),
  'splicing_trufor_shadow', 'v10 publica TruFor como productor shadow');

set local role qtpillo_worker;
select is((select modelos from antifraude.perfil_vigente()),
          (select modelos from antifraude.perfil_por_id((select id from antifraude.perfiles_ejecucion where estado = 'vigente'))),
  'perfil_vigente() y perfil_por_id() del perfil vigente publican la misma lista de modelos');
reset role;

-- ── 4. Quien lee el perfil de una corrida ───────────────────────────────────
select set_config('qtpillo.t51_v9', (select id::text from antifraude.perfiles_ejecucion
                                      where clave = 'perfil-2026-09-v9'), true);
set local role qtpillo_simulador;
select is((select count(*)::int from antifraude.perfil_por_id(current_setting('qtpillo.t51_v9')::uuid)), 1,
  'el simulador lee el perfil de su corrida con perfil_por_id()');
select throws_ok($$select * from antifraude.perfil_vigente()$$, '42501', null,
  'pero no ejecuta perfil_vigente(): la cola del simulador fija el perfil en la corrida');
reset role;

set local role authenticated;
set local request.jwt.claims to '{"sub":"51000000-0000-4000-8000-000000000002","role":"authenticated"}';
select is((select count(*)::int from antifraude.perfil_por_id(
            (select id from antifraude.perfiles_ejecucion where clave = 'perfil-2026-09-v4'))), 1,
  'el validador lee un perfil retirado para explicar una corrida antigua');
reset role; set local request.jwt.claims to '';

set local role authenticated;
set local request.jwt.claims to '{"sub":"51000000-0000-4000-8000-000000000001","role":"authenticated"}';
select is((select count(*)::int from antifraude.perfil_por_id(current_setting('qtpillo.t51_v9')::uuid)), 0,
  'una cuenta ciudadana no obtiene ningun perfil');
select throws_ok($$select antifraude.proyeccion_modelos_perfil(gen_random_uuid())$$, '42501', null,
  'ni ejecuta la proyeccion interna');
reset role; set local request.jwt.claims to '';

-- ── 5. Contrato del pipeline ────────────────────────────────────────────────
select ok(
  (select pg_get_constraintdef(oid) like '%"$id":"https://qtpillo.quipux.com/schemas/pipeline.v1.json"%'
      and pg_get_constraintdef(oid) like '%senal_condicion.v1.json%'
      and pg_get_constraintdef(oid) like '%"additionalProperties":false%'
      and pg_get_constraintdef(oid) like '%"splicing"%'
     from pg_constraint where conrelid = 'public.configuraciones'::regclass and conname = 'config_pipeline_esquema'),
  'config_pipeline_esquema valida contra el contrato pipeline.v1 completo');
select throws_ok(
  $$insert into public.configuraciones (clave, version, valor, vigente_hasta)
    select 'pipeline', 951, valor - 'contexto_geotemporal', now()
      from public.configuraciones where clave = 'pipeline' and version = 6$$,
  '23514', null, 'un pipeline v6 sin bloque contexto_geotemporal se rechaza');
select case when current_setting('qtpillo.harness', true) = 'true'
  then skip('pg_jsonschema no disponible en arnes; validacion Python separada', 1)
  else throws_ok(
    $$insert into public.configuraciones (clave, version, valor, vigente_hasta)
      select 'pipeline', 952, valor || '{"clave_inventada": 1}'::jsonb, now()
        from public.configuraciones where clave = 'pipeline' and vigente_hasta is null$$,
    '23514', null, 'un pipeline con una clave fuera del contrato se rechaza') end;
select case when current_setting('qtpillo.harness', true) = 'true'
  then skip('pg_jsonschema no disponible en arnes; validacion Python separada', 1)
  else throws_ok(
    $$insert into public.configuraciones (clave, version, valor, vigente_hasta)
      select 'pipeline', 953, valor - 'splicing', now()
        from public.configuraciones where clave = 'pipeline' and vigente_hasta is null$$,
    '23514', null, 'un pipeline v9 sin bloque splicing se rechaza') end;

select * from finish();
rollback;

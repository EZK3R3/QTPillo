-- =============================================================================
-- QTPillo · test 63 · volumen_bytes sin cap de conteo y caché de IA generada operativa
-- Cubre la migracion forward 85 (CA10) · valida lote 85
-- Garantia: evaluaciones_corridas_payload_esquema sigue siendo la copia expandida de
-- evaluacion_corrida.v1 y conserva la comprobacion estructural de version y
-- resultados; volumen_bytes (suma de bytes) ya no hereda el cap de 1e8 de `conteo`
-- (ni maximo, con minimo 0) mientras los conteos lo conservan. Un volumen de
-- 103955362 se persiste; un conteo fuera del cap y un volumen negativo se rechazan
-- con 23514. fijar_cache_ia_generada escribe y reescribe la cache v2 sin la
-- ambiguedad de `id` y rechaza estados no cacheables. La version de dataset
-- ds-2099-01-v63 es propia del test y todo se revierte.
-- =============================================================================
begin;
select plan(18);

-- En el arnes pg_jsonschema no existe y el CHECK no rechaza (lo valida Python);
-- en Supabase real el rechazo del contrato si ocurre. Mismo patron que los tests 27 y 52.
create function pg_temp.arnes() returns boolean
language sql stable as $f$
  select coalesce(current_setting('qtpillo.harness', true), '') = 'true'
$f$;
create function pg_temp.sqlstate(p_sql text) returns text
language plpgsql as $f$
begin
  execute p_sql;
  return 'OK';
exception when others then
  return sqlstate;
end $f$;

-- ── 1. Forma del CHECK: copia literal con la comprobacion estructural ───────
select set_config('qtpillo.t63_literal',
  (select replace((regexp_match(pg_get_expr(conbin, conrelid), $re$json_matches_schema\('((?:[^']|'')*)'::json$re$))[1], $q$''$q$, $q$'$q$)
     from pg_constraint
    where conrelid = 'public.evaluaciones_corridas'::regclass and conname = 'evaluaciones_corridas_payload_esquema'),
  true);

select isnt(current_setting('qtpillo.t63_literal'), '',
  'evaluaciones_corridas_payload_esquema valida con json_matches_schema');
select ok(pg_get_constraintdef((select oid from pg_constraint
            where conrelid = 'public.evaluaciones_corridas'::regclass
              and conname = 'evaluaciones_corridas_payload_esquema')) like '%payload ? ''resultados''%',
  'y conserva la comprobacion estructural de version y resultados');

-- ── 2. El literal: bytes sin tope, conteo acotado ───────────────────────────
select is(current_setting('qtpillo.t63_literal')::jsonb
          #>> '{properties,resultados,properties,ia_generada_shadow,properties,resultados,items,properties,volumen_bytes,maximum}',
  null::text, 'el volumen_bytes de ia_generada no declara maximo');
select is(current_setting('qtpillo.t63_literal')::jsonb
          #>> '{properties,resultados,properties,splicing_shadow,properties,resultados,items,properties,volumen_bytes,maximum}',
  null::text, 'el volumen_bytes de splicing no declara maximo');
select is(current_setting('qtpillo.t63_literal')::jsonb
          #>> '{properties,resultados,properties,ia_generada_shadow,properties,resultados,items,properties,volumen_bytes,minimum}',
  '0', 'el volumen_bytes conserva el minimo 0');
select is(current_setting('qtpillo.t63_literal')::jsonb
          #>> '{properties,resultados,properties,fraude,items,properties,vp,maximum}',
  '100000000', 'el cap del conteo sigue vigente');

-- ── 3. Persistencia: un volumen real mayor que el cap de conteo entra ───────
select set_config('qtpillo.t63_perfil',
  (select id::text from antifraude.perfiles_ejecucion where clave = 'perfil-2026-09-v10'), true);
select set_config('qtpillo.t63_payload', (select jsonb_build_object(
  'version', 1,
  'ejecutada_en', '2026-09-22T12:00:00Z',
  'perfil_ejecucion_id', current_setting('qtpillo.t63_perfil'),
  'prompt_version', 'ia-generada.v2',
  'dataset', jsonb_build_object('version', 'ds-2099-01-v63', 'hash', repeat('a', 64), 'particion', 'test', 'semilla', null),
  'origen_dato', 'simulado',
  'herramienta', jsonb_build_object('nombre', 'pixelguard-benchmark', 'version', '1.0.0', 'commit', null),
  'mvp', true, 'estado', 'completo',
  'resultados', jsonb_build_object(
    'fraude', '[]'::jsonb, 'clasificacion', '[]'::jsonb, 'ocr', null, 'latencias', '[]'::jsonb,
    'integridad', null, 'guardrails', null, 'cobertura', null,
    'ia_generada_shadow', jsonb_build_object(
      'servicio', 'innti-dev', 'revision', 'innti-dev+prompt:ia-generada.v2',
      'modo', 'shadow', 'origen_dato', 'simulado',
      'resultados', jsonb_build_array(jsonb_build_object(
        'candidato', 'innti-dev', 'tipo', 'remoto', 'tp', 0, 'tn', 29, 'fp', 0, 'fn', 3,
        'abstenciones', 0, 'no_evaluables', 0, 'fallos', 0, 'cobertura', 1,
        'latencias_ms', jsonb_build_object('p50', 1200, 'p95', 2400),
        'costo_usd', 0.01, 'volumen_bytes', 103955362, 'por_categoria', '[]'::jsonb)),
      'variantes', '[]'::jsonb, 'oficialidad', 'no_oficial', 'causas_no_oficialidad', '[]'::jsonb))
))::text, true);
select set_config('qtpillo.t63_insert',
  'insert into public.evaluaciones_corridas (ejecutada_en, perfil_ejecucion_id, prompt_version, dataset_version, dataset_hash, particion, semilla, origen_dato, herramienta, herramienta_version, commit_sha, mvp, estado, payload, payload_sha256, registrada_via) values (%L::timestamptz, %L::uuid, %L, %L, %L, %L, null, %L, %L, %L, null, %L::boolean, %L, %L::jsonb, %L, %L)',
  true);

select lives_ok(
  format(current_setting('qtpillo.t63_insert'),
    '2026-09-22T12:00:00Z', current_setting('qtpillo.t63_perfil'), 'ia-generada.v2',
    'ds-2099-01-v63', repeat('a', 64), 'test', 'simulado', 'pixelguard-benchmark', '1.0.0',
    'true', 'completo', current_setting('qtpillo.t63_payload'), repeat('e', 64), 'worker'),
  'la corrida con volumen_bytes mayor que el cap de conteo se persiste');
select is((select payload #>> '{resultados,ia_generada_shadow,resultados,0,volumen_bytes}'
             from public.evaluaciones_corridas where payload_sha256 = repeat('e', 64)),
  '103955362', 'el volumen_bytes persistido supera el cap de conteo');

-- ── 4. Los conteos siguen acotados y los bytes solo exigen minimo 0 ─────────
select set_config('qtpillo.t63_tp',
  jsonb_set(current_setting('qtpillo.t63_payload')::jsonb,
    '{resultados,ia_generada_shadow,resultados,0,tp}', '100000001'::jsonb)::text, true);
select set_config('qtpillo.t63_neg',
  jsonb_set(current_setting('qtpillo.t63_payload')::jsonb,
    '{resultados,ia_generada_shadow,resultados,0,volumen_bytes}', '-1'::jsonb)::text, true);

select case when pg_temp.arnes()
  then skip('pg_jsonschema no existe en el arnes: el CHECK solo rechaza en Supabase', 1)
  else is(pg_temp.sqlstate(format(current_setting('qtpillo.t63_insert'),
    '2026-09-22T12:00:00Z', current_setting('qtpillo.t63_perfil'), 'ia-generada.v2',
    'ds-2099-01-v63', repeat('a', 64), 'test', 'simulado', 'pixelguard-benchmark', '1.0.0',
    'true', 'completo', current_setting('qtpillo.t63_tp'), repeat('f', 64), 'worker')),
    '23514', 'un conteo fuera del cap sigue rechazado') end;
select case when pg_temp.arnes()
  then skip('pg_jsonschema no existe en el arnes: el CHECK solo rechaza en Supabase', 1)
  else is(pg_temp.sqlstate(format(current_setting('qtpillo.t63_insert'),
    '2026-09-22T12:00:00Z', current_setting('qtpillo.t63_perfil'), 'ia-generada.v2',
    'ds-2099-01-v63', repeat('a', 64), 'test', 'simulado', 'pixelguard-benchmark', '1.0.0',
    'true', 'completo', current_setting('qtpillo.t63_neg'), repeat('0', 64), 'worker')),
    '23514', 'un volumen_bytes negativo se rechaza') end;

-- ── 5. Caché v2 operativa: escritura, lectura, upsert y estado inválido ─────
select public.autorizar_proveedor_ia_generada(
  'innti-dev', 'Indicios IA generada', 'https://api.innti.dev', array['imagen_original'],
  'zdr_contrato', 0, '2026-12-31', 0, 30, null);

select lives_ok(
  $$select * from public.fijar_cache_ia_generada(repeat('d',64),'innti-dev','innti-dev','innti-dev','innti-dev+prompt:ia-generada.v2','ia-generada.v2','evaluada','ia_generada',0.9,0.8)$$,
  'fijar_cache v2 escribe sin la ambiguedad de id');
select is((select count(*)::int from public.cache_ia_generada
            where sha256_original = repeat('d', 64) and servicio = 'innti-dev'
              and revision = 'innti-dev+prompt:ia-generada.v2'), 1,
  'una fila de cache v2');
select is((select indicador from public.cache_ia_generada where sha256_original = repeat('d', 64)),
  0.9::numeric, 'el indicador queda en 0.9');
select is((select count(*)::int from public.consultar_cache_ia_generada(
    repeat('d',64),'innti-dev','innti-dev','innti-dev+prompt:ia-generada.v2','ia-generada.v2')), 1,
  'la consulta v2 la devuelve');
select lives_ok(
  $$select * from public.fijar_cache_ia_generada(repeat('d',64),'innti-dev','innti-dev','innti-dev','innti-dev+prompt:ia-generada.v2','ia-generada.v2','evaluada','no_ia',0.7,0.6)$$,
  'el upsert reescribe la misma clave');
select is((select count(*)::int from public.cache_ia_generada where sha256_original = repeat('d', 64)), 1,
  'sigue habiendo una sola fila');
select is((select indicador from public.cache_ia_generada where sha256_original = repeat('d', 64)),
  0.7::numeric, 'el valor quedo actualizado a 0.7');
select throws_ok(
  $$select * from public.fijar_cache_ia_generada(repeat('d',64),'innti-dev','innti-dev','innti-dev','innti-dev+prompt:ia-generada.v2','ia-generada.v2','timeout',null,null,null)$$,
  '22023', 'cache_ia_invalida: estado_no_cacheable', 'un estado no cacheable se rechaza');

select * from finish();
rollback;

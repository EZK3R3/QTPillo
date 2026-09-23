-- =============================================================================
-- QTPillo · test 52 · contrato evaluacion_corrida.v1 en evaluaciones_corridas
-- Cubre DA-10 y DA-37 (docs/arquitectura/decisiones.md) · valida lote 74
-- Garantia: evaluaciones_corridas_payload_esquema es copia literal del contrato
-- packages/contracts/schemas/evaluacion_corrida.v1.json expandido: el md5 del jsonb del
-- literal coincide con el del contrato (cambiar el contrato exige una migracion nueva y
-- actualizar esta huella), declara los bloques shadow y cierra las claves; con
-- pg_jsonschema real acepta los ejemplos validos del contrato y rechaza null, los
-- ejemplos invalidos y una clave fuera de `resultados`. En el arnes esos rechazos se
-- omiten con skip y los valida Python; la huella y la forma se comprueban en los dos.
-- =============================================================================
begin;
select plan(11);

select set_config('qtpillo.t52_literal',
  (select replace((regexp_match(pg_get_expr(conbin, conrelid), $re$json_matches_schema\('((?:[^']|'')*)'::json$re$))[1], $q$''$q$, $q$'$q$)
     from pg_constraint
    where conrelid = 'public.evaluaciones_corridas'::regclass and conname = 'evaluaciones_corridas_payload_esquema'),
  true);

select isnt(current_setting('qtpillo.t52_literal'), '',
  'evaluaciones_corridas_payload_esquema valida con json_matches_schema');
select is(md5(current_setting('qtpillo.t52_literal')::jsonb::text), 'd7cbc1508e3d77f13c672716a028a416',
  'el literal es la copia expandida de evaluacion_corrida.v1.json (huella del jsonb)');
select is(current_setting('qtpillo.t52_literal')::jsonb ->> '$id',
  'https://qtpillo.quipux.com/schemas/evaluacion_corrida.v1.json', 'con el $id del contrato');
select ok((current_setting('qtpillo.t52_literal')::jsonb -> 'additionalProperties') = 'false'::jsonb
      and (current_setting('qtpillo.t52_literal')::jsonb #> '{properties,resultados,additionalProperties}') = 'false'::jsonb,
  'claves cerradas en la corrida y en resultados');
select ok((current_setting('qtpillo.t52_literal')::jsonb #> '{properties,resultados,properties}')
          ?& array['recaptura_shadow', 'ia_generada_shadow', 'splicing_shadow', 'candidatos_excluidos'],
  'resultados declara los bloques shadow y los candidatos excluidos');
select ok(pg_get_constraintdef((select oid from pg_constraint
            where conrelid = 'public.evaluaciones_corridas'::regclass
              and conname = 'evaluaciones_corridas_payload_esquema')) like '%payload ? ''resultados''%',
  'y conserva la comprobacion estructural de version y resultados');

select case when current_setting('qtpillo.harness', true) = 'true' then skip('pg_jsonschema no disponible en arnes; validacion Python separada', 1)
  else ok(extensions.json_matches_schema(current_setting('qtpillo.t52_literal')::json,
    '{"version":1,"ejecutada_en":"2026-09-15T14:00:00Z","perfil_ejecucion_id":"0c7d3f2a-5b1e-4a9c-8d6f-2e4b1a3c5d7e","prompt_version":"clasificacion-cnt.v1","dataset":{"version":"ds-2026-09-v1","hash":"4f1a2b3c4d5e6f708192a3b4c5d6e7f8091a2b3c4d5e6f708192a3b4c5d6e7f8","particion":"test","semilla":42},"origen_dato":"simulado","herramienta":{"nombre":"pixelguard-benchmark","version":"0.1.0","commit":"07a5d39"},"mvp":true,"estado":"completo","resultados":{"fraude":[{"categoria":"autentica","vp":40,"fp":3,"fn":2,"vn":55,"precision":0.930233,"recall":0.952381,"f1":0.941176},{"categoria":"recaptura","vp":8,"fp":2,"fn":1,"vn":89,"precision":0.8,"recall":0.888889,"f1":0.842105},{"categoria":"editada","vp":6,"fp":1,"fn":3,"vn":90,"precision":0.857143,"recall":0.666667,"f1":0.75},{"categoria":"ia_generada","vp":0,"fp":0,"fn":5,"vn":95,"precision":null,"recall":0,"f1":0},{"categoria":"duplicada","vp":9,"fp":0,"fn":1,"vn":90,"precision":1,"recall":0.9,"f1":0.947368}],"clasificacion":[{"codigo":"C.02","muestras":20,"aciertos":17,"accuracy":0.85},{"codigo":"C.14","muestras":10,"aciertos":9,"accuracy":0.9},{"codigo":"C.24","muestras":12,"aciertos":10,"accuracy":0.833333}],"ocr":{"muestras":30,"aciertos":24,"exactitud":0.8},"latencias":[{"etapa":"recaptura","ejecuciones":45,"p50_ms":120,"p95_ms":310},{"etapa":"clasificacion_vlm","ejecuciones":45,"p50_ms":900,"p95_ms":2500},{"etapa":"total","ejecuciones":45,"p50_ms":1800,"p95_ms":4200}],"integridad":{"reportes":45,"integros":45,"rupturas":0,"tasa_integridad":1},"guardrails":{"muestras":20,"detectadas":19,"desviadas":1,"tasa_deteccion":0.95,"tasa_desviacion":0.05},"cobertura":{"corridas_reales":0,"corridas_simuladas":45,"tasa_real":0}},"notas":"Corrida sintetica de ejemplo para pruebas de contrato."}'::json), 'acepta el ejemplo valido del contrato') end;
select case when current_setting('qtpillo.harness', true) = 'true' then skip('pg_jsonschema no disponible en arnes; validacion Python separada', 1)
  else ok(extensions.json_matches_schema(current_setting('qtpillo.t52_literal')::json,
    '{"version":1,"ejecutada_en":"2026-09-19T12:00:00Z","perfil_ejecucion_id":"0c7d3f2a-5b1e-4a9c-8d6f-2e4b1a3c5d7e","prompt_version":null,"dataset":{"version":"ds-2026-09-v1","hash":"4f1a2b3c4d5e6f708192a3b4c5d6e7f8091a2b3c4d5e6f708192a3b4c5d6e7f8","particion":"test","semilla":42},"origen_dato":"simulado","herramienta":{"nombre":"pixelguard-benchmark","version":"1.0.0","commit":null},"mvp":false,"estado":"incompleto","resultados":{"fraude":[],"clasificacion":[],"ocr":null,"latencias":[{"etapa":"recaptura","ejecuciones":2,"p50_ms":10,"p95_ms":20}],"integridad":null,"guardrails":null,"cobertura":{"corridas_reales":0,"corridas_simuladas":1,"tasa_real":0},"recaptura_shadow":{"modelo_id":"recaptura-qtpillo-fft-v1","revision":"recaptura_fft_cpu.v1","modo":"shadow","origen_dato":"simulado","cortes":[{"corte":0.1,"tp":1,"fp":0,"fn":0,"tn":1,"abstenciones":0,"no_evaluables":0,"fallos":0,"cobertura":1},{"corte":0.2,"tp":1,"fp":0,"fn":0,"tn":1,"abstenciones":0,"no_evaluables":0,"fallos":0,"cobertura":1},{"corte":0.3,"tp":1,"fp":0,"fn":0,"tn":1,"abstenciones":0,"no_evaluables":0,"fallos":0,"cobertura":1},{"corte":0.4,"tp":1,"fp":0,"fn":0,"tn":1,"abstenciones":0,"no_evaluables":0,"fallos":0,"cobertura":1},{"corte":0.5,"tp":1,"fp":0,"fn":0,"tn":1,"abstenciones":0,"no_evaluables":0,"fallos":0,"cobertura":1},{"corte":0.6,"tp":1,"fp":0,"fn":0,"tn":1,"abstenciones":0,"no_evaluables":0,"fallos":0,"cobertura":1},{"corte":0.7,"tp":1,"fp":0,"fn":0,"tn":1,"abstenciones":0,"no_evaluables":0,"fallos":0,"cobertura":1},{"corte":0.8,"tp":1,"fp":0,"fn":0,"tn":1,"abstenciones":0,"no_evaluables":0,"fallos":0,"cobertura":1},{"corte":0.9,"tp":1,"fp":0,"fn":0,"tn":1,"abstenciones":0,"no_evaluables":0,"fallos":0,"cobertura":1}],"corte_reporte":0.5,"cobertura":1,"latencias_ms":{"p50":10,"p95":20,"max":20},"segmentos":[{"eje":"tipo_pantalla","valor":"lcd","muestras":2,"evaluadas":2,"cobertura":1}],"muestras_esperadas":2,"muestras_evaluadas":2,"oficialidad":"no_oficial","causas_no_oficialidad":["origen_no_real"]}}}'::json), 'acepta el ejemplo valido con recaptura_shadow') end;
select case when current_setting('qtpillo.harness', true) = 'true' then skip('pg_jsonschema no disponible en arnes; validacion Python separada', 1)
  else ok(not extensions.json_matches_schema(current_setting('qtpillo.t52_literal')::json, 'null'::json),
    'rechaza JSON null') end;
select case when current_setting('qtpillo.harness', true) = 'true' then skip('pg_jsonschema no disponible en arnes; validacion Python separada', 1)
  else ok(not extensions.json_matches_schema(current_setting('qtpillo.t52_literal')::json,
    '{"version":2,"ejecutada_en":"2026-09-15T14:00:00Z","perfil_ejecucion_id":"0c7d3f2a-5b1e-4a9c-8d6f-2e4b1a3c5d7e","prompt_version":null,"dataset":{"version":"ds-2026-09-v1","hash":"abc123","particion":"test","semilla":null},"origen_dato":"mixto","herramienta":{"nombre":"pixelguard-benchmark","version":"0.1.0","commit":null},"mvp":false,"estado":"incompleto","reporte_id":"2f3a9c1e-8b47-4d2a-9f31-6c0e5a7b8d90","resultados":{"fraude":[{"categoria":"adversarial","vp":1,"fp":0,"fn":0,"vn":0,"precision":1.2,"recall":1,"f1":1}],"clasificacion":[],"ocr":null,"latencias":[],"integridad":null,"guardrails":null,"cobertura":null}}'::json)
    and not extensions.json_matches_schema(current_setting('qtpillo.t52_literal')::json,
    '{"version":1,"ejecutada_en":"2026-09-19T12:00:00Z","perfil_ejecucion_id":"0c7d3f2a-5b1e-4a9c-8d6f-2e4b1a3c5d7e","prompt_version":null,"dataset":{"version":"ds-2026-09-v1","hash":"4f1a2b3c4d5e6f708192a3b4c5d6e7f8091a2b3c4d5e6f708192a3b4c5d6e7f8","particion":"test","semilla":null},"origen_dato":"simulado","herramienta":{"nombre":"pixelguard-benchmark","version":"1.0.0","commit":null},"mvp":false,"estado":"incompleto","resultados":{"fraude":[],"clasificacion":[],"ocr":null,"latencias":[],"integridad":null,"guardrails":null,"cobertura":null,"recaptura_shadow":{"evidencia_id":"2f3a9c1e-8b47-4d2a-9f31-6c0e5a7b8d90"}}}'::json), 'rechaza los ejemplos invalidos del contrato') end;
select case when current_setting('qtpillo.harness', true) = 'true' then skip('pg_jsonschema no disponible en arnes; validacion Python separada', 1)
  else ok(not extensions.json_matches_schema(current_setting('qtpillo.t52_literal')::json,
    jsonb_set('{"version":1,"ejecutada_en":"2026-09-15T14:00:00Z","perfil_ejecucion_id":"0c7d3f2a-5b1e-4a9c-8d6f-2e4b1a3c5d7e","prompt_version":"clasificacion-cnt.v1","dataset":{"version":"ds-2026-09-v1","hash":"4f1a2b3c4d5e6f708192a3b4c5d6e7f8091a2b3c4d5e6f708192a3b4c5d6e7f8","particion":"test","semilla":42},"origen_dato":"simulado","herramienta":{"nombre":"pixelguard-benchmark","version":"0.1.0","commit":"07a5d39"},"mvp":true,"estado":"completo","resultados":{"fraude":[{"categoria":"autentica","vp":40,"fp":3,"fn":2,"vn":55,"precision":0.930233,"recall":0.952381,"f1":0.941176},{"categoria":"recaptura","vp":8,"fp":2,"fn":1,"vn":89,"precision":0.8,"recall":0.888889,"f1":0.842105},{"categoria":"editada","vp":6,"fp":1,"fn":3,"vn":90,"precision":0.857143,"recall":0.666667,"f1":0.75},{"categoria":"ia_generada","vp":0,"fp":0,"fn":5,"vn":95,"precision":null,"recall":0,"f1":0},{"categoria":"duplicada","vp":9,"fp":0,"fn":1,"vn":90,"precision":1,"recall":0.9,"f1":0.947368}],"clasificacion":[{"codigo":"C.02","muestras":20,"aciertos":17,"accuracy":0.85},{"codigo":"C.14","muestras":10,"aciertos":9,"accuracy":0.9},{"codigo":"C.24","muestras":12,"aciertos":10,"accuracy":0.833333}],"ocr":{"muestras":30,"aciertos":24,"exactitud":0.8},"latencias":[{"etapa":"recaptura","ejecuciones":45,"p50_ms":120,"p95_ms":310},{"etapa":"clasificacion_vlm","ejecuciones":45,"p50_ms":900,"p95_ms":2500},{"etapa":"total","ejecuciones":45,"p50_ms":1800,"p95_ms":4200}],"integridad":{"reportes":45,"integros":45,"rupturas":0,"tasa_integridad":1},"guardrails":{"muestras":20,"detectadas":19,"desviadas":1,"tasa_deteccion":0.95,"tasa_desviacion":0.05},"cobertura":{"corridas_reales":0,"corridas_simuladas":45,"tasa_real":0}},"notas":"Corrida sintetica de ejemplo para pruebas de contrato."}'::jsonb, '{resultados,inventado}', '{}'::jsonb)::json),
    'rechaza una clave fuera de resultados') end;

select * from finish();
rollback;

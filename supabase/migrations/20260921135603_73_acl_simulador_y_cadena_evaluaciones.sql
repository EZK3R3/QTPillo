-- =============================================================================
-- QTPillo · lote 73 · proyección reproducible del perfil, ACL del simulador y de la
--                    cadena de evaluaciones, contrato del pipeline
-- Fuente: docs/arquitectura/modelo-datos.md §5.3, §7.1, §7.2 (perfil_vigente, lectura
--         reproducible, registrar_evaluacion_corrida), §8.1, §9.1, §11.1 ·
--         docs/arquitectura/decisiones.md (DA-28, DA-37) ·
--         packages/contracts/schemas/pipeline.v1.json
-- Depende de: 03 (app_es_validador, app_es_anonimo), 07 (senales_catalogo, perfiles_ejecucion,
--             perfil_modelos, configuraciones), 25 (qtpillo_api), 42 (qtpillo_simulador),
--             35 CA4 (politica_senal_perfil), 52 CA5 (DINOv2 f9e44c8), 60-61 CA6 (contexto
--             geotemporal), 63/68/72 (registrar_evaluacion_corrida y sus pasos internos
--             _v1, _ca7, _ca8), 64 CA7, 67 CA8, 71 CA9 (perfiles v7, v8, v9)
-- Idempotente: sí (create or replace con la misma firma, drop constraint if exists + add,
--              revoke y grant repetibles; la comprobación final describe el estado)
-- =============================================================================
-- Qué garantiza:
--   1. La lista de modelos de un perfil sale de una sola función,
--      antifraude.proyeccion_modelos_perfil(uuid), que perfil_vigente() y perfil_por_id()
--      comparten: las dos lecturas no pueden divergir. Cada modelo publica etapa,
--      modelo_id, clave, version, productor_id, senales_esperadas (array explícito),
--      insumos (solo claves de contexto autorizadas) y, cuando el productor tiene
--      presupuesto propio, timeout_ms como clave del objeto del modelo.
--   2. La proyección es función de la versión del pipeline del perfil, de modo que un
--      perfil retirado se sigue leyendo como se publicó (append-only):
--        - hash-phash-imagehash: productor duplicados_hashes con sha256_dup y phash_dup y
--          timeout_ms 1000 desde el pipeline v4; en v1-v3, su clave y solo phash_dup. Insumos
--          original y vecinos.
--        - DINOv2 f9e44c8: dinov2_near_duplicates (embedding_near_dup, insumo
--          near_duplicates) en duplicados y dinov2_embeddings (insumo original) en
--          embeddings. DINOv2 base: su clave; embedding_near_dup solo en duplicados.
--        - motor-reglas-pico-placa: gps_en_ciudad y exif_gps_desvio cuando el perfil tiene
--          el productor contexto_geotemporal_reporte; si no, además las tres señales
--          geotemporales. Cada señal de inferencia tiene así un único productor.
--        - contexto-geotemporal-reporte (insumo contexto), recaptura_pantalla_shadow
--          (1500 ms), ia_generada_remota_shadow (30000 ms) y, desde el pipeline v9,
--          catnet_splicing_shadow (450000 ms) y splicing_trufor_shadow; en v1-v8 los
--          dos modelos de splicing publican su clave y ningún presupuesto.
--        - deteccion-objetos declara calidad_imagen; VLM, OCR y redacción, ninguna señal.
--   3. perfil_por_id() lo leen qtpillo_worker, qtpillo_simulador y el backoffice
--      (validador y administración); la ciudadanía y anon, nunca. perfil_vigente() solo
--      lo ejecuta qtpillo_worker: el backoffice consulta perfiles y configuraciones por
--      sus tablas y la corrida usa perfil_por_id().
--   4. registrar_evaluacion_corrida(jsonb) es la única entrada a la escritura de
--      evaluaciones: la ejecutan authenticated (con la guarda de administración dentro),
--      qtpillo_worker y qtpillo_simulador. Sus pasos internos (_v1, _ca7, _ca8) solo los
--      ejecuta su owner desde la cadena, de modo que nadie salta las validaciones shadow
--      de recaptura, IA generada y splicing.
--   5. antifraude.politica_senal_perfil() es interna de la proyección y de la coherencia
--      de scores: solo qtpillo_worker la ejecuta además del owner.
--   6. config_pipeline_esquema es copia literal de
--      packages/contracts/schemas/pipeline.v1.json expandido (DA-37): claves cerradas,
--      compuertas senal_condicion.v1, bloques captura, embeddings, contexto_geotemporal,
--      recaptura, ia_generada y splicing con sus condiciones por versión. Conserva además
--      la exigencia del bloque contexto_geotemporal en el pipeline v6.
--   7. Comprobación final: la migración falla si la ACL de estas funciones no es la
--      descrita o si algún perfil publica una señal de inferencia con dos productores.
-- =============================================================================

-- -----------------------------------------------------------------------------
-- 1. Lista de modelos de un perfil
-- -----------------------------------------------------------------------------
-- security invoker: solo la llaman perfil_vigente() y perfil_por_id(), que son security
-- definer, así que se ejecuta como su owner. Nadie más tiene EXECUTE (sección 5).
create or replace function antifraude.proyeccion_modelos_perfil(p_perfil_id uuid)
returns jsonb
language sql
stable
security invoker
set search_path = ''
as $$
  with perfil as (
    select p.id,
           -- 'vN' fija las reglas de la época del perfil; una versión sin ese formato
           -- se proyecta con las reglas vigentes.
           coalesce((regexp_match(cp.valor ->> 'version', '^v([0-9]{1,6})$'))[1]::integer,
                    2147483647) as v,
           exists (select 1
                     from antifraude.perfil_modelos x
                     join public.modelos_ia xm on xm.id = x.modelo_id
                    where x.perfil_id = p.id
                      and xm.clave = 'contexto-geotemporal-reporte') as con_contexto
      from antifraude.perfiles_ejecucion p
      join public.configuraciones cp on cp.id = p.configuracion_pipeline_id
     where p.id = p_perfil_id
  ),
  filas as (
    select pm.etapa::text as etapa, pm.modelo_id, m.clave, m.version, perfil.v, perfil.con_contexto
      from perfil
      join antifraude.perfil_modelos pm on pm.perfil_id = perfil.id
      join public.modelos_ia m on m.id = pm.modelo_id
  ),
  proyectadas as (
    select f.etapa, f.clave,
           jsonb_build_object(
             'etapa', f.etapa,
             'modelo_id', f.modelo_id::text,
             'clave', f.clave,
             'version', f.version,
             'productor_id', case
               when f.clave = 'hash-phash-imagehash' and f.v >= 4 then 'duplicados_hashes'
               when f.clave = 'embedding-dinov2-base-f9e44c8' and f.etapa = 'embeddings' then 'dinov2_embeddings'
               when f.clave = 'embedding-dinov2-base-f9e44c8' then 'dinov2_near_duplicates'
               when f.clave = 'contexto-geotemporal-reporte' then 'contexto_geotemporal_reporte'
               when f.clave = 'recaptura-qtpillo-fft-v1' then 'recaptura_pantalla_shadow'
               when f.clave = 'innti-dev' then 'ia_generada_remota_shadow'
               when f.clave = 'splicing-catnet' and f.v >= 9 then 'catnet_splicing_shadow'
               when f.clave = 'splicing-trufor' and f.v >= 9 then 'splicing_trufor_shadow'
               else f.clave
             end,
             'senales_esperadas', case
               when f.clave = 'hash-phash-imagehash' and f.v >= 4 then '["sha256_dup","phash_dup"]'::jsonb
               when f.clave = 'hash-phash-imagehash' then '["phash_dup"]'::jsonb
               when f.clave in ('embedding-dinov2-base', 'embedding-dinov2-base-f9e44c8')
                 then case when f.etapa = 'duplicados' then '["embedding_near_dup"]'::jsonb else '[]'::jsonb end
               when f.clave in ('detector-ia-siglip-dinov2', 'innti-dev') then '["ia_generada_prob"]'::jsonb
               when f.clave in ('recaptura-fft-gb', 'recaptura-qtpillo-fft-v1') then '["moire_fft"]'::jsonb
               when f.clave = 'splicing-catnet' then '["splicing_prob"]'::jsonb
               when f.clave = 'splicing-trufor' then '["trufor_prob"]'::jsonb
               when f.clave = 'deteccion-objetos' then '["calidad_imagen"]'::jsonb
               when f.clave = 'contexto-geotemporal-reporte'
                 then '["hora_vs_sol","clima_coherente","osm_coherente"]'::jsonb
               when f.clave = 'motor-reglas-pico-placa' and f.con_contexto
                 then '["gps_en_ciudad","exif_gps_desvio"]'::jsonb
               when f.clave = 'motor-reglas-pico-placa'
                 then '["gps_en_ciudad","hora_vs_sol","exif_gps_desvio","clima_coherente","osm_coherente"]'::jsonb
               else '[]'::jsonb
             end,
             'insumos', case
               when f.clave in ('hash-phash-imagehash', 'embedding-dinov2-base') and f.etapa = 'duplicados'
                 then '["original","vecinos"]'::jsonb
               when f.clave = 'embedding-dinov2-base-f9e44c8' and f.etapa = 'duplicados'
                 then '["near_duplicates"]'::jsonb
               when f.clave = 'motor-reglas-pico-placa' then '["metadatos","resultados_previos"]'::jsonb
               when f.clave = 'contexto-geotemporal-reporte' then '["contexto"]'::jsonb
               else '["original"]'::jsonb
             end
           )
           || case
                when f.clave = 'hash-phash-imagehash' and f.v >= 4 then '{"timeout_ms": 1000}'::jsonb
                when f.clave = 'recaptura-qtpillo-fft-v1' then '{"timeout_ms": 1500}'::jsonb
                when f.clave = 'innti-dev' then '{"timeout_ms": 30000}'::jsonb
                when f.clave = 'splicing-catnet' and f.v >= 9 then '{"timeout_ms": 450000}'::jsonb
                else '{}'::jsonb
              end as modelo
      from filas f
  )
  select coalesce(jsonb_agg(modelo order by etapa, clave), '[]'::jsonb) from proyectadas;
$$;

comment on function antifraude.proyeccion_modelos_perfil(uuid) is
  'QTPillo: lista de modelos de un perfil (productor, señales, insumos y presupuesto) con las '
  'reglas de la versión de su pipeline. Interna de perfil_vigente() y perfil_por_id().';

-- -----------------------------------------------------------------------------
-- 2. perfil_vigente(): el perfil en vigor, solo para el worker
-- -----------------------------------------------------------------------------
create or replace function antifraude.perfil_vigente()
returns table (perfil_id uuid, clave text, calibrado boolean, pipeline jsonb, pesos jsonb,
               umbrales jsonb, bandas jsonb, regla_agregacion jsonb, modelos jsonb)
language sql stable security definer set search_path = '' as $$
  select p.id, p.clave, p.calibracion_id is not null, cp.valor, cw.valor,
         cu.valor || jsonb_build_object('senales', coalesce((select jsonb_object_agg(x.key,
           x.value || jsonb_build_object('familia', sc.familia::text,
           'politica', antifraude.politica_senal_perfil(p.id, x.key))) from jsonb_each(cu.valor->'senales') x
           join antifraude.senales_catalogo sc on sc.clave = x.key), '{}'::jsonb)),
         cb.valor, p.regla_agregacion,
         antifraude.proyeccion_modelos_perfil(p.id)
    from antifraude.perfiles_ejecucion p
    join public.configuraciones cp on cp.id = p.configuracion_pipeline_id
    join public.configuraciones cw on cw.id = p.configuracion_pesos_id
    join public.configuraciones cu on cu.id = p.configuracion_umbrales_id
    join public.configuraciones cb on cb.id = p.configuracion_bandas_id
   where p.estado = 'vigente' and p.vigencia @> now() and not public.app_es_anonimo()
   limit 1;
$$;

comment on function antifraude.perfil_vigente() is
  'QTPillo: el perfil en vigor con sus cuatro configuraciones, la regla de agregación y los '
  'modelos por etapa. EXECUTE solo para qtpillo_worker.';

-- -----------------------------------------------------------------------------
-- 3. perfil_por_id(): el perfil fijado en una corrida, vigente o retirado
-- -----------------------------------------------------------------------------
create or replace function antifraude.perfil_por_id(p_perfil_id uuid)
returns table (perfil_id uuid, clave text, calibrado boolean, pipeline jsonb, pesos jsonb,
               umbrales jsonb, bandas jsonb, regla_agregacion jsonb, modelos jsonb)
language sql stable security definer set search_path = '' as $$
  select p.id, p.clave, p.calibracion_id is not null, cp.valor, cw.valor,
         cu.valor || jsonb_build_object('senales', coalesce((select jsonb_object_agg(x.key,
           x.value || jsonb_build_object('familia', sc.familia::text,
           'politica', antifraude.politica_senal_perfil(p.id, x.key))) from jsonb_each(cu.valor->'senales') x
           join antifraude.senales_catalogo sc on sc.clave = x.key), '{}'::jsonb)),
         cb.valor, p.regla_agregacion,
         antifraude.proyeccion_modelos_perfil(p.id)
    from antifraude.perfiles_ejecucion p
    join public.configuraciones cp on cp.id = p.configuracion_pipeline_id
    join public.configuraciones cw on cw.id = p.configuracion_pesos_id
    join public.configuraciones cu on cu.id = p.configuracion_umbrales_id
    join public.configuraciones cb on cb.id = p.configuracion_bandas_id
   where p.id = p_perfil_id and p.estado in ('vigente', 'retirado')
     and (coalesce(nullif(current_setting('role', true), 'none'), session_user)
            in ('qtpillo_worker', 'qtpillo_simulador')
          or public.app_es_validador());
$$;

comment on function antifraude.perfil_por_id(uuid) is
  'QTPillo: el perfil con el que corre una corrida, aunque ya esté retirado, proyectado como '
  'se publicó. Legible por qtpillo_worker, qtpillo_simulador, validador y administrador.';

-- -----------------------------------------------------------------------------
-- 4. Contrato del pipeline
-- -----------------------------------------------------------------------------
-- Literal: packages/contracts/schemas/pipeline.v1.json con sus $ref expandidos
-- (check_contracts.expand) y sin palabras clave que pg_jsonschema no aplica.
alter table public.configuraciones drop constraint if exists config_pipeline_esquema;
alter table public.configuraciones add constraint config_pipeline_esquema check (
  clave <> 'pipeline' or (
    extensions.json_matches_schema(
      '{"$schema":"https://json-schema.org/draft/2020-12/schema","$id":"https://qtpillo.quipux.com/schemas/pipeline.v1.json","title":"pipeline.v1","description":"Orden de las 16 etapas, umbrales de duplicado, compuertas de las etapas condicionales y piso de senales. minimo_senales y familias_obligatorias son la garantia de que un score sobre dos senales NO se emita: seria silencioso y con apariencia de normalidad, que es el peor fallo posible del sistema.","type":"object","additionalProperties":false,"required":["version","etapas"],"properties":{"version":{"type":"string"},"etapas":{"type":"array","minItems":1,"maxItems":16,"items":{"type":"string"}},"near_dup_umbral":{"type":"number","minimum":0,"maximum":1},"phash_hamming_max":{"type":"integer","minimum":0,"maximum":64},"duplicados_ventana_dias":{"type":"integer","minimum":1,"maximum":3650},"duplicados_limite_candidatos":{"type":"integer","minimum":1,"maximum":1000},"compuertas":{"type":"object","additionalProperties":{"$schema":"https://json-schema.org/draft/2020-12/schema","$id":"https://qtpillo.quipux.com/schemas/senal_condicion.v1.json","title":"senal_condicion.v1","description":"Compuerta de activacion de una senal condicional. Valida senales_catalogo.condicion y cada entrada de configuraciones(''pipeline'').compuertas. Sin ella la compuerta viviria solo en el codigo del worker y dejaria de ser auditable: nadie podria responder por que no corrio el forense en un expediente concreto sin leer el fuente de la version desplegada.","type":"object","additionalProperties":false,"minProperties":1,"properties":{"cualquiera":{"type":"array","minItems":1,"maxItems":10,"items":{"type":"object","additionalProperties":false,"required":["clave","operador","valor"],"properties":{"clave":{"type":"string","pattern":"^[a-z][a-z0-9_]{2,39}$"},"operador":{"enum":["gte","lte","gt","lt","eq"]},"valor":{"type":"number"}}}},"todas":{"type":"array","minItems":1,"maxItems":10,"items":{"type":"object","additionalProperties":false,"required":["clave","operador","valor"],"properties":{"clave":{"type":"string","pattern":"^[a-z][a-z0-9_]{2,39}$"},"operador":{"enum":["gte","lte","gt","lt","eq"]},"valor":{"type":"number"}}}}},"$defs":{"clausulas":{"type":"array","minItems":1,"maxItems":10,"items":{"type":"object","additionalProperties":false,"required":["clave","operador","valor"],"properties":{"clave":{"type":"string","pattern":"^[a-z][a-z0-9_]{2,39}$"},"operador":{"enum":["gte","lte","gt","lt","eq"]},"valor":{"type":"number"}}}}}}},"minimo_senales":{"type":"integer","minimum":1},"familias_obligatorias":{"type":"array","items":{"type":"string"}},"captura":{"type":"object","additionalProperties":false,"description":"Configuración para señales determinísticas de captura (clientes compatibles y bandas GPS).","required":["clientes_compatibles","bandas_precision_gps"],"properties":{"clientes_compatibles":{"type":"array","minItems":1,"uniqueItems":true,"items":{"type":"string","minLength":1,"maxLength":40}},"bandas_precision_gps":{"type":"array","minItems":1,"items":{"type":"object","additionalProperties":false,"required":["nombre","max_m"],"properties":{"nombre":{"type":"string","minLength":1,"maxLength":40},"max_m":{"type":"number","minimum":0}}}}}},"embeddings":{"type":"object","additionalProperties":false,"required":["generacion_timeout_ms","busqueda_timeout_ms"],"properties":{"generacion_timeout_ms":{"type":"object","additionalProperties":false,"required":["desarrollo","produccion"],"properties":{"desarrollo":{"type":"integer","exclusiveMinimum":0},"produccion":{"type":"integer","exclusiveMinimum":0}}},"busqueda_timeout_ms":{"type":"object","additionalProperties":false,"required":["desarrollo","produccion"],"properties":{"desarrollo":{"type":"integer","exclusiveMinimum":0},"produccion":{"type":"integer","exclusiveMinimum":0}}}}},"contexto_geotemporal":{"type":"object","additionalProperties":false,"required":["version","pipeline_version","precision_gps_max_m","captura_futuro_tolerancia_s","calendario_anios_confiables","presupuesto_global_ms","reintento_espera_ms","solar","open_meteo","overpass","destinos_permitidos"],"properties":{"version":{"const":1},"pipeline_version":{"const":"contexto-geotemporal.v1"},"precision_gps_max_m":{"const":100},"captura_futuro_tolerancia_s":{"const":300},"calendario_anios_confiables":{"type":"array","items":{"type":"integer"},"minItems":1},"presupuesto_global_ms":{"type":"object","additionalProperties":false,"required":["desarrollo","produccion"],"properties":{"desarrollo":{"const":7000},"produccion":{"const":7000}}},"reintento_espera_ms":{"const":250},"solar":{"type":"object","additionalProperties":false,"required":["dia_min","crepusculo_min"],"properties":{"dia_min":{"const":0},"crepusculo_min":{"const":-6}}},"open_meteo":{"type":"object","additionalProperties":false,"required":["timeout_ms","cache_ttl_s","cache_max_entries","concurrencia_max","intervalo_minimo_ms"],"properties":{"timeout_ms":{"type":"object","additionalProperties":false,"required":["desarrollo","produccion"],"properties":{"desarrollo":{"type":"integer","exclusiveMinimum":0},"produccion":{"type":"integer","exclusiveMinimum":0}}},"cache_ttl_s":{"type":"integer","exclusiveMinimum":0},"cache_max_entries":{"const":512},"concurrencia_max":{"type":"integer","exclusiveMinimum":0},"intervalo_minimo_ms":{"type":"integer","minimum":0}}},"overpass":{"type":"object","additionalProperties":false,"required":["timeout_ms","cache_ttl_s","cache_max_entries","concurrencia_max","intervalo_minimo_ms"],"properties":{"timeout_ms":{"type":"object","additionalProperties":false,"required":["desarrollo","produccion"],"properties":{"desarrollo":{"type":"integer","exclusiveMinimum":0},"produccion":{"type":"integer","exclusiveMinimum":0}}},"cache_ttl_s":{"type":"integer","exclusiveMinimum":0},"cache_max_entries":{"const":512},"concurrencia_max":{"type":"integer","exclusiveMinimum":0},"intervalo_minimo_ms":{"type":"integer","minimum":0}}},"destinos_permitidos":{"type":"object","additionalProperties":false,"required":["open_meteo","overpass"],"properties":{"open_meteo":{"type":"array","items":{"type":"string","format":"uri"}},"overpass":{"type":"array","items":{"type":"string","format":"uri"}}}}}},"recaptura":{"type":"object","additionalProperties":false,"required":["modo","revision_autorizada","categorias_visibles","timeout_ms_por_evidencia","timeout_ms_corrida","licencia_aprobada"],"properties":{"modo":{"enum":["shadow","desactivado"]},"revision_autorizada":{"const":"recaptura_fft_cpu.v1"},"categorias_visibles":{"type":"array","minItems":1,"maxItems":4,"uniqueItems":true,"items":{"enum":["moire","cuadricula_pixeles","bandas_refresco","reflejos"]}},"timeout_ms_por_evidencia":{"const":500},"timeout_ms_corrida":{"const":1500},"licencia_aprobada":{"const":true}}},"ia_generada":{"type":"object","additionalProperties":false,"description":"Productor remoto gobernado de indicios de imagen generada por IA. Solo shadow o desactivado: este contrato no habilita efecto productivo ni seleccion de reemplazo.","required":["modo","servicio","revision_autorizada","prompt_version","timeout_ms_por_evidencia","timeout_ms_corrida"],"properties":{"modo":{"enum":["shadow","desactivado"]},"servicio":{"const":"innti-dev"},"revision_autorizada":{"const":"innti-dev+prompt:ia-generada.v1"},"prompt_version":{"const":"ia-generada.v1"},"timeout_ms_por_evidencia":{"const":10000},"timeout_ms_corrida":{"const":30000}}},"splicing":{"type":"object","additionalProperties":false,"description":"Productor local CAT-Net v2 aislado de splicing/copy-move. Solo shadow o desactivado: la compuerta de este CA nunca se abre con senales shadow crudas y la activacion productiva queda para CA10.","required":["modo","revision_autorizada","pesos_clave","timeout_ms_por_evidencia","timeout_ms_corrida","indicador_agregacion","corte_localizacion","mapa_max_lado_px","categorias_visibles"],"properties":{"modo":{"enum":["shadow","desactivado"]},"revision_autorizada":{"const":"331b8059c3f55efec1d9075de79dd153413f2061"},"pesos_clave":{"const":"CAT_full_v2"},"timeout_ms_por_evidencia":{"const":150000},"timeout_ms_corrida":{"const":450000},"indicador_agregacion":{"const":"percentil_99"},"corte_localizacion":{"const":0.5},"mapa_max_lado_px":{"const":1024},"categorias_visibles":{"type":"array","minItems":1,"maxItems":2,"uniqueItems":true,"items":{"enum":["splicing","copy_move"]}}}}},"$defs":{"proveedor":{"type":"object","additionalProperties":false,"required":["timeout_ms","cache_ttl_s","cache_max_entries","concurrencia_max","intervalo_minimo_ms"],"properties":{"timeout_ms":{"type":"object","additionalProperties":false,"required":["desarrollo","produccion"],"properties":{"desarrollo":{"type":"integer","exclusiveMinimum":0},"produccion":{"type":"integer","exclusiveMinimum":0}}},"cache_ttl_s":{"type":"integer","exclusiveMinimum":0},"cache_max_entries":{"const":512},"concurrencia_max":{"type":"integer","exclusiveMinimum":0},"intervalo_minimo_ms":{"type":"integer","minimum":0}}}},"allOf":[{"if":{"properties":{"version":{"const":"v5"}}},"then":{"required":["embeddings"]}},{"if":{"properties":{"version":{"const":"v7"}}},"then":{"required":["recaptura"]}},{"if":{"properties":{"version":{"const":"v8"}}},"then":{"required":["recaptura","ia_generada"]}},{"if":{"properties":{"version":{"const":"v9"}}},"then":{"required":["recaptura","ia_generada","splicing"]}}]}'::json,
      valor::json
    )
    and (valor ->> 'version' is distinct from 'v6'
         or jsonb_typeof(valor -> 'contexto_geotemporal') is not distinct from 'object')
  )
);

-- -----------------------------------------------------------------------------
-- 5. ACL
-- -----------------------------------------------------------------------------
revoke all on function antifraude.proyeccion_modelos_perfil(uuid)
  from public, anon, authenticated, service_role, qtpillo_worker, qtpillo_api, qtpillo_simulador;

revoke all on function antifraude.perfil_vigente()
  from public, anon, authenticated, service_role, qtpillo_api, qtpillo_simulador;
grant execute on function antifraude.perfil_vigente() to qtpillo_worker;

revoke all on function antifraude.perfil_por_id(uuid)
  from public, anon, service_role, qtpillo_api;
grant execute on function antifraude.perfil_por_id(uuid)
  to authenticated, qtpillo_worker, qtpillo_simulador;

revoke all on function antifraude.politica_senal_perfil(uuid, text)
  from public, anon, authenticated, service_role, qtpillo_api, qtpillo_simulador;
grant execute on function antifraude.politica_senal_perfil(uuid, text) to qtpillo_worker;

revoke all on function public.registrar_evaluacion_corrida(jsonb)
  from public, anon, service_role, qtpillo_api;
grant execute on function public.registrar_evaluacion_corrida(jsonb)
  to authenticated, qtpillo_worker, qtpillo_simulador;

revoke all on function public.registrar_evaluacion_corrida_v1(jsonb)
  from public, anon, authenticated, service_role, qtpillo_worker, qtpillo_api, qtpillo_simulador;
revoke all on function public.registrar_evaluacion_corrida_ca7(jsonb)
  from public, anon, authenticated, service_role, qtpillo_worker, qtpillo_api, qtpillo_simulador;
revoke all on function public.registrar_evaluacion_corrida_ca8(jsonb)
  from public, anon, authenticated, service_role, qtpillo_worker, qtpillo_api, qtpillo_simulador;

comment on function public.registrar_evaluacion_corrida_v1(jsonb) is
  'QTPillo: paso interno de registrar_evaluacion_corrida (conteos, métricas, auditoría). Solo lo '
  'ejecuta su owner desde la cadena.';
comment on function public.registrar_evaluacion_corrida_ca7(jsonb) is
  'QTPillo: paso interno de registrar_evaluacion_corrida (validación shadow de recaptura). Solo lo '
  'ejecuta su owner desde la cadena.';
comment on function public.registrar_evaluacion_corrida_ca8(jsonb) is
  'QTPillo: paso interno de registrar_evaluacion_corrida (validación shadow de IA generada). Solo '
  'lo ejecuta su owner desde la cadena.';

-- -----------------------------------------------------------------------------
-- 6. Comprobación del estado
-- -----------------------------------------------------------------------------
do $$
declare
  v text;
begin
  select string_agg(format('%s:%s', f.firma, r.rol), ', ' order by f.firma, r.rol)
    into v
    from (values
      ('antifraude.proyeccion_modelos_perfil(uuid)', array[]::text[]),
      ('antifraude.perfil_vigente()', array['qtpillo_worker']),
      ('antifraude.perfil_por_id(uuid)', array['authenticated', 'qtpillo_worker', 'qtpillo_simulador']),
      ('antifraude.politica_senal_perfil(uuid,text)', array['qtpillo_worker']),
      ('public.registrar_evaluacion_corrida(jsonb)', array['authenticated', 'qtpillo_worker', 'qtpillo_simulador']),
      ('public.registrar_evaluacion_corrida_v1(jsonb)', array[]::text[]),
      ('public.registrar_evaluacion_corrida_ca7(jsonb)', array[]::text[]),
      ('public.registrar_evaluacion_corrida_ca8(jsonb)', array[]::text[])
    ) as f(firma, permitidos)
   cross join unnest(array['anon', 'authenticated', 'service_role', 'qtpillo_worker',
                           'qtpillo_api', 'qtpillo_simulador']) as r(rol)
   where pg_catalog.has_function_privilege(r.rol, f.firma::regprocedure, 'EXECUTE')
         is distinct from (r.rol = any (f.permitidos));
  if v is not null then
    raise exception 'acl_perfil_evaluaciones: EXECUTE inesperado o ausente (%)', v;
  end if;

  select string_agg(format('%s:%s', p.clave, s.senal), ', ' order by p.clave, s.senal)
    into v
    from antifraude.perfiles_ejecucion p
   cross join lateral (
     select e.senal
       from jsonb_array_elements(antifraude.proyeccion_modelos_perfil(p.id)) m,
            jsonb_array_elements_text(m -> 'senales_esperadas') e(senal)
      group by e.senal
     having count(distinct m ->> 'productor_id') > 1
   ) s;
  if v is not null then
    raise exception 'proyeccion_perfil_ambigua: señal con más de un productor (%)', v;
  end if;
end
$$;

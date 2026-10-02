-- =============================================================================
-- QTPillo · lote 146 · percepción visual NeuroCNT con el prompt v3
-- Fuente: docs/arquitectura/neurocnt.md (frontera visual) ·
--         docs/arquitectura/decisiones.md (DA-17 publicación auditada de modelos) ·
--         services/worker/src/qtpillo_worker/adaptadores/inferencia/neurocnt_vlm.py
--         (PROMPT_VERSIONS_NEUROCNT_VLM_ADMITIDAS, PROMPTS_VISUALES_SHA256)
-- Depende de: 04 (modelos_ia, trg_modelo_publicado_inmutable), 28 (extracciones_visuales y
--             neurocnt_llamada_guardia, que exige prompt_version igual al de la identidad al
--             abrir una extracción), 77 (identidad neurocnt-vlm-innti-dev)
-- Idempotente: sí (insert … on conflict do nothing; la identidad se fija a los mismos valores
--              y la comprobación final aborta ante una divergente; disable/enable del trigger
--              en la misma transacción)
-- Forward-only: la misma clave del modelo visual pasa al prompt v3; las extracciones v2 conservan
--              su prompt_version y siguen atribuidas a él.
-- =============================================================================
-- Qué garantiza:
--   1. neurocnt-vlm-innti-dev declara la revisión innti-dev+prompt:neurocnt-percepcion.v3 y el
--      prompt neurocnt-percepcion.v3 (texto fijado en el worker por su SHA-256
--      5a598c2868935f9459936f785d52a5bda76d678a37c65d954ed3a843132bafa5). El v3 describe solo el
--      vehículo objetivo de la escena, una clave de cardinalidad unico una sola vez aunque haya
--      varios vehículos o varias imágenes, a lo sumo un soporte por evidencia y una descripción
--      corta sin textos, placas ni cifras de la imagen.
--   2. Los parámetros no cambian: el v3 conserva la salida neurocnt_hechos_visuales.v1, el
--      catálogo 1, el transporte de derivadas minimizadas, 1 a 20 evidencias, temperatura 0,
--      60 s y dos intentos. Solo cambia el texto del prompt.
--   3. La fila se actualiza con trg_modelo_publicado_inmutable deshabilitado solo para esa
--      sentencia: la identidad ya está referenciada por extracciones. Una definición divergente
--      (nombre, proveedor, tipo, licencia o activo distintos) aborta con P0001
--      neurocnt_vlm_identidad_incompatible.
--   4. Desde este lote, abrir una extracción exige prompt_version neurocnt-percepcion.v3
--      (neurocnt_llamada_guardia); una extracción v2 abierta antes se cierra igual, porque el
--      cierre no vuelve a comparar el modelo. El worker se despliega antes que este lote: lee
--      el prompt de la identidad y sabe enviar v2 y v3.
--   5. Ningún perfil de ejecución fija esta identidad (antifraude.perfil_modelos no la
--      referencia): el cambio no toca perfiles publicados.
-- =============================================================================
begin;
-- Un candado ocupado aborta la migración en 10 s en lugar de dejarla esperando detrás del
-- tráfico de producción.
set local lock_timeout = '10s';

-- -----------------------------------------------------------------------------
-- 1. Identidad del modelo visual: prompt v3
-- -----------------------------------------------------------------------------
alter table public.modelos_ia disable trigger trg_modelo_publicado_inmutable;

do $$
declare
  v_parametros jsonb := '{"uso":"neurocnt_percepcion_visual","servicio":"innti-dev","openai_compatible":true,"schema_salida":"neurocnt_hechos_visuales.v1","catalogo_version":1,"temperature":0,"min_evidencias":1,"max_evidencias":20,"timeout_s":60,"max_intentos":2,"transporte":"derivadas_minimizadas"}'::jsonb;
begin
  insert into public.modelos_ia
    (clave, nombre, proveedor, tipo, version, prompt_version, licencia, parametros, activo)
  values
    ('neurocnt-vlm-innti-dev', 'Percepción visual NeuroCNT (innti-dev)', 'innti', 'vlm',
     'innti-dev+prompt:neurocnt-percepcion.v3', 'neurocnt-percepcion.v3', 'comercial', v_parametros, true)
  on conflict (clave) do nothing;

  update public.modelos_ia
     set version = 'innti-dev+prompt:neurocnt-percepcion.v3',
         prompt_version = 'neurocnt-percepcion.v3',
         parametros = v_parametros
   where clave = 'neurocnt-vlm-innti-dev';

  if not exists (
    select 1
      from public.modelos_ia
     where clave = 'neurocnt-vlm-innti-dev'
       and nombre = 'Percepción visual NeuroCNT (innti-dev)'
       and proveedor = 'innti'
       and tipo = 'vlm'
       and version = 'innti-dev+prompt:neurocnt-percepcion.v3'
       and prompt_version = 'neurocnt-percepcion.v3'
       and licencia = 'comercial'
       and parametros = v_parametros
       and activo = true
  ) then
    raise exception using errcode = 'P0001', message = 'neurocnt_vlm_identidad_incompatible';
  end if;
end
$$;

alter table public.modelos_ia enable trigger trg_modelo_publicado_inmutable;

commit;

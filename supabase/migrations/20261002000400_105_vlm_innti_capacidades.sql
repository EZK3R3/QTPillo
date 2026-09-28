-- =============================================================================
-- QTPillo · lote 105 · capacidades VLM al proveedor corporativo innti
-- Fuente: ca/CA-capacidades-vlm-innti/artifact/plan (v2, corrige B1/B2) ·
--         docs/arquitectura/modelo-datos.md §7 (perfiles de ejecución)
-- Depende de: 04 (public.modelos_ia), 07 (antifraude.perfiles_ejecucion/perfil_modelos),
--             23/24 (configuraciones y perfiles sembrados), 81 (pipeline v10),
--             99-ocr (identidad ocr-plate-recognizer)
-- Idempotente: sí (altas on conflict do nothing + verificación de identidad;
--              el perfil v12 no se reescribe si ya existe)
-- =============================================================================
-- Qué garantiza (una sola migración para los tres puntos del CA):
--   1. Catálogo: alta de `vlm-innti-dev` (default) y `vlm-innti-dsp` (alterno),
--      parametrizables por perfil; retiro soft (activo=false) de la fila
--      vestigial `vlm-claude-haiku-4-5` (nunca DELETE: FK históricas).
--   2. Perfil `perfil-2026-09-v12` sobre el pipeline v10 CONSERVADO (B2): la
--      política shadow no cambia porque su pipeline sigue siendo v7–v10.
--      Se construye con lista cerrada explícita de 13 asignaciones (no clona la
--      vigente) para que local (v10) y remota (v11 de backoffice) converjan.
--   3. Asignaciones del CA: ocr_placa→ocr-plate-recognizer,
--      clasificacion_vlm→vlm-innti-dev, deteccion→vlm-innti-dev.
--   4. Retiro genérico de la vigente (`clave <> 'perfil-2026-09-v12'`): cubre
--      v10 local y v11 remota sin hardcodear ninguna. Alternar el modelo VLM a
--      innti-dsp es, desde acá, un cambio de configuración de perfil.
-- NO crea el pipeline v11 ni toca `politica_senal_perfil` / `VERSIONES_CON_*`
-- (B2) ni reprocesa históricos.
-- =============================================================================

do $$
declare
  v_parametros_dev jsonb := '{"uso":"percepcion_visual_capacidades","servicio":"innti-dev","openai_compatible":true,"schema_salida":"vlm_salida.v1","prompt_version":"clasificacion.v1","temperature":0,"timeout_ms":30000,"max_intentos":1}'::jsonb;
  v_parametros_dsp jsonb := '{"uso":"percepcion_visual_capacidades","servicio":"innti-dsp","openai_compatible":true,"schema_salida":"vlm_salida.v1","prompt_version":"clasificacion.v1","temperature":0,"timeout_ms":30000,"max_intentos":1}'::jsonb;
  v_modelo_ocr_plate uuid;
  v_modelo_vlm_dev uuid;
  v_modelo_vlm_dsp uuid;
  v_pipeline_v10 uuid;
  v_vigente_id uuid;
  v_perfil_v12 uuid;
  v_asignaciones int;
begin
  -- ---------------------------------------------------------------------------
  -- 1. Catálogo: altas idempotentes + verificación de identidad (patrón #77)
  -- ---------------------------------------------------------------------------
  insert into public.modelos_ia
    (clave, nombre, proveedor, tipo, version, prompt_version, licencia, parametros, activo)
  values
    ('vlm-innti-dev', 'VLM innti (innti-dev)', 'innti', 'vlm',
     'innti-dev+prompt:clasificacion.v1', 'clasificacion.v1', 'comercial', v_parametros_dev, true),
    ('vlm-innti-dsp', 'VLM innti (innti-dsp)', 'innti', 'vlm',
     'innti-dsp+prompt:clasificacion.v1', 'clasificacion.v1', 'comercial', v_parametros_dsp, true)
  on conflict (clave) do nothing;

  if not exists (
    select 1 from public.modelos_ia
     where clave = 'vlm-innti-dev' and nombre = 'VLM innti (innti-dev)'
       and proveedor = 'innti' and tipo = 'vlm'
       and version = 'innti-dev+prompt:clasificacion.v1'
       and prompt_version = 'clasificacion.v1' and licencia = 'comercial'
       and parametros = v_parametros_dev and activo = true
  ) then
    raise exception using errcode = 'P0001', message = 'vlm_innti_dev_identidad_incompatible';
  end if;
  if not exists (
    select 1 from public.modelos_ia
     where clave = 'vlm-innti-dsp' and nombre = 'VLM innti (innti-dsp)'
       and proveedor = 'innti' and tipo = 'vlm'
       and version = 'innti-dsp+prompt:clasificacion.v1'
       and prompt_version = 'clasificacion.v1' and licencia = 'comercial'
       and parametros = v_parametros_dsp and activo = true
  ) then
    raise exception using errcode = 'P0001', message = 'vlm_innti_dsp_identidad_incompatible';
  end if;

  -- Retiro soft del candidato vestigial: la fila se conserva por las FK
  -- históricas de clasificaciones/analisis_etapas (patrón lote 86).
  update public.modelos_ia
     set activo = false
   where clave = 'vlm-claude-haiku-4-5';

  -- ---------------------------------------------------------------------------
  -- 2. Resolver ids de catálogo y del pipeline v10 (B2: pipeline conservado)
  -- ---------------------------------------------------------------------------
  select id into v_pipeline_v10
    from public.configuraciones
   where clave = 'pipeline' and version = 10
   order by id desc limit 1;
  if v_pipeline_v10 is null then
    raise exception 'vlm_innti_requiere_pipeline_v10: no se encontró pipeline v10';
  end if;

  select id into v_modelo_ocr_plate from public.modelos_ia
   where clave = 'ocr-plate-recognizer' and activo;
  select id into v_modelo_vlm_dev from public.modelos_ia where clave = 'vlm-innti-dev';
  select id into v_modelo_vlm_dsp from public.modelos_ia where clave = 'vlm-innti-dsp';
  if v_modelo_ocr_plate is null or v_modelo_vlm_dev is null or v_modelo_vlm_dsp is null then
    raise exception 'vlm_innti_requiere_catalogo: falta ocr-plate-recognizer/vlm-innti-dev/vlm-innti-dsp';
  end if;

  -- Config efectiva vigente (pesos/umbrales/bandas): v10 local o v11 remota,
  -- ambas sobre pipeline v10. Fallback a v10 si no hubiera vigente.
  select id into v_vigente_id from antifraude.perfiles_ejecucion
   where estado = 'vigente' order by id desc limit 1;
  if v_vigente_id is null then
    select id into v_vigente_id from antifraude.perfiles_ejecucion
     where clave = 'perfil-2026-09-v10' order by id desc limit 1;
  end if;
  if v_vigente_id is null then
    raise exception 'vlm_innti_requiere_perfil_vigente: no hay perfil vigente ni v10';
  end if;

  -- ---------------------------------------------------------------------------
  -- 3. Perfil v12 en borrador (lista cerrada explícita; no clona la vigente)
  -- ---------------------------------------------------------------------------
  insert into antifraude.perfiles_ejecucion (
    clave, estado, configuracion_pipeline_id, configuracion_pesos_id,
    configuracion_umbrales_id, configuracion_bandas_id, calibracion_id,
    regla_agregacion, vigencia, aprobado_en, aprobacion_origen, notas)
  select 'perfil-2026-09-v12', 'borrador', v_pipeline_v10,
         v.configuracion_pesos_id, v.configuracion_umbrales_id,
         v.configuracion_bandas_id, v.calibracion_id, v.regla_agregacion,
         tstzrange(now(), null, '[)'), now(), 'migracion',
         'Perfil v12: capacidades VLM al proveedor innti (clasificacion_vlm y deteccion con '
         'vlm-innti-dev parametrizable; ocr_placa con ocr-plate-recognizer) sobre el pipeline v10. '
         'Retira la fila vestigial vlm-claude-haiku-4-5.'
    from antifraude.perfiles_ejecucion v
   where v.id = v_vigente_id
  on conflict (clave) do nothing
  returning id into v_perfil_v12;

  if v_perfil_v12 is null then
    -- v12 ya existe: re-aplicación idempotente, sin tocar lo aplicado.
    return;
  end if;

  insert into antifraude.perfil_modelos (perfil_id, etapa, modelo_id)
  select v_perfil_v12, m.etapa::public.etapa_analisis, mi.id
    from (values
      ('contexto',         'contexto-geotemporal-reporte'),
      ('duplicados',       'embedding-dinov2-base-f9e44c8'),
      ('duplicados',       'hash-phash-imagehash'),
      ('recaptura',        'recaptura-qtpillo-fft-v1'),
      ('ia_generada',      'innti-dev'),
      ('splicing',         'splicing-catnet'),
      ('splicing',         'splicing-trufor'),
      ('redaccion',        'redaccion-egoblur-gen2'),
      ('deteccion',        'vlm-innti-dev'),
      ('ocr_placa',        'ocr-plate-recognizer'),
      ('motor_reglas',     'motor-reglas-pico-placa'),
      ('clasificacion_vlm','vlm-innti-dev'),
      ('embeddings',       'embedding-dinov2-base-f9e44c8')
    ) as m(etapa, clave_modelo)
    join public.modelos_ia mi on mi.clave = m.clave_modelo
  on conflict (perfil_id, etapa, modelo_id) do nothing;

  -- Guarda: un perfil incompleto no debe quedar vigente.
  select count(*) into v_asignaciones
    from antifraude.perfil_modelos where perfil_id = v_perfil_v12;
  if v_asignaciones <> 13 then
    raise exception 'perfil_v12_incompleto: tiene % asignaciones y se esperaban 13', v_asignaciones;
  end if;

  -- ---------------------------------------------------------------------------
  -- 4. Retiro genérico de la vigente + publicación de v12
  -- ---------------------------------------------------------------------------
  update antifraude.perfiles_ejecucion
     set estado = 'retirado',
         vigencia = tstzrange(lower(vigencia), now(), '[)')
   where estado = 'vigente' and clave <> 'perfil-2026-09-v12';

  update antifraude.perfiles_ejecucion
     set estado = 'vigente'
   where id = v_perfil_v12 and estado = 'borrador';

  -- ---------------------------------------------------------------------------
  -- 5. Verificación final (fail-closed)
  -- ---------------------------------------------------------------------------
  if (select count(*) from antifraude.perfiles_ejecucion
       where estado = 'vigente' and vigencia @> now() and upper_inf(vigencia)) <> 1 then
    raise exception 'vlm_innti_vigente_no_unico';
  end if;
  if not exists (
    select 1 from antifraude.perfiles_ejecucion p
      join public.configuraciones cp on cp.id = p.configuracion_pipeline_id
     where p.clave = 'perfil-2026-09-v12' and cp.valor ->> 'version' = 'v10'
  ) then
    raise exception 'vlm_innti_v12_no_sobre_pipeline_v10';
  end if;
  if not exists (
    select 1 from antifraude.perfil_modelos pm
      join public.modelos_ia m on m.id = pm.modelo_id
     where pm.perfil_id = v_perfil_v12 and pm.etapa = 'ocr_placa'
       and m.clave = 'ocr-plate-recognizer'
  ) then
    raise exception 'vlm_innti_ocr_placa_no_apunta_a_plate_recognizer';
  end if;
  if exists (
    select 1 from antifraude.perfil_modelos pm
      join public.modelos_ia m on m.id = pm.modelo_id
     where pm.perfil_id = v_perfil_v12 and pm.etapa in ('clasificacion_vlm', 'deteccion')
       and m.clave not in ('vlm-innti-dev', 'vlm-innti-dsp')
  ) then
    raise exception 'vlm_innti_capacidades_no_apuntan_a_innti';
  end if;
  if (select activo from public.modelos_ia where clave = 'vlm-claude-haiku-4-5') is not false then
    raise exception 'vlm_innti_retiro_vlm_claude_no_aplicado';
  end if;
  -- B2: las cuatro señales shadow siguen degradantes con el pipeline v10.
  if exists (
    select 1 from unnest(array['moire_fft', 'ia_generada_prob', 'splicing_prob', 'trufor_prob']) as s(clave)
     where antifraude.politica_senal_perfil(v_perfil_v12, s.clave) <> 'degradante'::public.politica_senal
  ) then
    raise exception 'vlm_innti_shadow_regresion: alguna señal shadow no es degradante en v12';
  end if;
end $$;

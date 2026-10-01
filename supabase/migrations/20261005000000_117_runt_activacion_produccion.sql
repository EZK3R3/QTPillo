-- =============================================================================
-- QTPillo · lote 117 · activación productiva del mock RUNT (runt-mock-v1)
-- Fuente: ca/CA-runt-activacion-produccion/artifact/plan (Engram #7680) ·
--         docs/arquitectura/sistema-antifraude.md §9.1 (perfil inmutable)
-- Depende de: 02 (etapa_analisis ya incluye 'runt'), 04 (public.modelos_ia /
--             tipo_modelo), 07 (perfiles_ejecucion/perfil_modelos), 23/24
--             (pipeline v1 con 'runt' en posición 11), 73 (proyeccion_modelos_perfil),
--             97 (politica_senal_perfil), 105/106 (perfil v12 → v13)
-- Idempotente: sí (altas on conflict do nothing + verificación de identidad; el
--              perfil v14 no se reescribe si ya existe).
-- Forward-only: solo crea filas nuevas y redescribe la proyección; nunca edita
--              un perfil publicado (inmutabilidad §9.1).
-- =============================================================================
-- Qué garantiza:
--   1. Catálogo: alta de `runt-mock-v1` (detector_ia, proveedor QTPillo, versión
--      runt-mock.v1, licencia propia) con verificación de identidad —mismo
--      precedente que `motor-reglas-pico-placa` y `innti-dev`—. El simulador es
--      local: nunca lee credenciales (PLACAPI_KEY pertenece al adaptador real,
--      fuera de alcance).
--   2. Perfil `perfil-2026-09-v14` sobre el MISMO pipeline del vigente: reutiliza
--      su `configuracion_pipeline_id` (la etapa `runt` ya está en
--      `pipeline.etapas` desde v1, posición 11). NO clona el pipeline, NO toca
--      `pipeline.v1.json` (contrato congelado) ni la migración 80.
--   3. Asignaciones: clona las del vigente y añade `runt → runt-mock-v1`.
--   4. Proyección: añade la rama `runt-mock-v1` → productor `runt_mock`, sin
--      señales de score (`senales_esperadas=[]`) e insumos
--      `["metadatos","resultados_previos"]` (la placa viene del OCR; la ficha va a
--      `vehiculos_reporte`, no es señal de score).
--   5. Retiro genérico de la vigente + publicación de v14 en la misma transacción
--      (un solo vigente, sin solape de vigencia).
-- NO toca `pipeline_e2e_cli.py` ni `politica_senal_perfil`: `runt_ficha` no está
-- en `pesos_senales` ni en `senales_catalogo`, así que su política es
-- `informativa` (sin veto) por defecto.
-- =============================================================================
begin;

-- -----------------------------------------------------------------------------
-- 1. Proyección de modelos: rama nueva para runt-mock-v1 (lineage migración 73).
--    Cuerpo vigente de la migración 73 + la rama del simulador RUNT. Se redefine
--    siempre (idempotente) para que la proyección no dependa de si v14 ya existía.
-- -----------------------------------------------------------------------------
create or replace function antifraude.proyeccion_modelos_perfil(p_perfil_id uuid)
returns jsonb
language sql
stable
security invoker
set search_path = ''
as $$
  with perfil as (
    select p.id,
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
               when f.clave = 'runt-mock-v1' then 'runt_mock'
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
               when f.clave = 'runt-mock-v1' then '[]'::jsonb
               else '[]'::jsonb
             end,
             'insumos', case
               when f.clave in ('hash-phash-imagehash', 'embedding-dinov2-base') and f.etapa = 'duplicados'
                 then '["original","vecinos"]'::jsonb
               when f.clave = 'embedding-dinov2-base-f9e44c8' and f.etapa = 'duplicados'
                 then '["near_duplicates"]'::jsonb
               when f.clave = 'motor-reglas-pico-placa' then '["metadatos","resultados_previos"]'::jsonb
               when f.clave = 'contexto-geotemporal-reporte' then '["contexto"]'::jsonb
               when f.clave = 'runt-mock-v1' then '["metadatos","resultados_previos"]'::jsonb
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

-- -----------------------------------------------------------------------------
-- 2. Catálogo, perfil v14 y publicación (misma transacción)
-- -----------------------------------------------------------------------------
do $$
declare
  v_parametros jsonb := '{"uso":"simulacion_ficha_runt","revision":"runt-mock.v1","productor_id":"runt_mock","semilla_via":"RUNT_SEMILLA","pool_auto":5}'::jsonb;
  v_modelo_runt uuid;
  v_perfil_vig uuid;
  v_pipeline_vig uuid;
  v_perfil14 uuid;
  v_modelos_vig int;
  v_asignaciones int;
  v_vigentes int;
begin
  -- ---------------------------------------------------------------------------
  -- 2.1 Catálogo: alta idempotente + verificación de identidad (patrón 99/105)
  -- ---------------------------------------------------------------------------
  insert into public.modelos_ia
    (clave, nombre, proveedor, tipo, version, prompt_version, licencia, parametros, activo)
  values
    ('runt-mock-v1', 'Simulador RUNT (mock local)', 'QTPillo', 'detector_ia',
     'runt-mock.v1', null, 'propia', v_parametros, true)
  on conflict (clave) do nothing;

  if not exists (
    select 1 from public.modelos_ia
     where clave = 'runt-mock-v1' and nombre = 'Simulador RUNT (mock local)'
       and proveedor = 'QTPillo' and tipo = 'detector_ia'
       and version = 'runt-mock.v1' and prompt_version is null
       and licencia = 'propia' and parametros = v_parametros and activo = true
  ) then
    raise exception using errcode = 'P0001', message = 'runt_mock_identidad_incompatible';
  end if;

  select id into v_modelo_runt from public.modelos_ia where clave = 'runt-mock-v1';

  -- ---------------------------------------------------------------------------
  -- 2.2 Perfil vigente real (v13 local / vN remoto) del que se clona la config
  -- ---------------------------------------------------------------------------
  select id into v_perfil_vig from antifraude.perfiles_ejecucion
   where estado = 'vigente' order by id desc limit 1;
  if v_perfil_vig is null then
    raise exception 'runt_activacion_requiere_perfil_vigente';
  end if;
  select configuracion_pipeline_id into v_pipeline_vig
    from antifraude.perfiles_ejecucion where id = v_perfil_vig;

  -- El pipeline del vigente DEBE declarar la etapa `runt`: el motivo de que no
  -- corra es la ausencia de fila en perfil_modelos, no el pipeline. Si no la
  -- declarara, el plan fija clonar el pipeline (fallback); acá se aborta para no
  -- decidir fuera del plan.
  if not exists (
    select 1 from public.configuraciones c,
                   jsonb_array_elements_text(c.valor -> 'etapas') etapa
     where c.id = v_pipeline_vig and etapa = 'runt'
  ) then
    raise exception 'runt_activacion_pipeline_sin_etapa: el pipeline vigente no declara runt';
  end if;

  -- ---------------------------------------------------------------------------
  -- 2.3 Perfil v14 en borrador clonando la config efectiva vigente
  -- ---------------------------------------------------------------------------
  insert into antifraude.perfiles_ejecucion (
    clave, estado, configuracion_pipeline_id, configuracion_pesos_id,
    configuracion_umbrales_id, configuracion_bandas_id, calibracion_id,
    regla_agregacion, vigencia, aprobado_en, aprobacion_origen, notas)
  select 'perfil-2026-09-v14', 'borrador', v_pipeline_vig,
         configuracion_pesos_id, configuracion_umbrales_id,
         configuracion_bandas_id, calibracion_id, regla_agregacion,
         tstzrange(now(), null, '[)'), now(), 'migracion',
         'Perfil v14: activa la etapa runt con el simulador local (runt_mock/runt-mock-v1) '
         'para corridas futuras; semilla operativa RUNT_SEMILLA=<valor>; sorteo automático '
         'sobre 5 casos de éxito (coincidencia, color_discrepante, clase_discrepante, '
         'atributo_ausente, ficha_antigua); placa_no_encontrada y proveedor_caido fuera del '
         'sorteo, solo por vía explícita/tests.'
    from antifraude.perfiles_ejecucion where id = v_perfil_vig
  on conflict (clave) do nothing
  returning id into v_perfil14;

  if v_perfil14 is null then
    -- v14 ya existe: re-aplicación idempotente, sin tocar lo aplicado.
    return;
  end if;

  -- ---------------------------------------------------------------------------
  -- 2.4 Asignaciones: clonar las del vigente + añadir runt → runt-mock-v1
  -- ---------------------------------------------------------------------------
  insert into antifraude.perfil_modelos (perfil_id, etapa, modelo_id)
    select v_perfil14, etapa, modelo_id from antifraude.perfil_modelos
     where perfil_id = v_perfil_vig
    on conflict do nothing;

  select count(*) into v_modelos_vig
    from antifraude.perfil_modelos where perfil_id = v_perfil_vig;

  insert into antifraude.perfil_modelos (perfil_id, etapa, modelo_id)
    values (v_perfil14, 'runt', v_modelo_runt)
  on conflict (perfil_id, etapa, modelo_id) do nothing;

  -- Guarda: un perfil incompleto no debe quedar vigente.
  select count(*) into v_asignaciones
    from antifraude.perfil_modelos where perfil_id = v_perfil14;
  if v_asignaciones <> v_modelos_vig + 1 then
    raise exception 'perfil_v14_incompleto: % asignaciones (vigente % + runt)',
      v_asignaciones, v_modelos_vig;
  end if;

  -- ---------------------------------------------------------------------------
  -- 2.5 Retiro genérico de la vigente + publicación de v14
  -- ---------------------------------------------------------------------------
  update antifraude.perfiles_ejecucion
     set estado = 'retirado',
         vigencia = tstzrange(lower(vigencia), now(), '[)')
   where estado = 'vigente' and id <> v_perfil14;

  update antifraude.perfiles_ejecucion
     set estado = 'vigente'
   where id = v_perfil14 and estado = 'borrador';

  -- ---------------------------------------------------------------------------
  -- 2.6 Verificación final (fail-closed)
  -- ---------------------------------------------------------------------------
  select count(*) into v_vigentes from antifraude.perfiles_ejecucion
   where estado = 'vigente' and vigencia @> now() and upper_inf(vigencia);
  if v_vigentes <> 1 then
    raise exception 'runt_activacion_vigente_no_unico';
  end if;

  if not exists (
    select 1 from antifraude.perfiles_ejecucion p
     where p.clave = 'perfil-2026-09-v14'
       and p.configuracion_pipeline_id = v_pipeline_vig
  ) then
    raise exception 'runt_activacion_v14_no_sobre_pipeline_vigente';
  end if;

  if not exists (
    select 1 from antifraude.perfil_modelos pm
      join public.modelos_ia m on m.id = pm.modelo_id
     where pm.perfil_id = v_perfil14 and pm.etapa = 'runt' and m.clave = 'runt-mock-v1'
  ) then
    raise exception 'runt_activacion_v14_sin_runt';
  end if;

  if not exists (
    select 1 from jsonb_array_elements(antifraude.proyeccion_modelos_perfil(v_perfil14)) m
     where m ->> 'clave' = 'runt-mock-v1' and m ->> 'productor_id' = 'runt_mock'
  ) then
    raise exception 'runt_activacion_proyeccion_sin_productor';
  end if;

  -- `runt_ficha` no está en pesos_senales ni en senales_catalogo: su política es
  -- informativa (sin veto). Si tuviera veto, no se activa: se aborta.
  if antifraude.politica_senal_perfil(v_perfil14, 'runt_ficha')
       is distinct from 'informativa'::public.politica_senal then
    raise exception 'runt_activacion_politica_runt_ficha_no_informativa';
  end if;
end $$;

commit;

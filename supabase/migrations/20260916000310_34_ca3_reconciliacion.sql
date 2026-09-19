-- =============================================================================
-- QTPillo · migración 34 · Señales determinísticas de integridad, captura, EXIF y C2PA
-- CA: CA-pixelguard-senales-deterministicas
-- Depende de: 20260909000200_26_contratos.sql
-- Idempotente: sí
-- =============================================================================
-- Agrega:
-- 1. CHECK para c2pa.v1.json en evidencias.c2pa
-- 2. Actualiza CHECK de pipeline.v1.json para incluir propiedad 'captura'
-- 3. NO modifica migraciones históricas, solo agrega constraints nuevos
-- =============================================================================

begin;

-- -----------------------------------------------------------------------------
-- 1. CHECK para c2pa.v1.json -> public.evidencias.c2pa
-- -----------------------------------------------------------------------------
alter table public.evidencias drop constraint if exists evidencias_c2pa_esquema;
alter table public.evidencias add constraint evidencias_c2pa_esquema check (
  c2pa is null or extensions.json_matches_schema(
    '{"$schema":"https://json-schema.org/draft/2020-12/schema","$id":"https://qtpillo.quipux.com/schemas/c2pa.v1.json","title":"c2pa.v1","description":"Resumen seguro de verificación C2PA. Solo campos de resumen; nunca el manifiesto completo, certificados privados o credenciales. Ausencia de manifiesto es neutral (no penaliza).","type":"object","additionalProperties":false,"required":["presente"],"properties":{"presente":{"type":"boolean","description":"True si existe manifiesto C2PA en la imagen."},"valida":{"type":["boolean","null"],"description":"True si manifiesto válido, false si inválido, null si error de verificación."},"emisor":{"type":["string","null"],"maxLength":100,"description":"Emisor del certificado C2PA."},"claim_generator":{"type":["string","null"],"maxLength":100,"description":"Identificador del generador de claims C2PA."},"fuente":{"type":["string","null"],"maxLength":50,"description":"Fuente de la verificación (ej: c2pa-python)."},"nota":{"type":["string","null"],"maxLength":200,"description":"Nota o mensaje de la verificación."},"confianza":{"type":["number","null"],"minimum":0,"maximum":1,"description":"Confianza de la verificación (0-1)."},"origen_dato":{"type":["string","null"],"enum":["real","simulado",null],"description":"Origen del dato."}}}'::json,
    c2pa::json
  )
);

-- -----------------------------------------------------------------------------
-- 2. Actualizar CHECK de pipeline.v1.json para incluir propiedad 'captura'
-- -----------------------------------------------------------------------------
-- Nota: recreamos el constraint con el schema actualizado que incluye 'captura'
alter table public.configuraciones drop constraint if exists config_pipeline_esquema;
alter table public.configuraciones add constraint config_pipeline_esquema check (
  clave <> 'pipeline' or extensions.json_matches_schema(
    '{"$schema":"https://json-schema.org/draft/2020-12/schema","$id":"https://qtpillo.quipux.com/schemas/pipeline.v1.json","title":"pipeline.v1","description":"Orden de las 16 etapas, umbrales de duplicado, compuertas de las etapas condicionales y piso de senales. minimo_senales y familias_obligatorias son la garantia de que un score sobre dos senales NO se emita: seria silencioso y con apariencia de normalidad, que es el peor fallo posible del sistema.","type":"object","additionalProperties":false,"required":["version","etapas"],"properties":{"version":{"type":"string"},"etapas":{"type":"array","minItems":1,"maxItems":16,"items":{"type":"string"}},"near_dup_umbral":{"type":"number","minimum":0,"maximum":1},"phash_hamming_max":{"type":"integer","minimum":0,"maximum":64},"duplicados_ventana_dias":{"type":"integer","minimum":1,"maximum":3650},"duplicados_limite_candidatos":{"type":"integer","minimum":1,"maximum":1000},"compuertas":{"type":"object","additionalProperties":{"$schema":"https://json-schema.org/draft/2020-12/schema","$id":"https://qtpillo.quipux.com/schemas/senal_condicion.v1.json","title":"senal_condicion.v1","description":"Compuerta de activacion de una senal condicional. Valida senales_catalogo.condicion y cada entrada de configuraciones(''pipeline'').compuertas. Sin ella la compuerta viviria solo en el codigo del worker y dejaria de ser auditable: nadie podria responder por que no corrio el forense en un expediente concreto sin leer el fuente de la version desplegada.","type":"object","additionalProperties":false,"minProperties":1,"properties":{"cualquiera":{"type":"array","minItems":1,"maxItems":10,"items":{"type":"object","additionalProperties":false,"required":["clave","operador","valor"],"properties":{"clave":{"type":"string","pattern":"^[a-z][a-z0-9_]{2,39}$"},"operador":{"enum":["gte","lte","gt","lt","eq"]},"valor":{"type":"number"}}}},"todas":{"type":"array","minItems":1,"maxItems":10,"items":{"type":"object","additionalProperties":false,"required":["clave","operador","valor"],"properties":{"clave":{"type":"string","pattern":"^[a-z][a-z0-9_]{2,39}$"},"operador":{"enum":["gte","lte","gt","lt","eq"]},"valor":{"type":"number"}}}}},"$defs":{"clausulas":{"type":"array","minItems":1,"maxItems":10,"items":{"type":"object","additionalProperties":false,"required":["clave","operador","valor"],"properties":{"clave":{"type":"string","pattern":"^[a-z][a-z0-9_]{2,39}$"},"operador":{"enum":["gte","lte","gt","lt","eq"]},"valor":{"type":"number"}}}}}}},"minimo_senales":{"type":"integer","minimum":1},"familias_obligatorias":{"type":"array","items":{"type":"string"}},"captura":{"type":"object","additionalProperties":false,"description":"Configuración para señales determinísticas de captura (clientes compatibles y bandas GPS).","required":["clientes_compatibles","bandas_precision_gps"],"properties":{"clientes_compatibles":{"type":"array","minItems":1,"uniqueItems":true,"items":{"type":"string","minLength":1,"maxLength":40}},"bandas_precision_gps":{"type":"array","minItems":1,"items":{"type":"object","additionalProperties":false,"required":["nombre","max_m"],"properties":{"nombre":{"type":"string","minLength":1,"maxLength":40},"max_m":{"type":"number","minimum":0}}}}}}}}'::json,
    valor::json
  )
);

-- -----------------------------------------------------------------------------
-- 3. Enriquecer el RPC fijado con metadata contractual y ownership explícito
-- -----------------------------------------------------------------------------
-- La configuración histórica conserva umbrales compactos. La frontera RPC los
-- proyecta con familia/política desde el catálogo inmutable y declara la salida
-- exacta de cada asociación perfil-modelo. El loader no infiere ownership por
-- familia ni asigna las señales determinísticas a modelos de inferencia.
create or replace function antifraude.perfil_por_id(p_perfil_id uuid)
returns table (perfil_id uuid, clave text, calibrado boolean, pipeline jsonb,
 pesos jsonb, umbrales jsonb, bandas jsonb, regla_agregacion jsonb, modelos jsonb)
language sql stable security definer set search_path = '' as $$
  select p.id, p.clave, p.calibracion_id is not null, cp.valor, cw.valor,
         cu.valor || jsonb_build_object(
           'senales',
           coalesce((
             select jsonb_object_agg(
               entrada.key,
               entrada.value || jsonb_build_object(
                 'familia', catalogo.familia::text,
                 'politica', catalogo.politica::text
               )
               order by entrada.key
             )
             from jsonb_each(cu.valor -> 'senales') entrada
             join antifraude.senales_catalogo catalogo
               on catalogo.clave = entrada.key
           ), '{}'::jsonb)
         ),
         cb.valor, p.regla_agregacion,
         coalesce((
           select jsonb_agg(
             jsonb_build_object(
               'etapa', pm.etapa::text,
               'modelo_id', pm.modelo_id::text,
               'clave', m.clave,
               'version', m.version,
               'productor_id', m.clave,
               'senales_esperadas', case
                 when m.clave = 'detector-ia-siglip-dinov2' then '["ia_generada_prob"]'::jsonb
                 when m.clave = 'recaptura-fft-gb' then '["moire_fft"]'::jsonb
                 when m.clave = 'splicing-trufor' then '["trufor_prob"]'::jsonb
                 when m.clave = 'splicing-catnet' then '["splicing_prob"]'::jsonb
                 when m.clave = 'embedding-dinov2-base' and pm.etapa::text = 'duplicados'
                   then '["embedding_near_dup"]'::jsonb
                 when m.clave = 'hash-phash-imagehash' then '["phash_dup"]'::jsonb
                 when m.clave = 'motor-reglas-pico-placa'
                   then '["gps_en_ciudad","hora_vs_sol","exif_gps_desvio","clima_coherente","osm_coherente"]'::jsonb
                 when m.clave = 'deteccion-objetos' then '["calidad_imagen"]'::jsonb
                 else '[]'::jsonb
               end,
               'insumos', case
                 when m.clave in ('embedding-dinov2-base','hash-phash-imagehash')
                   and pm.etapa::text = 'duplicados' then '["original","vecinos"]'::jsonb
                 when m.clave = 'motor-reglas-pico-placa' then '["metadatos","resultados_previos"]'::jsonb
                 else '["original"]'::jsonb
               end
             )
             order by pm.etapa::text, m.clave
           )
           from antifraude.perfil_modelos pm
           join public.modelos_ia m on m.id = pm.modelo_id
           where pm.perfil_id = p.id
         ), '[]'::jsonb)
    from antifraude.perfiles_ejecucion p
    join public.configuraciones cp on cp.id = p.configuracion_pipeline_id
    join public.configuraciones cw on cw.id = p.configuracion_pesos_id
    join public.configuraciones cu on cu.id = p.configuracion_umbrales_id
    join public.configuraciones cb on cb.id = p.configuracion_bandas_id
   where p.id = p_perfil_id and p.estado in ('vigente','retirado')
     and (coalesce(nullif(current_setting('role',true),'none'),session_user) = 'qtpillo_worker'
          or public.app_es_validador());
$$;
revoke all on function antifraude.perfil_por_id(uuid) from public, anon, authenticated;
grant execute on function antifraude.perfil_por_id(uuid) to authenticated, qtpillo_worker;

-- -----------------------------------------------------------------------------
-- 4. Publicar configuración/perfil forward-only con captura explícita
-- -----------------------------------------------------------------------------
do $$
declare
  v_perfil_id uuid;
begin
  update public.configuraciones
     set vigente_hasta = coalesce(vigente_hasta, now())
    where clave = 'pipeline'
      and version < 3
      and vigente_hasta is null;

  insert into public.configuraciones (clave, version, valor, descripcion)
  select
    'pipeline',
    3,
    jsonb_set(c.valor, '{version}', '"v3"'::jsonb)
      || jsonb_build_object(
           'captura',
           jsonb_build_object(
             'clientes_compatibles', jsonb_build_array('qtpillo-pwa'),
             'bandas_precision_gps', jsonb_build_array(
               jsonb_build_object('nombre', 'fina', 'max_m', 10),
               jsonb_build_object('nombre', 'aceptable', 'max_m', 50),
               jsonb_build_object('nombre', 'maxima', 'max_m', 200)
             )
           )
         ),
    'Pipeline CA3 con captura explícita y gate fijo de integridad.'
  from public.configuraciones c
  where c.clave = 'pipeline' and c.version = 1
  on conflict (clave, version) do nothing;

  if not exists (
    select 1 from antifraude.perfiles_ejecucion
     where clave = 'perfil-2026-09-v3'
  ) then
    insert into antifraude.perfiles_ejecucion (
      clave, estado,
      configuracion_pipeline_id, configuracion_pesos_id,
      configuracion_umbrales_id, configuracion_bandas_id,
      calibracion_id, regla_agregacion, vigencia,
      aprobado_en, aprobacion_origen, notas
    )
    select
      'perfil-2026-09-v3', 'borrador',
      pipeline.id,
      base.configuracion_pesos_id,
      base.configuracion_umbrales_id,
      base.configuracion_bandas_id,
      base.calibracion_id,
      base.regla_agregacion,
      tstzrange(now(), null, '[)'),
      now(), 'migracion',
      'Perfil CA3 con captura, EXIF y C2PA determinísticos.'
    from antifraude.perfiles_ejecucion base
    join public.configuraciones pipeline
      on pipeline.clave = 'pipeline' and pipeline.version = 3
    where base.clave = 'perfil-2026-09-v1'
    returning id into v_perfil_id;

    insert into antifraude.perfil_modelos (perfil_id, etapa, modelo_id)
    select v_perfil_id, pm.etapa, pm.modelo_id
      from antifraude.perfiles_ejecucion base
      join antifraude.perfil_modelos pm on pm.perfil_id = base.id
     where base.clave = 'perfil-2026-09-v1'
    on conflict (perfil_id, etapa, modelo_id) do nothing;

    if (select count(*) from antifraude.perfil_modelos where perfil_id = v_perfil_id) <> 12 then
      raise exception 'perfil_sin_modelos: perfil-2026-09-v3 incompleto';
    end if;

    update antifraude.perfiles_ejecucion
       set estado = 'retirado',
           vigencia = tstzrange(lower(vigencia), now(), '[)')
     where estado = 'vigente' and id <> v_perfil_id;

    update antifraude.perfiles_ejecucion
       set estado = 'vigente'
     where id = v_perfil_id and estado = 'borrador';
  end if;
end
$$;

commit;

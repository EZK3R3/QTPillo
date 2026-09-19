-- =============================================================================
-- QTPillo · migración 52 · activación append-only del perfil CA5
-- =============================================================================
begin;

alter table public.configuraciones drop constraint if exists config_pipeline_esquema;
alter table public.configuraciones add constraint config_pipeline_esquema check (
  clave <> 'pipeline' or extensions.json_matches_schema(
    $pipeline_schema$
    {"$schema":"https://json-schema.org/draft/2020-12/schema","$id":"https://qtpillo.quipux.com/schemas/pipeline.v1.json","title":"pipeline.v1","description":"Orden de las 16 etapas, umbrales de duplicado, compuertas de las etapas condicionales y piso de senales.","type":"object","additionalProperties":false,"required":["version","etapas"],"properties":{"version":{"type":"string"},"etapas":{"type":"array","minItems":1,"maxItems":16,"items":{"type":"string"}},"near_dup_umbral":{"type":"number","minimum":0,"maximum":1},"phash_hamming_max":{"type":"integer","minimum":0,"maximum":64},"duplicados_ventana_dias":{"type":"integer","minimum":1,"maximum":3650},"duplicados_limite_candidatos":{"type":"integer","minimum":1,"maximum":1000},"compuertas":{"type":"object","additionalProperties":{"$schema":"https://json-schema.org/draft/2020-12/schema","$id":"https://qtpillo.quipux.com/schemas/senal_condicion.v1.json","title":"senal_condicion.v1","type":"object","additionalProperties":false,"minProperties":1,"properties":{"cualquiera":{"type":"array","minItems":1,"maxItems":10,"items":{"type":"object","additionalProperties":false,"required":["clave","operador","valor"],"properties":{"clave":{"type":"string","pattern":"^[a-z][a-z0-9_]{2,39}$"},"operador":{"enum":["gte","lte","gt","lt","eq"]},"valor":{"type":"number"}}}},"todas":{"type":"array","minItems":1,"maxItems":10,"items":{"type":"object","additionalProperties":false,"required":["clave","operador","valor"],"properties":{"clave":{"type":"string","pattern":"^[a-z][a-z0-9_]{2,39}$"},"operador":{"enum":["gte","lte","gt","lt","eq"]},"valor":{"type":"number"}}}}}}},"minimo_senales":{"type":"integer","minimum":1},"familias_obligatorias":{"type":"array","items":{"type":"string"}},"captura":{"type":"object","additionalProperties":false,"required":["clientes_compatibles","bandas_precision_gps"],"properties":{"clientes_compatibles":{"type":"array","minItems":1,"uniqueItems":true,"items":{"type":"string","minLength":1,"maxLength":40}},"bandas_precision_gps":{"type":"array","minItems":1,"items":{"type":"object","additionalProperties":false,"required":["nombre","max_m"],"properties":{"nombre":{"type":"string","minLength":1,"maxLength":40},"max_m":{"type":"number","minimum":0}}}}}},"embeddings":{"type":"object","additionalProperties":false,"required":["generacion_timeout_ms","busqueda_timeout_ms"],"properties":{"generacion_timeout_ms":{"type":"object","additionalProperties":false,"required":["desarrollo","produccion"],"properties":{"desarrollo":{"type":"integer","exclusiveMinimum":0},"produccion":{"type":"integer","exclusiveMinimum":0}}},"busqueda_timeout_ms":{"type":"object","additionalProperties":false,"required":["desarrollo","produccion"],"properties":{"desarrollo":{"type":"integer","exclusiveMinimum":0},"produccion":{"type":"integer","exclusiveMinimum":0}}}}}},"allOf":[{"if":{"properties":{"version":{"const":"v5"}}},"then":{"required":["embeddings"]}}]}
    $pipeline_schema$::json,
    valor::json));

do $$
declare
  v_pipeline4 uuid;
  v_pipeline5 uuid;
  v_modelo uuid;
  v_perfil4 uuid;
  v_perfil5 uuid;
  v_count bigint;
begin
  -- Replay must inspect the destination before requiring the v4 source.  A
  -- complete v5 publication is a verified no-op; a partial destination is an
  -- error, never an implicit repair.
  select count(*), (array_agg(id order by id))[1] into v_count, v_pipeline5
    from public.configuraciones where clave='pipeline' and version=5;
  select count(*), (array_agg(id order by id))[1] into v_count, v_perfil5
    from antifraude.perfiles_ejecucion where clave='perfil-2026-09-v5';
  if v_pipeline5 is not null or v_perfil5 is not null then
    if v_pipeline5 is null or v_perfil5 is null
       or (select count(*) from public.configuraciones where clave='pipeline' and version=5) <> 1
       or (select count(*) from antifraude.perfiles_ejecucion where clave='perfil-2026-09-v5') <> 1
       or not exists (select 1 from public.configuraciones where id=v_pipeline5
                      and vigente_hasta is null and valor->>'version'='v5'
                      and valor->'embeddings'->'generacion_timeout_ms'->>'desarrollo'='30000'
                      and valor->'embeddings'->'generacion_timeout_ms'->>'produccion'='10000'
                      and valor->'embeddings'->'busqueda_timeout_ms'->>'desarrollo'='1000'
                      and valor->'embeddings'->'busqueda_timeout_ms'->>'produccion'='1000')
       or not exists (select 1 from antifraude.perfiles_ejecucion where id=v_perfil5
                      and estado='vigente' and vigencia @> now()
                      and configuracion_pipeline_id=v_pipeline5)
       or (select count(*) from antifraude.perfil_modelos where perfil_id=v_perfil5) <> 12
       or (select count(*) from antifraude.perfil_modelos where perfil_id=v_perfil5
           and etapa='embeddings') <> 1
       or (select count(*) from antifraude.perfil_modelos where perfil_id=v_perfil5
           and etapa='duplicados') <> 4
       or (select count(*) from antifraude.perfiles_ejecucion where estado='vigente') <> 1 then
      raise exception 'estado_ca5_v5_inconsistente';
    end if;
    return;
  end if;

  -- Every guard runs before the first UPDATE/INSERT.  A rerun is a verified
  -- no-op only when the complete v5 state is already published; a partial or
  -- malformed destination aborts instead of repairing it implicitly.
  select count(*), (array_agg(id order by id))[1] into v_count, v_pipeline4
    from public.configuraciones
   where clave='pipeline' and version=4;
  if v_count <> 1 or not exists (
    select 1 from public.configuraciones
     where id=v_pipeline4 and vigente_hasta is null and valor->>'version'='v4'
  ) then
    raise exception 'precondicion_ca5_pipeline_v4_invalida';
  end if;
  if (select count(*) from public.configuraciones where clave='pipeline' and vigente_hasta is null) <> 1 then
    raise exception 'precondicion_ca5_pipeline_vigente_ambiguo';
  end if;
  if (select count(*) from public.configuraciones where clave='pesos_senales' and version=2) <> 1
     or (select count(*) from public.configuraciones where clave='umbrales_senales' and version=2) <> 1
     or (select count(*) from public.modelos_ia where clave='embedding-dinov2-base-f9e44c8') <> 1 then
    raise exception 'precondicion_ca5_perfil_incompleta';
  end if;
  select count(*), (array_agg(id order by id))[1] into v_count, v_perfil4
    from antifraude.perfiles_ejecucion where clave='perfil-2026-09-v4';
  if v_count <> 1 or not exists (
    select 1 from antifraude.perfiles_ejecucion
     where id=v_perfil4 and estado='vigente' and vigencia @> now()
  ) or (select count(*) from antifraude.perfiles_ejecucion where estado='vigente') <> 1 then
    raise exception 'precondicion_ca5_perfil_v4_invalida';
  end if;
  select id into v_modelo from public.modelos_ia where clave='embedding-dinov2-base-f9e44c8';
  if exists (select 1 from antifraude.perfil_modelos pm
              where pm.perfil_id=v_perfil4 and pm.modelo_id=v_modelo)
     or (select count(*) from antifraude.perfil_modelos where perfil_id=v_perfil4) <> 12 then
    raise exception 'precondicion_ca5_perfil_v4_modelos_invalida';
  end if;

  select count(*), (array_agg(id order by id))[1] into v_count, v_pipeline5
    from public.configuraciones where clave='pipeline' and version=5;
  select count(*), (array_agg(id order by id))[1] into v_count, v_perfil5
    from antifraude.perfiles_ejecucion where clave='perfil-2026-09-v5';
  if v_pipeline5 is not null or v_perfil5 is not null then
    if v_pipeline5 is null or v_perfil5 is null
       or (select count(*) from public.configuraciones where clave='pipeline' and version=5) <> 1
       or (select count(*) from antifraude.perfiles_ejecucion where clave='perfil-2026-09-v5') <> 1
       or not exists (select 1 from public.configuraciones where id=v_pipeline5
                      and vigente_hasta is null and valor->>'version'='v5'
                      and valor->'embeddings'->'generacion_timeout_ms'->>'desarrollo'='30000'
                      and valor->'embeddings'->'generacion_timeout_ms'->>'produccion'='10000'
                      and valor->'embeddings'->'busqueda_timeout_ms'->>'desarrollo'='1000'
                      and valor->'embeddings'->'busqueda_timeout_ms'->>'produccion'='1000')
       or not exists (select 1 from antifraude.perfiles_ejecucion where id=v_perfil5
                      and estado='vigente' and vigencia @> now()
                      and configuracion_pipeline_id=v_pipeline5)
       or (select count(*) from antifraude.perfil_modelos where perfil_id=v_perfil5) <> 12
       or (select count(*) from antifraude.perfil_modelos where perfil_id=v_perfil5
           and modelo_id=v_modelo and etapa in ('duplicados','embeddings')) <> 2
       or (select count(*) from antifraude.perfiles_ejecucion where estado='vigente') <> 1 then
      raise exception 'estado_ca5_v5_inconsistente';
    end if;
    -- Nominal rerun: all state was checked and no historical row is touched.
    return;
  end if;

  -- The partial unique index allows only one current configuration per key;
  -- close the validated v4 row inside this transaction before inserting v5.
  update public.configuraciones set vigente_hasta=now()
   where id=v_pipeline4 and vigente_hasta is null;
  insert into public.configuraciones(clave,version,valor,descripcion)
  select 'pipeline',5,
    c.valor || jsonb_build_object('version','v5','embeddings',
      jsonb_build_object('generacion_timeout_ms',jsonb_build_object('desarrollo',30000,'produccion',10000),
                         'busqueda_timeout_ms',jsonb_build_object('desarrollo',1000,'produccion',1000))),
    'Pipeline CA5: embeddings DINOv2 durable y búsqueda aislada.'
    from public.configuraciones c where c.id=v_pipeline4
  returning id into v_pipeline5;

  insert into antifraude.perfiles_ejecucion(
    clave,estado,configuracion_pipeline_id,configuracion_pesos_id,
    configuracion_umbrales_id,configuracion_bandas_id,calibracion_id,
    regla_agregacion,vigencia,aprobado_en,aprobacion_origen,notas)
  select 'perfil-2026-09-v5','borrador',v_pipeline5,
    p.configuracion_pesos_id,p.configuracion_umbrales_id,p.configuracion_bandas_id,
    p.calibracion_id,p.regla_agregacion,tstzrange(now(),null,'[)'),now(),'migracion',
    'Perfil CA5 con DINOv2 Base exacto, embeddings durables y ownership aislado.'
    from antifraude.perfiles_ejecucion p where p.id=v_perfil4
  returning id into v_perfil5;
  insert into antifraude.perfil_modelos(perfil_id,etapa,modelo_id)
  select v_perfil5,pm.etapa,pm.modelo_id
    from antifraude.perfil_modelos pm
    join public.modelos_ia m on m.id=pm.modelo_id
   where pm.perfil_id=v_perfil4 and m.clave <> 'embedding-dinov2-base';
  insert into antifraude.perfil_modelos(perfil_id,etapa,modelo_id)
  values (v_perfil5,'duplicados',v_modelo),(v_perfil5,'embeddings',v_modelo);
  if (select count(*) from antifraude.perfil_modelos where perfil_id=v_perfil5) <> 12 then
    raise exception 'perfil_sin_modelos: perfil-2026-09-v5';
  end if;
  if (select count(*) from antifraude.perfil_modelos where perfil_id=v_perfil5
      and modelo_id=v_modelo and etapa in ('duplicados','embeddings')) <> 2 then
    raise exception 'perfil_ca5_modelo_incompleto';
  end if;

  -- Only the verified current v4 rows are closed. No unrelated profile is
  -- reactivated or retired as a side effect of this activation.
  update antifraude.perfiles_ejecucion
     set estado='retirado',vigencia=tstzrange(lower(vigencia),now(),'[)')
   where id=v_perfil4 and estado='vigente';
  update antifraude.perfiles_ejecucion
     set estado='vigente',vigencia=tstzrange(coalesce(lower(vigencia),now()),null,'[)')
   where id=v_perfil5 and estado='borrador';
end $$;

create or replace function antifraude.perfil_vigente()
returns table (perfil_id uuid, clave text, calibrado boolean, pipeline jsonb,
  pesos jsonb, umbrales jsonb, bandas jsonb, regla_agregacion jsonb, modelos jsonb)
language sql stable security definer set search_path = '' as $$
  select p.id,p.clave,p.calibracion_id is not null,cp.valor,cw.valor,
    cu.valor || jsonb_build_object('senales',coalesce((select jsonb_object_agg(x.key,x.value || jsonb_build_object(
      'familia',sc.familia::text,'politica',antifraude.politica_senal_perfil(p.id,x.key)))
      from jsonb_each(cu.valor->'senales') x join antifraude.senales_catalogo sc on sc.clave=x.key),'{}'::jsonb)),
    cb.valor,p.regla_agregacion,coalesce((select jsonb_agg(jsonb_build_object(
      'etapa',pm.etapa::text,'modelo_id',pm.modelo_id::text,'clave',m.clave,'version',m.version,
      'productor_id',case when m.clave='hash-phash-imagehash' then 'duplicados_hashes'
                          when m.clave='embedding-dinov2-base-f9e44c8' and pm.etapa::text='embeddings' then 'dinov2_embeddings'
                          when m.clave='embedding-dinov2-base-f9e44c8' then 'dinov2_near_duplicates' else m.clave end,
      'senales_esperadas',case when m.clave='hash-phash-imagehash' then '["sha256_dup","phash_dup"]'::jsonb
        when m.clave='embedding-dinov2-base-f9e44c8' and pm.etapa::text='duplicados' then '["embedding_near_dup"]'::jsonb
        when m.clave='motor-reglas-pico-placa' then '["gps_en_ciudad","hora_vs_sol","exif_gps_desvio","clima_coherente","osm_coherente"]'::jsonb
        when m.clave='deteccion-objetos' then '["calidad_imagen"]'::jsonb else '[]'::jsonb end,
      'insumos',case when m.clave='embedding-dinov2-base-f9e44c8' and pm.etapa::text='embeddings' then '["original"]'::jsonb
        when m.clave in ('embedding-dinov2-base-f9e44c8','hash-phash-imagehash') and pm.etapa::text='duplicados' then '["near_duplicates"]'::jsonb
        when m.clave='motor-reglas-pico-placa' then '["metadatos","resultados_previos"]'::jsonb else '["original"]'::jsonb end,
      'timeout_ms',case when m.clave='hash-phash-imagehash' then 1000 else null end)
      order by pm.etapa::text,m.clave) from antifraude.perfil_modelos pm join public.modelos_ia m on m.id=pm.modelo_id where pm.perfil_id=p.id),'[]'::jsonb)
  from antifraude.perfiles_ejecucion p join public.configuraciones cp on cp.id=p.configuracion_pipeline_id
   join public.configuraciones cw on cw.id=p.configuracion_pesos_id join public.configuraciones cu on cu.id=p.configuracion_umbrales_id
   join public.configuraciones cb on cb.id=p.configuracion_bandas_id
  where p.estado='vigente' and p.vigencia @> now() and not public.app_es_anonimo() limit 1;
$$;

create or replace function antifraude.perfil_por_id(p_perfil_id uuid)
returns table (perfil_id uuid, clave text, calibrado boolean, pipeline jsonb,
  pesos jsonb, umbrales jsonb, bandas jsonb, regla_agregacion jsonb, modelos jsonb)
language sql stable security definer set search_path = '' as $$
  select * from antifraude.perfil_vigente() where false;
$$;

-- Keep historical lookup available while using the same projection as the
-- current profile; the explicit body is replaced below to avoid granting the
-- worker access to a profile different from the requested one.
drop function antifraude.perfil_por_id(uuid);
create function antifraude.perfil_por_id(p_perfil_id uuid)
returns table (perfil_id uuid, clave text, calibrado boolean, pipeline jsonb,
  pesos jsonb, umbrales jsonb, bandas jsonb, regla_agregacion jsonb, modelos jsonb)
language sql stable security definer set search_path = '' as $$
  select p.id,p.clave,p.calibracion_id is not null,cp.valor,cw.valor,
    cu.valor || jsonb_build_object('senales',coalesce((select jsonb_object_agg(x.key,x.value || jsonb_build_object('familia',sc.familia::text,'politica',antifraude.politica_senal_perfil(p.id,x.key))) from jsonb_each(cu.valor->'senales') x join antifraude.senales_catalogo sc on sc.clave=x.key),'{}'::jsonb)),
    cb.valor,p.regla_agregacion,coalesce((select jsonb_agg(jsonb_build_object('etapa',pm.etapa::text,'modelo_id',pm.modelo_id::text,'clave',m.clave,'version',m.version,'productor_id',case when m.clave='hash-phash-imagehash' then 'duplicados_hashes' when m.clave='embedding-dinov2-base-f9e44c8' and pm.etapa::text='embeddings' then 'dinov2_embeddings' when m.clave='embedding-dinov2-base-f9e44c8' then 'dinov2_near_duplicates' else m.clave end,'senales_esperadas',case when m.clave='hash-phash-imagehash' then '["sha256_dup","phash_dup"]'::jsonb when m.clave in ('embedding-dinov2-base','embedding-dinov2-base-f9e44c8') and pm.etapa::text='duplicados' then '["embedding_near_dup"]'::jsonb else '[]'::jsonb end,'insumos',case when m.clave='embedding-dinov2-base-f9e44c8' and pm.etapa::text='embeddings' then '["original"]'::jsonb when m.clave='embedding-dinov2-base-f9e44c8' and pm.etapa::text='duplicados' then '["near_duplicates"]'::jsonb when m.clave in ('embedding-dinov2-base','hash-phash-imagehash') and pm.etapa::text='duplicados' then '["original","vecinos"]'::jsonb else '["original"]'::jsonb end) order by pm.etapa::text,m.clave) from antifraude.perfil_modelos pm join public.modelos_ia m on m.id=pm.modelo_id where pm.perfil_id=p.id),'[]'::jsonb)
  from antifraude.perfiles_ejecucion p join public.configuraciones cp on cp.id=p.configuracion_pipeline_id join public.configuraciones cw on cw.id=p.configuracion_pesos_id join public.configuraciones cu on cu.id=p.configuracion_umbrales_id join public.configuraciones cb on cb.id=p.configuracion_bandas_id
  where p.id=p_perfil_id and p.estado in ('vigente','retirado') and (coalesce(nullif(current_setting('role',true),'none'),session_user)='qtpillo_worker' or public.app_es_validador());
$$;

revoke execute on function antifraude.perfil_por_id(uuid) from public,anon,authenticated;
grant execute on function antifraude.perfil_por_id(uuid) to authenticated,qtpillo_worker;
commit;

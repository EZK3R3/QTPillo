-- =============================================================================
-- QTPillo · migración forward 58 · identidad exacta y guard de activación CA5
-- =============================================================================
-- No reinterpreta ni repara 35/36.  Solo valida el estado ya publicado por
-- 51/52/56/57 y añade invariantes forward para futuras reaplicaciones.
begin;

do $$
declare
  v_parametros jsonb :=
    '{"dispositivo":"cpu","indice":"hnsw","m":16,"ef_construction":64,
      "resolucion_entrada":224,"preprocesamiento":{"rgb":true,"resize_lado_corto":256,
      "crop":224,"interpolacion":"bicubica","escala":0.00392156862745098,
      "mean":[0.485,0.456,0.406],"std":[0.229,0.224,0.225]},
      "pooling":"cls","dtype":"float32","normalizacion":"l2"}'::jsonb;
begin
  if (select count(*) from public.modelos_ia
      where clave='embedding-dinov2-base-f9e44c8') <> 1
     or (select count(*) from public.modelos_ia
      where clave='embedding-dinov2-base-f9e44c8'
        and nombre='facebook/dinov2-base'
        and proveedor='Meta'
        and tipo='embedding'::public.tipo_modelo
        and version='f9e44c814b77203eaa57a6bdbbd535f21ede1415'
        and dimension_embedding=768
        and licencia='Apache-2.0'
        and parametros=v_parametros) <> 1 then
    raise exception 'ca5_modelo_identidad_invalida';
  end if;
end $$;

-- The existing primary key is historical; this partial predicate documents and
-- enforces the CA5 identity namespace without changing any prior model row.
create unique index if not exists modelos_ia_ca5_identidad_uq
  on public.modelos_ia (clave)
  where clave='embedding-dinov2-base-f9e44c8';

create or replace function antifraude.validar_activacion_ca5()
returns void language plpgsql security definer set search_path = '' as $$
declare
  v_parametros jsonb :=
    '{"dispositivo":"cpu","indice":"hnsw","m":16,"ef_construction":64,
      "resolucion_entrada":224,"preprocesamiento":{"rgb":true,"resize_lado_corto":256,
      "crop":224,"interpolacion":"bicubica","escala":0.00392156862745098,
      "mean":[0.485,0.456,0.406],"std":[0.229,0.224,0.225]},
      "pooling":"cls","dtype":"float32","normalizacion":"l2"}'::jsonb;
  v_modelo uuid;
  v_pipeline uuid;
  v_perfil uuid;
begin
  select id into v_modelo from public.modelos_ia
   where clave='embedding-dinov2-base-f9e44c8'
     and nombre='facebook/dinov2-base' and proveedor='Meta'
     and tipo='embedding'::public.tipo_modelo
     and version='f9e44c814b77203eaa57a6bdbbd535f21ede1415'
     and dimension_embedding=768 and licencia='Apache-2.0'
     and parametros=v_parametros;
  select id into v_pipeline from public.configuraciones
   where clave='pipeline' and version=5 and vigente_hasta is null
     and valor->>'version'='v5'
     and valor->'embeddings'->'generacion_timeout_ms'->>'desarrollo'='30000'
     and valor->'embeddings'->'generacion_timeout_ms'->>'produccion'='10000'
     and valor->'embeddings'->'busqueda_timeout_ms'->>'desarrollo'='1000'
     and valor->'embeddings'->'busqueda_timeout_ms'->>'produccion'='1000';
  select id into v_perfil from antifraude.perfiles_ejecucion
   where clave='perfil-2026-09-v5' and estado='vigente' and vigencia @> now()
     and configuracion_pipeline_id=v_pipeline;
  if v_modelo is null or v_pipeline is null or v_perfil is null
     or (select count(*) from public.modelos_ia where clave='embedding-dinov2-base-f9e44c8') <> 1
     or (select count(*) from public.configuraciones where clave='pipeline' and version=5) <> 1
     or (select count(*) from antifraude.perfiles_ejecucion where clave='perfil-2026-09-v5') <> 1
     or (select count(*) from public.configuraciones where clave='pipeline' and version=4 and vigente_hasta is null) <> 0
     or (select count(*) from antifraude.perfiles_ejecucion where clave='perfil-2026-09-v4' and estado='vigente') <> 0
     or (select count(*) from antifraude.perfil_modelos where perfil_id=v_perfil) <> 12
     or (select count(*) from antifraude.perfil_modelos where perfil_id=v_perfil
         and modelo_id=v_modelo and etapa in ('duplicados','embeddings')) <> 2
     or (select count(*) from antifraude.perfil_modelos where perfil_id=v_perfil
         and etapa='duplicados' and modelo_id=v_modelo) <> 1
     or (select count(*) from antifraude.perfil_modelos where perfil_id=v_perfil
         and etapa='embeddings' and modelo_id=v_modelo) <> 1 then
    raise exception 'guardia_ca5_activacion_inconsistente';
  end if;
end $$;

revoke all on function antifraude.validar_activacion_ca5() from public, anon, authenticated;
commit;

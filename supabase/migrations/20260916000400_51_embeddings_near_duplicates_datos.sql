-- =============================================================================
-- QTPillo · migración 51 · CA5 embeddings y near-duplicates durables
-- Append-only: la búsqueda legacy permanece intacta.
-- =============================================================================
begin;

alter table public.reportes
  add column if not exists cliente_integracion_id uuid
    references public.clientes_integracion(id);
create index if not exists reportes_cliente_integracion_idx
  on public.reportes (cliente_integracion_id, creado_en desc)
  where cliente_integracion_id is not null;

alter table antifraude.evidencia_embeddings
  add column if not exists revision_modelo text;
update antifraude.evidencia_embeddings ee
   set revision_modelo = m.version
  from public.modelos_ia m
 where m.id = ee.modelo_id and ee.revision_modelo is null;
alter table antifraude.evidencia_embeddings
  alter column revision_modelo set not null;
alter table antifraude.evidencia_embeddings
  drop constraint if exists evidencia_embeddings_revision_no_vacia;
alter table antifraude.evidencia_embeddings
  add constraint evidencia_embeddings_revision_no_vacia
  check (length(btrim(revision_modelo)) between 1 and 200);

insert into public.modelos_ia
  (clave, nombre, proveedor, tipo, version, dimension_embedding, licencia, parametros)
values
  ('embedding-dinov2-base-f9e44c8', 'facebook/dinov2-base', 'Meta', 'embedding',
   'f9e44c814b77203eaa57a6bdbbd535f21ede1415', 768, 'Apache-2.0',
   '{"dispositivo":"cpu","indice":"hnsw","m":16,"ef_construction":64,
     "resolucion_entrada":224,"preprocesamiento":{"rgb":true,"resize_lado_corto":256,
     "crop":224,"interpolacion":"bicubica","escala":0.00392156862745098,
     "mean":[0.485,0.456,0.406],"std":[0.229,0.224,0.225]},
     "pooling":"cls","dtype":"float32","normalizacion":"l2"}'::jsonb)
 on conflict (clave) do nothing;

-- ON CONFLICT is only a race-safe insert primitive.  It is never a repair or
-- an identity match by key alone: a drifted row aborts the whole migration.
do $$
declare v_parametros jsonb :=
  '{"dispositivo":"cpu","indice":"hnsw","m":16,"ef_construction":64,
    "resolucion_entrada":224,"preprocesamiento":{"rgb":true,"resize_lado_corto":256,
    "crop":224,"interpolacion":"bicubica","escala":0.00392156862745098,
    "mean":[0.485,0.456,0.406],"std":[0.229,0.224,0.225]},
    "pooling":"cls","dtype":"float32","normalizacion":"l2"}'::jsonb;
begin
  if (select count(*) from public.modelos_ia
      where clave='embedding-dinov2-base-f9e44c8'
        and nombre='facebook/dinov2-base' and proveedor='Meta'
        and tipo='embedding'::public.tipo_modelo
        and version='f9e44c814b77203eaa57a6bdbbd535f21ede1415'
        and dimension_embedding=768 and licencia='Apache-2.0'
        and parametros=v_parametros) <> 1
     or (select count(*) from public.modelos_ia
         where clave='embedding-dinov2-base-f9e44c8') <> 1 then
    raise exception 'ca5_modelo_identidad_invalida';
  end if;
end $$;

create or replace function antifraude._ca5_modelo_perfil(
  p_modelo_id uuid, p_perfil_id uuid, p_revision text
) returns boolean language sql stable security definer set search_path = '' as $$
  select exists (
    select 1 from antifraude.perfil_modelos pm
    join public.modelos_ia m on m.id = pm.modelo_id
    where pm.perfil_id = p_perfil_id and pm.etapa = 'embeddings'
      and pm.modelo_id = p_modelo_id
      and m.clave = 'embedding-dinov2-base-f9e44c8'
      and m.version = p_revision and m.dimension_embedding = 768
  );
$$;

create or replace function antifraude._ca5_validar_contexto(
  p_evidencia_id uuid, p_modelo_id uuid, p_perfil_id uuid, p_revision text
) returns void language plpgsql stable security definer set search_path = '' as $$
declare
  v_evidencia_creado timestamptz;
  v_modelo_creado timestamptz;
  v_perfil_aprobado timestamptz;
begin
  if p_revision is null or length(btrim(p_revision)) = 0 then
    raise exception 'embedding_revision_invalida';
  end if;
  if not antifraude._ca5_modelo_perfil(p_modelo_id, p_perfil_id, p_revision) then
    raise exception 'embedding_modelo_perfil_invalido';
  end if;

  select e.creado_en, m.creado_en, p.aprobado_en
    into v_evidencia_creado, v_modelo_creado, v_perfil_aprobado
    from public.evidencias e
    cross join public.modelos_ia m
    cross join antifraude.perfiles_ejecucion p
   where e.id = p_evidencia_id
     and e.tipo = 'original'
     and e.derivada_de is null
     and m.id = p_modelo_id
     and p.id = p_perfil_id;
  if not found then
    raise exception 'evidencia_original_inexistente';
  end if;
  if v_modelo_creado is null or v_perfil_aprobado is null then
    raise exception 'embedding_activacion_invalida';
  end if;
  if v_evidencia_creado < greatest(v_modelo_creado, v_perfil_aprobado) then
    raise exception 'embedding_evidencia_preactivacion';
  end if;
end;
$$;

create or replace function antifraude.fijar_embedding_ca5(
  p_evidencia_id uuid, p_modelo_id uuid, p_perfil_id uuid,
  p_revision text, p_embedding extensions.vector(768)
) returns table (estado text, evidencia_id uuid, modelo_id uuid, revision_modelo text)
language plpgsql security definer set search_path = '' as $$
declare
  v_existente antifraude.evidencia_embeddings%rowtype;
begin
  perform antifraude._ca5_validar_contexto(
    p_evidencia_id, p_modelo_id, p_perfil_id, p_revision);
  select * into v_existente from antifraude.evidencia_embeddings
   where evidencia_id=p_evidencia_id and modelo_id=p_modelo_id;
  if found then
    if v_existente.revision_modelo <> p_revision or
       v_existente.embedding::text <> p_embedding::text then
      raise exception 'embedding_inmutable';
    end if;
    return query select 'reutilizado', p_evidencia_id, p_modelo_id, p_revision;
    return;
  end if;
  insert into antifraude.evidencia_embeddings(evidencia_id,modelo_id,revision_modelo,embedding)
  values (p_evidencia_id,p_modelo_id,p_revision,p_embedding);
  return query select 'insertado', p_evidencia_id, p_modelo_id, p_revision;
end;
$$;

create or replace function antifraude.obtener_embedding_ca5(
  p_evidencia_id uuid, p_modelo_id uuid, p_perfil_id uuid, p_revision text
) returns table (evidencia_id uuid, modelo_id uuid, revision_modelo text,
                embedding extensions.vector(768), creado_en timestamptz)
language plpgsql stable security definer set search_path = '' as $$
begin
  perform antifraude._ca5_validar_contexto(
    p_evidencia_id, p_modelo_id, p_perfil_id, p_revision);
  return query select ee.evidencia_id, ee.modelo_id, ee.revision_modelo,
                       ee.embedding, ee.creado_en
    from antifraude.evidencia_embeddings ee
   where ee.evidencia_id=p_evidencia_id and ee.modelo_id=p_modelo_id
     and ee.revision_modelo=p_revision;
end;
$$;

create or replace function antifraude.buscar_near_duplicates_ca5(
  p_evidencia_id uuid, p_modelo_id uuid, p_perfil_id uuid,
  p_revision text, p_limite integer
) returns table (evidencia_similar_id uuid, reporte_similar_id uuid,
                similitud real, modelo_id uuid, revision_modelo text, creado_en timestamptz)
language plpgsql stable security definer set search_path = '' as $$
declare
  origen record;
begin
  if p_limite not between 1 and 5 then raise exception 'near_duplicates_limite_invalido'; end if;
  perform antifraude._ca5_validar_contexto(
    p_evidencia_id, p_modelo_id, p_perfil_id, p_revision);
  select ee.embedding, e.reporte_id, e.creado_en, r.autor_id, r.cliente_integracion_id
    into origen
    from antifraude.evidencia_embeddings ee
    join public.evidencias e on e.id=ee.evidencia_id
    join public.reportes r on r.id=e.reporte_id
   where ee.evidencia_id=p_evidencia_id and ee.modelo_id=p_modelo_id
     and ee.revision_modelo=p_revision and e.tipo='original' and e.derivada_de is null;
  if not found then raise exception 'embedding_origen_inexistente'; end if;
  return query
  select ee.evidencia_id, e.reporte_id,
         (1 - (ee.embedding operator(extensions.<=>) origen.embedding))::real,
         ee.modelo_id, ee.revision_modelo, e.creado_en
    from antifraude.evidencia_embeddings ee
    join public.evidencias e on e.id=ee.evidencia_id
    join public.reportes r on r.id=e.reporte_id
   where ee.modelo_id=p_modelo_id and ee.revision_modelo=p_revision
     and e.tipo='original' and e.derivada_de is null
     and e.id <> p_evidencia_id and e.reporte_id <> origen.reporte_id
     and (e.creado_en,e.id) < (origen.creado_en,p_evidencia_id)
     and e.creado_en >= greatest((select creado_en from public.modelos_ia where id=p_modelo_id),
                                 (select aprobado_en from antifraude.perfiles_ejecucion where id=p_perfil_id))
     and ((origen.cliente_integracion_id is not null and
           r.cliente_integracion_id = origen.cliente_integracion_id)
       or (origen.cliente_integracion_id is null and r.cliente_integracion_id is null
           and r.autor_id = origen.autor_id))
   order by (ee.embedding operator(extensions.<=>) origen.embedding), e.creado_en desc, ee.evidencia_id
   limit p_limite;
end;
$$;

create or replace function public.marcar_analisis_incompleto_definitivo(
  p_analisis_id uuid, p_error_codigo text, p_error text
) returns void language plpgsql security definer set search_path = '' as $$
declare v_reporte uuid;
begin
  if p_error_codigo is null or p_error_codigo !~ '^[a-z][a-z0-9_]{2,79}$' then
    raise exception 'error_codigo_invalido';
  end if;
  select reporte_id into v_reporte from public.analisis
   where id=p_analisis_id and estado in ('pendiente','en_proceso');
  if not found then raise exception 'analisis_inexistente_o_cerrado'; end if;
  update public.analisis set estado='incompleto', finalizado_en=coalesce(finalizado_en,now()),
    error_codigo=p_error_codigo, error_ultimo=left(coalesce(p_error,''),2000), disponible_en=now()
   where id=p_analisis_id;
  update public.reportes set estado='error_analisis' where id=v_reporte;
end;
$$;

revoke all on function antifraude.fijar_embedding_ca5(uuid,uuid,uuid,text,extensions.vector) from public,anon,authenticated,service_role;
revoke all on function antifraude.obtener_embedding_ca5(uuid,uuid,uuid,text) from public,anon,authenticated,service_role;
revoke all on function antifraude.buscar_near_duplicates_ca5(uuid,uuid,uuid,text,integer) from public,anon,authenticated,service_role;
revoke all on function antifraude._ca5_modelo_perfil(uuid,uuid,text) from public,anon,authenticated,service_role;
revoke all on function antifraude._ca5_validar_contexto(uuid,uuid,uuid,text) from public,anon,authenticated,service_role;
revoke all on function public.marcar_analisis_incompleto_definitivo(uuid,text,text) from public,anon,authenticated,service_role;
grant execute on function antifraude.fijar_embedding_ca5(uuid,uuid,uuid,text,extensions.vector) to qtpillo_worker;
grant execute on function antifraude.obtener_embedding_ca5(uuid,uuid,uuid,text) to qtpillo_worker;
grant execute on function antifraude.buscar_near_duplicates_ca5(uuid,uuid,uuid,text,integer) to qtpillo_worker;
grant execute on function public.marcar_analisis_incompleto_definitivo(uuid,text,text) to qtpillo_worker;

commit;

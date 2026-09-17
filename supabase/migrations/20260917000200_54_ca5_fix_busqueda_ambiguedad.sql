-- =============================================================================
-- QTPillo · migración 54 · corrección forward de la búsqueda CA5
-- Califica timestamps para no colisionar con columnas de salida RETURNS TABLE.
-- No reescribe ni elimina checkpoints existentes.
-- =============================================================================
begin;

create or replace function antifraude.buscar_near_duplicates_ca5(
  p_evidencia_id uuid, p_modelo_id uuid, p_perfil_id uuid,
  p_revision text, p_limite integer
) returns table (evidencia_similar_id uuid, reporte_similar_id uuid,
                similitud real, modelo_id uuid, revision_modelo text, creado_en timestamptz)
language plpgsql stable security definer set search_path = '' as $$
declare
  origen record;
begin
  if p_limite not between 1 and 5 then
    raise exception 'near_duplicates_limite_invalido';
  end if;
  perform antifraude._ca5_validar_contexto(
    p_evidencia_id, p_modelo_id, p_perfil_id, p_revision);
  select ee.embedding, e.reporte_id, e.creado_en, r.autor_id, r.cliente_integracion_id
    into origen
    from antifraude.evidencia_embeddings ee
    join public.evidencias e on e.id = ee.evidencia_id
    join public.reportes r on r.id = e.reporte_id
   where ee.evidencia_id = p_evidencia_id
     and ee.modelo_id = p_modelo_id
     and ee.revision_modelo = p_revision
     and e.tipo = 'original'
     and e.derivada_de is null;
  if not found then
    raise exception 'embedding_origen_inexistente';
  end if;
  return query
  select ee.evidencia_id, e.reporte_id,
         (1 - (ee.embedding operator(extensions.<=>) origen.embedding))::real,
         ee.modelo_id, ee.revision_modelo, e.creado_en
    from antifraude.evidencia_embeddings ee
    join public.evidencias e on e.id = ee.evidencia_id
    join public.reportes r on r.id = e.reporte_id
   where ee.modelo_id = p_modelo_id
     and ee.revision_modelo = p_revision
     and e.tipo = 'original'
     and e.derivada_de is null
     and e.id <> p_evidencia_id
     and e.reporte_id <> origen.reporte_id
     and (e.creado_en, e.id) < (origen.creado_en, p_evidencia_id)
     and e.creado_en >= greatest(
       (select m2.creado_en from public.modelos_ia m2 where m2.id = p_modelo_id),
       (select p2.aprobado_en from antifraude.perfiles_ejecucion p2 where p2.id = p_perfil_id))
     and ((origen.cliente_integracion_id is not null
           and r.cliente_integracion_id = origen.cliente_integracion_id)
       or (origen.cliente_integracion_id is null
           and r.cliente_integracion_id is null
           and r.autor_id = origen.autor_id))
   order by (ee.embedding operator(extensions.<=>) origen.embedding),
            e.creado_en desc, ee.evidencia_id
   limit p_limite;
end;
$$;

revoke all on function antifraude.buscar_near_duplicates_ca5(uuid,uuid,uuid,text,integer)
  from public, anon, authenticated, service_role;
grant execute on function antifraude.buscar_near_duplicates_ca5(uuid,uuid,uuid,text,integer)
  to qtpillo_worker;

commit;

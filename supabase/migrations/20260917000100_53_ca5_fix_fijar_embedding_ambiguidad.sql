-- =============================================================================
-- QTPillo · migración 53 · corrección forward de la fijación CA5
-- Corrige la referencia ambigua de las columnas con nombre de salida RETURNS TABLE.
-- No reescribe ni elimina checkpoints existentes.
-- =============================================================================
begin;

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
  select ee.* into v_existente
    from antifraude.evidencia_embeddings ee
   where ee.evidencia_id = p_evidencia_id
     and ee.modelo_id = p_modelo_id;
  if found then
    if v_existente.revision_modelo <> p_revision or
       v_existente.embedding::text <> p_embedding::text then
      raise exception 'embedding_inmutable';
    end if;
    return query select 'reutilizado', p_evidencia_id, p_modelo_id, p_revision;
    return;
  end if;
  insert into antifraude.evidencia_embeddings(evidencia_id, modelo_id, revision_modelo, embedding)
  values (p_evidencia_id, p_modelo_id, p_revision, p_embedding);
  return query select 'insertado', p_evidencia_id, p_modelo_id, p_revision;
end;
$$;

revoke all on function antifraude.fijar_embedding_ca5(uuid,uuid,uuid,text,extensions.vector)
  from public, anon, authenticated, service_role;
grant execute on function antifraude.fijar_embedding_ca5(uuid,uuid,uuid,text,extensions.vector)
  to qtpillo_worker;

commit;

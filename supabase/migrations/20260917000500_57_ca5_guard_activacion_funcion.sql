-- =============================================================================
-- QTPillo · migración forward 57 · guardia consultable y rollback verificable
-- =============================================================================
begin;

create or replace function antifraude.validar_activacion_ca5()
returns void language plpgsql security definer set search_path = '' as $$
declare
  v_modelo uuid;
  v_pipeline uuid;
  v_perfil uuid;
begin
  select id into v_modelo from public.modelos_ia
   where clave='embedding-dinov2-base-f9e44c8';
  select id into v_pipeline from public.configuraciones
   where clave='pipeline' and version=5 and vigente_hasta is null;
  select id into v_perfil from antifraude.perfiles_ejecucion
   where clave='perfil-2026-09-v5' and estado='vigente' and vigencia @> now();
  if v_modelo is null or v_pipeline is null or v_perfil is null
     or (select count(*) from public.configuraciones where clave='pipeline' and version=5) <> 1
     or (select count(*) from antifraude.perfiles_ejecucion where clave='perfil-2026-09-v5') <> 1
     or (select count(*) from public.configuraciones where clave='pipeline' and version=4 and vigente_hasta is null) <> 0
     or (select count(*) from antifraude.perfiles_ejecucion where clave='perfil-2026-09-v4' and estado='vigente') <> 0
     or (select count(*) from antifraude.perfil_modelos where perfil_id=v_perfil) <> 12
     or (select count(*) from antifraude.perfil_modelos where perfil_id=v_perfil
         and modelo_id=v_modelo and etapa in ('duplicados','embeddings')) <> 2 then
    raise exception 'guardia_ca5_activacion_inconsistente';
  end if;
end $$;
revoke all on function antifraude.validar_activacion_ca5() from public, anon, authenticated;

select antifraude.validar_activacion_ca5();
commit;

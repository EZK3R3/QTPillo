-- QTPillo · lote 31 · ACL de funciones en Supabase alojado.
-- El DEFAULT global de PostgreSQL concede EXECUTE a PUBLIC; Supabase agrega
-- concesiones por esquema a anon/authenticated. REVOKE por esquema no cancela
-- el DEFAULT global, ni REVOKE a PUBLIC cancela concesiones directas.
-- No modificar extensiones ni los esquemas administrados auth/storage.
do $$
declare f record;
begin
  for f in
    select p.oid::regprocedure as firma
    from pg_proc p join pg_namespace n on n.oid = p.pronamespace
    where n.nspname in ('public', 'antifraude') and p.prokind = 'f'
      and not exists (select 1 from pg_depend d
        where d.classid = 'pg_proc'::regclass and d.objid = p.oid
          and d.deptype = 'e')
  loop
    execute format('revoke execute on function %s from public, anon, authenticated', f.firma);
  end loop;
end $$;

-- Lista explícita del contrato público existente (lotes 14, 18, 25 y 28).
grant execute on function public.custodia_hash_canonico(jsonb),
  public.custodia_payload_valido(jsonb), public.verificar_cadena(uuid),
  public.verificar_expediente(text), public.limites_captura()
  to anon, authenticated;
grant execute on function public.app_rol(), public.app_es_validador(),
  public.app_es_anonimo(), antifraude.perfil_vigente(), antifraude.perfil_por_id(uuid),
  public.registrar_acceso_evidencia(uuid,text),
  public.neurocnt_url_permitida(text,text,text),
  public.crear_reporte(uuid,jsonb,numeric,timestamptz,jsonb,public.tipo_vehiculo,
    text,uuid,text,text,jsonb,public.origen_captura,text,text)
  to authenticated;

-- Nuevas funciones requieren GRANT explícito. El rol de despliegue es postgres.
alter default privileges for role postgres revoke execute on functions from public, anon, authenticated;
alter default privileges for role postgres in schema public revoke execute on functions from public, anon, authenticated;
alter default privileges for role postgres in schema antifraude revoke execute on functions from public, anon, authenticated;

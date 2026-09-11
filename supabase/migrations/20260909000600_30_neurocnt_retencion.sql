-- Retencion NeuroCNT: conservar identidad, hashes y soportes institucionales;
-- eliminar snapshots y texto del caso al purgar el expediente.
begin;

alter table public.consultas_normativas add column if not exists anonimizado_en timestamptz;
alter table public.consultas_normativas add column if not exists entrada_hash text;
alter table public.consultas_normativas alter column entrada_canonica drop not null;
alter table public.consultas_normativas drop constraint if exists neurocnt_consulta_conservacion;
alter table public.consultas_normativas add constraint neurocnt_consulta_conservacion check (
 (anonimizado_en is null and entrada_canonica is not null)
 or (anonimizado_en is not null and entrada_canonica is null and terminos_busqueda='[anonimizado]'));

create or replace function public.neurocnt_es_anonimizacion(p_tabla text, p_anterior jsonb, p_nuevo jsonb)
returns boolean language plpgsql security definer set search_path='' as $$
declare v_reporte uuid; v_ejecucion uuid; v_campos text[]; v_rol text;
begin
 v_rol:=coalesce(nullif(current_setting('role',true),'none'),session_user::text);
 -- current_user seria siempre el owner dentro de SECURITY DEFINER.
 if v_rol is distinct from pg_get_userbyid((select relowner from pg_class where oid='public.reportes'::regclass)) then return false; end if;
 if p_tabla in ('extracciones_visuales','evaluaciones_normativas','consultas_normativas') then
  v_ejecucion:=(p_anterior->>'ejecucion_id')::uuid;
  if p_anterior->>'anonimizado_en' is not null or p_nuevo->>'anonimizado_en' is null
     or (p_nuevo->>'anonimizado_en')::timestamptz < transaction_timestamp()
     or (p_nuevo->>'anonimizado_en')::timestamptz > clock_timestamp()
     or p_nuevo->>'entrada_canonica' is not null then return false; end if;
  if p_tabla='consultas_normativas' then
   v_campos:=array['entrada_canonica','terminos_busqueda','anonimizado_en'];
   if p_nuevo->>'terminos_busqueda' is distinct from '[anonimizado]' then return false; end if;
  else
   v_campos:=array['entrada_canonica','respuesta_canonica','traza_id','anonimizado_en'];
   if p_nuevo->>'respuesta_canonica' is not null or p_nuevo->>'traza_id' is not null then return false; end if;
  end if;
 elsif p_tabla='hechos_evidencias' then
  select x.ejecucion_id into v_ejecucion from public.hechos_visuales h join public.extracciones_visuales x on x.id=h.extraccion_id where h.id=(p_anterior->>'hecho_id')::uuid;
  v_campos:=array['descripcion'];
  if p_nuevo->>'descripcion' is distinct from '[anonimizado]' then return false; end if;
 elsif p_tabla='clasificaciones' then
  if p_anterior->>'fuente' is distinct from 'neurocnt' then return false; end if;
  v_ejecucion:=(p_anterior->>'neurocnt_ejecucion_id')::uuid;
  v_campos:=array['razonamiento','detalle','respuesta_cruda','traza_id'];
  if p_nuevo->>'razonamiento' is distinct from '[anonimizado]' or p_nuevo->'detalle' is distinct from '{}'::jsonb
     or p_nuevo->>'respuesta_cruda' is not null or p_nuevo->>'traza_id' is not null then return false; end if;
 else return false;
 end if;
 if (p_anterior-v_campos) is distinct from (p_nuevo-v_campos) then return false; end if;
 select reporte_id into v_reporte from public.neurocnt_ejecuciones where id=v_ejecucion;
 return exists(select 1 from public.reportes where id=v_reporte and estado='purgado' and purgado_en is not null);
end $$;
revoke all on function public.neurocnt_es_anonimizacion(text,jsonb,jsonb) from public,anon,authenticated,qtpillo_worker,qtpillo_api,service_role;

create or replace function public.neurocnt_consulta_hash() returns trigger
language plpgsql security definer set search_path='' as $$
begin
 if tg_op='INSERT' then
  if new.anonimizado_en is not null then raise exception 'neurocnt_anonimizacion_prohibida'; end if;
  new.entrada_hash:=encode(extensions.digest(new.entrada_canonica::text,'sha256'),'hex');
 elsif new.entrada_hash is distinct from old.entrada_hash then
  raise exception 'neurocnt_hash_inmutable';
 end if;
 return new;
end $$;
revoke all on function public.neurocnt_consulta_hash() from public,anon,authenticated,qtpillo_worker,qtpillo_api,service_role;
drop trigger if exists trg_00_neurocnt_consulta_hash on public.consultas_normativas;
create trigger trg_00_neurocnt_consulta_hash before insert or update on public.consultas_normativas
for each row execute function public.neurocnt_consulta_hash();

create or replace function public.neurocnt_purgar_reporte() returns trigger
language plpgsql security definer set search_path='' as $$
begin
 if new.estado<>'purgado' or old.estado='purgado' then return new; end if;
 update public.extracciones_visuales x set entrada_canonica=null,respuesta_canonica=null,traza_id=null,anonimizado_en=clock_timestamp()
 from public.neurocnt_ejecuciones e where e.id=x.ejecucion_id and e.reporte_id=new.id and x.anonimizado_en is null;
 update public.evaluaciones_normativas x set entrada_canonica=null,respuesta_canonica=null,traza_id=null,anonimizado_en=clock_timestamp()
 from public.neurocnt_ejecuciones e where e.id=x.ejecucion_id and e.reporte_id=new.id and x.anonimizado_en is null;
 update public.consultas_normativas x set entrada_canonica=null,terminos_busqueda='[anonimizado]',anonimizado_en=clock_timestamp()
 from public.neurocnt_ejecuciones e where e.id=x.ejecucion_id and e.reporte_id=new.id and x.anonimizado_en is null;
 update public.hechos_evidencias s set descripcion='[anonimizado]'
 from public.hechos_visuales h join public.extracciones_visuales x on x.id=h.extraccion_id join public.neurocnt_ejecuciones e on e.id=x.ejecucion_id
 where s.hecho_id=h.id and e.reporte_id=new.id and s.descripcion<>'[anonimizado]';
 update public.clasificaciones set razonamiento='[anonimizado]',detalle='{}',respuesta_cruda=null,traza_id=null
 where reporte_id=new.id and fuente='neurocnt';
 if exists(select 1 from public.neurocnt_ejecuciones where reporte_id=new.id) then
  perform public.emitir_custodia(new.id,'retencion_datos_anonimizados','sistema',null,'reporte',new.id,
   jsonb_build_object('campos',jsonb_build_array('neurocnt_snapshots','neurocnt_trazas','neurocnt_textos'),'hashes_conservados',true));
 end if;
 return new;
end $$;
revoke all on function public.neurocnt_purgar_reporte() from public,anon,authenticated,qtpillo_worker,qtpillo_api,service_role;
drop trigger if exists trg_neurocnt_retencion on public.reportes;
create trigger trg_neurocnt_retencion after update of estado on public.reportes
for each row execute function public.neurocnt_purgar_reporte();
commit;

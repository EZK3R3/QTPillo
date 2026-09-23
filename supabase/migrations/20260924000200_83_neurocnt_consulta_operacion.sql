-- =============================================================================
-- QTPillo · lote 83 · allowlist normativa: selección habilitada y guardia de simulación
-- Fuente: Engram #6284 (CA-neurocnt-consulta, plan) · docs/arquitectura/neurocnt.md §6
-- Depende de: 28 (fuentes_normativas, neurocnt_llamada_guardia), 82 (simulada)
-- Idempotente: sí (create or replace, revoke/grant explícitos)
-- =============================================================================
-- Qué garantiza:
--   1. public.fuentes_normativas_habilitadas() es la única puerta de selección: devuelve
--      solo fuentes activas y verificadas, compatibles con jurisdicción y fecha, y excluye
--      las simuladas salvo petición explícita. La base sigue siendo la autoridad final en el
--      INSERT de la consulta.
--   2. Una fuente simulada solo origina consultas cuando qtpillo.entorno='desarrollo'; en
--      cualquier otro caso (GUC ausente o distinto) la guardia de llamada la rechaza
--      (fail-closed: la ausencia del GUC se trata como producción).
--   3. La función de selección es ejecutable solo por qtpillo_worker.
-- =============================================================================
begin;

-- -----------------------------------------------------------------------------
-- 1. Selección de la allowlist habilitada
-- -----------------------------------------------------------------------------
create or replace function public.fuentes_normativas_habilitadas(
  p_jurisdiccion     text,
  p_fecha            date,
  p_incluir_simuladas boolean default false)
returns setof public.fuentes_normativas
language sql
stable
security definer
set search_path = ''
as $$
  select f.*
    from public.fuentes_normativas f
   where f.activa
     and f.verificada
     and (coalesce(p_incluir_simuladas, false) or not f.simulada)
     and (f.jurisdiccion is null or p_jurisdiccion is null or f.jurisdiccion = p_jurisdiccion)
     and (p_fecha is null
          or ((f.vigente_desde is null or p_fecha >= f.vigente_desde)
              and (f.vigente_hasta is null or p_fecha <= f.vigente_hasta)))
   order by f.id
$$;

comment on function public.fuentes_normativas_habilitadas(text, date, boolean) is
  'QTPillo: fuentes normativas consultables (activa+verificada, jurisdicción/vigencia '
  'compatibles). Las simuladas quedan fuera salvo p_incluir_simuladas=true. Solo el worker '
  'la ejecuta; el INSERT de la consulta sigue validando la fuente como autoridad final.';

revoke all on function public.fuentes_normativas_habilitadas(text, date, boolean)
  from public, anon, authenticated, service_role, qtpillo_api, qtpillo_simulador;
grant execute on function public.fuentes_normativas_habilitadas(text, date, boolean)
  to qtpillo_worker;

-- -----------------------------------------------------------------------------
-- 2. Guardia de llamada con guardia de entorno para fuentes simuladas
--    Copia íntegra de la definición vigente (lote 28, única que define la función) con la
--    única adición del predicado de simulación en la rama INSERT de consultas_normativas.
-- -----------------------------------------------------------------------------
create or replace function public.neurocnt_llamada_guardia() returns trigger
language plpgsql security definer set search_path='' as $$
declare e uuid; f public.fuentes_normativas; m public.modelos_ia;
begin
 if tg_op='UPDATE' and public.neurocnt_es_anonimizacion(tg_table_name,to_jsonb(old),to_jsonb(new)) then return new; end if;
 if tg_op='DELETE' then raise exception 'neurocnt_llamada_inmutable'; end if;
 perform public.neurocnt_exigir_posesion(new.ejecucion_id);
 if tg_op='UPDATE' then
   if old.estado::text<>'en_proceso' then raise exception 'neurocnt_llamada_cerrada'; end if;
   if (to_jsonb(new)-array['estado','respuesta_canonica','traza_id','tokens_entrada','tokens_salida','costo_usd','error_codigo','finalizado_en','entrada_hash','respuesta_hash']) is distinct from (to_jsonb(old)-array['estado','respuesta_canonica','traza_id','tokens_entrada','tokens_salida','costo_usd','error_codigo','finalizado_en','entrada_hash','respuesta_hash']) then raise exception 'neurocnt_entrada_inmutable'; end if;
 else
   if new.estado::text<>'en_proceso' then raise exception 'neurocnt_llamada_inicio_invalido'; end if;
  new.creado_en:=clock_timestamp();
   new.intento:=(select intento from public.neurocnt_ejecuciones where id=new.ejecucion_id);
   if tg_table_name='consultas_normativas' then
     if new.entrada_canonica->>'ejecucion_id' is distinct from new.ejecucion_id::text or new.entrada_canonica->>'fuente_id' is distinct from new.fuente_id::text then raise exception 'neurocnt_consulta_identidad'; end if;
     if exists(select 1 from jsonb_array_elements(new.entrada_canonica->'hechos') v where not exists(select 1 from public.hechos_visuales hv join public.extracciones_visuales xx on xx.id=hv.extraccion_id where hv.id=(v->>'hecho_id')::uuid and xx.ejecucion_id=new.ejecucion_id and xx.estado='valida' and v=jsonb_build_object('hecho_id',hv.id,'clave',hv.clave,'catalogo_version',hv.catalogo_version,'valor',coalesce(to_jsonb(hv.valor_texto),to_jsonb(hv.valor_numero),to_jsonb(hv.valor_booleano),'null'),'indeterminado',hv.indeterminado,'confianza',hv.confianza))) then raise exception 'neurocnt_consulta_hecho_ajeno_o_alterado'; end if;
     if exists(select 1 from public.consultas_normativas where ejecucion_id=new.ejecucion_id and fuente_id=new.fuente_id and paso_clave=new.paso_clave and estado in ('completada','sin_resultados')) then raise exception 'neurocnt_paso_ya_confirmado'; end if;
     select * into f from public.fuentes_normativas where id=new.fuente_id for share;
     if not found or not f.activa or not f.verificada or not public.neurocnt_url_permitida(new.url_solicitada,f.dominio,f.url_base) then raise exception 'neurocnt_fuente_no_permitida'; end if;
     if f.simulada and current_setting('qtpillo.entorno',true) is distinct from 'desarrollo' then raise exception 'neurocnt_fuente_simulada_en_produccion'; end if;
     if f.jurisdiccion is not null and new.entrada_canonica->>'jurisdiccion' is not null and f.jurisdiccion<>new.entrada_canonica->>'jurisdiccion' then raise exception 'neurocnt_jurisdiccion_incompatible'; end if;
     if new.entrada_canonica->>'fecha' is not null and ((f.vigente_desde is not null and (new.entrada_canonica->>'fecha')::date<f.vigente_desde) or (f.vigente_hasta is not null and (new.entrada_canonica->>'fecha')::date>f.vigente_hasta)) then raise exception 'neurocnt_vigencia_incompatible'; end if;
   else
     if tg_table_name='extracciones_visuales' then
       if exists(select 1 from public.extracciones_visuales where ejecucion_id=new.ejecucion_id and paso_clave=new.paso_clave and estado='valida') then raise exception 'neurocnt_paso_ya_confirmado'; end if;
     else
       if exists(select 1 from public.evaluaciones_normativas where ejecucion_id=new.ejecucion_id and paso_clave=new.paso_clave and estado in ('con_candidatas','sin_coincidencias','datos_insuficientes')) then raise exception 'neurocnt_paso_ya_confirmado'; end if;
     end if;
     select * into m from public.modelos_ia where id=new.modelo_id for share;
     if not found or not m.activo or m.tipo::text<>(case when tg_table_name='extracciones_visuales' then 'vlm' else 'llm' end) or m.prompt_version is distinct from new.prompt_version then raise exception 'neurocnt_modelo_invalido'; end if;
     if new.anonimizado_en is not null then raise exception 'neurocnt_anonimizacion_prohibida'; end if;
   end if;
 end if;
 if new.estado::text='en_proceso' then new.finalizado_en:=null; else new.finalizado_en:=clock_timestamp(); end if;
 if tg_table_name<>'consultas_normativas' then
   new.entrada_hash:=encode(extensions.digest(new.entrada_canonica::text,'sha256'),'hex');
   new.respuesta_hash:=encode(extensions.digest(new.respuesta_canonica::text,'sha256'),'hex');
 end if;
 return new;
end $$;

comment on function public.neurocnt_llamada_guardia() is
  'QTPillo: guardia de las invocaciones NeuroCNT. En consultas_normativas exige identidad, '
  'hechos propios, paso no confirmado, fuente activa+verificada, alcance de URL, jurisdicción y '
  'vigencia; además, una fuente simulada solo se admite con qtpillo.entorno=desarrollo '
  '(fail-closed). No cambia ninguna otra rama.';

commit;

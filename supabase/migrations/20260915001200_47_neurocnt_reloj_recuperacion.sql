-- =============================================================================
-- QTPillo · lote 47 · reloj real en las columnas de hecho de NeuroCNT
-- Fuente: docs/arquitectura/neurocnt.md (fases, cierre atomico, consulta_resultados) ·
--         docs/desarrollo.md (las columnas de hecho las asigna la base)
-- Depende de: 28 (tablas NeuroCNT y neurocnt_hijo_guardia)
-- Idempotente: si (alter column set default, create or replace function)
-- =============================================================================
-- Que garantiza:
--   1. Toda columna de hecho de NeuroCNT lleva el instante real del hecho.
--      clock_timestamp() avanza dentro de la transaccion; now() se congela en su
--      inicio, asi que en una transaccion larga fecha el hecho antes de ocurrir.
--      Las guardias de M28 ya estampan cada creado_en con clock_timestamp(): el
--      default queda alineado para que ninguna de esas columnas pueda tomar el
--      reloj de transaccion. public.consulta_resultados.recuperado_en no pasa por
--      trigger, su default es la unica fuente del valor.
--   2. neurocnt_fecha_recuperacion_invalida compara instantes del mismo reloj.
--      Con now() de un lado y clock_timestamp() del otro rechazaba una
--      recuperacion correcta en cuanto la transaccion acumulaba mas de un
--      segundo de latencia real, que es lo normal contra un pooler remoto.
--   3. La guarda sigue exigiendo que la recuperacion no preceda a su consulta ni
--      se feche en un futuro que la base no alcanza. La tolerancia de 1 s pasa a
--      los dos extremos: su unico proposito restante es absorber la deriva entre
--      el reloj del worker (cuando entrega recuperado_en explicito) y el de la
--      base, y esa deriva es simetrica.
-- =============================================================================
begin;

-- Columnas de hecho de NeuroCNT: instante real, no inicio de transaccion.
alter table public.neurocnt_ejecuciones alter column creado_en set default clock_timestamp();
alter table public.extracciones_visuales alter column creado_en set default clock_timestamp();
alter table public.hechos_visuales alter column creado_en set default clock_timestamp();
alter table public.consultas_normativas alter column creado_en set default clock_timestamp();
alter table public.evaluaciones_normativas alter column creado_en set default clock_timestamp();
alter table public.consulta_resultados alter column recuperado_en set default clock_timestamp();

-- Identico a M28 salvo el extremo superior de la guarda de recuperado_en.
create or replace function public.neurocnt_hijo_guardia() returns trigger
language plpgsql security definer set search_path='' as $$
declare v_ejecucion uuid; v_padre uuid; v_estado text; v_extraccion uuid; v_eval uuid; v_otro uuid; cat public.hechos_catalogo; f public.fuentes_normativas; c public.clasificaciones;
begin
 if tg_op='UPDATE' and public.neurocnt_es_anonimizacion(tg_table_name,to_jsonb(old),to_jsonb(new)) then return new; end if;
 if tg_table_name='clasificaciones' and tg_op='UPDATE' then
  if old.fuente<>'neurocnt' then return new; end if;
 end if;
 if tg_op<>'INSERT' then raise exception 'neurocnt_resultado_inmutable'; end if;
 case tg_table_name
 when 'extraccion_evidencias','hechos_visuales' then v_extraccion:=new.extraccion_id;
 when 'hechos_evidencias' then select extraccion_id into v_extraccion from public.hechos_visuales where id=new.hecho_id;
 when 'consulta_resultados' then
   select q.ejecucion_id,q.estado::text into v_ejecucion,v_estado from public.consultas_normativas q where q.id=new.consulta_id for update;
 when 'evaluacion_hechos','evaluacion_consultas' then v_eval:=new.evaluacion_id;
 when 'clasificaciones' then
   if new.fuente<>'neurocnt' then return new; end if;
   v_eval:=new.evaluacion_normativa_id;
 when 'clasificacion_hechos','clasificacion_soportes_normativos' then
   select * into c from public.clasificaciones where id=new.clasificacion_id;
   if c.fuente is distinct from 'neurocnt'::public.fuente_clasificacion then raise exception 'neurocnt_candidata_requerida'; end if;
   v_eval:=c.evaluacion_normativa_id;
 end case;
 if v_extraccion is not null then select ejecucion_id,estado::text into v_ejecucion,v_estado from public.extracciones_visuales where id=v_extraccion for update; end if;
 if v_eval is not null then select ejecucion_id,estado::text into v_ejecucion,v_estado from public.evaluaciones_normativas where id=v_eval for update; end if;
 perform public.neurocnt_exigir_posesion(v_ejecucion);
 if v_estado is distinct from 'en_proceso' then raise exception 'neurocnt_padre_cerrado'; end if;
 case tg_table_name
 when 'extraccion_evidencias' then
   if not exists(select 1 from public.evidencias ev join public.neurocnt_ejecuciones e on e.reporte_id=ev.reporte_id where e.id=v_ejecucion and ev.id=new.evidencia_id and ev.tipo='redactada' and ev.purgado_en is null and ev.integridad_verificada_en is not null and ev.ancho_px>0 and ev.alto_px>0) then raise exception 'neurocnt_evidencia_no_procesable'; end if;
 when 'hechos_visuales' then
   select * into cat from public.hechos_catalogo where clave=new.clave and version=new.catalogo_version for share;
   if not found or not cat.activo then raise exception 'neurocnt_hecho_no_habilitado'; end if;
   if not new.indeterminado and ((cat.tipo_valor='texto' and new.valor_texto is null) or (cat.tipo_valor='numero' and new.valor_numero is null) or (cat.tipo_valor='booleano' and new.valor_booleano is null)) then raise exception 'neurocnt_tipo_hecho_invalido'; end if;
   if not new.indeterminado and cat.valores_permitidos is not null and not cat.valores_permitidos @> jsonb_build_array(coalesce(to_jsonb(new.valor_texto),to_jsonb(new.valor_numero),to_jsonb(new.valor_booleano))) then raise exception 'neurocnt_valor_hecho_invalido'; end if;
   if cat.cardinalidad='unico' and exists(select 1 from public.hechos_visuales where extraccion_id=new.extraccion_id and clave=new.clave) then raise exception 'neurocnt_hecho_duplicado'; end if;
   new.creado_en:=clock_timestamp();
 when 'hechos_evidencias' then
   if not exists(select 1 from public.extraccion_evidencias where extraccion_id=v_extraccion and evidencia_id=new.evidencia_id) then raise exception 'neurocnt_soporte_no_entregado'; end if;
 when 'consulta_resultados' then
   select s.* into f from public.fuentes_normativas s join public.consultas_normativas q on q.fuente_id=s.id where q.id=new.consulta_id;
   if not public.neurocnt_url_permitida(new.url_final,f.dominio,f.url_base) then raise exception 'neurocnt_url_final_no_permitida'; end if;
   if new.recuperado_en>clock_timestamp()+interval '1 second' or new.recuperado_en<(select creado_en from public.consultas_normativas where id=new.consulta_id)-interval '1 second' then raise exception 'neurocnt_fecha_recuperacion_invalida'; end if;
 when 'evaluacion_hechos' then
   if not exists(select 1 from public.hechos_visuales h join public.extracciones_visuales x on x.id=h.extraccion_id where h.id=new.hecho_id and x.ejecucion_id=v_ejecucion and x.estado='valida') then raise exception 'neurocnt_hecho_ajeno_o_invalido'; end if;
 when 'evaluacion_consultas' then
   if not exists(select 1 from public.consultas_normativas where id=new.consulta_id and ejecucion_id=v_ejecucion and estado in ('completada','sin_resultados')) then raise exception 'neurocnt_consulta_ajena_o_abierta'; end if;
 when 'clasificaciones' then
   if new.neurocnt_ejecucion_id is distinct from v_ejecucion or not exists(select 1 from public.evaluaciones_normativas where id=v_eval and modelo_id=new.modelo_id and prompt_version=new.prompt_version) then raise exception 'neurocnt_candidata_origen_invalido'; end if;
   if not exists(select 1 from public.infracciones where codigo=new.codigo_infraccion and vigente and verificado) or (new.literal is not null and not exists(select 1 from public.infraccion_literales where codigo_infraccion=new.codigo_infraccion and literal=new.literal and verificado)) then raise exception 'neurocnt_codigo_no_habilitado'; end if;
 when 'clasificacion_hechos' then
   if not exists(select 1 from public.evaluacion_hechos where evaluacion_id=v_eval and hecho_id=new.hecho_id) then raise exception 'neurocnt_hecho_no_entregado'; end if;
 when 'clasificacion_soportes_normativos' then
   if not exists(select 1 from public.evaluacion_consultas where evaluacion_id=v_eval and consulta_id=new.consulta_id) then raise exception 'neurocnt_fragmento_no_entregado'; end if;
 end case;
 return new;
end $$;
commit;

-- =============================================================================
-- QTPillo · lote 92 · NeuroCNT: toma por ejecución y cierre independiente
-- Fuente: docs/arquitectura/neurocnt.md (operación durable) ·
--         docs/arquitectura/decisiones.md (DA-56) ·
--         services/worker/src/qtpillo_worker/orquestacion/neurocnt.py
-- Depende de: 27 (public.estado_neurocnt_ejecucion), 28 (public.neurocnt_ejecuciones,
--             registrar_neurocnt, tomar_neurocnt, neurocnt_analisis_pendiente_guardia,
--             trg_neurocnt_analisis_guardia)
-- Idempotente: sí (create or replace function; revoke y grant se reaplican igual)
-- =============================================================================
-- Qué garantiza:
--   1. tomar_neurocnt_de(worker, ejecucion) reclama EXACTAMENTE la ejecución que la
--      corrida registró. La corrida del análisis A registra su subtrabajo con
--      registrar_neurocnt, que devuelve el id, y lo toma por ese id: nunca recibe el
--      trabajo más antiguo de la cola, que puede pertenecer a otro análisis, ni aplica
--      a A el desenlace de otro expediente. La semántica de la toma es la de
--      tomar_neurocnt: estados tomables pendiente | fallida_reintentable | en_proceso
--      con el lease de 10 minutos vencido, for update skip locked, cierre de las
--      llamadas abiertas del intento perdido, token nuevo, latido e intento + 1, y
--      cierre fallida_definitiva (intentos_agotados) cuando el presupuesto se agotó.
--      Sin fila tomable (otro worker la posee con lease vivo, ya está cerrada o la
--      bloquea otra transacción) devuelve cero filas y no modifica nada más.
--      tomar_neurocnt sigue siendo la toma global de recuperación operativa.
--   2. registrar_neurocnt identifica el trabajo por (analisis_id, reporte_id,
--      pipeline_version, version) y la clave idempotente. max_intentos es presupuesto
--      de operación, no identidad: repetir el registro con otro presupuesto devuelve la
--      ejecución existente con el presupuesto con que nació, en vez de
--      neurocnt_idempotencia_conflicto. Así un cambio de NEUROCNT_MAX_INTENTOS entre dos
--      intentos del mismo análisis no convierte el reintento en un fallo definitivo.
--   3. El análisis puede completarse cuando su subtrabajo NeuroCNT está en un estado
--      terminal: completada, completada_con_omisiones o fallida_definitiva. NeuroCNT es
--      una frontera opcional con estado y custodia propios (neurocnt_estado); su fallo
--      definitivo queda registrado en neurocnt_ejecuciones y no bloquea el cierre del
--      antifraude. Lo que la guardia sigue impidiendo es completar con un subtrabajo
--      vivo (pendiente, en_proceso o fallida_reintentable), porque su resultado aún
--      puede llegar y escribiría candidatas sobre un análisis ya cerrado; y sigue
--      fijando perfil y pipeline_version del análisis desde que existe el subtrabajo.
--
-- Grants: tomar_neurocnt_de es security definer con search_path vacío; solo
-- qtpillo_worker la ejecuta (revoke a public, anon, authenticated y qtpillo_api). Las
-- funciones redefinidas conservan sus privilegios del lote 28. Ninguna política cambia.
-- =============================================================================

-- -----------------------------------------------------------------------------
-- 1. Toma de una ejecución concreta
-- -----------------------------------------------------------------------------
create or replace function public.tomar_neurocnt_de(p_worker_id text, p_ejecucion_id uuid)
returns setof public.neurocnt_ejecuciones
language plpgsql security definer set search_path = '' as $$
declare e public.neurocnt_ejecuciones;
begin
 if p_worker_id is null or length(p_worker_id) not between 1 and 120 then raise exception 'neurocnt_worker_invalido'; end if;
 if p_ejecucion_id is null then raise exception 'neurocnt_ejecucion_invalida'; end if;
 select * into e from public.neurocnt_ejecuciones
  where id = p_ejecucion_id
    and (estado in ('pendiente','fallida_reintentable') or (estado = 'en_proceso' and latido_en < clock_timestamp() - interval '10 minutes'))
  for update skip locked;
 if not found then return; end if;
 -- Cerrar llamadas incompletas del intento perdido; las fases confirmadas sobreviven.
 if e.estado = 'en_proceso' then
   perform set_config('qtpillo.neurocnt_token', e.token::text, true);
   update public.neurocnt_ejecuciones set latido_en = clock_timestamp() where id = e.id;
   update public.extracciones_visuales set estado = 'fallida' where ejecucion_id = e.id and estado = 'en_proceso';
   update public.consultas_normativas set estado = 'fallida', error_codigo = 'lease_expirado' where ejecucion_id = e.id and estado = 'en_proceso';
   update public.evaluaciones_normativas set estado = 'fallida', respuesta_canonica = jsonb_build_object('schema_version','neurocnt_resultado_normativo.v1','estado','fallida','candidatas','[]'::jsonb,'omisiones','[]'::jsonb) where ejecucion_id = e.id and estado = 'en_proceso';
 end if;
 if e.intento >= e.max_intentos then
   update public.neurocnt_ejecuciones set estado = 'fallida_definitiva', finalizado_en = clock_timestamp(), error_codigo = 'intentos_agotados', token = null where id = e.id;
   return;
 end if;
 return query update public.neurocnt_ejecuciones
    set estado = 'en_proceso', intento = e.intento + 1, worker_id = p_worker_id, token = gen_random_uuid(),
        latido_en = clock_timestamp(), iniciado_en = coalesce(iniciado_en, clock_timestamp()),
        finalizado_en = null, error_codigo = null
  where id = e.id returning *;
end $$;

comment on function public.tomar_neurocnt_de(text, uuid) is
  'QTPillo: reclama la ejecución NeuroCNT indicada (la que registró la corrida) con la '
  'semántica de tomar_neurocnt: pendiente, fallida_reintentable o en_proceso con lease de '
  '10 minutos vencido; skip locked; token nuevo, latido e intento + 1; agotados los intentos '
  'la cierra fallida_definitiva. Cero filas si no es tomable. Solo qtpillo_worker.';

-- -----------------------------------------------------------------------------
-- 2. Registro idempotente: max_intentos no forma parte de la identidad
-- -----------------------------------------------------------------------------
create or replace function public.registrar_neurocnt(p_analisis_id uuid,p_reporte_id uuid,p_pipeline_version text,p_idempotency_key text,p_version smallint default 1,p_max_intentos smallint default 3)
returns uuid language plpgsql security definer set search_path = '' as $$
declare a public.analisis; e public.neurocnt_ejecuciones; v_pipeline text;
begin
 select * into a from public.analisis where id = p_analisis_id and reporte_id = p_reporte_id for update;
 if not found or a.perfil_ejecucion_id is null or a.estado <> 'en_proceso' then raise exception 'neurocnt_analisis_invalido'; end if;
 select c.valor->>'version' into v_pipeline from antifraude.perfiles_ejecucion p join public.configuraciones c on c.id = p.configuracion_pipeline_id where p.id = a.perfil_ejecucion_id;
 if p_pipeline_version is distinct from v_pipeline or a.pipeline_version is distinct from p_pipeline_version then raise exception 'neurocnt_pipeline_no_fijado'; end if;
 select * into e from public.neurocnt_ejecuciones where idempotency_key = p_idempotency_key;
 if found then
   -- La identidad del trabajo es análisis, reporte, pipeline y versión; el presupuesto
   -- de intentos es el del primer registro.
   if (e.analisis_id, e.reporte_id, e.pipeline_version, e.version) is distinct from (p_analisis_id, p_reporte_id, p_pipeline_version, p_version) then raise exception 'neurocnt_idempotencia_conflicto'; end if;
   return e.id;
 end if;
 insert into public.neurocnt_ejecuciones(analisis_id, reporte_id, perfil_ejecucion_id, pipeline_version, idempotency_key, version, max_intentos)
 values (p_analisis_id, p_reporte_id, a.perfil_ejecucion_id, p_pipeline_version, p_idempotency_key, p_version, p_max_intentos) returning id into e.id;
 return e.id;
end $$;

-- -----------------------------------------------------------------------------
-- 3. Guardia del análisis: bloquea solo un subtrabajo vivo
-- -----------------------------------------------------------------------------
create or replace function public.neurocnt_analisis_pendiente_guardia() returns trigger
language plpgsql security definer set search_path = '' as $$
begin
 if new.estado = 'completado' and exists (select 1 from public.neurocnt_ejecuciones where analisis_id = new.id and estado in ('pendiente','en_proceso','fallida_reintentable')) then raise exception 'neurocnt_analisis_subtrabajo_pendiente'; end if;
 if exists (select 1 from public.neurocnt_ejecuciones where analisis_id = new.id) and (new.perfil_ejecucion_id, new.pipeline_version) is distinct from (old.perfil_ejecucion_id, old.pipeline_version) then raise exception 'neurocnt_analisis_configuracion_fijada'; end if;
 return new;
end $$;

-- -----------------------------------------------------------------------------
-- 4. Privilegios
-- -----------------------------------------------------------------------------
revoke all on function public.tomar_neurocnt_de(text, uuid) from public, anon, authenticated, qtpillo_api;
grant execute on function public.tomar_neurocnt_de(text, uuid) to qtpillo_worker;

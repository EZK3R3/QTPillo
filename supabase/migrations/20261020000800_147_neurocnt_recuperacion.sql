-- =============================================================================
-- QTPillo · lote 147 · recuperación de NeuroCNT: cierre de leases vencidos y espera del análisis
-- Fuente: docs/arquitectura/neurocnt.md (operación durable) ·
--         docs/arquitectura/modelo-datos.md (§5.5 analisis y cola, §12 jobs) ·
--         docs/arquitectura/decisiones.md (DA-56 operación durable NeuroCNT, DA-82 cola con
--         posesión) · services/worker/src/qtpillo_worker/orquestacion/neurocnt.py
--         (_desenlace_no_tomada devuelve neurocnt_ejecucion_no_tomada)
-- Depende de: 08 (analisis, analisis_transicion_estado), 17 (patrón de jobs), 28
--             (neurocnt_ejecuciones, llamadas, hijos, neurocnt_validar_cierre diferido,
--             neurocnt_emitir_custodia, tomar_neurocnt), 42 (analisis.consumidor), 84 (motivo
--             de la consulta fallida), 92 (tomar_neurocnt_de), 125 (reintentar_analisis y
--             analisis_emitir_custodia vigentes)
-- Idempotente: sí (create or replace con las mismas firmas, revoke repetibles,
--              cron.unschedule antes de cron.schedule)
-- Forward-only: no cambia filas al aplicarse; el job cierra las ejecuciones que encuentra.
-- =============================================================================
-- Qué garantiza:
--   1. neurocnt_cerrar_llamadas_abiertas(ejecucion) cierra como fallida las llamadas abiertas de
--      un intento perdido dejando las filas que su cierre exige: una extracción recibe sus
--      extraccion_evidencias y una evaluación sus evaluacion_hechos y evaluacion_consultas desde
--      su propia entrada_canonica, como las inserta el worker al cerrar; la consulta queda con
--      motivo lease_expirado. Sin esas filas, neurocnt_validar_cierre rechaza el cierre al
--      confirmar (neurocnt_snapshot_evidencias, neurocnt_snapshot_hechos_entrada). Las llamadas
--      anonimizadas por la retención se cierran sin ellas. Nadie tiene EXECUTE: la llaman
--      tomar_neurocnt, tomar_neurocnt_de y recuperar_neurocnt_colgados con la posesión tomada.
--   2. tomar_neurocnt y tomar_neurocnt_de conservan su semántica (lease de 10 minutos, SKIP
--      LOCKED, token nuevo, intento + 1, fallida_definitiva con intentos_agotados) y cierran las
--      llamadas del intento perdido con esa función.
--   3. recuperar_neurocnt_colgados(), solo para pg_cron (job neurocnt_recuperar_colgados, cada 5
--      minutos), toma con FOR UPDATE SKIP LOCKED las ejecuciones en_proceso con el lease vencido
--      (latido_en de hace más de 10 minutos), cierra sus llamadas abiertas y las deja en
--      fallida_reintentable con error_codigo neurocnt_lease_expirado si les quedan intentos y su
--      análisis puede retomarlas (pendiente o en_proceso, consumidor worker), o en
--      fallida_definitiva con el mismo código si no. Cierra además como fallida_definitiva
--      (neurocnt_analisis_cerrado) las ejecuciones pendiente o fallida_reintentable cuyo análisis
--      ya no puede retomarlas: cerrado, o reservado para el simulador, que no ejecuta NeuroCNT.
--      Bloquea el análisis con FOR SHARE SKIP LOCKED; uno ocupado se revisa en la pasada
--      siguiente. Una ejecución que no se deja cerrar no detiene a las demás: el cierre se valida
--      dentro de su propio bloque y queda un WARNING. Cada cambio de estado lo registra
--      neurocnt_emitir_custodia (neurocnt_estado). Devuelve cuántas cerró.
--   4. reintentar_analisis con p_error_codigo = neurocnt_ejecucion_no_tomada y un subtrabajo
--      NeuroCNT vivo de la corrida (pendiente, en_proceso o fallida_reintentable) espera al
--      vencimiento del lease: disponible_en = máx(latido_en del subtrabajo en_proceso + 10 min,
--      ahora) + 30 s. El primero de una racha no consume el intento (la corrida vuelve a
--      pendiente con intento − 1); uno seguido del mismo código sí lo consume y agota la
--      corrida como cualquier reintento. Cualquier otro código conserva el backoff de 120 s y
--      240 s. La firma, los privilegios y la comprobación de posesión no cambian.
--   5. La custodia distingue la espera: analisis_reintentado lleva resultado = pospuesto cuando la
--      corrida vuelve a pendiente desde fallido o incompleto con el intento restituido.
-- =============================================================================
begin;
-- Un candado ocupado (analisis, neurocnt_ejecuciones) aborta la migración en 10 s en lugar de
-- dejarla esperando detrás del tráfico de producción.
set local lock_timeout = '10s';

-- -----------------------------------------------------------------------------
-- 1. Cierre de las llamadas abiertas de un intento perdido
-- -----------------------------------------------------------------------------
-- Precondición: quien llama bloqueó la ejecución, fijó qtpillo.neurocnt_token con su token y
-- renovó latido_en; las guardias de llamadas e hijos exigen esa posesión. Las filas hijas se
-- insertan mientras la llamada sigue en_proceso (la guardia de hijos lo exige) y antes de
-- cambiar su estado.
create or replace function public.neurocnt_cerrar_llamadas_abiertas(p_ejecucion_id uuid)
returns void
language plpgsql
security invoker
set search_path = ''
as $$
begin
  insert into public.extraccion_evidencias (extraccion_id, evidencia_id, orden)
  select x.id, (v->>'evidencia_id')::uuid, (v->>'orden')::smallint
    from public.extracciones_visuales x
   cross join lateral jsonb_array_elements(coalesce(x.entrada_canonica->'evidencias', '[]'::jsonb)) v
   where x.ejecucion_id = p_ejecucion_id
     and x.estado = 'en_proceso'
     and x.anonimizado_en is null
  on conflict do nothing;
  update public.extracciones_visuales
     set estado = 'fallida'
   where ejecucion_id = p_ejecucion_id and estado = 'en_proceso';

  update public.consultas_normativas
     set estado = 'fallida', error_codigo = 'lease_expirado'
   where ejecucion_id = p_ejecucion_id and estado = 'en_proceso';

  insert into public.evaluacion_hechos (evaluacion_id, hecho_id)
  select ev.id, (v->>'hecho_id')::uuid
    from public.evaluaciones_normativas ev
   cross join lateral jsonb_array_elements(coalesce(ev.entrada_canonica #> '{caso,hechos}', '[]'::jsonb)) v
   where ev.ejecucion_id = p_ejecucion_id
     and ev.estado = 'en_proceso'
     and ev.anonimizado_en is null
  on conflict do nothing;
  insert into public.evaluacion_consultas (evaluacion_id, consulta_id)
  select ev.id, (v->>'consulta_id')::uuid
    from public.evaluaciones_normativas ev
   cross join lateral jsonb_array_elements(coalesce(ev.entrada_canonica->'consultas', '[]'::jsonb)) v
   where ev.ejecucion_id = p_ejecucion_id
     and ev.estado = 'en_proceso'
     and ev.anonimizado_en is null
  on conflict do nothing;
  update public.evaluaciones_normativas
     set estado = 'fallida',
         respuesta_canonica = jsonb_build_object('schema_version', 'neurocnt_resultado_normativo.v1',
                                                 'estado', 'fallida', 'candidatas', '[]'::jsonb,
                                                 'omisiones', '[]'::jsonb)
   where ejecucion_id = p_ejecucion_id and estado = 'en_proceso';
end;
$$;

comment on function public.neurocnt_cerrar_llamadas_abiertas(uuid) is
  'QTPillo: cierra como fallida las llamadas en_proceso de una ejecución NeuroCNT cuyo intento se '
  'perdió, con las filas que su cierre exige tomadas de su entrada_canonica (extraccion_evidencias; '
  'evaluacion_hechos y evaluacion_consultas); la consulta queda con lease_expirado. Exige la '
  'posesión fijada por quien llama. Sin EXECUTE para ningún rol: la usan tomar_neurocnt, '
  'tomar_neurocnt_de y recuperar_neurocnt_colgados.';

-- -----------------------------------------------------------------------------
-- 2. Tomas con el cierre completo del intento perdido
-- -----------------------------------------------------------------------------
create or replace function public.tomar_neurocnt(p_worker_id text) returns setof public.neurocnt_ejecuciones
language plpgsql security definer set search_path = '' as $$
declare e public.neurocnt_ejecuciones;
begin
 if p_worker_id is null or length(p_worker_id) not between 1 and 120 then raise exception 'neurocnt_worker_invalido'; end if;
 for e in select * from public.neurocnt_ejecuciones
 where estado in ('pendiente','fallida_reintentable') or (estado = 'en_proceso' and latido_en < clock_timestamp() - interval '10 minutes')
 order by creado_en for update skip locked loop
   -- Cerrar las llamadas incompletas del intento perdido; las fases confirmadas sobreviven.
   if e.estado = 'en_proceso' then
     perform set_config('qtpillo.neurocnt_token', e.token::text, true);
     update public.neurocnt_ejecuciones set latido_en = clock_timestamp() where id = e.id;
     perform public.neurocnt_cerrar_llamadas_abiertas(e.id);
   end if;
   if e.intento >= e.max_intentos then
     update public.neurocnt_ejecuciones set estado = 'fallida_definitiva', finalizado_en = clock_timestamp(), error_codigo = 'intentos_agotados', token = null where id = e.id;
     continue;
   end if;
   return query update public.neurocnt_ejecuciones
      set estado = 'en_proceso', intento = e.intento + 1, worker_id = p_worker_id, token = gen_random_uuid(),
          latido_en = clock_timestamp(), iniciado_en = coalesce(iniciado_en, clock_timestamp()),
          finalizado_en = null, error_codigo = null
    where id = e.id returning *;
   return;
 end loop;
end $$;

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
 -- Cerrar las llamadas incompletas del intento perdido; las fases confirmadas sobreviven.
 if e.estado = 'en_proceso' then
   perform set_config('qtpillo.neurocnt_token', e.token::text, true);
   update public.neurocnt_ejecuciones set latido_en = clock_timestamp() where id = e.id;
   perform public.neurocnt_cerrar_llamadas_abiertas(e.id);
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

comment on function public.tomar_neurocnt(text) is
  'QTPillo: reclama la ejecución NeuroCNT tomable más antigua (pendiente, fallida_reintentable o '
  'en_proceso con lease de 10 minutos vencido) con skip locked; cierra las llamadas del intento '
  'perdido con neurocnt_cerrar_llamadas_abiertas; token nuevo, latido e intento + 1; agotados los '
  'intentos la cierra fallida_definitiva. Recuperación operativa del CLI. Solo qtpillo_worker.';
comment on function public.tomar_neurocnt_de(text, uuid) is
  'QTPillo: reclama la ejecución NeuroCNT indicada (la que registró la corrida) con la '
  'semántica de tomar_neurocnt: pendiente, fallida_reintentable o en_proceso con lease de '
  '10 minutos vencido; skip locked; cierra las llamadas del intento perdido con '
  'neurocnt_cerrar_llamadas_abiertas; token nuevo, latido e intento + 1; agotados los intentos '
  'la cierra fallida_definitiva. Cero filas si no es tomable. Solo qtpillo_worker.';

-- -----------------------------------------------------------------------------
-- 3. Recuperación de ejecuciones colgadas (pg_cron)
-- -----------------------------------------------------------------------------
create or replace function public.recuperar_neurocnt_colgados()
returns integer
language plpgsql
security definer
set search_path = ''
set lock_timeout = '5s'
as $$
declare
  r          record;
  v_padre    record;
  v_retomable boolean;
  v_estado   public.estado_neurocnt_ejecucion;
  v_codigo   text;
  v_n        integer := 0;
begin
  -- FOR UPDATE SKIP LOCKED: una ejecución que su worker está latiendo o cerrando en este
  -- instante se salta; el lease se vuelve a evaluar sobre la versión bloqueada de la fila.
  for r in
    select e.id, e.analisis_id, e.estado, e.intento, e.max_intentos, e.token
      from public.neurocnt_ejecuciones e
     where (e.estado = 'en_proceso' and e.latido_en < clock_timestamp() - interval '10 minutes')
        or (e.estado in ('pendiente', 'fallida_reintentable')
            and not exists (select 1
                              from public.analisis a
                             where a.id = e.analisis_id
                               and a.estado in ('pendiente', 'en_proceso')
                               and a.consumidor = 'worker'))
     order by e.creado_en
       for update of e skip locked
  loop
    begin
      -- El análisis decide si la ejecución puede retomarse; uno ocupado se revisa en la
      -- pasada siguiente.
      select a.estado, a.consumidor into v_padre
        from public.analisis a
       where a.id = r.analisis_id
         for share skip locked;
      if not found then
        continue;
      end if;
      v_retomable := v_padre.estado in ('pendiente', 'en_proceso') and v_padre.consumidor = 'worker';

      if r.estado = 'en_proceso' then
        perform set_config('qtpillo.neurocnt_token', r.token::text, true);
        update public.neurocnt_ejecuciones set latido_en = clock_timestamp() where id = r.id;
        -- El cierre de cada llamada se valida aquí y no al confirmar el job: una ejecución que no
        -- se deja cerrar revierte solo su bloque.
        set constraints public.trg_extracciones_cierre, public.trg_consultas_cierre,
                        public.trg_evaluaciones_cierre immediate;
        perform public.neurocnt_cerrar_llamadas_abiertas(r.id);
        set constraints public.trg_extracciones_cierre, public.trg_consultas_cierre,
                        public.trg_evaluaciones_cierre deferred;
        v_estado := case when v_retomable and r.intento < r.max_intentos
                         then 'fallida_reintentable'::public.estado_neurocnt_ejecucion
                         else 'fallida_definitiva'::public.estado_neurocnt_ejecucion end;
        v_codigo := 'neurocnt_lease_expirado';
      elsif not v_retomable then
        v_estado := 'fallida_definitiva';
        v_codigo := 'neurocnt_analisis_cerrado';
      else
        continue;
      end if;

      update public.neurocnt_ejecuciones
         set estado = v_estado,
             finalizado_en = clock_timestamp(),
             error_codigo = v_codigo,
             token = null
       where id = r.id;
      perform set_config('qtpillo.neurocnt_token', '', true);
      v_n := v_n + 1;
    exception when others then
      -- Una ejecución que no se deja cerrar no debe bloquear a las demás; el job vuelve a
      -- pasar en 5 minutos.
      raise warning 'recuperar_neurocnt_colgados: no se pudo cerrar %: %', r.id, sqlerrm;
    end;
  end loop;
  return v_n;
end;
$$;

comment on function public.recuperar_neurocnt_colgados() is
  'QTPillo: job neurocnt_recuperar_colgados. Cierra las ejecuciones NeuroCNT en_proceso con el '
  'lease de 10 minutos vencido (llamadas abiertas fallidas; fallida_reintentable o '
  'fallida_definitiva con neurocnt_lease_expirado según intentos y análisis) y las pendiente o '
  'fallida_reintentable cuyo análisis ya no puede retomarlas (fallida_definitiva, '
  'neurocnt_analisis_cerrado). FOR UPDATE SKIP LOCKED; devuelve cuántas cerró. Solo pg_cron.';

-- -----------------------------------------------------------------------------
-- 4. reintentar_analisis: espera al lease de un subtrabajo NeuroCNT vivo
-- -----------------------------------------------------------------------------
create or replace function public.reintentar_analisis(
  p_analisis_id  uuid,
  p_error_codigo text,
  p_error        text,
  p_incompleto   boolean default false,
  p_worker_id    text    default null,
  p_intento      integer default null)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  a              public.analisis%rowtype;
  v_subtrabajo   boolean := false;
  v_latido       timestamptz;
  v_espera_hasta timestamptz;
begin
  if p_error_codigo is null or p_error_codigo !~ '^[a-z][a-z0-9_]{2,60}$' then
    raise exception 'error_codigo_invalido: se espera un código snake_case, no %',
      coalesce(p_error_codigo, 'null');
  end if;

  select * into a from public.analisis x where x.id = p_analisis_id for update;
  perform public.analisis_exigir_posesion(a, p_worker_id, p_intento);
  if a.id is null then
    raise exception 'analisis_inexistente: %', p_analisis_id;
  end if;
  if a.estado <> 'en_proceso' then
    raise exception 'analisis_no_en_proceso: solo se reintenta una corrida en_proceso, '
                    'y % esta en %', p_analisis_id, a.estado;
  end if;

  -- La corrida no pudo tomar su subtrabajo NeuroCNT: otro intento lo posee con el lease vigente
  -- (o lo bloqueaba otra transacción). Retomarlo antes de que venza solo vuelve a fallar; la
  -- corrida espera al vencimiento (lease de 10 minutos de neurocnt_exigir_posesion) y 30 s más.
  if p_error_codigo = 'neurocnt_ejecucion_no_tomada' then
    select count(*) > 0, max(e.latido_en) filter (where e.estado = 'en_proceso')
      into v_subtrabajo, v_latido
      from public.neurocnt_ejecuciones e
     where e.analisis_id = p_analisis_id
       and e.estado in ('pendiente', 'en_proceso', 'fallida_reintentable');
    if v_subtrabajo then
      v_espera_hasta := greatest(coalesce(v_latido + interval '10 minutes', now()), now())
                        + interval '30 seconds';
    end if;
  end if;

  -- 1) El desenlace de este intento queda registrado (y emitido en la cadena por el
  --    trigger analisis_emitir_custodia como analisis_fallido).
  update public.analisis x
     set estado       = case when p_incompleto then 'incompleto'::public.estado_analisis
                             else 'fallido'::public.estado_analisis end,
         error_codigo = p_error_codigo,
         error_ultimo = left(coalesce(p_error, ''), 2000)
   where x.id = p_analisis_id;

  -- 2) Espera sin consumir el intento: el primer neurocnt_ejecucion_no_tomada de una racha con
  --    el subtrabajo vivo. Uno seguido del mismo código (error_codigo del intento anterior) ya
  --    consume, así que una posesión que no vence nunca agota la corrida igual que cualquier
  --    otro fallo. La custodia lo registra como analisis_reintentado con resultado = pospuesto.
  if v_subtrabajo and a.error_codigo is distinct from 'neurocnt_ejecucion_no_tomada' then
    update public.analisis x
       set estado        = 'pendiente',
           intento       = greatest(a.intento - 1, 0),
           disponible_en = v_espera_hasta
     where x.id = p_analisis_id;
    return;
  end if;

  -- 3) ¿Quedan intentos? intento ya cuenta el que acaba de fallar.
  if a.intento < a.max_intentos then
    -- 120 s tras el primero, 240 s tras el segundo; el tercero agota max_intentos = 3 y el
    -- reporte pasa a error_analisis. Con un subtrabajo NeuroCNT vivo, nunca antes de que venza
    -- su lease.
    update public.analisis x
       set estado        = 'pendiente',
           disponible_en = greatest(now() + make_interval(secs => 60 * power(2, a.intento)),
                                    v_espera_hasta)
     where x.id = p_analisis_id;
  else
    -- Agotados los intentos: el reporte queda esperando intervención humana, que se
    -- hace insertando decisiones(accion='devolver'), no tocando reportes.estado.
    update public.reportes r
       set estado = 'error_analisis'
     where r.id = a.reporte_id;
  end if;
end;
$$;

comment on function public.reintentar_analisis(uuid, text, text, boolean, text, integer) is
  'QTPillo: registra el fallo (o incompleto) del intento en curso y la devuelve a pendiente con '
  'backoff exponencial, o deja el reporte en error_analisis al agotar max_intentos. Con '
  'neurocnt_ejecucion_no_tomada y un subtrabajo NeuroCNT vivo espera al vencimiento de su lease '
  '(+30 s); el primero de una racha no consume el intento (resultado = pospuesto en la custodia). '
  'Con p_worker_id y p_intento exige la posesión (analisis_posesion_perdida).';

-- -----------------------------------------------------------------------------
-- 5. Custodia del análisis: la espera se distingue del reintento
-- -----------------------------------------------------------------------------
create or replace function public.analisis_emitir_custodia()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_accion  public.accion_custodia;
  v_payload jsonb;
begin
  if new.estado is distinct from old.estado then
    v_accion := case new.estado
      when 'en_proceso'  then 'analisis_iniciado'::public.accion_custodia
      when 'completado'  then 'analisis_completado'::public.accion_custodia
      when 'fallido'     then 'analisis_fallido'::public.accion_custodia
      when 'incompleto'  then 'analisis_fallido'::public.accion_custodia
      when 'pendiente'   then 'analisis_reintentado'::public.accion_custodia
      else null
    end;
    if v_accion is not null then
      v_payload := jsonb_build_object('version', new.version, 'intento', new.intento,
                                      'error_codigo', coalesce(new.error_codigo, ''));
      -- incompleto y fallido comparten el hecho encadenable; el payload los distingue.
      if new.estado = 'incompleto' then
        v_payload := v_payload || jsonb_build_object('resultado', 'incompleto');
      end if;
      -- Una corrida en_proceso que vuelve a pendiente la liberó su worker.
      if new.estado = 'pendiente' and old.estado = 'en_proceso' then
        v_payload := v_payload || jsonb_build_object('resultado', 'liberado');
      end if;
      -- Una corrida que vuelve a pendiente con el intento restituido espera a su subtrabajo
      -- NeuroCNT (reintentar_analisis): el intento fallido no cuenta.
      if new.estado = 'pendiente' and old.estado in ('fallido', 'incompleto')
         and new.intento < old.intento then
        v_payload := v_payload || jsonb_build_object('resultado', 'pospuesto');
      end if;
      perform public.emitir_custodia(
        new.reporte_id, v_accion, 'sistema', null, 'analisis', new.id, v_payload);
    end if;
  end if;
  return null;
end;
$$;

-- -----------------------------------------------------------------------------
-- 6. Privilegios: el cierre y la recuperación no son de ningún rol de aplicación
-- -----------------------------------------------------------------------------
-- tomar_neurocnt, tomar_neurocnt_de, reintentar_analisis y analisis_emitir_custodia conservan
-- sus privilegios (create or replace con la misma firma).
revoke all on function public.neurocnt_cerrar_llamadas_abiertas(uuid)
  from public, anon, authenticated, service_role, qtpillo_api, qtpillo_worker, qtpillo_simulador;
revoke all on function public.recuperar_neurocnt_colgados()
  from public, anon, authenticated, service_role, qtpillo_api, qtpillo_worker, qtpillo_simulador;

-- -----------------------------------------------------------------------------
-- 7. Job (corre como postgres; horario de pg_cron en UTC)
-- -----------------------------------------------------------------------------
do $$
declare
  j record;
begin
  for j in
    select * from (values
      ('neurocnt_recuperar_colgados', '*/5 * * * *', 'select public.recuperar_neurocnt_colgados();')
    ) as v(nombre, horario, sentencia)
  loop
    -- Idempotencia: desprogramar antes de programar evita duplicados al reaplicar.
    if exists (select 1 from cron.job c where c.jobname = j.nombre) then
      perform cron.unschedule(j.nombre);
    end if;
    perform cron.schedule(j.nombre, j.horario, j.sentencia);
  end loop;
end
$$;

commit;

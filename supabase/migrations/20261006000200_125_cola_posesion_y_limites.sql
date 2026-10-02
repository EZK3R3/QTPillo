-- =============================================================================
-- QTPillo · lote 125 · cola con posesión de la corrida, límites por rol y escala
-- Fuente: docs/arquitectura/modelo-datos.md (§5.5 analisis y cola, §9 retención y jobs) ·
--         docs/arquitectura/guia-estados.md (máquina de estados de analisis) ·
--         docs/arquitectura/decisiones.md (DA-82 cola con posesión y liberación ordenada)
-- Depende de: 08 (analisis, analisis_transicion_estado, analisis_emitir_custodia),
--             16 (tomar_analisis, latir_analisis, reintentar_analisis,
--             marcar_analisis_incompleto, recuperar_analisis_colgados), 25 (roles
--             qtpillo_worker y qtpillo_api), 42 (qtpillo_simulador y las variantes
--             _simulado), 55 (marcar_analisis_incompleto_definitivo), 96 (ejecutar_retencion),
--             101 (completar_analisis), 124 (purgar_huerfanos_storage)
-- Idempotente: sí (drop function if exists de las firmas anteriores + create or replace con
--              la firma nueva, revoke y grant repetibles, create index if not exists,
--              alter role set repetible)
-- =============================================================================
-- Qué garantiza:
--   1. Una corrida en_proceso pertenece al worker que la tomó en ese intento (worker_id e
--      intento de la fila, que fija tomar_analisis). latir_analisis, completar_analisis,
--      reintentar_analisis, marcar_analisis_incompleto y
--      marcar_analisis_incompleto_definitivo reciben p_worker_id y p_intento opcionales:
--      si se pasan y la fila ya no es en_proceso de ese worker en ese intento, latir
--      devuelve false y las demás fallan con analisis_posesion_perdida (P0001) sin cambiar
--      nada. Con los dos en NULL conservan su comportamiento (latir devuelve true si latió).
--      Un worker que perdió el lease no puede cerrar el intento de otro.
--   2. liberar_analisis(p_analisis_id, p_worker_id, p_intento) devuelve a pendiente,
--      disponible de inmediato y sin consumir el intento, una corrida en_proceso de ese
--      worker en ese intento (apagado ordenado); false si ya no es suya. Es la única vía de
--      la transición en_proceso -> pendiente: analisis_transicion_estado la admite solo con
--      la marca de transacción que fija liberar_analisis, y la custodia la registra como
--      analisis_reintentado con resultado = liberado.
--   3. recuperar_analisis_colgados() toma los candidatos con FOR UPDATE SKIP LOCKED: una
--      corrida que en ese instante cierra o late su worker no se recupera, y el silencio se
--      vuelve a evaluar sobre la versión bloqueada de la fila.
--   4. Límites por rol de conexión: statement_timeout 15 s para qtpillo_api y 60 s para
--      qtpillo_worker y qtpillo_simulador; idle_in_transaction_session_timeout 60 s para
--      los tres. Una transacción puede fijar un statement_timeout propio (SET LOCAL).
--   5. ejecutar_retencion() procesa como máximo 500 filas por política de borrado de
--      binarios o purga de expedientes y por anonimización de perfiles, y 20 000 filas por
--      política de auditoría en cada corrida; la siguiente continúa donde quedó. Su firma y
--      su salida no cambian; los huérfanos los purga purgar_huerfanos_storage(1000).
--   6. Índices para las claves foráneas que recorren la RLS, la cola, las métricas y la
--      purga del broker MCP.
-- =============================================================================
begin;

-- Un candado ocupado (analisis, reportes) aborta la migración en 10 s en lugar de dejarla
-- esperando detrás del tráfico de producción.
set local lock_timeout = '10s';

-- -----------------------------------------------------------------------------
-- 1. Transición en_proceso -> pendiente solo por liberación ordenada
-- -----------------------------------------------------------------------------
create or replace function public.analisis_transicion_estado()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_permitida boolean;
  v_de text := old.estado::text;
  v_a  text := new.estado::text;
  v_liberacion boolean :=
    coalesce(current_setting('qtpillo.analisis_liberacion', true), '') = old.id::text;
begin
  if new.estado = old.estado then
    return new;
  end if;

  v_permitida := case
    when v_de = 'pendiente'  and v_a in ('en_proceso','cancelado')                          then true
    when v_de = 'en_proceso' and v_a in ('completado','incompleto','fallido','cancelado')   then true
    -- Liberación ordenada: solo dentro de liberar_analisis(), que fija la marca.
    when v_de = 'en_proceso' and v_a = 'pendiente' and v_liberacion                         then true
    when v_de = 'incompleto' and v_a in ('pendiente','cancelado')                           then true
    when v_de = 'fallido'    and v_a in ('pendiente','cancelado')                           then true
    else false
  end;

  if not v_permitida then
    raise exception 'transicion_no_permitida: % -> %', v_de, v_a;
  end if;

  if v_a = 'en_proceso' then
    -- Sin perfil no hay corrida: el worker no sabría con qué pesos medir.
    if new.perfil_ejecucion_id is null then
      raise exception 'analisis_sin_perfil: no se puede tomar un analisis sin perfil_ejecucion_id '
                      '(no habia perfil vigente al encolar y sigue sin haberlo)';
    end if;
    new.iniciado_en := coalesce(new.iniciado_en, now());
    new.tomado_en   := now();
    new.latido_en   := now();
    new.intento     := old.intento + 1;
    -- Arrastra el reporte a en_analisis (desde recibido, devuelto o error_analisis).
    update public.reportes r
       set estado = 'en_analisis'
     where r.id = new.reporte_id
       and r.estado in ('recibido','devuelto','error_analisis');
  end if;

  if v_a = 'completado' then
    -- No hay «completado vacío»: sin score no hay análisis terminado.
    if not exists (select 1 from antifraude.scores s where s.analisis_id = new.id) then
      raise exception 'analisis_sin_score: no se puede completar un analisis sin al menos '
                      'una fila en antifraude.scores';
    end if;
    new.finalizado_en := coalesce(new.finalizado_en, now());

    -- La banda del score oficial decide el destino del reporte, y lo decide la BASE, no
    -- el worker: descartar -> descartado (sin intervención humana: la evidencia no es
    -- prueba); revisar y aceptar -> en_revision (una persona decide). «Aceptar» nunca
    -- significa «aprobado». Solo si el reporte sigue en en_analisis: una corrida
    -- reprocesada (devuelto) también pasa por aquí.
    update public.reportes r
       set estado = case s.decision_umbral
                      when 'descartar' then 'descartado'::public.estado_reporte
                      else 'en_revision'::public.estado_reporte
                    end
      from antifraude.scores s
     where s.analisis_id = new.id
       and r.id = new.reporte_id
       and r.estado = 'en_analisis';
  end if;

  if v_a in ('incompleto','fallido') then
    -- Un fin sin diagnóstico no sirve ni para reintentar ni para medir.
    if new.error_codigo is null then
      raise exception 'analisis_sin_error_codigo: pasar a % exige error_codigo', v_a;
    end if;
    new.finalizado_en := now();
  end if;

  if v_a = 'pendiente' then
    -- Reintento: la corrida vuelve a ser tomable y la marca de fin deja de ser válida.
    new.finalizado_en := null;
    new.tomado_en     := null;
    new.latido_en     := null;
    if v_de = 'en_proceso' then
      -- Liberada: el intento no se consumió, vuelve a contar el mismo al tomarla.
      new.intento       := greatest(old.intento - 1, 0);
      new.disponible_en := now();
    end if;
  end if;

  return new;
end;
$$;

-- La custodia distingue la liberación de un reintento tras un fallo.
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
      perform public.emitir_custodia(
        new.reporte_id, v_accion, 'sistema', null, 'analisis', new.id, v_payload);
    end if;
  end if;
  return null;
end;
$$;

-- -----------------------------------------------------------------------------
-- 2. Posesión: comprobación común
-- -----------------------------------------------------------------------------
-- Falla con analisis_posesion_perdida si se identificó un dueño y la fila (ya bloqueada por
-- quien llama) no es en_proceso de ese worker en ese intento.
create or replace function public.analisis_exigir_posesion(
  p_fila      public.analisis,
  p_worker_id text,
  p_intento   integer)
returns void
language plpgsql
stable
security definer
set search_path = ''
as $$
begin
  if p_worker_id is null and p_intento is null then
    return;
  end if;
  if p_fila.id is null
     or p_fila.estado <> 'en_proceso'
     or (p_worker_id is not null and p_fila.worker_id is distinct from p_worker_id)
     or (p_intento is not null and p_fila.intento <> p_intento) then
    raise exception using
      errcode = 'P0001',
      message = 'analisis_posesion_perdida: la corrida ' || coalesce(p_fila.id::text, 'inexistente')
                || ' ya no es en_proceso de ' || coalesce(p_worker_id, 'este worker')
                || ' en el intento ' || coalesce(p_intento::text, 'indicado');
  end if;
end;
$$;

comment on function public.analisis_exigir_posesion(public.analisis, text, integer) is
  'QTPillo: guarda de posesión de la cola. Sin p_worker_id ni p_intento no comprueba nada; con '
  'alguno, exige que la fila esté en_proceso con ese worker_id y ese intento o falla con '
  'analisis_posesion_perdida (P0001).';

-- -----------------------------------------------------------------------------
-- 3. Funciones de la cola con posesión
-- -----------------------------------------------------------------------------
drop function if exists public.latir_analisis(uuid);
create or replace function public.latir_analisis(
  p_analisis_id uuid,
  p_worker_id   text    default null,
  p_intento     integer default null)
returns boolean
language plpgsql
security definer
set search_path = ''
as $$
begin
  update public.analisis a
     set latido_en = now()
   where a.id = p_analisis_id
     and a.estado = 'en_proceso'
     and (p_worker_id is null or a.worker_id = p_worker_id)
     and (p_intento is null or a.intento = p_intento);
  -- Sin fila no es un error: el worker sabe así que la corrida ya no es suya (un job la
  -- recuperó u otro worker la tomó) y deja de procesarla.
  return found;
end;
$$;

comment on function public.latir_analisis(uuid, text, integer) is
  'QTPillo: renueva latido_en de una corrida en_proceso. Con p_worker_id y p_intento, solo si '
  'sigue siendo de ese worker en ese intento. Devuelve true si latió y false si no.';

drop function if exists public.completar_analisis(uuid);
create or replace function public.completar_analisis(
  p_analisis_id uuid,
  p_worker_id   text    default null,
  p_intento     integer default null)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  a public.analisis%rowtype;
begin
  select * into a from public.analisis x where x.id = p_analisis_id for update;
  perform public.analisis_exigir_posesion(a, p_worker_id, p_intento);

  update public.analisis
     set estado       = 'completado',
         error_codigo = null,
         error_ultimo = null
   where id = p_analisis_id and estado = 'en_proceso';
  if not found then
    raise exception 'analisis_no_en_proceso: %', p_analisis_id;
  end if;
end;
$$;

comment on function public.completar_analisis(uuid, text, integer) is
  'QTPillo: cierra como completado una corrida en_proceso y limpia el error de intentos '
  'anteriores. Con p_worker_id y p_intento exige la posesión (analisis_posesion_perdida).';

drop function if exists public.reintentar_analisis(uuid, text, text, boolean);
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
  a public.analisis%rowtype;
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

  -- 1) El desenlace de este intento queda registrado (y emitido en la cadena por el
  --    trigger analisis_emitir_custodia como analisis_fallido).
  update public.analisis x
     set estado       = case when p_incompleto then 'incompleto'::public.estado_analisis
                             else 'fallido'::public.estado_analisis end,
         error_codigo = p_error_codigo,
         error_ultimo = left(coalesce(p_error, ''), 2000)
   where x.id = p_analisis_id;

  -- 2) ¿Quedan intentos? intento ya cuenta el que acaba de fallar.
  if a.intento < a.max_intentos then
    -- 120 s tras el primero, 240 s tras el segundo; el tercero agota max_intentos = 3 y el
    -- reporte pasa a error_analisis
    update public.analisis x
       set estado        = 'pendiente',
           disponible_en = now() + make_interval(secs => 60 * power(2, a.intento))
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
  'p_worker_id y p_intento exige la posesión (analisis_posesion_perdida).';

drop function if exists public.marcar_analisis_incompleto(uuid, text, text);
create or replace function public.marcar_analisis_incompleto(
  p_analisis_id  uuid,
  p_error_codigo text,
  p_error        text,
  p_worker_id    text    default null,
  p_intento      integer default null)
returns void
language plpgsql
security definer
set search_path = ''
as $$
begin
  perform public.reintentar_analisis(p_analisis_id, p_error_codigo, p_error, true,
                                     p_worker_id, p_intento);
end;
$$;

comment on function public.marcar_analisis_incompleto(uuid, text, text, text, integer) is
  'QTPillo: reintentar_analisis con resultado incompleto (una señal bloqueante no se pudo '
  'calcular). Con p_worker_id y p_intento exige la posesión.';

drop function if exists public.marcar_analisis_incompleto_definitivo(uuid, text, text);
create or replace function public.marcar_analisis_incompleto_definitivo(
  p_analisis_id  uuid,
  p_error_codigo text,
  p_error        text,
  p_worker_id    text    default null,
  p_intento      integer default null)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  a public.analisis%rowtype;
begin
  if p_error_codigo is null or p_error_codigo !~ '^[a-z][a-z0-9_]{2,79}$' then
    raise exception 'error_codigo_invalido';
  end if;
  select * into a from public.analisis x where x.id = p_analisis_id for update;
  perform public.analisis_exigir_posesion(a, p_worker_id, p_intento);
  if a.id is null or a.estado not in ('pendiente', 'en_proceso') then
    raise exception 'analisis_inexistente_o_cerrado';
  end if;
  update public.analisis
     set estado = 'incompleto',
         finalizado_en = coalesce(finalizado_en, now()),
         error_codigo = p_error_codigo,
         error_ultimo = left(coalesce(p_error, ''), 2000)
   where id = p_analisis_id;
  update public.reportes
     set estado = 'error_analisis'
   where id = a.reporte_id;
end;
$$;

comment on function public.marcar_analisis_incompleto_definitivo(uuid, text, text, text, integer) is
  'QTPillo: cierra la corrida como incompleta sin reintento y deja el reporte en '
  'error_analisis. Con p_worker_id y p_intento exige la posesión (la corrida en_proceso de ese '
  'worker en ese intento).';

create or replace function public.liberar_analisis(
  p_analisis_id uuid,
  p_worker_id   text,
  p_intento     integer)
returns boolean
language plpgsql
security definer
set search_path = ''
as $$
declare
  a public.analisis%rowtype;
begin
  if p_worker_id is null or length(p_worker_id) = 0 or p_intento is null then
    raise exception using errcode = '22023',
      message = 'worker_id_requerido: liberar_analisis exige worker_id e intento';
  end if;

  select * into a from public.analisis x where x.id = p_analisis_id for update;
  if a.id is null
     or a.estado <> 'en_proceso'
     or a.worker_id is distinct from p_worker_id
     or a.intento <> p_intento then
    return false;
  end if;

  perform set_config('qtpillo.analisis_liberacion', p_analisis_id::text, true);
  update public.analisis x set estado = 'pendiente' where x.id = p_analisis_id;
  perform set_config('qtpillo.analisis_liberacion', '', true);
  return true;
end;
$$;

comment on function public.liberar_analisis(uuid, text, integer) is
  'QTPillo: apagado ordenado del worker. Devuelve a pendiente, disponible ya y sin consumir el '
  'intento, la corrida en_proceso de p_worker_id en p_intento; false si ya no es suya. La '
  'cadena registra analisis_reintentado con resultado = liberado.';

-- -----------------------------------------------------------------------------
-- 4. Recuperación de corridas colgadas con candado
-- -----------------------------------------------------------------------------
create or replace function public.recuperar_analisis_colgados(
  p_max_silencio interval default '10 minutes')
returns integer
language plpgsql
security definer
set search_path = ''
as $$
declare
  r   record;
  v_n integer := 0;
begin
  -- FOR UPDATE SKIP LOCKED: una corrida que su worker está cerrando o latiendo en este
  -- instante se salta; el predicado del silencio se reevalúa sobre la versión bloqueada.
  for r in
    select a.id, coalesce(a.latido_en, a.tomado_en, a.iniciado_en) as ultimo_signo
      from public.analisis a
     where a.estado = 'en_proceso'
       and coalesce(a.latido_en, a.tomado_en, a.iniciado_en) < now() - p_max_silencio
       for update skip locked
  loop
    begin
      perform public.reintentar_analisis(
        r.id, 'worker_sin_latido',
        format('Sin latido del worker desde %s (silencio máximo %s)',
               r.ultimo_signo, p_max_silencio));
      v_n := v_n + 1;
    exception when others then
      -- Una corrida que no se deja recuperar no debe bloquear a las demás; el job
      -- vuelve a pasar en 5 minutos.
      raise warning 'recuperar_analisis_colgados: no se pudo recuperar %: %', r.id, sqlerrm;
    end;
  end loop;
  return v_n;
end;
$$;

-- -----------------------------------------------------------------------------
-- 5. EXECUTE de la cola: solo qtpillo_worker (pg_cron = postgres para la recuperación)
-- -----------------------------------------------------------------------------
revoke all on function public.latir_analisis(uuid, text, integer)
  from public, anon, authenticated, service_role, qtpillo_api, qtpillo_simulador;
revoke all on function public.completar_analisis(uuid, text, integer)
  from public, anon, authenticated, service_role, qtpillo_api, qtpillo_simulador;
revoke all on function public.reintentar_analisis(uuid, text, text, boolean, text, integer)
  from public, anon, authenticated, service_role, qtpillo_api, qtpillo_simulador;
revoke all on function public.marcar_analisis_incompleto(uuid, text, text, text, integer)
  from public, anon, authenticated, service_role, qtpillo_api, qtpillo_simulador;
revoke all on function public.marcar_analisis_incompleto_definitivo(uuid, text, text, text, integer)
  from public, anon, authenticated, service_role, qtpillo_api, qtpillo_simulador;
revoke all on function public.liberar_analisis(uuid, text, integer)
  from public, anon, authenticated, service_role, qtpillo_api, qtpillo_simulador;
revoke all on function public.analisis_exigir_posesion(public.analisis, text, integer)
  from public, anon, authenticated, service_role, qtpillo_api, qtpillo_worker, qtpillo_simulador;
revoke all on function public.recuperar_analisis_colgados(interval)
  from public, anon, authenticated, service_role, qtpillo_api, qtpillo_worker, qtpillo_simulador;

grant execute on function public.latir_analisis(uuid, text, integer)                           to qtpillo_worker;
grant execute on function public.completar_analisis(uuid, text, integer)                       to qtpillo_worker;
grant execute on function public.reintentar_analisis(uuid, text, text, boolean, text, integer) to qtpillo_worker;
grant execute on function public.marcar_analisis_incompleto(uuid, text, text, text, integer)   to qtpillo_worker;
grant execute on function public.marcar_analisis_incompleto_definitivo(uuid, text, text, text, integer) to qtpillo_worker;
grant execute on function public.liberar_analisis(uuid, text, integer)                         to qtpillo_worker;

-- -----------------------------------------------------------------------------
-- 6. Límites por rol de conexión
-- -----------------------------------------------------------------------------
-- La API responde a personas: 15 s. El worker y el simulador hacen persistencias por fase
-- y registran evaluaciones: 60 s. Ninguno deja una transacción abierta más de 60 s; el
-- worker abre una conexión por llamada y el simulador confirma por fase.
alter role qtpillo_api       set statement_timeout = '15s';
alter role qtpillo_worker    set statement_timeout = '60s';
alter role qtpillo_simulador set statement_timeout = '60s';
alter role qtpillo_api       set idle_in_transaction_session_timeout = '60s';
alter role qtpillo_worker    set idle_in_transaction_session_timeout = '60s';
alter role qtpillo_simulador set idle_in_transaction_session_timeout = '60s';

-- -----------------------------------------------------------------------------
-- 7. ejecutar_retencion por lotes
-- -----------------------------------------------------------------------------
create or replace function public.ejecutar_retencion(p_simular boolean default false)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  pol        public.politicas_retencion%rowtype;
  r          record;
  v_url      text;
  v_key      text;
  v_req      bigint;
  v_result   jsonb := '{}'::jsonb;
  v_n        integer;
  -- Tope por corrida: el trabajo pendiente lo continúa la corrida siguiente.
  v_lote        constant integer := 500;
  v_lote_filas  constant integer := 20000;
begin
  if not p_simular then
    v_url := public.vault_secreto('supabase_url');
    v_key := public.vault_secreto('service_role_key');
  end if;

  for pol in select * from public.politicas_retencion p where p.activa loop

    -- ---------------------------------------------------------------------
    -- evidencia_original: borra el BINARIO; la fila y su sha256 permanecen
    -- ---------------------------------------------------------------------
    if pol.clave = 'evidencia_original' then
      v_n := 0;
      for r in
        select e.id, e.bucket, e.ruta_storage, e.sha256_servidor, e.reporte_id
          from public.evidencias e
          join public.reportes rp on rp.id = e.reporte_id
         where e.tipo = 'original'
           and e.purgado_en is null
           and e.purga_request_id is null
           and rp.decision_final_en is not null
           and rp.decision_final_en < now() - make_interval(days => pol.dias)
         order by rp.decision_final_en
         limit v_lote
      loop
        perform public.emitir_custodia(
          r.reporte_id, 'retencion_solicitada', 'sistema', null, 'evidencia', r.id,
          jsonb_build_object('politica_id', pol.id::text, 'politica', pol.clave,
                             'dias', pol.dias, 'sha256', r.sha256_servidor));

        if not p_simular then
          select net.http_delete(
                   url     := v_url || '/storage/v1/object/' || r.bucket || '/' || r.ruta_storage,
                   headers := jsonb_build_object('Authorization', 'Bearer ' || v_key))
            into v_req;
          update public.evidencias e set purga_request_id = v_req where e.id = r.id;
        end if;
        v_n := v_n + 1;
      end loop;
      v_result := v_result || jsonb_build_object(pol.clave, v_n);

    -- ---------------------------------------------------------------------
    -- pii_perfil: anula el alias, deja rol e historial de autoría intactos
    -- ---------------------------------------------------------------------
    elsif pol.clave = 'pii_perfil' then
      with objetivo as (
        select p.id from public.perfiles p
         where p.alias is not null
           and p.anonimizado_en is null
           and not exists (
             select 1 from public.reportes rp
              where rp.autor_id = p.id
                and rp.estado not in ('aprobado','rechazado','descartado','duplicado','purgado'))
           and coalesce((select max(rp.decision_final_en) from public.reportes rp
                          where rp.autor_id = p.id), p.creado_en)
               < now() - make_interval(days => pol.dias)
         limit v_lote
      )
      update public.perfiles p
         set alias = null, anonimizado_en = now()
        from objetivo o where p.id = o.id;
      get diagnostics v_n = row_count;
      v_result := v_result || jsonb_build_object(pol.clave, v_n);

    -- ---------------------------------------------------------------------
    -- auditoría: anonimizar a 90 días / borrar filas a 365 (dos políticas)
    -- ---------------------------------------------------------------------
    elsif pol.accion = 'anonimizar' and pol.clave like 'auditoria_ip_ua%' then
      update public.auditoria_log al
         set ip = null, user_agent = null
       where al.id in (
         select x.id from public.auditoria_log x
          where (x.ip is not null or x.user_agent is not null)
            and x.ocurrido_en < now() - make_interval(days => pol.dias)
          limit v_lote_filas);
      get diagnostics v_n = row_count;
      v_result := v_result || jsonb_build_object(pol.clave, v_n);

    elsif pol.accion = 'borrar_filas' and pol.clave like 'auditoria_ip_ua%' then
      delete from public.auditoria_log al
       where al.id in (
         select x.id from public.auditoria_log x
          where x.ocurrido_en < now() - make_interval(days => pol.dias)
          order by x.ocurrido_en
          limit v_lote_filas);
      get diagnostics v_n = row_count;
      v_result := v_result || jsonb_build_object(pol.clave, v_n);

    -- ---------------------------------------------------------------------
    -- expediente / reporte_descartado: vacía lo identificable, conserva la cadena
    -- ---------------------------------------------------------------------
    elsif pol.accion = 'purgar_reporte' then
      v_n := 0;
      for r in
        select rp.id, rp.ubicacion
          from public.reportes rp
         where rp.estado <> 'purgado'
           and (
             (pol.clave = 'expediente'
                and rp.decision_final_en is not null
                and rp.decision_final_en < now() - make_interval(days => pol.dias))
             or
             (pol.clave = 'reporte_descartado'
                and rp.estado = 'descartado'
                and rp.estado_cambiado_en < now() - make_interval(days => pol.dias)))
         limit v_lote
      loop
        delete from public.contexto_reporte c where c.reporte_id = r.id;
        update public.vehiculos_reporte v set placa = null where v.reporte_id = r.id;
        -- El motivo es texto libre de hasta 2000 caracteres escrito por una persona y
        -- puede contener datos de terceros. Su hash ya está en la cadena, así que
        -- anular el texto conserva la PRUEBA sin conservar el dato.
        update public.decisiones d set motivo = null where d.reporte_id = r.id;

        -- Constancia de QUÉ se anonimizó y bajo qué política, antes del cambio de estado
        -- (que emite reporte_purgado por su propio trigger).
        perform public.emitir_custodia(
          r.id, 'retencion_datos_anonimizados', 'sistema', null, 'politica_retencion', pol.id,
          jsonb_build_object('politica', pol.clave, 'dias', pol.dias,
                             'campos', jsonb_build_array('descripcion_ciudadano', 'ubicacion',
                                                         'contexto_reporte', 'placa', 'motivo',
                                                         'metadatos_captura')));

        update public.reportes rp
           set descripcion_ciudadano = null,
               -- Sin marca ni modelo del teléfono (trg_reportes_metadatos_inmutables lo admite
               -- solo en esta transición a purgado).
               metadatos_captura = public.metadatos_captura_anonimizados(rp.metadatos_captura),
               -- ~100 m de resolución: sigue situando el hecho, deja de señalar un punto
               ubicacion  = extensions.st_setsrid(extensions.st_makepoint(
                              round(extensions.st_x(rp.ubicacion::extensions.geometry)::numeric, 3)::double precision,
                              round(extensions.st_y(rp.ubicacion::extensions.geometry)::numeric, 3)::double precision
                            ), 4326)::extensions.geography,
               purgado_en = now(),
               estado     = 'purgado'
         where rp.id = r.id;
        v_n := v_n + 1;
      end loop;
      v_result := v_result || jsonb_build_object(pol.clave, v_n);
    end if;

  end loop;

  -- Huérfanos de Storage: objetos de más de 24 h sin fila en evidencias. Los purga también
  -- el job horario storage_huerfanos_purgar.
  if not p_simular then
    v_result := v_result || jsonb_build_object('huerfanos_storage',
                                               public.purgar_huerfanos_storage(1000));
  end if;

  return v_result || jsonb_build_object('simulado', p_simular, 'ejecutado_en', now());
end;
$$;

revoke all on function public.ejecutar_retencion(boolean)
  from public, anon, authenticated, service_role, qtpillo_api, qtpillo_worker, qtpillo_simulador;

-- -----------------------------------------------------------------------------
-- 8. Índices de claves foráneas recorridas por la RLS, la cola, métricas y purgas
-- -----------------------------------------------------------------------------
create index if not exists clasificaciones_analisis_idx
  on public.clasificaciones (analisis_id, reporte_id);
create index if not exists decisiones_score_idx
  on public.decisiones (score_id) where score_id is not null;
create index if not exists senales_antifraude_evidencia_idx
  on antifraude.senales_antifraude (evidencia_id);
create index if not exists vehiculos_reporte_evidencia_idx
  on public.vehiculos_reporte (evidencia_id, reporte_id);
create index if not exists analisis_perfil_idx
  on public.analisis (perfil_ejecucion_id);
create index if not exists scores_perfil_idx
  on antifraude.scores (perfil_ejecucion_id);
create index if not exists dataset_muestras_evidencia_idx
  on public.dataset_muestras (evidencia_id) where evidencia_id is not null;
create index if not exists custodia_eventos_clave_firma_idx
  on public.custodia_eventos (clave_firma_id) where clave_firma_id is not null;

commit;

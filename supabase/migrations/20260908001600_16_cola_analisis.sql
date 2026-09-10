-- =============================================================================
-- QTPillo · lote 16 · cola de análisis en tabla y ciclo de vida de la corrida
-- Fuente: docs/arquitectura/modelo-datos.md
-- Depende de: 08_analisis (public.analisis con perfil_ejecucion_id, disponible_en,
--             tomado_en, latido_en, prioridad, intento, max_intentos, worker_id,
--             error_codigo, error_ultimo y el trigger analisis_transicion_estado),
--             07_antifraude_catalogo (antifraude.perfiles_ejecucion), 10_custodia_auditoria
-- Idempotente: sí
-- =============================================================================
-- LA COLA ES LA PROPIA TABLA public.analisis. No hay broker ni extensión de mensajería:
-- una corrida `pendiente` cuyo `disponible_en` ya pasó ES un mensaje, y tomarla es un
-- `select ... for update skip locked limit 1`. Tres consecuencias buscadas:
--   * WRITE-FIRST atómico: la corrida y su «mensaje» son la misma fila; si crear_reporte()
--     hace rollback, no queda nada encolado en ninguna parte.
--   * Un solo estado de verdad: no hay que reconciliar un identificador de mensaje
--     externo con el estado de la fila.
--   * El backoff es una columna (disponible_en) y el reintento es un UPDATE.
-- El worker NUNCA toca `estado` directamente: pasa por las funciones SECURITY DEFINER
-- de este lote, y el trigger analisis_transicion_estado hace cumplir la máquina:
--   pendiente  -> en_proceso | cancelado
--   en_proceso -> completado | incompleto | fallido | cancelado
--   incompleto -> pendiente | cancelado
--   fallido    -> pendiente | cancelado
-- =============================================================================

-- -----------------------------------------------------------------------------
-- encolar_analisis — AFTER INSERT: fija el perfil vigente y deja constancia
-- -----------------------------------------------------------------------------
-- Si no hay perfil vigente se deja NULL a propósito: la ingesta write-first NUNCA
-- falla por configuración. La exigencia se traslada a tomar_analisis(), que es donde
-- el perfil se vuelve imprescindible.
create or replace function public.encolar_analisis()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_perfil uuid := new.perfil_ejecucion_id;
begin
  if v_perfil is null then
    select p.id into v_perfil
      from antifraude.perfiles_ejecucion p
     where p.estado = 'vigente'
       and p.vigencia @> now()
     limit 1;

    if v_perfil is not null then
      update public.analisis a
         set perfil_ejecucion_id = v_perfil
       where a.id = new.id;
    end if;
  end if;

  perform public.emitir_custodia(
    new.reporte_id, 'analisis_encolado', 'sistema', null, 'analisis', new.id,
    jsonb_build_object('version',   new.version,
                       'perfil_id', coalesce(v_perfil::text, '')));

  return null;
end;
$$;

drop trigger if exists trg_encolar_analisis on public.analisis;
create trigger trg_encolar_analisis
  after insert on public.analisis
  for each row execute function public.encolar_analisis();

comment on function public.encolar_analisis() is
  'QTPillo: fija el perfil de ejecución vigente al nacer la corrida, para que el score '
  'quede ligado a la configuración exacta con la que se calculó, y emite analisis_encolado '
  'en la cadena. Un perfil_id vacío en el payload significa «no había perfil vigente».';

-- -----------------------------------------------------------------------------
-- tomar_analisis — el worker reclama UNA corrida (SKIP LOCKED)
-- -----------------------------------------------------------------------------
-- Dos workers concurrentes nunca reciben la misma fila: el candidato se bloquea con
-- FOR UPDATE SKIP LOCKED y el UPDATE ocurre en la misma transacción.
create or replace function public.tomar_analisis(p_worker_id text)
returns table (
  analisis_id         uuid,
  reporte_id          uuid,
  version             smallint,
  intento             smallint,
  perfil_ejecucion_id uuid)
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_id     uuid;
  v_perfil uuid;
begin
  if p_worker_id is null or length(p_worker_id) = 0 then
    raise exception 'worker_id_requerido: tomar_analisis exige identificar al worker';
  end if;

  select a.id, a.perfil_ejecucion_id
    into v_id, v_perfil
    from public.analisis a
   where a.estado = 'pendiente'
     and a.disponible_en <= now()
   order by a.prioridad, a.disponible_en
     for update skip locked
   limit 1;

  if v_id is null then
    return;                                   -- cola vacía: 0 filas, sin error
  end if;

  -- La corrida nació sin perfil vigente (o el que tenía sigue siendo válido). Se
  -- resuelve AQUÍ, no en la ingesta: el worker no puede correr sin saber con qué
  -- pesos, umbrales y modelos hacerlo.
  if v_perfil is null then
    select p.id into v_perfil
      from antifraude.perfiles_ejecucion p
     where p.estado = 'vigente'
       and p.vigencia @> now()
     limit 1;

    if v_perfil is null then
      raise exception 'sin_perfil_vigente: no hay ningún perfil de ejecución vigente; '
                      'la corrida % queda pendiente', v_id;
    end if;
  end if;

  return query
  update public.analisis a
     set estado              = 'en_proceso',
         worker_id           = p_worker_id,
         perfil_ejecucion_id = v_perfil
   where a.id = v_id
  returning a.id, a.reporte_id, a.version, a.intento, a.perfil_ejecucion_id;
end;
$$;

comment on function public.tomar_analisis(text) is
  'QTPillo: toma la corrida pendiente más prioritaria y más antigua cuyo disponible_en '
  'ya pasó, con FOR UPDATE SKIP LOCKED. El trigger de transición fija tomado_en, '
  'latido_en, iniciado_en e intento, y arrastra el reporte a en_analisis. Devuelve 0 '
  'filas si la cola está vacía; falla con sin_perfil_vigente si no hay perfil.';

-- -----------------------------------------------------------------------------
-- latir_analisis — heartbeat del worker
-- -----------------------------------------------------------------------------
create or replace function public.latir_analisis(p_analisis_id uuid)
returns void
language plpgsql
security definer
set search_path = ''
as $$
begin
  update public.analisis a
     set latido_en = now()
   where a.id = p_analisis_id
     and a.estado = 'en_proceso';
  -- Si no está en_proceso no hay nada que latir y no es un error: el worker puede
  -- estar cerrando una corrida que un job ya recuperó.
end;
$$;

comment on function public.latir_analisis(uuid) is
  'QTPillo: el worker lo llama periódicamente mientras procesa. Es lo que permite a '
  'recuperar_analisis_colgados() distinguir una corrida lenta de un worker muerto.';

-- -----------------------------------------------------------------------------
-- reintentar_analisis  (backoff exponencial 60 · 2^intento)
-- -----------------------------------------------------------------------------
-- p_incompleto = true: la corrida terminó, pero una señal BLOQUEANTE no pudo
-- calcularse; no se emite score. Se registra como `incompleto` y no como `fallido`
-- para que la telemetría distinga «se cayó» de «no pudo medir lo imprescindible».
-- En ambos casos, si quedan intentos vuelve a `pendiente` con backoff; si no, el
-- reporte queda en error_analisis esperando a una persona.
create or replace function public.reintentar_analisis(
  p_analisis_id  uuid,
  p_error_codigo text,
  p_error        text,
  p_incompleto   boolean default false)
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
  if not found then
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
    -- intento ya cuenta el fallo: 120 s tras el primero, 240 s tras el segundo; el tercero
    -- agota max_intentos = 3 y el reporte pasa a error_analisis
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

comment on function public.reintentar_analisis(uuid, text, text, boolean) is
  'QTPillo: cierra el intento actual como fallido (o incompleto) y, si quedan intentos, '
  'reprograma la corrida con disponible_en = now() + 60·2^intento segundos. Agotados los '
  'intentos, el reporte pasa a error_analisis y la corrida se queda como cola de mensajes '
  'muertos: sigue en la tabla, con su error_codigo, para el backoffice.';

-- -----------------------------------------------------------------------------
-- marcar_analisis_incompleto — azúcar sobre reintentar_analisis(..., true)
-- -----------------------------------------------------------------------------
create or replace function public.marcar_analisis_incompleto(
  p_analisis_id  uuid,
  p_error_codigo text,
  p_error        text)
returns void
language plpgsql
security definer
set search_path = ''
as $$
begin
  perform public.reintentar_analisis(p_analisis_id, p_error_codigo, p_error, true);
end;
$$;

comment on function public.marcar_analisis_incompleto(uuid, text, text) is
  'QTPillo: la corrida terminó sin poder calcular una señal bloqueante (modelo caído, '
  'recurso inaccesible). Existe con nombre propio para que en el código del worker se '
  'lea la intención, no un booleano.';

-- -----------------------------------------------------------------------------
-- cancelar_analisis
-- -----------------------------------------------------------------------------
create or replace function public.cancelar_analisis(p_analisis_id uuid)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  a public.analisis%rowtype;
begin
  select * into a from public.analisis x where x.id = p_analisis_id for update;
  if not found then
    raise exception 'analisis_inexistente: %', p_analisis_id;
  end if;

  -- El trigger de transición decide desde qué estados se puede cancelar.
  update public.analisis x set estado = 'cancelado' where x.id = p_analisis_id;
  -- Una corrida cancelada ya no es `pendiente`: ningún worker la volverá a tomar.
end;
$$;

-- -----------------------------------------------------------------------------
-- recuperar_analisis_colgados — el job que cierra las corridas de workers muertos
-- -----------------------------------------------------------------------------
-- Una corrida en_proceso sin latido durante p_max_silencio es de un worker que murió
-- sin cerrar. Se reintenta con el código worker_sin_latido, lo que aplica el backoff
-- normal o, agotados los intentos, deja el reporte en error_analisis.
create or replace function public.recuperar_analisis_colgados(
  p_max_silencio interval default interval '10 minutes')
returns integer
language plpgsql
security definer
set search_path = ''
as $$
declare
  r   record;
  v_n integer := 0;
begin
  for r in
    select a.id, coalesce(a.latido_en, a.tomado_en, a.iniciado_en) as ultimo_signo
      from public.analisis a
     where a.estado = 'en_proceso'
       and coalesce(a.latido_en, a.tomado_en, a.iniciado_en) < now() - p_max_silencio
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

comment on function public.recuperar_analisis_colgados(interval) is
  'QTPillo: solo pg_cron (como postgres) la ejecuta, cada 5 minutos. Devuelve cuántas '
  'corridas recuperó.';

-- -----------------------------------------------------------------------------
-- Privilegios: el worker opera la cola SOLO por estas funciones
-- -----------------------------------------------------------------------------
revoke execute on function public.encolar_analisis()                              from public;
revoke execute on function public.tomar_analisis(text)                            from public;
revoke execute on function public.latir_analisis(uuid)                            from public;
revoke execute on function public.reintentar_analisis(uuid, text, text, boolean)  from public;
revoke execute on function public.marcar_analisis_incompleto(uuid, text, text)    from public;
revoke execute on function public.cancelar_analisis(uuid)                         from public;
revoke execute on function public.recuperar_analisis_colgados(interval)           from public;

grant  execute on function public.tomar_analisis(text)                            to qtpillo_worker;
grant  execute on function public.latir_analisis(uuid)                            to qtpillo_worker;
grant  execute on function public.reintentar_analisis(uuid, text, text, boolean)  to qtpillo_worker;
grant  execute on function public.marcar_analisis_incompleto(uuid, text, text)    to qtpillo_worker;
grant  execute on function public.cancelar_analisis(uuid)                         to qtpillo_worker;
-- recuperar_analisis_colgados y encolar_analisis: nadie salvo el owner (pg_cron y el trigger).

-- =============================================================================
-- QTPillo · lote 08 · colas pgmq y ciclo de vida del análisis
-- Fuente: docs/arquitectura/modelo-datos.md §5.8, §5.9, §5.10
-- Depende de: extensión pgmq (lote 01) y analisis (lote 04)
-- Idempotente: sí
-- =============================================================================
-- P2 WRITE-FIRST: el mensaje se envía DENTRO de la transacción que crea la fila, de
-- modo que el mensaje y la fila nacen o mueren juntos. Si crear_reporte() hace rollback,
-- pgmq.q_analisis queda sin mensaje (C08-E3). Eso es lo que un broker externo no da.
-- =============================================================================

do $$
declare
  q text;
begin
  foreach q in array array['analisis','sellos','retencion'] loop
    if not exists (select 1 from pgmq.list_queues() lq where lq.queue_name = q) then
      perform pgmq.create(q);
    end if;
  end loop;
end
$$;

-- -----------------------------------------------------------------------------
-- 5.8  encolar_analisis
-- -----------------------------------------------------------------------------
create or replace function public.encolar_analisis()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_msg_id bigint;
begin
  v_msg_id := pgmq.send('analisis', jsonb_build_object(
    'analisis_id', new.id::text,
    'reporte_id',  new.reporte_id::text,
    'version',     new.version,
    'intento',     0));

  update public.analisis a set msg_id = v_msg_id where a.id = new.id;

  perform public.emitir_custodia(
    new.reporte_id, 'analisis_encolado', 'sistema', null, 'analisis', new.id,
    jsonb_build_object('version', new.version, 'msg_id', v_msg_id));

  return null;
end;
$$;

drop trigger if exists trg_encolar_analisis on public.analisis;
create trigger trg_encolar_analisis
  after insert on public.analisis
  for each row execute function public.encolar_analisis();

-- -----------------------------------------------------------------------------
-- 5.9  reintentar_analisis  (backoff exponencial 60 · 2^intento)
-- -----------------------------------------------------------------------------
create or replace function public.reintentar_analisis(
  p_analisis_id  uuid,
  p_error_codigo text,
  p_error        text)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  a        public.analisis%rowtype;
  v_delay  integer;
  v_msg_id bigint;
begin
  select * into a from public.analisis x where x.id = p_analisis_id for update;
  if not found then
    raise exception 'analisis_inexistente: %', p_analisis_id;
  end if;

  update public.analisis x
     set error_codigo = p_error_codigo,
         error_ultimo = left(coalesce(p_error, ''), 2000),
         estado       = 'fallido'
   where x.id = p_analisis_id;

  if a.msg_id is not null then
    perform pgmq.archive('analisis', a.msg_id);
  end if;

  if a.intento < a.max_intentos then
    -- 60 s, 120 s, 240 s
    v_delay := 60 * (2 ^ a.intento)::integer;
    v_msg_id := pgmq.send('analisis', jsonb_build_object(
      'analisis_id', a.id::text,
      'reporte_id',  a.reporte_id::text,
      'version',     a.version,
      'intento',     a.intento), v_delay);

    update public.analisis x set estado = 'pendiente', msg_id = v_msg_id
     where x.id = p_analisis_id;
  else
    -- Agotados los intentos: el reporte queda esperando intervención humana, que se
    -- hace insertando decisiones(accion='devolver'), no tocando reportes.estado.
    update public.reportes r set estado = 'error_analisis' where r.id = a.reporte_id;
  end if;
end;
$$;

-- -----------------------------------------------------------------------------
-- 5.10  cancelar_analisis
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

  update public.analisis x set estado = 'cancelado' where x.id = p_analisis_id;

  -- Archiva el mensaje para que ningún worker lo vuelva a tomar.
  if a.msg_id is not null then
    perform pgmq.archive('analisis', a.msg_id);
  end if;
end;
$$;

revoke execute on function public.encolar_analisis()                       from public;
revoke execute on function public.reintentar_analisis(uuid, text, text)    from public;
revoke execute on function public.cancelar_analisis(uuid)                  from public;
grant  execute on function public.reintentar_analisis(uuid, text, text)    to qtpillo_worker;
grant  execute on function public.cancelar_analisis(uuid)                  to qtpillo_worker;

comment on function public.reintentar_analisis(uuid, text, text) is
  'QTPillo §5.9: backoff exponencial 60·2^intento segundos. Agotados los intentos, el '
  'análisis queda fallido definitivo, el reporte pasa a error_analisis y el mensaje se '
  'archiva en pgmq.a_analisis, que hace de cola de mensajes muertos.';

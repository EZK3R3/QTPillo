-- =============================================================================
-- QTPillo · lote 118 · envío manual de avisos salientes (CA-avisos-envio-manual)
-- Fuente: docs/arquitectura/integracion.md §12 y docs/arquitectura/modelo-datos.md
-- Depende de: 116_webhook_saliente, 11_decisiones, 10_custodia_auditoria,
--             03_roles_helpers (app_es_validador, abortar_mutacion)
-- Idempotente: sí
-- =============================================================================
-- Vía manual SEPARADA del presupuesto automático (tres intentos del worker):
--   * avisos_intervenciones_manuales es append-only y guarda actor/hora/resultado
--     de cada acción humana (enviar, reintentar, envío masivo por aviso).
--   * La vía manual NUNCA toca avisos_salientes.intentos: no consume ni amplía
--     el tope automático. `no_enviado` deja de ser terminal y pasa a ser
--     «falló; recuperable por acción humana explícita».
--   * registrar_intervencion_manual registra la fila y mueve el aviso a enviado
--     sólo cuando la entrega manual tuvo éxito; nunca reescribe el historial.
-- =============================================================================

-- -----------------------------------------------------------------------------
-- Causa visible sin secretos (misma normalización que el dominio; el SQL la usa
-- para agrupar fallos del historial automático).
-- -----------------------------------------------------------------------------
create or replace function public.causa_visible_desde(p_error text)
returns text
language sql
immutable
set search_path = ''
as $$
  select case
    when p_error is null or btrim(p_error) = '' then 'desconocido'
    when lower(p_error) like '%firma%' then 'firma_no_disponible'
    when lower(p_error) like '%timeout%' then 'timeout'
    when lower(p_error) like '%destino_no_disponible%' then 'destino_no_disponible'
    when lower(p_error) ~ 'http[_ -]?5[0-9][0-9]' then 'http_5xx'
    when lower(p_error) ~ 'http[_ -]?4[0-9][0-9]'
      or lower(p_error) in ('contrato_invalido', 'cabeceras_incompletas') then 'http_4xx'
    when lower(p_error) like '%red%'
      or lower(p_error) like '%network%'
      or lower(p_error) like '%connection%' then 'red'
    else 'desconocido'
  end;
$$;

comment on function public.causa_visible_desde(text) is
  'QTPillo: causa comprensible del fallo del aviso, sin eco de secretos. Devuelve siempre una de las siete causas '
  'del catálogo cerrado; un error desconocido cae en desconocido.';

-- -----------------------------------------------------------------------------
-- Tabla de intervenciones manuales (append-only)
-- -----------------------------------------------------------------------------
create table if not exists public.avisos_intervenciones_manuales (
  id            bigint generated always as identity primary key,
  aviso_id      uuid not null references public.avisos_salientes(aviso_id),
  lote_id       uuid,
  accion        text not null,
  actor_sub     text not null,
  actor_rol     text not null,
  iniciado_en   timestamptz not null default now(),
  ok            boolean not null,
  http_status   integer,
  causa_visible text not null default 'desconocido',
  error_visible text,
  constraint avisos_intervenciones_accion
    check (accion in ('enviar','reintentar','envio_masivo')),
  constraint avisos_intervenciones_rol
    check (actor_rol in ('validador','administrador')),
  constraint avisos_intervenciones_causa
    check (causa_visible in ('destino_no_disponible','timeout','firma_no_disponible',
                             'http_5xx','http_4xx','red','desconocido')),
  constraint avisos_intervenciones_http
    check (http_status is null or http_status between 100 and 599)
);

create index if not exists avisos_intervenciones_aviso_idx
  on public.avisos_intervenciones_manuales (aviso_id, iniciado_en);
create index if not exists avisos_intervenciones_lote_idx
  on public.avisos_intervenciones_manuales (lote_id);

comment on table public.avisos_intervenciones_manuales is
  'QTPillo: append-only; una fila por acción humana (enviar/reintentar/envio_masivo) sobre un aviso. Conserva el '
  'historial automático intacto y no altera avisos_salientes.intentos (presupuesto automático).';

drop trigger if exists trg_avisos_intervenciones_append_only on public.avisos_intervenciones_manuales;
create trigger trg_avisos_intervenciones_append_only
  before update or delete on public.avisos_intervenciones_manuales
  for each row execute function public.abortar_mutacion();

-- -----------------------------------------------------------------------------
-- registrar_intervencion_manual — registra la acción y actualiza el aviso sin
-- tocar el presupuesto automático (`intentos`).
-- -----------------------------------------------------------------------------
create or replace function public.registrar_intervencion_manual(
  p_aviso_id uuid, p_lote_id uuid, p_accion text, p_actor_sub text, p_actor_rol text,
  p_ok boolean, p_http_status integer, p_causa text, p_error text
) returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_aviso public.avisos_salientes%rowtype;
  v_causa text := coalesce(nullif(btrim(p_causa), ''), 'desconocido');
begin
  if p_accion not in ('enviar','reintentar','envio_masivo') then
    raise exception 'accion_manual_invalida: %', p_accion;
  end if;
  if p_actor_rol not in ('validador','administrador') then
    raise exception 'rol_no_autorizado: %', p_actor_rol;
  end if;
  select * into v_aviso from public.avisos_salientes a where a.aviso_id = p_aviso_id for update;
  if not found then
    raise exception 'aviso_inexistente: %', p_aviso_id;
  end if;
  insert into public.avisos_intervenciones_manuales
    (aviso_id, lote_id, accion, actor_sub, actor_rol, ok, http_status, causa_visible, error_visible)
  values
    (p_aviso_id, p_lote_id, p_accion, p_actor_sub, p_actor_rol, p_ok, p_http_status, v_causa, p_error);
  -- El UPDATE no toca `intentos`: el éxito manual mueve a enviado; el fallo manual conserva el estado y el
  -- programador automático (pendiente con intentos < 3) sigue vigente.
  update public.avisos_salientes a
     set resultado = case when p_ok then 'enviado' else a.resultado end,
         ultimo_error = case when p_ok then null else p_error end,
         proximo_intento_en = case when p_ok then null else a.proximo_intento_en end
   where a.aviso_id = p_aviso_id
   returning * into v_aviso;
  insert into public.auditoria_log
    (actor_tipo, actor_id, rol, accion, objeto_tipo, objeto_id, reporte_id, resultado, detalle)
  values
    (p_actor_rol::public.actor_tipo, nullif(btrim(p_actor_sub), '')::uuid, p_actor_rol,
     case p_accion when 'reintentar' then 'webhook.reintento_manual' else 'webhook.envio_manual' end,
     'aviso', p_aviso_id, v_aviso.reporte_id,
     (case when p_ok then 'ok' else 'error' end)::public.resultado_auditoria,
     jsonb_build_object('aviso_id', p_aviso_id::text, 'lote_id', p_lote_id::text,
                        'accion', p_accion, 'http_status', p_http_status, 'causa', v_causa));
  return to_jsonb(v_aviso);
end;
$$;

comment on function public.registrar_intervencion_manual(uuid, uuid, text, text, text, boolean, integer, text, text) is
  'QTPillo: registra una acción manual auditada sobre un aviso y, si tuvo éxito, lo mueve a enviado. Nunca '
  'modifica avisos_salientes.intentos.';

-- -----------------------------------------------------------------------------
-- registrar_evento_masivo — entrada agregada del lote (iniciado/completado)
-- -----------------------------------------------------------------------------
create or replace function public.registrar_evento_masivo(
  p_lote_id uuid, p_actor_sub text, p_actor_rol text, p_fase text,
  p_total integer, p_exitos integer, p_fallos integer
) returns void
language plpgsql
security definer
set search_path = ''
as $$
begin
  if p_actor_rol not in ('validador','administrador') then
    raise exception 'rol_no_autorizado: %', p_actor_rol;
  end if;
  if p_fase not in ('iniciado','completado') then
    raise exception 'fase_invalida: %', p_fase;
  end if;
  insert into public.auditoria_log
    (actor_tipo, actor_id, rol, accion, objeto_tipo, objeto_id, resultado, detalle)
  values
    (p_actor_rol::public.actor_tipo, nullif(btrim(p_actor_sub), '')::uuid, p_actor_rol,
     'webhook.envio_masivo_' || p_fase, 'lote', p_lote_id,
     (case when p_fase = 'completado' and p_fallos > 0 then 'error' else 'ok' end)::public.resultado_auditoria,
     jsonb_build_object('lote_id', p_lote_id::text, 'total', p_total, 'exitos', p_exitos, 'fallos', p_fallos));
end;
$$;

comment on function public.registrar_evento_masivo(uuid, text, text, text, integer, integer, integer) is
  'QTPillo: entrada agregada de auditoría de un envío masivo (webhook.envio_masivo_iniciado/completado).';

-- -----------------------------------------------------------------------------
-- historial_aviso — historial automático + manual distinguido por origen
-- -----------------------------------------------------------------------------
create or replace function public.historial_aviso(p_aviso_id uuid)
returns table (
  origen        text,
  intento_n     integer,
  iniciado_en   timestamptz,
  ok            boolean,
  http_status   integer,
  causa_visible text,
  error_visible text,
  actor_sub     text,
  actor_rol     text,
  accion        text,
  lote_id       uuid
)
language sql
stable
security definer
set search_path = ''
as $$
  select 'auto'::text as origen, i.intento_n::integer as intento_n, i.iniciado_en, i.ok, i.http_status,
         public.causa_visible_desde(i.error) as causa_visible, i.error as error_visible,
         null::text as actor_sub, null::text as actor_rol, null::text as accion, null::uuid as lote_id
    from public.avisos_intentos i
   where i.aviso_id = p_aviso_id
  union all
  select 'manual'::text, null::integer, m.iniciado_en, m.ok, m.http_status,
         m.causa_visible, m.error_visible, m.actor_sub, m.actor_rol, m.accion, m.lote_id
    from public.avisos_intervenciones_manuales m
   where m.aviso_id = p_aviso_id
  order by iniciado_en asc, origen asc;
$$;

comment on function public.historial_aviso(uuid) is
  'QTPillo: historial de un aviso con el origen distinguido (auto de avisos_intentos, manual de '
  'avisos_intervenciones_manuales) y actor/hora/resultado de la intervención humana.';

-- -----------------------------------------------------------------------------
-- estadisticas_avisos — conteos y desgloses del período (por actualizado_en)
-- -----------------------------------------------------------------------------
create or replace function public.estadisticas_avisos(p_desde timestamptz, p_hasta timestamptz)
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  v_pendientes integer;
  v_enviados integer;
  v_fallidos integer;
  v_por_destino jsonb;
  v_por_causa jsonb;
begin
  select count(*) filter (where a.resultado = 'pendiente')::integer,
         count(*) filter (where a.resultado = 'enviado')::integer,
         count(*) filter (where a.resultado = 'no_enviado')::integer
    into v_pendientes, v_enviados, v_fallidos
    from public.avisos_salientes a
   where a.actualizado_en >= p_desde and a.actualizado_en <= p_hasta;

  select coalesce(jsonb_agg(jsonb_build_object('destino', s.destino, 'count', s.n) order by s.n desc, s.destino), '[]'::jsonb)
    into v_por_destino
    from (
      select a.destino as destino, count(*)::integer as n
        from public.avisos_salientes a
       where a.actualizado_en >= p_desde and a.actualizado_en <= p_hasta
       group by a.destino
    ) s;

  select coalesce(jsonb_agg(jsonb_build_object('causa', s.causa, 'count', s.n) order by s.n desc, s.causa), '[]'::jsonb)
    into v_por_causa
    from (
      select public.causa_visible_desde(a.ultimo_error) as causa, count(*)::integer as n
        from public.avisos_salientes a
       where a.resultado = 'no_enviado'
         and a.actualizado_en >= p_desde and a.actualizado_en <= p_hasta
       group by 1
    ) s;

  return jsonb_build_object(
    'pendientes', v_pendientes, 'enviados', v_enviados, 'fallidos', v_fallidos,
    'por_destino', v_por_destino, 'por_causa', v_por_causa
  );
end;
$$;

comment on function public.estadisticas_avisos(timestamptz, timestamptz) is
  'QTPillo: conteos de pendientes/enviados/fallidos y desgloses por destino (todos los avisos del período) y por '
  'causa (sólo fallidos) según actualizado_en.';

-- -----------------------------------------------------------------------------
-- RLS y grants: la API y el worker leen; nadie escribe directo salvo las RPC
-- SECURITY DEFINER.
-- -----------------------------------------------------------------------------
alter table public.avisos_intervenciones_manuales enable row level security;

drop policy if exists avisos_intervenciones_select_backoffice on public.avisos_intervenciones_manuales;
create policy avisos_intervenciones_select_backoffice on public.avisos_intervenciones_manuales
  for select to authenticated using ((select public.app_es_validador()));

drop policy if exists avisos_intervenciones_select_api on public.avisos_intervenciones_manuales;
create policy avisos_intervenciones_select_api on public.avisos_intervenciones_manuales
  for select to qtpillo_api using (true);

drop policy if exists avisos_intervenciones_select_worker on public.avisos_intervenciones_manuales;
create policy avisos_intervenciones_select_worker on public.avisos_intervenciones_manuales
  for select to qtpillo_worker using (true);

revoke all on public.avisos_intervenciones_manuales from anon, authenticated;
grant select on public.avisos_intervenciones_manuales to authenticated, qtpillo_api, qtpillo_worker;

revoke all on function public.causa_visible_desde(text) from public, anon, authenticated;
revoke all on function public.registrar_intervencion_manual(uuid, uuid, text, text, text, boolean, integer, text, text)
  from public, anon, authenticated;
revoke all on function public.registrar_evento_masivo(uuid, text, text, text, integer, integer, integer)
  from public, anon, authenticated;
revoke all on function public.historial_aviso(uuid) from public, anon, authenticated;
revoke all on function public.estadisticas_avisos(timestamptz, timestamptz) from public, anon, authenticated;

grant execute on function public.causa_visible_desde(text) to qtpillo_api, qtpillo_worker;
grant execute on function public.registrar_intervencion_manual(uuid, uuid, text, text, text, boolean, integer, text, text)
  to qtpillo_api;
grant execute on function public.registrar_evento_masivo(uuid, text, text, text, integer, integer, integer)
  to qtpillo_api;
grant execute on function public.historial_aviso(uuid) to qtpillo_api;
grant execute on function public.estadisticas_avisos(timestamptz, timestamptz) to qtpillo_api;

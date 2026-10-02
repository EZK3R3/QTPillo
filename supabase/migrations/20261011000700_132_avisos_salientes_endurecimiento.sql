-- =============================================================================
-- QTPillo · lote 132 · avisos salientes: entrega con reclamo, retención, privacidad y cuota de clips
-- Fuente: docs/arquitectura/modelo-datos.md (§5.9 avisos salientes, §12 retención) ·
--         docs/arquitectura/integracion.md (aviso saliente) · Ley 1581 de 2012 (L07)
-- Depende de: 03 (set_actualizado_en, abortar_mutacion), 06 (reportes), 119 y 120
--             (evidencias-clips-originales, clips_insert_propia_carpeta, reportes_clips), 12 y 124
--             (politicas_retencion y su piso de 30 días, trg_zz_auditoria_administracion),
--             116 (avisos_salientes, avisos_intentos, crear_aviso, registrar_intento,
--             marcar_resultado), 118 (avisos_intervenciones_manuales,
--             registrar_intervencion_manual, registrar_evento_masivo, historial_aviso,
--             estadisticas_avisos, causa_visible_desde), 125 (ejecutar_retencion por lotes),
--             131 (ejecutar_retencion con el ciclo de vida del video, purgar_huerfanos_storage
--             sobre los buckets de clips)
-- Idempotente: sí (add column if not exists, create index if not exists, drop function if
--              exists de las firmas que cambian + create or replace, drop/create trigger,
--              insert de la política con on conflict do nothing, revoke y grant repetibles,
--              backfill que solo toca avisos sin purgar)
-- =============================================================================
-- Qué garantiza:
--   1. Una entrega se reclama antes de enviarse: reclamar_avisos(reclamante, lote,
--      segundos) para el worker y reclamar_aviso(aviso_id, reclamante, segundos, manual)
--      para el primer intento de la API fijan en una sola sentencia UPDATE … RETURNING
--      reclamo_id, reclamado_por y reclamado_hasta sobre avisos pendientes, vencidos, no
--      purgados y sin reclamo vigente (FOR UPDATE SKIP LOCKED en el lote). En modo manual
--      (solo qtpillo_api, envío de una persona) reclama un aviso pendiente o no_enviado sin
--      esperar proximo_intento_en ni mirar el presupuesto automático, pero nunca uno con
--      reclamo vigente de otro proceso. Dos procesos nunca reclaman el mismo aviso a la vez,
--      y el reclamo dura hasta su vencimiento aunque la transacción que lo tomó ya se haya
--      confirmado.
--   2. registrar_intento y marcar_resultado reciben p_reclamo_id: qtpillo_api y
--      qtpillo_worker deben pasar el reclamo vigente del aviso o fallan con
--      aviso_sin_reclamo (P0001) sin registrar nada; registrar el intento libera el reclamo.
--      marcar_resultado solo cierra un aviso pendiente como enviado o no_enviado
--      (aviso_transicion_invalida, P0001): un aviso enviado no vuelve a pendiente.
--   3. Al purgar un reporte, ejecutar_retencion() quita la placa (cuerpo.vehiculo.placa)
--      de sus avisos salientes y anula hash_cuerpo y la firma: con el hash o la firma del
--      cuerpo canónico se podría recuperar la placa probando las combinaciones posibles. El
--      aviso conserva sus metadatos (destino, fechas, resultado, intentos) y purgado_en; la
--      prueba de lo enviado queda en el receptor y en la cadena de custodia. Un aviso
--      purgado no se reclama, no registra intentos y registrar_intervencion_manual lo rechaza
--      (aviso_purgado, P0001); aviso_purgado(aviso_id) lo responde a la API. Los avisos de
--      reportes ya purgados se depuran igual en esta migración.
--      registrar_intervencion_manual recibe p_reclamo_id y, como registrar_intento, lo exige
--      vigente a qtpillo_api (aviso_sin_reclamo) y lo libera al registrar.
--      liberar_reclamo_aviso(aviso_id, reclamo_id) suelta un reclamo vigente sin registrar
--      intento (una entrega que no llegó a intentarse) para que el aviso vuelva a estar
--      disponible de inmediato.
--   4. Política de retención avisos_salientes (365 días desde creado, borrar_filas): la
--      retención borra por lotes los avisos, sus intentos y sus intervenciones manuales.
--      Los dos registros append-only admiten DELETE solo del owner dentro de esa
--      retención (avisos_append_only con la marca de transacción qtpillo.retencion_avisos).
--   5. Índice avisos_salientes_actualizado_idx (actualizado_en desc, aviso_id desc) para el
--      listado y las estadísticas; actualizado_en no cambia al reclamar o liberar.
--   6. authenticated lee avisos_intervenciones_manuales por columna, sin actor_sub, y
--      avisos_salientes por columna, sin reclamo_id, reclamado_por ni reclamado_hasta (el
--      reclamo es un dato de la entrega entre procesos, no del expediente).
--   7. Subir un clip original exige nombre de clip (<uid>/<uuid>/<uuid>.(mp4|webm), el que
--      genera la API) y cuota: storage_cuota_clips_disponible() admite 6 clips por hora por
--      carpeta <uid>/ en evidencias-clips-originales, el mismo cupo por sesión que el
--      limitador de clips de la API, sobre la política clips_insert_propia_carpeta vigente
--      (carpeta propia y dos niveles).
--   8. EXECUTE de las funciones de avisos: ningún rol de cliente ni service_role; cada una
--      solo para el rol de conexión que la usa. El ciclo de avisos del worker (reclamar el
--      lote, registrar el intento —también el de un aviso sin firma—, reconciliar decisiones
--      sin aviso y crearlo, soltar una entrega no intentada) ejecuta reclamar_avisos,
--      registrar_intento, liberar_reclamo_aviso y crear_aviso, y lee
--      configuraciones, reportes, custodia_eventos, clasificaciones, antifraude.scores,
--      vehiculos_reporte y avisos_salientes.
-- =============================================================================
begin;

-- Un candado ocupado (avisos_salientes, reportes) aborta la migración en 10 s en lugar de
-- dejarla esperando detrás del tráfico de producción.
set local lock_timeout = '10s';

-- -----------------------------------------------------------------------------
-- 1. Columnas de reclamo y de purga
-- -----------------------------------------------------------------------------
alter table public.avisos_salientes add column if not exists reclamo_id      uuid;
alter table public.avisos_salientes add column if not exists reclamado_por   text;
alter table public.avisos_salientes add column if not exists reclamado_hasta timestamptz;
alter table public.avisos_salientes add column if not exists purgado_en      timestamptz;

alter table public.avisos_salientes drop constraint if exists avisos_salientes_reclamo_coherente;
alter table public.avisos_salientes add constraint avisos_salientes_reclamo_coherente check (
  (reclamo_id is null) = (reclamado_hasta is null)
  and (reclamo_id is null) = (reclamado_por is null)
  and (reclamado_por is null or length(reclamado_por) between 1 and 80));

comment on column public.avisos_salientes.reclamo_id is
  'QTPillo: reclamo vigente de la entrega (reclamar_avisos/reclamar_aviso); registrar_intento y '
  'marcar_resultado lo exigen a qtpillo_api y qtpillo_worker y lo liberan.';
comment on column public.avisos_salientes.reclamado_hasta is
  'QTPillo: vencimiento del reclamo; vencido, el aviso vuelve a poder reclamarse.';
comment on column public.avisos_salientes.purgado_en is
  'QTPillo: cuándo la retención purgó el reporte del aviso; el cuerpo ya no lleva la placa, '
  'hash_cuerpo y la firma quedan nulos y el aviso no se reclama ni se reenvía.';

-- Un aviso purgado no conserva hash ni firma del cuerpo (permitirían recuperar la placa).
alter table public.avisos_salientes alter column hash_cuerpo drop not null;
alter table public.avisos_salientes drop constraint if exists avisos_salientes_hash;
alter table public.avisos_salientes add constraint avisos_salientes_hash check (
  (hash_cuerpo is not null and hash_cuerpo ~ '^[0-9a-f]{64}$')
  or (hash_cuerpo is null and purgado_en is not null));

create index if not exists avisos_salientes_actualizado_idx
  on public.avisos_salientes (actualizado_en desc, aviso_id desc);

-- actualizado_en refleja cambios del aviso, no el reclamo de una entrega.
create or replace function public.avisos_salientes_actualizado()
returns trigger
language plpgsql
set search_path = ''
as $$
begin
  if (to_jsonb(new) - array['reclamo_id', 'reclamado_por', 'reclamado_hasta', 'actualizado_en'])
     is distinct from
     (to_jsonb(old) - array['reclamo_id', 'reclamado_por', 'reclamado_hasta', 'actualizado_en']) then
    new.actualizado_en := now();
  end if;
  return new;
end;
$$;

comment on function public.avisos_salientes_actualizado() is
  'QTPillo: fija actualizado_en cuando cambia el aviso; reclamar o liberar la entrega no lo mueve.';

drop trigger if exists trg_avisos_salientes_actualizado on public.avisos_salientes;
create trigger trg_avisos_salientes_actualizado
  before update on public.avisos_salientes
  for each row execute function public.avisos_salientes_actualizado();

-- -----------------------------------------------------------------------------
-- 2. Reclamo de la entrega
-- -----------------------------------------------------------------------------
create or replace function public.reclamar_avisos(
  p_reclamante text,
  p_lote       integer default 50,
  p_segundos   integer default 120)
returns setof jsonb
language plpgsql
security definer
set search_path = ''
as $$
begin
  if p_reclamante is null or length(p_reclamante) not between 1 and 80 then
    raise exception using errcode = '22023', message = 'reclamante_invalido: de 1 a 80 caracteres';
  end if;
  if p_lote is null or p_lote not between 1 and 500
     or p_segundos is null or p_segundos not between 10 and 900 then
    raise exception using errcode = '22023',
      message = 'reclamo_invalido: lote de 1 a 500 y vigencia de 10 a 900 segundos';
  end if;

  return query
  with candidatos as (
    select a.aviso_id
      from public.avisos_salientes a
     where a.resultado = 'pendiente'
       and a.intentos < 3
       and a.purgado_en is null
       and (a.proximo_intento_en is null or a.proximo_intento_en <= now())
       and (a.reclamado_hasta is null or a.reclamado_hasta <= now())
     order by a.creado_en
     for update skip locked
     limit p_lote)
  update public.avisos_salientes a
     set reclamo_id      = gen_random_uuid(),
         reclamado_por   = p_reclamante,
         reclamado_hasta = now() + make_interval(secs => p_segundos)
    from candidatos c
   where a.aviso_id = c.aviso_id
  returning to_jsonb(a);
end;
$$;

comment on function public.reclamar_avisos(text, integer, integer) is
  'QTPillo: reclama para p_reclamante hasta p_lote avisos pendientes, vencidos, no purgados y sin '
  'reclamo vigente (por antigüedad, SKIP LOCKED) durante p_segundos y los devuelve con su '
  'reclamo_id. Solo qtpillo_worker.';

drop function if exists public.reclamar_aviso(uuid, text, integer);
create or replace function public.reclamar_aviso(
  p_aviso_id   uuid,
  p_reclamante text,
  p_segundos   integer default 120,
  p_manual     boolean default false)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_rol text := coalesce(nullif(current_setting('role', true), 'none'), session_user);
  v jsonb;
begin
  if p_reclamante is null or length(p_reclamante) not between 1 and 80
     or p_segundos is null or p_segundos not between 10 and 900 then
    raise exception using errcode = '22023',
      message = 'reclamo_invalido: reclamante de 1 a 80 caracteres y vigencia de 10 a 900 segundos';
  end if;
  -- El envío manual lo hace una persona a través de la API: solo qtpillo_api lo reclama.
  if coalesce(p_manual, false) and v_rol is distinct from 'qtpillo_api' then
    raise exception using errcode = '42501',
      message = 'reclamo_manual_no_autorizado: el modo manual es de qtpillo_api';
  end if;

  if coalesce(p_manual, false) then
    -- Envío de una persona: pendiente (aun en espera entre reintentos) o no_enviado, sin
    -- mirar el presupuesto automático; nunca un aviso con reclamo vigente de otro proceso.
    update public.avisos_salientes a
       set reclamo_id      = gen_random_uuid(),
           reclamado_por   = p_reclamante,
           reclamado_hasta = now() + make_interval(secs => p_segundos)
     where a.aviso_id = p_aviso_id
       and a.resultado in ('pendiente', 'no_enviado')
       and a.purgado_en is null
       and (a.reclamado_hasta is null or a.reclamado_hasta <= now())
    returning to_jsonb(a) into v;
  else
    update public.avisos_salientes a
       set reclamo_id      = gen_random_uuid(),
           reclamado_por   = p_reclamante,
           reclamado_hasta = now() + make_interval(secs => p_segundos)
     where a.aviso_id = p_aviso_id
       and a.resultado = 'pendiente'
       and a.intentos < 3
       and a.purgado_en is null
       and (a.proximo_intento_en is null or a.proximo_intento_en <= now())
       and (a.reclamado_hasta is null or a.reclamado_hasta <= now())
    returning to_jsonb(a) into v;
  end if;
  return v;
end;
$$;

comment on function public.reclamar_aviso(uuid, text, integer, boolean) is
  'QTPillo: reclama un aviso concreto y devuelve la fila con su reclamo_id, o NULL si no se pudo '
  '(otro proceso tiene un reclamo vigente o el aviso no está disponible). Por turno (p_manual '
  'false): pendiente, con intentos por delante y vencido, para el primer intento en línea de la '
  'API. Manual (p_manual true, solo qtpillo_api): pendiente o no_enviado, sin esperar '
  'proximo_intento_en ni mirar el presupuesto automático. Nunca un aviso purgado.';

-- Exigencia común del reclamo para los roles de conexión; el owner (migraciones, pruebas,
-- mantenimiento) registra sin reclamo.
create or replace function public.aviso_exigir_reclamo(p_fila public.avisos_salientes, p_reclamo_id uuid)
returns void
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  v_rol text := coalesce(nullif(current_setting('role', true), 'none'), session_user);
begin
  if p_reclamo_id is null and v_rol not in ('qtpillo_api', 'qtpillo_worker') then
    return;
  end if;
  if p_reclamo_id is null
     or p_fila.reclamo_id is distinct from p_reclamo_id
     or p_fila.reclamado_hasta is null
     or p_fila.reclamado_hasta <= now() then
    raise exception using errcode = 'P0001',
      message = 'aviso_sin_reclamo: el aviso ' || coalesce(p_fila.aviso_id::text, 'inexistente')
                || ' no tiene un reclamo vigente con ese reclamo_id';
  end if;
end;
$$;

comment on function public.aviso_exigir_reclamo(public.avisos_salientes, uuid) is
  'QTPillo: guarda del reclamo de entrega. qtpillo_api y qtpillo_worker deben pasar el '
  'reclamo_id vigente del aviso (aviso_sin_reclamo, P0001).';

-- Suelta un reclamo vigente sin registrar intento: una entrega que no llegó a intentarse
-- (destino ocupado) no deja el aviso bloqueado hasta que el reclamo venza.
create or replace function public.liberar_reclamo_aviso(p_aviso_id uuid, p_reclamo_id uuid)
returns boolean
language plpgsql
security definer
set search_path = ''
as $$
begin
  if p_reclamo_id is null then
    return false;
  end if;
  update public.avisos_salientes a
     set reclamo_id = null,
         reclamado_por = null,
         reclamado_hasta = null
   where a.aviso_id = p_aviso_id
     and a.reclamo_id = p_reclamo_id
     and a.reclamado_hasta > now();
  return found;
end;
$$;

comment on function public.liberar_reclamo_aviso(uuid, uuid) is
  'QTPillo: libera el reclamo del aviso si p_reclamo_id es el vigente y devuelve true; false si '
  'no lo es (vencido, de otro proceso o inexistente). No registra intento ni toca el estado. '
  'qtpillo_api y qtpillo_worker.';

-- -----------------------------------------------------------------------------
-- 3. registrar_intento y marcar_resultado con reclamo
-- -----------------------------------------------------------------------------
drop function if exists public.registrar_intento(uuid, integer, boolean, text);
create or replace function public.registrar_intento(
  p_aviso_id    uuid,
  p_http_status integer,
  p_ok          boolean,
  p_error       text,
  p_reclamo_id  uuid default null)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_fila public.avisos_salientes%rowtype;
  v_n smallint;
begin
  select * into v_fila from public.avisos_salientes a where a.aviso_id = p_aviso_id for update;
  if not found then
    raise exception 'aviso_inexistente: %', p_aviso_id;
  end if;
  if v_fila.purgado_en is not null then
    raise exception 'aviso_purgado: el reporte del aviso % se purgo', p_aviso_id;
  end if;
  perform public.aviso_exigir_reclamo(v_fila, p_reclamo_id);
  if v_fila.resultado <> 'pendiente' then
    raise exception 'aviso_cerrado: % ya esta %', p_aviso_id, v_fila.resultado;
  end if;
  if v_fila.intentos >= 3 then
    raise exception 'aviso_intentos_agotados: %', p_aviso_id;
  end if;
  v_n := v_fila.intentos + 1;
  insert into public.avisos_intentos (aviso_id, intento_n, http_status, ok, error)
  values (p_aviso_id, v_n, p_http_status, p_ok, p_error);
  update public.avisos_salientes a
     set intentos = v_n,
         resultado = case when p_ok then 'enviado'
                          when v_n >= 3 then 'no_enviado'
                          else 'pendiente' end,
         proximo_intento_en = case when not p_ok and v_n < 3
                                   then now() + (case when v_n = 1 then interval '60 seconds'
                                                      else interval '300 seconds' end)
                                   else null end,
         ultimo_error = case when p_ok then null else p_error end,
         reclamo_id = null,
         reclamado_por = null,
         reclamado_hasta = null
   where a.aviso_id = p_aviso_id
   returning * into v_fila;
  if v_fila.resultado = 'enviado' then
    insert into public.auditoria_log
      (actor_tipo, rol, accion, objeto_tipo, objeto_id, reporte_id, resultado, detalle)
    values ('sistema', 'sistema', 'webhook.enviado', 'aviso', p_aviso_id, v_fila.reporte_id, 'ok',
            jsonb_build_object('aviso_id', p_aviso_id::text, 'intentos', v_fila.intentos));
  elsif v_fila.resultado = 'no_enviado' then
    insert into public.auditoria_log
      (actor_tipo, rol, accion, objeto_tipo, objeto_id, reporte_id, resultado, detalle)
    values ('sistema', 'sistema', 'webhook.no_enviado', 'aviso', p_aviso_id, v_fila.reporte_id, 'error',
            jsonb_build_object('aviso_id', p_aviso_id::text, 'intentos', v_fila.intentos));
  end if;
  return to_jsonb(v_fila);
end;
$$;

comment on function public.registrar_intento(uuid, integer, boolean, text, uuid) is
  'QTPillo: registra un intento automático (tope tres, espera 60 s y 300 s, cierre en '
  'no_enviado) con el reclamo vigente (aviso_sin_reclamo) y lo libera. Un aviso purgado no '
  'registra intentos (aviso_purgado).';

drop function if exists public.marcar_resultado(uuid, text);
create or replace function public.marcar_resultado(
  p_aviso_id   uuid,
  p_resultado  text,
  p_reclamo_id uuid default null)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_fila public.avisos_salientes%rowtype;
begin
  if p_resultado not in ('enviado', 'no_enviado') then
    raise exception 'aviso_transicion_invalida: un aviso se cierra como enviado o no_enviado, no %',
      p_resultado;
  end if;
  select * into v_fila from public.avisos_salientes a where a.aviso_id = p_aviso_id for update;
  if not found then
    raise exception 'aviso_inexistente: %', p_aviso_id;
  end if;
  perform public.aviso_exigir_reclamo(v_fila, p_reclamo_id);
  if v_fila.resultado <> 'pendiente' then
    raise exception 'aviso_transicion_invalida: % esta % y solo se cierra un aviso pendiente',
      p_aviso_id, v_fila.resultado;
  end if;
  update public.avisos_salientes a
     set resultado = p_resultado,
         proximo_intento_en = null,
         ultimo_error = case when p_resultado = 'no_enviado' then 'firma_no_disponible' else a.ultimo_error end,
         reclamo_id = null,
         reclamado_por = null,
         reclamado_hasta = null
   where a.aviso_id = p_aviso_id
   returning * into v_fila;
  if p_resultado = 'no_enviado' then
    insert into public.auditoria_log
      (actor_tipo, rol, accion, objeto_tipo, objeto_id, reporte_id, resultado, detalle)
    values ('sistema', 'sistema', 'webhook.no_enviado', 'aviso', p_aviso_id, v_fila.reporte_id, 'error',
            jsonb_build_object('aviso_id', p_aviso_id::text, 'motivo', 'firma_no_disponible'));
  end if;
  return to_jsonb(v_fila);
end;
$$;

comment on function public.marcar_resultado(uuid, text, uuid) is
  'QTPillo: cierre directo de un aviso pendiente como enviado o no_enviado (p. ej. firma '
  'imposible) con el reclamo vigente; nunca reabre un aviso cerrado (aviso_transicion_invalida).';

-- -----------------------------------------------------------------------------
-- 4. Aviso purgado: consulta y rechazo del reenvío manual
-- -----------------------------------------------------------------------------
create or replace function public.aviso_purgado(p_aviso_id uuid)
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select a.purgado_en is not null from public.avisos_salientes a where a.aviso_id = p_aviso_id;
$$;

comment on function public.aviso_purgado(uuid) is
  'QTPillo: true si el reporte del aviso se purgó (el aviso no se reenvía), false si no, NULL si '
  'el aviso no existe.';

drop function if exists public.registrar_intervencion_manual(uuid, uuid, text, text, text, boolean, integer, text, text);
create or replace function public.registrar_intervencion_manual(
  p_aviso_id uuid, p_lote_id uuid, p_accion text, p_actor_sub text, p_actor_rol text,
  p_ok boolean, p_http_status integer, p_causa text, p_error text,
  p_reclamo_id uuid default null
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
  -- El reporte del aviso se purgó: el cuerpo ya no lleva la placa y no se reenvía.
  if v_aviso.purgado_en is not null then
    raise exception 'aviso_purgado: el reporte del aviso % se purgo; no se reenvia', p_aviso_id;
  end if;
  -- qtpillo_api pasa el reclamo vigente que tomó reclamar_aviso en modo manual.
  perform public.aviso_exigir_reclamo(v_aviso, p_reclamo_id);
  insert into public.avisos_intervenciones_manuales
    (aviso_id, lote_id, accion, actor_sub, actor_rol, ok, http_status, causa_visible, error_visible)
  values
    (p_aviso_id, p_lote_id, p_accion, p_actor_sub, p_actor_rol, p_ok, p_http_status, v_causa, p_error);
  -- El UPDATE no toca `intentos`: el éxito manual mueve a enviado; el fallo manual conserva el estado y el
  -- programador automático (pendiente con intentos < 3) sigue vigente. El reclamo usado se libera.
  update public.avisos_salientes a
     set resultado = case when p_ok then 'enviado' else a.resultado end,
         ultimo_error = case when p_ok then null else p_error end,
         proximo_intento_en = case when p_ok then null else a.proximo_intento_en end,
         reclamo_id = case when p_reclamo_id is not null then null else a.reclamo_id end,
         reclamado_por = case when p_reclamo_id is not null then null else a.reclamado_por end,
         reclamado_hasta = case when p_reclamo_id is not null then null else a.reclamado_hasta end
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

comment on function public.registrar_intervencion_manual(uuid, uuid, text, text, text, boolean, integer, text, text, uuid) is
  'QTPillo: registra una acción manual auditada sobre un aviso y, si tuvo éxito, lo mueve a enviado. Nunca '
  'modifica avisos_salientes.intentos. Un aviso de un reporte purgado se rechaza (aviso_purgado). '
  'qtpillo_api debe pasar el reclamo vigente (aviso_sin_reclamo), que se libera.';

-- -----------------------------------------------------------------------------
-- 5. Registros append-only con la única excepción de la retención
-- -----------------------------------------------------------------------------
-- SECURITY INVOKER: dentro de ejecutar_retencion() (SECURITY DEFINER) current_user es el
-- owner; ningún rol de aplicación tiene DELETE sobre estas tablas.
create or replace function public.avisos_append_only()
returns trigger
language plpgsql
set search_path = ''
as $$
begin
  if tg_op = 'DELETE'
     and coalesce(current_setting('qtpillo.retencion_avisos', true), '') = 'on'
     and current_user = (select t.tableowner from pg_catalog.pg_tables t
                          where t.schemaname = tg_table_schema and t.tablename = tg_table_name) then
    return old;
  end if;
  raise exception 'mutacion_prohibida: la tabla %.% es append-only', tg_table_schema, tg_table_name
    using errcode = 'raise_exception';
end;
$$;

comment on function public.avisos_append_only() is
  'QTPillo: avisos_intentos y avisos_intervenciones_manuales son append-only; solo la retención '
  '(owner, marca qtpillo.retencion_avisos) borra filas.';

drop trigger if exists trg_avisos_intentos_append_only on public.avisos_intentos;
create trigger trg_avisos_intentos_append_only
  before update or delete on public.avisos_intentos
  for each row execute function public.avisos_append_only();

drop trigger if exists trg_avisos_intervenciones_append_only on public.avisos_intervenciones_manuales;
create trigger trg_avisos_intervenciones_append_only
  before update or delete on public.avisos_intervenciones_manuales
  for each row execute function public.avisos_append_only();

-- -----------------------------------------------------------------------------
-- 6. Política de retención de los avisos
-- -----------------------------------------------------------------------------
insert into public.politicas_retencion (clave, tipo_dato, dias, desde_evento, accion, base_legal, activa)
values ('avisos_salientes', 'avisos salientes, sus intentos e intervenciones manuales', 365, 'creado',
        'borrar_filas',
        'Ley 1581/2012 art. 4 lit. g; mismo plazo que el expediente que notifican [DEFAULT]', true)
on conflict (clave) do nothing;


-- -----------------------------------------------------------------------------
-- 7. Retención: avisos de los reportes purgados y política avisos_salientes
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
  rc         record;
  v_url      text;
  v_key      text;
  v_req      bigint;
  v_result   jsonb := '{}'::jsonb;
  v_n        integer;
  v_n_clip   integer;
  v_n_foto   integer;
  v_n_temp   integer;
  v_avisos   uuid[];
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
    -- avisos_salientes: borra los avisos, sus intentos y sus intervenciones
    -- ---------------------------------------------------------------------
    elsif pol.clave = 'avisos_salientes' and pol.accion = 'borrar_filas' then
      select coalesce(array_agg(x.aviso_id), array[]::uuid[]) into v_avisos
        from (select a.aviso_id
                from public.avisos_salientes a
               where a.creado_en < now() - make_interval(days => pol.dias)
               order by a.creado_en
               limit v_lote) x;
      if cardinality(v_avisos) > 0 then
        -- Los dos registros append-only admiten este DELETE del owner con la marca.
        perform set_config('qtpillo.retencion_avisos', 'on', true);
        delete from public.avisos_intentos i where i.aviso_id = any (v_avisos);
        delete from public.avisos_intervenciones_manuales m where m.aviso_id = any (v_avisos);
        delete from public.avisos_salientes a where a.aviso_id = any (v_avisos);
        perform set_config('qtpillo.retencion_avisos', '', true);
      end if;
      v_result := v_result || jsonb_build_object(pol.clave, cardinality(v_avisos));

    -- ---------------------------------------------------------------------
    -- expediente / reporte_descartado: vacía lo identificable, conserva la cadena.
    -- Además arrastra el ciclo de vida del video del reporte: objetos y filas de
    -- reportes_clips y clips_fotogramas, y sus videos temporales.
    -- ---------------------------------------------------------------------
    elsif pol.accion = 'purgar_reporte' then
      v_n := 0;
      v_n_clip := 0;
      v_n_foto := 0;
      v_n_temp := 0;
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
        -- Clip original: pide el borrado del objeto WORM y elimina su fila.
        for rc in
          select c.reporte_id, c.ruta_storage, c.sha256_servidor
            from public.reportes_clips c
           where c.reporte_id = r.id
        loop
          perform public.emitir_custodia(
            r.id, 'retencion_solicitada', 'sistema', null, 'evidencia', rc.reporte_id,
            jsonb_build_object('politica', pol.clave, 'dias', pol.dias, 'objeto', 'clip',
                               'bucket', 'evidencias-clips-originales', 'sha256', rc.sha256_servidor));
          if not p_simular then
            select net.http_delete(
                     url     := v_url || '/storage/v1/object/evidencias-clips-originales/' || rc.ruta_storage,
                     headers := jsonb_build_object('Authorization', 'Bearer ' || v_key))
              into v_req;
          end if;
          delete from public.reportes_clips c where c.reporte_id = rc.reporte_id;
          v_n_clip := v_n_clip + 1;
        end loop;

        -- Fotogramas anonimizados: borra el objeto derivado y su fila.
        for rc in
          select f.id, f.ruta_storage, f.sha256
            from public.clips_fotogramas f
           where f.reporte_id = r.id
        loop
          perform public.emitir_custodia(
            r.id, 'retencion_solicitada', 'sistema', null, 'evidencia', rc.id,
            jsonb_build_object('politica', pol.clave, 'dias', pol.dias, 'objeto', 'fotograma',
                               'bucket', 'evidencias-derivadas', 'sha256', rc.sha256));
          if not p_simular then
            select net.http_delete(
                     url     := v_url || '/storage/v1/object/evidencias-derivadas/' || rc.ruta_storage,
                     headers := jsonb_build_object('Authorization', 'Bearer ' || v_key))
              into v_req;
          end if;
          delete from public.clips_fotogramas f where f.id = rc.id;
          v_n_foto := v_n_foto + 1;
        end loop;

        -- Videos temporales del reporte: borra el objeto efímero y su fila.
        for rc in
          select t.id, t.ruta_storage
            from public.clips_videos_temporales t
           where t.reporte_id = r.id
        loop
          perform public.emitir_custodia(
            r.id, 'retencion_solicitada', 'sistema', null, 'evidencia', rc.id,
            jsonb_build_object('politica', pol.clave, 'dias', pol.dias, 'objeto', 'video_temporal',
                               'bucket', 'evidencias-videos-temporales'));
          if not p_simular then
            select net.http_delete(
                     url     := v_url || '/storage/v1/object/evidencias-videos-temporales/' || rc.ruta_storage,
                     headers := jsonb_build_object('Authorization', 'Bearer ' || v_key))
              into v_req;
          end if;
          delete from public.clips_videos_temporales t where t.id = rc.id;
          v_n_temp := v_n_temp + 1;
        end loop;

        delete from public.contexto_reporte c where c.reporte_id = r.id;
        update public.vehiculos_reporte v set placa = null where v.reporte_id = r.id;
        -- El motivo es texto libre de hasta 2000 caracteres escrito por una persona y
        -- puede contener datos de terceros. Su hash ya está en la cadena, así que
        -- anular el texto conserva la PRUEBA sin conservar el dato.
        update public.decisiones d set motivo = null where d.reporte_id = r.id;
        -- El aviso saliente pierde la placa y, con ella, hash_cuerpo y la firma (permitirían
        -- recuperarla); conserva destino, fechas, resultado e intentos, queda purgado y no se
        -- reclama ni se reenvía.
        update public.avisos_salientes a
           set cuerpo = a.cuerpo #- '{vehiculo,placa}',
               hash_cuerpo = null,
               firma_b64 = null,
               purgado_en = now(),
               reclamo_id = null,
               reclamado_por = null,
               reclamado_hasta = null
         where a.reporte_id = r.id
           and a.purgado_en is null;

        -- Constancia de QUÉ se anonimizó y bajo qué política, antes del cambio de estado
        -- (que emite reporte_purgado por su propio trigger).
        perform public.emitir_custodia(
          r.id, 'retencion_datos_anonimizados', 'sistema', null, 'politica_retencion', pol.id,
          jsonb_build_object('politica', pol.clave, 'dias', pol.dias,
                             'campos', jsonb_build_array('descripcion_ciudadano', 'ubicacion',
                                                         'contexto_reporte', 'placa', 'motivo',
                                                         'metadatos_captura', 'avisos_salientes')));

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
      v_result := v_result || jsonb_build_object(pol.clave, v_n)
                          || jsonb_build_object('clips_originales',
                               coalesce((v_result ->> 'clips_originales')::integer, 0) + v_n_clip)
                          || jsonb_build_object('clips_fotogramas',
                               coalesce((v_result ->> 'clips_fotogramas')::integer, 0) + v_n_foto)
                          || jsonb_build_object('clips_temporales',
                               coalesce((v_result ->> 'clips_temporales')::integer, 0) + v_n_temp);
    end if;

  end loop;

  -- ---------------------------------------------------------------------
  -- Videos temporales vencidos por su propio TTL (expira_en pasado) o ya marcados
  -- vencido: independientes del reporte. El TTL lo fija el worker; aquí no hay plazo nuevo.
  -- ---------------------------------------------------------------------
  v_n_temp := 0;
  for rc in
    select t.id, t.reporte_id, t.ruta_storage
      from public.clips_videos_temporales t
     where t.estado = 'vencido'
        or (t.estado = 'listo' and t.expira_en is not null and t.expira_en < now())
     order by t.expira_en
     limit v_lote
  loop
    perform public.emitir_custodia(
      rc.reporte_id, 'retencion_solicitada', 'sistema', null, 'evidencia', rc.id,
      jsonb_build_object('politica', 'video_temporal_vencido', 'objeto', 'video_temporal',
                         'bucket', 'evidencias-videos-temporales'));
    if not p_simular then
      select net.http_delete(
               url     := v_url || '/storage/v1/object/evidencias-videos-temporales/' || rc.ruta_storage,
               headers := jsonb_build_object('Authorization', 'Bearer ' || v_key))
        into v_req;
    end if;
    delete from public.clips_videos_temporales t where t.id = rc.id;
    v_n_temp := v_n_temp + 1;
  end loop;
  v_result := v_result || jsonb_build_object('clips_temporales_vencidos', v_n_temp);

  -- Huérfanos de Storage: los purga también el job horario storage_huerfanos_purgar.
  if not p_simular then
    v_result := v_result || jsonb_build_object('huerfanos_storage',
                                               public.purgar_huerfanos_storage(1000));
  end if;

  return v_result || jsonb_build_object('simulado', p_simular, 'ejecutado_en', now());
end;
$$;

revoke all on function public.ejecutar_retencion(boolean)
  from public, anon, authenticated, service_role, qtpillo_api, qtpillo_worker, qtpillo_simulador;

comment on function public.ejecutar_retencion(boolean) is
  'QTPillo: aplica las políticas activas de politicas_retencion (binarios, PII, auditoría, '
  'avisos salientes y purga de expedientes). Al purgar un reporte borra también los objetos y '
  'filas de video (reportes_clips, clips_fotogramas y sus videos temporales) y deja sus avisos '
  'salientes sin placa, hash ni firma; además purga los videos temporales con expira_en pasado. '
  'Acota cada política por lote; los huérfanos los purga purgar_huerfanos_storage(1000). La forma '
  'de salida conserva simulado/ejecutado_en y suma conteos de video. Solo pg_cron (owner).';

-- Los avisos de reportes ya purgados pierden la placa, el hash y la firma del cuerpo.
update public.avisos_salientes a
   set cuerpo = a.cuerpo #- '{vehiculo,placa}',
       hash_cuerpo = null,
       firma_b64 = null,
       purgado_en = coalesce(rp.purgado_en, now()),
       reclamo_id = null,
       reclamado_por = null,
       reclamado_hasta = null
  from public.reportes rp
 where rp.id = a.reporte_id
   and rp.estado = 'purgado'
   and a.purgado_en is null;

-- -----------------------------------------------------------------------------
-- 8. Lectura por columna de las intervenciones manuales
-- -----------------------------------------------------------------------------
-- El REVOKE de tabla retira también los privilegios por columna; authenticated lee la
-- intervención sin el identificador de quien la hizo.
revoke select on public.avisos_intervenciones_manuales from authenticated;
grant select (id, aviso_id, lote_id, accion, actor_rol, iniciado_en, ok, http_status,
              causa_visible, error_visible)
  on public.avisos_intervenciones_manuales to authenticated;

-- authenticated (validación y administración, por RLS) lee el aviso sin su reclamo.
revoke select on public.avisos_salientes from authenticated;
grant select (aviso_id, reporte_id, evento_id, numero_expediente, estado_notificado, accion,
              cuerpo, hash_cuerpo, firma_b64, kid, huella, destino, url, resultado, intentos,
              creado_en, actualizado_en, proximo_intento_en, ultimo_error, purgado_en)
  on public.avisos_salientes to authenticated;

-- -----------------------------------------------------------------------------
-- 9. EXECUTE de las funciones de avisos
-- -----------------------------------------------------------------------------
do $$
declare
  f text;
begin
  foreach f in array array[
    'public.crear_aviso(uuid, bigint, text, text, jsonb, text, text, text, text, text, text, uuid)',
    'public.registrar_intento(uuid, integer, boolean, text, uuid)',
    'public.marcar_resultado(uuid, text, uuid)',
    'public.reclamar_avisos(text, integer, integer)',
    'public.reclamar_aviso(uuid, text, integer, boolean)',
    'public.aviso_exigir_reclamo(public.avisos_salientes, uuid)',
    'public.liberar_reclamo_aviso(uuid, uuid)',
    'public.aviso_purgado(uuid)',
    'public.avisos_salientes_actualizado()',
    'public.avisos_append_only()',
    'public.causa_visible_desde(text)',
    'public.registrar_intervencion_manual(uuid, uuid, text, text, text, boolean, integer, text, text, uuid)',
    'public.registrar_evento_masivo(uuid, text, text, text, integer, integer, integer)',
    'public.historial_aviso(uuid)',
    'public.estadisticas_avisos(timestamptz, timestamptz)']
  loop
    execute format('revoke all on function %s from public, anon, authenticated, service_role, '
                   'qtpillo_api, qtpillo_worker, qtpillo_simulador', f);
  end loop;
end
$$;

grant execute on function public.crear_aviso(uuid, bigint, text, text, jsonb, text, text, text, text, text, text, uuid)
  to qtpillo_api, qtpillo_worker;
grant execute on function public.registrar_intento(uuid, integer, boolean, text, uuid) to qtpillo_api, qtpillo_worker;
grant execute on function public.marcar_resultado(uuid, text, uuid) to qtpillo_api;
grant execute on function public.reclamar_avisos(text, integer, integer) to qtpillo_worker;
grant execute on function public.reclamar_aviso(uuid, text, integer, boolean) to qtpillo_api;
grant execute on function public.liberar_reclamo_aviso(uuid, uuid) to qtpillo_api, qtpillo_worker;
grant execute on function public.aviso_purgado(uuid) to qtpillo_api;
grant execute on function public.causa_visible_desde(text) to qtpillo_api;
grant execute on function public.registrar_intervencion_manual(uuid, uuid, text, text, text, boolean, integer, text, text, uuid)
  to qtpillo_api;
grant execute on function public.registrar_evento_masivo(uuid, text, text, text, integer, integer, integer)
  to qtpillo_api;
grant execute on function public.historial_aviso(uuid) to qtpillo_api;
grant execute on function public.estadisticas_avisos(timestamptz, timestamptz) to qtpillo_api;

-- -----------------------------------------------------------------------------
-- 10. Clips: cuota de subida
-- -----------------------------------------------------------------------------
-- 6 clips por hora por carpeta, el mismo cupo por sesión que el limitador de clips de la API
-- (clips_por_hora): un clip pesa hasta 32 MiB. Cuenta por prefijo de nombre en collation "C",
-- como la cuota de originales, y se corta en el cupo.
create or replace function public.storage_cuota_clips_disponible()
returns boolean
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  v_uid uuid := (select auth.uid());
  v_max constant integer := 6;
  v_n   integer;
begin
  if v_uid is null then
    return false;
  end if;
  select count(*) into v_n
    from (select 1
            from storage.objects o
           where o.bucket_id = 'evidencias-clips-originales'
             and o.name collate "C" >= (v_uid::text || '/')
             and o.name collate "C" <  (v_uid::text || '0')
             and o.created_at >= now() - interval '60 minutes'
             and public.storage_objeto_vigente(to_jsonb(o))
           limit v_max) s;
  return v_n < v_max;
end;
$$;

comment on function public.storage_cuota_clips_disponible() is
  'QTPillo: true si la sesión puede subir otro clip: menos de 6 objetos vigentes de su carpeta '
  '<uid>/ en evidencias-clips-originales creados en la última hora (el cupo por sesión del '
  'limitador de clips de la API). La usa clips_insert_propia_carpeta. Sin sesión, false.';

revoke all on function public.storage_cuota_clips_disponible()
  from public, anon, authenticated, service_role, qtpillo_api, qtpillo_worker, qtpillo_simulador;
grant execute on function public.storage_cuota_clips_disponible() to authenticated;

-- La política vigente (carpeta propia, dos niveles) más el nombre de clip que genera la API y
-- la cuota.
drop policy if exists clips_insert_propia_carpeta on storage.objects;
create policy clips_insert_propia_carpeta on storage.objects
  for insert to authenticated
  with check (
    bucket_id = 'evidencias-clips-originales'
    and (storage.foldername(name))[1] = (select auth.uid())::text
    and array_length(storage.foldername(name), 1) = 2
    and name ~ ('^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/'
                || '[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/'
                || '[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}'
                || '[.](mp4|webm)$')
    and (select public.storage_cuota_clips_disponible())
  );

commit;

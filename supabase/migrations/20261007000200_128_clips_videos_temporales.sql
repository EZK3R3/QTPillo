-- =============================================================================
-- QTPillo · lote 128 · video anonimizado temporal del clip (CA-backoffice-visor-secuencia)
-- Fuente: Engram #7795 (CA) · #7798 (plan rev 1, D1/D2/D3/D7)
-- Depende de: 119_clips_storage (bucket WORM), 120_reportes_clips, 127_clips_fotogramas,
--             03_roles_helpers (app_es_validador/app_rol), 10_custodia_auditoria (auditoria_log)
-- Idempotente: sí (create table/index/bucket if not exists + drop policy/function if exists)
-- =============================================================================
-- Estado observable del video COMPLETO anonimizado que un validador pide BAJO DEMANDA.
-- No reemplaza la lectura de la secuencia (clips_fotogramas, lote 127) ni toca el clip
-- original WORM: el mp4 temporal se genera en el worker, se sube al bucket privado
-- evidencias-videos-temporales y se entrega por URL firmada de vida corta. Su vencimiento
-- es lógico (expira_en) y su limpieza la ejecuta el worker (`purgar_videos_vencidos`).
--
-- Heurística `colisión de versión de migración` aplicada antes de crear (D2): se verificó
-- contra el remoto con `select to_regclass('public.clips_videos_temporales')` → NULL, es
-- decir la INTENCIÓN (tabla/bucket/RPCs) no estaba aplicada. El lote 128 sigue libre
-- (127 es el último local) y los lotes 129-131 permanecen reservados.
--
-- Forma de ruta del objeto temporal (contrato del worker):
--   <uid>/<reporte_id>/<uuid>_temporal.mp4, en el bucket evidencias-videos-temporales.
-- El sufijo `_temporal.mp4` distingue la copia efímera del clip original y evita
-- reutilizar rutas entre solicitudes del mismo reporte (nueva solicitud = nueva fila/ruta).
-- =============================================================================

-- -----------------------------------------------------------------------------
-- 1. Bucket privado del video temporal
-- -----------------------------------------------------------------------------
-- SIN NINGUNA política de Storage para roles de cliente: la RLS deniega por ausencia.
-- Solo el worker escribe/borra con service_role y la API firma la lectura con service_role
-- DESPUÉS de auditar (`url_video_temporal`). Mismo criterio que el bucket `dataset`.
insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values
  ('evidencias-videos-temporales', 'evidencias-videos-temporales', false, 67108864,
   array['video/mp4'])
on conflict (id) do update
  set public             = excluded.public,
      file_size_limit    = excluded.file_size_limit,
      allowed_mime_types = excluded.allowed_mime_types;

-- storage.objects pertenece a supabase_storage_admin en Supabase hospedado: no se le
-- aplican COMMENT ON desde postgres. La garantía la fijan la ausencia de políticas y el
-- uso exclusivo de service_role; su documentación permanece en este archivo.

-- -----------------------------------------------------------------------------
-- 2. Tabla clips_videos_temporales
-- -----------------------------------------------------------------------------
create table if not exists public.clips_videos_temporales (
  id             uuid primary key default gen_random_uuid(),
  reporte_id     uuid not null references public.reportes(id) on delete cascade,
  solicitado_por uuid not null,
  ruta_storage   text not null unique,
  sha256         char(64),
  tamano_bytes   integer,
  mime           text not null default 'video/mp4',
  estado         text not null default 'pendiente',
  expira_en      timestamptz,
  intento_n      integer not null default 1,
  error_codigo   text,
  creado_en      timestamptz not null default now(),
  constraint clips_videos_temporales_estado check (
    estado in ('pendiente', 'generando', 'listo', 'fallido', 'vencido')),
  constraint clips_videos_temporales_mime check (mime in ('video/mp4')),
  constraint clips_videos_temporales_ruta_formato check (
    ruta_storage ~ '^[0-9a-f-]{36}/[0-9a-f-]{36}/[0-9a-f-]{36}_temporal\.mp4$'),
  constraint clips_videos_temporales_sha_formato check (
    sha256 is null or sha256 ~ '^[0-9a-f]{64}$'),
  constraint clips_videos_temporales_tamano_rango check (
    tamano_bytes is null or tamano_bytes between 1 and 67108864),
  constraint clips_videos_temporales_intento_rango check (intento_n between 1 and 10)
);

-- Una solicitud ACTIVA por reporte (pendiente/generando/listo); vencido/fallido permiten
-- una nueva. La UNIQUE parcial es la garantía de "no dos generaciones simultáneas".
create unique index if not exists clips_videos_temporales_activa_uq
  on public.clips_videos_temporales (reporte_id)
  where estado in ('pendiente', 'generando', 'listo');

create index if not exists clips_videos_temporales_reporte_idx
  on public.clips_videos_temporales (reporte_id);
create index if not exists clips_videos_temporales_expira_idx
  on public.clips_videos_temporales (expira_en);

comment on table public.clips_videos_temporales is
  'QTPillo: estado observable del video anonimizado temporal pedido por un validador para un '
  'reporte. Una solicitud activa por reporte (UNIQUE parcial); vencida o fallida habilita otra. '
  'La copia vive en el bucket privado evidencias-videos-temporales y no se retiene tras expira_en.';
comment on column public.clips_videos_temporales.reporte_id is
  'QTPillo: reporte dueño del video temporal; FK con ON DELETE CASCADE. Toda consulta filtra por él.';
comment on column public.clips_videos_temporales.solicitado_por is
  'QTPillo: uid del validador que solicitó la generación; solo para auditoría, nunca se expone.';
comment on column public.clips_videos_temporales.ruta_storage is
  'QTPillo: clave del objeto en evidencias-videos-temporales, <uid>/<reporte_id>/<uuid>_temporal.mp4.';
comment on column public.clips_videos_temporales.sha256 is
  'QTPillo: sha256 hex del mp4 anonimizado; NULL mientras no esté listo.';
comment on column public.clips_videos_temporales.estado is
  'QTPillo: pendiente→generando→listo | fallido | vencido. vencido lo marca la API/RPC al detectar expira_en pasada.';
comment on column public.clips_videos_temporales.expira_en is
  'QTPillo: instante de vencimiento lógico (fin de generación + TTL configurable). NULL mientras no esté listo.';
comment on column public.clips_videos_temporales.error_codigo is
  'QTPillo: código operativo del último fallo (etapa/código), sin PII ni rutas.';

-- -----------------------------------------------------------------------------
-- 3. RLS y grants (espejo del lote 127)
-- -----------------------------------------------------------------------------
alter table public.clips_videos_temporales enable row level security;

drop policy if exists clips_videos_temporales_select_backoffice on public.clips_videos_temporales;
create policy clips_videos_temporales_select_backoffice on public.clips_videos_temporales
  for select to authenticated using ((select public.app_es_validador()));

drop policy if exists clips_videos_temporales_select_api on public.clips_videos_temporales;
create policy clips_videos_temporales_select_api on public.clips_videos_temporales
  for select to qtpillo_api using (true);

drop policy if exists clips_videos_temporales_select_worker on public.clips_videos_temporales;
create policy clips_videos_temporales_select_worker on public.clips_videos_temporales
  for select to qtpillo_worker using (true);

revoke all on public.clips_videos_temporales from anon, authenticated;
grant select on public.clips_videos_temporales to authenticated, qtpillo_api, qtpillo_worker;

-- -----------------------------------------------------------------------------
-- 4. RPC registrar_acceso_fotograma_clip
-- -----------------------------------------------------------------------------
-- Lectura de un fotograma anonimizado de la secuencia: autoriza validador, verifica que el
-- fotograma existe y deja constancia en auditoria_log SIN ruta/sha/URL. Devuelve el bucket y
-- la ruta para que la API firme la URL corta después de auditar. Nunca devuelve el original.
drop function if exists public.registrar_acceso_fotograma_clip(uuid);
create or replace function public.registrar_acceso_fotograma_clip(p_fotograma_id uuid)
returns table (bucket text, ruta_storage text, ttl_segundos integer)
language plpgsql
security definer
set search_path = ''
as $$
declare
  f     public.clips_fotogramas%rowtype;
  v_uid uuid := (select auth.uid());
  v_rol public.rol_usuario := public.app_rol();
begin
  if not public.app_es_validador() then
    raise exception 'acceso_denegado: solo un validador autorizado puede revisar la secuencia';
  end if;

  select * into f from public.clips_fotogramas x where x.id = p_fotograma_id;
  if not found then
    raise exception 'fotograma_inexistente: %', p_fotograma_id;
  end if;

  insert into public.auditoria_log
    (actor_tipo, actor_id, rol, accion, objeto_tipo, objeto_id, reporte_id, resultado, detalle)
  values (
    case when v_rol = 'administrador' then 'administrador'::public.actor_tipo
         else 'validador'::public.actor_tipo end,
    v_uid, v_rol::text, 'api.fotograma_clip_accedido', 'fotograma_clip', f.id, f.reporte_id, 'ok',
    jsonb_build_object('fotograma_id', f.id::text, 'reporte_id', f.reporte_id::text));

  bucket       := 'evidencias-derivadas';
  ruta_storage := f.ruta_storage;
  ttl_segundos := 300;
  return next;
end;
$$;

comment on function public.registrar_acceso_fotograma_clip(uuid) is
  'QTPillo: audita api.fotograma_clip_accedido y devuelve bucket/ruta del fotograma anonimizado '
  'para firmar una URL corta. Solo validador; sin ruta/sha/URL en el detalle.';

revoke all on function public.registrar_acceso_fotograma_clip(uuid) from public, anon, authenticated;
grant execute on function public.registrar_acceso_fotograma_clip(uuid) to authenticated, qtpillo_api, qtpillo_worker;

-- -----------------------------------------------------------------------------
-- 5. RPC solicitar_video_temporal
-- -----------------------------------------------------------------------------
-- Crea (o reutiliza) la solicitud ACTIVA del video temporal del reporte. Reutilizar NUNCA
-- extiende expira_en: la solicitud vigente conserva su vencimiento. Sin clip o sin fotogramas
-- listos se deniega auditado (sin revelar el original). No genera el mp4: lo hace el worker.
drop function if exists public.solicitar_video_temporal(uuid);
create or replace function public.solicitar_video_temporal(p_reporte_id uuid)
returns table (solicitud_id uuid, estado text, expira_en timestamptz, reutilizada boolean)
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_uid     uuid := (select auth.uid());
  v_rol     public.rol_usuario := public.app_rol();
  v_activa  public.clips_videos_temporales%rowtype;
  v_n_fotos integer;
  v_nueva   public.clips_videos_temporales%rowtype;
  v_ruta    text;
begin
  if not public.app_es_validador() then
    -- Denegación auditada y devuelta como sentinel (sin excepción): un `raise` revertiría el
    -- INSERT en la misma transacción y la denegación nunca quedaría registrada. El adaptador
    -- traduce `estado='denegado'` a 403 `no_autorizado`.
    insert into public.auditoria_log
      (actor_tipo, actor_id, rol, accion, objeto_tipo, objeto_id, reporte_id, resultado, detalle)
    values ('validador', v_uid, v_rol::text, 'api.video_temporal_denegado', 'reporte',
            p_reporte_id, p_reporte_id, 'denegado',
            jsonb_build_object('reporte_id', p_reporte_id::text, 'resultado', 'denegado'));
    solicitud_id := null;
    estado       := 'denegado';
    expira_en    := null;
    reutilizada  := false;
    return next;
    return;
  end if;

  if not exists (select 1 from public.reportes_clips c where c.reporte_id = p_reporte_id) then
    raise exception 'reporte_sin_clip: el reporte no tiene clip';
  end if;

  select count(*) into v_n_fotos from public.clips_fotogramas f where f.reporte_id = p_reporte_id;
  if v_n_fotos = 0 then
    raise exception 'sin_fotogramas: el reporte no tiene fotogramas anonimizados listos';
  end if;

  select * into v_activa
    from public.clips_videos_temporales t
   where t.reporte_id = p_reporte_id and t.estado in ('pendiente', 'generando', 'listo')
   order by t.creado_en desc limit 1;

  if found then
    insert into public.auditoria_log
      (actor_tipo, actor_id, rol, accion, objeto_tipo, objeto_id, reporte_id, resultado, detalle)
    values ('validador', v_uid, v_rol::text, 'api.video_temporal_solicitado', 'video_temporal',
            v_activa.id, p_reporte_id, 'ok',
            jsonb_build_object('reporte_id', p_reporte_id::text, 'solicitud_id', v_activa.id::text,
                               'resultado', 'reutilizada', 'expira_en', v_activa.expira_en));
    solicitud_id := v_activa.id;
    estado       := v_activa.estado;
    expira_en    := v_activa.expira_en;
    reutilizada  := true;
    return next;
    return;
  end if;

  v_ruta := v_uid::text || '/' || p_reporte_id::text || '/' || gen_random_uuid()::text || '_temporal.mp4';
  insert into public.clips_videos_temporales (reporte_id, solicitado_por, ruta_storage, estado)
  values (p_reporte_id, v_uid, v_ruta, 'pendiente')
  returning * into v_nueva;

  insert into public.auditoria_log
    (actor_tipo, actor_id, rol, accion, objeto_tipo, objeto_id, reporte_id, resultado, detalle)
  values ('validador', v_uid, v_rol::text, 'api.video_temporal_solicitado', 'video_temporal',
          v_nueva.id, p_reporte_id, 'ok',
          jsonb_build_object('reporte_id', p_reporte_id::text, 'solicitud_id', v_nueva.id::text,
                             'resultado', 'creada'));

  solicitud_id := v_nueva.id;
  estado       := v_nueva.estado;
  expira_en    := v_nueva.expira_en;
  reutilizada  := false;
  return next;
end;
$$;

comment on function public.solicitar_video_temporal(uuid) is
  'QTPillo: autoriza validador, verifica clip+fotogramas, reutiliza la solicitud activa (sin '
  'extender expira_en) o crea una pendiente; audita sin contenido/URL/credenciales.';

revoke all on function public.solicitar_video_temporal(uuid) from public, anon, authenticated;
grant execute on function public.solicitar_video_temporal(uuid) to authenticated, qtpillo_api, qtpillo_worker;

-- -----------------------------------------------------------------------------
-- 6. RPC url_video_temporal
-- -----------------------------------------------------------------------------
-- Entrega bucket/ruta/ttl SOLO si la solicitud está listo y vigente. Si está vencida, la marca
-- `vencido` y falla (410). Si sigue en proceso, falla (202). Nunca re-firma una ruta vencida:
-- una nueva solicitud crea nueva fila/ruta. Audita entregado/vencido sin URL ni ruta.
drop function if exists public.url_video_temporal(uuid);
create or replace function public.url_video_temporal(p_solicitud_id uuid)
returns table (bucket text, ruta_storage text, ttl_segundos integer, expira_en timestamptz, estado text)
language plpgsql
security definer
set search_path = ''
as $$
declare
  s        public.clips_videos_temporales%rowtype;
  v_uid    uuid := (select auth.uid());
  v_rol    public.rol_usuario := public.app_rol();
  v_restante integer;
begin
  if not public.app_es_validador() then
    raise exception 'acceso_denegado: solo un validador autorizado puede obtener el video';
  end if;

  select * into s from public.clips_videos_temporales t where t.id = p_solicitud_id;
  if not found then
    raise exception 'solicitud_inexistente: %', p_solicitud_id;
  end if;

  if s.estado in ('pendiente', 'generando') then
    raise exception 'video_en_proceso: la solicitud sigue en generacion';
  end if;

  if s.estado <> 'listo' then
    raise exception 'video_no_disponible: la solicitud no tiene video entregable';
  end if;

  -- Vencida: se marca y se DEVUELVE el estado (sin excepción) para que el cambio persista; el
  -- dominio traduce `estado='vencido'` a 410. Un `raise` aquí revertiría el UPDATE en la misma
  -- transacción y la solicitud nunca quedaría vencida.
  if s.expira_en is null or s.expira_en <= now() then
    update public.clips_videos_temporales set estado = 'vencido' where id = s.id;
    insert into public.auditoria_log
      (actor_tipo, actor_id, rol, accion, objeto_tipo, objeto_id, reporte_id, resultado, detalle)
    values ('validador', v_uid, v_rol::text, 'api.video_temporal_vencido', 'video_temporal',
            s.id, s.reporte_id, 'ok',
            jsonb_build_object('reporte_id', s.reporte_id::text, 'solicitud_id', s.id::text,
                               'resultado', 'vencido', 'expira_en', s.expira_en));
    bucket       := null;
    ruta_storage := null;
    ttl_segundos := null;
    expira_en    := s.expira_en;
    estado       := 'vencido';
    return next;
    return;
  end if;

  v_restante := floor(extract(epoch from (s.expira_en - now())))::integer;

  insert into public.auditoria_log
    (actor_tipo, actor_id, rol, accion, objeto_tipo, objeto_id, reporte_id, resultado, detalle)
  values ('validador', v_uid, v_rol::text, 'api.video_temporal_entregado', 'video_temporal',
          s.id, s.reporte_id, 'ok',
          jsonb_build_object('reporte_id', s.reporte_id::text, 'solicitud_id', s.id::text,
                             'resultado', 'entregado', 'expira_en', s.expira_en));

  bucket       := 'evidencias-videos-temporales';
  ruta_storage := s.ruta_storage;
  ttl_segundos := least(greatest(v_restante, 1), 300);
  expira_en    := s.expira_en;
  estado       := 'listo';
  return next;
end;
$$;

comment on function public.url_video_temporal(uuid) is
  'QTPillo: entrega bucket/ruta/ttl de la copia temporal solo si está listo y vigente; vencida '
  'la marca y devuelve estado=vencido (sin excepción, para que la marca persista) sin re-firmar. '
  'Audita entregado/vencido sin URL ni ruta.';

revoke all on function public.url_video_temporal(uuid) from public, anon, authenticated;
grant execute on function public.url_video_temporal(uuid) to authenticated, qtpillo_api, qtpillo_worker;

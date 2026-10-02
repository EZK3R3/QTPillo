-- =============================================================================
-- QTPillo · lote 129 · despacho automático de clips y video temporal
-- Fuente: Engram #7882 (plan CA-worker-clips-automatico, D1/D9/D10/D11) · #7880 (CA)
-- Depende de: 120_reportes_clips, 127_clips_fotogramas, 128_clips_videos_temporales,
--             124_endurecimiento_seguridad (auditoria_log sin INSERT para qtpillo_worker),
--             03_roles_helpers (rol qtpillo_worker), 125_cola_posesion_y_limites (patrón de posesión)
-- Idempotente: sí (add column if not exists, create index if not exists, create or replace
--              function, revoke y grant repetibles)
-- Forward-only: no elimina ni revierte objetos de 119/120/127/128.
-- =============================================================================
-- Verificación de intención en el REMOTO por OBJETOS antes de numerar (heurística
-- `colisión de versión de migración`, D11): contra `SUPABASE_POOL` (proyecto
-- tbfavkyhghnxzjtbtedt) se comprobó:
--   to_regclass('public.clips_fotogramas')            -> clips_fotogramas
--   to_regclass('public.clips_videos_temporales')     -> clips_videos_temporales
--   to_regclass('public.reportes_clips')              -> reportes_clips
--   proname LIKE '%reclamar%'                          -> NONE
--   proname IN (reclamar_clip, liberar_clip, cerrar_clip, ... las 8 de este lote) -> NONE
--   bucket evidencias-clips-originales / evidencias-videos-temporales -> presentes
--   columnas worker_id/lease_expira_en/intento_n/error_* -> NONE (no aplicadas)
--   schema_migrations: última aplicada 20261007000200 (lote 128)
-- => La INTENCIÓN de este lote NO estaba aplicada; el lote 129 se crea sin duplicar ni revertir.
--
-- Qué garantiza:
--   1. Posesión exclusiva por reclamo atómico (`UPDATE ... WHERE ... RETURNING`): una sola
--      sesión obtiene el clip/solicitud; un lease vencido (worker interrumpido) vuelve a ser
--      reclamable. Ningún `GRANT` directo de INSERT/UPDATE sobre las tablas a qtpillo_worker:
--      TODA escritura pasa por estas RPC SECURITY DEFINER (D9).
--   2. Cierre clasificado: `cerrar_clip` / `cerrar_video_temporal` distinguen éxito, fallo
--      reintentable (reencola) y fallo terminal/agotado (se conserva visible). El worker nunca
--      puede declarar éxito de algo que falló ni descartar el registro.
--   3. Observabilidad sin PII: `auditar_clip` es la única vía de escritura de auditoria_log
--      por parte del worker (acciones clip.*, detalle sólo etapa/código/conteos/motivo).
--   4. Purga de video temporal: `purgar_videos_vencidos_obs` sólo borra filas vencidas
--      (listo con expira_en pasado o vencido); los vigentes quedan intactos. No toca TTL.
--   5. Retención común: no se fija ningún plazo nuevo aquí; `expira_en` lo calcula el worker
--      con el mismo `ttl_segundos` vigente (D10). El TTL de la URL firmada (lote 128) no cambia.
-- =============================================================================

-- -----------------------------------------------------------------------------
-- 1. Columnas de lease/intento/error (forward-only)
-- -----------------------------------------------------------------------------
alter table public.reportes_clips
  add column if not exists worker_id      text,
  add column if not exists lease_expira_en timestamptz,
  add column if not exists intento_n      integer not null default 0,
  add column if not exists error_etapa    text,
  add column if not exists error_codigo   text;

alter table public.reportes_clips drop constraint if exists reportes_clips_intento_rango;
alter table public.reportes_clips add constraint reportes_clips_intento_rango
  check (intento_n between 0 and 10);

comment on column public.reportes_clips.worker_id is
  'QTPillo: worker que posee el clip mientras está en procesando; NULL fuera de la posesión.';
comment on column public.reportes_clips.lease_expira_en is
  'QTPillo: vencimiento del lease de posesión; un lease vencido hace reclamable el clip.';
comment on column public.reportes_clips.intento_n is
  'QTPillo: intentos de procesamiento consumidos (0..10); un fallo reintentable reencola y suma.';
comment on column public.reportes_clips.error_etapa is
  'QTPillo: etapa del último fallo observable (sin PII).';
comment on column public.reportes_clips.error_codigo is
  'QTPillo: código cerrado del último fallo observable (sin PII).';

create index if not exists reportes_clips_cola_idx
  on public.reportes_clips (estado, creado_en);

alter table public.clips_videos_temporales
  add column if not exists worker_id       text,
  add column if not exists lease_expira_en timestamptz;

comment on column public.clips_videos_temporales.worker_id is
  'QTPillo: worker que posee la generación mientras está en generando; NULL fuera de la posesión.';
comment on column public.clips_videos_temporales.lease_expira_en is
  'QTPillo: vencimiento del lease de generación; un lease vencido hace reclamable la solicitud.';

-- -----------------------------------------------------------------------------
-- 2. Reclamo y posesión de clips
-- -----------------------------------------------------------------------------
-- Reclama un clip 'recibido' (pendiente de procesar) o uno 'procesando' cuyo lease venció
-- (worker interrumpido). El UPDATE ... RETURNING es la barrera de exclusión: dos reclamos
-- concurrentes sobre la misma fila sólo pueden ganar una vez (la segunda no ve fila).
create or replace function public.reclamar_clip(
  p_reporte_id uuid,
  p_worker_id  text,
  p_lease_s    integer default 300)
returns table (reporte_id uuid, intento_n integer)
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_lease integer := greatest(coalesce(p_lease_s, 300), 30);
begin
  if p_worker_id is null or length(p_worker_id) = 0 or length(p_worker_id) > 120 then
    raise exception using errcode = '22023', message = 'worker_id_requerido: reclamo sin worker_id';
  end if;

  return query
  update public.reportes_clips c
     set estado          = 'procesando',
         worker_id       = p_worker_id,
         lease_expira_en = now() + make_interval(secs => v_lease),
         intento_n       = least(c.intento_n + 1, 10)
   where c.reporte_id = p_reporte_id
     and (
       c.estado = 'recibido'
       or (c.estado = 'procesando'
           and (c.lease_expira_en is null or c.lease_expira_en < now()))
     )
  returning c.reporte_id, c.intento_n;
end;
$$;

comment on function public.reclamar_clip(uuid, text, integer) is
  'QTPillo: reclama en exclusiva un clip recibido (o uno procesando con lease vencido), pasa a '
  'procesando, fija worker_id/lease y consume un intento. Devuelve la fila o nada si otro la posee.';

create or replace function public.renovar_clip(
  p_reporte_id uuid,
  p_worker_id  text,
  p_lease_s    integer default 300)
returns boolean
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_lease integer := greatest(coalesce(p_lease_s, 300), 30);
begin
  update public.reportes_clips c
     set lease_expira_en = now() + make_interval(secs => v_lease)
   where c.reporte_id = p_reporte_id
     and c.estado = 'procesando'
     and c.worker_id = p_worker_id;
  return found;
end;
$$;

comment on function public.renovar_clip(uuid, text, integer) is
  'QTPillo: renueva el lease del clip que posee ese worker; false si ya no es suyo.';

-- Marca el estado terminal del clip durante el procesamiento (procesado/fallido) sin liberar
-- todavía el lease: el cierre definitivo (reintento o no) lo decide `cerrar_clip`.
create or replace function public.marcar_estado_clip(
  p_reporte_id uuid,
  p_worker_id  text,
  p_estado     text)
returns boolean
language plpgsql
security definer
set search_path = ''
as $$
begin
  if p_estado not in ('procesado', 'fallido') then
    raise exception using errcode = '22023',
      message = 'estado_clip_invalido: se espera procesado o fallido';
  end if;
  update public.reportes_clips c
     set estado = p_estado
   where c.reporte_id = p_reporte_id
     and (c.worker_id is null or c.worker_id = p_worker_id)
     and c.estado in ('recibido', 'procesando');
  return found;
end;
$$;

comment on function public.marcar_estado_clip(uuid, text, text) is
  'QTPillo: fija procesado/fallido en el clip que el worker posee (o en un clip sin dueño, vía '
  'puntual) sin liberar el lease; el cierre definitivo lo hace cerrar_clip.';

-- Cierre definitivo: éxito, fallo reintentable (reencola y conserva el intento consumido) o
-- fallo terminal/agotado (se conserva visible en fallido). Libera worker_id/lease.
create or replace function public.cerrar_clip(
  p_reporte_id    uuid,
  p_worker_id     text,
  p_estado        text,
  p_etapa         text default null,
  p_codigo        text default null,
  p_reintentable  boolean default false,
  p_max_intentos  integer default 10)
returns table (estado text, reencolado boolean, intento_n integer)
language plpgsql
security definer
set search_path = ''
as $$
declare
  c          public.reportes_clips%rowtype;
  v_estado   text;
  v_reencola boolean := false;
begin
  if p_estado not in ('procesado', 'fallido') then
    raise exception using errcode = '22023',
      message = 'estado_clip_invalido: se espera procesado o fallido';
  end if;

  select * into c from public.reportes_clips x where x.reporte_id = p_reporte_id for update;
  if c.reporte_id is null then
    return;
  end if;
  -- Sólo cierra quien posee (o un cierre puntual sobre un clip sin dueño).
  if c.worker_id is not null and c.worker_id is distinct from p_worker_id then
    estado := c.estado; reencolado := false; intento_n := c.intento_n;
    return next; return;
  end if;

  if p_estado = 'procesado' then
    update public.reportes_clips x
       set estado = 'procesado', worker_id = null, lease_expira_en = null,
           error_etapa = null, error_codigo = null
     where x.reporte_id = p_reporte_id;
    v_estado := 'procesado';
  elsif p_reintentable and c.intento_n < greatest(p_max_intentos, 1) then
    update public.reportes_clips x
       set estado = 'recibido', worker_id = null, lease_expira_en = null,
           error_etapa = coalesce(p_etapa, x.error_etapa),
           error_codigo = coalesce(p_codigo, x.error_codigo)
     where x.reporte_id = p_reporte_id;
    v_estado := 'recibido';
    v_reencola := true;
  else
    update public.reportes_clips x
       set estado = 'fallido', worker_id = null, lease_expira_en = null,
           error_etapa = coalesce(p_etapa, x.error_etapa),
           error_codigo = coalesce(p_codigo, x.error_codigo)
     where x.reporte_id = p_reporte_id;
    v_estado := 'fallido';
  end if;

  estado := v_estado; reencolado := v_reencola; intento_n := c.intento_n;
  return next;
end;
$$;

comment on function public.cerrar_clip(uuid, text, text, text, text, boolean, integer) is
  'QTPillo: cierra el clip en procesado/fallido y libera la posesión. Un fallo reintentable con '
  'intentos disponibles vuelve a recibido; terminal o agotado queda en fallido visible.';

create or replace function public.liberar_clip(
  p_reporte_id uuid,
  p_worker_id  text)
returns boolean
language plpgsql
security definer
set search_path = ''
as $$
declare
  c public.reportes_clips%rowtype;
begin
  select * into c from public.reportes_clips x where x.reporte_id = p_reporte_id for update;
  if c.reporte_id is null
     or c.estado <> 'procesando'
     or c.worker_id is distinct from p_worker_id then
    return false;
  end if;
  -- Apagado/interrupción ordenada: vuelve a la cola sin consumir el intento reclamado.
  update public.reportes_clips x
     set estado = 'recibido', worker_id = null, lease_expira_en = null,
         intento_n = greatest(x.intento_n - 1, 0)
   where x.reporte_id = p_reporte_id;
  return true;
end;
$$;

comment on function public.liberar_clip(uuid, text) is
  'QTPillo: apagado ordenado; devuelve a la cola el clip que el worker posee sin consumir intento.';

-- Recuperación al arrancar: los 'procesando' con lease vencido vuelven a 'recibido'.
create or replace function public.recuperar_clips_colgados(
  p_silencio interval default '0 seconds')
returns integer
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_n integer;
begin
  update public.reportes_clips c
     set estado = 'recibido', worker_id = null, lease_expira_en = null
   where c.estado = 'procesando'
     and (c.lease_expira_en is null or c.lease_expira_en < now() - coalesce(p_silencio, interval '0'));
  get diagnostics v_n = row_count;
  return v_n;
end;
$$;

comment on function public.recuperar_clips_colgados(interval) is
  'QTPillo: devuelve a recibido los clips procesando con lease vencido (trabajo huérfano).';

-- -----------------------------------------------------------------------------
-- 3. Persistencia acotada de clips: fotogramas + auditoría (una sola vía, sin GRANT de tabla)
-- -----------------------------------------------------------------------------
create or replace function public.registrar_fotograma_clip(
  p_reporte_id     uuid,
  p_tipo           text,
  p_indice         smallint,
  p_ruta_storage   text,
  p_sha256         text,
  p_mime           text,
  p_tamano_bytes   integer,
  p_ancho_px       integer,
  p_alto_px        integer,
  p_modelo_id      text,
  p_regiones       jsonb)
returns table (id uuid, reporte_id uuid, tipo text, indice smallint, ruta_storage text,
               sha256 text, mime text, tamano_bytes integer, ancho_px integer,
               alto_px integer, modelo_id text, insertada boolean)
language plpgsql
security definer
set search_path = ''
as $$
declare
  f      public.clips_fotogramas%rowtype;
  v_nueva boolean := false;
begin
  insert into public.clips_fotogramas
    (reporte_id, tipo, indice, ruta_storage, sha256, mime,
     tamano_bytes, ancho_px, alto_px, modelo_id, regiones_redactadas)
  values (p_reporte_id, p_tipo, p_indice, p_ruta_storage, p_sha256, p_mime,
          p_tamano_bytes, p_ancho_px, p_alto_px,
          coalesce(p_modelo_id, 'redaccion-egoblur-gen2'),
          coalesce(p_regiones, '[]'::jsonb))
  on conflict on constraint clips_fotogramas_reporte_tipo_indice_uq do nothing
  returning * into f;

  if f.id is not null then
    v_nueva := true;
  else
    select * into f from public.clips_fotogramas x
     where x.reporte_id = p_reporte_id and x.tipo = p_tipo and x.indice = p_indice;
  end if;

  if f.id is null then
    raise exception 'fotograma_no_registrado: la fila no pudo insertarse ni reutilizarse';
  end if;

  id := f.id; reporte_id := f.reporte_id; tipo := f.tipo; indice := f.indice;
  ruta_storage := f.ruta_storage; sha256 := f.sha256; mime := f.mime;
  tamano_bytes := f.tamano_bytes; ancho_px := f.ancho_px; alto_px := f.alto_px;
  modelo_id := f.modelo_id; insertada := v_nueva;
  return next;
end;
$$;

comment on function public.registrar_fotograma_clip(uuid, text, smallint, text, text, text, integer, integer, integer, text, jsonb) is
  'QTPillo: inserta (o reutiliza, idempotente por UNIQUE(reporte_id,tipo,indice)) un fotograma '
  'anonimizado; los CHECK de ruta/sha/mime/índice siguen aplicando.';

create or replace function public.borrar_fotograma_clip(p_ruta_storage text)
returns boolean
language plpgsql
security definer
set search_path = ''
as $$
begin
  delete from public.clips_fotogramas x where x.ruta_storage = p_ruta_storage;
  return found;
end;
$$;

comment on function public.borrar_fotograma_clip(text) is
  'QTPillo: compensación de un fotograma insertado en la misma corrida.';

-- Única vía de escritura de auditoria_log para el worker de video (124 le quitó el INSERT
-- directo). Valida forma de acción/resultado y, en clip.fallo, deja etapa/código visibles.
create or replace function public.auditar_clip(
  p_reporte_id  uuid,
  p_accion      text,
  p_detalle     jsonb default '{}'::jsonb,
  p_resultado   text default 'ok',
  p_objeto_tipo text default 'reporte',
  p_objeto_id   uuid default null)
returns void
language plpgsql
security definer
set search_path = ''
as $$
begin
  if p_accion is null or p_accion !~ '^[a-z][a-z0-9_.]{2,60}$' then
    raise exception using errcode = '22023', message = 'accion_invalida';
  end if;
  if p_resultado not in ('ok', 'error', 'denegado') then
    raise exception using errcode = '22023', message = 'resultado_invalido';
  end if;
  if p_objeto_tipo is null or p_objeto_tipo !~ '^[a-z_]{3,40}$' then
    raise exception using errcode = '22023', message = 'objeto_tipo_invalido';
  end if;

  insert into public.auditoria_log
    (actor_tipo, accion, objeto_tipo, objeto_id, reporte_id, resultado, detalle)
  values ('sistema', p_accion, p_objeto_tipo, coalesce(p_objeto_id, p_reporte_id),
          p_reporte_id, p_resultado::public.resultado_auditoria, coalesce(p_detalle, '{}'::jsonb));

  if p_accion = 'clip.fallo' then
    update public.reportes_clips x
       set error_etapa  = coalesce(p_detalle ->> 'etapa', x.error_etapa),
           error_codigo = coalesce(p_detalle ->> 'codigo', x.error_codigo)
     where x.reporte_id = p_reporte_id;
  end if;
end;
$$;

comment on function public.auditar_clip(uuid, text, jsonb, text, text, uuid) is
  'QTPillo: escribe una constancia de auditoría del worker de video (sin PII); en clip.fallo deja '
  'etapa/código en reportes_clips para que el fallo sea visible.';

-- -----------------------------------------------------------------------------
-- 4. Reclamo, cierre y purga del video temporal
-- -----------------------------------------------------------------------------
create or replace function public.reclamar_video_temporal(
  p_solicitud_id uuid,
  p_worker_id    text,
  p_lease_s      integer default 300)
returns boolean
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_lease integer := greatest(coalesce(p_lease_s, 300), 30);
begin
  if p_worker_id is null or length(p_worker_id) = 0 or length(p_worker_id) > 120 then
    raise exception using errcode = '22023', message = 'worker_id_requerido';
  end if;
  update public.clips_videos_temporales t
     set estado = 'generando', worker_id = p_worker_id,
         lease_expira_en = now() + make_interval(secs => v_lease)
   where t.id = p_solicitud_id
     and (
       t.estado = 'pendiente'
       or (t.estado = 'generando'
           and (t.lease_expira_en is null or t.lease_expira_en < now()))
     );
  return found;
end;
$$;

comment on function public.reclamar_video_temporal(uuid, text, integer) is
  'QTPillo: reclama en exclusiva una solicitud pendiente (o generando con lease vencido); false '
  'si otro la posee. La UNIQUE parcial activa sigue impidiendo dos generaciones simultáneas.';

create or replace function public.renovar_video_temporal(
  p_solicitud_id uuid,
  p_worker_id    text,
  p_lease_s      integer default 300)
returns boolean
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_lease integer := greatest(coalesce(p_lease_s, 300), 30);
begin
  update public.clips_videos_temporales t
     set lease_expira_en = now() + make_interval(secs => v_lease)
   where t.id = p_solicitud_id and t.estado = 'generando' and t.worker_id = p_worker_id;
  return found;
end;
$$;

create or replace function public.liberar_video_temporal(
  p_solicitud_id uuid,
  p_worker_id    text)
returns boolean
language plpgsql
security definer
set search_path = ''
as $$
begin
  update public.clips_videos_temporales t
     set estado = 'pendiente', worker_id = null, lease_expira_en = null
   where t.id = p_solicitud_id and t.estado = 'generando' and t.worker_id = p_worker_id;
  return found;
end;
$$;

comment on function public.liberar_video_temporal(uuid, text) is
  'QTPillo: apagado ordenado de una generación: vuelve a pendiente sin consumir intento.';

create or replace function public.cerrar_video_temporal(
  p_solicitud_id  uuid,
  p_worker_id     text,
  p_ok            boolean,
  p_sha256        text default null,
  p_tamano_bytes  integer default null,
  p_expira_en     timestamptz default null,
  p_codigo        text default null,
  p_reintentable  boolean default false,
  p_max_intentos  integer default 10)
returns table (estado text, reencolado boolean)
language plpgsql
security definer
set search_path = ''
as $$
declare
  t          public.clips_videos_temporales%rowtype;
  v_estado   text;
  v_reencola boolean := false;
begin
  select * into t from public.clips_videos_temporales x where x.id = p_solicitud_id for update;
  if t.id is null then
    estado := 'inexistente'; reencolado := false; return next; return;
  end if;
  if t.worker_id is not null and t.worker_id is distinct from p_worker_id then
    estado := t.estado; reencolado := false; return next; return;
  end if;

  if p_ok then
    update public.clips_videos_temporales x
       set estado = 'listo', sha256 = p_sha256, tamano_bytes = p_tamano_bytes,
           expira_en = p_expira_en, error_codigo = null,
           worker_id = null, lease_expira_en = null
     where x.id = p_solicitud_id;
    v_estado := 'listo';
  elsif p_reintentable and t.intento_n < greatest(p_max_intentos, 1) then
    update public.clips_videos_temporales x
       set estado = 'pendiente', intento_n = least(x.intento_n + 1, 10),
           error_codigo = p_codigo, worker_id = null, lease_expira_en = null
     where x.id = p_solicitud_id;
    v_estado := 'pendiente';
    v_reencola := true;
  else
    update public.clips_videos_temporales x
       set estado = 'fallido', intento_n = least(x.intento_n + 1, 10),
           error_codigo = p_codigo, worker_id = null, lease_expira_en = null
     where x.id = p_solicitud_id;
    v_estado := 'fallido';
  end if;

  estado := v_estado; reencolado := v_reencola;
  return next;
end;
$$;

comment on function public.cerrar_video_temporal(uuid, text, boolean, text, integer, timestamptz, text, boolean, integer) is
  'QTPillo: cierra la generación en listo (con sha/tamaño/expira_en) o fallido; un fallo '
  'reintentable con intentos disponibles vuelve a pendiente. Libera la posesión.';

-- Purga observables: borra SÓLO las solicitudes vencidas de la lista recibida (el worker ya
-- borró sus objetos de Storage) y audita cada una. Devuelve cuántas filas eliminó.
create or replace function public.purgar_videos_vencidos_obs(p_ids uuid[])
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
    select t.id, t.reporte_id
      from public.clips_videos_temporales t
     where t.id = any(coalesce(p_ids, array[]::uuid[]))
       and (t.estado = 'vencido'
            or (t.estado = 'listo' and t.expira_en is not null and t.expira_en < now()))
     for update
  loop
    delete from public.clips_videos_temporales x where x.id = r.id;
    insert into public.auditoria_log
      (actor_tipo, accion, objeto_tipo, objeto_id, reporte_id, resultado, detalle)
    values ('sistema', 'clip.video_purgado', 'video_temporal', r.id, r.reporte_id, 'ok',
            jsonb_build_object('solicitud_id', r.id::text));
    v_n := v_n + 1;
  end loop;
  return v_n;
end;
$$;

comment on function public.purgar_videos_vencidos_obs(uuid[]) is
  'QTPillo: elimina las solicitudes vencidas indicadas (nunca una vigente) y audita cada purga '
  'con el conteo observable. El objeto de Storage lo borra antes el worker.';

-- -----------------------------------------------------------------------------
-- 5. Permisos mínimos: sólo qtpillo_worker, sólo EXECUTE (ningún GRANT de tabla)
-- -----------------------------------------------------------------------------
revoke all on function public.reclamar_clip(uuid, text, integer)
  from public, anon, authenticated, service_role, qtpillo_api, qtpillo_simulador;
revoke all on function public.renovar_clip(uuid, text, integer)
  from public, anon, authenticated, service_role, qtpillo_api, qtpillo_simulador;
revoke all on function public.marcar_estado_clip(uuid, text, text)
  from public, anon, authenticated, service_role, qtpillo_api, qtpillo_simulador;
revoke all on function public.cerrar_clip(uuid, text, text, text, text, boolean, integer)
  from public, anon, authenticated, service_role, qtpillo_api, qtpillo_simulador;
revoke all on function public.liberar_clip(uuid, text)
  from public, anon, authenticated, service_role, qtpillo_api, qtpillo_simulador;
revoke all on function public.recuperar_clips_colgados(interval)
  from public, anon, authenticated, service_role, qtpillo_api, qtpillo_simulador;
revoke all on function public.registrar_fotograma_clip(uuid, text, smallint, text, text, text, integer, integer, integer, text, jsonb)
  from public, anon, authenticated, service_role, qtpillo_api, qtpillo_simulador;
revoke all on function public.borrar_fotograma_clip(text)
  from public, anon, authenticated, service_role, qtpillo_api, qtpillo_simulador;
revoke all on function public.auditar_clip(uuid, text, jsonb, text, text, uuid)
  from public, anon, authenticated, service_role, qtpillo_api, qtpillo_simulador;
revoke all on function public.reclamar_video_temporal(uuid, text, integer)
  from public, anon, authenticated, service_role, qtpillo_api, qtpillo_simulador;
revoke all on function public.renovar_video_temporal(uuid, text, integer)
  from public, anon, authenticated, service_role, qtpillo_api, qtpillo_simulador;
revoke all on function public.liberar_video_temporal(uuid, text)
  from public, anon, authenticated, service_role, qtpillo_api, qtpillo_simulador;
revoke all on function public.cerrar_video_temporal(uuid, text, boolean, text, integer, timestamptz, text, boolean, integer)
  from public, anon, authenticated, service_role, qtpillo_api, qtpillo_simulador;
revoke all on function public.purgar_videos_vencidos_obs(uuid[])
  from public, anon, authenticated, service_role, qtpillo_api, qtpillo_simulador;

grant execute on function public.reclamar_clip(uuid, text, integer)            to qtpillo_worker;
grant execute on function public.renovar_clip(uuid, text, integer)             to qtpillo_worker;
grant execute on function public.marcar_estado_clip(uuid, text, text)          to qtpillo_worker;
grant execute on function public.cerrar_clip(uuid, text, text, text, text, boolean, integer) to qtpillo_worker;
grant execute on function public.liberar_clip(uuid, text)                      to qtpillo_worker;
grant execute on function public.recuperar_clips_colgados(interval)            to qtpillo_worker;
grant execute on function public.registrar_fotograma_clip(uuid, text, smallint, text, text, text, integer, integer, integer, text, jsonb) to qtpillo_worker;
grant execute on function public.borrar_fotograma_clip(text)                   to qtpillo_worker;
grant execute on function public.auditar_clip(uuid, text, jsonb, text, text, uuid) to qtpillo_worker;
grant execute on function public.reclamar_video_temporal(uuid, text, integer)  to qtpillo_worker;
grant execute on function public.renovar_video_temporal(uuid, text, integer)   to qtpillo_worker;
grant execute on function public.liberar_video_temporal(uuid, text)            to qtpillo_worker;
grant execute on function public.cerrar_video_temporal(uuid, text, boolean, text, integer, timestamptz, text, boolean, integer) to qtpillo_worker;
grant execute on function public.purgar_videos_vencidos_obs(uuid[])            to qtpillo_worker;

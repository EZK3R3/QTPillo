-- =============================================================================
-- QTPillo · lote 121 · crear_reporte_clip (CA-ingesta-clip-video)
-- Fuente: docs/arquitectura/modelo-datos.md · .temp/diseno-mvp-captura-video.md §§3, 14
-- Depende de: 119_clips_storage, 120_reportes_clips, 96_expediente_captura (crear_reporte)
-- Idempotente: sí (create or replace + drop function if exists)
-- =============================================================================
-- Puerta UNICA de ingesta de un clip con sus 1-3 fotogramas. Reutiliza public.crear_reporte
-- para el reporte, las evidencias y la corrida v1 (no duplica la via de la foto) y anade el
-- clip en la misma transaccion. La idempotencia es POR MATERIAL, nunca por un 409 a ciegas:
-- si el reporte ya existe compara el sha256 del clip y el conjunto de sha256 de las fotos;
-- solo si todo coincide devuelve la fila existente con ya_recibido = true. Si algo difiere,
-- aborta con reporte_ya_recibido.
-- =============================================================================

drop function if exists public.crear_reporte_clip(uuid, jsonb, uuid, text, text, jsonb, jsonb,
  numeric, timestamptz, jsonb, public.tipo_vehiculo, text, text, text, text, jsonb);

create or replace function public.crear_reporte_clip(
  p_reporte_id              uuid,
  p_ubicacion               jsonb,
  p_aviso_legal_id          uuid,
  p_consentimiento_hash     text,
  p_origen_captura          text,
  p_evidencias              jsonb,
  p_clip                    jsonb,
  p_precision_gps_m         numeric            default null,
  p_capturado_en            timestamptz        default null,
  p_tap                     jsonb              default null,
  p_tipo_vehiculo           public.tipo_vehiculo default null,
  p_descripcion             text               default null,
  p_cliente_version         text               default null,
  p_fingerprint_dispositivo text               default null,
  p_reporte_externo_id      text               default null,
  p_metadatos_captura       jsonb              default null)
returns table (reporte_id uuid, estado public.estado_reporte, recibido_en timestamptz,
               numero_expediente text, ya_recibido boolean)
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_uid          uuid := (select auth.uid());
  v_prefijo      text;
  v_n            integer;
  v_existente    public.reportes%rowtype;
  v_clip_sha     text;
  v_evidencias_n integer;
  v_coinciden    boolean;
  v_creado       record;
  ev             jsonb;
begin
  if v_uid is null then
    raise exception 'sesion_requerida: crear_reporte_clip exige una sesion de Supabase Auth';
  end if;

  -- 1) Entre 1 y 3 fotos, todas colgando de <uid>/<p_reporte_id>/
  v_n := jsonb_array_length(coalesce(p_evidencias, '[]'::jsonb));
  if v_n < 1 or v_n > 3 then
    raise exception 'evidencias_invalidas: se esperan entre 1 y 3 evidencias, llegaron %', v_n;
  end if;
  v_prefijo := v_uid::text || '/' || p_reporte_id::text || '/';
  for ev in select value from jsonb_array_elements(p_evidencias) loop
    if left(coalesce(ev ->> 'ruta_storage', ''), length(v_prefijo)) <> v_prefijo then
      raise exception 'ruta_storage_invalida: % no cuelga de %', ev ->> 'ruta_storage', v_prefijo;
    end if;
  end loop;

  -- 2) El clip: mime, tamano, duracion, ruta bajo la propia carpeta y sha256 hex.
  if p_clip is null or jsonb_typeof(p_clip) <> 'object' then
    raise exception 'clip_original_invalido: falta el clip';
  end if;
  if coalesce(p_clip ->> 'mime', '') not in ('video/mp4', 'video/webm') then
    raise exception 'clip_original_invalido: mime % no permitido', coalesce(p_clip ->> 'mime', 'ausente');
  end if;
  if left(coalesce(p_clip ->> 'ruta_storage', ''), length(v_prefijo)) <> v_prefijo then
    raise exception 'clip_original_invalido: la ruta del clip no cuelga de %', v_prefijo;
  end if;
  if coalesce(p_clip ->> 'sha256_servidor', '') !~ '^[0-9a-f]{64}$' then
    raise exception 'clip_original_invalido: sha256_servidor del clip fuera de forma';
  end if;
  begin
    if (p_clip ->> 'tamano_bytes')::integer not between 1 and 33554432 then
      raise exception 'clip_original_invalido: tamano fuera de rango';
    end if;
    if (p_clip ->> 'duracion_s')::numeric not between 1 and 23 then
      raise exception 'clip_original_invalido: duracion fuera de rango';
    end if;
  exception when others then
    raise exception 'clip_original_invalido: metadatos del clip invalidos';
  end;

  -- 3) Idempotencia por material: si el reporte existe, todo debe coincidir.
  select * into v_existente from public.reportes r where r.id = p_reporte_id;
  if found then
    select c.sha256_servidor into v_clip_sha
      from public.reportes_clips c where c.reporte_id = p_reporte_id;
    if v_clip_sha is null then
      raise exception 'reporte_ya_recibido: el reporte % existe sin clip', p_reporte_id;
    end if;
    if v_clip_sha <> (p_clip ->> 'sha256_servidor') then
      raise exception 'reporte_ya_recibido: el sha256 del clip no coincide con el registrado';
    end if;
    select count(*)::integer into v_evidencias_n
      from public.evidencias e where e.reporte_id = p_reporte_id and e.tipo = 'original';
    select (count(*) = v_n
            and coalesce(bool_and(exists (
              select 1 from public.evidencias e
               where e.reporte_id = p_reporte_id and e.tipo = 'original'
                 and e.sha256_servidor = (item.value ->> 'sha256_servidor'))), false))
      into v_coinciden
      from jsonb_array_elements(p_evidencias) as item;
    if v_evidencias_n <> v_n or not coalesce(v_coinciden, false) then
      raise exception 'reporte_ya_recibido: el conjunto de fotos no coincide con el registrado';
    end if;
    reporte_id        := v_existente.id;
    estado            := v_existente.estado;
    recibido_en       := v_existente.recibido_en;
    numero_expediente := v_existente.numero_expediente;
    ya_recibido       := true;
    return next;
    return;
  end if;

  -- 4) Reporte + fotos + corrida v1 por la via existente (una sola transaccion).
  select * into v_creado from public.crear_reporte(
    p_reporte_id, p_ubicacion, p_precision_gps_m, p_capturado_en, p_tap, p_tipo_vehiculo,
    p_descripcion, p_aviso_legal_id, p_consentimiento_hash, p_cliente_version, p_evidencias,
    p_origen_captura::public.origen_captura, p_fingerprint_dispositivo, p_reporte_externo_id,
    p_metadatos_captura);

  -- 5) El clip original (WORM) en su tabla hija.
  insert into public.reportes_clips
    (reporte_id, ruta_storage, ruta_sha256, sha256_servidor, tamano_bytes, mime, duracion_s)
  values (
    p_reporte_id,
    p_clip ->> 'ruta_storage',
    encode(extensions.digest(p_clip ->> 'ruta_storage', 'sha256'), 'hex'),
    p_clip ->> 'sha256_servidor',
    (p_clip ->> 'tamano_bytes')::integer,
    p_clip ->> 'mime',
    (p_clip ->> 'duracion_s')::numeric);

  insert into public.auditoria_log
    (actor_tipo, actor_id, rol, accion, objeto_tipo, objeto_id, reporte_id, resultado, detalle)
  values (
    'sistema', v_uid, 'api', 'reporte_clip.ingerido', 'reporte', p_reporte_id, p_reporte_id, 'ok',
    jsonb_build_object('mime', p_clip ->> 'mime', 'tamano_bytes', (p_clip ->> 'tamano_bytes')::integer,
                       'evidencias', v_n));

  reporte_id        := v_creado.reporte_id;
  estado            := v_creado.estado;
  recibido_en       := v_creado.recibido_en;
  numero_expediente := v_creado.numero_expediente;
  ya_recibido       := false;
  return next;
end;
$$;

comment on function public.crear_reporte_clip(uuid, jsonb, uuid, text, text, jsonb, jsonb,
  numeric, timestamptz, jsonb, public.tipo_vehiculo, text, text, text, text, jsonb) is
  'QTPillo: ingesta write-first de un clip original con sus 1-3 fotogramas. Delega el reporte, '
  'las evidencias y la corrida v1 en crear_reporte y anade reportes_clips en la misma '
  'transaccion. La idempotencia es POR MATERIAL: compara sha256 del clip y el conjunto de '
  'sha256 de las fotos; solo si todo coincide devuelve ya_recibido = true, y si algo difiere '
  'aborta con reporte_ya_recibido. SECURITY DEFINER: el autor no tiene INSERT directo.';

revoke execute on function public.crear_reporte_clip(uuid, jsonb, uuid, text, text, jsonb, jsonb,
  numeric, timestamptz, jsonb, public.tipo_vehiculo, text, text, text, text, jsonb)
  from public, anon, authenticated;
grant execute on function public.crear_reporte_clip(uuid, jsonb, uuid, text, text, jsonb, jsonb,
  numeric, timestamptz, jsonb, public.tipo_vehiculo, text, text, text, text, jsonb)
  to authenticated, qtpillo_api;

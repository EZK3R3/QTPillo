-- =============================================================================
-- QTPillo · lote 123 · constancia y auditoría del clip (CA-ingesta-clip-video)
-- Fuente: .temp/diseno-mvp-captura-video.md §§3, 14 · 118_avisos_envio_manual (patrón)
-- Depende de: 119_clips_storage, 120_reportes_clips, 121_crear_reporte_clip
-- Idempotente: sí (create or replace + revoke/grant)
-- =============================================================================
-- Espejo de la constancia del original (accion api.original_recibido, tabla auditoria_log):
--   * registrar_constancia_clip deja la fila de la constancia al subir el clip.
--   * constancia_clip devuelve el sha256 registrado para una ruta, de modo que un reenvio
--     del mismo contenido reemite sin volver a subir, y uno distinto se rechaza.
-- La accion queda en auditoria_log (append-only); nunca se guarda la ruta completa ni PII:
-- solo sha256, ruta_sha256, tamano, mime y duracion.
-- =============================================================================

create or replace function public.registrar_constancia_clip(
  p_uid uuid, p_sha256 text, p_ruta_sha256 text, p_tamano integer, p_mime text, p_duracion_s numeric
) returns void
language plpgsql
security definer
set search_path = ''
as $$
begin
  insert into public.auditoria_log
    (actor_tipo, actor_id, rol, accion, resultado, detalle)
  values (
    'sistema', p_uid, 'api', 'api.clip_recibido', 'ok',
    jsonb_build_object('sha256', p_sha256, 'ruta_sha256', p_ruta_sha256,
                       'tamano_bytes', p_tamano, 'mime', p_mime, 'duracion_s', p_duracion_s));
end;
$$;

comment on function public.registrar_constancia_clip(uuid, text, text, integer, text, numeric) is
  'QTPillo: deja la constancia api.clip_recibido del clip original en auditoria_log. Sin PII: '
  'solo sha256, ruta_sha256, tamano, mime y duracion.';

create or replace function public.constancia_clip(p_uid uuid, p_ruta_sha256 text)
returns text
language sql
stable
security definer
set search_path = ''
as $$
  select detalle ->> 'sha256' from public.auditoria_log
   where accion = 'api.clip_recibido' and actor_id = p_uid
     and detalle ->> 'ruta_sha256' = p_ruta_sha256
   order by id desc limit 1;
$$;

comment on function public.constancia_clip(uuid, text) is
  'QTPillo: sha256 del ultimo clip registrado por el uid para esa ruta; NULL si no hay constancia.';

revoke all on function public.registrar_constancia_clip(uuid, text, text, integer, text, numeric)
  from public, anon, authenticated;
revoke all on function public.constancia_clip(uuid, text) from public, anon, authenticated;
grant execute on function public.registrar_constancia_clip(uuid, text, text, integer, text, numeric)
  to qtpillo_api;
grant execute on function public.constancia_clip(uuid, text) to qtpillo_api;

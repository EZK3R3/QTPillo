-- =============================================================================
-- QTPillo · lote 122 · CHECKs del clip y permisos de crear_reporte_clip
--              (CA-ingesta-clip-video)
-- Fuente: .temp/diseno-mvp-captura-video.md §§3, 14
-- Depende de: 120_reportes_clips, 121_crear_reporte_clip
-- Idempotente: sí (drop constraint if exists + add constraint; grant/revoke)
-- =============================================================================
-- La forma de la ruta del clip es parte del contrato publicado: la fija
-- ingesta_clip.v1.clip.ruta_storage y la comprueba crear_reporte_clip. Aqui se anade la
-- barrera de tabla, de modo que ninguna via (ni la RPC ni un INSERT del owner) pueda
-- registrar una ruta fuera de <uid>/<reporte_id>/<uuid>.(mp4|webm).
-- =============================================================================

alter table public.reportes_clips drop constraint if exists reportes_clips_ruta_formato;
alter table public.reportes_clips add constraint reportes_clips_ruta_formato check (
  ruta_storage ~ '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}\.(mp4|webm)$'
);

comment on constraint reportes_clips_ruta_formato on public.reportes_clips is
  'QTPillo: la ruta del clip cuelga de <uid>/<reporte_id>/<uuid>.(mp4|webm), la misma forma '
  'que declara ingesta_clip.v1 y que comprueba crear_reporte_clip.';

-- -----------------------------------------------------------------------------
-- Permisos: la ingesta de la sesion de Auth pasa solo por la RPC SECURITY DEFINER.
-- -----------------------------------------------------------------------------
revoke all on function public.crear_reporte_clip(uuid, jsonb, uuid, text, text, jsonb, jsonb,
  numeric, timestamptz, jsonb, public.tipo_vehiculo, text, text, text, text, jsonb)
  from public, anon, authenticated;
grant execute on function public.crear_reporte_clip(uuid, jsonb, uuid, text, text, jsonb, jsonb,
  numeric, timestamptz, jsonb, public.tipo_vehiculo, text, text, text, text, jsonb)
  to authenticated, qtpillo_api;

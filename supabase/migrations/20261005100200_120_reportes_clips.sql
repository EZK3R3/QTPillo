-- =============================================================================
-- QTPillo · lote 120 · tabla reportes_clips (CA-ingesta-clip-video)
-- Fuente: docs/arquitectura/modelo-datos.md · .temp/diseno-mvp-captura-video.md §§3, 14
-- Depende de: 119_clips_storage (bucket), tablas reportes/evidencias, 03_roles_helpers
--             (app_es_validador)
-- Idempotente: sí (create table/index if not exists + drop policy if exists)
-- =============================================================================
-- Un clip por reporte: reporte_id es PK y FK a reportes(id) con ON DELETE CASCADE. Las 1-3
-- fotos siguen en public.evidencias (relacion 1-3 por reporte_id ya verificada); la relacion
-- clip <-> fotogramas se conserva por reporte_id, y toda consulta posterior filtra por el,
-- de modo que una consulta no mezcla fotogramas de distintos clips.
-- =============================================================================

create table if not exists public.reportes_clips (
  reporte_id      uuid primary key references public.reportes(id) on delete cascade,
  ruta_storage    text not null unique,
  ruta_sha256     text not null,
  sha256_servidor char(64) not null,
  tamano_bytes    integer not null,
  mime            text not null,
  duracion_s      numeric not null,
  estado          text not null default 'recibido',
  creado_en       timestamptz not null default now(),
  constraint reportes_clips_sha256_formato check (sha256_servidor ~ '^[0-9a-f]{64}$'),
  constraint reportes_clips_tamano_rango check (tamano_bytes between 1 and 33554432),
  constraint reportes_clips_mime check (mime in ('video/mp4', 'video/webm')),
  constraint reportes_clips_duracion_rango check (duracion_s between 1 and 23)
);

create index if not exists reportes_clips_ruta_sha256_idx on public.reportes_clips (ruta_sha256);
create index if not exists reportes_clips_creado_en_idx on public.reportes_clips (creado_en);

comment on table public.reportes_clips is
  'QTPillo: un clip original de video por reporte. ruta_storage cuelga de '
  '<uid>/<reporte_id>/ en el bucket WORM evidencias-clips-originales; sha256_servidor es el '
  'hash de los bytes conservados sin transformacion. Las 1-3 fotos del mismo envio viven en '
  'public.evidencias y se asocian por reporte_id.';
comment on column public.reportes_clips.ruta_storage is
  'QTPillo: clave del objeto en evidencias-clips-originales; unica (un clip por ruta).';
comment on column public.reportes_clips.ruta_sha256 is
  'QTPillo: sha256 de la ruta; indice de la constancia api.clip_recibido para reemitir sin re-subir.';
comment on column public.reportes_clips.sha256_servidor is
  'QTPillo: sha256 hex de los bytes del clip tal como quedaron en Storage (WORM, sin transformacion).';
comment on column public.reportes_clips.duracion_s is
  'QTPillo: duracion declarada por el cliente, acotada por limites_clip.v1 (1..23 s).';
comment on column public.reportes_clips.estado is
  'QTPillo: estado de recepcion del clip; nace en recibido y no promete anonimizacion.';

-- -----------------------------------------------------------------------------
-- RLS y grants: la API y el worker leen; nadie escribe directo salvo las RPC SECURITY DEFINER.
-- -----------------------------------------------------------------------------
alter table public.reportes_clips enable row level security;

drop policy if exists reportes_clips_select_backoffice on public.reportes_clips;
create policy reportes_clips_select_backoffice on public.reportes_clips
  for select to authenticated using ((select public.app_es_validador()));

drop policy if exists reportes_clips_select_api on public.reportes_clips;
create policy reportes_clips_select_api on public.reportes_clips
  for select to qtpillo_api using (true);

drop policy if exists reportes_clips_select_worker on public.reportes_clips;
create policy reportes_clips_select_worker on public.reportes_clips
  for select to qtpillo_worker using (true);

revoke all on public.reportes_clips from anon, authenticated;
grant select on public.reportes_clips to authenticated, qtpillo_api, qtpillo_worker;

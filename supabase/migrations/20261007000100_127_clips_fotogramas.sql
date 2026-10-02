-- =============================================================================
-- QTPillo · lote 127 · tabla clips_fotogramas (CA-worker-video-clip)
-- Fuente: Engram #7765 (CA enmendado) · #7769 (plan rev 2, D1/D7 v2)
-- Depende de: tablas reportes (FK), lote 03_roles_helpers (app_es_validador)
-- Idempotente: sí (create table/index if not exists + drop policy if exists)
-- =============================================================================
-- Fotogramas anonimizados (clave extraidos del clip + recibidos con el clip) vinculados a un
-- reporte por reporte_id. NO sustituye ni complementa public.evidencias: esa tabla conserva
-- las 1-3 fotos originales de CA-2 con sus constraints intactas (limite de 3 no-mapa, enum de
-- tipo, UNIQUE(derivada_de,tipo,modelo_id), regex de ruta) y NO se toca aqui.
--
-- El lote 127 (`20261007000100`) es el UNICO autorizado por el CA enmendado; era el lote 124
-- antes de la renumeracion del merge de `development` (los 124/125 locales colisionaban con los
-- lotes 124-126 ya aplicados en el remoto); los lotes 129-131 siguen reservados. Antes de crear
-- se aplico la heuristica `colision de version de migracion`: se verifico que ningun objeto
-- clips_fotogramas existe en el remoto, de modo que no hay intencion ya aplicada que reutilizar.
--
-- Forma de ruta (contrato del worker): <uid>/<reporte_id>/<uuid>_(clave_<i>|recibida_<i>).jpg,
-- en el bucket existente evidencias-derivadas. El sufijo distingue clave/recibida del tipo+indice
-- de la fila, de modo que una ruta no se reutiliza entre fotogramas del mismo reporte.
-- =============================================================================

create table if not exists public.clips_fotogramas (
  id                  uuid primary key default gen_random_uuid(),
  reporte_id          uuid not null references public.reportes(id) on delete cascade,
  tipo                text not null,
  indice              smallint not null,
  ruta_storage        text not null unique,
  sha256              char(64) not null,
  mime                text not null default 'image/jpeg',
  tamano_bytes        integer not null,
  ancho_px            integer not null,
  alto_px             integer not null,
  modelo_id           text not null default 'redaccion-egoblur-gen2',
  regiones_redactadas jsonb not null default '[]'::jsonb,
  creado_en           timestamptz not null default now(),
  constraint clips_fotogramas_tipo check (tipo in ('clave', 'recibida')),
  constraint clips_fotogramas_indice check (
    (tipo = 'clave' and indice between 0 and 4)
    or (tipo = 'recibida' and indice between 0 and 2)),
  constraint clips_fotogramas_ruta_formato check (
    ruta_storage ~ '^[0-9a-f-]{36}/[0-9a-f-]{36}/[0-9a-f-]{36}_(clave_[0-4]|recibida_[0-2])\.jpg$'),
  constraint clips_fotogramas_sha256_formato check (sha256 ~ '^[0-9a-f]{64}$'),
  constraint clips_fotogramas_mime check (mime in ('image/jpeg', 'image/webm')),
  constraint clips_fotogramas_tamano_rango check (tamano_bytes between 1 and 2097152),
  constraint clips_fotogramas_ancho_rango check (ancho_px between 1 and 4096),
  constraint clips_fotogramas_alto_rango check (alto_px between 1 and 4096),
  constraint clips_fotogramas_reporte_tipo_indice_uq unique (reporte_id, tipo, indice)
);

create index if not exists clips_fotogramas_reporte_id_idx on public.clips_fotogramas (reporte_id);
create index if not exists clips_fotogramas_creado_en_idx on public.clips_fotogramas (creado_en);

comment on table public.clips_fotogramas is
  'QTPillo: fotogramas anonimizados de un clip (5 clave extraidos + 1-3 recibidos) vinculados '
  'al reporte por reporte_id. Artefactos separados del clip original (WORM) y de los fotogramas '
  'originales de CA-2 en public.evidencias; nunca se mezclan filas de reportes distintos.';
comment on column public.clips_fotogramas.reporte_id is
  'QTPillo: reporte dueno de los fotogramas; FK con ON DELETE CASCADE. Toda consulta filtra por el.';
comment on column public.clips_fotogramas.tipo is
  'QTPillo: clave = fotograma extraido del clip con ffmpeg; recibida = copia anonimizada de un '
  'fotograma original de CA-2 (el original permanece en public.evidencias).';
comment on column public.clips_fotogramas.indice is
  'QTPillo: posicion determinista dentro del tipo (clave 0-4, recibida 0-2). UNIQUE(reporte_id,tipo,indice).';
comment on column public.clips_fotogramas.ruta_storage is
  'QTPillo: clave del objeto en evidencias-derivadas, <uid>/<reporte_id>/<uuid>_(clave_i|recibida_i).jpg.';
comment on column public.clips_fotogramas.sha256 is
  'QTPillo: sha256 hex de los bytes del JPEG anonimizado reconciliado contra el objeto.';
comment on column public.clips_fotogramas.regiones_redactadas is
  'QTPillo: bboxes de las regiones OCULTAS (rostro/placa); nunca texto de placa ni datos personales.';
comment on column public.clips_fotogramas.modelo_id is
  'QTPillo: modelo de anonimizacion aplicado; default redaccion-egoblur-gen2.';

-- -----------------------------------------------------------------------------
-- RLS y grants: lectura para backoffice (validador), API y worker; escritura solo service_role.
-- Espejo del lote 120 (reportes_clips).
-- -----------------------------------------------------------------------------
alter table public.clips_fotogramas enable row level security;

drop policy if exists clips_fotogramas_select_backoffice on public.clips_fotogramas;
create policy clips_fotogramas_select_backoffice on public.clips_fotogramas
  for select to authenticated using ((select public.app_es_validador()));

drop policy if exists clips_fotogramas_select_api on public.clips_fotogramas;
create policy clips_fotogramas_select_api on public.clips_fotogramas
  for select to qtpillo_api using (true);

drop policy if exists clips_fotogramas_select_worker on public.clips_fotogramas;
create policy clips_fotogramas_select_worker on public.clips_fotogramas
  for select to qtpillo_worker using (true);

revoke all on public.clips_fotogramas from anon, authenticated;
grant select on public.clips_fotogramas to authenticated, qtpillo_api, qtpillo_worker;

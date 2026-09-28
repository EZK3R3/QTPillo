-- =============================================================================
-- QTPillo · test 107 · retiro por estado del catálogo vestigial de modelos
-- Cubre la migracion forward 107 · valida lote 107
-- Garantia: `embedding-dinov2-base`, `recaptura-fft-gb` y `detector-ia-siglip-dinov2`
-- quedan retirados por estado (`modelos_ia.activo=false`) sin borrarse y sin
-- alterar su definicion; ninguna la referencia el perfil vigente; las claves en
-- uso (`redaccion-egoblur-gen2`, `ocr-fast-alpr`) siguen activas y la retirada por
-- el lote 105 (`vlm-claude-haiku-4-5`) no se reactiva. `modelo_publicado_inmutable`
-- admite cambiar `activo`. Todo se revierte.
-- =============================================================================
begin;
select plan(11);

-- ── 1. Retiro por estado: inactivas pero conservadas ────────────────────────
select is((select activo from public.modelos_ia where clave = 'embedding-dinov2-base'),
  false, 'embedding-dinov2-base queda retirada (activo=false)');
select is((select activo from public.modelos_ia where clave = 'recaptura-fft-gb'),
  false, 'recaptura-fft-gb queda retirada (activo=false)');
select is((select activo from public.modelos_ia where clave = 'detector-ia-siglip-dinov2'),
  false, 'detector-ia-siglip-dinov2 queda retirada (activo=false)');

select is((select count(*)::int from public.modelos_ia where clave = 'embedding-dinov2-base'),
  1, 'embedding-dinov2-base no se borra (la fila permanece)');
select is((select count(*)::int from public.modelos_ia where clave = 'recaptura-fft-gb'),
  1, 'recaptura-fft-gb no se borra (la fila permanece)');
select is((select count(*)::int from public.modelos_ia where clave = 'detector-ia-siglip-dinov2'),
  1, 'detector-ia-siglip-dinov2 no se borra (la fila permanece)');

-- ── 2. Definicion intacta: el retiro no muta la identidad del modelo ─────────
select is((select dimension_embedding from public.modelos_ia where clave = 'embedding-dinov2-base'),
  768::smallint, 'el retiro no altera la definicion de embedding-dinov2-base (conserva 768)');

-- ── 3. Las claves en uso NO se tocan ────────────────────────────────────────
select is((select activo from public.modelos_ia where clave = 'redaccion-egoblur-gen2'),
  true, 'redaccion-egoblur-gen2 sigue activa (la referencia la vigente)');
select is((select activo from public.modelos_ia where clave = 'ocr-fast-alpr'),
  true, 'ocr-fast-alpr sigue activa (la referencia la vigente)');
select is((select activo from public.modelos_ia where clave = 'vlm-claude-haiku-4-5'),
  false, 'vlm-claude-haiku-4-5 sigue retirada por el lote 105 (no se reactiva)');

-- ── 4. Ninguna de las tres la referencia el perfil vigente ──────────────────
select is((
  select count(*)::int
    from antifraude.perfil_modelos pm
    join antifraude.perfiles_ejecucion p on p.id = pm.perfil_id
    join public.modelos_ia m on m.id = pm.modelo_id
   where p.estado = 'vigente'
     and m.clave in ('embedding-dinov2-base', 'recaptura-fft-gb', 'detector-ia-siglip-dinov2')),
  0, 'la vigente no referencia ninguna de las tres filas retiradas');

select * from finish();
rollback;

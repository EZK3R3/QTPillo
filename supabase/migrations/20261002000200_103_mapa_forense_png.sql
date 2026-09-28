-- =============================================================================
-- QTPillo · lote 103 · el mapa forense es un PNG sin pérdida
-- Fuente: CA-catnet-mapa-png · docs/arquitectura/modelo-datos.md (§5.4, §10)
--         · docs/arquitectura/sistema-antifraude.md (§3.2, forense)
-- Depende de: 02 (tipo_evidencia), 06 (public.evidencias, evidencias_mime),
--             15 (bucket evidencias-derivadas)
-- Idempotente: sí (update del bucket por id; drop constraint if exists + add constraint)
-- =============================================================================
-- Qué garantiza:
--   1. El bucket `evidencias-derivadas` admite `image/png`: el worker publica ahí el mapa
--      de manipulación de CAT-Net (PNG, lado ≤ 1024) antes de registrarlo.
--   2. Una fila `mapa_forense` solo existe como `image/png`. El mapa es la salida medida
--      del modelo que la señal `splicing_prob` referencia; recomprimirlo con pérdida
--      alteraría los valores que el validador ve.
--   3. La redactada y la miniatura son `image/jpeg` o `image/webp`, y el original admite
--      sus cuatro MIME. Las filas existentes cumplen la regla (ninguna es un mapa forense).
-- =============================================================================

-- -----------------------------------------------------------------------------
-- 1. Bucket de derivadas: jpeg y webp (redactada, miniatura) y png (mapa forense).
-- -----------------------------------------------------------------------------
update storage.buckets
   set allowed_mime_types = array['image/jpeg','image/png','image/webp']
 where id = 'evidencias-derivadas';

-- -----------------------------------------------------------------------------
-- 2. MIME por tipo de evidencia.
-- -----------------------------------------------------------------------------
alter table public.evidencias drop constraint if exists evidencias_mime;
alter table public.evidencias add constraint evidencias_mime check (
  (tipo = 'original'     and mime in ('image/jpeg','image/png','image/webp','image/heic')) or
  (tipo = 'mapa_forense' and mime = 'image/png') or
  (tipo in ('redactada','miniatura') and mime in ('image/jpeg','image/webp')));

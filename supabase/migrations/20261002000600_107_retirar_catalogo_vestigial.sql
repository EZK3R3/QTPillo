-- =============================================================================
-- QTPillo · lote 107 · retiro por estado del catálogo vestigial de modelos
-- Fuente: hotfix/HF-retirar-catalogo-vestigial/artifact/plan ·
--         hotfix/HF-retirar-catalogo-vestigial/artifact/investigacion
-- Depende de: 04 (public.modelos_ia), 25 (modelo_publicado_inmutable), 86/105 (patrón de retiro)
-- Forward-only: no toca los snapshots de perfiles.
-- Idempotente: sí (update acotado por clave).
-- =============================================================================
-- Qué garantiza:
--   1. Tres filas superadas del catálogo quedan RETIRADAS por el mecanismo
--      normativo (`modelos_ia.activo=false`, migración 04: "un modelo retirado
--      se marca activo=false, JAMÁS se borra"). Las filas se conservan: los
--      perfiles históricos y los resultados las referencian por FK.
--      - `embedding-dinov2-base`     → superada por `embedding-dinov2-base-f9e44c8`
--      - `recaptura-fft-gb`          → superada por `recaptura-qtpillo-fft-v1`
--      - `detector-ia-siglip-dinov2` → superada por `innti-dev`
--   2. NO se toca ninguna otra clave: `redaccion-egoblur-gen2` y `ocr-fast-alpr`
--      las referencia la vigente, y `vlm-claude-haiku-4-5` lo retira el lote 105.
--   3. `modelo_publicado_inmutable` EXCLUYE `activo` de su comparación: el retiro
--      no exige escape hatch ni muta definiciones, versiones ni parámetros.
-- =============================================================================

begin;

update public.modelos_ia
   set activo = false
 where clave in ('embedding-dinov2-base', 'recaptura-fft-gb', 'detector-ia-siglip-dinov2');

commit;

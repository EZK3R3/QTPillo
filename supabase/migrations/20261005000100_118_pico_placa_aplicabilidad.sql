-- =============================================================================
-- QTPillo · lote 118 · reglas de pico y placa: decisión operativa de aplicabilidad
-- Fuente: Engram #7707 (CA-pico-placa-aplicabilidad) · plan #7710
-- Depende de: 04 (reglas_pico_placa, ciudades), 13 (RLS), 14 (grants)
-- Idempotente: sí (add column if not exists)
-- =============================================================================
-- Qué garantiza:
--   1. La dimensión binaria `aplica` (default afirmativo) vive en
--      reglas_pico_placa; las filas existentes y las nuevas nacen aplicables.
--   2. `aplica` es independiente de `verificado` y del período `vigente_desde`/
--      `vigente_hasta`: no se infiere ni se propaga entre ellas.
--   3. No confundir con `aplica_dias_no_habiles`, que conserva su significado
--      (decide si la regla rige en festivos) y no interviene en esta decisión.
--   4. Vía de escritura: UPDATE/INSERT directo con JWT administrador, como el
--      resto del catálogo (RLS `_insert_admin`/`_update_admin` y grants del
--      lote 14; no se crea RPC gobernada ni trigger).
-- =============================================================================
begin;

alter table public.reglas_pico_placa
  add column if not exists aplica boolean not null default true;

comment on column public.reglas_pico_placa.aplica is
  'QTPillo: decisión operativa de considerar hoy la regla en la lectura ciudadana. '
  'Independiente de verificado y de vigente_desde/vigente_hasta; default afirmativo '
  'para no retirar silenciosamente reglas que ya podían considerarse. No confundir '
  'con aplica_dias_no_habiles, que decide si la regla rige en días festivos.';

commit;

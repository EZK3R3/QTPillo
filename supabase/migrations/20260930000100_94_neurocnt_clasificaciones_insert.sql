-- =============================================================================
-- QTPillo · lote 94 · RLS de candidatas NeuroCNT: el worker inserta fuente neurocnt
-- Fuente: Engram #6531 (desviación autorizada), #6530 (bloqueo del constructor) · docs/arquitectura/neurocnt.md §8
-- Depende de: 13 (política clasificaciones_insert_worker), 27 (enum fuente_clasificacion)
-- Idempotente: sí (drop policy if exists + create policy)
-- =============================================================================
-- Qué garantiza:
--   1. La política de INSERT del worker en public.clasificaciones admite las tres
--      fuentes que el pipeline produce hoy: vlm, motor_reglas y neurocnt.
--   2. Nada más cambia: mismo rol (qtpillo_worker), mismo comando (INSERT) y mismo
--      nombre (clasificaciones_insert_worker); no se tocan otras políticas, grants,
--      roles, tablas ni constraints.
-- =============================================================================
begin;

drop policy if exists clasificaciones_insert_worker on public.clasificaciones;
create policy clasificaciones_insert_worker on public.clasificaciones
  for insert to qtpillo_worker with check (fuente in ('vlm','motor_reglas','neurocnt'));

commit;

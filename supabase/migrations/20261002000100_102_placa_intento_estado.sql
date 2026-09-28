-- =============================================================================
-- QTPillo · lote 102 · estado del intento de lectura de placa
-- Fuente: CA-expediente-custodia-y-placa-validador · docs/arquitectura/modelo-datos.md
-- Depende de: 08 (vehiculos_reporte), 96 (expediente_captura)
-- Idempotente: sí (add column if not exists; drop/add constraint; índice if not exists;
--              backfill neutro solo sobre NULL, que no existe por el default)
-- =============================================================================
-- Qué garantiza:
--   1. La fila objetivo de `vehiculos_reporte` distingue el resultado del intento de lectura
--      (no_intentada | en_curso | sin_resultado | obtenida) para que la pantalla separe «todavía
--      no se ha leído» de «no se pudo leer» (CA §2.2–2.3, §3.4).
--   2. `consulta_fallida` distingue un fallo de consulta en el momento de la ausencia real
--      («no pudimos consultar la lectura…», CA §2.4).
--   3. Backfill neutro: todo lo existente queda `no_intentada` (lo desconocido es «todavía no se
--      ha leído», nunca un fallo). No borra datos ni toca cadena/firma/sellos/decisiones.
-- =============================================================================

-- -----------------------------------------------------------------------------
-- 1. Columnas de estado del intento.
-- -----------------------------------------------------------------------------
alter table public.vehiculos_reporte
  add column if not exists intento_estado text not null default 'no_intentada',
  add column if not exists consulta_fallida boolean not null default false;

-- -----------------------------------------------------------------------------
-- 2. Dominio del estado del intento (idempotente).
-- -----------------------------------------------------------------------------
alter table public.vehiculos_reporte
  drop constraint if exists vehiculos_intento_estado_valido;
alter table public.vehiculos_reporte
  add constraint vehiculos_intento_estado_valido
  check (intento_estado in ('no_intentada', 'en_curso', 'sin_resultado', 'obtenida'));

-- -----------------------------------------------------------------------------
-- 3. Índice de la fila objetivo por reporte (la lectura de la pantalla).
-- -----------------------------------------------------------------------------
create index if not exists vehiculos_intento_estado_idx
  on public.vehiculos_reporte (reporte_id) where es_objetivo;

-- -----------------------------------------------------------------------------
-- 4. Backfill neutro: sin intento conocido ⇒ todavía no se ha leído.
-- -----------------------------------------------------------------------------
update public.vehiculos_reporte
   set intento_estado = 'no_intentada'
 where intento_estado is null;

comment on column public.vehiculos_reporte.intento_estado is
  'Resultado del intento de lectura de placa: no_intentada (default), en_curso, sin_resultado u obtenida.';
comment on column public.vehiculos_reporte.consulta_fallida is
  'true cuando la consulta de la lectura falló en el momento; distingue el fallo de la ausencia real.';

-- =============================================================================
-- QTPillo · lote 102 · la corrida declara su origen efectivo (real/simulado)
-- Fuente: CA-origen-dato-metricas · docs/arquitectura/modelo-datos.md
-- Depende de: 02 (enum public.origen_dato), 08 (analisis.origen_dato DEFAULT simulado),
--             16 (cola de analisis), 25 (grants del worker y forma de completar_analisis),
--             42 (analisis_consumidor_guardia: una corrida reservada es siempre simulada)
-- Idempotente: sí (create or replace; drop trigger if exists + create; revoke/grant repetibles)
-- =============================================================================
-- Qué garantiza:
--   1. El worker declara el origen efectivo de una corrida en_proceso con un RPC dedicado
--      (no un UPDATE directo): `declarar_origen_analisis(uuid, origen_dato)`.
--   2. Declare-once: partiendo de `simulado`, la primera declaración de `real` gana. Una
--      segunda llamada (real o simulado) es no-op idempotente. El origen NUNCA vuelve de
--      `real` a `simulado` por ninguna vía (ni desenlace, ni reintento, ni decisión humana).
--   3. Acepta únicamente `real`; `simulado` es no-op inmediato (el DEFAULT ya lo es).
--   4. Una corrida reservada para simulación permanece siempre simulada. Se suma una
--      segunda capa a la guardia del lote 42: el RPC rechaza al consumidor `simulador` y
--      un trigger de inmutabilidad rechaza cualquier reetiquetado de `origen_dato`.
--   5. Solo `qtpillo_worker` puede ejecutar la función; el simulador no recibe EXECUTE.
--   Sin backfill: las corridas históricas quedan como están (simuladas).
-- =============================================================================

-- -----------------------------------------------------------------------------
-- 1. Declaración temprana del origen efectivo de la corrida.
--    Punto de llamada del worker: apenas conoce las fuentes, aunque la corrida falle
--    después. La dirección de error es sub-reportar (quedar simulado), nunca inflar.
-- -----------------------------------------------------------------------------
create or replace function public.declarar_origen_analisis(
  p_analisis_id uuid,
  p_origen      public.origen_dato)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_origen     public.origen_dato;
  v_consumidor public.consumidor_analisis;
  v_estado     public.estado_analisis;
begin
  -- Solo `real` efectúa algo; declarar `simulado` es no-op (el DEFAULT ya lo es).
  if p_origen is distinct from 'real' then
    return;
  end if;

  select a.origen_dato, a.consumidor, a.estado
    into v_origen, v_consumidor, v_estado
    from public.analisis a
   where a.id = p_analisis_id
     for update;

  if not found then
    raise exception 'analisis_inexistente: %', p_analisis_id;
  end if;

  -- Una corrida reservada para simulación no puede quedar real por ninguna vía.
  if v_consumidor = 'simulador' then
    raise exception 'analisis_simulada_no_real: una corrida reservada para simulacion es siempre simulada';
  end if;

  -- Declare-once: una corrida ya real no se reetiqueta ni se re-declara (no-op).
  if v_origen = 'real' then
    return;
  end if;

  -- Solo una corrida en_proceso declara: una pendiente/cancelada/cerrada no anticipa real.
  if v_estado <> 'en_proceso' then
    raise exception 'analisis_no_en_proceso: solo una corrida en_proceso declara su origen, y % esta en %',
      p_analisis_id, v_estado;
  end if;

  update public.analisis a
     set origen_dato = 'real'
   where a.id = p_analisis_id
     and a.estado = 'en_proceso'
     and a.origen_dato = 'simulado'
     and a.consumidor = 'worker';

  -- Carrera con otra declaración/estado: idempotente, no es un error.
end;
$$;

comment on function public.declarar_origen_analisis(uuid, public.origen_dato) is
  'QTPillo: el worker declara el origen efectivo de una corrida en_proceso. Solo `real` '
  'efectúa; `simulado` es no-op. Declare-once: la primera declaración gana y el origen '
  'nunca vuelve a simulado. Una corrida reservada para el simulador se rechaza.';

revoke all on function public.declarar_origen_analisis(uuid, public.origen_dato)
  from public, anon, authenticated, service_role;
grant execute on function public.declarar_origen_analisis(uuid, public.origen_dato)
  to qtpillo_worker;

-- -----------------------------------------------------------------------------
-- 2. Inmutabilidad del origen a nivel trigger (defensa en profundidad).
--    Complementa —no reemplaza— a analisis_consumidor_guardia del lote 42. El trigger
--    dispara después de ella (orden alfabético: consumidor_guardia < origen_inmutable),
--    así que la guardia del simulador conserva su mensaje analisis_simulada_no_real.
-- -----------------------------------------------------------------------------
create or replace function public.analisis_origen_inmutable()
returns trigger
language plpgsql
security invoker
set search_path = ''
as $$
begin
  if new.origen_dato is not distinct from old.origen_dato then
    return new;
  end if;

  -- Declaración legítima: simulado -> real sobre una corrida del worker.
  if old.consumidor = 'worker' and new.consumidor = 'worker'
     and old.origen_dato = 'simulado' and new.origen_dato = 'real' then
    return new;
  end if;

  -- Reserva de simulación: la administración fuerza una corrida pendiente del worker a
  -- simulada. La transición de consumidor la valida analisis_consumidor_guardia (lote 42).
  if new.consumidor = 'simulador' and new.origen_dato = 'simulado' then
    return new;
  end if;

  raise exception 'analisis_origen_inmutable: el origen declarado de una corrida no se reetiqueta';
end;
$$;

revoke all on function public.analisis_origen_inmutable()
  from public, anon, authenticated, service_role;

drop trigger if exists trg_analisis_origen_inmutable on public.analisis;
create trigger trg_analisis_origen_inmutable
  before update of origen_dato on public.analisis
  for each row execute function public.analisis_origen_inmutable();

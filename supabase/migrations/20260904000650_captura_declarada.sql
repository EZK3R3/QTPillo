-- =============================================================================
-- QTPillo · lote 03b · los campos de ingesta que el detector necesita leer
-- Fuente: docs/modelo-datos-pixelguard.md §2 · auditoría campo por campo en
--         docs/arquitectura/analisis-pixelguard.md §11
-- Depende de: 20260904000600_reportes_evidencias.sql
-- ORDEN (INC-62): va ANTES de analisis y de funciones_publicas, porque ambos usan el
-- enum origen_captura. Y crear_reporte se define UNA sola vez, con su firma final, en
-- 20260904001500: partirlo en dos migraciones dejaba dos sobrecargas conviviendo tras
-- un reaplicado, y una llamada con 11 argumentos se volvia ambigua.
-- Idempotente: sí
-- =============================================================================
-- Cierra tres huecos reales encontrados al cotejar el modelo con los campos que el
-- sistema de detección va a usar. El primero es el importante:
--
--   La señal `captura_en_vivo` estaba en el catálogo, con su peso y su umbral,
--   pero NINGUNA columna guardaba el dato del que se deriva. El worker tenía que
--   evaluarla y no tenía de dónde leerla. Un frente entero del anti-fraude —el
--   piso de captura, L11— colgaba de un dato que nadie persistía.
-- =============================================================================

-- -----------------------------------------------------------------------------
-- 1. origen_captura: de dónde dice el cliente que salió la imagen
-- -----------------------------------------------------------------------------
do $$
begin
  if not exists (select 1 from pg_type t join pg_namespace n on n.oid = t.typnamespace
                  where t.typname = 'origen_captura' and n.nspname = 'public') then
    create type public.origen_captura as enum ('live', 'galeria', 'desconocido');
  end if;
end
$$;

comment on type public.origen_captura is
  'QTPillo: procedencia DECLARADA de la imagen. Es una etiqueta del cliente, no una '
  'prueba criptográfica: por eso alimenta una señal con peso, y no una restricción. '
  'La PWA solo produce `live` porque no ofrece galería; `galeria` y `desconocido` '
  'solo pueden llegar por una vía de integración, y entonces conviene saberlo.';

alter table public.reportes
  add column if not exists origen_captura public.origen_captura not null default 'desconocido';

comment on column public.reportes.origen_captura is
  'ENTRADA de la señal `captura_en_vivo` (familia `captura`, peso 0,05). Sin esta columna '
  'la señal no tenía de dónde leerse. `galeria` NO se rechaza: se registra y penaliza, '
  'porque bloquearla solo empujaría el fraude a fotografiar la pantalla — que es lo que '
  'detecta el frente de recaptura.';

-- -----------------------------------------------------------------------------
-- 2. fingerprint_dispositivo: el mismo aparato inundando reportes
-- -----------------------------------------------------------------------------
alter table public.reportes
  add column if not exists fingerprint_dispositivo text;

do $$
begin
  if not exists (select 1 from pg_constraint where conname = 'reportes_fingerprint_formato') then
    alter table public.reportes
      add constraint reportes_fingerprint_formato
      check (fingerprint_dispositivo is null
             or fingerprint_dispositivo ~ '^[0-9a-f]{16,64}$');
  end if;
end
$$;

create index if not exists reportes_fingerprint_idx
  on public.reportes (fingerprint_dispositivo, recibido_en desc)
  where fingerprint_dispositivo is not null;

comment on column public.reportes.fingerprint_dispositivo is
  'Huella no identificativa del dispositivo (hex de 16 a 64), calculada en el cliente. '
  'NO es un dato personal: no identifica a la persona, agrupa envíos del mismo aparato. '
  'Hoy NINGUNA señal la consume todavía —se declara como entrada de una señal futura de '
  'ráfaga por dispositivo— y por eso el índice va por (fingerprint, recibido_en desc), '
  'que es la consulta que esa señal necesitará.';

-- -----------------------------------------------------------------------------
-- 3. reporte_externo_id: correlación con el sistema que lo originó
-- -----------------------------------------------------------------------------
alter table public.reportes
  add column if not exists reporte_externo_id text;

do $$
begin
  if not exists (select 1 from pg_constraint where conname = 'reportes_externo_largo') then
    alter table public.reportes
      add constraint reportes_externo_largo
      check (reporte_externo_id is null or length(reporte_externo_id) between 1 and 80);
  end if;
end
$$;

create index if not exists reportes_externo_idx
  on public.reportes (reporte_externo_id) where reporte_externo_id is not null;

comment on column public.reportes.reporte_externo_id is
  'Identificador del reporte en el sistema que lo originó (SSDD, Dei, Innti). Nullable '
  'porque un reporte nacido en la PWA no viene de ninguno. NO es UNIQUE: dos sistemas '
  'distintos pueden usar el mismo identificador y no hay forma de saberlo desde aquí.';


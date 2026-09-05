-- =============================================================================
-- QTPillo · lote 01 · extensiones
-- Fuente: docs/arquitectura/modelo-datos.md §1.2
-- Depende de: nada (primera migración)
-- Idempotente: sí (create extension if not exists)
-- =============================================================================
-- Todas las extensiones están en el catálogo de PostgreSQL 17 de Supabase.
-- Convención de esquema:
--   * extensions  -> pgcrypto, postgis, vector, pg_jsonschema  (esquema estándar de Supabase)
--   * propio      -> pgmq (esquema pgmq), pg_cron (esquema cron), pg_net (esquema net),
--                    supabase_vault (esquema vault)
-- Las funciones del modelo corren con `set search_path = ''`, así que TODA
-- referencia a estas extensiones va calificada: extensions.digest(), net.http_delete(),
-- pgmq.send(), cron.schedule(), vault.decrypted_secrets.
-- =============================================================================

create schema if not exists extensions;

-- Huellas SHA-256 de la cadena de custodia y del aviso legal (L09, L04).
create extension if not exists pgcrypto with schema extensions;

-- Geofence de ciudad y deduplicación espacial (L13, C04-E1).
create extension if not exists postgis with schema extensions;

-- Vectores de 768 dimensiones para near-duplicates (L11, C09-E2).
create extension if not exists vector with schema extensions;

-- CHECK de esquema sobre los JSONB contractuales (C10-E2).
create extension if not exists pg_jsonschema with schema extensions;

-- Cola transaccional: el mensaje y la fila nacen o mueren juntos (L20, C08-E3).
create extension if not exists pgmq;

-- Los 4 jobs programados (L06, C13-E3).
create extension if not exists pg_cron;

-- Borrado de objetos de Storage desde la retención (L06, C13-E1).
create extension if not exists pg_net;

-- Secretos fuera de las migraciones: service_role_key y supabase_url.
create extension if not exists supabase_vault;

comment on schema extensions is
  'QTPillo: pgcrypto, postgis, vector y pg_jsonschema. Referenciadas siempre calificadas '
  'porque las funciones del modelo usan search_path vacío.';

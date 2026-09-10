-- =============================================================================
-- QTPillo · lote 01 · extensiones y esquemas
-- Fuente: docs/arquitectura/modelo-datos.md
-- Depende de: nada (primera migración)
-- Idempotente: sí (create extension / create schema if not exists)
-- =============================================================================
-- Todas las extensiones están en el catálogo de PostgreSQL 17 de Supabase.
-- Convención de esquema:
--   * extensions  -> pgcrypto, postgis, vector, pg_jsonschema  (esquema estándar de Supabase)
--   * propio      -> pg_cron (esquema cron), pg_net (esquema net), supabase_vault (esquema vault)
-- Las funciones del modelo corren con `set search_path = ''`, así que TODA
-- referencia a estas extensiones va calificada: extensions.digest(), net.http_delete(),
-- cron.schedule(), vault.decrypted_secrets.
--
-- La cola de análisis es la propia tabla public.analisis (SKIP LOCKED): no hay
-- extensión de colas. Un mensaje que vive en la misma fila que el trabajo no puede
-- desincronizarse de él.
-- =============================================================================

create schema if not exists extensions;

-- Huellas SHA-256 de la cadena de custodia y del aviso legal.
create extension if not exists pgcrypto with schema extensions;

-- Geofence de ciudad y deduplicación espacial.
create extension if not exists postgis with schema extensions;

-- Vectores de 768 dimensiones para near-duplicates.
create extension if not exists vector with schema extensions;

-- CHECK de esquema sobre los JSONB contractuales.
create extension if not exists pg_jsonschema with schema extensions;

-- Los jobs programados (retención, reconciliación, recuperación de análisis colgados, actividad).
create extension if not exists pg_cron;

-- Borrado de objetos de Storage desde la retención.
create extension if not exists pg_net;

-- Secretos fuera de las migraciones: service_role_key y supabase_url.
create extension if not exists supabase_vault;

comment on schema extensions is
  'QTPillo: pgcrypto, postgis, vector y pg_jsonschema. Referenciadas siempre calificadas '
  'porque las funciones del modelo usan search_path vacío.';

-- -----------------------------------------------------------------------------
-- Esquema antifraude: el motor separado del expediente
-- -----------------------------------------------------------------------------
-- La exclusión gist sobre tstzrange (un solo perfil vigente) usa los operadores de
-- rango nativos de gist: no necesita btree_gist.
create schema if not exists antifraude;

comment on schema antifraude is
  'QTPillo: `antifraude` decide CÓMO se mide el fraude (catálogo de señales, perfiles de '
  'ejecución, calibraciones, señales medidas, scores por evidencia y por reporte, '
  'embeddings). `public` decide cómo ese resultado se identifica, persiste, protege, '
  'audita, retiene y conecta con el expediente. Se expone en PostgREST: añadir a '
  '[api].schemas en supabase/config.toml y a Exposed schemas en el Dashboard del remoto.';

-- El rol qtpillo_worker nace en el lote 03; su USAGE sobre este esquema se concede allí.
grant usage on schema antifraude to anon, authenticated;

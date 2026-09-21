# Sustituciones que el arnés aplica a cada migración ANTES de ejecutarla en un
# PostgreSQL sin PostGIS, pgvector, pg_jsonschema, pgmq ni pg_cron reales.
# Solo tocan tipos e índices de extensiones ausentes; nunca la lógica.
s/extensions\.geography(Point, *4326)/text/g
s/extensions\.geometry(MultiPolygon, *4326)/text/g
s/::extensions\.geometry/::text/g
s/::extensions\.geography/::text/g
s/extensions\.vector(768)/text/g
s/extensions\.vector\([),; ]\)/text\1/g
s/using gist (ubicacion)/(ubicacion)/g
s/using gist (limite)/(limite)/g
s/using hnsw (embedding extensions\.vector_cosine_ops)/(embedding)/g
s/^create extension if not exists \(postgis\|vector\|pg_jsonschema\|pg_cron\|pg_net\|supabase_vault\|pgmq\).*$/-- [arnés] extensión omitida: \1/
s/^create extension if not exists pgcrypto with schema extensions;/-- [arnés] pgcrypto ya cargado por stubs.sql/
s/with (m = *16, *ef_construction = *64)//g

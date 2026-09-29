# Sustituciones que el arnés aplica a cada migración ANTES de ejecutarla en un
# PostgreSQL sin pgvector, pg_jsonschema, pgmq ni pg_cron reales.
# Solo tocan tipos e índices de extensiones ausentes; nunca la lógica.
# Las de PostGIS están en adapt_postgis.sed (se omiten con HARNESS_POSTGIS=real).
s/extensions\.vector(768)/text/g
s/extensions\.vector\([),; ]\)/text\1/g
s/using hnsw (embedding extensions\.vector_cosine_ops)/(embedding)/g
s/^create extension if not exists \(vector\|pg_jsonschema\|pg_cron\|pg_net\|supabase_vault\|pgmq\).*$/-- [arnés] extensión omitida: \1/
s/^create extension if not exists pgcrypto with schema extensions;/-- [arnés] pgcrypto ya cargado por stubs.sql/
s/with (m = *16, *ef_construction = *64)//g

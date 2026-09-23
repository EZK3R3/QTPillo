-- Lote 90 · el worker resuelve `extensions.vector` en el cast cliente de
-- antifraude.fijar_embedding_ca5; sin USAGE del schema extensions el parser
-- falla con 42501 y el _call lo silencia como postgres_io. Ver HF-worker-grant-extensions.
grant usage on schema extensions to qtpillo_worker;

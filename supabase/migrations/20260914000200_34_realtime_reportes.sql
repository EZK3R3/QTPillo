-- =============================================================================
-- QTPillo · lote 34 · Realtime sobre public.reportes
-- Fuente: docs/arquitectura/modelo-datos.md · 06_reportes_evidencias.sql (reportes)
--         · 13_rls.sql (reportes_select_propio, reportes_select_backoffice)
-- Depende de: 06 (reportes), 13 (RLS de reportes), 14 (SELECT de authenticated)
-- Idempotente: sí (comprueba pg_publication y pg_publication_tables antes de
--              crear la publicación o añadir la tabla)
-- =============================================================================
-- Qué garantiza: la publicación lógica `supabase_realtime` incluye
-- `public.reportes`, de modo que Realtime (postgres_changes) entrega al cliente
-- suscrito cada INSERT y UPDATE de un reporte. Realtime evalúa la RLS de la
-- tabla con el JWT del suscriptor: un ciudadano solo recibe las filas que
-- `reportes_select_propio` le deja ver (autor_id = auth.uid()); validador y
-- administrador reciben las de `reportes_select_backoffice`. Ninguna política
-- cambia en este lote; la publicación no amplía permisos.
--
-- Publicación: en Supabase `supabase_realtime` ya existe, vacía y sin
-- FOR ALL TABLES. En un PostgreSQL sin Supabase (arnés infra/pg-harness) no
-- existe, y este lote la crea vacía con el mismo comportamiento. Si estuviera
-- definida FOR ALL TABLES ya contendría la tabla y no se altera (ALTER … ADD
-- TABLE fallaría con 42P17 / 0A000). En un clúster con wal_level = replica
-- (arnés) CREATE PUBLICATION emite un WARNING, no un error; Supabase corre con
-- wal_level = logical.
--
-- REPLICA IDENTITY: se conserva la predeterminada (clave primaria). El filtro
-- `autor_id=eq.<uid>` y la RLS se evalúan sobre la fila NUEVA de INSERT y
-- UPDATE, que llega completa con cualquier identidad de réplica. `FULL` solo
-- rellenaría el registro OLD de UPDATE/DELETE, que con RLS habilitada queda
-- reducido a la PK igualmente y que el front no consume (no escucha DELETE:
-- un reporte nunca se borra, se purga cambiando de estado). `FULL` duplicaría
-- el WAL de una tabla con geografía y JSONB sin beneficio.
-- =============================================================================

do $$
begin
  if not exists (
    select 1 from pg_catalog.pg_publication where pubname = 'supabase_realtime'
  ) then
    create publication supabase_realtime;
  end if;

  -- Una publicación FOR ALL TABLES ya incluye reportes y no admite ADD TABLE.
  if exists (
    select 1 from pg_catalog.pg_publication
     where pubname = 'supabase_realtime' and puballtables
  ) then
    return;
  end if;

  if not exists (
    select 1 from pg_catalog.pg_publication_tables
     where pubname = 'supabase_realtime'
       and schemaname = 'public' and tablename = 'reportes'
  ) then
    alter publication supabase_realtime add table public.reportes;
  end if;
end
$$;

-- Texto del lote 06 íntegro más la garantía de Realtime.
comment on table public.reportes is
  'QTPillo: raíz única del expediente. No existe DELETE para ningún rol: «borrar» '
  'es purgado_en + estado purgado. El id lo genera el CLIENTE antes de subir los '
  'binarios, y crear_reporte() valida que las rutas de Storage cuelguen de auth.uid()/<ese id>/. '
  'Publicada en supabase_realtime (INSERT/UPDATE) con la RLS de la tabla aplicada al '
  'suscriptor; identidad de réplica por clave primaria.';

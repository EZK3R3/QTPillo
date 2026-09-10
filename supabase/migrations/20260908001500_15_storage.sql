-- =============================================================================
-- QTPillo · lote 15 · Storage: buckets y políticas
-- Fuente: docs/arquitectura/modelo-datos.md
-- Depende de: el esquema storage de Supabase y app_es_validador() (lote 03)
-- Idempotente: sí (on conflict do update + drop policy if exists)
-- =============================================================================
-- El WORM del original NO depende de que la aplicación se porte bien: depende de que
-- NO EXISTAN políticas de SELECT, UPDATE ni DELETE sobre evidencias-originales para
-- ningún rol de cliente. Sin política, la RLS deniega. La ausencia es la garantía.
-- =============================================================================

-- -----------------------------------------------------------------------------
-- 1. Buckets
-- -----------------------------------------------------------------------------
insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values
  ('evidencias-originales', 'evidencias-originales', false, 1572864,
   array['image/jpeg','image/png','image/webp','image/heic']),
  ('evidencias-derivadas',  'evidencias-derivadas',  false, 2097152,
   array['image/jpeg','image/webp']),
  ('dataset',               'dataset',               false, 5242880,
   array['image/jpeg','image/png','image/webp'])
on conflict (id) do update
  set public             = excluded.public,
      file_size_limit    = excluded.file_size_limit,
      allowed_mime_types = excluded.allowed_mime_types;

-- -----------------------------------------------------------------------------
-- 2. evidencias-originales
-- -----------------------------------------------------------------------------
-- ÚNICA política del bucket: subir dentro de la propia carpeta, con exactamente dos
-- niveles (<uid>/<reporte_id>/). El segundo segmento ES reportes.id (el cliente genera
-- el id del reporte), pero la política sola no puede comprobarlo: cuando se sube, la
-- fila del reporte todavía no existe. Comprueba carpeta y profundidad, y
-- crear_reporte() cierra la igualdad.
drop policy if exists originales_insert_propia_carpeta on storage.objects;
create policy originales_insert_propia_carpeta on storage.objects
  for insert to authenticated
  with check (
    bucket_id = 'evidencias-originales'
    and (storage.foldername(name))[1] = (select auth.uid())::text
    and array_length(storage.foldername(name), 1) = 2
  );

-- SIN política SELECT: la lectura ocurre por URL firmada que emite la API con
-- service_role DESPUÉS de registrar_acceso_evidencia(), de modo que todo acceso queda
-- registrado antes de existir el enlace.
-- SIN política UPDATE: sin UPDATE no hay upsert, y una segunda subida al mismo nombre
-- falla en lugar de reemplazar el original. Esto es lo que hace efectivo el WORM.
-- SIN política DELETE: el único borrado legítimo es el de ejecutar_retencion().

-- -----------------------------------------------------------------------------
-- 3. evidencias-derivadas
-- -----------------------------------------------------------------------------
drop policy if exists derivadas_select_autor on storage.objects;
create policy derivadas_select_autor on storage.objects
  for select to authenticated
  using (
    bucket_id = 'evidencias-derivadas'
    and (storage.foldername(name))[1] = (select auth.uid())::text
  );

drop policy if exists derivadas_select_validador on storage.objects;
create policy derivadas_select_validador on storage.objects
  for select to authenticated
  using (
    bucket_id = 'evidencias-derivadas'
    and (select public.app_es_validador())
  );

-- SIN INSERT/UPDATE/DELETE para clientes: las derivadas las produce el worker con
-- service_role, y se permite sobrescribirlas porque son recomputables (no son WORM).

-- -----------------------------------------------------------------------------
-- 4. dataset
-- -----------------------------------------------------------------------------
-- SIN NINGUNA política: el bucket es invisible para cualquier cliente. Solo lo tocan
-- el worker y los scripts de evaluación con service_role.

-- storage.objects pertenece a supabase_storage_admin en Supabase hospedado.
-- No modificar sus metadatos con COMMENT ON TABLE desde postgres: requiere ser
-- propietario y aborta este lote. La garantía WORM la fijan las políticas anteriores;
-- su documentación permanece en este archivo, no en la tabla de la plataforma.

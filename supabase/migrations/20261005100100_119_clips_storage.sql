-- =============================================================================
-- QTPillo · lote 119 · Storage: bucket WORM del clip original (CA-ingesta-clip-video)
-- Fuente: docs/arquitectura/modelo-datos.md · .temp/diseno-mvp-captura-video.md §§3, 14
-- Depende de: el esquema storage de Supabase y (por convencion) el lote 15
-- Idempotente: sí (on conflict do update + drop policy if exists)
-- =============================================================================
-- Bucket SEPARADO del de fotos: evidencias-originales tiene file_size_limit=1572864 y
-- allowed_mime_types=image/* (lote 15). Meter video ahí obligaria a ampliar los limites de
-- la foto y romperia su garantia WORM. Este bucket acota la superficie sensible del clip y
-- conserva su valor probatorio.
-- El WORM del clip NO depende de que la aplicacion se porte bien: depende de que NO EXISTAN
-- politicas de SELECT, UPDATE ni DELETE sobre evidencias-clips-originales para ningun rol de
-- cliente. Sin politica, la RLS deniega. La ausencia es la garantia (mismo criterio que el lote 15).
-- =============================================================================

-- -----------------------------------------------------------------------------
-- 1. Bucket
-- -----------------------------------------------------------------------------
insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values
  ('evidencias-clips-originales', 'evidencias-clips-originales', false, 33554432,
   array['video/mp4','video/webm'])
on conflict (id) do update
  set public             = excluded.public,
      file_size_limit    = excluded.file_size_limit,
      allowed_mime_types = excluded.allowed_mime_types;

-- -----------------------------------------------------------------------------
-- 2. evidencias-clips-originales
-- -----------------------------------------------------------------------------
-- UNICA politica del bucket: subir dentro de la propia carpeta, con exactamente dos
-- niveles (<uid>/<reporte_id>/). El segundo segmento ES reportes.id (el cliente genera el
-- id del reporte), pero la politica sola no puede comprobarlo: cuando se sube, la fila del
-- reporte todavia no existe. Comprueba carpeta y profundidad, y crear_reporte_clip() cierra
-- la igualdad.
drop policy if exists clips_insert_propia_carpeta on storage.objects;
create policy clips_insert_propia_carpeta on storage.objects
  for insert to authenticated
  with check (
    bucket_id = 'evidencias-clips-originales'
    and (storage.foldername(name))[1] = (select auth.uid())::text
    and array_length(storage.foldername(name), 1) = 2
  );

-- SIN politica SELECT: el clip se lee por URL firmada que emite la API con service_role
-- DESPUES de registrar_acceso_evidencia(), de modo que todo acceso queda registrado antes de
-- existir el enlace. Sin URL publica.
-- SIN politica UPDATE: sin UPDATE no hay upsert, y una segunda subida al mismo nombre falla
-- en lugar de reemplazar el original. Esto es lo que hace efectivo el WORM.
-- SIN politica DELETE: el unico borrado legitimo es el de ejecutar_retencion().

-- storage.objects pertenece a supabase_storage_admin en Supabase hospedado: no se le aplican
-- COMMENT ON TABLE desde postgres (requiere ser propietario y abortaria el lote). La garantia
-- WORM la fijan las politicas anteriores; su documentacion permanece en este archivo.

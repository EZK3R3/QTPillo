-- =============================================================================
-- QTPillo · test 09 · politicas de Storage
-- Cubre E1.1 (sdd/reto1-bo-base-datos/spec) · valida lotes 15 y 36
-- Garantia: cuatro buckets privados con sus limites exactos (fotos, clip, derivadas y
-- dataset); el original y el clip son WORM por AUSENCIA de politicas SELECT/UPDATE/DELETE
-- (no por convencion de la aplicacion); la subida exige la propia carpeta con exactamente
-- dos niveles; el autor lee sus derivadas por pertenencia al reporte, solo redactada y
-- miniatura no purgadas; el bucket dataset es invisible para cualquier cliente.
-- =============================================================================
begin;
select * from no_plan();

-- ── Los tres buckets con sus limites exactos ────────────────────────────────
select is((select count(*)::int from storage.buckets
            where id in ('evidencias-originales','evidencias-derivadas','dataset')), 3,
  'los tres buckets existen');

select is((select file_size_limit from storage.buckets where id = 'evidencias-originales'),
  1572864::bigint,
  'el original tope 1,5 MiB: tope DURO en el bucket que respalda el limite de la PWA');
select is((select file_size_limit from storage.buckets where id = 'evidencias-derivadas'),
  2097152::bigint,
  'la derivada admite 2 MiB: la redaccion y el reencode pueden crecer sobre el JPEG de camara');
select is((select file_size_limit from storage.buckets where id = 'dataset'),
  67108864::bigint, 'el dataset admite 64 MiB: techo fisico igual al maximo configurable del limite por muestra (lote 78)');

select ok(not (select public from storage.buckets where id = 'evidencias-originales'),
  'ningun bucket es publico');
select ok(not (select public from storage.buckets where id = 'evidencias-derivadas'), 'idem derivadas');
select ok(not (select public from storage.buckets where id = 'dataset'), 'idem dataset');

select is((select allowed_mime_types from storage.buckets where id = 'evidencias-derivadas'),
  array['image/jpeg','image/png','image/webp'],
  'las derivadas admiten los formatos que produce el worker: jpeg o webp (redactada, miniatura) y png (mapa forense)');
select is((select allowed_mime_types from storage.buckets where id = 'evidencias-originales'),
  array['image/jpeg','image/png','image/webp','image/heic'],
  'los originales admiten los cuatro MIME que declara limites_captura');

-- ── El bucket del clip (lote 119): separado, privado y WORM ─────────────────
select is((select file_size_limit from storage.buckets where id = 'evidencias-clips-originales'),
  33554432::bigint,
  'el clip admite 32 MiB: tope DURO en el bucket que respalda limites_clip');
select ok(not (select public from storage.buckets where id = 'evidencias-clips-originales'),
  'el bucket del clip no es publico');
select is((select allowed_mime_types from storage.buckets where id = 'evidencias-clips-originales'),
  array['video/mp4','video/webm'],
  'el clip admite solo los dos MIME que declara limites_clip');
select ok(exists (select 1 from pg_policies
    where schemaname = 'storage' and tablename = 'objects' and policyname = 'clips_insert_propia_carpeta'),
  'existe clips_insert_propia_carpeta');
select ok(
  (select with_check like '%evidencias-clips-originales%'
       and with_check like '%auth.uid()%'
       and with_check like '%array_length(storage.foldername(name), 1) = 2%'
       and 'authenticated' = any(roles)
     from pg_policies where schemaname = 'storage' and tablename = 'objects'
      and policyname = 'clips_insert_propia_carpeta'),
  'el clip se sube solo a la propia carpeta de dos niveles, con el uid de la sesion');
select is(
  (select count(*)::int from pg_policies
    where schemaname = 'storage' and tablename = 'objects'
      and (qual like '%evidencias-clips-originales%' or with_check like '%evidencias-clips-originales%')
      and cmd in ('SELECT','UPDATE','DELETE')), 0,
  'NO hay politica SELECT/UPDATE/DELETE sobre el bucket del clip: el WORM es la ausencia de politicas');

-- El limite del bucket y el de la PWA son EL MISMO numero.
select is(
  (select file_size_limit from storage.buckets where id = 'evidencias-originales'),
  (public.limites_captura() ->> 'max_bytes')::bigint,
  'file_size_limit del bucket = limites_captura.max_bytes: un solo contrato');

-- ── Las politicas, por nombre exacto ────────────────────────────────────────
select ok(exists (select 1 from pg_policies
    where schemaname = 'storage' and tablename = 'objects'
      and policyname = 'originales_insert_propia_carpeta'),
  'existe originales_insert_propia_carpeta');
select ok(exists (select 1 from pg_policies
    where schemaname = 'storage' and tablename = 'objects' and policyname = 'derivadas_select_autor'),
  'existe derivadas_select_autor');
select ok(exists (select 1 from pg_policies
    where schemaname = 'storage' and tablename = 'objects' and policyname = 'derivadas_select_validador'),
  'existe derivadas_select_validador');
select is(
  (select count(*)::int from pg_policies where schemaname = 'storage' and tablename = 'objects'), 4,
  'exactamente cuatro politicas sobre storage.objects: originales y clips suben a su propia carpeta, y las derivadas se leen por autor y por validador');

-- ── Lo que hace efectivo el WORM es la AUSENCIA de politicas ────────────────
select is(
  (select count(*)::int from pg_policies
    where schemaname = 'storage' and tablename = 'objects' and cmd = 'SELECT'
      and qual like '%evidencias-originales%'), 0,
  'NO hay politica SELECT sobre originales: la lectura pasa por una URL firmada que la API '
  'emite DESPUES de registrar_acceso_evidencia()');

select is(
  (select count(*)::int from pg_policies
    where schemaname = 'storage' and tablename = 'objects' and cmd in ('UPDATE','DELETE')), 0,
  'NO hay ninguna politica UPDATE ni DELETE sobre storage.objects: sin UPDATE no hay upsert, '
  'y una segunda subida al mismo nombre FALLA en lugar de reemplazar el original');

select is(
  (select count(*)::int from pg_policies
    where schemaname = 'storage' and tablename = 'objects' and cmd = 'INSERT'
      and (with_check like '%evidencias-derivadas%' or with_check like '%dataset%')), 0,
  'ningun cliente sube derivadas ni dataset: las produce el worker con service_role');

select is(
  (select count(*)::int from pg_policies
    where schemaname = 'storage' and tablename = 'objects'
      and (qual like '%dataset%' or with_check like '%dataset%')), 0,
  'el bucket dataset no tiene NINGUNA politica: es invisible para cualquier cliente');

select ok(
  (select relrowsecurity from pg_class c join pg_namespace n on n.oid = c.relnamespace
    where n.nspname = 'storage' and c.relname = 'objects'),
  'storage.objects tiene RLS habilitada');

-- ── La condicion de la politica de subida ───────────────────────────────────
select ok(
  (select with_check like '%array_length(storage.foldername(name), 1) = 2%'
     from pg_policies where schemaname = 'storage' and tablename = 'objects'
      and policyname = 'originales_insert_propia_carpeta'),
  'la politica exige EXACTAMENTE dos niveles de carpeta: comprueba carpeta y profundidad, '
  'y crear_reporte() cierra la igualdad con reportes.id');

select ok(
  (select with_check like '%auth.uid()%' from pg_policies
    where schemaname = 'storage' and tablename = 'objects'
      and policyname = 'originales_insert_propia_carpeta'),
  'y exige que el primer segmento sea el uid del autor: nadie escribe en la carpeta de otro');

select ok(
  (select with_check like '%evidencias-originales%' from pg_policies
    where schemaname = 'storage' and tablename = 'objects'
      and policyname = 'originales_insert_propia_carpeta'),
  'y esta acotada al bucket de originales');

select ok(
  (select 'authenticated' = any(roles) and not ('anon' = any(roles)) from pg_policies
    where schemaname = 'storage' and tablename = 'objects'
      and policyname = 'originales_insert_propia_carpeta'),
  'solo authenticated sube: anon no tiene ninguna politica sobre storage.objects');

select ok(
  (select qual like '%app_es_validador()%' from pg_policies
    where schemaname = 'storage' and tablename = 'objects'
      and policyname = 'derivadas_select_validador'),
  'el validador lee derivadas por app_es_validador(): el rol vive en la tabla, no en el JWT');

-- ── La lectura de derivadas del autor, por pertenencia ──────────────────────
-- E1.1: la politica une el objeto con su fila de evidencias y el reporte del autor
select ok(coalesce(
  (select qual like '%ruta_storage%' and qual like '%reportes%' and qual like '%autor_id%'
     from pg_policies where schemaname = 'storage' and tablename = 'objects'
      and policyname = 'derivadas_select_autor'), false),
  'derivadas_select_autor une el objeto con evidencias.ruta_storage y el autor del reporte');
select ok(coalesce(
  (select qual not like '%foldername%' from pg_policies
    where schemaname = 'storage' and tablename = 'objects' and policyname = 'derivadas_select_autor'), false),
  'y no depende de la carpeta: sirve la ruta del worker {evidencia_id}/{evidencia_id}/{evidencia_id}_{tipo}.jpg');
select ok(coalesce(
  (select qual like '%redactada%' and qual like '%miniatura%' from pg_policies
    where schemaname = 'storage' and tablename = 'objects' and policyname = 'derivadas_select_autor'), false),
  'y solo abre redactada y miniatura: el mapa forense queda fuera');
select ok(coalesce(
  (select qual like '%purgado_en IS NULL%' from pg_policies
    where schemaname = 'storage' and tablename = 'objects' and policyname = 'derivadas_select_autor'), false),
  'y solo derivadas no purgadas');
select ok(coalesce(
  (select qual like '%auth.uid()%' and roles = array['authenticated']::name[] from pg_policies
    where schemaname = 'storage' and tablename = 'objects' and policyname = 'derivadas_select_autor'), false),
  'y es de authenticated con el uid de la sesion');

select * from finish();
rollback;

-- =============================================================================
-- QTPillo · test 09 · políticas de Storage
-- Evidencia de §6 (L05, L07, L08) · referenciado desde C06-E1 y C06-E2 (INC-43)
-- =============================================================================
begin;
select * from no_plan();

-- ── Los tres buckets con sus límites exactos ────────────────────────────────
select is((select count(*)::int from storage.buckets
            where id in ('evidencias-originales','evidencias-derivadas','dataset')), 3,
  'los tres buckets existen');

select is((select file_size_limit from storage.buckets where id='evidencias-originales'),
  1572864::bigint,
  'el original tope 1,5 MiB: tope DURO en el bucket que respalda el limite de la PWA (P6)');
select is((select file_size_limit from storage.buckets where id='evidencias-derivadas'),
  2097152::bigint,
  'la derivada admite 2 MiB: la redaccion y el reencode pueden crecer sobre el JPEG de camara');
select is((select file_size_limit from storage.buckets where id='dataset'),
  5242880::bigint, 'el dataset admite 5 MiB: incluye imagenes a resolucion original');

select ok(not (select public from storage.buckets where id='evidencias-originales'),
  'ningun bucket es publico');
select ok(not (select public from storage.buckets where id='evidencias-derivadas'), 'idem derivadas');
select ok(not (select public from storage.buckets where id='dataset'), 'idem dataset');

select is((select allowed_mime_types from storage.buckets where id='evidencias-derivadas'),
  array['image/jpeg','image/webp'],
  'las derivadas solo admiten los dos formatos que produce el worker: no hay heic ni png '
  'porque nada los genera');

-- ── Las políticas, por nombre exacto ────────────────────────────────────────
select ok(exists (select 1 from pg_policies
    where schemaname='storage' and tablename='objects'
      and policyname='originales_insert_propia_carpeta'),
  'existe originales_insert_propia_carpeta');
select ok(exists (select 1 from pg_policies
    where schemaname='storage' and tablename='objects' and policyname='derivadas_select_autor'),
  'existe derivadas_select_autor');
select ok(exists (select 1 from pg_policies
    where schemaname='storage' and tablename='objects' and policyname='derivadas_select_validador'),
  'existe derivadas_select_validador');

-- ── Lo que hace efectivo el WORM es la AUSENCIA de políticas ────────────────
select is(
  (select count(*)::int from pg_policies
    where schemaname='storage' and tablename='objects' and cmd='SELECT'
      and qual like '%evidencias-originales%'), 0,
  'NO hay politica SELECT sobre originales: la lectura pasa por una URL firmada que la API '
  'emite DESPUES de registrar_acceso_evidencia(), de modo que todo acceso queda registrado '
  'antes de existir el enlace');

select is(
  (select count(*)::int from pg_policies
    where schemaname='storage' and tablename='objects' and cmd in ('UPDATE','DELETE')), 0,
  'NO hay ninguna politica UPDATE ni DELETE sobre storage.objects para ningun rol: sin '
  'UPDATE no hay upsert, y una segunda subida al mismo nombre FALLA en lugar de reemplazar '
  'el original. Eso es lo que hace efectivo el WORM, y no depende de que la aplicacion se '
  'porte bien');

select is(
  (select count(*)::int from pg_policies
    where schemaname='storage' and tablename='objects' and qual like '%dataset%'), 0,
  'el bucket dataset no tiene NINGUNA politica: es invisible para cualquier cliente');

select ok(
  (select relrowsecurity from pg_class c join pg_namespace n on n.oid=c.relnamespace
    where n.nspname='storage' and c.relname='objects'),
  'storage.objects tiene RLS habilitada');

-- ── La condición de la política de subida ───────────────────────────────────
select ok(
  (select with_check like '%array_length(storage.foldername(name), 1) = 2%'
     from pg_policies where schemaname='storage' and tablename='objects'
      and policyname='originales_insert_propia_carpeta'),
  'la politica exige EXACTAMENTE dos niveles de carpeta: impide rutas mas profundas o mas '
  'planas. Por D11 el segundo segmento ES reportes.id, pero la politica sola no puede '
  'comprobarlo (cuando se sube, la fila del reporte todavia no existe): comprueba carpeta '
  'y profundidad, y crear_reporte() cierra la igualdad');

select ok(
  (select with_check like '%auth.uid()%' from pg_policies
    where schemaname='storage' and tablename='objects'
      and policyname='originales_insert_propia_carpeta'),
  'y exige que el primer segmento sea el uid del autor: nadie escribe en la carpeta de otro');

select * from finish();
rollback;

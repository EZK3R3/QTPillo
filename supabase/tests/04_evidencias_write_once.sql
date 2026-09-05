-- =============================================================================
-- QTPillo · test 04 · write-once de la evidencia
-- Cubre C06-E2, C06-E3, C13-E3 · valida el lote 03
-- =============================================================================
begin;
select * from no_plan();

insert into auth.users (instance_id, id, aud, role, email, created_at, updated_at)
values ('00000000-0000-0000-0000-000000000000',
        '91000000-0000-4000-8000-000000000001', 'authenticated', 'authenticated',
        't04@qtpillo.test', now(), now())
on conflict (id) do nothing;

insert into public.reportes (id, autor_id, ubicacion, aviso_legal_id, consentimiento_hash)
values ('91000000-0000-4000-8000-0000000000aa', '91000000-0000-4000-8000-000000000001',
        extensions.st_setsrid(extensions.st_makepoint(-75.5812, 6.2442), 4326)::extensions.geography,
        (select id from public.avisos_legales where vigente_hasta is null),
        (select sha256 from public.avisos_legales where vigente_hasta is null));

insert into public.evidencias (id, reporte_id, tipo, orden, bucket, ruta_storage, mime,
                               tamano_bytes, sha256_servidor, hash_cliente)
values ('91000000-0000-4000-8000-0000000000e1', '91000000-0000-4000-8000-0000000000aa',
        'original', 1, 'evidencias-originales',
        '91000000-0000-4000-8000-000000000001/91000000-0000-4000-8000-0000000000aa/91000000-0000-4000-8000-0000000000e1.jpg',
        'image/jpeg', 500000, repeat('ab', 32), repeat('ab', 32));

-- ── Columnas generadas ──────────────────────────────────────────────────────
select ok(
  (select hash_coincide from public.evidencias where id = '91000000-0000-4000-8000-0000000000e1'),
  'hash_coincide es generada: hash_cliente = sha256_servidor');
select ok(
  (select es_principal from public.evidencias where id = '91000000-0000-4000-8000-0000000000e1'),
  'es_principal es generada: orden = 1');

-- ── C06-E2: lo probatorio no se reescribe ───────────────────────────────────
select throws_ok(
  $$update public.evidencias set sha256_servidor = repeat('ff', 32)
     where id = '91000000-0000-4000-8000-0000000000e1'$$,
  null, 'sha256_servidor es write-once: si se pudiera cambiar, la huella no probaria nada');
select throws_ok(
  $$update public.evidencias set ruta_storage = 'otra/ruta/x.jpg'
     where id = '91000000-0000-4000-8000-0000000000e1'$$,
  null, 'ruta_storage es write-once');
select throws_ok(
  $$update public.evidencias set tamano_bytes = 1
     where id = '91000000-0000-4000-8000-0000000000e1'$$,
  null, 'tamano_bytes es write-once');
select throws_ok(
  $$delete from public.evidencias where id = '91000000-0000-4000-8000-0000000000e1'$$,
  null, 'una evidencia NO se borra: la purga es purgado_en (C13-E3)');

-- ── Lo que el worker sí puede escribir ──────────────────────────────────────
select lives_ok(
  $$update public.evidencias
       set phash = B'1010101010101010101010101010101010101010101010101010101010101010',
           exif_saneado = '{"make":"Apple","model":"iPhone 15"}'::jsonb,
           integridad_verificada_en = now()
     where id = '91000000-0000-4000-8000-0000000000e1'$$,
  'el worker si escribe phash, exif_saneado e integridad_verificada_en');

-- Una vez verificada la integridad, la marca no se mueve.
select throws_ok(
  $$update public.evidencias set integridad_verificada_en = now() + interval '1 day'
     where id = '91000000-0000-4000-8000-0000000000e1'$$,
  null, 'integridad_verificada_en no se puede reescribir una vez fijada');

-- ── Los CHECK de esquema JSON ───────────────────────────────────────────────
select throws_ok(
  $$update public.evidencias set exif_saneado = '{"gps_lat":6.2,"telefono":"3001234567"}'::jsonb
     where id = '91000000-0000-4000-8000-0000000000e1'$$,
  null, 'el EXIF es una LISTA BLANCA de 8 etiquetas: una clave fuera de ella se rechaza (L07)');

select throws_ok(
  $$update public.evidencias set detecciones = '[{"clase":"carro","bbox":[0,0,2,1],"confianza":0.9}]'::jsonb
     where id = '91000000-0000-4000-8000-0000000000e1'$$,
  null, 'la bbox va normalizada 0..1: un 2 se rechaza');

select lives_ok(
  $$update public.evidencias
       set detecciones = '[{"clase":"carro","bbox":[0.1,0.2,0.3,0.4],"confianza":0.92}]'::jsonb
     where id = '91000000-0000-4000-8000-0000000000e1'$$,
  'una deteccion bien formada pasa el esquema detecciones.v1');

-- ── Coherencias de tipo, bucket y ruta ──────────────────────────────────────
select throws_ok(
  $$insert into public.evidencias (reporte_id, tipo, orden, bucket, ruta_storage, mime,
      tamano_bytes, sha256_servidor, derivada_de)
    values ('91000000-0000-4000-8000-0000000000aa','original',2,'evidencias-originales',
      '91000000-0000-4000-8000-000000000001/91000000-0000-4000-8000-0000000000aa/91000000-0000-4000-8000-0000000000e9.jpg',
      'image/jpeg',1000,repeat('cd',32),'91000000-0000-4000-8000-0000000000e1')$$,
  null, 'un original con derivada_de se rechaza: (tipo=original) = (derivada_de is null)');

select throws_ok(
  $$insert into public.evidencias (reporte_id, tipo, orden, bucket, ruta_storage, mime,
      tamano_bytes, sha256_servidor, derivada_de)
    values ('91000000-0000-4000-8000-0000000000aa','redactada',1,'evidencias-originales',
      '91000000-0000-4000-8000-000000000001/91000000-0000-4000-8000-0000000000aa/91000000-0000-4000-8000-0000000000e8_redactada.webp',
      'image/webp',1000,repeat('ce',32),'91000000-0000-4000-8000-0000000000e1')$$,
  null, 'una derivada en el bucket de originales se rechaza: el WORM es solo para el original');

select throws_ok(
  $$insert into public.evidencias (reporte_id, tipo, orden, bucket, ruta_storage, mime,
      tamano_bytes, sha256_servidor)
    values ('91000000-0000-4000-8000-0000000000aa','original',2,'evidencias-originales',
      'ruta/plana.jpg','image/jpeg',1000,repeat('cf',32))$$,
  null, 'una ruta que no sigue <uid>/<reporte_id>/<evidencia_id>.<ext> se rechaza');

select throws_ok(
  $$insert into public.evidencias (reporte_id, tipo, orden, bucket, ruta_storage, mime,
      tamano_bytes, sha256_servidor)
    values ('91000000-0000-4000-8000-0000000000aa','original',2,'evidencias-originales',
      '91000000-0000-4000-8000-000000000001/91000000-0000-4000-8000-0000000000aa/91000000-0000-4000-8000-0000000000e7.jpg',
      'image/jpeg', 2000000, repeat('da',32))$$,
  null, 'un original de mas de 1,5 MiB se rechaza: coincide con el limite del bucket (P6)');

-- ── v3: dos mapas forenses del mismo original, con modelos distintos ────────
select lives_ok(
  $$insert into public.evidencias (reporte_id, tipo, orden, bucket, ruta_storage, mime,
      tamano_bytes, sha256_servidor, derivada_de, modelo_id)
    values ('91000000-0000-4000-8000-0000000000aa','mapa_forense',1,'evidencias-derivadas',
      '91000000-0000-4000-8000-000000000001/91000000-0000-4000-8000-0000000000aa/91000000-0000-4000-8000-0000000000e1_mapa_trufor_prob.webp',
      'image/webp', 90000, repeat('1a',32), '91000000-0000-4000-8000-0000000000e1',
      (select id from public.modelos_ia where clave='splicing-trufor'))$$,
  'se admite un mapa forense de TruFor sobre el original');

select lives_ok(
  $$insert into public.evidencias (reporte_id, tipo, orden, bucket, ruta_storage, mime,
      tamano_bytes, sha256_servidor, derivada_de, modelo_id)
    values ('91000000-0000-4000-8000-0000000000aa','mapa_forense',1,'evidencias-derivadas',
      '91000000-0000-4000-8000-000000000001/91000000-0000-4000-8000-0000000000aa/91000000-0000-4000-8000-0000000000e1_mapa_splicing_prob.webp',
      'image/webp', 90000, repeat('1b',32), '91000000-0000-4000-8000-0000000000e1',
      (select id from public.modelos_ia where clave='splicing-catnet'))$$,
  'y OTRO de CAT-Net con el MISMO orden: el UNIQUE (reporte_id,tipo,orden) es parcial (v3)');

select throws_ok(
  $$insert into public.evidencias (reporte_id, tipo, orden, bucket, ruta_storage, mime,
      tamano_bytes, sha256_servidor, derivada_de, modelo_id)
    values ('91000000-0000-4000-8000-0000000000aa','mapa_forense',1,'evidencias-derivadas',
      '91000000-0000-4000-8000-000000000001/91000000-0000-4000-8000-0000000000aa/91000000-0000-4000-8000-0000000000e1_mapa_otro.webp',
      'image/webp', 90000, repeat('1c',32), '91000000-0000-4000-8000-0000000000e1',
      (select id from public.modelos_ia where clave='splicing-trufor'))$$,
  null, 'pero NO dos del mismo modelo: la identidad de un mapa es (original, modelo)');

select * from finish();
rollback;

-- =============================================================================
-- QTPillo · test 04 · write-once de la evidencia
-- Garantia: las columnas probatorias del original no se reescriben ni se borran; el
-- worker si escribe phash, exif y la marca de integridad (una sola vez); los CHECK
-- acoplan tipo, bucket, MIME, tamano y ruta; dos mapas forenses por original, uno por modelo.
-- =============================================================================
begin;
select * from no_plan();

insert into auth.users (instance_id, id, aud, role, email, created_at, updated_at)
values ('00000000-0000-0000-0000-000000000000',
        '04000000-0000-4000-8000-000000000001', 'authenticated', 'authenticated',
        't04@qtpillo.test', now(), now())
on conflict (id) do nothing;

insert into public.reportes (id, autor_id, ubicacion, aviso_legal_id, consentimiento_hash)
values ('04000000-0000-4000-8000-0000000000aa', '04000000-0000-4000-8000-000000000001',
        extensions.st_setsrid(extensions.st_makepoint(-75.5812, 6.2442), 4326)::extensions.geography,
        (select id from public.avisos_legales where vigente_hasta is null),
        (select sha256 from public.avisos_legales where vigente_hasta is null));

insert into public.evidencias (id, reporte_id, tipo, orden, bucket, ruta_storage, mime,
                               tamano_bytes, sha256_servidor, hash_cliente)
values ('04000000-0000-4000-8000-0000000000e1', '04000000-0000-4000-8000-0000000000aa',
        'original', 1, 'evidencias-originales',
        '04000000-0000-4000-8000-000000000001/04000000-0000-4000-8000-0000000000aa/04000000-0000-4000-8000-0000000000e1.jpg',
        'image/jpeg', 500000, repeat('ab', 32), repeat('ab', 32));

-- ── Columnas generadas ──────────────────────────────────────────────────────
select ok(
  (select hash_coincide from public.evidencias where id = '04000000-0000-4000-8000-0000000000e1'),
  'hash_coincide es generada: hash_cliente = sha256_servidor');
select ok(
  (select es_principal from public.evidencias where id = '04000000-0000-4000-8000-0000000000e1'),
  'es_principal es generada: orden = 1');

-- ── Lo probatorio no se reescribe ───────────────────────────────────────────
select throws_like(
  $$update public.evidencias set sha256_servidor = repeat('ff', 32)
     where id = '04000000-0000-4000-8000-0000000000e1'$$,
  '%evidencias_write_once%',
  'sha256_servidor es write-once: si se pudiera cambiar, la huella no probaria nada');
select throws_like(
  $$update public.evidencias set ruta_storage = 'otra/ruta/x.jpg'
     where id = '04000000-0000-4000-8000-0000000000e1'$$,
  '%evidencias_write_once%', 'ruta_storage es write-once');
select throws_like(
  $$update public.evidencias set tamano_bytes = 1
     where id = '04000000-0000-4000-8000-0000000000e1'$$,
  '%evidencias_write_once%', 'tamano_bytes es write-once');
select throws_like(
  $$update public.evidencias set hash_cliente = repeat('cd', 32)
     where id = '04000000-0000-4000-8000-0000000000e1'$$,
  '%evidencias_write_once%', 'hash_cliente es write-once: no se corrige la huella del dispositivo a posteriori');
select throws_like(
  $$delete from public.evidencias where id = '04000000-0000-4000-8000-0000000000e1'$$,
  '%evidencias_write_once%', 'una evidencia NO se borra: la purga es purgado_en');

-- ── Lo que el worker si puede escribir ──────────────────────────────────────
select lives_ok(
  $$update public.evidencias
       set phash = B'1010101010101010101010101010101010101010101010101010101010101010',
           exif_saneado = '{"make":"Apple","model":"iPhone 15"}'::jsonb,
           integridad_verificada_en = now()
     where id = '04000000-0000-4000-8000-0000000000e1'$$,
  'el worker si escribe phash, exif_saneado e integridad_verificada_en');

select throws_like(
  $$update public.evidencias set integridad_verificada_en = now() + interval '1 day'
     where id = '04000000-0000-4000-8000-0000000000e1'$$,
  '%integridad_verificada_en ya estaba fijada%',
  'integridad_verificada_en no se puede reescribir una vez fijada');

-- La verificacion de integridad es un hecho del expediente: entra en la cadena UNA vez.
select is(
  (select count(*)::int from public.custodia_eventos
    where reporte_id = '04000000-0000-4000-8000-0000000000aa' and accion = 'evidencia_verificada'), 1,
  'fijar integridad_verificada_en emite evidencia_verificada en la cadena');
select ok(
  (select payload ->> 'sha256' = repeat('ab', 32) and (payload ->> 'hash_cliente_coincide')::boolean
     from public.custodia_eventos
    where reporte_id = '04000000-0000-4000-8000-0000000000aa' and accion = 'evidencia_verificada'),
  'el evento lleva el sha256 verificado y si la huella del cliente coincidio');

-- ── Los CHECK de esquema JSON (solo con pg_jsonschema real) ─────────────────
select case when exists (select 1 from pg_extension where extname = 'pg_jsonschema')
  then throws_ok(
    $$update public.evidencias set exif_saneado = '{"gps_lat":6.2,"telefono":"3001234567"}'::jsonb
       where id = '04000000-0000-4000-8000-0000000000e1'$$,
    '23514', null, 'el EXIF es una LISTA BLANCA de 8 etiquetas: una clave fuera de ella se rechaza')
  else skip(1, 'requiere pg_jsonschema real: el arnes acepta cualquier JSON') end;

select case when exists (select 1 from pg_extension where extname = 'pg_jsonschema')
  then throws_ok(
    $$update public.evidencias set detecciones = '[{"clase":"carro","bbox":[0,0,2,1],"confianza":0.9}]'::jsonb
       where id = '04000000-0000-4000-8000-0000000000e1'$$,
    '23514', null, 'la bbox va normalizada 0..1: un 2 se rechaza')
  else skip(1, 'requiere pg_jsonschema real: el arnes acepta cualquier JSON') end;

select lives_ok(
  $$update public.evidencias
       set detecciones = '[{"clase":"carro","bbox":[0.1,0.2,0.3,0.4],"confianza":0.92}]'::jsonb
     where id = '04000000-0000-4000-8000-0000000000e1'$$,
  'una deteccion bien formada pasa el esquema detecciones.v1');

-- ── Coherencias de tipo, bucket, tamano y ruta ──────────────────────────────
select throws_ok(
  $$insert into public.evidencias (reporte_id, tipo, orden, bucket, ruta_storage, mime,
      tamano_bytes, sha256_servidor, derivada_de)
    values ('04000000-0000-4000-8000-0000000000aa','original',2,'evidencias-originales',
      '04000000-0000-4000-8000-000000000001/04000000-0000-4000-8000-0000000000aa/04000000-0000-4000-8000-0000000000e9.jpg',
      'image/jpeg',1000,repeat('cd',32),'04000000-0000-4000-8000-0000000000e1')$$,
  '23514', null, 'un original con derivada_de se rechaza: (tipo = original) = (derivada_de is null)');

select throws_ok(
  $$insert into public.evidencias (reporte_id, tipo, orden, bucket, ruta_storage, mime,
      tamano_bytes, sha256_servidor, derivada_de)
    values ('04000000-0000-4000-8000-0000000000aa','redactada',1,'evidencias-originales',
      '04000000-0000-4000-8000-000000000001/04000000-0000-4000-8000-0000000000aa/04000000-0000-4000-8000-0000000000e8_redactada.webp',
      'image/webp',1000,repeat('ce',32),'04000000-0000-4000-8000-0000000000e1')$$,
  '23514', null, 'una derivada en el bucket de originales se rechaza: el WORM es solo para el original');

select throws_ok(
  $$insert into public.evidencias (reporte_id, tipo, orden, bucket, ruta_storage, mime,
      tamano_bytes, sha256_servidor, derivada_de)
    values ('04000000-0000-4000-8000-0000000000aa','redactada',1,'evidencias-derivadas',
      '04000000-0000-4000-8000-000000000001/04000000-0000-4000-8000-0000000000aa/04000000-0000-4000-8000-0000000000e8_redactada.png',
      'image/png',1000,repeat('ce',32),'04000000-0000-4000-8000-0000000000e1')$$,
  '23514', null, 'una redactada en png se rechaza: la redactada y la miniatura son jpeg o webp');

select throws_ok(
  $$insert into public.evidencias (reporte_id, tipo, orden, bucket, ruta_storage, mime,
      tamano_bytes, sha256_servidor)
    values ('04000000-0000-4000-8000-0000000000aa','original',2,'evidencias-originales',
      'ruta/plana.jpg','image/jpeg',1000,repeat('cf',32))$$,
  '23514', null, 'una ruta que no sigue <uid>/<reporte_id>/<evidencia_id>.<ext> se rechaza');

select throws_ok(
  $$insert into public.evidencias (reporte_id, tipo, orden, bucket, ruta_storage, mime,
      tamano_bytes, sha256_servidor)
    values ('04000000-0000-4000-8000-0000000000aa','original',2,'evidencias-originales',
      '04000000-0000-4000-8000-000000000001/04000000-0000-4000-8000-0000000000aa/04000000-0000-4000-8000-0000000000e7.jpg',
      'image/jpeg', 2000000, repeat('da',32))$$,
  '23514', null, 'un original de mas de 1,5 MiB se rechaza: coincide con el limite del bucket');

select throws_ok(
  $$insert into public.evidencias (reporte_id, tipo, orden, bucket, ruta_storage, mime,
      tamano_bytes, sha256_servidor)
    values ('04000000-0000-4000-8000-0000000000aa','original',4,'evidencias-originales',
      '04000000-0000-4000-8000-000000000001/04000000-0000-4000-8000-0000000000aa/04000000-0000-4000-8000-0000000000e6.jpg',
      'image/jpeg', 1000, repeat('db',32))$$,
  '23514', null, 'orden 4 se rechaza: como mucho tres evidencias por reporte');

select throws_ok(
  $$insert into public.evidencias (reporte_id, tipo, orden, bucket, ruta_storage, mime,
      tamano_bytes, sha256_servidor)
    values ('04000000-0000-4000-8000-0000000000aa','original',1,'evidencias-originales',
      '04000000-0000-4000-8000-000000000001/04000000-0000-4000-8000-0000000000aa/04000000-0000-4000-8000-0000000000e5.jpg',
      'image/jpeg', 1000, repeat('dc',32))$$,
  '23505', null, 'un segundo original con orden 1 se rechaza: (reporte_id, tipo, orden) es unico');

-- ── Dos mapas forenses del mismo original, con modelos distintos ────────────
select lives_ok(
  $$insert into public.evidencias (reporte_id, tipo, orden, bucket, ruta_storage, mime,
      tamano_bytes, sha256_servidor, derivada_de, modelo_id)
    values ('04000000-0000-4000-8000-0000000000aa','mapa_forense',1,'evidencias-derivadas',
      '04000000-0000-4000-8000-000000000001/04000000-0000-4000-8000-0000000000aa/04000000-0000-4000-8000-0000000000e1_mapa_trufor_prob.png',
      'image/png', 90000, repeat('1a',32), '04000000-0000-4000-8000-0000000000e1',
      (select id from public.modelos_ia where clave='splicing-trufor'))$$,
  'se admite un mapa forense de TruFor sobre el original');

select lives_ok(
  $$insert into public.evidencias (reporte_id, tipo, orden, bucket, ruta_storage, mime,
      tamano_bytes, sha256_servidor, derivada_de, modelo_id)
    values ('04000000-0000-4000-8000-0000000000aa','mapa_forense',1,'evidencias-derivadas',
      '04000000-0000-4000-8000-000000000001/04000000-0000-4000-8000-0000000000aa/04000000-0000-4000-8000-0000000000e1_mapa_splicing_prob.png',
      'image/png', 90000, repeat('1b',32), '04000000-0000-4000-8000-0000000000e1',
      (select id from public.modelos_ia where clave='splicing-catnet'))$$,
  'y OTRO de CAT-Net con el MISMO orden: el UNIQUE (reporte_id, tipo, orden) es parcial');

select throws_ok(
  $$insert into public.evidencias (reporte_id, tipo, orden, bucket, ruta_storage, mime,
      tamano_bytes, sha256_servidor, derivada_de, modelo_id)
    values ('04000000-0000-4000-8000-0000000000aa','mapa_forense',1,'evidencias-derivadas',
      '04000000-0000-4000-8000-000000000001/04000000-0000-4000-8000-0000000000aa/04000000-0000-4000-8000-0000000000e1_mapa_otro.png',
      'image/png', 90000, repeat('1c',32), '04000000-0000-4000-8000-0000000000e1',
      (select id from public.modelos_ia where clave='splicing-trufor'))$$,
  '23505', null, 'pero NO dos del mismo modelo: la identidad de un mapa es (original, modelo)');

select throws_ok(
  $$insert into public.evidencias (reporte_id, tipo, orden, bucket, ruta_storage, mime,
      tamano_bytes, sha256_servidor, derivada_de, modelo_id)
    values ('04000000-0000-4000-8000-0000000000aa','mapa_forense',1,'evidencias-derivadas',
      '04000000-0000-4000-8000-000000000001/04000000-0000-4000-8000-0000000000aa/04000000-0000-4000-8000-0000000000e1_mapa_con_perdida.webp',
      'image/webp', 90000, repeat('1d',32), '04000000-0000-4000-8000-0000000000e1',
      (select id from public.modelos_ia where clave='splicing-catnet'))$$,
  '23514', null, 'un mapa forense en webp se rechaza: el mapa es un PNG sin perdida');

-- Toda derivada deja su evento en la cadena.
select is(
  (select count(*)::int from public.custodia_eventos
    where reporte_id = '04000000-0000-4000-8000-0000000000aa' and accion = 'evidencia_derivada_creada'), 2,
  'cada mapa forense emite evidencia_derivada_creada');
select ok(
  (select bool_and(payload ? 'sha256' and payload ? 'modelo_id') from public.custodia_eventos
    where reporte_id = '04000000-0000-4000-8000-0000000000aa' and accion = 'evidencia_derivada_creada'),
  'el evento lleva el sha256 y el modelo que produjo la derivada');

select * from finish();
rollback;

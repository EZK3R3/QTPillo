-- =============================================================================
-- QTPillo · test 35 · datos CA4: vecinos estructurados y pHash write-once
-- Cubre CA4 (CA-pixelguard-duplicados-phash) · valida lote 35 (datos CA4 y su reconciliación)
-- Garantia: el worker puede fijar pHash y consultar vecinos; la consulta queda
-- aislada al mismo autor, a originales historicos y a su ventana, con orden
-- determinista. Todo revierte al terminar el test.
-- =============================================================================
begin;
select plan(34);
-- Las aserciones bajo `set local role qtpillo_worker` resuelven pgTAP en el esquema
-- extensions (Supabase): el worker necesita USAGE dentro de la transacción.
grant qtpillo_worker to postgres;
grant usage on schema extensions to qtpillo_worker;

-- ── Objetos, catalogo y privilegios ──────────────────────────────────────────
select has_function('public', 'fijar_phash', 'fijar_phash existe');
select has_function('antifraude', 'buscar_vecinos_estructurado', 'buscar vecinos estructurado existe');
select has_function('antifraude', 'politica_senal_perfil', 'politica por perfil existe');
select ok((select count(*) from antifraude.senales_catalogo where clave='sha256_dup') = 1, 'SHA catalogado');
select is((select politica::text from antifraude.senales_catalogo where clave='phash_dup'), 'informativa', 'pHash informativa');
select is((select normalizacion from antifraude.senales_catalogo where clave='phash_dup'), 'identidad', 'pHash identidad');
select ok((select direccion from antifraude.senales_catalogo where clave='sha256_dup') = 'verdadero_es_peor', 'SHA tiene dirección bloqueante');
select has_function('antifraude', 'perfil_vigente', 'RPC perfil vigente existe');
select has_function('antifraude', 'perfil_por_id', 'RPC perfil por id existe');
select ok(has_function_privilege('qtpillo_worker', 'public.fijar_phash(uuid,text)', 'EXECUTE'), 'worker puede fijar pHash');
select ok(has_function_privilege('qtpillo_worker', 'antifraude.buscar_vecinos_estructurado(uuid,integer,integer)', 'EXECUTE'), 'worker puede buscar vecinos');
select ok(not has_function_privilege('public', 'public.fijar_phash(uuid,text)', 'EXECUTE'), 'public no fija pHash');
select ok(not has_function_privilege('public', 'antifraude.buscar_vecinos_estructurado(uuid,integer,integer)', 'EXECUTE'), 'public no busca vecinos');
-- Los RPC de perfil son la frontera del worker: se consultan con su rol. El
-- timeout contractual es una clave del objeto del productor duplicados_hashes.
set local role qtpillo_worker;
select ok(
  exists (select 1 from antifraude.perfil_vigente() p,
                 lateral jsonb_array_elements(p.modelos) m
           where m->>'productor_id' = 'duplicados_hashes'
             and m->>'timeout_ms' = '1000'),
  'perfil vigente publica timeout contractual'
);
select ok(
  exists (select 1 from antifraude.perfil_por_id(
                   (select id from antifraude.perfiles_ejecucion where clave = 'perfil-2026-09-v4')) p,
                 lateral jsonb_array_elements(p.modelos) m
           where m->>'productor_id' = 'duplicados_hashes'
             and m->>'timeout_ms' = '1000'),
  'perfil por id publica timeout contractual'
);
reset role;

-- ── Fixture determinista: un origen y seis candidatos autorizados ───────────
insert into auth.users (instance_id, id, aud, role, email, created_at, updated_at)
values
  ('00000000-0000-0000-0000-000000000000', '35000000-0000-4000-8000-000000000001',
   'authenticated', 'authenticated', 't35-author-a@qtpillo.test', now(), now()),
  ('00000000-0000-0000-0000-000000000000', '35000000-0000-4000-8000-000000000002',
   'authenticated', 'authenticated', 't35-author-b@qtpillo.test', now(), now())
on conflict (id) do nothing;

insert into public.reportes (id, autor_id, creado_en, ubicacion, aviso_legal_id, consentimiento_hash)
select x.id, x.autor_id, x.creado_en,
       extensions.st_setsrid(extensions.st_makepoint(-75.5812, 6.2442), 4326)::extensions.geography,
       a.id, a.sha256
  from (values
    ('35000000-0000-4000-8000-000000001001'::uuid, '35000000-0000-4000-8000-000000000001'::uuid, now() - interval '2 days'),
    ('35000000-0000-4000-8000-000000001002'::uuid, '35000000-0000-4000-8000-000000000001'::uuid, now() - interval '22 days'),
    ('35000000-0000-4000-8000-000000001003'::uuid, '35000000-0000-4000-8000-000000000001'::uuid, now() - interval '17 days'),
    ('35000000-0000-4000-8000-000000001004'::uuid, '35000000-0000-4000-8000-000000000001'::uuid, now() - interval '12 days'),
    ('35000000-0000-4000-8000-000000001005'::uuid, '35000000-0000-4000-8000-000000000001'::uuid, now() - interval '12 days'),
    ('35000000-0000-4000-8000-000000001006'::uuid, '35000000-0000-4000-8000-000000000001'::uuid, now() - interval '3 days'),
    ('35000000-0000-4000-8000-000000001007'::uuid, '35000000-0000-4000-8000-000000000002'::uuid, now() - interval '1 day'),
    ('35000000-0000-4000-8000-000000001008'::uuid, '35000000-0000-4000-8000-000000000001'::uuid, now() - interval '5 days'),
    ('35000000-0000-4000-8000-000000001009'::uuid, '35000000-0000-4000-8000-000000000001'::uuid, now() + interval '1 day'),
    ('35000000-0000-4000-8000-000000001010'::uuid, '35000000-0000-4000-8000-000000000001'::uuid, now() - interval '3653 days')
  ) as x(id, autor_id, creado_en)
  cross join lateral (select id, sha256 from public.avisos_legales where vigente_hasta is null limit 1) a;

insert into public.evidencias (
  id, reporte_id, tipo, orden, bucket, ruta_storage, mime, tamano_bytes,
  sha256_servidor, phash, derivada_de, modelo_id, regiones_redactadas, creado_en
)
values
  ('35000000-0000-4000-8000-000000002001', '35000000-0000-4000-8000-000000001001',
   'original', 1, 'evidencias-originales',
   '35000000-0000-4000-8000-000000000001/35000000-0000-4000-8000-000000001001/35000000-0000-4000-8000-000000002001.jpg',
   'image/jpeg', 1000, repeat('aa', 32), null, null, null, null, now() - interval '2 days'),
  ('35000000-0000-4000-8000-000000002002', '35000000-0000-4000-8000-000000001002',
   'original', 1, 'evidencias-originales',
   '35000000-0000-4000-8000-000000000001/35000000-0000-4000-8000-000000001002/35000000-0000-4000-8000-000000002002.jpg',
   'image/jpeg', 1000, repeat('aa', 32), B'1111111111111111111111111111111111111111111111111111111111111111', null, null, null, now() - interval '22 days'),
  ('35000000-0000-4000-8000-000000002003', '35000000-0000-4000-8000-000000001003',
   'original', 1, 'evidencias-originales',
   '35000000-0000-0000-0000-000000000001/35000000-0000-4000-8000-000000001003/35000000-0000-4000-8000-000000002003.jpg',
   'image/jpeg', 1000, repeat('bb', 32), B'0000000000000000000000000000000000000000000000000000000000000001', null, null, null, now() - interval '17 days'),
  ('35000000-0000-4000-8000-000000002004', '35000000-0000-4000-8000-000000001004',
   'original', 1, 'evidencias-originales',
   '35000000-0000-4000-8000-000000000001/35000000-0000-4000-8000-000000001004/35000000-0000-4000-8000-000000002004.jpg',
   'image/jpeg', 1000, repeat('cc', 32), B'0000000000000000000000000000000000000000000000000000000000000001', null, null, null, now() - interval '12 days'),
  ('35000000-0000-4000-8000-000000002005', '35000000-0000-4000-8000-000000001005',
   'original', 1, 'evidencias-originales',
   '35000000-0000-4000-8000-000000000001/35000000-0000-4000-8000-000000001005/35000000-0000-4000-8000-000000002005.jpg',
   'image/jpeg', 1000, repeat('dd', 32), B'0000000000000000000000000000000000000000000000000000000000000001', null, null, null, now() - interval '12 days'),
  ('35000000-0000-4000-8000-000000002006', '35000000-0000-4000-8000-000000001006',
   'original', 1, 'evidencias-originales',
   '35000000-0000-4000-8000-000000000001/35000000-0000-4000-8000-000000001006/35000000-0000-4000-8000-000000002006.jpg',
   'image/jpeg', 1000, repeat('ee', 32), B'0000000000000000000000000000000000000000000000000000000000000011', null, null, null, now() - interval '3 days'),
  -- Cross-author: otherwise attractive, but outside the authorization universe.
  ('35000000-0000-4000-8000-000000002007', '35000000-0000-4000-8000-000000001007',
   'original', 1, 'evidencias-originales',
   '35000000-0000-4000-8000-000000000002/35000000-0000-4000-8000-000000001007/35000000-0000-4000-8000-000000002007.jpg',
   'image/jpeg', 1000, repeat('aa', 32), B'0000000000000000000000000000000000000000000000000000000000000001', null, null, null, now() - interval '1 day'),
   -- Derivada: same author, reporte distinto y old enough, pero no original.
   ('35000000-0000-4000-8000-000000002008', '35000000-0000-4000-8000-000000001002',
   'redactada', 1, 'evidencias-derivadas',
    '35000000-0000-4000-8000-000000000001/35000000-0000-4000-8000-000000001002/35000000-0000-4000-8000-000000002008_redactada.webp',
   'image/webp', 1000, repeat('ff', 32), B'0000000000000000000000000000000000000000000000000000000000000001',
    '35000000-0000-4000-8000-000000002002',
   (select id from public.modelos_ia where clave='redaccion-egoblur-gen2'),
    '[{"tipo":"rostro","bbox":[0.1,0.1,0.2,0.2]}]'::jsonb, now() - interval '23 days'),
  -- Future and outside-window originals are excluded by creado_en.
  ('35000000-0000-4000-8000-000000002009', '35000000-0000-4000-8000-000000001009',
   'original', 1, 'evidencias-originales',
   '35000000-0000-4000-8000-000000000001/35000000-0000-4000-8000-000000001009/35000000-0000-4000-8000-000000002009.jpg',
   'image/jpeg', 1000, repeat('11', 32), B'0000000000000000000000000000000000000000000000000000000000000001', null, null, null, now() + interval '1 day'),
  ('35000000-0000-4000-8000-000000002010', '35000000-0000-4000-8000-000000001010',
   'original', 1, 'evidencias-originales',
   '35000000-0000-4000-8000-000000000001/35000000-0000-4000-8000-000000001010/35000000-0000-4000-8000-000000002010.jpg',
   'image/jpeg', 1000, repeat('22', 32), B'0000000000000000000000000000000000000000000000000000000000000001', null, null, null, now() - interval '3653 days'),
  -- Same report is excluded even though it is an original and same-author.
  ('35000000-0000-4000-8000-000000002011', '35000000-0000-4000-8000-000000001001',
   'original', 2, 'evidencias-originales',
   '35000000-0000-4000-8000-000000000001/35000000-0000-4000-8000-000000001001/35000000-0000-4000-8000-000000002011.jpg',
   'image/jpeg', 1000, repeat('33', 32), B'0000000000000000000000000000000000000000000000000000000000000001', null, null, null, now() - interval '2 days');

select is(public.fijar_phash(
  '35000000-0000-4000-8000-000000002001', '0000000000000000')::text,
  repeat('0', 64), 'fijar_phash fija el primer valor');
select is(public.fijar_phash(
  '35000000-0000-4000-8000-000000002001', '0000000000000000')::text,
  repeat('0', 64), 'fijar_phash es idempotente con el mismo valor');
select throws_like(
  $$select public.fijar_phash('35000000-0000-4000-8000-000000002001', 'ffffffffffffffff')$$,
  '%phash_inmutable%', 'fijar_phash rechaza cambiar un valor ya fijado');
select is(
  (select phash::text from public.evidencias where id = '35000000-0000-4000-8000-000000002001'),
  repeat('0', 64), 'fijar_phash conserva el valor original tras el intento de cambio');

-- SHA exacto primero; después menor Hamming; luego fecha descendente y UUID.
select is(
  (select array_agg(v.evidencia_id)
     from antifraude.buscar_vecinos_estructurado(
       '35000000-0000-4000-8000-000000002001', 3650, 1000) v),
  array[
    '35000000-0000-4000-8000-000000002002'::uuid,
    '35000000-0000-4000-8000-000000002004'::uuid,
    '35000000-0000-4000-8000-000000002005'::uuid,
    '35000000-0000-4000-8000-000000002003'::uuid,
    '35000000-0000-4000-8000-000000002006'::uuid
  ],
  'vecinos devuelve exactamente el universo autorizado en orden contractual');
select ok(
  (select count(*) = 5 and bool_and(r.autor_id = '35000000-0000-4000-8000-000000000001'::uuid)
     from antifraude.buscar_vecinos_estructurado(
       '35000000-0000-4000-8000-000000002001', 3650, 1000) v
     join public.evidencias e on e.id = v.evidencia_id
     join public.reportes r on r.id = e.reporte_id),
  'el universo queda aislado al mismo autor');
select ok(not exists (
  select 1 from antifraude.buscar_vecinos_estructurado(
    '35000000-0000-4000-8000-000000002001', 3650, 1000)
  where evidencia_id = '35000000-0000-4000-8000-000000002007'), 'excluye cross-author');
select ok(not exists (
  select 1 from antifraude.buscar_vecinos_estructurado(
    '35000000-0000-4000-8000-000000002001', 3650, 1000)
  where evidencia_id = '35000000-0000-4000-8000-000000002011'), 'excluye el propio reporte');
select ok(not exists (
  select 1 from antifraude.buscar_vecinos_estructurado(
    '35000000-0000-4000-8000-000000002001', 3650, 1000)
  where evidencia_id = '35000000-0000-4000-8000-000000002008'), 'excluye evidencias derivadas');
select ok(not exists (
  select 1 from antifraude.buscar_vecinos_estructurado(
    '35000000-0000-4000-8000-000000002001', 3650, 1000)
  where evidencia_id = '35000000-0000-4000-8000-000000002009'), 'excluye evidencias futuras');
select ok(not exists (
  select 1 from antifraude.buscar_vecinos_estructurado(
    '35000000-0000-4000-8000-000000002001', 3650, 1000)
  where evidencia_id = '35000000-0000-4000-8000-000000002010'), 'excluye evidencias fuera de ventana');
select is(
  (select (array_agg(v.evidencia_id))[1]
     from antifraude.buscar_vecinos_estructurado(
       '35000000-0000-4000-8000-000000002001', 3650, 1000) v),
  '35000000-0000-4000-8000-000000002002'::uuid,
  'la coincidencia SHA exacta ocupa el primer lugar');
select is(
  (select (array_agg(v.evidencia_id))[2:5]
     from antifraude.buscar_vecinos_estructurado(
       '35000000-0000-4000-8000-000000002001', 3650, 1000) v),
  array[
    '35000000-0000-4000-8000-000000002004'::uuid,
    '35000000-0000-4000-8000-000000002005'::uuid,
    '35000000-0000-4000-8000-000000002003'::uuid,
    '35000000-0000-4000-8000-000000002006'::uuid
  ],
  'Hamming, fecha descendente y UUID ascendente son deterministas');
select is(
  (select count(*)::int from antifraude.buscar_vecinos_estructurado(
    '35000000-0000-4000-8000-000000002001', 3650, 1000)),
  5, 'acepta la ventana y el limite máximos contractuales');
select is(
  (select count(*)::int from antifraude.buscar_vecinos_estructurado(
    '35000000-0000-4000-8000-000000002001', 3650, 1)),
  1, 'respeta el limite solicitado');
select throws_ok(
  $$select * from antifraude.buscar_vecinos_estructurado(
    '35000000-0000-4000-8000-000000002001', 0, 1000)$$,
  'P0001', 'vecinos_parametros_invalidos: ventana 1..3650 y limite 1..1000',
  'rechaza ventana cero');
select throws_ok(
  $$select * from antifraude.buscar_vecinos_estructurado(
    '35000000-0000-4000-8000-000000002001', 3650, 0)$$,
  'P0001', 'vecinos_parametros_invalidos: ventana 1..3650 y limite 1..1000',
  'rechaza limite cero');
select throws_ok(
  $$select * from antifraude.buscar_vecinos_estructurado(
    '35000000-0000-4000-8000-000000002001', 3651, 1000)$$,
  'P0001', 'vecinos_parametros_invalidos: ventana 1..3650 y limite 1..1000',
  'rechaza ventana sobre máximo');
select throws_ok(
  $$select * from antifraude.buscar_vecinos_estructurado(
    '35000000-0000-4000-8000-000000002001', 3650, 1001)$$,
  'P0001', 'vecinos_parametros_invalidos: ventana 1..3650 y limite 1..1000',
  'rechaza limite sobre máximo');

select * from finish();
rollback;

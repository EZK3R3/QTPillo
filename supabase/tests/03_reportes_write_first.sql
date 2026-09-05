-- =============================================================================
-- QTPillo · test 03 · ingesta write-first
-- Cubre C02-E1, C02-E2, C04-E1, C06-E1, C06-E3, C08-E3 · valida lotes 03, 08, 09
-- =============================================================================
begin;
select * from no_plan();

-- Ciudadano de prueba con sesión simulada.
insert into auth.users (instance_id, id, aud, role, email, created_at, updated_at)
values ('00000000-0000-0000-0000-000000000000',
        '90000000-0000-4000-8000-000000000001', 'authenticated', 'authenticated',
        't03@qtpillo.test', now(), now())
on conflict (id) do nothing;

set local role authenticated;
set local request.jwt.claims to '{"sub":"90000000-0000-4000-8000-000000000001","role":"authenticated"}';

-- ---------------------------------------------------------------------------
-- Camino feliz: TODO en una sola transacción
-- ---------------------------------------------------------------------------
select lives_ok(
  format($f$
    select public.crear_reporte(
      '90000000-0000-4000-8000-0000000000aa'::uuid,
      '{"lat":6.2442,"lon":-75.5812}'::jsonb, 8.0, now(), '{"x":0.5,"y":0.5}'::jsonb,
      'carro', 'Sobre el anden', %L, %L, 'test/1.0',
      %L::jsonb)
  $f$,
    (select id from public.avisos_legales where vigente_hasta is null),
    (select sha256 from public.avisos_legales where vigente_hasta is null),
    '[{"orden":1,
       "ruta_storage":"90000000-0000-4000-8000-000000000001/90000000-0000-4000-8000-0000000000aa/90000000-0000-4000-8000-0000000000e1.jpg",
       "mime":"image/jpeg","tamano_bytes":500000,
       "sha256_servidor":"' || repeat('ab', 32) || '",
       "hash_cliente":"' || repeat('ab', 32) || '"}]'),
  'crear_reporte con id del cliente, 1 evidencia y consentimiento valido');

-- D11: el id del reporte es EXACTAMENTE el que envió el cliente.
select is(
  (select id from public.reportes where id = '90000000-0000-4000-8000-0000000000aa'),
  '90000000-0000-4000-8000-0000000000aa'::uuid,
  'el reportes.id resultante es el uuid que genero el cliente (D11)');

select is(
  (select autor_id from public.reportes where id = '90000000-0000-4000-8000-0000000000aa'),
  '90000000-0000-4000-8000-000000000001'::uuid,
  'autor_id = auth.uid(): nadie reporta en nombre de otro');

select is(
  (select estado from public.reportes where id = '90000000-0000-4000-8000-0000000000aa'),
  'recibido'::public.estado_reporte, 'el reporte nace en recibido');

-- C04-E1: geofence PostGIS contra el polígono de Medellín.
select is(
  (select ciudad_id from public.reportes where id = '90000000-0000-4000-8000-0000000000aa'),
  '05001', 'el geofence asigna Medellin por ST_Contains (C04-E1)');

-- L10: la hora la pone el servidor.
select ok(
  (select recibido_en from public.reportes where id = '90000000-0000-4000-8000-0000000000aa')
    between now() - interval '1 minute' and now() + interval '1 minute',
  'recibido_en lo fija el servidor, no el cliente (L10)');

-- C08-E3: el análisis v1 y su mensaje nacen en la MISMA transacción.
select is(
  (select count(*)::int from public.analisis a
    where a.reporte_id = '90000000-0000-4000-8000-0000000000aa'), 1,
  'crear_reporte deja exactamente un analisis v1');

select ok(
  (select msg_id is not null from public.analisis a
    where a.reporte_id = '90000000-0000-4000-8000-0000000000aa'),
  'el analisis guarda el msg_id que devolvio pgmq.send (C08-E3)');

select ok(
  (select count(*) from pgmq.q_analisis) >= 1,
  'hay mensaje vivo en pgmq.q_analisis dentro de la misma transaccion');

-- La cadena de custodia arranca con reporte_creado + evidencia_recibida + analisis_encolado.
select is(
  (select count(*)::int from public.custodia_eventos ce
    where ce.reporte_id = '90000000-0000-4000-8000-0000000000aa'), 3,
  'se emiten 3 eventos: reporte_creado, evidencia_recibida y analisis_encolado');

select is(
  (select array_agg(ce.secuencia order by ce.secuencia)::int[]
     from public.custodia_eventos ce
    where ce.reporte_id = '90000000-0000-4000-8000-0000000000aa'),
  array[1,2,3],
  'las secuencias son 1..3 sin huecos');

-- ---------------------------------------------------------------------------
-- Casos negativos
-- ---------------------------------------------------------------------------
-- C02-E2: consentimiento con hash distinto del aviso vigente.
select throws_ok(
  format($f$
    select public.crear_reporte(
      '90000000-0000-4000-8000-0000000000bb'::uuid,
      '{"lat":6.2442,"lon":-75.5812}'::jsonb, 8.0, now(), null, 'carro', null, %L,
      %L, 'test/1.0', %L::jsonb)
  $f$,
    (select id from public.avisos_legales where vigente_hasta is null),
    repeat('ff', 32),
    '[{"orden":1,"ruta_storage":"90000000-0000-4000-8000-000000000001/90000000-0000-4000-8000-0000000000bb/90000000-0000-4000-8000-0000000000e2.jpg","mime":"image/jpeg","tamano_bytes":1000,"sha256_servidor":"' || repeat('cd', 32) || '"}]'),
  null,
  'un consentimiento_hash que no corresponde al aviso vigente ABORTA todo (C02-E2)');

select is(
  (select count(*)::int from public.reportes where id = '90000000-0000-4000-8000-0000000000bb'), 0,
  'tras el fallo no queda ninguna fila: la transaccion es atomica');

-- INC-02 / D11: la ruta debe colgar de <uid>/<p_reporte_id>/, no solo de la carpeta del usuario.
select throws_ok(
  format($f$
    select public.crear_reporte(
      '90000000-0000-4000-8000-0000000000cc'::uuid,
      '{"lat":6.2442,"lon":-75.5812}'::jsonb, 8.0, now(), null, 'carro', null, %L, %L,
      'test/1.0', %L::jsonb)
  $f$,
    (select id from public.avisos_legales where vigente_hasta is null),
    (select sha256 from public.avisos_legales where vigente_hasta is null),
    -- ruta del reporte AA, pero se declara el reporte CC
    '[{"orden":1,"ruta_storage":"90000000-0000-4000-8000-000000000001/90000000-0000-4000-8000-0000000000aa/90000000-0000-4000-8000-0000000000e3.jpg","mime":"image/jpeg","tamano_bytes":1000,"sha256_servidor":"' || repeat('ef', 32) || '"}]'),
  null,
  'una ruta cuyo SEGUNDO segmento no es p_reporte_id se rechaza (INC-02): es la mitad del '
  'contrato que la politica de Storage no puede comprobar por si sola');

-- Reutilizar un id ya usado colisiona por PK: es la proteccion contra colar evidencias
-- en la carpeta de un reporte ajeno.
select throws_ok(
  format($f$
    select public.crear_reporte(
      '90000000-0000-4000-8000-0000000000aa'::uuid,
      '{"lat":6.2442,"lon":-75.5812}'::jsonb, 8.0, now(), null, 'carro', null, %L, %L,
      'test/1.0', %L::jsonb)
  $f$,
    (select id from public.avisos_legales where vigente_hasta is null),
    (select sha256 from public.avisos_legales where vigente_hasta is null),
    '[{"orden":1,"ruta_storage":"90000000-0000-4000-8000-000000000001/90000000-0000-4000-8000-0000000000aa/90000000-0000-4000-8000-0000000000e4.jpg","mime":"image/jpeg","tamano_bytes":1000,"sha256_servidor":"' || repeat('12', 32) || '"}]'),
  null,
  'reutilizar un p_reporte_id ya existente falla por la clave primaria');

-- Entre 1 y 3 evidencias.
select throws_ok(
  format($f$
    select public.crear_reporte('90000000-0000-4000-8000-0000000000dd'::uuid,
      '{"lat":6.2442,"lon":-75.5812}'::jsonb, 8.0, now(), null, 'carro', null, %L, %L,
      'test/1.0', '[]'::jsonb)
  $f$,
    (select id from public.avisos_legales where vigente_hasta is null),
    (select sha256 from public.avisos_legales where vigente_hasta is null)),
  null, 'cero evidencias se rechaza');

reset role;
select * from finish();
rollback;

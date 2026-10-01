-- =============================================================================
-- QTPillo · test 03 · ingesta write-first con crear_reporte()
-- Garantia: reporte, evidencias, eventos de custodia y corrida v1 nacen en UNA sola
-- transaccion con la sesion del ciudadano; cualquier fallo deja la base limpia; el id lo
-- pone el cliente, las rutas de Storage cuelgan de <uid>/<reporte_id>/ y cada original ya
-- esta subido con el tamano declarado.
-- =============================================================================
begin;
select * from no_plan();

-- Limite de prueba (lote 38): este archivo crea mas reportes por autor que el limite de
-- ingesta sembrado. La configuracion de prueba se revierte con el ROLLBACK final.
update public.configuraciones set vigente_hasta = now()
 where clave = 'limites_ingesta' and vigente_hasta is null;
insert into public.configuraciones (clave, version, valor, descripcion)
select 'limites_ingesta', max(version) + 1,
       '{"version":1,"ventana_minutos":1,"max_por_autor":1000,"max_por_dispositivo":1000}',
       'limite de prueba'
  from public.configuraciones where clave = 'limites_ingesta';

insert into auth.users (instance_id, id, aud, role, email, created_at, updated_at)
values ('00000000-0000-0000-0000-000000000000',
        '03000000-0000-4000-8000-000000000001', 'authenticated', 'authenticated',
        't03@qtpillo.test', now(), now())
on conflict (id) do nothing;

-- Los originales que los casos de este archivo citan, ya subidos a Storage por su autor con
-- el tamano que declaran (crear_reporte lo comprueba antes de insertar).
insert into storage.objects (bucket_id, name, owner, metadata)
select 'evidencias-originales', '03000000-0000-4000-8000-000000000001/' || v.ruta,
       '03000000-0000-4000-8000-000000000001', jsonb_build_object('size', v.tamano)
  from (values ('03000000-0000-4000-8000-0000000000aa/03000000-0000-4000-8000-0000000000e1.jpg', 500000),
               ('03000000-0000-4000-8000-0000000000ab/03000000-0000-4000-8000-0000000000f1.jpg', 1000),
               ('03000000-0000-4000-8000-0000000000ab/03000000-0000-4000-8000-0000000000f2.jpg', 1000),
               ('03000000-0000-4000-8000-0000000000ab/03000000-0000-4000-8000-0000000000f3.jpg', 1000),
               ('03000000-0000-4000-8000-0000000000bb/03000000-0000-4000-8000-0000000000e2.jpg', 1000),
               ('03000000-0000-4000-8000-0000000000bc/03000000-0000-4000-8000-0000000000e2.jpg', 1000))
       as v(ruta, tamano);

-- ── Sin sesion no hay ingesta ───────────────────────────────────────────────
select throws_like(
  $$select * from public.crear_reporte('03000000-0000-4000-8000-000000000000',
      '{"lat":6.2442,"lon":-75.5812}')$$,
  '%sesion_requerida%',
  'crear_reporte sin sesion de Auth aborta: nadie reporta sin identidad');

set local role authenticated;
set local request.jwt.claims to '{"sub":"03000000-0000-4000-8000-000000000001","role":"authenticated"}';

-- ---------------------------------------------------------------------------
-- Camino feliz: 14 de los 15 parametros, 1 evidencia, todo en la misma transaccion
-- ---------------------------------------------------------------------------
select lives_ok($$
  select * from public.crear_reporte(
    '03000000-0000-4000-8000-0000000000aa',
    '{"lat":6.2442,"lon":-75.5812}', 8.0, now() - interval '2 minutes', '{"x":0.5,"y":0.5}',
    'carro', 'Sobre el anden',
    (select id from public.avisos_legales where vigente_hasta is null),
    (select sha256 from public.avisos_legales where vigente_hasta is null),
    'test/1.0',
    '[{"orden":1,
       "ruta_storage":"03000000-0000-4000-8000-000000000001/03000000-0000-4000-8000-0000000000aa/03000000-0000-4000-8000-0000000000e1.jpg",
       "mime":"image/jpeg","tamano_bytes":500000,"ancho_px":2048,"alto_px":1536,
       "sha256_servidor":"abababababababababababababababababababababababababababababababab",
       "hash_cliente":"abababababababababababababababababababababababababababababababab"}]',
    'live', 'abcdef0123456789', 'SSDD-2026-000001')
$$, 'crear_reporte con id del cliente, 1 evidencia, consentimiento valido y las 3 entradas del detector');

reset role; set local request.jwt.claims to '';

select is(
  (select id from public.reportes where id = '03000000-0000-4000-8000-0000000000aa'),
  '03000000-0000-4000-8000-0000000000aa'::uuid,
  'el reportes.id resultante es el uuid que genero el cliente');
select is(
  (select autor_id from public.reportes where id = '03000000-0000-4000-8000-0000000000aa'),
  '03000000-0000-4000-8000-000000000001'::uuid,
  'autor_id = auth.uid(): nadie reporta en nombre de otro');
select is(
  (select estado from public.reportes where id = '03000000-0000-4000-8000-0000000000aa'),
  'recibido'::public.estado_reporte, 'el reporte nace en recibido');
select is(
  (select ciudad_id from public.reportes where id = '03000000-0000-4000-8000-0000000000aa'),
  '05001', 'el geofence asigna Medellin (unica ciudad activa con poligono)');
select ok(
  (select recibido_en from public.reportes where id = '03000000-0000-4000-8000-0000000000aa')
    between now() - interval '1 minute' and now() + interval '1 minute',
  'recibido_en lo fija el servidor, no el cliente');
select ok(
  (select capturado_en < recibido_en from public.reportes where id = '03000000-0000-4000-8000-0000000000aa'),
  'capturado_en es la hora declarada por el dispositivo: informativa, distinta de la probatoria');

-- Las tres entradas declaradas que el motor necesita leer.
select is(
  (select origen_captura from public.reportes where id = '03000000-0000-4000-8000-0000000000aa'),
  'live'::public.origen_captura, 'origen_captura = live: la entrada de la senal captura_en_vivo');
select is(
  (select fingerprint_dispositivo from public.reportes where id = '03000000-0000-4000-8000-0000000000aa'),
  'abcdef0123456789', 'fingerprint_dispositivo se guarda tal cual (hex de 16 a 64)');
select is(
  (select reporte_externo_id from public.reportes where id = '03000000-0000-4000-8000-0000000000aa'),
  'SSDD-2026-000001', 'reporte_externo_id se guarda: el identificador del sistema de origen');

-- La evidencia original, en el bucket WORM, con la huella del cliente cotejada.
select is(
  (select count(*)::int from public.evidencias where reporte_id = '03000000-0000-4000-8000-0000000000aa'), 1,
  'queda exactamente una evidencia');
select ok(
  (select tipo = 'original' and bucket = 'evidencias-originales' and hash_coincide
     from public.evidencias where reporte_id = '03000000-0000-4000-8000-0000000000aa'),
  'la evidencia es original, en evidencias-originales, y hash_coincide = true');

-- La corrida v1 ES el mensaje de la cola: nace pendiente con el perfil vigente.
select is(
  (select count(*)::int from public.analisis where reporte_id = '03000000-0000-4000-8000-0000000000aa'), 1,
  'crear_reporte deja exactamente un analisis');
select ok(
  (select version = 1 and estado = 'pendiente' and intento = 0 and prioridad = 100
      and disponible_en <= now()
     from public.analisis where reporte_id = '03000000-0000-4000-8000-0000000000aa'),
  'el analisis es la v1, pendiente, intento 0, prioridad 100 y ya tomable');
select is(
  (select perfil_ejecucion_id from public.analisis where reporte_id = '03000000-0000-4000-8000-0000000000aa'),
  (select id from antifraude.perfiles_ejecucion where estado = 'vigente' and vigencia @> now()),
  'encolar_analisis fijo perfil_ejecucion_id = el perfil vigente');

-- La cadena arranca con reporte_creado + expediente_asignado + evidencia_recibida +
-- analisis_encolado.
select is(
  (select array_agg(accion::text order by secuencia) from public.custodia_eventos
    where reporte_id = '03000000-0000-4000-8000-0000000000aa'),
  array['reporte_creado','expediente_asignado','evidencia_recibida','analisis_encolado'],
  'se emiten, en orden, reporte_creado, expediente_asignado, evidencia_recibida y analisis_encolado');
select is(
  (select array_agg(secuencia order by secuencia)::int[] from public.custodia_eventos
    where reporte_id = '03000000-0000-4000-8000-0000000000aa'),
  array[1,2,3,4], 'las secuencias son 1..4 sin huecos');
select is(
  (select payload ->> 'numero_expediente' from public.custodia_eventos
    where reporte_id = '03000000-0000-4000-8000-0000000000aa' and accion = 'expediente_asignado'),
  (select numero_expediente from public.reportes where id = '03000000-0000-4000-8000-0000000000aa'),
  'expediente_asignado cita el numero de expediente que el reporte recibio al crearse');
select ok(
  (select actor_tipo = 'ciudadano' and actor_id = '03000000-0000-4000-8000-000000000001'
     from public.custodia_eventos
    where reporte_id = '03000000-0000-4000-8000-0000000000aa' and secuencia = 1),
  'reporte_creado lo firma el ciudadano con su auth.uid()');
select is(
  (select payload ->> 'origen_captura' from public.custodia_eventos
    where reporte_id = '03000000-0000-4000-8000-0000000000aa' and accion = 'reporte_creado'),
  'live', 'el origen de la captura entra a la cadena: es un hecho del expediente');
select is(
  (select payload ->> 'perfil_id' from public.custodia_eventos
    where reporte_id = '03000000-0000-4000-8000-0000000000aa' and accion = 'analisis_encolado'),
  (select id::text from antifraude.perfiles_ejecucion where estado = 'vigente' and vigencia @> now()),
  'analisis_encolado cita el perfil con el que se calculara el score');
select ok(
  (select integra from public.verificar_cadena('03000000-0000-4000-8000-0000000000aa')),
  'la cadena recien nacida esta integra');

-- ---------------------------------------------------------------------------
-- Tres evidencias: seis eventos
-- ---------------------------------------------------------------------------
set local role authenticated;
set local request.jwt.claims to '{"sub":"03000000-0000-4000-8000-000000000001","role":"authenticated"}';

select lives_ok($$
  select * from public.crear_reporte(
    '03000000-0000-4000-8000-0000000000ab',
    '{"lat":6.2442,"lon":-75.5812}', 8.0, null, null, 'moto', null,
    (select id from public.avisos_legales where vigente_hasta is null),
    (select sha256 from public.avisos_legales where vigente_hasta is null),
    'test/1.0',
    '[{"orden":1,"ruta_storage":"03000000-0000-4000-8000-000000000001/03000000-0000-4000-8000-0000000000ab/03000000-0000-4000-8000-0000000000f1.jpg","mime":"image/jpeg","tamano_bytes":1000,"sha256_servidor":"1111111111111111111111111111111111111111111111111111111111111111"},
      {"orden":2,"ruta_storage":"03000000-0000-4000-8000-000000000001/03000000-0000-4000-8000-0000000000ab/03000000-0000-4000-8000-0000000000f2.jpg","mime":"image/jpeg","tamano_bytes":1000,"sha256_servidor":"2222222222222222222222222222222222222222222222222222222222222222"},
      {"orden":3,"ruta_storage":"03000000-0000-4000-8000-000000000001/03000000-0000-4000-8000-0000000000ab/03000000-0000-4000-8000-0000000000f3.jpg","mime":"image/jpeg","tamano_bytes":1000,"sha256_servidor":"3333333333333333333333333333333333333333333333333333333333333333"}]',
    'live', null, null)
$$, 'tres evidencias se aceptan (el maximo)');

reset role; set local request.jwt.claims to '';

select is(
  (select count(*)::int from public.evidencias where reporte_id = '03000000-0000-4000-8000-0000000000ab'), 3,
  'quedan tres evidencias originales');
select is(
  (select count(*)::int from public.custodia_eventos where reporte_id = '03000000-0000-4000-8000-0000000000ab'), 6,
  'reporte_creado + expediente_asignado + 3 evidencia_recibida + analisis_encolado = 6 eventos');
select is(
  (select origen_captura from public.reportes where id = '03000000-0000-4000-8000-0000000000ab'),
  'live'::public.origen_captura, 'el origen declarado se guarda tambien sin fingerprint ni id externo');

-- ---------------------------------------------------------------------------
-- Casos negativos: cada fallo deja la base LIMPIA
-- ---------------------------------------------------------------------------
set local role authenticated;
set local request.jwt.claims to '{"sub":"03000000-0000-4000-8000-000000000001","role":"authenticated"}';

select throws_like($$
  select * from public.crear_reporte(
    '03000000-0000-4000-8000-0000000000bb',
    '{"lat":6.2442,"lon":-75.5812}', 8.0, null, null, 'carro', null,
    (select id from public.avisos_legales where vigente_hasta is null),
    'ffffffffffffffffffffffffffffffffffffffffffffffffffffffffffffffff',
    'test/1.0',
    '[{"orden":1,"ruta_storage":"03000000-0000-4000-8000-000000000001/03000000-0000-4000-8000-0000000000bb/03000000-0000-4000-8000-0000000000e2.jpg","mime":"image/jpeg","tamano_bytes":1000,"sha256_servidor":"cdcdcdcdcdcdcdcdcdcdcdcdcdcdcdcdcdcdcdcdcdcdcdcdcdcdcdcdcdcdcdcd"}]')
$$, '%consentimiento_invalido%',
  'un consentimiento_hash que no corresponde al aviso vigente ABORTA todo');

select throws_like($$
  select * from public.crear_reporte(
    '03000000-0000-4000-8000-0000000000bc',
    '{"lat":6.2442,"lon":-75.5812}', 8.0, null, null, 'carro', null,
    '03000000-0000-4000-8000-00000000dead',
    (select sha256 from public.avisos_legales where vigente_hasta is null),
    'test/1.0',
    '[{"orden":1,"ruta_storage":"03000000-0000-4000-8000-000000000001/03000000-0000-4000-8000-0000000000bc/03000000-0000-4000-8000-0000000000e2.jpg","mime":"image/jpeg","tamano_bytes":1000,"sha256_servidor":"cdcdcdcdcdcdcdcdcdcdcdcdcdcdcdcdcdcdcdcdcdcdcdcdcdcdcdcdcdcdcdcd"}]')
$$, '%aviso_legal_no_vigente%',
  'un aviso_legal_id que no es el vigente aborta');

-- La ruta debe colgar de <uid>/<p_reporte_id>/: el segundo segmento ES el reporte.
select throws_like($$
  select * from public.crear_reporte(
    '03000000-0000-4000-8000-0000000000cc',
    '{"lat":6.2442,"lon":-75.5812}', 8.0, null, null, 'carro', null,
    (select id from public.avisos_legales where vigente_hasta is null),
    (select sha256 from public.avisos_legales where vigente_hasta is null),
    'test/1.0',
    '[{"orden":1,"ruta_storage":"03000000-0000-4000-8000-000000000001/03000000-0000-4000-8000-0000000000aa/03000000-0000-4000-8000-0000000000e3.jpg","mime":"image/jpeg","tamano_bytes":1000,"sha256_servidor":"efefefefefefefefefefefefefefefefefefefefefefefefefefefefefefefef"}]')
$$, '%ruta_storage_invalida%',
  'una ruta cuyo SEGUNDO segmento no es p_reporte_id se rechaza: es la mitad del contrato '
  'que la politica de Storage no puede comprobar por si sola');

select throws_like($$
  select * from public.crear_reporte(
    '03000000-0000-4000-8000-0000000000cd',
    '{"lat":6.2442,"lon":-75.5812}', 8.0, null, null, 'carro', null,
    (select id from public.avisos_legales where vigente_hasta is null),
    (select sha256 from public.avisos_legales where vigente_hasta is null),
    'test/1.0',
    '[{"orden":1,"ruta_storage":"03000000-0000-4000-8000-000000000002/03000000-0000-4000-8000-0000000000cd/03000000-0000-4000-8000-0000000000e3.jpg","mime":"image/jpeg","tamano_bytes":1000,"sha256_servidor":"efefefefefefefefefefefefefefefefefefefefefefefefefefefefefefefef"}]')
$$, '%ruta_storage_invalida%',
  'una ruta en la carpeta de OTRO usuario se rechaza');

select throws_ok($$
  select * from public.crear_reporte(
    '03000000-0000-4000-8000-0000000000aa',
    '{"lat":6.2442,"lon":-75.5812}', 8.0, null, null, 'carro', null,
    (select id from public.avisos_legales where vigente_hasta is null),
    (select sha256 from public.avisos_legales where vigente_hasta is null),
    'test/1.0',
    '[{"orden":1,"ruta_storage":"03000000-0000-4000-8000-000000000001/03000000-0000-4000-8000-0000000000aa/03000000-0000-4000-8000-0000000000e4.jpg","mime":"image/jpeg","tamano_bytes":1000,"sha256_servidor":"1212121212121212121212121212121212121212121212121212121212121212"}]')
$$, '23505', null,
  'reutilizar un p_reporte_id ya existente falla por la clave primaria: nadie cuela '
  'evidencias en la carpeta de un reporte ajeno');

select throws_like($$
  select * from public.crear_reporte('03000000-0000-4000-8000-0000000000dd',
    '{"lat":6.2442,"lon":-75.5812}', 8.0, null, null, 'carro', null,
    (select id from public.avisos_legales where vigente_hasta is null),
    (select sha256 from public.avisos_legales where vigente_hasta is null),
    'test/1.0', '[]')
$$, '%evidencias_invalidas%', 'cero evidencias se rechaza');

select throws_like($$
  select * from public.crear_reporte('03000000-0000-4000-8000-0000000000de',
    '{"lat":6.2442,"lon":-75.5812}', 8.0, null, null, 'carro', null,
    (select id from public.avisos_legales where vigente_hasta is null),
    (select sha256 from public.avisos_legales where vigente_hasta is null),
    'test/1.0',
    '[{"orden":1,"ruta_storage":"03000000-0000-4000-8000-000000000001/03000000-0000-4000-8000-0000000000de/03000000-0000-4000-8000-0000000000f1.jpg","mime":"image/jpeg","tamano_bytes":1000,"sha256_servidor":"1111111111111111111111111111111111111111111111111111111111111111"},
      {"orden":2,"ruta_storage":"03000000-0000-4000-8000-000000000001/03000000-0000-4000-8000-0000000000de/03000000-0000-4000-8000-0000000000f2.jpg","mime":"image/jpeg","tamano_bytes":1000,"sha256_servidor":"2222222222222222222222222222222222222222222222222222222222222222"},
      {"orden":3,"ruta_storage":"03000000-0000-4000-8000-000000000001/03000000-0000-4000-8000-0000000000de/03000000-0000-4000-8000-0000000000f3.jpg","mime":"image/jpeg","tamano_bytes":1000,"sha256_servidor":"3333333333333333333333333333333333333333333333333333333333333333"},
      {"orden":3,"ruta_storage":"03000000-0000-4000-8000-000000000001/03000000-0000-4000-8000-0000000000de/03000000-0000-4000-8000-0000000000f4.jpg","mime":"image/jpeg","tamano_bytes":1000,"sha256_servidor":"4444444444444444444444444444444444444444444444444444444444444444"}]')
$$, '%evidencias_invalidas%', 'cuatro evidencias se rechazan: el maximo es 3');

-- Una evidencia invalida en la posicion 2 tambien deja todo limpio (rollback total).
select throws_like($$
  select * from public.crear_reporte('03000000-0000-4000-8000-0000000000df',
    '{"lat":6.2442,"lon":-75.5812}', 8.0, null, null, 'carro', null,
    (select id from public.avisos_legales where vigente_hasta is null),
    (select sha256 from public.avisos_legales where vigente_hasta is null),
    'test/1.0',
    '[{"orden":1,"ruta_storage":"03000000-0000-4000-8000-000000000001/03000000-0000-4000-8000-0000000000df/03000000-0000-4000-8000-0000000000f1.jpg","mime":"image/jpeg","tamano_bytes":1000,"sha256_servidor":"1111111111111111111111111111111111111111111111111111111111111111"},
      {"orden":2,"ruta_storage":"03000000-0000-4000-8000-000000000001/03000000-0000-4000-8000-0000000000df/03000000-0000-4000-8000-0000000000f2.jpg","mime":"image/jpeg","tamano_bytes":9000000,"sha256_servidor":"2222222222222222222222222222222222222222222222222222222222222222"}]')
$$, '%evidencias_invalidas%', 'una evidencia de 9 MB en la posicion 2 hace fallar la llamada entera, antes de insertar nada');

reset role; set local request.jwt.claims to '';

select is(
  (select count(*)::int from public.reportes
    where id in ('03000000-0000-4000-8000-0000000000bb','03000000-0000-4000-8000-0000000000bc',
                 '03000000-0000-4000-8000-0000000000cc','03000000-0000-4000-8000-0000000000cd',
                 '03000000-0000-4000-8000-0000000000dd','03000000-0000-4000-8000-0000000000de',
                 '03000000-0000-4000-8000-0000000000df')), 0,
  'tras los fallos no queda ningun reporte: la transaccion es atomica');
select is(
  (select count(*)::int from public.evidencias
    where reporte_id in ('03000000-0000-4000-8000-0000000000cc','03000000-0000-4000-8000-0000000000df')), 0,
  'ni evidencias huerfanas');
select is(
  (select count(*)::int from public.custodia_eventos
    where reporte_id in ('03000000-0000-4000-8000-0000000000bb','03000000-0000-4000-8000-0000000000df')), 0,
  'ni eventos de custodia de un reporte que no existe');
select is(
  (select count(*)::int from public.analisis
    where reporte_id in ('03000000-0000-4000-8000-0000000000bb','03000000-0000-4000-8000-0000000000df')), 0,
  'ni corridas encoladas: la cola es la misma fila y hace rollback con ella');
select is(
  (select count(*)::int from public.evidencias where reporte_id = '03000000-0000-4000-8000-0000000000aa'), 1,
  'el reporte valido sigue con su unica evidencia: el intento de colarle una segunda no dejo rastro');

select * from finish();
rollback;

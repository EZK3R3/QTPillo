-- =============================================================================
-- QTPillo · test 11 · verificacion publica del expediente y acceso a evidencias
-- Garantia: verificar_expediente() es ejecutable sin sesion, no expone datos personales
-- ni el payload de la cadena, minimiza las horas, no es un oraculo de enumeracion, registra
-- cada consulta y sigue funcionando sobre un expediente purgado; la URL firmada de una
-- evidencia solo puede existir DESPUES del evento de acceso.
-- =============================================================================
begin;
-- Preparacion exclusiva de pruebas: postgres alojado no es superusuario.
-- Membresia y acceso a pgTAP se revierten con el ROLLBACK final.
grant qtpillo_worker, qtpillo_api to postgres;
grant usage on schema extensions to qtpillo_worker, qtpillo_api;
select * from no_plan();

insert into auth.users (instance_id, id, aud, role, email, created_at, updated_at)
values
 ('00000000-0000-0000-0000-000000000000','11000000-0000-4000-8000-000000000001','authenticated','authenticated','t11@qtpillo.test',now(),now()),
 ('00000000-0000-0000-0000-000000000000','11000000-0000-4000-8000-000000000002','authenticated','authenticated','v11@qtpillo.test',now(),now())
on conflict (id) do nothing;
update public.perfiles set rol = 'validador' where id = '11000000-0000-4000-8000-000000000002';

insert into public.reportes (id, autor_id, ubicacion, aviso_legal_id, consentimiento_hash, descripcion_ciudadano)
values ('11000000-0000-4000-8000-0000000000aa', '11000000-0000-4000-8000-000000000001',
        extensions.st_setsrid(extensions.st_makepoint(-75.5812, 6.2442), 4326)::extensions.geography,
        (select id from public.avisos_legales where vigente_hasta is null),
        (select sha256 from public.avisos_legales where vigente_hasta is null),
        'Texto con datos que NO pueden salir en la verificacion publica.');

insert into public.evidencias (id, reporte_id, tipo, orden, bucket, ruta_storage, mime,
                               tamano_bytes, sha256_servidor, hash_cliente)
values ('11000000-0000-4000-8000-0000000000e1', '11000000-0000-4000-8000-0000000000aa',
        'original', 1, 'evidencias-originales',
        '11000000-0000-4000-8000-000000000001/11000000-0000-4000-8000-0000000000aa/11000000-0000-4000-8000-0000000000e1.jpg',
        'image/jpeg', 500000, repeat('ab', 32), repeat('ab', 32));

select public.emitir_custodia('11000000-0000-4000-8000-0000000000aa', 'reporte_creado',
  'ciudadano', '11000000-0000-4000-8000-000000000001'::uuid, 'reporte',
  '11000000-0000-4000-8000-0000000000aa', '{}'::jsonb);

update public.reportes set estado = 'en_analisis' where id = '11000000-0000-4000-8000-0000000000aa';
update public.reportes set estado = 'en_revision' where id = '11000000-0000-4000-8000-0000000000aa';

-- El numero viaja en un GUC de sesion: anon no puede leer reportes para averiguarlo.
select set_config('qtpillo.t11_numero',
  (select numero_expediente from public.reportes where id = '11000000-0000-4000-8000-0000000000aa'), false);

-- ── Como anon: la superficie publica ────────────────────────────────────────
set local role anon;

select ok(public.verificar_expediente(current_setting('qtpillo.t11_numero')) is not null,
  'anon puede verificar un expediente sin sesion');
select ok((public.verificar_expediente(current_setting('qtpillo.t11_numero')) -> 'cadena' ->> 'integra')::boolean,
  'la salida publica confirma que la cadena esta integra');
select is(public.verificar_expediente(current_setting('qtpillo.t11_numero')) -> 'cadena' ->> 'hash_genesis', repeat('0', 64),
  'publica el genesis de 64 ceros');
select is(
  public.verificar_expediente(current_setting('qtpillo.t11_numero')) -> 'cadena' ->> 'hash_cabeza',
  (select hash_cabeza from public.verificar_cadena('11000000-0000-4000-8000-0000000000aa')),
  'y la cabeza de la cadena: es el valor que se sella');
select is(public.verificar_expediente(current_setting('qtpillo.t11_numero')) ->> 'estado', 'en_revision',
  'publica el estado');
select is(public.verificar_expediente(current_setting('qtpillo.t11_numero')) ->> 'ciudad', 'Medellín', 'y la ciudad');

-- Lo PROHIBIDO en la salida.
select ok(not (public.verificar_expediente(current_setting('qtpillo.t11_numero'))::text like '%payload%'),
  'la salida NO contiene el payload de los eventos de custodia');
select ok(not (public.verificar_expediente(current_setting('qtpillo.t11_numero'))::text like '%actor_id%'),
  'la salida NO contiene actor_id: es lo que impide correlacionar a la persona');
select ok(not (public.verificar_expediente(current_setting('qtpillo.t11_numero'))::text like '%NO pueden salir%'),
  'la salida NO contiene la descripcion del ciudadano');
select ok(not (public.verificar_expediente(current_setting('qtpillo.t11_numero'))::text like '%ubicacion%')
      and not (public.verificar_expediente(current_setting('qtpillo.t11_numero'))::text like '%latitud%'),
  'la salida NO contiene la ubicacion');
select ok(not (public.verificar_expediente(current_setting('qtpillo.t11_numero'))::text like '%11000000-0000-4000-8000-000000000001%'),
  'la salida NO contiene el uid del autor en ninguna parte');
select ok(not (public.verificar_expediente(current_setting('qtpillo.t11_numero'))::text like '%ruta_storage%'),
  'ni la ruta de Storage');

-- Minimizacion deliberada del tiempo.
select matches(public.verificar_expediente(current_setting('qtpillo.t11_numero')) ->> 'recibido_en',
  '^[0-9]{4}-[0-9]{2}-[0-9]{2}T[0-9]{2}:[0-9]{2}Z$',
  'recibido_en se trunca al MINUTO: la hora exacta permitiria correlacionar a la persona');
select matches(public.verificar_expediente(current_setting('qtpillo.t11_numero')) -> 'cadena' -> 'eventos_detalle' -> 0 ->> 'ocurrido_en',
  '^[0-9]{4}-[0-9]{2}-[0-9]{2}T[0-9]{2}:[0-9]{2}Z$',
  'los eventos tambien van al minuto');
select ok(public.verificar_expediente(current_setting('qtpillo.t11_numero')) -> 'cadena' -> 'eventos_detalle' -> 0 ? 'hash',
  'cada evento publica su hash');

-- El codigo de infraccion solo sale en un expediente aprobado.
select ok(public.verificar_expediente(current_setting('qtpillo.t11_numero')) -> 'codigo_infraccion' = 'null'::jsonb,
  'sin aprobacion no se publica ningun codigo de infraccion');

-- El sha256 si sale: es lo que hace verificable la evidencia.
select is(public.verificar_expediente(current_setting('qtpillo.t11_numero')) -> 'evidencias' -> 0 ->> 'sha256', repeat('ab', 32),
  'el sha256 de cada evidencia SI se publica: un tercero puede comprobar que el archivo es el registrado');
select ok((public.verificar_expediente(current_setting('qtpillo.t11_numero')) -> 'evidencias' -> 0 ->> 'hash_cliente_coincide')::boolean,
  'y si la huella del dispositivo coincidio con la del servidor');
select ok(not (public.verificar_expediente(current_setting('qtpillo.t11_numero')) -> 'evidencias' -> 0 ->> 'purgada')::boolean,
  'y que aun no esta purgada');

-- No es un oraculo de enumeracion.
select ok(public.verificar_expediente('QTP-2026-999999') is null,
  'un numero inexistente devuelve NULL, sin distinguir «no existe» de «sin permiso»');
select ok(public.verificar_expediente('') is null, 'una cadena vacia devuelve NULL');

reset role; set local request.jwt.claims to '';

-- Cada consulta publica queda registrada (por eso la funcion es VOLATILE).
select ok(
  (select count(*) from public.auditoria_log
    where accion = 'verify.publico' and actor_tipo = 'anonimo' and resultado = 'denegado') >= 2,
  'las consultas a numeros inexistentes quedan registradas como denegadas');
select ok(
  (select count(*) from public.auditoria_log
    where accion = 'verify.publico' and reporte_id = '11000000-0000-4000-8000-0000000000aa' and resultado = 'ok') >= 1,
  'y las consultas validas como ok, ligadas al reporte');

-- Una sesion anonima de Auth tambien puede verificar.
set local role authenticated;
set local request.jwt.claims to '{"sub":"11000000-0000-4000-8000-000000000001","role":"authenticated","is_anonymous":true}';
select ok(public.verificar_expediente(current_setting('qtpillo.t11_numero')) is not null, 'una sesion anonima tambien verifica');
reset role; set local request.jwt.claims to '';

-- ── registrar_acceso_evidencia: el evento existe ANTES que la URL ───────────
set local role authenticated;
set local request.jwt.claims to '{"sub":"11000000-0000-4000-8000-000000000001","role":"authenticated"}';
select throws_like(
  $$select public.registrar_acceso_evidencia('11000000-0000-4000-8000-0000000000e1', 'consulta')$$,
  '%acceso_denegado%', 'el AUTOR no puede pedir el ORIGINAL: solo derivadas de sus propios reportes');
reset role; set local request.jwt.claims to '';

set local role authenticated;
set local request.jwt.claims to '{"sub":"11000000-0000-4000-8000-000000000002","role":"authenticated"}';
select is(
  (select ttl_segundos from public.registrar_acceso_evidencia('11000000-0000-4000-8000-0000000000e1', 'revision')), 60,
  'el validador si, y el TTL del ORIGINAL es de 60 s');
select is(
  (select bucket from public.registrar_acceso_evidencia('11000000-0000-4000-8000-0000000000e1', 'revision')),
  'evidencias-originales', 'devuelve el bucket y la ruta para que la API firme la URL');
select throws_like(
  $$select public.registrar_acceso_evidencia('11000000-0000-4000-8000-00000000dead', 'x')$$,
  '%evidencia_inexistente%', 'una evidencia inexistente falla explicitamente');
reset role; set local request.jwt.claims to '';

select is(
  (select count(*)::int from public.custodia_eventos
    where reporte_id = '11000000-0000-4000-8000-0000000000aa' and accion = 'evidencia_accedida'
      and actor_tipo = 'validador' and actor_id = '11000000-0000-4000-8000-000000000002'), 2,
  'cada acceso emite evidencia_accedida en la CADENA, firmado por quien accedio');
select ok(
  (select payload ? 'motivo_codigo' and not (payload ? 'motivo') from public.custodia_eventos
    where reporte_id = '11000000-0000-4000-8000-0000000000aa' and accion = 'evidencia_accedida' limit 1),
  'el payload lleva motivo_codigo y NO motivo, que es clave prohibida');
select is(
  (select count(*)::int from public.auditoria_log
    where reporte_id = '11000000-0000-4000-8000-0000000000aa' and accion = 'evidencia.url_firmada'), 2,
  'y cada acceso deja su entrada en auditoria_log');

-- El worker accede como actor ia.
set local role qtpillo_worker;
select lives_ok(
  $$select public.registrar_acceso_evidencia('11000000-0000-4000-8000-0000000000e1', 'analisis')$$,
  'el worker accede a los originales para analizarlos');
reset role; set local request.jwt.claims to '';
select ok(
  exists (select 1 from public.custodia_eventos
           where reporte_id = '11000000-0000-4000-8000-0000000000aa' and accion = 'evidencia_accedida'
             and actor_tipo = 'ia'),
  'el acceso del worker queda como actor ia');

-- La API (sin usuario detras) accede como actor integracion.
set local role qtpillo_api;
select lives_ok(
  $$select public.registrar_acceso_evidencia('11000000-0000-4000-8000-0000000000e1', 'mcp')$$,
  'qtpillo_api puede registrar un acceso para servir una URL firmada a un cliente de integracion');
reset role; set local request.jwt.claims to '';
select ok(
  exists (select 1 from public.custodia_eventos
           where reporte_id = '11000000-0000-4000-8000-0000000000aa' and accion = 'evidencia_accedida'
             and actor_tipo = 'integracion' and actor_id is null),
  'el acceso de la API queda como actor integracion, sin actor_id');

-- ── Un expediente PURGADO sigue verificandose ───────────────────────────────
-- en_revision -> duplicado (con origen) -> purgado; la evidencia se marca purgada.
insert into public.reportes (id, autor_id, ubicacion, aviso_legal_id, consentimiento_hash)
values ('11000000-0000-4000-8000-0000000000ab', '11000000-0000-4000-8000-000000000001',
        extensions.st_setsrid(extensions.st_makepoint(-75.5812, 6.2442), 4326)::extensions.geography,
        (select id from public.avisos_legales where vigente_hasta is null),
        (select sha256 from public.avisos_legales where vigente_hasta is null));
update public.reportes
   set duplicado_de = '11000000-0000-4000-8000-0000000000ab', estado = 'duplicado'
 where id = '11000000-0000-4000-8000-0000000000aa';
update public.reportes set estado = 'purgado', purgado_en = now(), descripcion_ciudadano = null
 where id = '11000000-0000-4000-8000-0000000000aa';
update public.evidencias set purgado_en = now() where id = '11000000-0000-4000-8000-0000000000e1';

set local role anon;
select ok(public.verificar_expediente(current_setting('qtpillo.t11_numero')) is not null,
  'un expediente purgado sigue verificandose: el numero y los hashes permanecen');
select is(public.verificar_expediente(current_setting('qtpillo.t11_numero')) ->> 'estado', 'purgado', 'publica que esta purgado');
select ok((public.verificar_expediente(current_setting('qtpillo.t11_numero')) -> 'cadena' ->> 'integra')::boolean,
  'y su cadena sigue integra despues de la purga');
select is(public.verificar_expediente(current_setting('qtpillo.t11_numero')) -> 'evidencias' -> 0 ->> 'sha256', repeat('ab', 32),
  'el sha256 de la evidencia purgada sigue publicado: el hash sobrevive al archivo');
select ok((public.verificar_expediente(current_setting('qtpillo.t11_numero')) -> 'evidencias' -> 0 ->> 'purgada')::boolean,
  'y se declara purgada');
reset role; set local request.jwt.claims to '';
select ok(
  ((public.verificar_expediente(current_setting('qtpillo.t11_numero')) -> 'cadena' ->> 'eventos')::int
    = (select count(*) from public.custodia_eventos where reporte_id = '11000000-0000-4000-8000-0000000000aa')),
  'publica el numero total de eventos, incluidos los de la purga');

select * from finish();
rollback;

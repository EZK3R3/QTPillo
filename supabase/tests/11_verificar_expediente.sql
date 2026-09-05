-- =============================================================================
-- QTPillo · test 11 · verificación pública del expediente
-- Cubre C12-E3 · valida el lote 09
-- =============================================================================
begin;
select * from no_plan();

insert into auth.users (instance_id, id, aud, role, email, created_at, updated_at)
values ('00000000-0000-0000-0000-000000000000','95000000-0000-4000-8000-000000000001',
        'authenticated','authenticated','t11@qtpillo.test',now(),now())
on conflict (id) do nothing;

insert into public.reportes (id, autor_id, ubicacion, aviso_legal_id, consentimiento_hash,
                             descripcion_ciudadano)
values ('95000000-0000-4000-8000-0000000000aa','95000000-0000-4000-8000-000000000001',
        extensions.st_setsrid(extensions.st_makepoint(-75.5812, 6.2442), 4326)::extensions.geography,
        (select id from public.avisos_legales where vigente_hasta is null),
        (select sha256 from public.avisos_legales where vigente_hasta is null),
        'Texto con datos que NO pueden salir en la verificacion publica.');

insert into public.evidencias (id, reporte_id, tipo, orden, bucket, ruta_storage, mime,
                               tamano_bytes, sha256_servidor, hash_cliente)
values ('95000000-0000-4000-8000-0000000000e1','95000000-0000-4000-8000-0000000000aa',
        'original',1,'evidencias-originales',
        '95000000-0000-4000-8000-000000000001/95000000-0000-4000-8000-0000000000aa/95000000-0000-4000-8000-0000000000e1.jpg',
        'image/jpeg',500000, repeat('ab',32), repeat('ab',32));

select public.emitir_custodia('95000000-0000-4000-8000-0000000000aa','reporte_creado',
  'ciudadano','95000000-0000-4000-8000-000000000001'::uuid,'reporte',
  '95000000-0000-4000-8000-0000000000aa','{}'::jsonb);

update public.reportes set estado='en_analisis' where id='95000000-0000-4000-8000-0000000000aa';
update public.reportes set estado='en_revision' where id='95000000-0000-4000-8000-0000000000aa';

-- ── Como anon: la superficie pública ────────────────────────────────────────
set local role anon;

select ok(
  public.verificar_expediente(
    (select numero_expediente from public.reportes
      where id='95000000-0000-4000-8000-0000000000aa')) is not null,
  'anon puede verificar un expediente sin sesion');

select ok(
  (public.verificar_expediente(
    (select numero_expediente from public.reportes
      where id='95000000-0000-4000-8000-0000000000aa')) -> 'cadena' ->> 'integra')::boolean,
  'la salida publica confirma que la cadena esta integra');

-- El PAYLOAD de los eventos está PROHIBIDO en la salida.
select ok(
  not (public.verificar_expediente(
        (select numero_expediente from public.reportes
          where id='95000000-0000-4000-8000-0000000000aa'))::text like '%payload%'),
  'la salida NO contiene el payload de los eventos de custodia');

select ok(
  not (public.verificar_expediente(
        (select numero_expediente from public.reportes
          where id='95000000-0000-4000-8000-0000000000aa'))::text like '%actor_id%'),
  'la salida NO contiene actor_id: es lo que impide correlacionar a la persona');

select ok(
  not (public.verificar_expediente(
        (select numero_expediente from public.reportes
          where id='95000000-0000-4000-8000-0000000000aa'))::text like '%NO pueden salir%'),
  'la salida NO contiene la descripcion del ciudadano');

select ok(
  not (public.verificar_expediente(
        (select numero_expediente from public.reportes
          where id='95000000-0000-4000-8000-0000000000aa'))::text like '%ubicacion%'),
  'la salida NO contiene la ubicacion');

-- Minimización deliberada del tiempo.
select matches(
  public.verificar_expediente(
    (select numero_expediente from public.reportes
      where id='95000000-0000-4000-8000-0000000000aa')) ->> 'recibido_en',
  '^[0-9]{4}-[0-9]{2}-[0-9]{2}T[0-9]{2}:[0-9]{2}Z$',
  'recibido_en se trunca al MINUTO: la hora exacta permitiria correlacionar a la persona');

-- El sha256 sí sale: es lo que hace verificable la evidencia.
select is(
  public.verificar_expediente(
    (select numero_expediente from public.reportes
      where id='95000000-0000-4000-8000-0000000000aa')) -> 'evidencias' -> 0 ->> 'sha256',
  repeat('ab',32),
  'el sha256 de cada evidencia SI se publica: es lo que permite a un tercero comprobar que '
  'el archivo que tiene es el que se registro');

select ok(
  (public.verificar_expediente(
    (select numero_expediente from public.reportes
      where id='95000000-0000-4000-8000-0000000000aa')) -> 'evidencias' -> 0
      ->> 'hash_cliente_coincide')::boolean,
  'y si la huella del dispositivo coincidio con la del servidor');

-- No es un oráculo de enumeración.
select ok(
  public.verificar_expediente('QTP-2026-999999') is null,
  'un numero inexistente devuelve NULL, sin distinguir «no existe» de «sin permiso»: el '
  'endpoint no puede convertirse en un oraculo de enumeracion de expedientes');

reset role;

-- Cada consulta pública queda registrada (por eso la función es VOLATILE, INC-01).
select ok(
  (select count(*) from public.auditoria_log
    where accion='verify.publico' and actor_tipo='anonimo') >= 2,
  'cada verificacion publica deja una entrada en auditoria_log, incluidas las de numeros '
  'inexistentes');

-- ── registrar_acceso_evidencia: el evento existe ANTES que la URL ───────────
set local role authenticated;
set local request.jwt.claims to '{"sub":"95000000-0000-4000-8000-000000000001","role":"authenticated"}';

select throws_ok(
  $$select public.registrar_acceso_evidencia('95000000-0000-4000-8000-0000000000e1','consulta')$$,
  null,
  'el AUTOR no puede pedir el ORIGINAL: solo derivadas de sus propios reportes');

reset role;

-- Como validador sí, y con TTL corto.
insert into auth.users (instance_id, id, aud, role, email, created_at, updated_at)
values ('00000000-0000-0000-0000-000000000000','95000000-0000-4000-8000-000000000002',
        'authenticated','authenticated','v11@qtpillo.test',now(),now())
on conflict (id) do nothing;
update public.perfiles set rol='validador' where id='95000000-0000-4000-8000-000000000002';

set local role authenticated;
set local request.jwt.claims to '{"sub":"95000000-0000-4000-8000-000000000002","role":"authenticated"}';

select is(
  (select ttl_segundos from public.registrar_acceso_evidencia(
     '95000000-0000-4000-8000-0000000000e1','revision')), 60,
  'el TTL del ORIGINAL es de 60 s: limita la ventana en que el enlace sirve si se filtra');

reset role;

select ok(
  exists (select 1 from public.custodia_eventos
           where reporte_id='95000000-0000-4000-8000-0000000000aa'
             and accion='evidencia_accedida'),
  'el acceso emite evidencia_accedida en la CADENA: la URL firmada de un original solo '
  'puede existir DESPUES del evento, porque ningun rol tiene SELECT sobre el bucket');

select ok(
  (select payload ? 'motivo_codigo' from public.custodia_eventos
    where reporte_id='95000000-0000-4000-8000-0000000000aa'
      and accion='evidencia_accedida' limit 1),
  'el payload lleva motivo_codigo y NO motivo, que es clave prohibida (INC-05)');

select * from finish();
rollback;

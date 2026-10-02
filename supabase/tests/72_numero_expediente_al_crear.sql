-- =============================================================================
-- QTPillo · test 72 · numero de expediente al crear el reporte
-- Cubre sdd/reto1-expediente-captura-demo (expediente al crear, cadena y verificacion
-- publica) · valida lote 96
-- Garantia: todo reporte nace con numero QTP-YYYY-NNNNNN fijado por la base
-- (trg_reportes_zz_numero_expediente), ignorando el valor que envie quien inserta; el
-- trigger corre despues de los BEFORE INSERT que pueden rechazar la fila, de modo que un
-- rechazo por consentimiento o por limite de ingesta no consume la secuencia; la cadena
-- arranca con reporte_creado (1) y expediente_asignado {numero_expediente} (2) emitido por
-- el sistema; pasar a en_revision no reasigna el numero ni emite un segundo evento;
-- verificar_expediente responde sobre un reporte recien recibido sin datos personales; no
-- queda ningun reporte no purgado sin numero; el worker no firma eventos de custodia.
-- La numeracion de los reportes existentes (bloque 3 del lote 96) es un DO de una sola
-- ejecucion sin funcion reutilizable: aqui se prueba su postcondicion sobre la base.
-- =============================================================================
begin;
select plan(39);

-- Limites de ingesta de prueba: el autor 1 crea varios reportes; el autor 3 prueba el
-- rechazo por limite con max_por_autor = 1. Se revierte con el ROLLBACK final.
update public.configuraciones set vigente_hasta = now()
 where clave = 'limites_ingesta' and vigente_hasta is null;
insert into public.configuraciones (clave, version, valor, descripcion)
select 'limites_ingesta', max(version) + 1,
       '{"version":1,"ventana_minutos":60,"max_por_autor":1000,"max_por_dispositivo":1000}',
       'limite de prueba 72'
  from public.configuraciones where clave = 'limites_ingesta';

insert into auth.users (instance_id, id, aud, role, email, created_at, updated_at)
select '00000000-0000-0000-0000-000000000000', ('71000000-0000-4000-8000-00000000000' || n)::uuid,
       'authenticated', 'authenticated', 'u' || n || '@t71.test', now(), now()
  from generate_series(1, 3) as n
on conflict (id) do nothing;

-- reporte(id, autor, numero, hash) inserta como postgres, con el aviso vigente.
create function pg_temp.reporte(p_id uuid, p_autor uuid, p_numero text, p_hash text) returns void
language sql as $f$
  insert into public.reportes (id, autor_id, ubicacion, aviso_legal_id, consentimiento_hash, numero_expediente)
  values (p_id, p_autor,
    extensions.st_setsrid(extensions.st_makepoint(-75.5812, 6.2442), 4326)::extensions.geography,
    (select id from public.avisos_legales where vigente_hasta is null),
    coalesce(p_hash, (select sha256 from public.avisos_legales where vigente_hasta is null)),
    p_numero);
$f$;
create function pg_temp.ultimo() returns bigint
language sql as $f$ select last_value from public.numero_expediente_seq $f$;

-- =============================================================================
-- 1. Objetos: trigger, funcion y orden de los BEFORE INSERT
-- =============================================================================
select has_trigger('public', 'reportes', 'trg_reportes_zz_numero_expediente',
  'trg_reportes_zz_numero_expediente existe sobre public.reportes');
select trigger_is('public', 'reportes', 'trg_reportes_zz_numero_expediente', 'public', 'reportes_asignar_numero',
  'y ejecuta public.reportes_asignar_numero()');
select is(
  (select array_agg(t.tgname::text order by t.tgname)
     from pg_trigger t
    where t.tgrelid = 'public.reportes'::regclass and not t.tgisinternal
      and (t.tgtype & 2) = 2 and (t.tgtype & 4) = 4),
  array['trg_reportes_antes_insert', 'trg_reportes_exclusion_entrenamiento', 'trg_reportes_zz_limite_ingesta',
        'trg_reportes_zz_numero_expediente'],
  'los BEFORE INSERT de reportes se disparan por nombre: sesion y consentimiento, fecha de la exclusion de las fotos del entrenamiento (lote 133), limite de ingesta y al final el numero');
select ok(
  (select prosecdef from pg_proc where oid = 'public.reportes_asignar_numero()'::regprocedure),
  'reportes_asignar_numero es SECURITY DEFINER: el autor no tiene USAGE sobre la secuencia');
select ok(
  not has_function_privilege('authenticated', 'public.reportes_asignar_numero()', 'execute')
  and not has_function_privilege('anon', 'public.reportes_asignar_numero()', 'execute'),
  'ni authenticated ni anon ejecutan reportes_asignar_numero directamente');

-- =============================================================================
-- 2. El numero lo fija la base, ignorando el valor enviado
-- =============================================================================
select lives_ok(
  $$select pg_temp.reporte('71000000-0000-4000-8000-0000000000a1', '71000000-0000-4000-8000-000000000001',
      'QTP-1999-000001', null)$$,
  'un INSERT directo que envia un numero de expediente arbitrario se acepta');
do $$ begin
  perform set_config('qtpillo.t71_n1', (select numero_expediente from public.reportes
    where id = '71000000-0000-4000-8000-0000000000a1'), true);
end $$;
select isnt(current_setting('qtpillo.t71_n1'), 'QTP-1999-000001',
  'el numero enviado se ignora');
select matches(current_setting('qtpillo.t71_n1'), '^QTP-[0-9]{4}-[0-9]{6}$',
  'el numero asignado tiene la forma QTP-YYYY-NNNNNN');
select is(substr(current_setting('qtpillo.t71_n1'), 5, 4),
  to_char(now() at time zone 'America/Bogota', 'YYYY'),
  'el ano del numero es el de la hora local de Bogota');
select is(current_setting('qtpillo.t71_n1'),
  'QTP-' || to_char(now() at time zone 'America/Bogota', 'YYYY') || '-' || lpad(pg_temp.ultimo()::text, 6, '0'),
  'el contador es el ultimo valor de public.numero_expediente_seq');
select lives_ok(
  $$select pg_temp.reporte('71000000-0000-4000-8000-0000000000a2', '71000000-0000-4000-8000-000000000001',
      current_setting('qtpillo.t71_n1'), null)$$,
  'un segundo INSERT que copia el numero de otro reporte no choca con la unicidad');
select isnt(
  (select numero_expediente from public.reportes where id = '71000000-0000-4000-8000-0000000000a2'),
  current_setting('qtpillo.t71_n1'),
  'porque recibe su propio numero de la secuencia');

-- =============================================================================
-- 3. Un rechazo anterior al numero no consume la secuencia
-- =============================================================================
do $$ begin perform set_config('qtpillo.t71_seq', pg_temp.ultimo()::text, true); end $$;
select throws_like(
  $$select pg_temp.reporte('71000000-0000-4000-8000-0000000000b1', '71000000-0000-4000-8000-000000000002',
      null, repeat('f', 64))$$,
  '%consentimiento_invalido%', 'un consentimiento que no es el del aviso vigente rechaza el INSERT');
select is(pg_temp.ultimo(), current_setting('qtpillo.t71_seq')::bigint,
  'el rechazo por consentimiento no consume la secuencia');

update public.configuraciones set vigente_hasta = now()
 where clave = 'limites_ingesta' and vigente_hasta is null;
insert into public.configuraciones (clave, version, valor, descripcion)
select 'limites_ingesta', max(version) + 1,
       '{"version":1,"ventana_minutos":60,"max_por_autor":1,"max_por_dispositivo":1000}',
       'limite de prueba 72: uno por autor'
  from public.configuraciones where clave = 'limites_ingesta';
select lives_ok(
  $$select pg_temp.reporte('71000000-0000-4000-8000-0000000000c1', '71000000-0000-4000-8000-000000000003', null, null)$$,
  'con max_por_autor = 1 el primer reporte del autor entra');
do $$ begin perform set_config('qtpillo.t71_seq', pg_temp.ultimo()::text, true); end $$;
select throws_like(
  $$select pg_temp.reporte('71000000-0000-4000-8000-0000000000c2', '71000000-0000-4000-8000-000000000003', null, null)$$,
  '%limite_ingesta%', 'y el segundo lo rechaza el limite de ingesta');
select is(pg_temp.ultimo(), current_setting('qtpillo.t71_seq')::bigint,
  'el rechazo por limite de ingesta no consume la secuencia');

update public.configuraciones set vigente_hasta = now()
 where clave = 'limites_ingesta' and vigente_hasta is null;
insert into public.configuraciones (clave, version, valor, descripcion)
select 'limites_ingesta', max(version) + 1,
       '{"version":1,"ventana_minutos":60,"max_por_autor":1000,"max_por_dispositivo":1000}',
       'limite de prueba 72'
  from public.configuraciones where clave = 'limites_ingesta';

-- =============================================================================
-- 4. Cadena: reporte_creado (1) y expediente_asignado (2)
-- =============================================================================
select is(
  (select array_agg(accion::text order by secuencia) from public.custodia_eventos
    where reporte_id = '71000000-0000-4000-8000-0000000000a1'),
  array['reporte_creado', 'expediente_asignado'],
  'la cadena de un reporte nuevo es reporte_creado y expediente_asignado');
select ok(
  (select secuencia = 2 and actor_tipo = 'sistema' and actor_id is null
      and objeto_tipo = 'reporte' and objeto_id = '71000000-0000-4000-8000-0000000000a1'
     from public.custodia_eventos
    where reporte_id = '71000000-0000-4000-8000-0000000000a1' and accion = 'expediente_asignado'),
  'expediente_asignado es la secuencia 2, del sistema, sin actor_id y sobre el reporte');
select is(
  (select payload from public.custodia_eventos
    where reporte_id = '71000000-0000-4000-8000-0000000000a1' and accion = 'expediente_asignado'),
  jsonb_build_object('numero_expediente', current_setting('qtpillo.t71_n1')),
  'su payload es exactamente {numero_expediente}');
select ok(
  (select integra and eventos = 2 from public.verificar_cadena('71000000-0000-4000-8000-0000000000a1')),
  'la cadena recien nacida esta integra con sus dos eslabones');

-- Por crear_reporte: el numero vuelve en la respuesta y es el de la columna. El original ya
-- esta subido por el autor con el tamano declarado.
insert into storage.objects (bucket_id, name, owner, metadata)
values ('evidencias-originales',
        '71000000-0000-4000-8000-000000000001/71000000-0000-4000-8000-0000000000d1/71000000-0000-4000-8000-0000000000e1.jpg',
        '71000000-0000-4000-8000-000000000001', '{"size": 1000}');
set local role authenticated;
set local request.jwt.claims to '{"sub":"71000000-0000-4000-8000-000000000001","role":"authenticated"}';
do $$ begin
  perform set_config('qtpillo.t71_ret', (select numero_expediente from public.crear_reporte(
    '71000000-0000-4000-8000-0000000000d1',
    '{"lat":6.2442,"lon":-75.5812}', 8.0, now() - interval '1 minute', null, 'carro', null,
    (select id from public.avisos_legales where vigente_hasta is null),
    (select sha256 from public.avisos_legales where vigente_hasta is null),
    'test/71',
    '[{"orden":1,"ruta_storage":"71000000-0000-4000-8000-000000000001/71000000-0000-4000-8000-0000000000d1/71000000-0000-4000-8000-0000000000e1.jpg","mime":"image/jpeg","tamano_bytes":1000,"sha256_servidor":"7171717171717171717171717171717171717171717171717171717171717171"}]',
    'live')), true);
end $$;
reset role; set local request.jwt.claims to '';

select matches(current_setting('qtpillo.t71_ret'), '^QTP-[0-9]{4}-[0-9]{6}$',
  'crear_reporte devuelve numero_expediente');
select is(
  (select numero_expediente from public.reportes where id = '71000000-0000-4000-8000-0000000000d1'),
  current_setting('qtpillo.t71_ret'), 'y es el que quedo en la columna');
select is(
  (select array_agg(accion::text order by secuencia) from public.custodia_eventos
    where reporte_id = '71000000-0000-4000-8000-0000000000d1'),
  array['reporte_creado', 'expediente_asignado', 'evidencia_recibida', 'analisis_encolado'],
  'la ingesta encadena reporte_creado, expediente_asignado, evidencia_recibida y analisis_encolado');
select is(
  (select payload ->> 'numero_expediente' from public.custodia_eventos
    where reporte_id = '71000000-0000-4000-8000-0000000000d1' and secuencia = 2),
  current_setting('qtpillo.t71_ret'), 'expediente_asignado cita el numero devuelto');
select ok(
  (select integra from public.verificar_cadena('71000000-0000-4000-8000-0000000000d1')),
  'la cadena de la ingesta esta integra');

-- =============================================================================
-- 5. Verificacion publica de un reporte recien recibido (sin PII)
-- =============================================================================
set local role anon;
select ok(public.verificar_expediente(current_setting('qtpillo.t71_ret')) is not null,
  'anon verifica un expediente recien recibido: tiene numero desde la creacion');
select is(public.verificar_expediente(current_setting('qtpillo.t71_ret')) ->> 'estado', 'recibido',
  'y la salida publica dice que esta recibido');
select is(
  (select array_agg(e ->> 'accion' order by (e ->> 'secuencia')::int)
     from jsonb_array_elements(public.verificar_expediente(current_setting('qtpillo.t71_ret')) -> 'cadena' -> 'eventos_detalle') e),
  array['reporte_creado', 'expediente_asignado', 'evidencia_recibida', 'analisis_encolado'],
  'publica los cuatro eslabones con expediente_asignado en segundo lugar');
select ok(
  not (public.verificar_expediente(current_setting('qtpillo.t71_ret'))::text ~* '(actor_id|payload|placa|ubicacion|latitud|ruta_storage|url)')
  and not (public.verificar_expediente(current_setting('qtpillo.t71_ret'))::text like '%71000000-0000-4000-8000-000000000001%'),
  'sin datos personales: ni actor_id, ni payload, ni placa, ni ubicacion, ni rutas ni URLs, ni el uid del autor');
reset role;

-- =============================================================================
-- 6. Pasar a revision no reasigna ni emite un segundo expediente_asignado
-- =============================================================================
update public.reportes set estado = 'en_analisis' where id = '71000000-0000-4000-8000-0000000000a1';
update public.reportes set estado = 'en_revision' where id = '71000000-0000-4000-8000-0000000000a1';
select is(
  (select estado::text || '|' || numero_expediente from public.reportes where id = '71000000-0000-4000-8000-0000000000a1'),
  'en_revision|' || current_setting('qtpillo.t71_n1'),
  'en revision el reporte conserva el numero que recibio al crearse');
select is(
  (select count(*)::int from public.custodia_eventos
    where reporte_id = '71000000-0000-4000-8000-0000000000a1' and accion = 'expediente_asignado'), 1,
  'y la cadena sigue teniendo un solo expediente_asignado');
select is(
  (select array_agg(accion::text order by secuencia) from public.custodia_eventos
    where reporte_id = '71000000-0000-4000-8000-0000000000a1' and secuencia > 2),
  array['estado_cambiado', 'estado_cambiado'],
  'las transiciones solo emiten estado_cambiado');
select ok(
  (select integra from public.verificar_cadena('71000000-0000-4000-8000-0000000000a1')),
  'la cadena sigue integra');

-- =============================================================================
-- 7. Postcondicion de la numeracion de reportes existentes
-- =============================================================================
select is(
  (select count(*)::int from public.reportes where numero_expediente is null and estado <> 'purgado'), 0,
  'no queda ningun reporte no purgado sin numero de expediente');
select is(
  (select count(*)::int from public.reportes r
    where r.numero_expediente is not null
      and not exists (select 1 from public.custodia_eventos ce
                       where ce.reporte_id = r.id and ce.accion = 'expediente_asignado'
                         and ce.payload ->> 'numero_expediente' = r.numero_expediente)), 0,
  'todo reporte numerado tiene en su cadena el expediente_asignado con su numero');
select is(
  (select count(*)::int from (select numero_expediente from public.reportes
    where numero_expediente is not null group by numero_expediente having count(*) > 1) d), 0,
  'ningun numero de expediente se repite');

-- =============================================================================
-- 8. Firma de eventos: solo la API
-- =============================================================================
select ok(not has_function_privilege('qtpillo_worker', 'public.firmar_evento(bigint,uuid,bytea)', 'execute'),
  'qtpillo_worker no ejecuta firmar_evento');
select ok(has_function_privilege('qtpillo_api', 'public.firmar_evento(bigint,uuid,bytea)', 'execute'),
  'qtpillo_api si ejecuta firmar_evento');

select * from finish();
rollback;

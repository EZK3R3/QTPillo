-- =============================================================================
-- QTPillo · test 132 · avisos salientes: entrega con reclamo, retención, privacidad y cuota de clips
-- · valida lote 132
-- Garantia: reclamar_avisos y reclamar_aviso reclaman en una sentencia y nunca entregan el
-- mismo aviso a dos procesos; qtpillo_worker y qtpillo_api solo registran un intento o un
-- cierre con el reclamo vigente (aviso_sin_reclamo) y el registro lo libera; reclamar no
-- mueve actualizado_en; marcar_resultado solo cierra un aviso pendiente y nunca lo reabre;
-- al purgar el reporte, sus avisos pierden la placa, el hash y la firma del cuerpo, conservan
-- sus metadatos y quedan purgados, sin reclamo ni reenvío manual (aviso_purgado); la politica avisos_salientes
-- borra por lotes avisos, intentos e intervenciones, que fuera de la retencion siguen
-- append-only; authenticated lee las intervenciones sin actor_sub; ningun rol de cliente
-- ni service_role ejecuta las funciones de avisos; la retención conserva el ciclo de vida
-- del video; un clip original exige nombre de clip y cuota de 6 por hora.
-- =============================================================================
begin;
grant qtpillo_worker, qtpillo_api to postgres;
grant usage on schema extensions to qtpillo_worker, qtpillo_api;
select plan(67);

create function pg_temp.puede(p_rol text, p_firma text) returns boolean
language sql stable as $f$
  select case when to_regrole(p_rol) is null or to_regprocedure(p_firma) is null then null
              else has_function_privilege(p_rol::name, to_regprocedure(p_firma)::oid, 'EXECUTE') end
$f$;
grant execute on function pg_temp.puede(text, text) to public;

create function pg_temp.cuerpo(p_aviso uuid) returns jsonb
language sql immutable as $f$
  select ('{"sobre":{"version":1,"aviso_id":"' || p_aviso || '","numero_expediente":"QTP-2026-000127","estado_notificado":"aprobado","decidido_en":"2026-10-01T12:30:00Z"},'
       || '"recomendacion":{"disponible":"no_disponible"},'
       || '"decision":{"accion":"aprobar","decidido_en":"2026-10-01T12:29:00Z","codigo_confirmado":"C.02"},'
       || '"vehiculo":{"disponible":"disponible","tipo_vehiculo":"carro","placa":"ABC127","placa_legible":true},'
       || '"integridad":{"evento_id":127,"secuencia":3,"hash":"' || repeat('a', 64) || '"}}')::jsonb
$f$;

insert into auth.users (instance_id, id, aud, role, email, created_at, updated_at)
values ('00000000-0000-0000-0000-000000000000', '12700000-0000-4000-8000-000000000001',
        'authenticated', 'authenticated', 'avisos@t127.test', now(), now()),
       ('00000000-0000-0000-0000-000000000000', '12700000-0000-4000-8000-000000000002',
        'authenticated', 'authenticated', 'validador@t127.test', now(), now())
on conflict (id) do nothing;
update public.perfiles set rol = 'validador' where id = '12700000-0000-4000-8000-000000000002';

-- Dos reportes: R1 queda vigente y R2 se purgará.
insert into public.reportes (id, autor_id, ubicacion, aviso_legal_id, consentimiento_hash)
select v.id::uuid, '12700000-0000-4000-8000-000000000001',
       extensions.st_setsrid(extensions.st_makepoint(-75.5812, 6.2442), 4326)::extensions.geography,
       (select id from public.avisos_legales where vigente_hasta is null),
       (select sha256 from public.avisos_legales where vigente_hasta is null)
  from (values ('12700000-0000-4000-8000-0000000000a1'), ('12700000-0000-4000-8000-0000000000a2')) v(id);

-- Ningún aviso ajeno compite por el reclamo.
update public.avisos_salientes set proximo_intento_en = now() + interval '1 day'
 where resultado = 'pendiente';

-- Avisos: A, B y D sobre R1; C sobre R2.
select public.crear_aviso(v.reporte::uuid, v.evento, 'QTP-2026-000127', 'aprobado',
         pg_temp.cuerpo(v.aviso::uuid), repeat('b', 64), 'c2ln', 'kid-127', repeat('d', 64),
         'mock', null, v.aviso::uuid)
  from (values ('12700000-0000-4000-8000-0000000000a1', 1, '12700000-0000-4000-8000-0000000000c1'),
               ('12700000-0000-4000-8000-0000000000a1', 2, '12700000-0000-4000-8000-0000000000c2'),
               ('12700000-0000-4000-8000-0000000000a2', 3, '12700000-0000-4000-8000-0000000000c3'),
               ('12700000-0000-4000-8000-0000000000a1', 4, '12700000-0000-4000-8000-0000000000c4'))
       v(reporte, evento, aviso);
-- B y C esperan su turno; A queda solo como candidato del lote.
update public.avisos_salientes set proximo_intento_en = now() + interval '1 day'
 where aviso_id in ('12700000-0000-4000-8000-0000000000c2', '12700000-0000-4000-8000-0000000000c3',
                    '12700000-0000-4000-8000-0000000000c4');
-- actualizado_en conocido para comprobar que el reclamo no lo mueve.
update public.avisos_salientes set actualizado_en = '2026-01-01 00:00:00+00'
 where aviso_id = '12700000-0000-4000-8000-0000000000c1';

-- =============================================================================
-- 1. Reclamo en una sentencia
-- =============================================================================
set local role qtpillo_worker;
create temp table t127_reclamo as
  select (r ->> 'aviso_id')::uuid as aviso_id, (r ->> 'reclamo_id')::uuid as reclamo_id
    from public.reclamar_avisos('w-1', 10, 120) r;
reset role;
select ok((select array_agg(aviso_id) from t127_reclamo) = array['12700000-0000-4000-8000-0000000000c1']::uuid[],
  'w-1 reclama el unico aviso pendiente y vencido');
select ok((select reclamo_id is not null and reclamado_por = 'w-1' and reclamado_hasta > now()
             from public.avisos_salientes where aviso_id = '12700000-0000-4000-8000-0000000000c1'),
  'el reclamo queda en la fila con su reclamante y su vencimiento');
select ok((select actualizado_en from public.avisos_salientes where aviso_id = '12700000-0000-4000-8000-0000000000c1')
  = '2026-01-01 00:00:00+00'::timestamptz, 'reclamar no mueve actualizado_en');
set local role qtpillo_worker;
select is((select count(*)::int from public.reclamar_avisos('w-2', 10, 120)), 0,
  'otro worker no reclama el aviso que ya tiene reclamo vigente');
reset role;
set local role qtpillo_api;
select ok(public.reclamar_aviso('12700000-0000-4000-8000-0000000000c1', 'api', 120) is null,
  'ni la API para su primer intento en linea');
reset role;

-- =============================================================================
-- 2. Registrar exige el reclamo vigente y lo libera
-- =============================================================================
set local role qtpillo_worker;
select throws_like($$select public.registrar_intento('12700000-0000-4000-8000-0000000000c1', 500, false, 'destino_no_disponible')$$,
  'aviso_sin_reclamo%', 'qtpillo_worker sin reclamo no registra el intento');
select throws_like($$select public.registrar_intento('12700000-0000-4000-8000-0000000000c1', 500, false, 'destino_no_disponible', gen_random_uuid())$$,
  'aviso_sin_reclamo%', 'ni con un reclamo que no es el suyo');
reset role;
select is((select intentos::int from public.avisos_salientes where aviso_id = '12700000-0000-4000-8000-0000000000c1'), 0,
  'los rechazos no registraron nada');
select set_config('qtpillo.t127_reclamo', (select reclamo_id::text from t127_reclamo), true);
set local role qtpillo_worker;
select lives_ok($$select public.registrar_intento('12700000-0000-4000-8000-0000000000c1', 500, false, 'destino_no_disponible',
                    current_setting('qtpillo.t127_reclamo')::uuid)$$,
  'con su reclamo vigente registra el intento');
reset role;
select ok((select intentos = 1 and resultado = 'pendiente' and reclamo_id is null and reclamado_hasta is null
                  and proximo_intento_en > now()
             from public.avisos_salientes where aviso_id = '12700000-0000-4000-8000-0000000000c1'),
  'el intento libera el reclamo y programa el siguiente');
set local role qtpillo_worker;
select throws_like($$select public.registrar_intento('12700000-0000-4000-8000-0000000000c1', 200, true, null,
                       current_setting('qtpillo.t127_reclamo')::uuid)$$,
  'aviso_sin_reclamo%', 'el reclamo ya usado no vale para otro intento');
reset role;

-- =============================================================================
-- 3. marcar_resultado: solo cierra un aviso pendiente
-- =============================================================================
update public.avisos_salientes set proximo_intento_en = null
 where aviso_id = '12700000-0000-4000-8000-0000000000c2';
set local role qtpillo_api;
select set_config('qtpillo.t127_reclamo_b',
  public.reclamar_aviso('12700000-0000-4000-8000-0000000000c2', 'api', 120) ->> 'reclamo_id', true);
select throws_like($$select public.marcar_resultado('12700000-0000-4000-8000-0000000000c2', 'pendiente',
                       current_setting('qtpillo.t127_reclamo_b')::uuid)$$,
  'aviso_transicion_invalida%', 'marcar_resultado no pone un aviso en pendiente');
select lives_ok($$select public.marcar_resultado('12700000-0000-4000-8000-0000000000c2', 'enviado',
                    current_setting('qtpillo.t127_reclamo_b')::uuid)$$,
  'con su reclamo la API cierra el aviso como enviado');
reset role;
select is((select resultado from public.avisos_salientes where aviso_id = '12700000-0000-4000-8000-0000000000c2'),
  'enviado', 'el aviso queda enviado');
select throws_like($$select public.marcar_resultado('12700000-0000-4000-8000-0000000000c2', 'no_enviado')$$,
  'aviso_transicion_invalida%', 'un aviso enviado no se reabre ni se cierra de nuevo');

-- =============================================================================
-- 4. Purga del reporte: el aviso pierde la placa y no se reenvía
-- =============================================================================
update public.reportes set estado = 'en_analisis' where id = '12700000-0000-4000-8000-0000000000a2';
update public.reportes set estado = 'descartado' where id = '12700000-0000-4000-8000-0000000000a2';
update public.reportes set decision_final_en = now() - interval '400 days',
                           estado_cambiado_en = now() - interval '400 days'
 where id = '12700000-0000-4000-8000-0000000000a2';
select lives_ok($$select public.ejecutar_retencion(true)$$, 'ejecutar_retencion(true) corre');
select is((select estado from public.reportes where id = '12700000-0000-4000-8000-0000000000a2'),
  'purgado'::public.estado_reporte, 'el reporte queda purgado');
select ok((select not (cuerpo -> 'vehiculo' ? 'placa') and cuerpo -> 'vehiculo' ->> 'tipo_vehiculo' = 'carro'
             from public.avisos_salientes where aviso_id = '12700000-0000-4000-8000-0000000000c3'),
  'el cuerpo del aviso pierde la placa y conserva el resto');
select ok((select purgado_en is not null and hash_cuerpo is null and firma_b64 is null
                  and destino = 'mock' and resultado = 'pendiente' and creado_en is not null
             from public.avisos_salientes where aviso_id = '12700000-0000-4000-8000-0000000000c3'),
  'y queda purgado sin hash ni firma del cuerpo (permitirian recuperar la placa), con sus metadatos');
select is(public.aviso_purgado('12700000-0000-4000-8000-0000000000c3'), true, 'aviso_purgado lo responde');
select is(public.aviso_purgado('12700000-0000-4000-8000-0000000000c1'), false, 'un aviso de un reporte vigente no esta purgado');
update public.avisos_salientes set proximo_intento_en = null
 where aviso_id = '12700000-0000-4000-8000-0000000000c3';
set local role qtpillo_worker;
select is((select count(*)::int from public.reclamar_avisos('w-1', 10, 120) r
            where r ->> 'aviso_id' = '12700000-0000-4000-8000-0000000000c3'), 0,
  'un aviso purgado no se reclama');
reset role;
select throws_like($$select public.registrar_intervencion_manual('12700000-0000-4000-8000-0000000000c3', null, 'reintentar',
                       '12700000-0000-4000-8000-000000000002', 'validador', true, 200, null, null)$$,
  'aviso_purgado%', 'ni se reenvia a mano');
select throws_like($$select public.registrar_intento('12700000-0000-4000-8000-0000000000c3', 200, true, null)$$,
  'aviso_purgado%', 'ni registra intentos');

-- =============================================================================
-- 5. Retención de los avisos
-- =============================================================================
select ok((select dias >= 30 and accion = 'borrar_filas' and activa
             from public.politicas_retencion where clave = 'avisos_salientes'),
  'la politica avisos_salientes existe, activa, con piso de 30 dias');
select lives_ok($$select public.registrar_intento('12700000-0000-4000-8000-0000000000c4', 500, false, 'destino_no_disponible')$$,
  'el owner registra un intento del aviso viejo');
select lives_ok($$select public.registrar_intervencion_manual('12700000-0000-4000-8000-0000000000c4', null, 'reintentar',
                    '12700000-0000-4000-8000-000000000002', 'validador', false, 500, null, 'destino_no_disponible')$$,
  'y una intervencion manual');
select throws_like($$delete from public.avisos_intentos where aviso_id = '12700000-0000-4000-8000-0000000000c4'$$,
  'mutacion_prohibida%', 'fuera de la retencion los intentos son append-only');
select throws_like($$delete from public.avisos_intervenciones_manuales where aviso_id = '12700000-0000-4000-8000-0000000000c4'$$,
  'mutacion_prohibida%', 'y las intervenciones manuales tambien');
update public.avisos_salientes set creado_en = now() - interval '400 days'
 where aviso_id = '12700000-0000-4000-8000-0000000000c4';
select lives_ok($$select public.ejecutar_retencion(true)$$, 'la retencion corre con avisos vencidos');
select is((select count(*)::int from public.avisos_salientes where aviso_id = '12700000-0000-4000-8000-0000000000c4'), 0,
  'el aviso de mas de 365 dias se borra');
select is((select count(*)::int from public.avisos_intentos where aviso_id = '12700000-0000-4000-8000-0000000000c4')
          + (select count(*)::int from public.avisos_intervenciones_manuales where aviso_id = '12700000-0000-4000-8000-0000000000c4'),
  0, 'con sus intentos y sus intervenciones');
select is((select count(*)::int from public.avisos_salientes where aviso_id = '12700000-0000-4000-8000-0000000000c1'), 1,
  'un aviso reciente sigue');
select ok(public.ejecutar_retencion(true) ? 'clips_temporales_vencidos',
  'la retencion de avisos convive con la de los videos temporales vencidos');

-- =============================================================================
-- 6. Privilegios
-- =============================================================================
select is(has_column_privilege('authenticated', 'public.avisos_intervenciones_manuales', 'actor_sub', 'SELECT'), false,
  'authenticated no lee actor_sub de las intervenciones');
select is(has_column_privilege('authenticated', 'public.avisos_intervenciones_manuales', 'causa_visible', 'SELECT'), true,
  'pero si el resto de la intervencion');
select is(
  array(select c from unnest(array['reclamo_id','reclamado_por','reclamado_hasta']) c
         where has_column_privilege('authenticated', 'public.avisos_salientes', c, 'SELECT')),
  array[]::text[], 'authenticated no lee el reclamo de un aviso');
select is(
  array(select c from unnest(array['aviso_id','reporte_id','numero_expediente','estado_notificado','resultado',
                                   'intentos','destino','actualizado_en','proximo_intento_en','ultimo_error',
                                   'hash_cuerpo','purgado_en']) c
         where not has_column_privilege('authenticated', 'public.avisos_salientes', c, 'SELECT')),
  array[]::text[], 'pero si el resto del aviso');
select ok(has_table_privilege('qtpillo_api', 'public.avisos_salientes', 'SELECT')
          and has_table_privilege('qtpillo_worker', 'public.avisos_salientes', 'SELECT'),
  'qtpillo_api y qtpillo_worker leen el aviso completo');
select is(
  array(select r || ' ' || f
          from unnest(array['anon','authenticated','service_role','qtpillo_simulador']) r
         cross join unnest(array['public.crear_aviso(uuid,bigint,text,text,jsonb,text,text,text,text,text,text,uuid)',
                                 'public.registrar_intento(uuid,integer,boolean,text,uuid)',
                                 'public.marcar_resultado(uuid,text,uuid)',
                                 'public.reclamar_avisos(text,integer,integer)',
                                 'public.reclamar_aviso(uuid,text,integer,boolean)',
                                 'public.aviso_purgado(uuid)',
                                 'public.registrar_intervencion_manual(uuid,uuid,text,text,text,boolean,integer,text,text,uuid)',
                                 'public.registrar_evento_masivo(uuid,text,text,text,integer,integer,integer)',
                                 'public.historial_aviso(uuid)',
                                 'public.estadisticas_avisos(timestamp with time zone,timestamp with time zone)',
                                 'public.causa_visible_desde(text)']) f
         where pg_temp.puede(r, f) is distinct from false),
  array[]::text[], 'ningun rol de cliente ni service_role ejecuta las funciones de avisos');
select ok(pg_temp.puede('qtpillo_worker', 'public.reclamar_avisos(text,integer,integer)')
          and not pg_temp.puede('qtpillo_api', 'public.reclamar_avisos(text,integer,integer)')
          and pg_temp.puede('qtpillo_api', 'public.reclamar_aviso(uuid,text,integer,boolean)'),
  'el worker reclama lotes; la API solo un aviso concreto');
select ok(to_regprocedure('public.registrar_intento(uuid,integer,boolean,text)') is null
          and to_regprocedure('public.marcar_resultado(uuid,text)') is null,
  'no quedan las firmas sin reclamo');
select ok(exists (select 1 from pg_indexes where indexname = 'avisos_salientes_actualizado_idx'
                    and indexdef like '%actualizado_en DESC, aviso_id DESC%'),
  'avisos_salientes_actualizado_idx sirve el listado por actualizado_en');

-- El ciclo de avisos del worker tiene exactamente los privilegios que usa: reclamar el lote,
-- registrar el intento (tambien el de un aviso sin firma), crear el aviso de una decision sin
-- aviso y leer lo que reconcilia.
select is(
  array(select f from unnest(array['public.reclamar_avisos(text,integer,integer)',
                                   'public.registrar_intento(uuid,integer,boolean,text,uuid)',
                                   'public.crear_aviso(uuid,bigint,text,text,jsonb,text,text,text,text,text,text,uuid)',
                                   'public.liberar_reclamo_aviso(uuid,uuid)']) f
         where pg_temp.puede('qtpillo_worker', f) is distinct from true),
  array[]::text[], 'qtpillo_worker ejecuta las funciones del ciclo de avisos');
select is(
  array(select f from unnest(array['public.marcar_resultado(uuid,text,uuid)',
                                   'public.reclamar_aviso(uuid,text,integer,boolean)',
                                   'public.aviso_purgado(uuid)',
                                   'public.causa_visible_desde(text)']) f
         where pg_temp.puede('qtpillo_worker', f) is distinct from false),
  array[]::text[], 'y ninguna que el ciclo no use');
select is(
  array(select t from unnest(array['public.reportes','public.custodia_eventos','public.clasificaciones',
                                   'antifraude.scores','public.vehiculos_reporte','public.configuraciones',
                                   'public.avisos_salientes','public.avisos_intentos',
                                   'public.avisos_intervenciones_manuales']) t
         where not has_table_privilege('qtpillo_worker', t, 'SELECT')),
  array[]::text[], 'y lee las tablas que el ciclo consulta');
select public.crear_aviso('12700000-0000-4000-8000-0000000000a1', 5, 'QTP-2026-000127', 'aprobado',
         pg_temp.cuerpo('12700000-0000-4000-8000-0000000000c5'), repeat('b', 64), null, null, null,
         'mock', null, '12700000-0000-4000-8000-0000000000c5');
set local role qtpillo_worker;
select set_config('qtpillo.t127_reclamo_e',
  (select r ->> 'reclamo_id' from public.reclamar_avisos('w-1', 10, 120) r
    where r ->> 'aviso_id' = '12700000-0000-4000-8000-0000000000c5'), true);
select lives_ok($$select public.registrar_intento('12700000-0000-4000-8000-0000000000c5', null, false,
                    'firma_no_disponible', current_setting('qtpillo.t127_reclamo_e')::uuid)$$,
  'el worker registra con su reclamo el intento de un aviso sin firma');
reset role;

-- =============================================================================
-- 7. Envío manual: reclamo sin esperar el turno y la intervención que lo usa
-- =============================================================================
-- A (c1) espera su siguiente intento automático: por turno no se reclama, a mano sí.
set local role qtpillo_api;
select ok(public.reclamar_aviso('12700000-0000-4000-8000-0000000000c1', 'api', 120) is null,
  'por turno no se reclama un aviso que espera su siguiente intento');
select set_config('qtpillo.t127_manual',
  public.reclamar_aviso('12700000-0000-4000-8000-0000000000c1', 'api-manual', 120, true) ->> 'reclamo_id', true);
select ok(nullif(current_setting('qtpillo.t127_manual'), '') is not null,
  'el envio manual lo reclama sin esperar el turno');
select ok(public.reclamar_aviso('12700000-0000-4000-8000-0000000000c1', 'otra-api', 120, true) is null,
  'pero no pisa un reclamo vigente de otro proceso');
select ok(public.reclamar_aviso('12700000-0000-4000-8000-0000000000c2', 'api-manual', 120, true) is null,
  'ni reclama un aviso ya enviado');
reset role;
set local role qtpillo_worker;
select throws_ok($$select public.reclamar_aviso('12700000-0000-4000-8000-0000000000c1', 'w-1', 120, true)$$,
  '42501', null, 'el modo manual es solo de qtpillo_api');
reset role;
set local role qtpillo_api;
select throws_like($$select public.registrar_intervencion_manual('12700000-0000-4000-8000-0000000000c1', null, 'reintentar',
                       '12700000-0000-4000-8000-000000000002', 'validador', true, 200, null, null)$$,
  'aviso_sin_reclamo%', 'la API no registra una intervencion sin reclamo');
select throws_like($$select public.registrar_intervencion_manual('12700000-0000-4000-8000-0000000000c1', null, 'reintentar',
                       '12700000-0000-4000-8000-000000000002', 'validador', true, 200, null, null, gen_random_uuid())$$,
  'aviso_sin_reclamo%', 'ni con un reclamo que no es el vigente');
select lives_ok($$select public.registrar_intervencion_manual('12700000-0000-4000-8000-0000000000c1', null, 'reintentar',
                    '12700000-0000-4000-8000-000000000002', 'validador', true, 200, null, null,
                    current_setting('qtpillo.t127_manual')::uuid)$$,
  'con su reclamo la intervencion se registra');
reset role;
select ok((select resultado = 'enviado' and reclamo_id is null and reclamado_hasta is null
             from public.avisos_salientes where aviso_id = '12700000-0000-4000-8000-0000000000c1'),
  'y deja el aviso enviado con el reclamo liberado');

-- =============================================================================
-- 8. Liberar un reclamo sin registrar intento (entrega no intentada)
-- =============================================================================
select public.crear_aviso('12700000-0000-4000-8000-0000000000a1', 6, 'QTP-2026-000127', 'aprobado',
         pg_temp.cuerpo('12700000-0000-4000-8000-0000000000c6'), repeat('b', 64), 'c2ln', 'kid-127', repeat('d', 64),
         'mock', null, '12700000-0000-4000-8000-0000000000c6');
set local role qtpillo_api;
select set_config('qtpillo.t127_lib',
  public.reclamar_aviso('12700000-0000-4000-8000-0000000000c6', 'api', 120) ->> 'reclamo_id', true);
select ok(public.liberar_reclamo_aviso('12700000-0000-4000-8000-0000000000c6', gen_random_uuid()) is false,
  'un reclamo que no es el vigente no libera nada');
select ok(public.liberar_reclamo_aviso('12700000-0000-4000-8000-0000000000c6',
            current_setting('qtpillo.t127_lib')::uuid) is true,
  'el reclamo vigente se libera sin registrar intento');
reset role;
select ok((select reclamo_id is null and reclamado_hasta is null and intentos = 0 and resultado = 'pendiente'
             from public.avisos_salientes where aviso_id = '12700000-0000-4000-8000-0000000000c6'),
  'el aviso queda disponible, sin intento y pendiente');
set local role qtpillo_api;
select ok(public.reclamar_aviso('12700000-0000-4000-8000-0000000000c6', 'api-manual', 120, true) is not null,
  'y un envio manual inmediato lo reclama');
reset role;
select ok(pg_temp.puede('qtpillo_worker', 'public.liberar_reclamo_aviso(uuid,uuid)')
          and pg_temp.puede('qtpillo_api', 'public.liberar_reclamo_aviso(uuid,uuid)')
          and not pg_temp.puede('authenticated', 'public.liberar_reclamo_aviso(uuid,uuid)')
          and not pg_temp.puede('service_role', 'public.liberar_reclamo_aviso(uuid,uuid)'),
  'liberar_reclamo_aviso es de qtpillo_api y qtpillo_worker');

-- =============================================================================
-- 9. Clips: cuota de subida
-- =============================================================================
do $$
begin
  if not has_table_privilege('authenticated', 'storage.objects', 'INSERT') then
    execute 'grant insert on storage.objects to authenticated';
  end if;
end
$$;
set local role authenticated;
set local request.jwt.claims to '{"sub":"12700000-0000-4000-8000-000000000001","role":"authenticated"}';
select ok(public.storage_cuota_clips_disponible() is true, 'una carpeta sin clips en la hora tiene cuota');
select lives_ok($$
  insert into storage.objects (bucket_id, name, owner)
  select 'evidencias-clips-originales',
         '12700000-0000-4000-8000-000000000001/12700000-0000-4000-8000-0000000000b1/' || gen_random_uuid() || '.mp4',
         '12700000-0000-4000-8000-000000000001'
    from generate_series(1, 6)$$,
  'sube los 6 clips de la hora');
select ok(public.storage_cuota_clips_disponible() is false, 'con 6 clips en la hora la cuota se agota');
select throws_ok($$
  insert into storage.objects (bucket_id, name, owner)
  values ('evidencias-clips-originales',
          '12700000-0000-4000-8000-000000000001/12700000-0000-4000-8000-0000000000b1/12700000-0000-4000-8000-0000000000f7.webm', '12700000-0000-4000-8000-000000000001')$$,
  '42501', null, 'el septimo clip de la hora lo rechaza la politica');
reset role; set local request.jwt.claims to '';
set local role authenticated;
set local request.jwt.claims to '{"sub":"12700000-0000-4000-8000-000000000002","role":"authenticated"}';
select throws_ok($$
  insert into storage.objects (bucket_id, name, owner)
  values ('evidencias-clips-originales',
          '12700000-0000-4000-8000-000000000002/12700000-0000-4000-8000-0000000000b2/clip.mov',
          '12700000-0000-4000-8000-000000000002')$$,
  '42501', null, 'un nombre que no es <uuid>.(mp4|webm) lo rechaza la politica');
reset role; set local request.jwt.claims to '';
select ok((select with_check from pg_policies where schemaname = 'storage'
            and policyname = 'clips_insert_propia_carpeta') like '%storage_cuota_clips_disponible%',
  'clips_insert_propia_carpeta exige la cuota');

select * from finish();
rollback;

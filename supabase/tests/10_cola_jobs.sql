-- =============================================================================
-- QTPillo · test 10 · cola de analisis en tabla, jobs programados y retencion
-- Garantia: el worker opera la cola SOLO por funciones (tomar con SKIP LOCKED, latir,
-- reintentar con backoff, marcar incompleto, cancelar); tres fallos dejan el reporte en
-- error_analisis; un worker muerto se recupera por el job; los 9 jobs existen; y la
-- retencion borra binarios y campos de negocio pero NUNCA la cadena.
-- =============================================================================
begin;
-- Preparacion exclusiva de pruebas: postgres alojado no es superusuario.
-- Membresia y acceso a pgTAP se revierten con el ROLLBACK final.
grant qtpillo_worker, qtpillo_api to postgres;
grant usage on schema extensions to qtpillo_worker, qtpillo_api;
do $$
begin
  if exists (select 1 from pg_roles where rolname = 'qtpillo_simulador') then
    execute 'grant qtpillo_simulador to postgres';
    execute 'grant usage on schema extensions to qtpillo_simulador';
  end if;
end
$$;
select * from no_plan();

-- ── Los diez jobs, y ninguna cola externa ────────────────────────────────────
select hasnt_schema('pgmq', 'no hay esquema de mensajeria: la cola es public.analisis');
select is((select count(*)::int from cron.job
            where jobname in ('retencion_diaria','retencion_reconciliar',
                              'analisis_recuperar_colgados','ping_actividad',
                              'estadisticas_publicas_refrescar','retencion_eventos_uso',
                              'storage_huerfanos_purgar','mcp_oauth_purgar',
                              'auditoria_rechazos_purgar','neurocnt_recuperar_colgados')), 10,
  'los diez jobs estan programados');
select is((select count(*)::int from cron.job), 10, 'y no hay ningun otro');
select is((select schedule from cron.job where jobname = 'retencion_diaria'), '15 3 * * *',
  'retencion_diaria a las 03:15');
select is((select schedule from cron.job where jobname = 'retencion_reconciliar'), '*/10 * * * *',
  'retencion_reconciliar cada 10 minutos: cierra el ciclo asincrono del borrado');
select is((select schedule from cron.job where jobname = 'analisis_recuperar_colgados'), '*/5 * * * *',
  'analisis_recuperar_colgados cada 5 minutos');
select is((select schedule from cron.job where jobname = 'estadisticas_publicas_refrescar'), '7 * * * *',
  'estadisticas_publicas_refrescar cada hora, al minuto 7');
select ok(
  (select command like '%calcular_estadisticas_publicas()%' from cron.job where jobname = 'estadisticas_publicas_refrescar'),
  'y escribe la instantanea con calcular_estadisticas_publicas()');
select is((select schedule from cron.job where jobname = 'retencion_eventos_uso'), '45 3 * * *',
  'retencion_eventos_uso a las 03:45');
select ok(
  (select command like '%retencion_eventos_uso()%' from cron.job where jobname = 'retencion_eventos_uso'),
  'y borra los eventos de uso de mas de 90 dias con retencion_eventos_uso()');
select is((select schedule from cron.job where jobname = 'ping_actividad'), '0 */6 * * *',
  'ping_actividad cada 6 horas');
select ok(
  (select command like '%recuperar_analisis_colgados%' from cron.job where jobname = 'analisis_recuperar_colgados'),
  'el job de recuperacion llama a recuperar_analisis_colgados()');
select is((select count(*)::int from cron.job where jobname = 'retencion_diaria'), 1,
  'un solo job por nombre: la migracion hace unschedule antes de schedule (idempotencia)');

-- ── Escenario ───────────────────────────────────────────────────────────────
insert into auth.users (instance_id, id, aud, role, email, created_at, updated_at)
values ('00000000-0000-0000-0000-000000000000','10000000-0000-4000-8000-000000000001',
        'authenticated','authenticated','t10@qtpillo.test',now(),now())
on conflict (id) do nothing;

create or replace function pg_temp.nuevo_reporte(p_id uuid) returns void
language plpgsql as $$
begin
  insert into public.reportes (id, autor_id, ubicacion, aviso_legal_id, consentimiento_hash)
  values (p_id, '10000000-0000-4000-8000-000000000001',
    extensions.st_setsrid(extensions.st_makepoint(-75.5812, 6.2442), 4326)::extensions.geography,
    (select id from public.avisos_legales where vigente_hasta is null),
    (select sha256 from public.avisos_legales where vigente_hasta is null));
end $$;

-- Cualquier corrida pendiente ajena al test se aparta (independencia de seed.sql).
update public.analisis set disponible_en = now() + interval '1 day' where estado = 'pendiente';

select pg_temp.nuevo_reporte('10000000-0000-4000-8000-0000000000a1');
select pg_temp.nuevo_reporte('10000000-0000-4000-8000-0000000000a2');
select pg_temp.nuevo_reporte('10000000-0000-4000-8000-0000000000a3');
insert into public.analisis (id, reporte_id, version, prioridad) values
  ('10000000-0000-4000-8000-0000000000c1', '10000000-0000-4000-8000-0000000000a1', 1, 1),
  ('10000000-0000-4000-8000-0000000000c2', '10000000-0000-4000-8000-0000000000a2', 1, 2),
  ('10000000-0000-4000-8000-0000000000c3', '10000000-0000-4000-8000-0000000000a3', 1, 3);

-- ── tomar_analisis ──────────────────────────────────────────────────────────
set local role qtpillo_worker;
select throws_like($$select * from public.tomar_analisis('')$$, '%worker_id_requerido%',
  'tomar_analisis con worker_id vacio se rechaza');
select throws_like($$select * from public.tomar_analisis(null)$$, '%worker_id_requerido%',
  'y con null');
select is(
  (select analisis_id from public.tomar_analisis('w-test')),
  '10000000-0000-4000-8000-0000000000c1'::uuid,
  'tomar_analisis devuelve la corrida pendiente mas prioritaria');
reset role; set local request.jwt.claims to '';

select ok(
  (select estado = 'en_proceso' and worker_id = 'w-test' and intento = 1
      and tomado_en is not null and latido_en is not null and perfil_ejecucion_id is not null
     from public.analisis where id = '10000000-0000-4000-8000-0000000000c1'),
  'la corrida queda en_proceso, con worker_id, intento 1, tomado_en, latido_en y perfil');
select is(
  (select estado from public.reportes where id = '10000000-0000-4000-8000-0000000000a1'),
  'en_analisis'::public.estado_reporte, 'tomar arrastra el reporte a en_analisis');
select ok(
  exists (select 1 from public.custodia_eventos
           where reporte_id = '10000000-0000-4000-8000-0000000000a1' and accion = 'analisis_iniciado'),
  'tomar emite analisis_iniciado');

-- Las otras dos siguen tomables: la segunda llamada devuelve la siguiente, no la misma.
set local role qtpillo_worker;
select is(
  (select analisis_id from public.tomar_analisis('w-test-2')),
  '10000000-0000-4000-8000-0000000000c2'::uuid,
  'un segundo worker recibe la siguiente corrida, nunca la misma');
select is(
  (select analisis_id from public.tomar_analisis('w-test-3')),
  '10000000-0000-4000-8000-0000000000c3'::uuid, 'y el tercero, la tercera');
select is((select count(*)::int from public.tomar_analisis('w-test-4')), 0,
  'con la cola vacia tomar_analisis devuelve 0 filas, sin error');
reset role; set local request.jwt.claims to '';

-- ── latir_analisis ──────────────────────────────────────────────────────────
update public.analisis set latido_en = now() - interval '5 minutes'
 where id = '10000000-0000-4000-8000-0000000000c1';
set local role qtpillo_worker;
select lives_ok($$select public.latir_analisis('10000000-0000-4000-8000-0000000000c1')$$,
  'el worker late');
reset role; set local request.jwt.claims to '';
select ok(
  (select latido_en >= now() - interval '1 second' from public.analisis
    where id = '10000000-0000-4000-8000-0000000000c1'),
  'latir_analisis actualiza latido_en');

-- ── reintentar_analisis: backoff y conteo de intentos ───────────────────────
set local role qtpillo_worker;
select throws_like(
  $$select public.reintentar_analisis('10000000-0000-4000-8000-0000000000c1', 'Bad Code', 'x')$$,
  '%error_codigo_invalido%', 'el error_codigo debe ser snake_case');
select throws_like(
  $$select public.reintentar_analisis('10000000-0000-4000-8000-00000000dead', 'timeout_modelo', 'x')$$,
  '%analisis_inexistente%', 'reintentar una corrida inexistente falla');
select lives_ok(
  $$select public.reintentar_analisis('10000000-0000-4000-8000-0000000000c1', 'timeout_modelo', 'el detector no respondio')$$,
  'reintentar una corrida en_proceso');
select throws_like(
  $$select public.reintentar_analisis('10000000-0000-4000-8000-0000000000c1', 'timeout_modelo', 'x')$$,
  '%analisis_no_en_proceso%', 'solo se reintenta una corrida en_proceso');
reset role; set local request.jwt.claims to '';

select ok(
  (select estado = 'pendiente' and disponible_en > now() and intento = 1
      and error_codigo = 'timeout_modelo' and error_ultimo = 'el detector no respondio'
      and finalizado_en is null and tomado_en is null and latido_en is null
     from public.analisis where id = '10000000-0000-4000-8000-0000000000c1'),
  'vuelve a pendiente con disponible_en en el futuro, intento conservado y el diagnostico guardado');
select ok(
  (select disponible_en between now() + interval '110 seconds' and now() + interval '130 seconds'
     from public.analisis where id = '10000000-0000-4000-8000-0000000000c1'),
  'el backoff del primer fallo es 60 * 2^1 = 120 s');
select is(
  (select array_agg(accion::text order by secuencia) from public.custodia_eventos
    where reporte_id = '10000000-0000-4000-8000-0000000000a1'
      and accion in ('analisis_iniciado','analisis_fallido','analisis_reintentado')),
  array['analisis_iniciado','analisis_fallido','analisis_reintentado'],
  'la cadena registra iniciado, fallido y reintentado, en ese orden');
select ok(
  (select payload ->> 'error_codigo' = 'timeout_modelo' and not (payload ? 'resultado')
     from public.custodia_eventos
    where reporte_id = '10000000-0000-4000-8000-0000000000a1' and accion = 'analisis_fallido'),
  'analisis_fallido lleva el error_codigo y, al ser fallido (no incompleto), sin resultado');

-- Segundo y tercer fallo: agotados los intentos, el reporte queda en error_analisis.
update public.analisis set disponible_en = now() where id = '10000000-0000-4000-8000-0000000000c1';
set local role qtpillo_worker;
select is((select analisis_id from public.tomar_analisis('w-test')), '10000000-0000-4000-8000-0000000000c1'::uuid,
  'segundo intento: se vuelve a tomar la misma corrida (idempotencia por reporte_id, version)');
select public.reintentar_analisis('10000000-0000-4000-8000-0000000000c1', 'timeout_modelo', 'segundo fallo');
reset role; set local request.jwt.claims to '';
select ok(
  (select estado = 'pendiente' and intento = 2 from public.analisis where id = '10000000-0000-4000-8000-0000000000c1'),
  'tras el segundo fallo sigue pendiente con intento 2');
select is(
  (select estado from public.reportes where id = '10000000-0000-4000-8000-0000000000a1'),
  'en_analisis'::public.estado_reporte, 'y el reporte sigue en_analisis');

update public.analisis set disponible_en = now() where id = '10000000-0000-4000-8000-0000000000c1';
set local role qtpillo_worker;
select public.tomar_analisis('w-test');
select public.reintentar_analisis('10000000-0000-4000-8000-0000000000c1', 'timeout_modelo', 'tercer fallo');
reset role; set local request.jwt.claims to '';
select ok(
  (select estado = 'fallido' and intento = 3 and finalizado_en is not null
     from public.analisis where id = '10000000-0000-4000-8000-0000000000c1'),
  'tras el tercer fallo la corrida queda fallida (cola de mensajes muertos en la propia tabla)');
select is(
  (select estado from public.reportes where id = '10000000-0000-4000-8000-0000000000a1'),
  'error_analisis'::public.estado_reporte,
  'agotados los intentos el reporte pasa a error_analisis: espera una persona (devolver)');
select throws_ok(
  $$update public.analisis set intento = 4 where id = '10000000-0000-4000-8000-0000000000c1'$$,
  '23514', null, 'intento nunca supera max_intentos');

-- ── marcar_analisis_incompleto ──────────────────────────────────────────────
set local role qtpillo_worker;
select lives_ok(
  $$select public.marcar_analisis_incompleto('10000000-0000-4000-8000-0000000000c2',
      'senal_bloqueante_no_calculable', 'detector de IA no disponible')$$,
  'una corrida que no pudo medir una senal bloqueante se marca incompleta');
reset role; set local request.jwt.claims to '';
select ok(
  exists (select 1 from public.custodia_eventos
           where reporte_id = '10000000-0000-4000-8000-0000000000a2' and accion = 'analisis_fallido'
             and payload ->> 'resultado' = 'incompleto'
             and payload ->> 'error_codigo' = 'senal_bloqueante_no_calculable'),
  'emite analisis_fallido con resultado = incompleto: la telemetria distingue «se cayo» de «no pudo medir»');
select ok(
  (select estado = 'pendiente' and error_codigo = 'senal_bloqueante_no_calculable' and intento = 1
     from public.analisis where id = '10000000-0000-4000-8000-0000000000c2'),
  'y vuelve a pendiente con backoff, como un fallo normal');

-- ── recuperar_analisis_colgados ─────────────────────────────────────────────
-- c3 esta en_proceso; se simula un worker muerto envejeciendo todos sus signos de vida.
update public.analisis
   set latido_en = now() - interval '1 minute', tomado_en = now() - interval '1 minute',
       iniciado_en = now() - interval '1 minute'
 where id = '10000000-0000-4000-8000-0000000000c3';
select is(public.recuperar_analisis_colgados(interval '10 minutes'), 0,
  'con 10 minutos de tolerancia una corrida de hace 1 minuto no se toca');
select is(public.recuperar_analisis_colgados(interval '0 seconds'), 1,
  'con tolerancia cero se recupera la corrida sin latido');
select ok(
  (select estado = 'pendiente' and error_codigo = 'worker_sin_latido' and intento = 1
     from public.analisis where id = '10000000-0000-4000-8000-0000000000c3'),
  'la corrida vuelve a pendiente con el codigo worker_sin_latido');
select is(public.recuperar_analisis_colgados(interval '0 seconds'), 0,
  'una segunda pasada no encuentra nada');

-- ── cancelar_analisis ───────────────────────────────────────────────────────
set local role qtpillo_worker;
select lives_ok($$select public.cancelar_analisis('10000000-0000-4000-8000-0000000000c2')$$,
  'una corrida pendiente se cancela');
select lives_ok($$select public.cancelar_analisis('10000000-0000-4000-8000-0000000000c1')$$,
  'una corrida fallida tambien');
select lives_ok($$select public.cancelar_analisis('10000000-0000-4000-8000-0000000000c2')$$,
  'cancelar dos veces es idempotente (mismo estado, sin transicion)');
select throws_like($$select public.cancelar_analisis('10000000-0000-4000-8000-00000000dead')$$,
  '%analisis_inexistente%', 'cancelar una corrida inexistente falla');
reset role; set local request.jwt.claims to '';
select throws_like(
  $$update public.analisis set estado = 'pendiente' where id = '10000000-0000-4000-8000-0000000000c2'$$,
  '%transicion_no_permitida%', 'cancelado es terminal: no vuelve a la cola');
-- La recuperada quedo con backoff; una vez vence, es la unica tomable.
update public.analisis set disponible_en = now() where id = '10000000-0000-4000-8000-0000000000c3';
set local role qtpillo_worker;
select is((select analisis_id from public.tomar_analisis('w-test')), '10000000-0000-4000-8000-0000000000c3'::uuid,
  'la unica corrida tomable que queda es la recuperada (c3)');
reset role; set local request.jwt.claims to '';
select is(
  (select count(*)::int from public.analisis
    where id in ('10000000-0000-4000-8000-0000000000c1','10000000-0000-4000-8000-0000000000c2')
      and estado = 'cancelado'), 2,
  'las dos canceladas ya no son pendientes: ningun worker las volvera a tomar');

-- ── Retencion: borra binarios y campos de negocio, NUNCA la cadena ──────────
-- Un segundo autor, para que pii_perfil pueda anonimizarlo sin depender de los reportes anteriores.
insert into auth.users (instance_id, id, aud, role, email, created_at, updated_at)
values ('00000000-0000-0000-0000-000000000000','10000000-0000-4000-8000-000000000002',
        'authenticated','authenticated','t10b@qtpillo.test',now(),now())
on conflict (id) do nothing;
insert into public.reportes (id, autor_id, ubicacion, aviso_legal_id, consentimiento_hash, descripcion_ciudadano)
values ('10000000-0000-4000-8000-0000000000a4', '10000000-0000-4000-8000-000000000002',
        extensions.st_setsrid(extensions.st_makepoint(-75.5812, 6.2442), 4326)::extensions.geography,
        (select id from public.avisos_legales where vigente_hasta is null),
        (select sha256 from public.avisos_legales where vigente_hasta is null),
        'Descripcion con datos que deben desaparecer al purgar.');
insert into public.evidencias (id, reporte_id, tipo, orden, bucket, ruta_storage, mime,
                               tamano_bytes, sha256_servidor)
values ('10000000-0000-4000-8000-0000000000e4', '10000000-0000-4000-8000-0000000000a4',
        'original', 1, 'evidencias-originales',
        '10000000-0000-4000-8000-000000000002/10000000-0000-4000-8000-0000000000a4/10000000-0000-4000-8000-0000000000e4.jpg',
        'image/jpeg', 500000, repeat('ab', 32));
insert into public.contexto_reporte (reporte_id, barrio) values ('10000000-0000-4000-8000-0000000000a4', 'El Poblado');
select public.emitir_custodia('10000000-0000-4000-8000-0000000000a4', 'reporte_creado',
  'sistema', null, 'reporte', '10000000-0000-4000-8000-0000000000a4', '{}'::jsonb);
update public.perfiles set alias = 'alias_a_borrar' where id = '10000000-0000-4000-8000-000000000002';

-- Se envejece el expediente 400 dias para que la retencion lo alcance.
update public.reportes set estado = 'en_analisis' where id = '10000000-0000-4000-8000-0000000000a4';
update public.reportes set estado = 'descartado'  where id = '10000000-0000-4000-8000-0000000000a4';
update public.reportes
   set decision_final_en = now() - interval '400 days', estado_cambiado_en = now() - interval '400 days'
 where id = '10000000-0000-4000-8000-0000000000a4';

select lives_ok($$select public.ejecutar_retencion(true)$$,
  'ejecutar_retencion(p_simular := true) corre sin red');

select ok(
  exists (select 1 from public.custodia_eventos
           where reporte_id = '10000000-0000-4000-8000-0000000000a4' and accion = 'retencion_solicitada'
             and payload ->> 'sha256' = repeat('ab', 32) and payload ? 'politica_id'),
  'se emite retencion_solicitada con el sha256 (el hash SOBREVIVE al archivo) y la politica que lo ordeno');
select is(
  (select estado from public.reportes where id = '10000000-0000-4000-8000-0000000000a4'),
  'purgado'::public.estado_reporte, 'el reporte pasa a purgado');
select ok(
  exists (select 1 from public.custodia_eventos
           where reporte_id = '10000000-0000-4000-8000-0000000000a4'
             and accion = 'retencion_datos_anonimizados' and objeto_tipo = 'politica_retencion'
             and payload ->> 'politica' = 'expediente'),
  'antes de purgar se emite retencion_datos_anonimizados citando la politica y los campos');
select ok(
  (select (payload -> 'campos') ? 'descripcion_ciudadano' from public.custodia_eventos
    where reporte_id = '10000000-0000-4000-8000-0000000000a4' and accion = 'retencion_datos_anonimizados'),
  'el evento enumera QUE se anonimizo');
select ok(
  (select descripcion_ciudadano is null and purgado_en is not null from public.reportes
    where id = '10000000-0000-4000-8000-0000000000a4'),
  'la descripcion se anula y queda constancia de CUANDO se purgo');
select is(
  (select count(*)::int from public.contexto_reporte where reporte_id = '10000000-0000-4000-8000-0000000000a4'), 0,
  'el contexto derivado se borra entero');
select is(
  (select count(*)::int from public.evidencias where id = '10000000-0000-4000-8000-0000000000e4'), 1,
  'la fila de la evidencia permanece con su sha256; lo que se borra es el objeto de Storage');
select ok(
  (select alias is null and anonimizado_en is not null from public.perfiles
    where id = '10000000-0000-4000-8000-000000000002'),
  'pii_perfil anula el alias del autor con todos sus reportes cerrados y sella anonimizado_en');

-- LA prueba de que la retencion no destruye la prueba.
select ok(
  (select integra from public.verificar_cadena('10000000-0000-4000-8000-0000000000a4')),
  'DESPUES de purgar, verificar_cadena sigue devolviendo integra = true');
select ok(
  (select count(*) from public.custodia_eventos where reporte_id = '10000000-0000-4000-8000-0000000000a4') >= 4,
  'y los eventos siguen ahi (creado, 2 cambios de estado, retencion, purgado)');
select ok(
  (select bool_and(integra) from public.reportes r
    cross join lateral public.verificar_cadena(r.id) v
   where r.autor_id in ('10000000-0000-4000-8000-000000000001','10000000-0000-4000-8000-000000000002')),
  'todas las cadenas del test siguen integras tras la retencion');

-- Anonimizacion del log de auditoria.
insert into public.auditoria_log (ocurrido_en, actor_tipo, accion, ip, user_agent)
values (now() - interval '120 days', 'ciudadano', 'test.viejo', '10.0.0.1', 'agente/1.0');
select lives_ok($$select public.ejecutar_retencion(true)$$,
  'la retencion anonimiza auditoria_log sin chocar con su trigger append-only');
select ok(
  (select ip is null and user_agent is null from public.auditoria_log where accion = 'test.viejo'),
  'a los 90 dias se vacian ip y user_agent, y la fila sigue existiendo');
select throws_like(
  $$update public.auditoria_log set accion = 'test.editado' where accion = 'test.viejo'$$,
  '%mutacion_prohibida%', 'auditoria_log es append-only: solo la retencion la toca');

-- La excepcion del append-only es ANULAR ip y user_agent, no reescribirlas: si se
-- pudiera poner otro valor, el log dejaria de ser prueba de quien hizo que.
insert into public.auditoria_log (ocurrido_en, actor_tipo, accion, ip, user_agent)
values (now(), 'ciudadano', 'test.reciente', '10.0.0.9', 'agente/2.0');
select throws_like(
  $$update public.auditoria_log set ip = '10.0.0.8' where accion = 'test.reciente'$$,
  '%ip solo puede anularse%',
  'ip no se puede reescribir con otro valor: la unica mutacion es ponerla a null');
select throws_like(
  $$update public.auditoria_log set user_agent = 'otro/1.0' where accion = 'test.reciente'$$,
  '%user_agent solo puede anularse%',
  'user_agent tampoco se reescribe');
select lives_ok(
  $$update public.auditoria_log set ip = null, user_agent = null where accion = 'test.reciente'$$,
  'anular ip y user_agent SI se permite: es lo que hace la retencion a los 90 dias');
-- El borrado a los 365 dias lo hace ejecutar_retencion() como owner. Este test corre
-- como owner, asi que comprueba las dos caras: el camino de la retencion funciona, y
-- el de un rol de aplicacion no. Sin la primera, el trigger impediria la retencion que
-- su propio mensaje anuncia, y no se sabria hasta el primer año de operacion.
insert into public.auditoria_log (ocurrido_en, actor_tipo, accion)
values (now() - interval '400 days', 'sistema', 'test.anciano');
select lives_ok(
  $$select public.ejecutar_retencion(true)$$,
  'la retencion borra las entradas de mas de 365 dias sin chocar con el append-only');
select is(
  (select count(*)::int from public.auditoria_log where accion = 'test.anciano'), 0,
  'la entrada de mas de 365 dias desaparece: es la unica forma de borrar auditoria');

set local role qtpillo_worker;
select throws_like(
  $$delete from public.auditoria_log where accion = 'test.reciente'$$,
  '%',
  'un rol de aplicacion no puede borrar auditoria (ni por privilegio ni por trigger)');
reset role;

-- E9 · auditoria_log: ningun rol de aplicacion la modifica, borra ni vacia. La negacion es
-- de privilegio (REVOKE, 42501), anterior a RLS y al trigger append-only.
set local request.jwt.claims to '';

select is(
  (select string_agg(r.rol || ':' || p.priv, ',' order by r.rol, p.priv)
     from unnest(array['anon','authenticated','qtpillo_api','qtpillo_simulador','qtpillo_worker']) as r(rol)
    cross join unnest(array['DELETE','TRUNCATE','UPDATE']) as p(priv)
    where to_regrole(r.rol) is null
       or has_table_privilege(r.rol, 'public.auditoria_log', p.priv)), null,
  'ningun rol de aplicacion (anon, authenticated, qtpillo_api, qtpillo_simulador, qtpillo_worker) tiene UPDATE, DELETE ni TRUNCATE sobre auditoria_log');

set local role anon;
select throws_ok($$update public.auditoria_log set accion = 'x' where accion = 'test.reciente'$$, '42501', null, 'anon: UPDATE sobre auditoria_log 42501');
select throws_ok($$delete from public.auditoria_log where accion = 'test.reciente'$$, '42501', null, 'anon: DELETE sobre auditoria_log 42501');
select throws_ok($$truncate public.auditoria_log$$, '42501', null, 'anon: TRUNCATE sobre auditoria_log 42501');
reset role;

set local role authenticated;
set local request.jwt.claims to '{"sub":"10000000-0000-4000-8000-000000000002","role":"authenticated"}';
select throws_ok($$update public.auditoria_log set accion = 'x' where accion = 'test.reciente'$$, '42501', null, 'authenticated: UPDATE sobre auditoria_log 42501');
select throws_ok($$delete from public.auditoria_log where accion = 'test.reciente'$$, '42501', null, 'authenticated: DELETE sobre auditoria_log 42501');
select throws_ok($$truncate public.auditoria_log$$, '42501', null, 'authenticated: TRUNCATE sobre auditoria_log 42501');
reset role; set local request.jwt.claims to '';

set local role qtpillo_worker;
select throws_ok($$update public.auditoria_log set accion = 'x' where accion = 'test.reciente'$$, '42501', null, 'qtpillo_worker: UPDATE sobre auditoria_log 42501');
select throws_ok($$delete from public.auditoria_log where accion = 'test.reciente'$$, '42501', null, 'qtpillo_worker: DELETE sobre auditoria_log 42501');
select throws_ok($$truncate public.auditoria_log$$, '42501', null, 'qtpillo_worker: TRUNCATE sobre auditoria_log 42501');
reset role;

set local role qtpillo_api;
select throws_ok($$update public.auditoria_log set accion = 'x' where accion = 'test.reciente'$$, '42501', null, 'qtpillo_api: UPDATE sobre auditoria_log 42501');
select throws_ok($$delete from public.auditoria_log where accion = 'test.reciente'$$, '42501', null, 'qtpillo_api: DELETE sobre auditoria_log 42501');
select throws_ok($$truncate public.auditoria_log$$, '42501', null, 'qtpillo_api: TRUNCATE sobre auditoria_log 42501');
reset role;

set local role qtpillo_simulador;
select throws_ok($$update public.auditoria_log set accion = 'x' where accion = 'test.reciente'$$, '42501', null, 'qtpillo_simulador: UPDATE sobre auditoria_log 42501');
select throws_ok($$delete from public.auditoria_log where accion = 'test.reciente'$$, '42501', null, 'qtpillo_simulador: DELETE sobre auditoria_log 42501');
select throws_ok($$truncate public.auditoria_log$$, '42501', null, 'qtpillo_simulador: TRUNCATE sobre auditoria_log 42501');
reset role;

select is((select count(*)::int from public.auditoria_log where accion = 'test.reciente'), 1,
  'tras los intentos la entrada de auditoria sigue ahi, sin cambios');

select * from finish();
rollback;

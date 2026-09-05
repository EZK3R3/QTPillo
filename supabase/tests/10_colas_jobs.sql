-- =============================================================================
-- QTPillo · test 10 · colas, jobs programados y retención
-- Cubre C07-E2, C13-E1, C13-E2, C13-E3 · valida el lote 08
-- =============================================================================
begin;
select * from no_plan();

-- ── C13-E3: las tres colas y los cuatro jobs ────────────────────────────────
select ok(exists (select 1 from pgmq.list_queues() q where q.queue_name='analisis'),  'cola analisis');
select ok(exists (select 1 from pgmq.list_queues() q where q.queue_name='sellos'),    'cola sellos');
select ok(exists (select 1 from pgmq.list_queues() q where q.queue_name='retencion'), 'cola retencion');

select is((select count(*)::int from cron.job
            where jobname in ('retencion_diaria','retencion_reconciliar',
                              'sellos_pendientes','ping_actividad')), 4,
  'los cuatro jobs estan programados (C13-E3)');
select is((select schedule from cron.job where jobname='retencion_diaria'), '15 3 * * *',
  'retencion_diaria a las 03:15');
select is((select schedule from cron.job where jobname='retencion_reconciliar'), '*/10 * * * *',
  'retencion_reconciliar cada 10 minutos: cierra el ciclo asincrono del borrado');
select is((select schedule from cron.job where jobname='sellos_pendientes'), '*/30 * * * *',
  'sellos_pendientes cada 30 minutos (C07-E2)');
select is((select schedule from cron.job where jobname='ping_actividad'), '0 */6 * * *',
  'ping_actividad cada 6 horas');

-- Idempotencia del registro de jobs: reaplicar no duplica.
select is((select count(*)::int from cron.job where jobname='retencion_diaria'), 1,
  'un solo job por nombre: la migracion hace unschedule antes de schedule');

-- ── Escenario de retención ──────────────────────────────────────────────────
insert into auth.users (instance_id, id, aud, role, email, created_at, updated_at)
values ('00000000-0000-0000-0000-000000000000','93000000-0000-4000-8000-000000000001',
        'authenticated','authenticated','t10@qtpillo.test',now(),now())
on conflict (id) do nothing;

insert into public.reportes (id, autor_id, ubicacion, aviso_legal_id, consentimiento_hash,
                             descripcion_ciudadano)
values ('93000000-0000-4000-8000-0000000000aa','93000000-0000-4000-8000-000000000001',
        extensions.st_setsrid(extensions.st_makepoint(-75.5812, 6.2442), 4326)::extensions.geography,
        (select id from public.avisos_legales where vigente_hasta is null),
        (select sha256 from public.avisos_legales where vigente_hasta is null),
        'Descripcion con datos que deben desaparecer al purgar.');

insert into public.evidencias (id, reporte_id, tipo, orden, bucket, ruta_storage, mime,
                               tamano_bytes, sha256_servidor)
values ('93000000-0000-4000-8000-0000000000e1','93000000-0000-4000-8000-0000000000aa',
        'original',1,'evidencias-originales',
        '93000000-0000-4000-8000-000000000001/93000000-0000-4000-8000-0000000000aa/93000000-0000-4000-8000-0000000000e1.jpg',
        'image/jpeg',500000, repeat('ab',32));

select public.emitir_custodia('93000000-0000-4000-8000-0000000000aa','reporte_creado',
  'sistema',null,'reporte','93000000-0000-4000-8000-0000000000aa','{}'::jsonb);

-- Se envejece el expediente 400 días para que la retención lo alcance.
update public.reportes
   set estado = 'en_analisis' where id = '93000000-0000-4000-8000-0000000000aa';
update public.reportes
   set estado = 'descartado' where id = '93000000-0000-4000-8000-0000000000aa';
update public.reportes
   set decision_final_en = now() - interval '400 days',
       estado_cambiado_en = now() - interval '400 days'
 where id = '93000000-0000-4000-8000-0000000000aa';

-- C13-E1: con p_simular NO se llama a pg_net, lo que hace la funcion testeable sin red.
select lives_ok(
  $$select public.ejecutar_retencion(true)$$,
  'ejecutar_retencion(p_simular := true) corre sin red (C13-E1)');

select ok(
  exists (select 1 from public.custodia_eventos
           where reporte_id='93000000-0000-4000-8000-0000000000aa'
             and accion='retencion_solicitada'),
  'a los 400 dias se emite retencion_solicitada sobre la evidencia original');

select ok(
  (select payload ? 'sha256' from public.custodia_eventos
    where reporte_id='93000000-0000-4000-8000-0000000000aa'
      and accion='retencion_solicitada' limit 1),
  'el evento lleva el sha256: el HASH SOBREVIVE al archivo, que es lo que permite seguir '
  'verificando el expediente despues de la purga');

select ok(
  (select payload ? 'politica_id' from public.custodia_eventos
    where reporte_id='93000000-0000-4000-8000-0000000000aa'
      and accion='retencion_solicitada' limit 1),
  'y la politica que lo ordeno: L06 exige poder demostrar bajo QUE regla se borro');

-- C13-E2: el expediente queda purgado y sin datos identificables.
select is(
  (select estado from public.reportes where id='93000000-0000-4000-8000-0000000000aa'),
  'purgado'::public.estado_reporte, 'el reporte pasa a purgado (C13-E2)');
select ok(
  (select descripcion_ciudadano is null from public.reportes
    where id='93000000-0000-4000-8000-0000000000aa'),
  'la descripcion del ciudadano se anula');
select ok(
  (select purgado_en is not null from public.reportes
    where id='93000000-0000-4000-8000-0000000000aa'),
  'queda constancia de CUANDO se purgo: L06 no pide solo borrar, pide dejar rastro del borrado');
select is(
  (select count(*)::int from public.contexto_reporte
    where reporte_id='93000000-0000-4000-8000-0000000000aa'), 0,
  'el contexto derivado se borra entero');

-- LA prueba de que la retención no destruye la prueba.
select ok(
  (select integra from public.verificar_cadena('93000000-0000-4000-8000-0000000000aa')),
  'DESPUES de purgar, verificar_cadena sigue devolviendo integra = true: la retencion borra '
  'binarios y campos de negocio, NUNCA eventos (C13-E1)');

select ok(
  (select count(*) from public.custodia_eventos
    where reporte_id='93000000-0000-4000-8000-0000000000aa') >= 2,
  'y los eventos de custodia siguen ahi: ni la retencion los borra');

-- La fila de la evidencia tampoco se borra: solo su binario.
select is(
  (select count(*)::int from public.evidencias
    where id='93000000-0000-4000-8000-0000000000e1'), 1,
  'la fila de la evidencia permanece con su sha256; lo que se borra es el objeto de Storage');

-- ── Anonimización del log de auditoría ──────────────────────────────────────
insert into public.auditoria_log (ocurrido_en, actor_tipo, accion, ip, user_agent)
values (now() - interval '120 days', 'ciudadano', 'test.viejo', '10.0.0.1', 'agente/1.0');

select public.ejecutar_retencion(true);

select ok(
  (select ip is null and user_agent is null from public.auditoria_log
    where accion='test.viejo'),
  'a los 90 dias se vacian ip y user_agent, y la fila sigue existiendo con su accion y su actor');

select * from finish();
rollback;

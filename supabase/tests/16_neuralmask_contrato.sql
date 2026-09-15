-- =============================================================================
-- QTPillo · test 16 · contrato NeuralMask: persistencia y privacidad
-- CA-neuralmask-contrato-persistencia-y-privacidad · valida la migración
-- 20260909000100 (acceso ramificado, guards, idempotencia, reconciliación,
-- retención con defaults del CA).
-- Patrón de roles: 07_rls_roles.sql (set local role + request.jwt.claims).
-- =============================================================================
begin;
select * from no_plan();

-- ── Identidades: autor (ciudadano), validador, administrador ────────────────
insert into auth.users (instance_id, id, aud, role, email, created_at, updated_at)
values
 ('00000000-0000-0000-0000-000000000000','98000000-0000-4000-8000-000000000001','authenticated','authenticated','nm_autor@t16.test',now(),now()),
 ('00000000-0000-0000-0000-000000000000','98000000-0000-4000-8000-000000000002','authenticated','authenticated','nm_autor_dos@t16.test',now(),now()),
 ('00000000-0000-0000-0000-000000000000','98000000-0000-4000-8000-000000000003','authenticated','authenticated','nm_val@t16.test',now(),now()),
 ('00000000-0000-0000-0000-000000000000','98000000-0000-4000-8000-000000000004','authenticated','authenticated','nm_admin@t16.test',now(),now())
on conflict (id) do nothing;

update public.perfiles set rol = 'validador'    where id = '98000000-0000-4000-8000-000000000003';
update public.perfiles set rol = 'administrador' where id = '98000000-0000-4000-8000-000000000004';

insert into public.reportes (id, autor_id, ubicacion, aviso_legal_id, consentimiento_hash)
values ('98000000-0000-4000-8000-0000000000aa','98000000-0000-4000-8000-000000000001',
        extensions.st_setsrid(extensions.st_makepoint(-75.5812, 6.2442), 4326)::extensions.geography,
        (select id from public.avisos_legales where vigente_hasta is null),
        (select sha256 from public.avisos_legales where vigente_hasta is null));

insert into public.evidencias (id, reporte_id, tipo, orden, bucket, ruta_storage, mime,
                               tamano_bytes, sha256_servidor, hash_cliente)
values ('98000000-0000-4000-8000-0000000000e1','98000000-0000-4000-8000-0000000000aa',
        'original', 1, 'evidencias-originales',
        '98000000-0000-4000-8000-000000000001/98000000-0000-4000-8000-0000000000aa/98000000-0000-4000-8000-0000000000e1.jpg',
        'image/jpeg', 500000, repeat('ab', 32), repeat('ab', 32));

insert into public.evidencias (id, reporte_id, tipo, orden, bucket, ruta_storage, mime,
                               tamano_bytes, sha256_servidor, derivada_de, modelo_id,
                               regiones_redactadas, detecciones)
values ('98000000-0000-4000-8000-0000000000e2','98000000-0000-4000-8000-0000000000aa',
        'redactada', 1, 'evidencias-derivadas',
        '98000000-0000-4000-8000-000000000001/98000000-0000-4000-8000-0000000000aa/98000000-0000-4000-8000-0000000000e2_redactada.webp',
        'image/webp', 400000, repeat('cd', 32), '98000000-0000-4000-8000-0000000000e1',
        (select id from public.modelos_ia where clave='redaccion-egoblur-gen2'),
        '[{"tipo":"rostro","bbox":[0.05,0.05,0.2,0.25]}]'::jsonb,
        '[{"clase":"rostro","bbox":[0.05,0.05,0.2,0.25],"confianza":0.98}]'::jsonb);

-- ── Acceso: originales solo-A con motivo; resto denegado ────────────────────
set local role authenticated;
set local request.jwt.claims to '{"sub":"98000000-0000-4000-8000-000000000001","role":"authenticated"}';
select throws_like(
  $$select * from public.registrar_acceso_evidencia('98000000-0000-4000-8000-0000000000e1', null)$$,
  '%acceso_denegado%',
  'el autor no obtiene el original propio por este camino');
reset role;

set local role authenticated;
set local request.jwt.claims to '{"sub":"98000000-0000-4000-8000-000000000003","role":"authenticated"}';
select throws_like(
  $$select * from public.registrar_acceso_evidencia('98000000-0000-4000-8000-0000000000e1', 'peritaje_judicial')$$,
  '%acceso_denegado%',
  'el validador no abre originales, ni con motivo codificado: es un acceso de administracion');
reset role;

set local role authenticated;
set local request.jwt.claims to '{"sub":"98000000-0000-4000-8000-000000000004","role":"authenticated"}';
select throws_like(
  $$select * from public.registrar_acceso_evidencia('98000000-0000-4000-8000-0000000000e1', null)$$,
  '%motivo_no_codificado%',
  'admin sin motivo -> motivo_no_codificado');
select throws_like(
  $$select * from public.registrar_acceso_evidencia('98000000-0000-4000-8000-0000000000e1', 'consulta')$$,
  '%motivo_no_codificado%',
  'admin con motivo libre -> motivo_no_codificado');
select lives_ok(
  $$select * from public.registrar_acceso_evidencia('98000000-0000-4000-8000-0000000000e1', 'peritaje_judicial')$$,
  'admin con motivo codificado obtiene el original');
select is(
  (select ttl_segundos from public.registrar_acceso_evidencia('98000000-0000-4000-8000-0000000000e1', 'auditoria_custodia')),
  60, 'el original se sirve con TTL 60');
select ok(
  (select payload ? 'motivo_codigo' from public.custodia_eventos
    where reporte_id = '98000000-0000-4000-8000-0000000000aa' and accion = 'evidencia_accedida'
    order by secuencia desc limit 1),
  'el evento del original lleva motivo_codigo en cadena');
select ok(
  (select count(*)::int from public.auditoria_log
    where accion = 'evidencia.url_firmada'
      and objeto_id = '98000000-0000-4000-8000-0000000000e1') >= 1,
  'el acceso al original deja fila en auditoria_log');
reset role;

-- ── Acceso: derivadas con matriz ordinaria, SIN motivo ──────────────────────
set local role authenticated;
set local request.jwt.claims to '{"sub":"98000000-0000-4000-8000-000000000001","role":"authenticated"}';
select lives_ok(
  $$select * from public.registrar_acceso_evidencia('98000000-0000-4000-8000-0000000000e2')$$,
  'el autor obtiene su derivada SIN motivo (default NULL)');
select is(
  (select ttl_segundos from public.registrar_acceso_evidencia('98000000-0000-4000-8000-0000000000e2')),
  300, 'la derivada se sirve con TTL 300');
select ok(
  (select not (payload ? 'motivo_codigo') from public.custodia_eventos
    where reporte_id = '98000000-0000-4000-8000-0000000000aa' and accion = 'evidencia_accedida'
      and payload ->> 'evidencia_id' = '98000000-0000-4000-8000-0000000000e2'
    order by secuencia desc limit 1),
  'el evento de la derivada NO lleva motivo_codigo');
reset role;

set local role anon;
select throws_ok(
  $$select * from public.registrar_acceso_evidencia('98000000-0000-4000-8000-0000000000e2')$$,
  null, 'anon no ejecuta el acceso (sin EXECUTE)');
reset role;

-- ── Guards: derivada sin vinculo/modelo/regiones se rechaza ─────────────────
select throws_ok(
  $$insert into public.evidencias (reporte_id, tipo, orden, bucket, ruta_storage, mime,
      tamano_bytes, sha256_servidor)
    values ('98000000-0000-4000-8000-0000000000aa','redactada',2,'evidencias-derivadas',
      '98000000-0000-4000-8000-000000000001/98000000-0000-4000-8000-0000000000aa/98000000-0000-4000-8000-0000000000e9_redactada.webp',
      'image/webp',1000,repeat('ee',32))$$,
  null, 'redactada sin derivada_de/modelo_id/regiones se rechaza');
select throws_ok(
  $$insert into public.evidencias (reporte_id, tipo, orden, bucket, ruta_storage, mime,
      tamano_bytes, sha256_servidor, derivada_de, modelo_id, regiones_redactadas)
    values ('98000000-0000-4000-8000-0000000000aa','redactada',2,'evidencias-derivadas',
      '98000000-0000-4000-8000-000000000001/98000000-0000-4000-8000-0000000000aa/98000000-0000-4000-8000-0000000000e9_redactada.webp',
      'image/webp',1000,repeat('ee',32),'98000000-0000-4000-8000-0000000000e1',
      (select id from public.modelos_ia where clave='redaccion-egoblur-gen2'),
      '[{"tipo":"cabeza","bbox":[0,0,0.1,0.1]}]'::jsonb)$$,
  null, 'region con tipo cabeza se rechaza (schema cerrado rostro|placa)');
select throws_ok(
  $$update public.evidencias set sha256_servidor = repeat('ff', 32)
     where id = '98000000-0000-4000-8000-0000000000e2'$$,
  null, 'la derivada no se sobrescribe con bytes distintos (write-once)');
select throws_ok(
  $$insert into public.evidencias (id, reporte_id, tipo, orden, bucket, ruta_storage, mime,
      tamano_bytes, sha256_servidor, derivada_de, modelo_id, regiones_redactadas)
    values ('98000000-0000-4000-8000-0000000000e3','98000000-0000-4000-8000-0000000000aa',
      'redactada',2,'evidencias-derivadas',
      '98000000-0000-4000-8000-000000000001/98000000-0000-4000-8000-0000000000aa/98000000-0000-4000-8000-0000000000e3_redactada.webp',
      'image/webp',400001,repeat('cd',32),'98000000-0000-4000-8000-0000000000e1',
      (select id from public.modelos_ia where clave='redaccion-egoblur-gen2'),
      '[]'::jsonb)$$,
  null, 'segunda redactada del mismo (original, modelo) se rechaza (idempotencia)');

-- ── Reconciliacion: sin objeto Storage no hay derivada valida ───────────────
select is(
  (select public.neuralmask_derivada_valida('98000000-0000-4000-8000-0000000000e1',
     (select id from public.modelos_ia where clave='redaccion-egoblur-gen2'))),
  null,
  'sin objeto Storage reconciliado el helper retorna NULL (no exito descoordinado)');
select is(
  (select public.neuralmask_derivada_valida(gen_random_uuid(),
     (select id from public.modelos_ia where clave='redaccion-egoblur-gen2'))),
  null, 'original inexistente -> NULL');

-- ── Retencion: 6 defaults del CA + cadena intacta tras purga simulada ───────
select is((select dias from public.politicas_retencion where clave='evidencia_original'), 90,
  'original a 90 dias/borrar_objeto');
select is((select dias from public.politicas_retencion where clave='expediente'), 365,
  'expediente a 365 dias/purgar_reporte');
select is((select dias from public.politicas_retencion where clave='pii_perfil'), 30,
  'alias a 30 dias/anonimizar');
select is((select dias from public.politicas_retencion where clave='auditoria_ip_ua_anonimizar'), 90,
  'auditoria anonimizar a 90 dias');
select is((select dias from public.politicas_retencion where clave='auditoria_ip_ua_borrar'), 365,
  'auditoria borrar a 365 dias');
select is((select dias from public.politicas_retencion where clave='reporte_descartado'), 30,
  'descartado a 30 dias/purgar_reporte');

-- ── Datos identificables sobre el reporte A (expediente con historia) ──────
update public.reportes
   set descripcion_ciudadano = 'Descripcion T16 que debe desaparecer al purgar'
 where id = '98000000-0000-4000-8000-0000000000aa';

insert into public.vehiculos_reporte
  (reporte_id, evidencia_id, es_objetivo, bbox, placa)
values ('98000000-0000-4000-8000-0000000000aa',
        '98000000-0000-4000-8000-0000000000e1', true,
        '[0.1,0.7,0.25,0.12]'::jsonb, 'ABC123');

insert into public.contexto_reporte (reporte_id, direccion_aproximada, barrio)
values ('98000000-0000-4000-8000-0000000000aa',
        'Calle 10 con Carrera 43A', 'El Poblado');

-- Decision con motivo: recibido -> en_analisis -> en_revision (asigna
-- numero_expediente) -> devolver -> en_analisis -> descartado.
update public.reportes set estado = 'en_analisis'
 where id = '98000000-0000-4000-8000-0000000000aa';
update public.reportes set estado = 'en_revision'
 where id = '98000000-0000-4000-8000-0000000000aa';
insert into public.decisiones
  (reporte_id, validador_id, accion, categoria_motivo, motivo)
values ('98000000-0000-4000-8000-0000000000aa',
        '98000000-0000-4000-8000-000000000003', 'devolver',
        'evidencia_insuficiente',
        'Motivo de devolucion T16 para probar la retencion');
update public.reportes set estado = 'en_analisis'
 where id = '98000000-0000-4000-8000-0000000000aa';
update public.reportes set estado = 'descartado'
 where id = '98000000-0000-4000-8000-0000000000aa';

update public.perfiles set alias = 'vecino_t16'
 where id = '98000000-0000-4000-8000-000000000001';

insert into public.auditoria_log (ocurrido_en, actor_tipo, accion, ip, user_agent)
values (now() - interval '120 days', 'ciudadano', 'dieciseis.viejo',
        '10.0.0.1', 'agente/1.0'),
       (now() - interval '400 days', 'ciudadano', 'dieciseis.muy_viejo',
        '10.0.0.2', 'agente/2.0');

-- trg_reportes_antes_insert toma autor_id de auth.uid(): los reportes D, B y C se
-- insertan con los claims del segundo autor para que su autor_id sea ...002.
select set_config('request.jwt.claims',
  '{"sub":"98000000-0000-4000-8000-000000000002","role":"authenticated"}', true);

-- ── Reporte D: descartado hace 32 dias (solo politica reporte_descartado) ──
-- Autor distinto del reporte A: asi el pii_perfil del autor de A no queda
-- bloqueado por reportes abiertos/recientes ajenos.
insert into public.reportes (id, autor_id, ubicacion, aviso_legal_id, consentimiento_hash)
values ('98000000-0000-4000-8000-0000000000ad','98000000-0000-4000-8000-000000000002',
        extensions.st_setsrid(extensions.st_makepoint(-75.5812, 6.2442), 4326)::extensions.geography,
        (select id from public.avisos_legales where vigente_hasta is null),
        (select sha256 from public.avisos_legales where vigente_hasta is null));
update public.reportes set estado = 'en_analisis'
 where id = '98000000-0000-4000-8000-0000000000ad';
update public.reportes set estado = 'descartado'
 where id = '98000000-0000-4000-8000-0000000000ad';
update public.reportes set estado_cambiado_en = now() - interval '32 days'
 where id = '98000000-0000-4000-8000-0000000000ad';

-- ── Reporte B: fresco, para reconciliacion manual 200/404/500/pendiente ────
-- Autor distinto del reporte A por la misma razon (pii_perfil exige cero
-- reportes abiertos y decision_final vieja para el autor evaluado).
insert into public.reportes (id, autor_id, ubicacion, aviso_legal_id, consentimiento_hash)
values ('98000000-0000-4000-8000-0000000000ab','98000000-0000-4000-8000-000000000002',
        extensions.st_setsrid(extensions.st_makepoint(-75.5812, 6.2442), 4326)::extensions.geography,
        (select id from public.avisos_legales where vigente_hasta is null),
        (select sha256 from public.avisos_legales where vigente_hasta is null));

insert into public.evidencias (id, reporte_id, tipo, orden, bucket, ruta_storage, mime,
                               tamano_bytes, sha256_servidor)
values ('98000000-0000-4000-8000-0000000000b1','98000000-0000-4000-8000-0000000000ab',
        'original', 1, 'evidencias-originales',
        '98000000-0000-4000-8000-000000000002/98000000-0000-4000-8000-0000000000ab/98000000-0000-4000-8000-0000000000b1.jpg',
        'image/jpeg', 500000, repeat('ab', 32)),
       ('98000000-0000-4000-8000-0000000000b2','98000000-0000-4000-8000-0000000000ab',
        'original', 2, 'evidencias-originales',
        '98000000-0000-4000-8000-000000000002/98000000-0000-4000-8000-0000000000ab/98000000-0000-4000-8000-0000000000b2.jpg',
        'image/jpeg', 500001, repeat('cd', 32)),
       ('98000000-0000-4000-8000-0000000000b3','98000000-0000-4000-8000-0000000000ab',
        'original', 3, 'evidencias-originales',
        '98000000-0000-4000-8000-000000000002/98000000-0000-4000-8000-0000000000ab/98000000-0000-4000-8000-0000000000b3.jpg',
        'image/jpeg', 500002, repeat('ef', 32));

-- Un reporte admite como mucho 3 originales: el cuarto caso de reconciliacion (sin
-- respuesta) vive en un segundo reporte fresco del mismo autor.
insert into public.reportes (id, autor_id, ubicacion, aviso_legal_id, consentimiento_hash)
values ('98000000-0000-4000-8000-0000000000ac','98000000-0000-4000-8000-000000000002',
        extensions.st_setsrid(extensions.st_makepoint(-75.5812, 6.2442), 4326)::extensions.geography,
        (select id from public.avisos_legales where vigente_hasta is null),
        (select sha256 from public.avisos_legales where vigente_hasta is null));
insert into public.evidencias (id, reporte_id, tipo, orden, bucket, ruta_storage, mime,
                               tamano_bytes, sha256_servidor)
values ('98000000-0000-4000-8000-0000000000b4','98000000-0000-4000-8000-0000000000ac',
        'original', 1, 'evidencias-originales',
        '98000000-0000-4000-8000-000000000002/98000000-0000-4000-8000-0000000000ac/98000000-0000-4000-8000-0000000000b4.jpg',
        'image/jpeg', 500003, repeat('12', 32));
select set_config('request.jwt.claims', '', true);

select is(
  (select count(*)::int from public.reportes
    where id in ('98000000-0000-4000-8000-0000000000ab','98000000-0000-4000-8000-0000000000ac',
                 '98000000-0000-4000-8000-0000000000ad')
      and autor_id = '98000000-0000-4000-8000-000000000002'), 3,
  'fixture: los reportes B, C y D pertenecen al segundo autor');

-- Envejecer el reporte A 400 dias: lo alcanzan evidencia_original (90),
-- expediente (365) y pii_perfil (30).
update public.reportes
   set decision_final_en = now() - interval '400 days',
       estado_cambiado_en = now() - interval '400 days'
 where id = '98000000-0000-4000-8000-0000000000aa';

select lives_ok(
  $$select public.ejecutar_retencion(true)$$,
  'ejecutar_retencion(p_simular := true) corre sin red');
select ok(
  (select count(*)::int from public.custodia_eventos
    where reporte_id = '98000000-0000-4000-8000-0000000000aa'
      and accion = 'retencion_solicitada') >= 1,
  'el original a 400 dias deja retencion_solicitada (simulado)');

-- ── Expediente a 366+ dias: purgado + anonimizacion, cadena intacta ─────────
select is(
  (select estado from public.reportes
    where id = '98000000-0000-4000-8000-0000000000aa'),
  'purgado'::public.estado_reporte, 'el expediente a 400 dias queda purgado');
select ok(
  (select descripcion_ciudadano is null from public.reportes
    where id = '98000000-0000-4000-8000-0000000000aa'),
  'la descripcion del ciudadano se anula al purgar el expediente');
select is(
  (select count(*)::int from public.contexto_reporte
    where reporte_id = '98000000-0000-4000-8000-0000000000aa'), 0,
  'el contexto derivado se borra entero al purgar el expediente');
select ok(
  (select placa is null from public.vehiculos_reporte
    where reporte_id = '98000000-0000-4000-8000-0000000000aa'),
  'la placa del vehiculo se anula al purgar el expediente');
select ok(
  (select motivo is null from public.decisiones
    where reporte_id = '98000000-0000-4000-8000-0000000000aa'),
  'el motivo de la decision se anula al purgar el expediente');
select ok(
  exists (select 1 from public.custodia_eventos
           where reporte_id = '98000000-0000-4000-8000-0000000000aa'
             and accion = 'reporte_purgado'),
  'la purga deja reporte_purgado en la cadena');
select ok(
  (select alias is null and anonimizado_en is not null from public.perfiles
    where id = '98000000-0000-4000-8000-000000000001'),
  'el alias del perfil se anonimiza a los 30 dias sin reportes abiertos');

-- ── Auditoria: anonimizar a 90 dias, borrar filas a 365 ─────────────────────
select ok(
  (select ip is null and user_agent is null from public.auditoria_log
    where accion = 'dieciseis.viejo'),
  'a los 120 dias se vacian ip y user_agent, y la fila sigue existiendo');
select is(
  (select count(*)::int from public.auditoria_log where accion = 'dieciseis.muy_viejo'),
  0, 'a los 400 dias la fila de auditoria se borra');

-- ── Reporte descartado a 31+ dias ───────────────────────────────────────────
select is(
  (select estado from public.reportes
    where id = '98000000-0000-4000-8000-0000000000ad'),
  'purgado'::public.estado_reporte,
  'el descartado a 32 dias se purga por reporte_descartado');
select is(
  (select estado from public.reportes
    where id = '98000000-0000-4000-8000-0000000000ab'),
  'recibido'::public.estado_reporte,
  'el reporte fresco no lo toca ninguna politica');

select ok(
  (select integra from public.verificar_cadena('98000000-0000-4000-8000-0000000000aa')),
  'verificar_cadena sigue integra tras la retencion simulada');

-- ── Reconciliacion: 200/404 cierran, 500 y sin respuesta quedan pendientes ──
update public.evidencias set purga_request_id = 91001
 where id = '98000000-0000-4000-8000-0000000000b1';
update public.evidencias set purga_request_id = 91002
 where id = '98000000-0000-4000-8000-0000000000b2';
update public.evidencias set purga_request_id = 91003
 where id = '98000000-0000-4000-8000-0000000000b3';
update public.evidencias set purga_request_id = 91004
 where id = '98000000-0000-4000-8000-0000000000b4';
insert into net._http_response (id, status_code)
values (91001, 200), (91002, 404), (91003, 500);

select is(
  (((select public.reconciliar_retencion()) ->> 'reconciliadas')::int), 2,
  'reconciliar_retencion cierra 200 y 404, deja 500 y sin respuesta');
select ok(
  (select purgado_en is not null from public.evidencias
    where id = '98000000-0000-4000-8000-0000000000b1'),
  'con 200 se fija purgado_en (borrado confirmado)');
select ok(
  (select purgado_en is not null from public.evidencias
    where id = '98000000-0000-4000-8000-0000000000b2'),
  'con 404 se fija purgado_en (ya no estaba: tambien cierra el ciclo)');
select is(
  (select payload ->> 'status' from public.custodia_eventos
    where reporte_id = '98000000-0000-4000-8000-0000000000ab'
      and accion = 'retencion_evidencia_borrada'
      and payload ->> 'evidencia_id' = '98000000-0000-4000-8000-0000000000b1'),
  '200', 'el evento de cierre lleva el status y sobrevive el sha256');
select ok(
  (select purgado_en is null from public.evidencias
    where id = '98000000-0000-4000-8000-0000000000b3'),
  'con 500 NO se fija purgado_en: queda pendiente y se reintenta manana');
select ok(
  (select purgado_en is null from public.evidencias
    where id = '98000000-0000-4000-8000-0000000000b4'),
  'sin respuesta no se cierra el ciclo ni se fija purgado_en');

-- ── verificar_expediente tras la purga: hashes si, PII no ───────────────────
update public.evidencias set purga_request_id = 91005
 where id = '98000000-0000-4000-8000-0000000000e1';
insert into net._http_response (id, status_code) values (91005, 200);
select public.reconciliar_retencion();

select ok(
  (public.verificar_expediente(
     (select numero_expediente from public.reportes
       where id = '98000000-0000-4000-8000-0000000000aa')) -> 'cadena'
       ->> 'integra')::boolean,
  'tras la purga verificar_expediente confirma cadena integra');
select ok(
  (select (e ->> 'purgada')::boolean from jsonb_array_elements(
     public.verificar_expediente(
       (select numero_expediente from public.reportes
         where id = '98000000-0000-4000-8000-0000000000aa')) -> 'evidencias') e
   where e ->> 'sha256' = repeat('ab', 32)),
  'la evidencia purgada sigue listada con su sha256 y marca purgada');
select ok(
  not (public.verificar_expediente(
        (select numero_expediente from public.reportes
          where id = '98000000-0000-4000-8000-0000000000aa'))::text like '%ABC123%'),
  'la salida publica tras la purga NO contiene la placa');
select ok(
  not (public.verificar_expediente(
        (select numero_expediente from public.reportes
          where id = '98000000-0000-4000-8000-0000000000aa'))::text
       like '%desaparecer al purgar%'),
  'la salida publica tras la purga NO contiene la descripcion');
select ok(
  not (public.verificar_expediente(
        (select numero_expediente from public.reportes
          where id = '98000000-0000-4000-8000-0000000000aa'))::text like '%vecino_t16%'),
  'la salida publica tras la purga NO contiene el alias');

select * from finish();
rollback;

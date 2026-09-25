-- =============================================================================
-- QTPillo · test 06 · cadena de custodia
-- Garantia: genesis de 64 ceros, secuencia sin huecos, cada eslabon enlaza con el hash
-- del anterior del mismo reporte, el hash es reproducible con el algoritmo canonico, los
-- eventos son inmutables (salvo firmar una vez), el payload no admite datos personales ni
-- decimales, y una manipulacion con privilegios se DETECTA aunque se salte el trigger.
-- =============================================================================
begin;
-- Preparacion exclusiva de pruebas: postgres alojado no es superusuario.
-- Membresia y acceso a pgTAP se revierten con el ROLLBACK final.
grant qtpillo_worker, qtpillo_api to postgres;
grant usage on schema extensions to qtpillo_worker, qtpillo_api;
select * from no_plan();

insert into auth.users (instance_id, id, aud, role, email, created_at, updated_at)
values ('00000000-0000-0000-0000-000000000000',
        '06000000-0000-4000-8000-000000000001', 'authenticated', 'authenticated',
        't06@qtpillo.test', now(), now())
on conflict (id) do nothing;

insert into public.reportes (id, autor_id, ubicacion, aviso_legal_id, consentimiento_hash)
values ('06000000-0000-4000-8000-0000000000aa', '06000000-0000-4000-8000-000000000001',
        extensions.st_setsrid(extensions.st_makepoint(-75.5812, 6.2442), 4326)::extensions.geography,
        (select id from public.avisos_legales where vigente_hasta is null),
        (select sha256 from public.avisos_legales where vigente_hasta is null));

-- El INSERT anterior ya emitió reporte_creado (secuencia 1) y expediente_asignado
-- (secuencia 2) por trigger: la cadena la sostiene la base, no quien inserta. Aquí solo
-- se añaden los dos hechos siguientes.
select public.emitir_custodia('06000000-0000-4000-8000-0000000000aa', 'evidencia_recibida',
  'sistema', null, 'evidencia', gen_random_uuid(), jsonb_build_object('orden', 1));
select public.emitir_custodia('06000000-0000-4000-8000-0000000000aa', 'analisis_encolado',
  'sistema', null, 'analisis', gen_random_uuid(), jsonb_build_object('version', 1));

-- ── Genesis y encadenado ────────────────────────────────────────────────────
select is(
  (select hash_anterior from public.custodia_eventos
    where reporte_id = '06000000-0000-4000-8000-0000000000aa' and secuencia = 1),
  repeat('0', 64),
  'el genesis lleva hash_anterior = 64 ceros ASCII, no null ni cadena vacia');

select is(
  (select array_agg(secuencia order by secuencia)::int[] from public.custodia_eventos
    where reporte_id = '06000000-0000-4000-8000-0000000000aa'),
  array[1,2,3,4], 'la secuencia empieza en 1 y no tiene huecos');

select is(
  (select ce2.hash_anterior from public.custodia_eventos ce2
    where ce2.reporte_id = '06000000-0000-4000-8000-0000000000aa' and ce2.secuencia = 2),
  (select ce1.hash from public.custodia_eventos ce1
    where ce1.reporte_id = '06000000-0000-4000-8000-0000000000aa' and ce1.secuencia = 1),
  'cada eslabon enlaza con el hash del anterior del MISMO reporte');

select matches(
  (select hash from public.custodia_eventos
    where reporte_id = '06000000-0000-4000-8000-0000000000aa' and secuencia = 1),
  '^[0-9a-f]{64}$', 'el hash es hex en minuscula de 64 caracteres');

select ok(
  (select ocurrido_en from public.custodia_eventos
    where reporte_id = '06000000-0000-4000-8000-0000000000aa' and secuencia = 4)
  >= (select ocurrido_en from public.custodia_eventos
    where reporte_id = '06000000-0000-4000-8000-0000000000aa' and secuencia = 1),
  'ocurrido_en usa clock_timestamp(): ordena dentro de la misma transaccion');

-- Las cadenas de reportes distintos son independientes.
insert into auth.users (instance_id, id, aud, role, email, created_at, updated_at)
values ('00000000-0000-0000-0000-000000000000',
        '06000000-0000-4000-8000-000000000002', 'authenticated', 'authenticated',
        't06b@qtpillo.test', now(), now())
on conflict (id) do nothing;
insert into public.reportes (id, autor_id, ubicacion, aviso_legal_id, consentimiento_hash)
values ('06000000-0000-4000-8000-0000000000ab', '06000000-0000-4000-8000-000000000002',
        extensions.st_setsrid(extensions.st_makepoint(-75.5812, 6.2442), 4326)::extensions.geography,
        (select id from public.avisos_legales where vigente_hasta is null),
        (select sha256 from public.avisos_legales where vigente_hasta is null));
select ok(
  (select hash_anterior = repeat('0', 64) and accion = 'reporte_creado' from public.custodia_eventos
    where reporte_id = '06000000-0000-4000-8000-0000000000ab' and secuencia = 1),
  'una cadena por REPORTE: el segundo reporte arranca en secuencia 1 desde el genesis');
select is(
  (select array_agg(secuencia order by secuencia)::int[] from public.custodia_eventos
    where reporte_id = '06000000-0000-4000-8000-0000000000ab'),
  array[1,2], 'el segundo reporte solo tiene sus propios eslabones: reporte_creado y expediente_asignado');

-- ── verificar_cadena reproduce el algoritmo ─────────────────────────────────
select ok(
  (select integra from public.verificar_cadena('06000000-0000-4000-8000-0000000000aa')),
  'verificar_cadena devuelve integra = true sobre una cadena sana');
select is(
  (select eventos from public.verificar_cadena('06000000-0000-4000-8000-0000000000aa')), 4,
  'verificar_cadena cuenta los 4 eventos');
select ok(
  (select primera_ruptura is null from public.verificar_cadena('06000000-0000-4000-8000-0000000000aa')),
  'primera_ruptura es NULL cuando la cadena esta integra (no 0)');
select is(
  (select hash_cabeza from public.verificar_cadena('06000000-0000-4000-8000-0000000000aa')),
  (select hash from public.custodia_eventos
    where reporte_id = '06000000-0000-4000-8000-0000000000aa' and secuencia = 4),
  'hash_cabeza es el hash del ultimo eslabon: es lo que se sella con OpenTimestamps');
select ok(
  (select integra and eventos = 0 and hash_cabeza is null
     from public.verificar_cadena('06000000-0000-4000-8000-00000000dead')),
  'un reporte sin eventos verifica integra con 0 eventos y sin cabeza');

-- El hash almacenado coincide con el recalculado desde las columnas: cualquiera puede
-- reimplementar el canon en otro lenguaje y obtener el mismo valor.
select is(
  (select ce.hash from public.custodia_eventos ce
    where ce.reporte_id = '06000000-0000-4000-8000-0000000000aa' and ce.secuencia = 1),
  (select public.custodia_hash_canonico(jsonb_build_object(
      'v', 1,
      'reporte_id',    ce.reporte_id::text,
      'secuencia',     ce.secuencia,
      'accion',        ce.accion::text,
      'actor_tipo',    ce.actor_tipo::text,
      'actor_id',      coalesce(ce.actor_id::text, ''),
      'objeto_tipo',   coalesce(ce.objeto_tipo, ''),
      'objeto_id',     coalesce(ce.objeto_id::text, ''),
      'payload',       ce.payload,
      'ts_us',         (extract(epoch from ce.ocurrido_en) * 1000000)::bigint,
      'hash_anterior', ce.hash_anterior))
     from public.custodia_eventos ce
    where ce.reporte_id = '06000000-0000-4000-8000-0000000000aa' and ce.secuencia = 1),
  'el hash almacenado es reproducible desde las columnas con el algoritmo canonico');

select is(
  public.custodia_hash_canonico('{"b":1,"a":2}'::jsonb),
  public.custodia_hash_canonico('{"a":2,"b":1}'::jsonb),
  'la serializacion jsonb es canonica: el orden de las claves no cambia el hash');

-- ── Inmutabilidad ───────────────────────────────────────────────────────────
select throws_like(
  $$update public.custodia_eventos set payload = '{"alterado":1}'::jsonb
     where reporte_id = '06000000-0000-4000-8000-0000000000aa' and secuencia = 1$$,
  '%custodia_inmutable%', 'un UPDATE del payload falla por custodia_inmutable');
select throws_like(
  $$update public.custodia_eventos set ocurrido_en = now()
     where reporte_id = '06000000-0000-4000-8000-0000000000aa' and secuencia = 1$$,
  '%custodia_inmutable%', 'ni la hora se mueve');
select throws_like(
  $$delete from public.custodia_eventos where reporte_id = '06000000-0000-4000-8000-0000000000aa'$$,
  '%custodia_inmutable%', 'un DELETE falla: ni siquiera la retencion borra eventos');

-- El trigger no se puede sortear desde un rol de cliente ni con GRANT heredado.
set local role qtpillo_worker;
select throws_ok(
  $$update public.custodia_eventos set firma = '\x00'::bytea
     where reporte_id = '06000000-0000-4000-8000-0000000000aa' and secuencia = 1$$,
  '42501', null, 'el worker no tiene UPDATE sobre custodia_eventos (REVOKE, segunda barrera)');
select throws_ok(
  $$delete from public.custodia_eventos where reporte_id = '06000000-0000-4000-8000-0000000000aa'$$,
  '42501', null, 'ni DELETE');
reset role; set local request.jwt.claims to '';

-- ── Firmar: la unica mutacion permitida, y una sola vez ─────────────────────
-- Solo se firma decision_registrada (test 74 cubre el resto de las reglas de firmar_evento):
-- se emite uno como sistema, en la secuencia 5 de la cadena aa.
insert into public.claves_firma (id, nombre, clave_publica, huella)
values ('06000000-0000-4000-8000-00000000f1f1', 'clave-test-06', 'MCowBQYDK2VwAyEA', repeat('f1', 32));
select public.emitir_custodia('06000000-0000-4000-8000-0000000000aa', 'decision_registrada',
  'sistema', null, 'decision', gen_random_uuid(), jsonb_build_object('accion', 'aprobar'));

select lives_ok(
  $$select public.firmar_evento(
      (select id from public.custodia_eventos
        where reporte_id = '06000000-0000-4000-8000-0000000000aa' and accion = 'decision_registrada'),
      '06000000-0000-4000-8000-00000000f1f1', decode(repeat('01', 64), 'hex'))$$,
  'firmar un evento no firmado se permite');
select ok(
  (select integra from public.verificar_cadena('06000000-0000-4000-8000-0000000000aa')),
  'firmar NO altera la cadena: la firma va sobre el hash, no dentro del canon');
select throws_like(
  $$select public.firmar_evento(
      (select id from public.custodia_eventos
        where reporte_id = '06000000-0000-4000-8000-0000000000aa' and accion = 'decision_registrada'),
      '06000000-0000-4000-8000-00000000f1f1', decode(repeat('03', 64), 'hex'))$$,
  '%ya estaba firmado%', 'un evento firmado no se vuelve a firmar');
select throws_like(
  $$select public.firmar_evento(
      (select id from public.custodia_eventos
        where reporte_id = '06000000-0000-4000-8000-0000000000aa' and secuencia = 1),
      '06000000-0000-4000-8000-00000000f1f1', decode(repeat('01', 64), 'hex'))$$,
  '%firma_evento_no_firmable%', 'reporte_creado no se firma: solo decision_registrada');
select throws_like(
  $$select public.firmar_evento(-1, '06000000-0000-4000-8000-00000000f1f1', '\x01'::bytea)$$,
  '%evento_inexistente%', 'firmar un evento inexistente falla en vez de no hacer nada');

-- ── El payload no admite datos personales ni decimales ──────────────────────
select throws_ok(
  $$select public.emitir_custodia('06000000-0000-4000-8000-0000000000aa', 'estado_cambiado',
      'sistema', null, 'reporte', null, '{"email":"a@b.c"}'::jsonb)$$,
  '23514', null, 'una clave email en el payload hace fallar el CHECK');
select throws_ok(
  $$select public.emitir_custodia('06000000-0000-4000-8000-0000000000aa', 'estado_cambiado',
      'sistema', null, 'reporte', null, '{"motivo":"porque si"}'::jsonb)$$,
  '23514', null, 'la clave motivo esta prohibida en la cadena');
select throws_ok(
  $$select public.emitir_custodia('06000000-0000-4000-8000-0000000000aa', 'estado_cambiado',
      'sistema', null, 'reporte', null, '{"placa":"ABC123"}'::jsonb)$$,
  '23514', null, 'la placa nunca entra a la cadena');
select throws_ok(
  $$select public.emitir_custodia('06000000-0000-4000-8000-0000000000aa', 'score_calculado',
      'sistema', null, 'score', null, '{"score":72.4}'::jsonb)$$,
  '23514', null, 'un numero NO ENTERO hace fallar el CHECK: elimina la ambiguedad de coma flotante en el hash');
select throws_ok(
  $$select public.emitir_custodia('06000000-0000-4000-8000-0000000000aa', 'estado_cambiado',
      'sistema', null, 'reporte', null, jsonb_build_object('nota', repeat('x', 201)))$$,
  '23514', null, 'un texto de mas de 200 caracteres hace fallar el CHECK');
select throws_ok(
  $$select public.emitir_custodia('06000000-0000-4000-8000-0000000000aa', 'estado_cambiado',
      'sistema', null, 'perfil_ejecucion', null, '{}'::jsonb)$$,
  '23514', null, 'perfil_ejecucion no es objeto de custodia: no pertenece a un reporte');

-- La lista negra es por IGUALDAD EXACTA. Estas claves DEBEN pasar; si no, toda decision
-- humana quedaria bloqueada al emitir su evento.
select ok(
  public.custodia_payload_valido('{"hash_motivo":"abc","motivo_codigo":"revision"}'::jsonb),
  'hash_motivo y motivo_codigo PASAN: la lista negra compara por nombre exacto, no por subcadena');
select ok(
  public.custodia_payload_valido('{"pipeline_version":"v1"}'::jsonb),
  'pipeline_version pasa aunque contenga "ip" como subcadena');
select ok(public.custodia_payload_valido('{}'::jsonb), 'un payload vacio es valido');
select ok(
  not public.custodia_payload_valido('{"a":[{"cedula":"123"}]}'::jsonb),
  'el recorrido es RECURSIVO: una clave prohibida dentro de un array anidado se detecta');
select ok(
  public.custodia_payload_valido('{"score_x100":7240,"ok":true,"n":null}'::jsonb),
  'enteros, booleanos y null son validos: los decimales viajan escalados');

-- ── Manipulacion con privilegios: el trigger protege, verificar_cadena detecta ──
-- Son dos controles INDEPENDIENTES y ambos deben existir.
alter table public.custodia_eventos disable trigger trg_custodia_inmutable;
update public.custodia_eventos set payload = '{"manipulado":1}'::jsonb
 where reporte_id = '06000000-0000-4000-8000-0000000000aa' and secuencia = 2;
alter table public.custodia_eventos enable trigger trg_custodia_inmutable;

select ok(
  not (select integra from public.verificar_cadena('06000000-0000-4000-8000-0000000000aa')),
  'tras manipular el payload saltandose el trigger, verificar_cadena detecta la ruptura');
select is(
  (select primera_ruptura from public.verificar_cadena('06000000-0000-4000-8000-0000000000aa')), 2,
  'primera_ruptura senala exactamente el eslabon manipulado');
select ok(
  (select integra from public.verificar_cadena('06000000-0000-4000-8000-0000000000ab')),
  'la cadena del otro reporte sigue integra: la manipulacion no se propaga entre reportes');

-- Un eslabon sustraido tambien se detecta (hueco en la secuencia).
alter table public.custodia_eventos disable trigger trg_custodia_inmutable;
delete from public.custodia_eventos
 where reporte_id = '06000000-0000-4000-8000-0000000000aa' and secuencia = 2;
alter table public.custodia_eventos enable trigger trg_custodia_inmutable;
select is(
  (select primera_ruptura from public.verificar_cadena('06000000-0000-4000-8000-0000000000aa')), 3,
  'borrar el eslabon 2 deja un hueco que se detecta en el 3');

select * from finish();
rollback;

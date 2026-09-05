-- =============================================================================
-- QTPillo · test 06 · cadena de custodia
-- Cubre C07-E1, C10-E1, C12-E1, C12-E2 · valida el lote 05
-- =============================================================================
begin;
select * from no_plan();

insert into auth.users (instance_id, id, aud, role, email, created_at, updated_at)
values ('00000000-0000-0000-0000-000000000000',
        '96000000-0000-4000-8000-000000000001', 'authenticated', 'authenticated',
        't06@qtpillo.test', now(), now())
on conflict (id) do nothing;

insert into public.reportes (
  id, autor_id, ubicacion, aviso_legal_id, consentimiento_hash)
values (
  '96000000-0000-4000-8000-0000000000aa',
  '96000000-0000-4000-8000-000000000001',
  extensions.st_setsrid(extensions.st_makepoint(-75.5812, 6.2442), 4326)::extensions.geography,
  (select id from public.avisos_legales where vigente_hasta is null),
  (select sha256 from public.avisos_legales where vigente_hasta is null));

select public.emitir_custodia('96000000-0000-4000-8000-0000000000aa', 'reporte_creado',
  'sistema', null, 'reporte', '96000000-0000-4000-8000-0000000000aa', '{}'::jsonb);
select public.emitir_custodia('96000000-0000-4000-8000-0000000000aa', 'evidencia_recibida',
  'sistema', null, 'evidencia', gen_random_uuid(), jsonb_build_object('orden', 1));
select public.emitir_custodia('96000000-0000-4000-8000-0000000000aa', 'analisis_encolado',
  'sistema', null, 'analisis', gen_random_uuid(), jsonb_build_object('version', 1));

-- ── §5.A paso 5: génesis y encadenado ───────────────────────────────────────
select is(
  (select hash_anterior from public.custodia_eventos
    where reporte_id = '96000000-0000-4000-8000-0000000000aa' and secuencia = 1),
  repeat('0', 64),
  'el genesis lleva hash_anterior = 64 ceros ASCII, no null ni cadena vacia');

select is(
  (select array_agg(secuencia order by secuencia)::int[] from public.custodia_eventos
    where reporte_id = '96000000-0000-4000-8000-0000000000aa'),
  array[1,2,3],
  'la secuencia empieza en 1 y no tiene huecos');

select is(
  (select ce2.hash_anterior from public.custodia_eventos ce2
    where ce2.reporte_id = '96000000-0000-4000-8000-0000000000aa' and ce2.secuencia = 2),
  (select ce1.hash from public.custodia_eventos ce1
    where ce1.reporte_id = '96000000-0000-4000-8000-0000000000aa' and ce1.secuencia = 1),
  'cada eslabon enlaza con el hash del anterior del MISMO reporte');

select matches(
  (select hash from public.custodia_eventos
    where reporte_id = '96000000-0000-4000-8000-0000000000aa' and secuencia = 1),
  '^[0-9a-f]{64}$', 'el hash es hex en minuscula de 64 caracteres');

-- ── C12-E1: verificar_cadena reproduce el algoritmo ─────────────────────────
select ok(
  (select integra from public.verificar_cadena('96000000-0000-4000-8000-0000000000aa')),
  'verificar_cadena devuelve integra = true sobre una cadena sana (C12-E1)');

select is(
  (select eventos from public.verificar_cadena('96000000-0000-4000-8000-0000000000aa')), 3,
  'verificar_cadena cuenta los 3 eventos');

select ok(
  (select primera_ruptura is null from public.verificar_cadena('96000000-0000-4000-8000-0000000000aa')),
  'primera_ruptura es NULL cuando la cadena esta integra (no 0)');

-- El hash almacenado coincide con el recalculado desde las columnas: cualquiera puede
-- reimplementar §5.A en otro lenguaje y obtener el mismo valor.
select is(
  (select ce.hash from public.custodia_eventos ce
    where ce.reporte_id = '96000000-0000-4000-8000-0000000000aa' and ce.secuencia = 1),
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
    where ce.reporte_id = '96000000-0000-4000-8000-0000000000aa' and ce.secuencia = 1),
  'el hash almacenado es reproducible desde las columnas con el algoritmo canonico de §5.A');

-- ── C12-E2: inmutabilidad ───────────────────────────────────────────────────
select throws_ok(
  $$update public.custodia_eventos set payload = '{"alterado":1}'::jsonb
     where reporte_id = '96000000-0000-4000-8000-0000000000aa' and secuencia = 1$$,
  null, 'un UPDATE del payload falla por custodia_inmutable (C12-E2)');

select throws_ok(
  $$delete from public.custodia_eventos
     where reporte_id = '96000000-0000-4000-8000-0000000000aa'$$,
  null, 'un DELETE falla: ni siquiera la retencion borra eventos');

-- ── El payload no admite datos personales ni decimales (§5.3) ───────────────
select throws_ok(
  $$select public.emitir_custodia('96000000-0000-4000-8000-0000000000aa', 'estado_cambiado',
      'sistema', null, 'reporte', null, '{"email":"a@b.c"}'::jsonb)$$,
  null, 'una clave email en el payload hace fallar el CHECK');

select throws_ok(
  $$select public.emitir_custodia('96000000-0000-4000-8000-0000000000aa', 'estado_cambiado',
      'sistema', null, 'reporte', null, '{"motivo":"porque si"}'::jsonb)$$,
  null, 'la clave motivo esta prohibida en la cadena');

select throws_ok(
  $$select public.emitir_custodia('96000000-0000-4000-8000-0000000000aa', 'score_calculado',
      'sistema', null, 'score', null, '{"score":72.4}'::jsonb)$$,
  null, 'un numero NO ENTERO hace fallar el CHECK: elimina la ambiguedad de coma flotante en el hash');

select throws_ok(
  $$select public.emitir_custodia('96000000-0000-4000-8000-0000000000aa', 'estado_cambiado',
      'sistema', null, 'reporte', null,
      jsonb_build_object('nota', repeat('x', 201)))$$,
  null, 'un texto de mas de 200 caracteres hace fallar el CHECK');

-- INC-05: la lista negra es por IGUALDAD EXACTA. Estas dos claves DEBEN pasar, y si no
-- pasaran, TODA decision humana quedaria bloqueada al emitir su evento de custodia.
select ok(
  public.custodia_payload_valido('{"hash_motivo":"abc","motivo_codigo":"revision"}'::jsonb),
  'hash_motivo y motivo_codigo PASAN: la lista negra compara por nombre exacto, no por '
  'subcadena (INC-05). Con subcadena, C11-E1, C11-E3 y C12-E2 caerian de golpe');

select ok(
  public.custodia_payload_valido('{"pipeline_version":"v1"}'::jsonb),
  'pipeline_version pasa aunque contenga "ip" como subcadena');

select ok(
  public.custodia_payload_valido('{}'::jsonb), 'un payload vacio es valido');

select ok(
  not public.custodia_payload_valido('{"a":[{"cedula":"123"}]}'::jsonb),
  'el recorrido es RECURSIVO: una clave prohibida dentro de un array anidado se detecta');

-- ── Manipulación con privilegios: el trigger protege, verificar_cadena detecta ──
-- Son dos controles INDEPENDIENTES y ambos deben existir.
alter table public.custodia_eventos disable trigger trg_custodia_inmutable;
update public.custodia_eventos set payload = '{"manipulado":1}'::jsonb
 where reporte_id = '96000000-0000-4000-8000-0000000000aa' and secuencia = 2;
alter table public.custodia_eventos enable trigger trg_custodia_inmutable;

select ok(
  not (select integra from public.verificar_cadena('96000000-0000-4000-8000-0000000000aa')),
  'tras manipular el payload saltandose el trigger, verificar_cadena detecta la ruptura');

select is(
  (select primera_ruptura from public.verificar_cadena('96000000-0000-4000-8000-0000000000aa')), 2,
  'primera_ruptura senala exactamente el eslabon manipulado');

select * from finish();
rollback;

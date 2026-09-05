-- =============================================================================
-- QTPillo · test 08 · decisión humana
-- Cubre C11-E1, C11-E2, C11-E3, C15-E2 · valida el lote 05
-- =============================================================================
begin;
select * from no_plan();

insert into auth.users (instance_id, id, aud, role, email, created_at, updated_at)
values
 ('00000000-0000-0000-0000-000000000000','98000000-0000-4000-8000-000000000001','authenticated','authenticated','autor@t08.test',now(),now()),
 ('00000000-0000-0000-0000-000000000000','98000000-0000-4000-8000-000000000002','authenticated','authenticated','val@t08.test',now(),now())
on conflict (id) do nothing;

update public.perfiles set rol = 'validador' where id = '98000000-0000-4000-8000-000000000002';

create or replace function pg_temp.reporte_en_revision(p_id uuid) returns uuid
language plpgsql as $$
declare v_ana uuid; v_score uuid;
begin
  insert into public.reportes (id, autor_id, ubicacion, aviso_legal_id, consentimiento_hash)
  values (p_id, '98000000-0000-4000-8000-000000000001',
    extensions.st_setsrid(extensions.st_makepoint(-75.5812, 6.2442), 4326)::extensions.geography,
    (select id from public.avisos_legales where vigente_hasta is null),
    (select sha256 from public.avisos_legales where vigente_hasta is null));

  insert into public.analisis (reporte_id, version) values (p_id, 1) returning id into v_ana;

  insert into public.scores (analisis_id, reporte_id, configuracion_pesos_id,
    configuracion_umbrales_id, configuracion_senales_id, score_bruto, score,
    umbral_bajo, umbral_alto, decision_umbral, score_card)
  select v_ana, p_id,
    (select id from public.configuraciones where clave='pesos_senales'    and vigente_hasta is null),
    (select id from public.configuraciones where clave='umbrales_score'   and vigente_hasta is null),
    (select id from public.configuraciones where clave='umbrales_senales' and vigente_hasta is null),
    55.00, 55.00, 40, 70, 'revisar',
    '{"version":2,"score":55,"score_bruto":55,"decision_umbral":"revisar","senales":[]}'::jsonb
  returning id into v_score;

  update public.reportes set estado = 'en_analisis' where id = p_id;
  update public.reportes set estado = 'en_revision', score_vigente_id = v_score where id = p_id;
  return v_score;
end $$;

-- ── C11-E1: aprobar ─────────────────────────────────────────────────────────
select pg_temp.reporte_en_revision('98000000-0000-4000-8000-0000000000a1');

set local role authenticated;
set local request.jwt.claims to '{"sub":"98000000-0000-4000-8000-000000000002","role":"authenticated"}';

select lives_ok(
  $$insert into public.decisiones (reporte_id, validador_id, accion, score_id,
      codigo_confirmado, literal_confirmado, motivo)
    values ('98000000-0000-4000-8000-0000000000a1','98000000-0000-4000-8000-000000000002',
            'aprobar',
            (select score_vigente_id from public.reportes where id='98000000-0000-4000-8000-0000000000a1'),
            'C.02','a','Vehiculo claramente sobre el anden, placa legible.')$$,
  'un validador aprueba un reporte en revision (C11-E1)');

reset role;

select is(
  (select estado from public.reportes where id = '98000000-0000-4000-8000-0000000000a1'),
  'aprobado'::public.estado_reporte, 'el trigger llevo el reporte a aprobado');
select ok(
  (select decision_final_en is not null from public.reportes
    where id = '98000000-0000-4000-8000-0000000000a1'),
  'aprobar fija el ancla de retencion');
select is(
  (select fuente from public.clasificaciones c
    join public.reportes r on r.clasificacion_vigente_id = c.id
   where r.id = '98000000-0000-4000-8000-0000000000a1'),
  'humano'::public.fuente_clasificacion,
  'la clasificacion VIGENTE es la humana: la palabra final es de la persona, no de la IA');
select is(
  (select confianza from public.clasificaciones
    where reporte_id='98000000-0000-4000-8000-0000000000a1' and fuente='humano'),
  1.0000::numeric, 'la clasificacion humana tiene confianza 1');
select ok(
  exists (select 1 from public.custodia_eventos
           where reporte_id='98000000-0000-4000-8000-0000000000a1'
             and accion='decision_registrada'),
  'la decision deja su evento en la cadena');
select ok(
  (select payload ? 'hash_motivo' from public.custodia_eventos
    where reporte_id='98000000-0000-4000-8000-0000000000a1' and accion='decision_registrada'),
  'el motivo va HASHEADO en la cadena: «motivo» es clave prohibida (INC-05)');
select ok(
  not (select payload ? 'motivo' from public.custodia_eventos
        where reporte_id='98000000-0000-4000-8000-0000000000a1' and accion='decision_registrada'),
  'y el texto del motivo NO aparece en el payload');

-- ── Casos negativos ─────────────────────────────────────────────────────────
select pg_temp.reporte_en_revision('98000000-0000-4000-8000-0000000000a2');

select throws_ok(
  $$insert into public.decisiones (reporte_id, validador_id, accion, score_id, motivo)
    values ('98000000-0000-4000-8000-0000000000a2','98000000-0000-4000-8000-000000000001',
            'rechazar',
            (select score_vigente_id from public.reportes where id='98000000-0000-4000-8000-0000000000a2'),
            'No procede porque el vehiculo estaba en movimiento.')$$,
  null, 'quien no tiene rol de validacion no puede decidir');

update public.perfiles set rol='validador' where id='98000000-0000-4000-8000-000000000001';
select throws_ok(
  $$insert into public.decisiones (reporte_id, validador_id, accion, score_id, motivo,
      categoria_motivo)
    values ('98000000-0000-4000-8000-0000000000a2','98000000-0000-4000-8000-000000000001',
            'rechazar',
            (select score_vigente_id from public.reportes where id='98000000-0000-4000-8000-0000000000a2'),
            'No procede porque el vehiculo estaba en movimiento.','no_es_infraccion')$$,
  null, 'NADIE decide sobre su propio reporte, aunque tenga rol de validador');
update public.perfiles set rol='ciudadano' where id='98000000-0000-4000-8000-000000000001';

select throws_ok(
  $$insert into public.decisiones (reporte_id, validador_id, accion, score_id, motivo)
    values ('98000000-0000-4000-8000-0000000000a2','98000000-0000-4000-8000-000000000002',
            'aprobar',
            (select score_vigente_id from public.reportes where id='98000000-0000-4000-8000-0000000000a2'),
            'Motivo suficientemente largo para el CHECK.')$$,
  null, 'aprobar sin codigo_confirmado se rechaza: la imputacion no puede quedar indeterminada');

select throws_ok(
  $$insert into public.decisiones (reporte_id, validador_id, accion, score_id, motivo)
    values ('98000000-0000-4000-8000-0000000000a2','98000000-0000-4000-8000-000000000002',
            'rechazar',
            (select score_vigente_id from public.reportes where id='98000000-0000-4000-8000-0000000000a2'),
            'Motivo suficientemente largo para el CHECK.')$$,
  null, 'rechazar sin categoria_motivo se rechaza');

select throws_ok(
  $$insert into public.decisiones (reporte_id, validador_id, accion, score_id,
      codigo_confirmado, motivo)
    values ('98000000-0000-4000-8000-0000000000a2','98000000-0000-4000-8000-000000000002',
            'aprobar',
            (select score_vigente_id from public.reportes where id='98000000-0000-4000-8000-0000000000a2'),
            'C.02','corto')$$,
  null, 'un motivo de menos de 10 caracteres se rechaza');

-- ── C11-E3: devolver reabre el caso con una corrida NUEVA ───────────────────
select is(
  (select count(*)::int from public.analisis where reporte_id='98000000-0000-4000-8000-0000000000a2'), 1,
  'antes de devolver hay una sola corrida');

insert into public.decisiones (reporte_id, validador_id, accion, categoria_motivo, motivo)
values ('98000000-0000-4000-8000-0000000000a2','98000000-0000-4000-8000-000000000002',
        'devolver','datos_incompletos','Falta el contexto climatico; reprocesar la corrida.');

select is(
  (select count(*)::int from public.analisis where reporte_id='98000000-0000-4000-8000-0000000000a2'), 2,
  'devolver crea una corrida version 2: nunca se reabre la anterior (C11-E3)');
select ok(
  (select decision_final_en is null from public.reportes
    where id = '98000000-0000-4000-8000-0000000000a2'),
  'devolver NO fija el ancla de retencion: el caso vuelve a estar vivo (INC-14)');

-- ── Append-only ─────────────────────────────────────────────────────────────
select throws_ok(
  $$update public.decisiones set motivo = 'reescrito por alguien'
     where reporte_id = '98000000-0000-4000-8000-0000000000a1'$$,
  null, 'una decision no se edita: corregirla es registrar OTRA, y ambas quedan en la cadena');
select throws_ok(
  $$delete from public.decisiones where reporte_id = '98000000-0000-4000-8000-0000000000a1'$$,
  null, 'y no se borra');

-- ── W no aparece: ninguna IA decide ─────────────────────────────────────────
select is(
  (select count(*)::int from pg_policies
    where schemaname='public' and tablename='decisiones' and 'qtpillo_worker' = any(roles)), 0,
  'el rol del worker NO tiene ninguna politica sobre decisiones: ninguna IA decide (L22)');

select * from finish();
rollback;

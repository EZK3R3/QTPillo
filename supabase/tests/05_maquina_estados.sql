-- =============================================================================
-- QTPillo · test 05 · máquinas de estado de reportes y análisis
-- Cubre C08-E1, C08-E2, C09-E1, C10-E3, C11-E2, C14-E2 · valida los lotes 03 y 04
-- =============================================================================
begin;
select * from no_plan();

insert into auth.users (instance_id, id, aud, role, email, created_at, updated_at)
values ('00000000-0000-0000-0000-000000000000',
        '92000000-0000-4000-8000-000000000001', 'authenticated', 'authenticated',
        't05@qtpillo.test', now(), now())
on conflict (id) do nothing;

create or replace function pg_temp.nuevo_reporte(p_id uuid) returns void
language plpgsql as $$
begin
  insert into public.reportes (id, autor_id, ubicacion, aviso_legal_id, consentimiento_hash)
  values (p_id, '92000000-0000-4000-8000-000000000001',
    extensions.st_setsrid(extensions.st_makepoint(-75.5812, 6.2442), 4326)::extensions.geography,
    (select id from public.avisos_legales where vigente_hasta is null),
    (select sha256 from public.avisos_legales where vigente_hasta is null));
end $$;

-- ── Transiciones permitidas ─────────────────────────────────────────────────
select pg_temp.nuevo_reporte('92000000-0000-4000-8000-0000000000a1');
select lives_ok(
  $$update public.reportes set estado = 'en_analisis'
     where id = '92000000-0000-4000-8000-0000000000a1'$$,
  'recibido -> en_analisis');
select lives_ok(
  $$update public.reportes set estado = 'en_revision'
     where id = '92000000-0000-4000-8000-0000000000a1'$$,
  'en_analisis -> en_revision');

-- C14-E2: el número de expediente se asigna una vez y no cambia.
select matches(
  (select numero_expediente from public.reportes where id = '92000000-0000-4000-8000-0000000000a1'),
  '^QTP-[0-9]{4}-[0-9]{6}$',
  'al entrar en revision se asigna un numero con formato QTP-YYYY-NNNNNN (C14-E2)');

select lives_ok(
  $$update public.reportes set estado_cambiado_en = now()
     where id = '92000000-0000-4000-8000-0000000000a1'$$,
  'un UPDATE que no toca estado no dispara el trigger (UPDATE OF estado)');

-- ── C11-E2: la IA nunca aprueba, y nadie mueve el estado a mano ─────────────
select throws_ok(
  $$update public.reportes set estado = 'aprobado'
     where id = '92000000-0000-4000-8000-0000000000a1'$$,
  null,
  'un UPDATE directo a aprobado falla por pg_trigger_depth(): solo decisiones_aplicar '
  'puede llevar un reporte a aprobado (L22, C11-E2)');

select throws_ok(
  $$update public.reportes set estado = 'rechazado'
     where id = '92000000-0000-4000-8000-0000000000a1'$$,
  null, 'lo mismo para rechazado');

-- ── Transiciones prohibidas ─────────────────────────────────────────────────
select pg_temp.nuevo_reporte('92000000-0000-4000-8000-0000000000a2');
select throws_ok(
  $$update public.reportes set estado = 'aprobado'
     where id = '92000000-0000-4000-8000-0000000000a2'$$,
  null, 'recibido -> aprobado no existe');
select throws_ok(
  $$update public.reportes set estado = 'purgado'
     where id = '92000000-0000-4000-8000-0000000000a2'$$,
  null, 'recibido -> purgado no existe: purgado solo se alcanza desde un estado terminal');

select pg_temp.nuevo_reporte('92000000-0000-4000-8000-0000000000a3');
update public.reportes set estado = 'en_analisis' where id = '92000000-0000-4000-8000-0000000000a3';
select throws_ok(
  $$update public.reportes set estado = 'aprobado'
     where id = '92000000-0000-4000-8000-0000000000a3'$$,
  null,
  'en_analisis -> aprobado NO existe: decision_umbral=aceptar lleva a en_revision, '
  'nunca a aprobado (L22, C09-E1)');

-- ── El ancla de retención (INC-14) ──────────────────────────────────────────
select pg_temp.nuevo_reporte('92000000-0000-4000-8000-0000000000a4');
update public.reportes set estado = 'en_analisis' where id = '92000000-0000-4000-8000-0000000000a4';
update public.reportes set estado = 'descartado' where id = '92000000-0000-4000-8000-0000000000a4';
select ok(
  (select decision_final_en is not null from public.reportes
    where id = '92000000-0000-4000-8000-0000000000a4'),
  'descartado fija decision_final_en: un estado terminal sin ancla es un expediente que la '
  'retencion no puede alcanzar (INC-14)');

-- Duplicado automático del worker: también fija el ancla.
select pg_temp.nuevo_reporte('92000000-0000-4000-8000-0000000000a5');
select pg_temp.nuevo_reporte('92000000-0000-4000-8000-0000000000a6');
select throws_ok(
  $$update public.reportes set estado = 'duplicado'
     where id = '92000000-0000-4000-8000-0000000000a5'$$,
  null, 'marcar duplicado sin duplicado_de se rechaza');

update public.reportes
   set duplicado_de = '92000000-0000-4000-8000-0000000000a6', estado = 'duplicado'
 where id = '92000000-0000-4000-8000-0000000000a5';
select ok(
  (select decision_final_en is not null from public.reportes
    where id = '92000000-0000-4000-8000-0000000000a5'),
  'el duplicado automatico TAMBIEN fija el ancla (INC-14): sin ello, sus datos personales '
  'no se purgarian jamas');

-- ── Máquina de estados del análisis ─────────────────────────────────────────
select pg_temp.nuevo_reporte('92000000-0000-4000-8000-0000000000b1');
insert into public.analisis (id, reporte_id, version)
values ('92000000-0000-4000-8000-0000000000c1', '92000000-0000-4000-8000-0000000000b1', 1);

select is(
  (select estado from public.analisis where id = '92000000-0000-4000-8000-0000000000c1'),
  'pendiente'::public.estado_analisis, 'el analisis nace pendiente y encolado');

select throws_ok(
  $$update public.analisis set estado = 'completado'
     where id = '92000000-0000-4000-8000-0000000000c1'$$,
  null, 'pendiente -> completado no existe: nadie declara completado lo que ningun worker tomo');

update public.analisis set estado = 'en_proceso', worker_id = 'w1'
 where id = '92000000-0000-4000-8000-0000000000c1';

select is(
  (select intento from public.analisis where id = '92000000-0000-4000-8000-0000000000c1'), 1::smallint,
  'al pasar a en_proceso se incrementa intento');
select is(
  (select estado from public.reportes where id = '92000000-0000-4000-8000-0000000000b1'),
  'en_analisis'::public.estado_reporte, 'el analisis arrastra el reporte a en_analisis');

select throws_ok(
  $$update public.analisis set estado = 'completado'
     where id = '92000000-0000-4000-8000-0000000000c1'$$,
  null,
  'NO hay «completado vacio»: pasar a completado sin ninguna fila en scores se rechaza');

-- ── Un análisis completado no se reabre ─────────────────────────────────────
insert into public.scores (analisis_id, reporte_id, configuracion_pesos_id,
  configuracion_umbrales_id, configuracion_senales_id, score_bruto, score,
  umbral_bajo, umbral_alto, decision_umbral, score_card)
select '92000000-0000-4000-8000-0000000000c1', '92000000-0000-4000-8000-0000000000b1',
  (select id from public.configuraciones where clave='pesos_senales'    and vigente_hasta is null),
  (select id from public.configuraciones where clave='umbrales_score'   and vigente_hasta is null),
  (select id from public.configuraciones where clave='umbrales_senales' and vigente_hasta is null),
  82.00, 82.00, 40, 70, 'aceptar',
  '{"version":2,"score":82,"score_bruto":82,"decision_umbral":"aceptar","senales":[]}'::jsonb;

select lives_ok(
  $$update public.analisis set estado = 'completado'
     where id = '92000000-0000-4000-8000-0000000000c1'$$,
  'con un score presente, en_proceso -> completado si funciona');

select throws_ok(
  $$update public.analisis set estado = 'pendiente'
     where id = '92000000-0000-4000-8000-0000000000c1'$$,
  null,
  'completado -> cualquier cosa no existe: reprocesar es crear una version N+1, nunca reabrir');

select ok(
  (select duracion_ms is not null from public.analisis
    where id = '92000000-0000-4000-8000-0000000000c1'),
  'al completar queda calculada la duracion extremo a extremo');

-- ── C10-E3 / v3: motivo_omision solo en etapas omitidas ─────────────────────
select throws_ok(
  $$insert into public.analisis_etapas (analisis_id, etapa, orden, estado)
    values ('92000000-0000-4000-8000-0000000000c1','splicing',7,'omitida')$$,
  null, 'una etapa omitida DEBE decir por que (v3)');

select lives_ok(
  $$insert into public.analisis_etapas (analisis_id, etapa, orden, estado, motivo_omision)
    values ('92000000-0000-4000-8000-0000000000c1','splicing',7,'omitida','sin_sospecha_previa')$$,
  'una etapa omitida con motivo se acepta: es el caso NORMAL de la etapa condicional');

select throws_ok(
  $$insert into public.analisis_etapas (analisis_id, etapa, orden, estado, motivo_omision)
    values ('92000000-0000-4000-8000-0000000000c1','recaptura',5,'ok','no_aplica')$$,
  null, 'una etapa que SI corrio no puede llevar motivo_omision');

select * from finish();
rollback;

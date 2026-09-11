-- =============================================================================
-- QTPillo · test 05 · maquinas de estado de reportes y analisis
-- Garantia: un reporte solo recorre las transiciones declaradas, nunca llega a
-- aprobado/rechazado sin una decision humana (ni como validador), los estados terminales
-- fijan el ancla de retencion; una corrida solo termina con score, incompleto exige
-- diagnostico y vuelve a pendiente, y completado no se reabre.
-- =============================================================================
begin;
select * from no_plan();

insert into auth.users (instance_id, id, aud, role, email, created_at, updated_at)
values
 ('00000000-0000-0000-0000-000000000000','05000000-0000-4000-8000-000000000001','authenticated','authenticated','c@t05.test',now(),now()),
 ('00000000-0000-0000-0000-000000000000','05000000-0000-4000-8000-000000000002','authenticated','authenticated','v@t05.test',now(),now())
on conflict (id) do nothing;
update public.perfiles set rol = 'validador' where id = '05000000-0000-4000-8000-000000000002';

create or replace function pg_temp.nuevo_reporte(p_id uuid) returns void
language plpgsql as $$
begin
  insert into public.reportes (id, autor_id, ubicacion, aviso_legal_id, consentimiento_hash)
  values (p_id, '05000000-0000-4000-8000-000000000001',
    extensions.st_setsrid(extensions.st_makepoint(-75.5812, 6.2442), 4326)::extensions.geography,
    (select id from public.avisos_legales where vigente_hasta is null),
    (select sha256 from public.avisos_legales where vigente_hasta is null));
end $$;

-- Helper: reporte + evidencia + corrida completa (senales, score por evidencia, score
-- oficial) con puntaje uniforme p_puntaje. Devuelve el id del analisis.
-- Test-only projection of actual persisted measurements into score_card.v3.
create or replace function pg_temp.card_evidencias(p_analisis uuid) returns jsonb
language sql as $card$
 select jsonb_agg(jsonb_build_object(
 'evidencia_id', e.evidencia_id, 'orden', f.orden, 'score', e.score,
 'score_bruto', e.score_bruto, 'decision_umbral', e.decision_umbral,
 'probabilidad_plagio', e.probabilidad_plagio, 'senales_evaluadas', e.senales_evaluadas,
 'confianza_media', e.confianza_media, 'vetos', e.vetos_aplicados, 'omitidas', e.senales_omitidas,
 'senales', (select jsonb_agg(jsonb_build_object(
 'clave', s.clave, 'familia', s.familia, 'estado_evaluacion', s.estado_evaluacion,
 'motivo_omision', s.motivo_omision, 'valor', s.valor, 'valor_bool', s.valor_bool,
 'puntaje', s.puntaje, 'confianza', s.confianza, 'peso_nominal', s.peso_nominal,
 'peso', s.peso, 'contribucion', s.contribucion, 'penalizacion', s.penalizacion,
 'umbral_aplicado', s.umbral_aplicado, 'modelo_id', s.modelo_id,
 'explicacion', s.explicacion, 'evidencia_salida_id', s.evidencia_salida_id) order by s.clave)
 from antifraude.senales_antifraude s where s.analisis_id=p_analisis and s.evidencia_id=e.evidencia_id)
 ) order by f.orden)
 from antifraude.scores_evidencia e join public.evidencias f on f.id=e.evidencia_id
 where e.analisis_id=p_analisis
$card$;

create or replace function pg_temp.corrida_completa(
  p_reporte uuid, p_autor uuid, p_evidencia uuid, p_puntaje numeric, p_real boolean default false)
returns uuid
language plpgsql as $$
declare
  v_ana    uuid;
  v_perfil uuid;
  v_bajo   numeric;
  v_alto   numeric;
  v_banda  public.decision_umbral;
  v_plagio numeric;
  v_sha    text := repeat(replace(p_evidencia::text, '-', ''), 2);
begin
  insert into public.reportes (id, autor_id, ubicacion, aviso_legal_id, consentimiento_hash)
  values (p_reporte, p_autor,
    extensions.st_setsrid(extensions.st_makepoint(-75.5812, 6.2442), 4326)::extensions.geography,
    (select id from public.avisos_legales where vigente_hasta is null),
    (select sha256 from public.avisos_legales where vigente_hasta is null));
  insert into public.evidencias (id, reporte_id, tipo, orden, bucket, ruta_storage, mime,
                                 tamano_bytes, sha256_servidor, hash_cliente)
  values (p_evidencia, p_reporte, 'original', 1, 'evidencias-originales',
          p_autor::text || '/' || p_reporte::text || '/' || p_evidencia::text || '.jpg',
          'image/jpeg', 500000, v_sha, v_sha);
  insert into public.analisis (reporte_id, version, origen_dato)
  values (p_reporte, 1, case when p_real then 'real' else 'simulado' end::public.origen_dato)
  returning id into v_ana;
  update public.analisis set estado = 'en_proceso', worker_id = 'w-test' where id = v_ana;
  select a.perfil_ejecucion_id into v_perfil from public.analisis a where a.id = v_ana;
  select (cb.valor ->> 'umbral_bajo')::numeric, (cb.valor ->> 'umbral_alto')::numeric
    into v_bajo, v_alto
    from antifraude.perfiles_ejecucion p
    join public.configuraciones cb on cb.id = p.configuracion_bandas_id
   where p.id = v_perfil;
  insert into antifraude.senales_antifraude
    (analisis_id, evidencia_id, familia, clave, valor, valor_bool, puntaje, confianza,
     peso_nominal, peso, modelo_id, explicacion)
  values
    (v_ana, p_evidencia, 'ia_generada',  'ia_generada_prob',   0.30, null, p_puntaje, 0.90, 0.2200, 0.25,
       (select id from public.modelos_ia where clave = 'detector-ia-siglip-dinov2'), 'ia'),
    (v_ana, p_evidencia, 'recaptura',    'moire_fft',          0.20, null, p_puntaje, 0.90, 0.1800, 0.20,
       (select id from public.modelos_ia where clave = 'recaptura-fft-gb'), 'moire'),
    (v_ana, p_evidencia, 'hash_cliente', 'hash_coincide',      null, true, p_puntaje, 1.00, 0.0600, 0.10, null, 'hash'),
    (v_ana, p_evidencia, 'duplicado',    'embedding_near_dup', 0.50, null, p_puntaje, 0.90, 0.0780, 0.15,
       (select id from public.modelos_ia where clave = 'embedding-dinov2-base'), 'dup'),
    (v_ana, p_evidencia, 'duplicado',    'phash_dup',          20,   null, p_puntaje, 0.90, 0.0520, 0.10,
       (select id from public.modelos_ia where clave = 'hash-phash-imagehash'), 'phash'),
    (v_ana, p_evidencia, 'gps_hora',     'gps_en_ciudad',      null, true, p_puntaje, 1.00, 0.0385, 0.20, null, 'gps');
  v_banda  := antifraude.banda_score(p_puntaje, v_bajo, v_alto);
  v_plagio := round((100 - p_puntaje) / 100, 4);
  insert into antifraude.scores_evidencia
    (analisis_id, evidencia_id, score_bruto, score, decision_umbral, probabilidad_plagio,
     senales_evaluadas, confianza_media)
  values (v_ana, p_evidencia, p_puntaje, p_puntaje, v_banda, v_plagio, 6, 0.930);
  insert into antifraude.scores
    (analisis_id, reporte_id, perfil_ejecucion_id, score_bruto, score, umbral_bajo, umbral_alto,
     decision_umbral, revision_sugerida, evidencia_determinante_id, probabilidad_plagio,
     agregacion, score_card)
  values (v_ana, p_reporte, v_perfil, p_puntaje, p_puntaje, v_bajo, v_alto, v_banda, false,
          p_evidencia, v_plagio,
          jsonb_build_object('metodo', 'minimo_con_consenso', 'promedio', p_puntaje,
                             'divergencia', 0, 'revision_sugerida', false,
                             'evidencia_determinante_id', p_evidencia::text),
          jsonb_build_object('version', 3, 'score', p_puntaje, 'score_bruto', p_puntaje,
                             'decision_umbral', v_banda, 'perfil_id', v_perfil::text,
                             'calibrado', false, 'umbral_bajo', v_bajo, 'umbral_alto', v_alto,
                             'perfil_clave', (select clave from antifraude.perfiles_ejecucion where id=v_perfil),
                             'probabilidad_plagio', v_plagio, 'probabilidad_fraude', null,
                             'revision_sugerida', false, 'evidencia_determinante_id', p_evidencia,
                             'senales_evaluadas', 6, 'senales_catalogo', 17,
                             'evidencias', pg_temp.card_evidencias(v_ana),
                             'agregacion', jsonb_build_object('metodo', 'minimo_con_consenso',
                               'promedio', p_puntaje, 'divergencia', 0, 'revision_sugerida', false,
                               'evidencia_determinante_id', p_evidencia),
                             'vetos', '[]'::jsonb, 'omitidas', '[]'::jsonb));
  update public.analisis set estado = 'completado' where id = v_ana;
  return v_ana;
end $$;

-- ═══════════════════════════════════════════════════════════════════════════
-- Reportes
-- ═══════════════════════════════════════════════════════════════════════════
select pg_temp.nuevo_reporte('05000000-0000-4000-8000-0000000000a1');
select lives_ok(
  $$update public.reportes set estado = 'en_analisis' where id = '05000000-0000-4000-8000-0000000000a1'$$,
  'recibido -> en_analisis');
select lives_ok(
  $$update public.reportes set estado = 'en_revision' where id = '05000000-0000-4000-8000-0000000000a1'$$,
  'en_analisis -> en_revision');

select matches(
  (select numero_expediente from public.reportes where id = '05000000-0000-4000-8000-0000000000a1'),
  '^QTP-[0-9]{4}-[0-9]{6}$',
  'al entrar en revision se asigna un numero con formato QTP-YYYY-NNNNNN');
select ok(
  exists (select 1 from public.custodia_eventos
           where reporte_id = '05000000-0000-4000-8000-0000000000a1' and accion = 'expediente_asignado'),
  'la asignacion del numero deja expediente_asignado en la cadena');
select is(
  (select array_agg(accion::text order by secuencia) from public.custodia_eventos
    where reporte_id = '05000000-0000-4000-8000-0000000000a1' and accion = 'estado_cambiado'),
  array['estado_cambiado','estado_cambiado'],
  'cada cambio de estado emite estado_cambiado');
select is(
  (select payload from public.custodia_eventos
    where reporte_id = '05000000-0000-4000-8000-0000000000a1' and accion = 'estado_cambiado'
    order by secuencia limit 1),
  '{"a":"en_analisis","de":"recibido"}'::jsonb,
  'el payload de estado_cambiado lleva de/a');

select lives_ok(
  $$update public.reportes set estado_cambiado_en = now() where id = '05000000-0000-4000-8000-0000000000a1'$$,
  'un UPDATE que no toca estado no dispara la transicion');

-- ── La IA nunca aprueba, y nadie mueve el estado a mano ─────────────────────
select throws_like(
  $$update public.reportes set estado = 'aprobado' where id = '05000000-0000-4000-8000-0000000000a1'$$,
  '%exige una decision humana%',
  'un UPDATE directo a aprobado falla: solo decisiones_aplicar puede llevar un reporte a aprobado');
select throws_like(
  $$update public.reportes set estado = 'rechazado' where id = '05000000-0000-4000-8000-0000000000a1'$$,
  '%exige una decision humana%', 'lo mismo para rechazado');
select throws_like(
  $$update public.reportes set estado = 'devuelto' where id = '05000000-0000-4000-8000-0000000000a1'$$,
  '%exige una decision humana%', 'y para devuelto');

-- Ni siquiera un validador con sesion: no tiene UPDATE sobre reportes.
set local role authenticated;
set local request.jwt.claims to '{"sub":"05000000-0000-4000-8000-000000000002","role":"authenticated"}';
select throws_ok(
  $$update public.reportes set estado = 'aprobado' where id = '05000000-0000-4000-8000-0000000000a1'$$,
  '42501', null,
  'un validador con sesion tampoco puede escribir reportes.estado: aprobar es insertar en decisiones');
reset role; set local request.jwt.claims to '';

-- ── Transiciones prohibidas ─────────────────────────────────────────────────
select pg_temp.nuevo_reporte('05000000-0000-4000-8000-0000000000a2');
select throws_like(
  $$update public.reportes set estado = 'en_revision' where id = '05000000-0000-4000-8000-0000000000a2'$$,
  '%transicion_no_permitida%', 'recibido -> en_revision no existe: primero hay que analizar');
select throws_like(
  $$update public.reportes set estado = 'purgado' where id = '05000000-0000-4000-8000-0000000000a2'$$,
  '%transicion_no_permitida%', 'recibido -> purgado no existe: purgado solo se alcanza desde un estado terminal');
select throws_like(
  $$update public.reportes set estado = 'descartado' where id = '05000000-0000-4000-8000-0000000000a2'$$,
  '%transicion_no_permitida%', 'recibido -> descartado no existe: descartar es un veredicto del analisis');

select pg_temp.nuevo_reporte('05000000-0000-4000-8000-0000000000a3');
update public.reportes set estado = 'en_analisis' where id = '05000000-0000-4000-8000-0000000000a3';
select throws_like(
  $$update public.reportes set estado = 'aprobado' where id = '05000000-0000-4000-8000-0000000000a3'$$,
  '%transicion_no_permitida%',
  'en_analisis -> aprobado NO existe: decision_umbral = aceptar lleva a en_revision, nunca a aprobado');
select throws_like(
  $$update public.reportes set estado = 'recibido' where id = '05000000-0000-4000-8000-0000000000a3'$$,
  '%transicion_no_permitida%', 'no hay retrocesos: en_analisis -> recibido no existe');

-- ── El ancla de retencion ───────────────────────────────────────────────────
select pg_temp.nuevo_reporte('05000000-0000-4000-8000-0000000000a4');
update public.reportes set estado = 'en_analisis' where id = '05000000-0000-4000-8000-0000000000a4';
update public.reportes set estado = 'descartado'  where id = '05000000-0000-4000-8000-0000000000a4';
select ok(
  (select decision_final_en is not null from public.reportes where id = '05000000-0000-4000-8000-0000000000a4'),
  'descartado fija decision_final_en: un estado terminal sin ancla es un expediente que la retencion no alcanza');
select throws_like(
  $$update public.reportes set estado = 'en_revision' where id = '05000000-0000-4000-8000-0000000000a4'$$,
  '%transicion_no_permitida%', 'descartado es terminal (salvo purgado)');
select lives_ok(
  $$update public.reportes set estado = 'purgado', purgado_en = now() where id = '05000000-0000-4000-8000-0000000000a4'$$,
  'descartado -> purgado: la retencion si puede cerrar el expediente');
select ok(
  exists (select 1 from public.custodia_eventos
           where reporte_id = '05000000-0000-4000-8000-0000000000a4' and accion = 'reporte_purgado'),
  'purgar emite reporte_purgado en la cadena');

-- Duplicado automatico del worker: tambien fija el ancla y exige origen.
select pg_temp.nuevo_reporte('05000000-0000-4000-8000-0000000000a5');
select pg_temp.nuevo_reporte('05000000-0000-4000-8000-0000000000a6');
select throws_like(
  $$update public.reportes set estado = 'duplicado' where id = '05000000-0000-4000-8000-0000000000a5'$$,
  '%duplicado_sin_origen%', 'marcar duplicado sin duplicado_de se rechaza');
select throws_ok(
  $$update public.reportes set duplicado_de = '05000000-0000-4000-8000-0000000000a5', estado = 'duplicado'
     where id = '05000000-0000-4000-8000-0000000000a5'$$,
  '23514', null, 'un reporte no puede ser duplicado de si mismo');
update public.reportes
   set duplicado_de = '05000000-0000-4000-8000-0000000000a6', estado = 'duplicado'
 where id = '05000000-0000-4000-8000-0000000000a5';
select ok(
  (select decision_final_en is not null from public.reportes where id = '05000000-0000-4000-8000-0000000000a5'),
  'el duplicado automatico TAMBIEN fija el ancla: sin ello, sus datos personales no se purgarian jamas');
select ok(
  exists (select 1 from public.custodia_eventos
           where reporte_id = '05000000-0000-4000-8000-0000000000a5' and accion = 'duplicado_marcado'
             and payload ->> 'duplicado_de' = '05000000-0000-4000-8000-0000000000a6'),
  'duplicado_marcado cita al reporte original');

-- ═══════════════════════════════════════════════════════════════════════════
-- Analisis
-- ═══════════════════════════════════════════════════════════════════════════
select pg_temp.nuevo_reporte('05000000-0000-4000-8000-0000000000b1');
insert into public.analisis (id, reporte_id, version)
values ('05000000-0000-4000-8000-0000000000c1', '05000000-0000-4000-8000-0000000000b1', 1);

select ok(
  (select estado = 'pendiente' and perfil_ejecucion_id is not null and intento = 0
     from public.analisis where id = '05000000-0000-4000-8000-0000000000c1'),
  'el analisis nace pendiente, con perfil vigente e intento 0');

select throws_like(
  $$update public.analisis set estado = 'completado' where id = '05000000-0000-4000-8000-0000000000c1'$$,
  '%transicion_no_permitida%',
  'pendiente -> completado no existe: nadie declara completado lo que ningun worker tomo');
select throws_like(
  $$update public.analisis set estado = 'incompleto', error_codigo = 'x_y'
     where id = '05000000-0000-4000-8000-0000000000c1'$$,
  '%transicion_no_permitida%', 'pendiente -> incompleto no existe');

-- Sin perfil no se toma.
update public.analisis set perfil_ejecucion_id = null where id = '05000000-0000-4000-8000-0000000000c1';
select throws_like(
  $$update public.analisis set estado = 'en_proceso', worker_id = 'w1'
     where id = '05000000-0000-4000-8000-0000000000c1'$$,
  '%analisis_sin_perfil%', 'pasar a en_proceso sin perfil_ejecucion_id se rechaza');
update public.analisis
   set perfil_ejecucion_id = (select id from antifraude.perfiles_ejecucion where estado = 'vigente' limit 1)
 where id = '05000000-0000-4000-8000-0000000000c1';

update public.analisis set estado = 'en_proceso', worker_id = 'w1'
 where id = '05000000-0000-4000-8000-0000000000c1';

select ok(
  (select intento = 1 and tomado_en is not null and latido_en is not null and iniciado_en is not null
     from public.analisis where id = '05000000-0000-4000-8000-0000000000c1'),
  'al pasar a en_proceso la base estampa intento, tomado_en, latido_en e iniciado_en');
select is(
  (select estado from public.reportes where id = '05000000-0000-4000-8000-0000000000b1'),
  'en_analisis'::public.estado_reporte, 'el analisis arrastra el reporte a en_analisis');
select ok(
  exists (select 1 from public.custodia_eventos
           where reporte_id = '05000000-0000-4000-8000-0000000000b1' and accion = 'analisis_iniciado'),
  'en_proceso emite analisis_iniciado');

select throws_like(
  $$update public.analisis set estado = 'completado' where id = '05000000-0000-4000-8000-0000000000c1'$$,
  '%analisis_sin_score%',
  'NO hay completado vacio: pasar a completado sin fila en antifraude.scores se rechaza');

-- ── incompleto: exige diagnostico y vuelve a pendiente ──────────────────────
select throws_like(
  $$update public.analisis set estado = 'incompleto' where id = '05000000-0000-4000-8000-0000000000c1'$$,
  '%analisis_sin_error_codigo%', 'incompleto sin error_codigo se rechaza: un fin sin diagnostico no sirve');
select throws_like(
  $$update public.analisis set estado = 'fallido' where id = '05000000-0000-4000-8000-0000000000c1'$$,
  '%analisis_sin_error_codigo%', 'fallido sin error_codigo tampoco');

select lives_ok(
  $$update public.analisis set estado = 'incompleto', error_codigo = 'senal_bloqueante_no_calculable'
     where id = '05000000-0000-4000-8000-0000000000c1'$$,
  'en_proceso -> incompleto con error_codigo');
select ok(
  (select finalizado_en is not null from public.analisis where id = '05000000-0000-4000-8000-0000000000c1'),
  'incompleto estampa finalizado_en');
select ok(
  exists (select 1 from public.custodia_eventos
           where reporte_id = '05000000-0000-4000-8000-0000000000b1' and accion = 'analisis_fallido'
             and payload ->> 'resultado' = 'incompleto'),
  'incompleto emite analisis_fallido con resultado = incompleto en el payload');

select throws_like(
  $$update public.analisis set estado = 'completado' where id = '05000000-0000-4000-8000-0000000000c1'$$,
  '%transicion_no_permitida%', 'incompleto -> completado no existe');

select lives_ok(
  $$update public.analisis set estado = 'pendiente' where id = '05000000-0000-4000-8000-0000000000c1'$$,
  'incompleto -> pendiente: la corrida vuelve a ser tomable');
select ok(
  (select finalizado_en is null and tomado_en is null and latido_en is null and intento = 1
     from public.analisis where id = '05000000-0000-4000-8000-0000000000c1'),
  'al reencolar se limpian finalizado_en, tomado_en y latido_en, y el intento se conserva');
select ok(
  exists (select 1 from public.custodia_eventos
           where reporte_id = '05000000-0000-4000-8000-0000000000b1' and accion = 'analisis_reintentado'),
  'volver a pendiente emite analisis_reintentado');

-- pendiente -> cancelado, y cancelado es terminal.
update public.analisis set estado = 'cancelado' where id = '05000000-0000-4000-8000-0000000000c1';
select throws_like(
  $$update public.analisis set estado = 'pendiente' where id = '05000000-0000-4000-8000-0000000000c1'$$,
  '%transicion_no_permitida%', 'cancelado es terminal');

-- ── completado: con score, y no se reabre ───────────────────────────────────
select lives_ok(
  $$select pg_temp.corrida_completa('05000000-0000-4000-8000-0000000000b2',
      '05000000-0000-4000-8000-000000000001', '05000000-0000-4000-8000-0000000000e2', 85)$$,
  'con score presente, en_proceso -> completado funciona');
select is(
  (select estado from public.analisis where reporte_id = '05000000-0000-4000-8000-0000000000b2'),
  'completado'::public.estado_analisis, 'la corrida queda completada');
select ok(
  (select duracion_ms is not null and duracion_ms >= 0 from public.analisis
    where reporte_id = '05000000-0000-4000-8000-0000000000b2'),
  'al completar queda calculada la duracion extremo a extremo');
select is(
  (select estado from public.reportes where id = '05000000-0000-4000-8000-0000000000b2'),
  'en_revision'::public.estado_reporte,
  'con decision_umbral = aceptar el reporte pasa a en_revision, NUNCA a aprobado');
select throws_like(
  $$update public.analisis set estado = 'pendiente' where reporte_id = '05000000-0000-4000-8000-0000000000b2'$$,
  '%transicion_no_permitida%',
  'completado -> cualquier cosa no existe: reprocesar es crear una version N+1, nunca reabrir');

-- ── analisis_etapas: motivo_omision solo en etapas omitidas ─────────────────
select throws_ok(
  $$insert into public.analisis_etapas (analisis_id, etapa, orden, estado)
    select id, 'splicing', 7, 'omitida' from public.analisis where reporte_id = '05000000-0000-4000-8000-0000000000b2'$$,
  '23514', null, 'una etapa omitida DEBE decir por que');
select lives_ok(
  $$insert into public.analisis_etapas (analisis_id, etapa, orden, estado, motivo_omision)
    select id, 'splicing', 7, 'omitida', 'sin_sospecha_previa' from public.analisis where reporte_id = '05000000-0000-4000-8000-0000000000b2'$$,
  'una etapa omitida con motivo se acepta: es el caso NORMAL de la etapa condicional');
select throws_ok(
  $$insert into public.analisis_etapas (analisis_id, etapa, orden, estado, motivo_omision)
    select id, 'recaptura', 5, 'ok', 'no_aplica' from public.analisis where reporte_id = '05000000-0000-4000-8000-0000000000b2'$$,
  '23514', null, 'una etapa que SI corrio no puede llevar motivo_omision');
select throws_ok(
  $$insert into public.analisis_etapas (analisis_id, etapa, orden, estado, motivo_omision)
    select id, 'contexto', 3, 'omitida', 'porque_si' from public.analisis where reporte_id = '05000000-0000-4000-8000-0000000000b2'$$,
  '23514', null, 'el motivo de omision es un dominio cerrado');

select * from finish();
rollback;

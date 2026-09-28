-- =============================================================================
-- QTPillo · test 08 · decision humana
-- Garantia: aprobado/rechazado/devuelto/duplicado SOLO se alcanzan con una fila en
-- decisiones, firmada por una persona con rol de validacion distinta del autor, con el
-- score oficial (antifraude.scores) delante; esa fila entra por registrar_decision_api()
-- como qtpillo_api con los claims verificados del validador (ninguna sesion tiene INSERT
-- directo); devolver crea una corrida N+1; las decisiones son append-only y el worker no
-- tiene ninguna via.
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

insert into auth.users (instance_id, id, aud, role, email, created_at, updated_at)
values
 ('00000000-0000-0000-0000-000000000000','08000000-0000-4000-8000-000000000001','authenticated','authenticated','autor@t08.test',now(),now()),
 ('00000000-0000-0000-0000-000000000000','08000000-0000-4000-8000-000000000002','authenticated','authenticated','val@t08.test',now(),now()),
 ('00000000-0000-0000-0000-000000000000','08000000-0000-4000-8000-000000000003','authenticated','authenticated','otro@t08.test',now(),now())
on conflict (id) do nothing;
update public.perfiles set rol = 'validador' where id = '08000000-0000-4000-8000-000000000002';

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

-- Cinco reportes en revision (score 55 = banda revisar) del mismo autor.
select pg_temp.corrida_completa(('08000000-0000-4000-8000-0000000000a' || n::text)::uuid,
  '08000000-0000-4000-8000-000000000001', ('08000000-0000-4000-8000-0000000000e' || n::text)::uuid, 55)
  from generate_series(1, 5) as n;

select is(
  (select count(*)::int from public.reportes
    where autor_id = '08000000-0000-4000-8000-000000000001' and estado = 'en_revision'
      and score_vigente_id is not null), 5,
  'los cinco reportes estan en revision con score oficial fijado por la base');

-- ── Aprobar ─────────────────────────────────────────────────────────────────
-- Cabeza de la cadena de a1 antes de decidir: la ventana de eventos de la decision.
do $$ begin
  perform set_config('qtpillo.t08_cabeza_a1', (select max(secuencia)::text from public.custodia_eventos
    where reporte_id = '08000000-0000-4000-8000-0000000000a1'), true);
end $$;
-- La decision entra por la API: transaccion como qtpillo_api con los claims verificados del
-- validador y registrar_decision_api(); las sesiones no tienen INSERT directo (lote 50).
set local role qtpillo_api;
set local request.jwt.claims to '{"sub":"08000000-0000-4000-8000-000000000002","role":"authenticated"}';

select lives_ok(
  $$select * from public.registrar_decision_api('08000000-0000-4000-8000-0000000000a1',
      jsonb_build_object('accion', 'aprobar', 'codigo_confirmado', 'C.02', 'literal_confirmado', 'a',
        'motivo', 'Vehiculo claramente sobre el anden, placa legible.',
        'score_id', (select score_vigente_id from public.reportes where id = '08000000-0000-4000-8000-0000000000a1')))$$,
  'un validador aprueba por la API un reporte en revision citando el score oficial');
reset role; set local request.jwt.claims to '';

select is(
  (select estado from public.reportes where id = '08000000-0000-4000-8000-0000000000a1'),
  'aprobado'::public.estado_reporte, 'el trigger llevo el reporte a aprobado');
select ok(
  (select decision_final_en is not null from public.reportes where id = '08000000-0000-4000-8000-0000000000a1'),
  'aprobar fija el ancla de retencion');
select is(
  (select fuente from public.clasificaciones c
    join public.reportes r on r.clasificacion_vigente_id = c.id
   where r.id = '08000000-0000-4000-8000-0000000000a1'),
  'humano'::public.fuente_clasificacion,
  'la clasificacion VIGENTE es la humana: la palabra final es de la persona, no de la IA');
select ok(
  (select confianza = 1 and codigo_infraccion = 'C.02' and literal = 'a' and creado_por = '08000000-0000-4000-8000-000000000002'
     from public.clasificaciones where reporte_id = '08000000-0000-4000-8000-0000000000a1' and fuente = 'humano'),
  'la clasificacion humana tiene confianza 1, el codigo confirmado y la firma del validador');
select ok(
  exists (select 1 from public.custodia_eventos
           where reporte_id = '08000000-0000-4000-8000-0000000000a1' and accion = 'decision_registrada'
             and actor_tipo = 'validador' and actor_id = '08000000-0000-4000-8000-000000000002'),
  'la decision deja su evento en la cadena, firmado por el validador');
select ok(
  (select payload ? 'hash_motivo' and not (payload ? 'motivo') and payload ->> 'score_id' <> ''
     from public.custodia_eventos
    where reporte_id = '08000000-0000-4000-8000-0000000000a1' and accion = 'decision_registrada'),
  'el motivo va HASHEADO (motivo es clave prohibida) y el payload cita el score_id');
select is(
  (select array_agg(accion::text order by secuencia) from public.custodia_eventos
    where reporte_id = '08000000-0000-4000-8000-0000000000a1'
      and accion in ('clasificacion_generada','decision_registrada','estado_cambiado')
      and secuencia > current_setting('qtpillo.t08_cabeza_a1')::int),
  array['clasificacion_generada','estado_cambiado','decision_registrada'],
  'la decision encadena clasificacion_generada, estado_cambiado (-> aprobado) y decision_registrada');
select ok(
  exists (select 1 from public.auditoria_log
           where reporte_id = '08000000-0000-4000-8000-0000000000a1' and accion = 'decision.aprobar'
             and actor_id = '08000000-0000-4000-8000-000000000002'),
  'y su entrada en auditoria_log');
select ok(
  (select integra from public.verificar_cadena('08000000-0000-4000-8000-0000000000a1')),
  'la cadena sigue integra tras la decision');

-- ── Quien NO puede decidir ──────────────────────────────────────────────────
select throws_like(
  $$insert into public.decisiones (reporte_id, validador_id, accion, score_id, motivo, categoria_motivo)
    values ('08000000-0000-4000-8000-0000000000a2', '08000000-0000-4000-8000-000000000003',
            'rechazar',
            (select score_vigente_id from public.reportes where id = '08000000-0000-4000-8000-0000000000a2'),
            'No procede porque el vehiculo estaba en movimiento.', 'no_es_infraccion')$$,
  '%decision_no_autorizada%', 'quien no tiene rol de validacion no puede decidir (aunque lo intente el owner)');

update public.perfiles set rol = 'validador' where id = '08000000-0000-4000-8000-000000000001';
select throws_like(
  $$insert into public.decisiones (reporte_id, validador_id, accion, score_id, motivo, categoria_motivo)
    values ('08000000-0000-4000-8000-0000000000a2', '08000000-0000-4000-8000-000000000001',
            'rechazar',
            (select score_vigente_id from public.reportes where id = '08000000-0000-4000-8000-0000000000a2'),
            'No procede porque el vehiculo estaba en movimiento.', 'no_es_infraccion')$$,
  '%decision_autoevaluacion%', 'NADIE decide sobre su propio reporte, aunque tenga rol de validador');
update public.perfiles set rol = 'ciudadano' where id = '08000000-0000-4000-8000-000000000001';

-- Sin INSERT para las sesiones (lote 50): firmar a nombre de otro, o decidir sin rol, se
-- rechaza por privilegio antes de que la RLS o los triggers tengan que juzgarlo.
set local role authenticated;
set local request.jwt.claims to '{"sub":"08000000-0000-4000-8000-000000000002","role":"authenticated"}';
select throws_ok(
  $$insert into public.decisiones (reporte_id, validador_id, accion, score_id, motivo, categoria_motivo)
    values ('08000000-0000-4000-8000-0000000000a2', '08000000-0000-4000-8000-000000000003',
            'rechazar',
            (select score_vigente_id from public.reportes where id = '08000000-0000-4000-8000-0000000000a2'),
            'Intento de firmar en nombre de otra persona.', 'no_es_infraccion')$$,
  '42501', null, 'un validador no inserta decisiones directamente, ni a nombre de otro: sin privilegio INSERT');
reset role; set local request.jwt.claims to '';

set local role authenticated;
set local request.jwt.claims to '{"sub":"08000000-0000-4000-8000-000000000003","role":"authenticated"}';
select throws_ok(
  $$insert into public.decisiones (reporte_id, validador_id, accion, score_id, motivo, categoria_motivo)
    values ('08000000-0000-4000-8000-0000000000a2', '08000000-0000-4000-8000-000000000003',
            'rechazar',
            (select score_vigente_id from public.reportes where id = '08000000-0000-4000-8000-0000000000a2'),
            'Un ciudadano intentando decidir.', 'no_es_infraccion')$$,
  '42501', null, 'un ciudadano con sesion tampoco: ninguna sesion tiene INSERT sobre decisiones');
reset role; set local request.jwt.claims to '';

-- ── Los CHECK de la decision ────────────────────────────────────────────────
select throws_ok(
  $$insert into public.decisiones (reporte_id, validador_id, accion, score_id, motivo)
    values ('08000000-0000-4000-8000-0000000000a2', '08000000-0000-4000-8000-000000000002', 'aprobar',
            (select score_vigente_id from public.reportes where id = '08000000-0000-4000-8000-0000000000a2'),
            'Motivo suficientemente largo para el CHECK.')$$,
  '23514', null, 'aprobar sin codigo_confirmado se rechaza: la imputacion no puede quedar indeterminada');
select throws_ok(
  $$insert into public.decisiones (reporte_id, validador_id, accion, score_id, motivo)
    values ('08000000-0000-4000-8000-0000000000a2', '08000000-0000-4000-8000-000000000002', 'rechazar',
            (select score_vigente_id from public.reportes where id = '08000000-0000-4000-8000-0000000000a2'),
            'Motivo suficientemente largo para el CHECK.')$$,
  '23514', null, 'rechazar sin categoria_motivo se rechaza');
select throws_ok(
  $$insert into public.decisiones (reporte_id, validador_id, accion, score_id, codigo_confirmado, motivo)
    values ('08000000-0000-4000-8000-0000000000a2', '08000000-0000-4000-8000-000000000002', 'aprobar',
            (select score_vigente_id from public.reportes where id = '08000000-0000-4000-8000-0000000000a2'),
            'C.02', 'corto')$$,
  '23514', null, 'un motivo de menos de 10 caracteres se rechaza');
select throws_ok(
  $$insert into public.decisiones (reporte_id, validador_id, accion, codigo_confirmado, motivo)
    values ('08000000-0000-4000-8000-0000000000a2', '08000000-0000-4000-8000-000000000002', 'aprobar',
            'C.02', 'Aprobar sin tener el score delante.')$$,
  '23514', null, 'aprobar sin score_id se rechaza: la persona decide con el score oficial delante');
select throws_ok(
  $$insert into public.decisiones (reporte_id, validador_id, accion, score_id, codigo_confirmado, motivo)
    values ('08000000-0000-4000-8000-0000000000a2', '08000000-0000-4000-8000-000000000002', 'aprobar',
            gen_random_uuid(), 'C.02', 'Score inventado que no existe.')$$,
  '23503', null, 'score_id referencia antifraude.scores: un score inexistente falla por FK');
select throws_ok(
  $$insert into public.decisiones (reporte_id, validador_id, accion, score_id, codigo_confirmado,
      literal_confirmado, motivo)
    values ('08000000-0000-4000-8000-0000000000a2', '08000000-0000-4000-8000-000000000002', 'aprobar',
            (select score_vigente_id from public.reportes where id = '08000000-0000-4000-8000-0000000000a2'),
            'C.02', 'z', 'Literal que no existe para C.02.')$$,
  '23503', null, 'un literal confirmado inexistente falla por la FK compuesta');
select throws_ok(
  $$insert into public.decisiones (reporte_id, validador_id, accion, score_id, motivo, categoria_motivo, via)
    values ('08000000-0000-4000-8000-0000000000a2', '08000000-0000-4000-8000-000000000002', 'rechazar',
            (select score_vigente_id from public.reportes where id = '08000000-0000-4000-8000-0000000000a2'),
            'Decision via MCP sin cliente de integracion.', 'no_es_infraccion', 'mcp')$$,
  '23514', null, 'via = mcp exige cliente_integracion_id: toda decision externa cita quien la trajo');
select throws_ok(
  $$insert into public.decisiones (reporte_id, validador_id, accion, score_id, motivo)
    values ('08000000-0000-4000-8000-0000000000a2', '08000000-0000-4000-8000-000000000002', 'marcar_duplicado',
            (select score_vigente_id from public.reportes where id = '08000000-0000-4000-8000-0000000000a2'),
            'Duplicado sin decir de cual.')$$,
  '23514', null, 'marcar_duplicado exige reporte_duplicado_de');

-- Estado incorrecto: un reporte recibido no se decide.
insert into public.reportes (id, autor_id, ubicacion, aviso_legal_id, consentimiento_hash)
values ('08000000-0000-4000-8000-0000000000b1', '08000000-0000-4000-8000-000000000001',
        extensions.st_setsrid(extensions.st_makepoint(-75.5812, 6.2442), 4326)::extensions.geography,
        (select id from public.avisos_legales where vigente_hasta is null),
        (select sha256 from public.avisos_legales where vigente_hasta is null));
select throws_like(
  $$insert into public.decisiones (reporte_id, validador_id, accion, score_id, motivo, categoria_motivo)
    values ('08000000-0000-4000-8000-0000000000b1', '08000000-0000-4000-8000-000000000002', 'rechazar',
            (select score_vigente_id from public.reportes where id = '08000000-0000-4000-8000-0000000000a2'),
            'Rechazar algo que aun no se analizo.', 'no_es_infraccion')$$,
  '%decision_estado_invalido%', 'rechazar exige el reporte en_revision');

-- ── Devolver reabre el caso con una corrida NUEVA ───────────────────────────
select is(
  (select count(*)::int from public.analisis where reporte_id = '08000000-0000-4000-8000-0000000000a2'), 1,
  'antes de devolver hay una sola corrida');

set local role qtpillo_api;
set local request.jwt.claims to '{"sub":"08000000-0000-4000-8000-000000000002","role":"authenticated"}';
select lives_ok(
  $$select * from public.registrar_decision_api('08000000-0000-4000-8000-0000000000a2',
      '{"accion":"devolver","categoria_motivo":"datos_incompletos","motivo":"Falta el contexto climatico; reprocesar la corrida."}')$$,
  'devolver por la API no exige score_id en la solicitud');
reset role; set local request.jwt.claims to '';

select is(
  (select estado from public.reportes where id = '08000000-0000-4000-8000-0000000000a2'),
  'devuelto'::public.estado_reporte, 'el reporte queda devuelto');
select is(
  (select count(*)::int from public.analisis where reporte_id = '08000000-0000-4000-8000-0000000000a2'), 2,
  'devolver crea una corrida version 2: nunca se reabre la anterior');
select ok(
  (select estado = 'pendiente' and perfil_ejecucion_id is not null and intento = 0
     from public.analisis where reporte_id = '08000000-0000-4000-8000-0000000000a2' and version = 2),
  'la v2 nace pendiente, con el perfil vigente, lista para el worker');
select is(
  (select estado from public.analisis where reporte_id = '08000000-0000-4000-8000-0000000000a2' and version = 1),
  'completado'::public.estado_analisis, 'la v1 sigue completada: su score es historia');
select ok(
  (select decision_final_en is null from public.reportes where id = '08000000-0000-4000-8000-0000000000a2'),
  'devolver NO fija el ancla de retencion: el caso vuelve a estar vivo');
select ok(
  exists (select 1 from public.custodia_eventos
           where reporte_id = '08000000-0000-4000-8000-0000000000a2' and accion = 'analisis_encolado'
             and (payload ->> 'version')::int = 2),
  'la v2 emite analisis_encolado con version 2');
select throws_like(
  $$insert into public.decisiones (reporte_id, validador_id, accion, score_id, codigo_confirmado, motivo)
    values ('08000000-0000-4000-8000-0000000000a2', '08000000-0000-4000-8000-000000000002', 'aprobar',
            (select score_vigente_id from public.reportes where id = '08000000-0000-4000-8000-0000000000a2'),
            'C.02', 'Aprobar un reporte devuelto.')$$,
  '%decision_estado_invalido%', 'un reporte devuelto no se aprueba hasta que vuelva a revision');

-- ── Rechazar y marcar duplicado ─────────────────────────────────────────────
set local role qtpillo_api;
set local request.jwt.claims to '{"sub":"08000000-0000-4000-8000-000000000002","role":"authenticated"}';
select lives_ok(
  $$select * from public.registrar_decision_api('08000000-0000-4000-8000-0000000000a3',
      jsonb_build_object('accion', 'rechazar', 'categoria_motivo', 'fraude_sospechado',
        'motivo', 'La imagen presenta patron de muare compatible con foto de pantalla.',
        'score_id', (select score_vigente_id from public.reportes where id = '08000000-0000-4000-8000-0000000000a3')))$$,
  'rechazar por la API con categoria y motivo');
select lives_ok(
  $$select * from public.registrar_decision_api('08000000-0000-4000-8000-0000000000a4',
      jsonb_build_object('accion', 'marcar_duplicado', 'reporte_duplicado_de', '08000000-0000-4000-8000-0000000000a1',
        'motivo', 'Misma escena y misma placa que el expediente ya aprobado.',
        'score_id', (select score_vigente_id from public.reportes where id = '08000000-0000-4000-8000-0000000000a4')))$$,
  'marcar duplicado por la API citando el original');
reset role; set local request.jwt.claims to '';

select ok(
  (select estado = 'rechazado' and decision_final_en is not null and clasificacion_vigente_id is null
     from public.reportes where id = '08000000-0000-4000-8000-0000000000a3'),
  'rechazado fija el ancla y no crea clasificacion humana');
select ok(
  (select estado = 'duplicado' and duplicado_de = '08000000-0000-4000-8000-0000000000a1'
      and decision_final_en is not null
     from public.reportes where id = '08000000-0000-4000-8000-0000000000a4'),
  'duplicado fija duplicado_de y el ancla de retencion');
select ok(
  exists (select 1 from public.custodia_eventos
           where reporte_id = '08000000-0000-4000-8000-0000000000a4' and accion = 'duplicado_marcado'),
  'marcar duplicado emite duplicado_marcado');

-- ── Append-only ─────────────────────────────────────────────────────────────
select throws_like(
  $$update public.decisiones set motivo = 'reescrito por alguien'
     where reporte_id = '08000000-0000-4000-8000-0000000000a1'$$,
  '%mutacion_prohibida%', 'una decision no se edita: corregirla es registrar OTRA, y ambas quedan en la cadena');
select throws_like(
  $$delete from public.decisiones where reporte_id = '08000000-0000-4000-8000-0000000000a1'$$,
  '%mutacion_prohibida%', 'y no se borra');

set local role authenticated;
set local request.jwt.claims to '{"sub":"08000000-0000-4000-8000-000000000002","role":"authenticated"}';
select throws_ok(
  $$update public.decisiones set motivo = 'reescrito' where reporte_id = '08000000-0000-4000-8000-0000000000a1'$$,
  '42501', null, 'el validador no tiene UPDATE sobre decisiones (REVOKE)');
-- Sobre los reportes del fixture: la base puede traer otras decisiones.
select is((select count(*)::int from public.decisiones
            where reporte_id::text like '08000000-0000-4000-8000-%'), 4, 'el validador ve las cuatro decisiones');
reset role; set local request.jwt.claims to '';

-- El autor conoce el resultado de sus reportes por v_mis_reportes; la tabla decisiones, con
-- el motivo y el validador, no es superficie del ciudadano. Otro ciudadano no ve nada.
set local role authenticated;
set local request.jwt.claims to '{"sub":"08000000-0000-4000-8000-000000000001","role":"authenticated"}';
select is((select count(*)::int from public.decisiones), 0,
  'el autor no lee la tabla decisiones: ni el motivo ni el validador son superficie del ciudadano');
select is((select decision_accion from public.v_mis_reportes where reporte_id = '08000000-0000-4000-8000-0000000000a1'),
  'aprobar'::public.accion_decision, 'y sabe por v_mis_reportes que su reporte se aprobo');
reset role; set local request.jwt.claims to '';
set local role authenticated;
set local request.jwt.claims to '{"sub":"08000000-0000-4000-8000-000000000003","role":"authenticated"}';
select is((select count(*)::int from public.decisiones), 0, 'otro ciudadano no ve ninguna');
select is((select count(*)::int from public.v_mis_reportes where reporte_id = '08000000-0000-4000-8000-0000000000a1'), 0,
  'ni el reporte ajeno en v_mis_reportes');
reset role; set local request.jwt.claims to '';

-- ── Ninguna IA decide ───────────────────────────────────────────────────────
select is(
  (select count(*)::int from pg_policies
    where schemaname = 'public' and tablename = 'decisiones' and 'qtpillo_worker' = any(roles)), 0,
  'el rol del worker NO tiene ninguna politica sobre decisiones');
set local role qtpillo_worker;
select throws_ok(
  $$insert into public.decisiones (reporte_id, validador_id, accion, score_id, codigo_confirmado, motivo)
    values ('08000000-0000-4000-8000-0000000000a5', '08000000-0000-4000-8000-000000000002', 'aprobar',
            (select score_vigente_id from public.reportes where id = '08000000-0000-4000-8000-0000000000a5'),
            'C.02', 'La IA aprueba por su cuenta.')$$,
  '42501', null, 'el worker no puede insertar en decisiones');
reset role; set local request.jwt.claims to '';

-- =============================================================================
-- E15 · lote 98: cerrar el bucle del error de análisis tras una devolución fallida
-- Primer error y versión aislada solo devuelven; la recurrencia real (devolución +
-- corrida fallida/incompleta posterior) solo rechaza, sin score, con las dos categorías
-- permitidas, y fija el ancla de retención.
-- =============================================================================
set local request.jwt.claims to '';

-- R4: primer error (una corrida incompleta, sin devolución previa) y R6: en revisión con
-- score. Se arman con el cierre definitivo ya probado (marcar_analisis_incompleto_definitivo).
insert into public.reportes (id, autor_id, ubicacion, aviso_legal_id, consentimiento_hash)
values
 ('08000000-0000-4000-8000-0000000000f4', '08000000-0000-4000-8000-000000000003',
  extensions.st_setsrid(extensions.st_makepoint(-75.5812, 6.2442), 4326)::extensions.geography,
  (select id from public.avisos_legales where vigente_hasta is null),
  (select sha256 from public.avisos_legales where vigente_hasta is null)),
 ('08000000-0000-4000-8000-0000000000f5', '08000000-0000-4000-8000-000000000003',
  extensions.st_setsrid(extensions.st_makepoint(-75.5812, 6.2442), 4326)::extensions.geography,
  (select id from public.avisos_legales where vigente_hasta is null),
  (select sha256 from public.avisos_legales where vigente_hasta is null)),
 ('08000000-0000-4000-8000-0000000000f3', '08000000-0000-4000-8000-000000000001',
  extensions.st_setsrid(extensions.st_makepoint(-75.5812, 6.2442), 4326)::extensions.geography,
  (select id from public.avisos_legales where vigente_hasta is null),
  (select sha256 from public.avisos_legales where vigente_hasta is null));
update public.reportes set estado = 'en_analisis'
 where id in ('08000000-0000-4000-8000-0000000000f3','08000000-0000-4000-8000-0000000000f4',
              '08000000-0000-4000-8000-0000000000f5');
insert into public.analisis (reporte_id, version, estado, finalizado_en, error_codigo)
values
 ('08000000-0000-4000-8000-0000000000f3', 1, 'incompleto', now() - interval '2 hours', 'senal_bloqueante_no_calculable'),
 ('08000000-0000-4000-8000-0000000000f3', 2, 'incompleto', now() - interval '2 hours', 'senal_bloqueante_no_calculable'),
 ('08000000-0000-4000-8000-0000000000f4', 1, 'incompleto', now() - interval '2 hours', 'senal_bloqueante_no_calculable');
update public.reportes set estado = 'error_analisis'
 where id in ('08000000-0000-4000-8000-0000000000f3','08000000-0000-4000-8000-0000000000f4');
-- R6: en revision con score oficial (corrida completa), para el rechazo ordinario sin score.
select pg_temp.corrida_completa('08000000-0000-4000-8000-0000000000f6',
  '08000000-0000-4000-8000-000000000003', '08000000-0000-4000-8000-0000000000d6', 55);

select ok(not public.es_error_analisis_recurrente('08000000-0000-4000-8000-0000000000f4'),
  'una sola corrida incompleta sin devolucion previa NO es recurrencia');
select ok(not public.es_error_analisis_recurrente('08000000-0000-4000-8000-0000000000f3'),
  'version > 1 sin decision devolver tampoco acredita la recurrencia');

-- Primer error: rechazar se bloquea; devolver sigue siendo la salida.
select throws_like(
  $$insert into public.decisiones (reporte_id, validador_id, accion, categoria_motivo, motivo)
    values ('08000000-0000-4000-8000-0000000000f4', '08000000-0000-4000-8000-000000000002',
            'rechazar', 'evidencia_insuficiente', 'No se pudo verificar el primer error de analisis.')$$,
  '%decision_estado_invalido%', 'el primer error de analisis no admite rechazar (solo devolver)');
select lives_ok(
  $$insert into public.decisiones (reporte_id, validador_id, accion, categoria_motivo, motivo)
    values ('08000000-0000-4000-8000-0000000000f4', '08000000-0000-4000-8000-000000000002',
            'devolver', 'datos_incompletos', 'Primera devolucion para reprocesar el analisis.')$$,
  'el primer error de analisis si admite devolver');

-- Version aislada (v2 sin devolver): rechazar tampoco entra.
select throws_like(
  $$insert into public.decisiones (reporte_id, validador_id, accion, categoria_motivo, motivo)
    values ('08000000-0000-4000-8000-0000000000f3', '08000000-0000-4000-8000-000000000002',
            'rechazar', 'evidencia_insuficiente', 'Rechazar una version alta sin devolucion previa.')$$,
  '%decision_estado_invalido%', 'version > 1 sin devolver no habilita el rechazo excepcional');

-- Rechazo ordinario sin score en en_revision: sigue fallando.
select throws_like(
  $$insert into public.decisiones (reporte_id, validador_id, accion, categoria_motivo, motivo)
    values ('08000000-0000-4000-8000-0000000000f6', '08000000-0000-4000-8000-000000000002',
            'rechazar', 'evidencia_insuficiente', 'Rechazo ordinario sin citar el score vigente.')$$,
  '%decision_score_requerido%', 'un rechazo ordinario sin score sigue fallando');

-- ── Recurrencia real: devolucion + corrida posterior fallida ────────────────
-- R1 y R2: en revision con score, devueltos, reanalisis cerrado como incompleto.
select pg_temp.corrida_completa('08000000-0000-4000-8000-0000000000f1',
  '08000000-0000-4000-8000-000000000001', '08000000-0000-4000-8000-0000000000d1', 55);
select pg_temp.corrida_completa('08000000-0000-4000-8000-0000000000f2',
  '08000000-0000-4000-8000-000000000001', '08000000-0000-4000-8000-0000000000d2', 55);
set local role qtpillo_api;
set local request.jwt.claims to '{"sub":"08000000-0000-4000-8000-000000000002","role":"authenticated"}';
select lives_ok(
  $$select * from public.registrar_decision_api('08000000-0000-4000-8000-0000000000f1',
      '{"accion":"devolver","categoria_motivo":"datos_incompletos","motivo":"Primera devolucion del expediente f1."}')$$,
  'R1: se devuelve la primera vez');
select lives_ok(
  $$select * from public.registrar_decision_api('08000000-0000-4000-8000-0000000000f2',
      '{"accion":"devolver","categoria_motivo":"datos_incompletos","motivo":"Primera devolucion del expediente f2."}')$$,
  'R2: se devuelve la primera vez');
reset role; set local request.jwt.claims to '';
-- El worker toma cada v2 (nace pendiente) y la cierra de forma definitiva.
update public.analisis set estado = 'en_proceso'
 where reporte_id = '08000000-0000-4000-8000-0000000000f1' and version = 2;
update public.analisis set estado = 'en_proceso'
 where reporte_id = '08000000-0000-4000-8000-0000000000f2' and version = 2;
set local role qtpillo_worker;
select public.marcar_analisis_incompleto_definitivo(
  (select id from public.analisis where reporte_id = '08000000-0000-4000-8000-0000000000f1' and version = 2),
  'reanalisis_fallido', 'El reanalisis de f1 volvio a fallar.');
select public.marcar_analisis_incompleto_definitivo(
  (select id from public.analisis where reporte_id = '08000000-0000-4000-8000-0000000000f2' and version = 2),
  'reanalisis_fallido', 'El reanalisis de f2 volvio a fallar.');
reset role;

select ok(public.es_error_analisis_recurrente('08000000-0000-4000-8000-0000000000f1'),
  'R1: devolucion + corrida posterior incompleta acredita la recurrencia');
select is(
  (select estado::text from public.reportes where id = '08000000-0000-4000-8000-0000000000f1'),
  'error_analisis', 'R1 vuelve a estar en error_analisis');

-- R1: solo rechazar; las otras tres y la categoria libre del rechazo se bloquean.
select throws_like(
  $$insert into public.decisiones (reporte_id, validador_id, accion, categoria_motivo, motivo)
    values ('08000000-0000-4000-8000-0000000000f1', '08000000-0000-4000-8000-000000000002',
            'devolver', 'datos_incompletos', 'Segunda devolucion desde la recurrencia.')$$,
  '%decision_estado_invalido%', 'la recurrencia no admite una segunda devolucion');
select throws_like(
  $$insert into public.decisiones (reporte_id, validador_id, accion, codigo_confirmado, motivo)
    values ('08000000-0000-4000-8000-0000000000f1', '08000000-0000-4000-8000-000000000002',
            'aprobar', 'C.02', 'Aprobar pese al reanalisis fallido.')$$,
  '%decision_estado_invalido%', 'la recurrencia no admite aprobar');
select throws_like(
  $$insert into public.decisiones (reporte_id, validador_id, accion, categoria_motivo, motivo)
    values ('08000000-0000-4000-8000-0000000000f1', '08000000-0000-4000-8000-000000000002',
            'rechazar', 'fraude_sospechado', 'Describir el fallo tecnico como sospecha de fraude.')$$,
  '%decision_categoria_invalida%', 'el rechazo excepcional no admite describir fraude');

-- R1: el rechazo excepcional con categoria designada, sin score, es la salida.
set local role qtpillo_api;
set local request.jwt.claims to '{"sub":"08000000-0000-4000-8000-000000000002","role":"authenticated"}';
select lives_ok(
  $$select * from public.registrar_decision_api('08000000-0000-4000-8000-0000000000f1',
      jsonb_build_object('accion', 'rechazar', 'categoria_motivo', 'evidencia_insuficiente',
        'motivo', 'No fue posible verificar el expediente tras el reanalisis fallido.',
        'score_id', (select score_vigente_id from public.reportes where id = '08000000-0000-4000-8000-0000000000f1')))$$,
  'el rechazo excepcional cita el score historico y la API lo registra');
reset role; set local request.jwt.claims to '';

select is(
  (select d.accion::text || '|' || d.categoria_motivo::text || '|' || coalesce(d.score_id::text, 'null')
     from public.decisiones d
    where d.reporte_id = '08000000-0000-4000-8000-0000000000f1' and d.accion = 'rechazar'),
  'rechazar|evidencia_insuficiente|null',
  'el rechazo excepcional persiste con score_id nulo aunque el reporte tenia score historico');
select ok(
  (select estado = 'rechazado' and decision_final_en is not null
     from public.reportes where id = '08000000-0000-4000-8000-0000000000f1'),
  'el rechazo excepcional cierra el reporte y fija el ancla de retencion');
select ok(
  (select integra from public.verificar_cadena('08000000-0000-4000-8000-0000000000f1')),
  'la cadena de R1 sigue integra tras el rechazo excepcional');
select ok(
  exists (select 1 from public.custodia_eventos ce
           where ce.reporte_id = '08000000-0000-4000-8000-0000000000f1'
             and ce.accion = 'decision_registrada' and ce.payload ->> 'score_id' = ''),
  'el evento del rechazo excepcional cita score_id vacio, no un score historico');

-- R2: el rechazo excepcional sin score explicito tambien es valido.
set local role qtpillo_api;
set local request.jwt.claims to '{"sub":"08000000-0000-4000-8000-000000000002","role":"authenticated"}';
select lives_ok(
  $$select * from public.registrar_decision_api('08000000-0000-4000-8000-0000000000f2',
      '{"accion":"rechazar","categoria_motivo":"otro","motivo":"No fue posible verificar el expediente tras el reanalisis."}')$$,
  'el rechazo excepcional sin score es valido');
reset role; set local request.jwt.claims to '';
select is(
  (select coalesce(d.score_id::text, 'null') || '|' || r.estado::text
     from public.decisiones d join public.reportes r on r.id = d.reporte_id
    where d.reporte_id = '08000000-0000-4000-8000-0000000000f2' and d.accion = 'rechazar'),
  'null|rechazado', 'R2 queda rechazado con score_id nulo');

-- R3: recurrencia sin score historico (v1 fallida, devolucion, v2 fallida).
set local role qtpillo_api;
set local request.jwt.claims to '{"sub":"08000000-0000-4000-8000-000000000002","role":"authenticated"}';
select lives_ok(
  $$select * from public.registrar_decision_api('08000000-0000-4000-8000-0000000000f3',
      '{"accion":"devolver","categoria_motivo":"datos_incompletos","motivo":"Devolver el primer error sin score para reprocesar."}')$$,
  'devolver un error sin score es legal (tabla y CHECK)');
reset role; set local request.jwt.claims to '';
update public.analisis set estado = 'en_proceso'
 where reporte_id = '08000000-0000-4000-8000-0000000000f3' and version = 3;
set local role qtpillo_worker;
select public.marcar_analisis_incompleto_definitivo(
  (select id from public.analisis where reporte_id = '08000000-0000-4000-8000-0000000000f3' and version = 3),
  'reanalisis_fallido', 'El reanalisis de f3 volvio a fallar.');
reset role;
select ok(public.es_error_analisis_recurrente('08000000-0000-4000-8000-0000000000f3')
          and (select score_vigente_id is null from public.reportes where id = '08000000-0000-4000-8000-0000000000f3'),
  'R3: recurrencia real sin ningun score vigente');
set local role qtpillo_api;
set local request.jwt.claims to '{"sub":"08000000-0000-4000-8000-000000000002","role":"authenticated"}';
select lives_ok(
  $$select * from public.registrar_decision_api('08000000-0000-4000-8000-0000000000f3',
      '{"accion":"rechazar","categoria_motivo":"otro","motivo":"No fue posible verificar el expediente tras el reanalisis."}')$$,
  'el rechazo excepcional sin ningun score historico es valido');
reset role; set local request.jwt.claims to '';
select is(
  (select coalesce(d.score_id::text, 'null') || '|' || r.estado::text
     from public.decisiones d join public.reportes r on r.id = d.reporte_id
    where d.reporte_id = '08000000-0000-4000-8000-0000000000f3' and d.accion = 'rechazar'),
  'null|rechazado', 'R3 queda rechazado con score_id nulo');

-- =============================================================================
-- E15b · lote 100: un expediente sin evaluación vigente se rechaza
-- En `en_revision` con `score_vigente_id is null` el rechazo deja de exigir score: la
-- persona no puede fundamentarse en una evaluación que no existe. Aprueba y marcar
-- duplicado siguen bloqueados por el CHECK decisiones_score; devolver sigue siendo legal.
-- =============================================================================
insert into public.reportes (id, autor_id, ubicacion, aviso_legal_id, consentimiento_hash)
values
 ('08000000-0000-4000-8000-0000000000f7', '08000000-0000-4000-8000-000000000003',
  extensions.st_setsrid(extensions.st_makepoint(-75.5812, 6.2442), 4326)::extensions.geography,
  (select id from public.avisos_legales where vigente_hasta is null),
  (select sha256 from public.avisos_legales where vigente_hasta is null)),
 ('08000000-0000-4000-8000-0000000000f8', '08000000-0000-4000-8000-000000000003',
  extensions.st_setsrid(extensions.st_makepoint(-75.5812, 6.2442), 4326)::extensions.geography,
  (select id from public.avisos_legales where vigente_hasta is null),
  (select sha256 from public.avisos_legales where vigente_hasta is null)),
 ('08000000-0000-4000-8000-0000000000f9', '08000000-0000-4000-8000-000000000003',
  extensions.st_setsrid(extensions.st_makepoint(-75.5812, 6.2442), 4326)::extensions.geography,
  (select id from public.avisos_legales where vigente_hasta is null),
  (select sha256 from public.avisos_legales where vigente_hasta is null));
update public.reportes set estado = 'en_analisis'
 where id in ('08000000-0000-4000-8000-0000000000f7','08000000-0000-4000-8000-0000000000f8',
              '08000000-0000-4000-8000-0000000000f9');
update public.reportes set estado = 'en_revision'
 where id in ('08000000-0000-4000-8000-0000000000f7','08000000-0000-4000-8000-0000000000f8',
              '08000000-0000-4000-8000-0000000000f9');
select is(
  (select count(*)::int from public.reportes
    where id in ('08000000-0000-4000-8000-0000000000f7','08000000-0000-4000-8000-0000000000f8',
                 '08000000-0000-4000-8000-0000000000f9')
      and estado = 'en_revision' and score_vigente_id is null), 3,
  'fixture: tres expedientes en revision sin evaluacion vigente');

-- La categoría sigue restringida: sin evaluación no se describe el fondo.
select throws_like(
  $$insert into public.decisiones (reporte_id, validador_id, accion, categoria_motivo, motivo)
    values ('08000000-0000-4000-8000-0000000000f8', '08000000-0000-4000-8000-000000000002',
            'rechazar', 'no_es_infraccion', 'Rechazo sin evaluacion describiendo el fondo alegado.')$$,
  '%decision_categoria_invalida%', 'sin evaluacion el rechazo no admite describir el fondo');

-- Aprobar y marcar duplicado no pueden prescindir del score.
select throws_ok(
  $$insert into public.decisiones (reporte_id, validador_id, accion, codigo_confirmado, motivo)
    values ('08000000-0000-4000-8000-0000000000f9', '08000000-0000-4000-8000-000000000002',
            'aprobar', 'C.02', 'Aprobar sin que exista una evaluacion oficial.')$$,
  '23514', null, 'aprobar sin score se rechaza aunque el reporte no tenga evaluacion');
select throws_ok(
  $$insert into public.decisiones (reporte_id, validador_id, accion, reporte_duplicado_de, motivo)
    values ('08000000-0000-4000-8000-0000000000f9', '08000000-0000-4000-8000-000000000002',
            'marcar_duplicado', '08000000-0000-4000-8000-0000000000f7',
            'Duplicado sin score ni evaluacion oficial.')$$,
  '23514', null, 'marcar duplicado sin score sigue bloqueado por decisiones_score');

-- Devolver sigue siendo legal sin evaluación.
select lives_ok(
  $$insert into public.decisiones (reporte_id, validador_id, accion, categoria_motivo, motivo)
    values ('08000000-0000-4000-8000-0000000000f9', '08000000-0000-4000-8000-000000000002',
            'devolver', 'datos_incompletos', 'Devolver un expediente sin evaluacion para reprocesar.')$$,
  'devolver sin evaluacion sigue siendo legal');

-- El rechazo sin evaluación con categoría permitida es la salida.
select lives_ok(
  $$insert into public.decisiones (reporte_id, validador_id, accion, categoria_motivo, motivo)
    values ('08000000-0000-4000-8000-0000000000f7', '08000000-0000-4000-8000-000000000002',
            'rechazar', 'evidencia_insuficiente', 'El analisis no produjo evaluacion; no se puede verificar el hecho.')$$,
  'un expediente sin evaluacion se rechaza como evidencia insuficiente sin citar score');
select is(
  (select d.accion::text || '|' || d.categoria_motivo::text || '|' || coalesce(d.score_id::text, 'null')
     from public.decisiones d where d.reporte_id = '08000000-0000-4000-8000-0000000000f7'),
  'rechazar|evidencia_insuficiente|null',
  'la decision del rechazo sin evaluacion queda con score_id nulo');
select ok(
  (select estado = 'rechazado' and decision_final_en is not null
     from public.reportes where id = '08000000-0000-4000-8000-0000000000f7'),
  'el rechazo sin evaluacion cierra el reporte y fija el ancla de retencion');
select ok(
  (select integra from public.verificar_cadena('08000000-0000-4000-8000-0000000000f7')),
  'la cadena del rechazo sin evaluacion sigue integra');

-- =============================================================================
-- E14 · lote 45: decisiones append-only con la unica excepcion de la retencion del motivo
-- Todo DELETE, TRUNCATE y UPDATE aborta (P0001); solo el owner, sobre un reporte elegible por
-- una politica purgar_reporte activa, anula el texto del motivo con el resto de la fila
-- intacto; ningun rol de aplicacion tiene UPDATE/DELETE (42501); el INSERT sin motivo 23502.
-- =============================================================================
set local request.jwt.claims to '';

insert into auth.users (instance_id, id, aud, role, email, created_at, updated_at)
values
 ('00000000-0000-0000-0000-000000000000','08450000-0000-4000-8000-000000000001','authenticated','authenticated','autor45@t08.test',now(),now()),
 ('00000000-0000-0000-0000-000000000000','08450000-0000-4000-8000-000000000003','authenticated','authenticated','val45@t08.test',now(),now())
on conflict (id) do nothing;
update public.perfiles set rol = 'validador' where id = '08450000-0000-4000-8000-000000000003';

insert into public.reportes (id, autor_id, ubicacion, aviso_legal_id, consentimiento_hash)
values ('08450000-0000-4000-8000-0000000000aa','08450000-0000-4000-8000-000000000001',
        extensions.st_setsrid(extensions.st_makepoint(-75.5812, 6.2442), 4326)::extensions.geography,
        (select id from public.avisos_legales where vigente_hasta is null),
        (select sha256 from public.avisos_legales where vigente_hasta is null)),
       ('08450000-0000-4000-8000-0000000000bb','08450000-0000-4000-8000-000000000001',
        extensions.st_setsrid(extensions.st_makepoint(-75.5812, 6.2442), 4326)::extensions.geography,
        (select id from public.avisos_legales where vigente_hasta is null),
        (select sha256 from public.avisos_legales where vigente_hasta is null));
update public.reportes set estado = 'en_analisis'
 where id in ('08450000-0000-4000-8000-0000000000aa','08450000-0000-4000-8000-0000000000bb');
update public.reportes set estado = 'en_revision'
 where id in ('08450000-0000-4000-8000-0000000000aa','08450000-0000-4000-8000-0000000000bb');
insert into public.decisiones (id, reporte_id, validador_id, accion, categoria_motivo, motivo)
values ('08450000-0000-4000-8000-0000000000d1','08450000-0000-4000-8000-0000000000aa',
        '08450000-0000-4000-8000-000000000003','devolver','evidencia_insuficiente',
        'Motivo de devolucion del lote 45'),
       ('08450000-0000-4000-8000-0000000000d2','08450000-0000-4000-8000-0000000000bb',
        '08450000-0000-4000-8000-000000000003','devolver','evidencia_insuficiente',
        'Motivo de devolucion del lote 45 (retencion)');
update public.reportes set estado = 'en_analisis'
 where id in ('08450000-0000-4000-8000-0000000000aa','08450000-0000-4000-8000-0000000000bb');
update public.reportes set estado = 'descartado'
 where id in ('08450000-0000-4000-8000-0000000000aa','08450000-0000-4000-8000-0000000000bb');

select is((select count(*)::int from public.decisiones where id::text like '08450000-%'), 2,
  'E14 fixture: dos decisiones con motivo sobre reportes descartados hoy');

-- E14: ninguna funcion de guarda es invocable por roles de cliente.
select ok(not exists (
    select 1 from pg_proc p
     cross join lateral aclexplode(coalesce(p.proacl, acldefault('f', p.proowner))) a
     where p.oid in ('public.decisiones_append_only()'::regprocedure,
                     'public.decisiones_motivo_obligatorio()'::regprocedure)
       and a.grantee = 0 and a.privilege_type = 'EXECUTE'),
  'decisiones_append_only y decisiones_motivo_obligatorio sin EXECUTE para PUBLIC');
select ok(not exists (
    select 1 from unnest(array['anon','authenticated','service_role']) as r(rol)
     cross join unnest(array['public.decisiones_append_only()',
                             'public.decisiones_motivo_obligatorio()']) as f(firma)
     where to_regrole(r.rol) is not null
       and has_function_privilege(r.rol, f.firma, 'EXECUTE')),
  'ni para anon, authenticated ni service_role');

-- E14: fuera de la purga (reporte descartado hoy) toda mutacion aborta, incluso como owner.
select throws_ok($$update public.decisiones set creado_en = creado_en - interval '1 second' where id = '08450000-0000-4000-8000-0000000000d1'$$,
  'P0001', 'mutacion_prohibida: la tabla public.decisiones es append-only', 'UPDATE de otra columna aborta (owner)');
select throws_ok($$update public.decisiones set motivo = 'Otro motivo con mas de diez caracteres' where id = '08450000-0000-4000-8000-0000000000d1'$$,
  'P0001', 'mutacion_prohibida: la tabla public.decisiones es append-only', 'UPDATE del motivo a otro texto aborta (owner)');
select throws_ok($$update public.decisiones set motivo = null where id = '08450000-0000-4000-8000-0000000000d1'$$,
  'P0001', 'mutacion_prohibida: la tabla public.decisiones es append-only', 'UPDATE del motivo a null fuera de la purga aborta (owner)');
select throws_ok($$delete from public.decisiones where id = '08450000-0000-4000-8000-0000000000d1'$$,
  'P0001', 'mutacion_prohibida: la tabla public.decisiones es append-only', 'DELETE aborta (owner)');
select throws_ok($$truncate public.decisiones cascade$$,
  'P0001', 'mutacion_prohibida: la tabla public.decisiones es append-only', 'TRUNCATE aborta (owner)');
select throws_ok($$insert into public.decisiones (reporte_id, validador_id, accion, categoria_motivo, motivo)
                   values ('08450000-0000-4000-8000-0000000000aa','08450000-0000-4000-8000-000000000003','devolver','evidencia_insuficiente', null)$$,
  '23502', null, 'INSERT sin motivo aborta con 23502');
select is((select count(*)::int from public.decisiones where id::text like '08450000-%'
             and motivo is not null), 2,
  'tras los intentos las dos decisiones siguen intactas');

-- E14: ningun rol de aplicacion tiene UPDATE ni DELETE (REVOKE, 42501).
set local role authenticated;
set local request.jwt.claims to '{"sub":"08450000-0000-4000-8000-000000000003","role":"authenticated"}';
select throws_ok($$update public.decisiones set motivo = null where id = '08450000-0000-4000-8000-0000000000d1'$$,
  '42501', null, 'authenticated (validador) no tiene UPDATE sobre decisiones');
select throws_ok($$delete from public.decisiones where id = '08450000-0000-4000-8000-0000000000d1'$$,
  '42501', null, 'authenticated (validador) no tiene DELETE sobre decisiones');
reset role; set local request.jwt.claims to '';
set local role qtpillo_worker;
select throws_ok($$update public.decisiones set motivo = null where id = '08450000-0000-4000-8000-0000000000d1'$$,
  '42501', null, 'qtpillo_worker no tiene UPDATE sobre decisiones');
select throws_ok($$delete from public.decisiones where id = '08450000-0000-4000-8000-0000000000d1'$$,
  '42501', null, 'qtpillo_worker no tiene DELETE sobre decisiones');
reset role;
set local role qtpillo_api;
select throws_ok($$update public.decisiones set motivo = null where id = '08450000-0000-4000-8000-0000000000d1'$$,
  '42501', null, 'qtpillo_api no tiene UPDATE sobre decisiones');
reset role;
set local role qtpillo_simulador;
select throws_ok($$update public.decisiones set motivo = null where id = '08450000-0000-4000-8000-0000000000d1'$$,
  '42501', null, 'qtpillo_simulador no tiene UPDATE sobre decisiones');
select throws_ok($$delete from public.decisiones where id = '08450000-0000-4000-8000-0000000000d1'$$,
  '42501', null, 'qtpillo_simulador no tiene DELETE sobre decisiones');
reset role;

-- E14: reporte elegible (decision final hace 400 dias).
update public.reportes
   set decision_final_en = now() - interval '400 days', estado_cambiado_en = now() - interval '400 days'
 where id in ('08450000-0000-4000-8000-0000000000aa','08450000-0000-4000-8000-0000000000bb');

select throws_ok($$update public.decisiones set motivo = null, creado_en = creado_en - interval '1 second' where id = '08450000-0000-4000-8000-0000000000d1'$$,
  'P0001', 'mutacion_prohibida: la tabla public.decisiones es append-only', 'elegible: motivo a null con otra columna cambiada aborta');
select throws_ok($$update public.decisiones set motivo = 'Otro motivo con mas de diez caracteres' where id = '08450000-0000-4000-8000-0000000000d1'$$,
  'P0001', 'mutacion_prohibida: la tabla public.decisiones es append-only', 'elegible: motivo a otro texto aborta');
select throws_ok($$delete from public.decisiones where id = '08450000-0000-4000-8000-0000000000d1'$$,
  'P0001', 'mutacion_prohibida: la tabla public.decisiones es append-only', 'elegible: DELETE aborta');

set local role qtpillo_worker;
select throws_ok($$update public.decisiones set motivo = null where id = '08450000-0000-4000-8000-0000000000d1'$$,
  '42501', null, 'elegible: qtpillo_worker sigue sin UPDATE sobre decisiones');
reset role;

update public.politicas_retencion set activa = false where accion = 'purgar_reporte';
select throws_ok($$update public.decisiones set motivo = null where id = '08450000-0000-4000-8000-0000000000d1'$$,
  'P0001', 'mutacion_prohibida: la tabla public.decisiones es append-only', 'elegible por fechas pero sin politica purgar_reporte activa: aborta');
update public.politicas_retencion set activa = true where accion = 'purgar_reporte';

select lives_ok($$update public.decisiones set motivo = null where id = '08450000-0000-4000-8000-0000000000d1'$$,
  'elegible: el owner anula solo el motivo');
select ok((select motivo is null from public.decisiones where id = '08450000-0000-4000-8000-0000000000d1'),
  'el motivo queda null');
select throws_ok($$update public.decisiones set motivo = null where id = '08450000-0000-4000-8000-0000000000d1'$$,
  'P0001', 'mutacion_prohibida: la tabla public.decisiones es append-only', 'un motivo ya null no se vuelve a actualizar');
select throws_ok($$update public.decisiones set motivo = 'Motivo reescrito tras la purga' where id = '08450000-0000-4000-8000-0000000000d1'$$,
  'P0001', 'mutacion_prohibida: la tabla public.decisiones es append-only', 'un motivo anulado no se reescribe');

-- E14: retencion de extremo a extremo sobre el segundo expediente. El primero vuelve a no
-- ser elegible: su motivo ya se anulo arriba, un estado que la retencion nunca deja (anula
-- y purga en la misma transaccion).
update public.reportes
   set decision_final_en = now(), estado_cambiado_en = now()
 where id = '08450000-0000-4000-8000-0000000000aa';
select lives_ok($$select public.ejecutar_retencion(true)$$,
  'ejecutar_retencion(true) purga un expediente con decision sin chocar con el append-only');
select is((select estado::text from public.reportes where id = '08450000-0000-4000-8000-0000000000bb'),
  'purgado', 'el expediente con decision queda purgado');
select ok((select motivo is null from public.decisiones where id = '08450000-0000-4000-8000-0000000000d2'),
  'la retencion anula el motivo');
select is((select count(*)::int from public.decisiones where id::text like '08450000-%'), 2,
  'las decisiones siguen existiendo');
select ok((select integra from public.verificar_cadena('08450000-0000-4000-8000-0000000000bb'::uuid)),
  'verificar_cadena sigue integra tras la purga');

select * from finish();
rollback;

-- =============================================================================
-- QTPillo · test 34 · decisiones por la API
-- Cubre E4, E8 (sdd/reto1-api-custodia-conector/spec) · valida lote 48
-- Garantia: solo qtpillo_api ejecuta registrar_decision_api(); la funcion exige una
-- persona identificada en los claims (42501 decision_sin_identidad), con rol de
-- validacion y cuenta real (42501 decision_no_autorizada), una solicitud objeto con las
-- claves del contrato (22023 decision_solicitud_invalida), un reporte existente (P0002
-- reporte_no_encontrado) y el score vigente (P0001 score_desactualizado); inserta con
-- via = 'api' y validador_id = sub, devuelve la decision, el estado del reporte y el
-- evento decision_registrada tal como quedan en decisiones y custodia_eventos;
-- decisiones_aplicar, el motivo obligatorio y los CHECK de decisiones siguen actuando
-- dentro del DEFINER y la cadena queda integra.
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
select plan(74);

-- ── Helpers ─────────────────────────────────────────────────────────────────
-- claims() construye los claims verificados que la API reenvia con set_config.
create function pg_temp.claims(p_sub text, p_anonimo boolean default false) returns text
language sql immutable as $f$
  select json_build_object('sub', p_sub, 'role', 'authenticated', 'is_anonymous', p_anonimo)::text
$f$;
-- como() ejecuta con un rol y unos claims (null = sin claims) y devuelve el resultado como
-- texto o 'ERROR <sqlstate>: <mensaje>'. Un fallo no aborta la transaccion de la prueba.
create function pg_temp.como(p_rol text, p_claims text, p_sql text) returns text
language plpgsql as $f$
declare v text;
begin
  if to_regrole(p_rol) is null then
    return 'ERROR rol_inexistente: ' || p_rol;
  end if;
  begin
    perform set_config('request.jwt.claims', coalesce(p_claims, ''), true);
    execute format('set local role %I', p_rol);
    if p_sql ~* '^\s*(insert|update|delete)\M' and p_sql !~* '\mreturning\M' then
      execute p_sql;
    else
      execute p_sql into v;
    end if;
    reset role;
    perform set_config('request.jwt.claims', '', true);
    return v;
  exception when others then
    return 'ERROR ' || sqlstate || ': ' || sqlerrm;
  end;
end $f$;
-- decidir() es la llamada de la API: transaccion como qtpillo_api con los claims puestos.
-- Devuelve la fila de registrar_decision_api como JSON o 'ERROR <sqlstate>: <mensaje>'.
create function pg_temp.decidir(p_claims text, p_reporte text, p_solicitud text) returns text
language sql as $f$
  select pg_temp.como('qtpillo_api', p_claims,
    format('select to_jsonb(r)::text from public.registrar_decision_api(%L::uuid, %L::jsonb) as r',
           p_reporte, p_solicitud))
$f$;
-- j() lee un resultado guardado como JSON; un error guardado se lee como objeto vacio.
create function pg_temp.j(p_ajuste text) returns jsonb
language sql stable as $f$
  select case when current_setting(p_ajuste, true) like '{%'
              then current_setting(p_ajuste, true)::jsonb else '{}'::jsonb end
$f$;
create function pg_temp.puede(p_rol text, p_firma text) returns boolean
language sql stable as $f$
  select case when to_regrole(p_rol) is null or to_regprocedure(p_firma) is null then null
              else has_function_privilege(p_rol::name, to_regprocedure(p_firma)::oid, 'EXECUTE') end
$f$;

-- ── Identidades ─────────────────────────────────────────────────────────────
insert into auth.users (instance_id, id, aud, role, email, created_at, updated_at)
values
 ('00000000-0000-0000-0000-000000000000','34000000-0000-4000-8000-000000000001','authenticated','authenticated','autor@t34.test',now(),now()),
 ('00000000-0000-0000-0000-000000000000','34000000-0000-4000-8000-000000000002','authenticated','authenticated','val@t34.test',now(),now()),
 ('00000000-0000-0000-0000-000000000000','34000000-0000-4000-8000-000000000003','authenticated','authenticated','admin@t34.test',now(),now()),
 ('00000000-0000-0000-0000-000000000000','34000000-0000-4000-8000-000000000004','authenticated','authenticated','ciu@t34.test',now(),now())
on conflict (id) do nothing;
update public.perfiles set rol = 'validador'     where id = '34000000-0000-4000-8000-000000000002';
update public.perfiles set rol = 'administrador' where id = '34000000-0000-4000-8000-000000000003';

-- ── Fixture: reporte + evidencia + corrida completa con score oficial ────────
-- Copia del helper del test 08: deja el reporte en_revision con score_vigente_id fijado
-- por la base. Proyeccion de las mediciones persistidas en score_card.v3.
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

-- a1..a5: del ciudadano, en revision (score 55 = banda revisar).
select pg_temp.corrida_completa(('34000000-0000-4000-8000-0000000000a' || n::text)::uuid,
  '34000000-0000-4000-8000-000000000001', ('34000000-0000-4000-8000-0000000000e' || n::text)::uuid, 55)
  from generate_series(1, 5) as n;
-- a6: del validador, en revision (autoevaluacion).
select pg_temp.corrida_completa('34000000-0000-4000-8000-0000000000a6',
  '34000000-0000-4000-8000-000000000002', '34000000-0000-4000-8000-0000000000e6', 55);
-- a7: recibido, sin corrida ni score.
insert into public.reportes (id, autor_id, ubicacion, aviso_legal_id, consentimiento_hash)
values ('34000000-0000-4000-8000-0000000000a7', '34000000-0000-4000-8000-000000000001',
  extensions.st_setsrid(extensions.st_makepoint(-75.5812, 6.2442), 4326)::extensions.geography,
  (select id from public.avisos_legales where vigente_hasta is null),
  (select sha256 from public.avisos_legales where vigente_hasta is null));

select is(
  (select count(*)::int from public.reportes
    where id::text like '34000000-0000-4000-8000-0000000000a%'
      and estado = 'en_revision' and score_vigente_id is not null), 6,
  'fixture: seis reportes en revision con score oficial fijado por la base; a7 recibido');

-- =============================================================================
-- 1. Firma y EXECUTE
-- =============================================================================
-- E8: existe, es DEFINER y devuelve las columnas del contrato con los tipos del SQL vigente
select has_function('public', 'registrar_decision_api', array['uuid','jsonb'],
  'registrar_decision_api(uuid, jsonb) existe');
select is_definer('public', 'registrar_decision_api', array['uuid','jsonb'],
  'registrar_decision_api es SECURITY DEFINER: el EXECUTE es la guarda');
select is(
  (select pg_get_function_result(to_regprocedure('public.registrar_decision_api(uuid,jsonb)'))),
  'TABLE(decision_id uuid, creado_en timestamp with time zone, estado_reporte estado_reporte, '
  || 'evento_id bigint, secuencia integer, hash text)',
  'devuelve decision_id, creado_en, estado_reporte, evento_id bigint, secuencia integer y hash');

-- E8: solo qtpillo_api
select function_privs_are('public', 'registrar_decision_api', array['uuid','jsonb'], 'qtpillo_api',
  array['EXECUTE'], 'qtpillo_api ejecuta registrar_decision_api');
select is(pg_temp.puede(r, 'public.registrar_decision_api(uuid,jsonb)'), false,
  r || ' no ejecuta registrar_decision_api')
  from (values ('authenticated'), ('anon'), ('qtpillo_worker'), ('qtpillo_simulador'), ('service_role')) as v(r);
select matches(pg_temp.como('authenticated', pg_temp.claims('34000000-0000-4000-8000-000000000002'),
  $$select public.registrar_decision_api('34000000-0000-4000-8000-0000000000a5',
      '{"accion":"devolver","motivo":"Faltan datos del vehiculo.","categoria_motivo":"datos_incompletos"}')::text$$),
  '^ERROR 42501', 'un validador con sesion authenticated no llama a la funcion de la API');
select matches(pg_temp.como('anon', null,
  $$select public.registrar_decision_api('34000000-0000-4000-8000-0000000000a5',
      '{"accion":"devolver","motivo":"Faltan datos del vehiculo.","categoria_motivo":"datos_incompletos"}')::text$$),
  '^ERROR 42501', 'anon tampoco');
select matches(pg_temp.como('qtpillo_worker', pg_temp.claims('34000000-0000-4000-8000-000000000002'),
  $$select public.registrar_decision_api('34000000-0000-4000-8000-0000000000a5',
      '{"accion":"devolver","motivo":"Faltan datos del vehiculo.","categoria_motivo":"datos_incompletos"}')::text$$),
  '^ERROR 42501', 'el worker no decide ni con claims de validador');
select matches(pg_temp.como('qtpillo_simulador', pg_temp.claims('34000000-0000-4000-8000-000000000002'),
  $$select public.registrar_decision_api('34000000-0000-4000-8000-0000000000a5',
      '{"accion":"devolver","motivo":"Faltan datos del vehiculo.","categoria_motivo":"datos_incompletos"}')::text$$),
  '^ERROR 42501', 'ni el simulador');
select matches(pg_temp.como('qtpillo_api', pg_temp.claims('34000000-0000-4000-8000-000000000002'),
  $$insert into public.decisiones (reporte_id, validador_id, accion, categoria_motivo, motivo, via)
    values ('34000000-0000-4000-8000-0000000000a5', '34000000-0000-4000-8000-000000000002',
            'devolver', 'datos_incompletos', 'Faltan datos del vehiculo.', 'api')$$),
  '^ERROR 42501', 'qtpillo_api no escribe decisiones directamente: solo por la funcion');

-- =============================================================================
-- 2. Aprobar por la API: el validador decide con el score vigente
-- =============================================================================
-- E4, E8
do $$ begin
  perform set_config('qtpillo.t34_a1', pg_temp.decidir(pg_temp.claims('34000000-0000-4000-8000-000000000002'),
    '34000000-0000-4000-8000-0000000000a1',
    jsonb_build_object('accion', 'aprobar', 'motivo', 'Vehiculo claramente sobre el anden, placa legible.',
      'codigo_confirmado', 'C.02', 'literal_confirmado', 'a',
      'score_id', (select score_vigente_id from public.reportes where id = '34000000-0000-4000-8000-0000000000a1'))::text), true);
end $$;
select matches(pg_temp.j('qtpillo.t34_a1') ->> 'decision_id', '^[0-9a-f]{8}-[0-9a-f]{4}-',
  'el validador aprueba por la API y recibe el id de la decision');
select is(
  (select d.reporte_id::text || '|' || d.validador_id::text || '|' || d.accion::text || '|' || d.via::text
       || '|' || d.score_id::text || '|' || d.codigo_confirmado || '|' || d.literal_confirmado
       || '|' || coalesce(d.cliente_integracion_id::text, '')
     from public.decisiones d where d.id::text = pg_temp.j('qtpillo.t34_a1') ->> 'decision_id'),
  '34000000-0000-4000-8000-0000000000a1|34000000-0000-4000-8000-000000000002|aprobar|api|'
  || (select score_vigente_id::text from public.reportes where id = '34000000-0000-4000-8000-0000000000a1')
  || '|C.02|a|',
  'la decision queda con via = api, validador_id = sub, el score vigente, el codigo y el literal');
select ok(
  (select d.creado_en = (pg_temp.j('qtpillo.t34_a1') ->> 'creado_en')::timestamptz
     from public.decisiones d where d.id::text = pg_temp.j('qtpillo.t34_a1') ->> 'decision_id'),
  'creado_en devuelto es el de la fila de decisiones');
select is(
  (pg_temp.j('qtpillo.t34_a1') ->> 'estado_reporte') || '|'
    || (select estado::text from public.reportes where id = '34000000-0000-4000-8000-0000000000a1'),
  'aprobado|aprobado', 'estado_reporte devuelto es el estado que dejo decisiones_aplicar: aprobado');
select ok(
  exists (select 1 from public.custodia_eventos ce
           where ce.reporte_id = '34000000-0000-4000-8000-0000000000a1' and ce.accion = 'decision_registrada'
             and ce.objeto_tipo = 'decision' and ce.objeto_id::text = pg_temp.j('qtpillo.t34_a1') ->> 'decision_id'
             and ce.id::text = pg_temp.j('qtpillo.t34_a1') ->> 'evento_id'
             and ce.secuencia::text = pg_temp.j('qtpillo.t34_a1') ->> 'secuencia'
             and ce.hash = pg_temp.j('qtpillo.t34_a1') ->> 'hash'),
  'evento_id, secuencia y hash devueltos son los del decision_registrada de esa decision');
select is(
  (select ce.actor_tipo::text || '|' || ce.actor_id::text
     from public.custodia_eventos ce
    where ce.reporte_id = '34000000-0000-4000-8000-0000000000a1' and ce.accion = 'decision_registrada'),
  'validador|34000000-0000-4000-8000-000000000002',
  'el evento lo firma el validador de los claims, no el rol de conexion');
select ok(
  (select ce.payload ->> 'via' = 'api' and ce.payload ? 'hash_motivo' and not (ce.payload ? 'motivo')
     from public.custodia_eventos ce
    where ce.reporte_id = '34000000-0000-4000-8000-0000000000a1' and ce.accion = 'decision_registrada'),
  'el payload cita via = api y el motivo hasheado, nunca el texto');
select ok(
  exists (select 1 from public.auditoria_log a
           where a.reporte_id = '34000000-0000-4000-8000-0000000000a1' and a.accion = 'decision.aprobar'
             and a.actor_id = '34000000-0000-4000-8000-000000000002' and a.rol = 'validador'),
  'decisiones_aplicar dejo la entrada de auditoria a nombre del validador');
select is(
  (select c.fuente::text || '|' || c.codigo_infraccion || '|' || c.literal || '|' || c.creado_por::text
     from public.clasificaciones c join public.reportes r on r.clasificacion_vigente_id = c.id
    where r.id = '34000000-0000-4000-8000-0000000000a1'),
  'humano|C.02|a|34000000-0000-4000-8000-000000000002',
  'la clasificacion vigente es la humana confirmada por el validador');
select is(
  (select integra::text || '|' || hash_cabeza from public.verificar_cadena('34000000-0000-4000-8000-0000000000a1')),
  'true|' || (pg_temp.j('qtpillo.t34_a1') ->> 'hash'),
  'la cadena sigue integra y el hash devuelto es su cabeza');

-- =============================================================================
-- 3. Las otras tres acciones pasan sus CHECK y sus efectos
-- =============================================================================
-- E4: rechazar por la administracion, sin score_id en la solicitud (se toma el vigente)
do $$ begin
  perform set_config('qtpillo.t34_a2', pg_temp.decidir(pg_temp.claims('34000000-0000-4000-8000-000000000003'),
    '34000000-0000-4000-8000-0000000000a2',
    '{"accion":"rechazar","motivo":"La imagen no muestra la infraccion alegada.","categoria_motivo":"no_es_infraccion"}'), true);
end $$;
select is(
  (pg_temp.j('qtpillo.t34_a2') ->> 'estado_reporte') || '|'
    || (select estado::text from public.reportes where id = '34000000-0000-4000-8000-0000000000a2'),
  'rechazado|rechazado', 'la administracion rechaza por la API');
select is(
  (select d.validador_id::text || '|' || d.accion::text || '|' || d.via::text || '|' || d.categoria_motivo::text
       || '|' || d.score_id::text
     from public.decisiones d where d.id::text = pg_temp.j('qtpillo.t34_a2') ->> 'decision_id'),
  '34000000-0000-4000-8000-000000000003|rechazar|api|no_es_infraccion|'
  || (select score_vigente_id::text from public.reportes where id = '34000000-0000-4000-8000-0000000000a2'),
  'sin score_id en la solicitud, la decision cita el score vigente del reporte');
select is(
  (select ce.actor_tipo::text from public.custodia_eventos ce
    where ce.reporte_id = '34000000-0000-4000-8000-0000000000a2' and ce.accion = 'decision_registrada'),
  'administrador', 'el evento lleva el actor_tipo del rol de perfiles: administrador');

-- E4: devolver con score_id null explicito (equivale a ausente)
do $$ begin
  perform set_config('qtpillo.t34_a3', pg_temp.decidir(pg_temp.claims('34000000-0000-4000-8000-000000000002'),
    '34000000-0000-4000-8000-0000000000a3',
    '{"accion":"devolver","motivo":"Faltan datos del vehiculo y la hora.","categoria_motivo":"datos_incompletos","score_id":null}'), true);
end $$;
select is(
  (pg_temp.j('qtpillo.t34_a3') ->> 'estado_reporte') || '|'
    || (select estado::text from public.reportes where id = '34000000-0000-4000-8000-0000000000a3'),
  'devuelto|devuelto', 'el validador devuelve por la API');
select is(
  (select count(*)::int from public.analisis a
    where a.reporte_id = '34000000-0000-4000-8000-0000000000a3' and a.version = 2 and a.estado = 'pendiente'), 1,
  'devolver encola la corrida 2 (decisiones_aplicar actua dentro del DEFINER)');
select is(
  (select d.score_id::text from public.decisiones d where d.id::text = pg_temp.j('qtpillo.t34_a3') ->> 'decision_id'),
  (select score_vigente_id::text from public.reportes where id = '34000000-0000-4000-8000-0000000000a3'),
  'score_id null en la solicitud se resuelve al score vigente');

-- E4: marcar duplicado de a1
do $$ begin
  perform set_config('qtpillo.t34_a4', pg_temp.decidir(pg_temp.claims('34000000-0000-4000-8000-000000000002'),
    '34000000-0000-4000-8000-0000000000a4',
    '{"accion":"marcar_duplicado","motivo":"Mismo vehiculo, misma esquina, un minuto despues.","reporte_duplicado_de":"34000000-0000-4000-8000-0000000000a1"}'), true);
end $$;
select is(
  (pg_temp.j('qtpillo.t34_a4') ->> 'estado_reporte') || '|'
    || (select estado::text || '|' || duplicado_de::text from public.reportes where id = '34000000-0000-4000-8000-0000000000a4'),
  'duplicado|duplicado|34000000-0000-4000-8000-0000000000a1', 'marcar_duplicado deja el reporte duplicado de a1');
select is(
  (select d.reporte_duplicado_de::text || '|' || d.via::text
     from public.decisiones d where d.id::text = pg_temp.j('qtpillo.t34_a4') ->> 'decision_id'),
  '34000000-0000-4000-8000-0000000000a1|api', 'la decision cita el reporte original');

-- =============================================================================
-- 4. Rechazos, en el orden de la funcion
-- =============================================================================
-- E8: identidad y rol
select matches(pg_temp.decidir(null, '34000000-0000-4000-8000-0000000000a5',
    '{"accion":"devolver","motivo":"Faltan datos del vehiculo.","categoria_motivo":"datos_incompletos"}'),
  '^ERROR 42501: decision_sin_identidad', 'sin claims no hay decision');
select matches(pg_temp.decidir(pg_temp.claims('34000000-0000-4000-8000-000000000004'), '34000000-0000-4000-8000-0000000000a5',
    '{"accion":"devolver","motivo":"Faltan datos del vehiculo.","categoria_motivo":"datos_incompletos"}'),
  '^ERROR 42501: decision_no_autorizada', 'un ciudadano no decide');
select matches(pg_temp.decidir(pg_temp.claims('34000000-0000-4000-8000-000000000002', true), '34000000-0000-4000-8000-0000000000a5',
    '{"accion":"devolver","motivo":"Faltan datos del vehiculo.","categoria_motivo":"datos_incompletos"}'),
  '^ERROR 42501: decision_no_autorizada', 'una sesion anonima no decide aunque el sub tenga rol de validacion');
select matches(pg_temp.decidir(pg_temp.claims('34000000-0000-4000-8000-000000000004', true), '34000000-0000-4000-8000-0000000000a5',
    '{"accion":"devolver","motivo":"Faltan datos del vehiculo.","categoria_motivo":"datos_incompletos"}'),
  '^ERROR 42501: decision_no_autorizada', 'ni un ciudadano anonimo');

-- E8: los triggers de decisiones siguen juzgando autoria y estado dentro del DEFINER
select matches(pg_temp.decidir(pg_temp.claims('34000000-0000-4000-8000-000000000002'), '34000000-0000-4000-8000-0000000000a6',
    '{"accion":"devolver","motivo":"Faltan datos del vehiculo.","categoria_motivo":"datos_incompletos"}'),
  '^ERROR P0001: decision_autoevaluacion', 'el autor del reporte no decide sobre el suyo');
select matches(pg_temp.decidir(pg_temp.claims('34000000-0000-4000-8000-000000000002'), '34000000-0000-4000-8000-0000000000a7',
    '{"accion":"devolver","motivo":"Faltan datos del vehiculo.","categoria_motivo":"datos_incompletos"}'),
  '^ERROR P0001: decision_estado_invalido', 'un reporte recibido no admite decision');
select matches(pg_temp.decidir(pg_temp.claims('34000000-0000-4000-8000-000000000002'), '34000000-0000-4000-8000-0000000000a1',
    '{"accion":"aprobar","motivo":"Segunda aprobacion sobre el mismo caso.","codigo_confirmado":"C.02","literal_confirmado":"a"}'),
  '^ERROR P0001: decision_estado_invalido', 'un reporte ya aprobado tampoco, aunque tenga score vigente');

-- E8: score desactualizado
select matches(pg_temp.decidir(pg_temp.claims('34000000-0000-4000-8000-000000000002'), '34000000-0000-4000-8000-0000000000a5',
    jsonb_build_object('accion', 'aprobar', 'motivo', 'Vehiculo sobre el anden, placa legible.',
      'codigo_confirmado', 'C.02', 'literal_confirmado', 'a',
      'score_id', (select score_vigente_id from public.reportes where id = '34000000-0000-4000-8000-0000000000a2'))::text),
  '^ERROR P0001: score_desactualizado', 'el score de otro reporte no es el vigente');
select matches(pg_temp.decidir(pg_temp.claims('34000000-0000-4000-8000-000000000002'), '34000000-0000-4000-8000-0000000000a5',
    '{"accion":"aprobar","motivo":"Vehiculo sobre el anden, placa legible.","codigo_confirmado":"C.02","literal_confirmado":"a","score_id":"34000000-0000-4000-8000-00000000ffff"}'),
  '^ERROR P0001: score_desactualizado', 'un score inexistente tampoco');

-- E8: forma de la solicitud
select matches(pg_temp.decidir(pg_temp.claims('34000000-0000-4000-8000-000000000002'), '34000000-0000-4000-8000-0000000000a5',
    '{"accion":"devolver","motivo":"Faltan datos del vehiculo.","categoria_motivo":"datos_incompletos","ip":"10.0.0.1"}'),
  '^ERROR 22023: decision_solicitud_invalida', 'una clave fuera del contrato se rechaza');
select matches(pg_temp.decidir(pg_temp.claims('34000000-0000-4000-8000-000000000002'), '34000000-0000-4000-8000-0000000000a5', '[]'),
  '^ERROR 22023: decision_solicitud_invalida', 'un arreglo no es una solicitud');
select matches(pg_temp.decidir(pg_temp.claims('34000000-0000-4000-8000-000000000002'), '34000000-0000-4000-8000-0000000000a5', '"devolver"'),
  '^ERROR 22023: decision_solicitud_invalida', 'ni un escalar');
select matches(pg_temp.decidir(pg_temp.claims('34000000-0000-4000-8000-000000000002'), '34000000-0000-4000-8000-0000000000a5', null),
  '^ERROR 22023: decision_solicitud_invalida', 'ni null');

-- E8: reporte
select matches(pg_temp.decidir(pg_temp.claims('34000000-0000-4000-8000-000000000002'), '34000000-0000-4000-8000-00000000eeee',
    '{"accion":"devolver","motivo":"Faltan datos del vehiculo.","categoria_motivo":"datos_incompletos"}'),
  '^ERROR P0002: reporte_no_encontrado', 'un reporte inexistente');
select matches(pg_temp.decidir(pg_temp.claims('34000000-0000-4000-8000-000000000002'), null,
    '{"accion":"devolver","motivo":"Faltan datos del vehiculo.","categoria_motivo":"datos_incompletos"}'),
  '^ERROR P0002: reporte_no_encontrado', 'y un reporte null');

-- E8: precedencia
select matches(pg_temp.decidir(null, '34000000-0000-4000-8000-00000000eeee', '{"ip":"10.0.0.1"}'),
  '^ERROR 42501: decision_sin_identidad', 'la identidad se juzga antes que la solicitud y el reporte');
select matches(pg_temp.decidir(pg_temp.claims('34000000-0000-4000-8000-000000000004'), '34000000-0000-4000-8000-00000000eeee',
    '{"accion":"devolver","motivo":"Faltan datos del vehiculo.","categoria_motivo":"datos_incompletos"}'),
  '^ERROR 42501: decision_no_autorizada', 'el rol antes que el reporte');
select matches(pg_temp.decidir(pg_temp.claims('34000000-0000-4000-8000-000000000002'), '34000000-0000-4000-8000-00000000eeee',
    '{"accion":"devolver","motivo":"Faltan datos del vehiculo.","categoria_motivo":"datos_incompletos","ip":"10.0.0.1"}'),
  '^ERROR 22023: decision_solicitud_invalida', 'la solicitud antes que el reporte');
select matches(pg_temp.decidir(pg_temp.claims('34000000-0000-4000-8000-000000000002'), '34000000-0000-4000-8000-00000000eeee',
    '{"accion":"aprobar","motivo":"Vehiculo sobre el anden, placa legible.","codigo_confirmado":"C.02","literal_confirmado":"a","score_id":"34000000-0000-4000-8000-00000000ffff"}'),
  '^ERROR P0002: reporte_no_encontrado', 'el reporte antes que el score');

-- E8: el motivo obligatorio y los CHECK de decisiones siguen siendo la barrera
select matches(pg_temp.decidir(pg_temp.claims('34000000-0000-4000-8000-000000000002'), '34000000-0000-4000-8000-0000000000a5',
    '{"accion":"devolver","categoria_motivo":"datos_incompletos"}'),
  '^ERROR 23502', 'sin motivo: trg_decisiones_motivo_obligatorio');
select matches(pg_temp.decidir(pg_temp.claims('34000000-0000-4000-8000-000000000002'), '34000000-0000-4000-8000-0000000000a5',
    '{"accion":"devolver","motivo":"corto","categoria_motivo":"datos_incompletos"}'),
  '^ERROR 23514: .*decisiones_motivo_largo', 'motivo corto: decisiones_motivo_largo');
select matches(pg_temp.decidir(pg_temp.claims('34000000-0000-4000-8000-000000000002'), '34000000-0000-4000-8000-0000000000a5',
    '{"accion":"sancionar","motivo":"La IA nunca sanciona, ni por la API."}'),
  '^ERROR 22P02', 'una accion fuera del enum no existe');
select matches(pg_temp.decidir(pg_temp.claims('34000000-0000-4000-8000-000000000002'), '34000000-0000-4000-8000-0000000000a5',
    '{"accion":"aprobar","motivo":"Vehiculo sobre el anden, placa legible."}'),
  '^ERROR 23514: .*decisiones_aprobar_codigo', 'aprobar sin codigo confirmado: decisiones_aprobar_codigo');
select matches(pg_temp.decidir(pg_temp.claims('34000000-0000-4000-8000-000000000002'), '34000000-0000-4000-8000-0000000000a5',
    '{"accion":"rechazar","motivo":"La imagen no muestra la infraccion alegada."}'),
  '^ERROR 23514: .*decisiones_motivo_cat', 'rechazar sin categoria: decisiones_motivo_cat');
select matches(pg_temp.decidir(pg_temp.claims('34000000-0000-4000-8000-000000000002'), '34000000-0000-4000-8000-0000000000a5',
    '{"accion":"marcar_duplicado","motivo":"Mismo vehiculo, misma esquina, un minuto despues."}'),
  '^ERROR 23514: .*decisiones_duplicado', 'marcar_duplicado sin original: decisiones_duplicado');

-- =============================================================================
-- 5. Nada de lo rechazado dejo huella y las cadenas siguen integras
-- =============================================================================
-- E8
select is(
  (select string_agg(r.id::text || ':' || r.estado::text, ',' order by r.id)
     from public.reportes r
    where r.id in ('34000000-0000-4000-8000-0000000000a5', '34000000-0000-4000-8000-0000000000a6',
                   '34000000-0000-4000-8000-0000000000a7'))
  || '|' || (select count(*)::int from public.decisiones d
              where d.reporte_id in ('34000000-0000-4000-8000-0000000000a5', '34000000-0000-4000-8000-0000000000a6',
                                     '34000000-0000-4000-8000-0000000000a7')),
  '34000000-0000-4000-8000-0000000000a5:en_revision,34000000-0000-4000-8000-0000000000a6:en_revision,'
  || '34000000-0000-4000-8000-0000000000a7:recibido|0',
  'los reportes de los rechazos siguen como estaban y sin decisiones');
select is(
  (select count(*)::int from public.decisiones d
    where d.via = 'api' and d.reporte_id::text like '34000000-0000-4000-8000-0000000000a%'), 4,
  'exactamente cuatro decisiones via api');
select is(
  (select count(*)::int from public.custodia_eventos ce
    where ce.accion = 'decision_registrada' and ce.payload ->> 'via' = 'api'
      and ce.reporte_id::text like '34000000-0000-4000-8000-0000000000a%'), 4,
  'y cuatro decision_registrada con via = api en las cadenas');
select ok(
  (select bool_and((select integra from public.verificar_cadena(r.id)))
     from public.reportes r where r.id::text like '34000000-0000-4000-8000-0000000000a%'),
  'las siete cadenas siguen integras');

-- =============================================================================
-- 6. Cerrar el bucle del error de análisis por la API (lote 98)
-- =============================================================================
-- b9: en revision con score, devuelto, reanalisis cerrado como incompleto.
select pg_temp.corrida_completa('34000000-0000-4000-8000-0000000000b9',
  '34000000-0000-4000-8000-000000000001', '34000000-0000-4000-8000-0000000000e9', 55);
do $$ begin
  perform set_config('qtpillo.t34_b9dev', pg_temp.decidir(pg_temp.claims('34000000-0000-4000-8000-000000000002'),
    '34000000-0000-4000-8000-0000000000b9',
    '{"accion":"devolver","categoria_motivo":"datos_incompletos","motivo":"Primera devolucion del expediente b9."}'), true);
end $$;
update public.analisis set estado = 'en_proceso'
 where reporte_id = '34000000-0000-4000-8000-0000000000b9' and version = 2;
set local role qtpillo_worker;
select public.marcar_analisis_incompleto_definitivo(
  (select id from public.analisis where reporte_id = '34000000-0000-4000-8000-0000000000b9' and version = 2),
  'reanalisis_fallido', 'El reanalisis de b9 volvio a fallar.');
reset role;
do $$ begin
  perform set_config('qtpillo.t34_b9', pg_temp.decidir(pg_temp.claims('34000000-0000-4000-8000-000000000002'),
    '34000000-0000-4000-8000-0000000000b9',
    '{"accion":"rechazar","categoria_motivo":"evidencia_insuficiente","motivo":"No fue posible verificar el expediente tras el reanalisis fallido."}'), true);
end $$;
select matches(pg_temp.j('qtpillo.t34_b9') ->> 'decision_id', '^[0-9a-f]{8}-[0-9a-f]{4}-',
  'la API acepta el rechazo excepcional sin score del reanalisis fallido');
select is(
  (select d.accion::text || '|' || d.categoria_motivo::text || '|' || coalesce(d.score_id::text, 'null')
        || '|' || d.via::text
     from public.decisiones d where d.id::text = pg_temp.j('qtpillo.t34_b9') ->> 'decision_id')
  || '|' || (select estado::text from public.reportes where id = '34000000-0000-4000-8000-0000000000b9'),
  'rechazar|evidencia_insuficiente|null|api|rechazado',
  'la fila excepcional queda rechazada, via api y con score_id nulo aunque el reporte tenia score');
select ok(
  (select decision_final_en is not null from public.reportes where id = '34000000-0000-4000-8000-0000000000b9'),
  'el rechazo excepcional fija el ancla de retencion');
select is(
  (select bool_and(x like 'ERROR P0001: decision_estado_invalido%') from unnest(array[
     pg_temp.decidir(pg_temp.claims('34000000-0000-4000-8000-000000000002'), '34000000-0000-4000-8000-0000000000b9',
       '{"accion":"devolver","categoria_motivo":"datos_incompletos","motivo":"Segunda devolucion desde la recurrencia."}'),
     pg_temp.decidir(pg_temp.claims('34000000-0000-4000-8000-000000000002'), '34000000-0000-4000-8000-0000000000b9',
       '{"accion":"aprobar","codigo_confirmado":"C.02","literal_confirmado":"a","motivo":"Aprobar pese al reanalisis fallido."}'),
     pg_temp.decidir(pg_temp.claims('34000000-0000-4000-8000-000000000002'), '34000000-0000-4000-8000-0000000000b9',
       '{"accion":"marcar_duplicado","reporte_duplicado_de":"34000000-0000-4000-8000-0000000000a1","motivo":"Marcar duplicado pese al reanalisis fallido."}')
   ]) as t(x)),
  true, 'la API no puede aprobar, duplicar ni devolver de nuevo la misma recurrencia');
select ok(
  (select integra from public.verificar_cadena('34000000-0000-4000-8000-0000000000b9')),
  'la cadena de b9 sigue integra tras el rechazo excepcional');
select is(
  (select count(*)::int from public.decisiones where reporte_id = '34000000-0000-4000-8000-0000000000b9')::text
  || '|' || (select count(*)::int from public.custodia_eventos
              where reporte_id = '34000000-0000-4000-8000-0000000000b9' and accion = 'decision_registrada')::text,
  '2|2', 'los tres intentos prohibidos no dejan decisiones ni eventos extra');

-- =============================================================================
-- 7. Rechazo sin evaluación vigente por la API (lote 100)
-- =============================================================================
-- b8: en revision sin score vigente.
insert into public.reportes (id, autor_id, ubicacion, aviso_legal_id, consentimiento_hash)
values ('34000000-0000-4000-8000-0000000000b8', '34000000-0000-4000-8000-000000000001',
  extensions.st_setsrid(extensions.st_makepoint(-75.5812, 6.2442), 4326)::extensions.geography,
  (select id from public.avisos_legales where vigente_hasta is null),
  (select sha256 from public.avisos_legales where vigente_hasta is null));
update public.reportes set estado = 'en_analisis' where id = '34000000-0000-4000-8000-0000000000b8';
update public.reportes set estado = 'en_revision' where id = '34000000-0000-4000-8000-0000000000b8';

-- La categoría sigue restringida sin evaluación.
select matches(pg_temp.decidir(pg_temp.claims('34000000-0000-4000-8000-000000000002'), '34000000-0000-4000-8000-0000000000b8',
    '{"accion":"rechazar","categoria_motivo":"no_es_infraccion","motivo":"La imagen no muestra la infraccion alegada."}'),
  '^ERROR P0001: decision_categoria_invalida', 'sin evaluacion la API no describe el fondo');
-- Aprobar y duplicar sin score siguen bloqueados por el CHECK.
select matches(pg_temp.decidir(pg_temp.claims('34000000-0000-4000-8000-000000000002'), '34000000-0000-4000-8000-0000000000b8',
    '{"accion":"aprobar","codigo_confirmado":"C.02","literal_confirmado":"a","motivo":"Vehiculo sobre el anden, placa legible."}'),
  '^ERROR 23514', 'aprobar sin evaluacion no pasa el CHECK decisiones_score');
select matches(pg_temp.decidir(pg_temp.claims('34000000-0000-4000-8000-000000000002'), '34000000-0000-4000-8000-0000000000b8',
    '{"accion":"marcar_duplicado","reporte_duplicado_de":"34000000-0000-4000-8000-0000000000a2","motivo":"Mismo vehiculo, misma esquina, un minuto despues."}'),
  '^ERROR 23514', 'marcar duplicado sin evaluacion no pasa el CHECK decisiones_score');
-- El rechazo sin evaluación es la salida.
do $$ begin
  perform set_config('qtpillo.t34_b8', pg_temp.decidir(pg_temp.claims('34000000-0000-4000-8000-000000000002'),
    '34000000-0000-4000-8000-0000000000b8',
    '{"accion":"rechazar","categoria_motivo":"evidencia_insuficiente","motivo":"El analisis no produjo evaluacion oficial para este expediente."}'), true);
end $$;
select matches(pg_temp.j('qtpillo.t34_b8') ->> 'decision_id', '^[0-9a-f]{8}-[0-9a-f]{4}-',
  'la API acepta el rechazo sin evaluacion de un expediente en revision');
select is(
  (select d.accion::text || '|' || d.categoria_motivo::text || '|' || coalesce(d.score_id::text, 'null')
        || '|' || d.via::text
     from public.decisiones d where d.id::text = pg_temp.j('qtpillo.t34_b8') ->> 'decision_id')
  || '|' || (select estado::text from public.reportes where id = '34000000-0000-4000-8000-0000000000b8'),
  'rechazar|evidencia_insuficiente|null|api|rechazado',
  'la fila sin evaluacion queda rechazada, via api y con score_id nulo');
select ok(
  (select decision_final_en is not null from public.reportes where id = '34000000-0000-4000-8000-0000000000b8'),
  'el rechazo sin evaluacion fija el ancla de retencion');

select * from finish();
rollback;

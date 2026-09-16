-- =============================================================================
-- QTPillo · test 36 · decisiones solo por la API
-- Cubre E12 (sdd/reto1-api-custodia-conector/spec) y A-07 · valida lote 50
-- Garantia: ninguna sesion de Supabase Auth inserta en decisiones (sin privilegio INSERT y
-- sin politica de INSERT: validador, administrador, ciudadano y anon reciben 42501 de
-- privilegio, no de RLS); la lectura de backoffice y de qtpillo_api sigue intacta; la
-- retencion del motivo por el owner sigue siendo la unica mutacion admitida;
-- registrar_decision_api() sigue registrando como qtpillo_api con los claims del validador
-- y, ademas, rechaza con 22023 decision_solicitud_invalida, antes de cualquier escritura,
-- una clasificacion_ia_id que no sea del reporte y un reporte_duplicado_de igual al reporte;
-- firma, columnas devueltas y ACL de la funcion no cambian; las cadenas quedan integras.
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
select plan(65);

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
-- denegado() es el mensaje de PostgreSQL para 42501 por falta de privilegio sobre una
-- tabla, en ingles (Supabase) o en espanol (PostgreSQL local). La RLS dice otra cosa
-- (row-level security / seguridad de registros): si aparece, la barrera no es el privilegio.
create function pg_temp.denegado(p_tabla text) returns text
language sql immutable as $f$
  select '^ERROR 42501: (permission denied for table|permiso denegado a la tabla) ' || p_tabla || '\M'
$f$;
create function pg_temp.puede(p_rol text, p_firma text) returns boolean
language sql stable as $f$
  select case when to_regrole(p_rol) is null or to_regprocedure(p_firma) is null then null
              else has_function_privilege(p_rol::name, to_regprocedure(p_firma)::oid, 'EXECUTE') end
$f$;
-- huella() resume lo que una decision deja: filas, eventos decision_registrada y auditoria.
create function pg_temp.huella(p_reporte uuid) returns text
language sql stable as $f$
  select (select estado::text from public.reportes where id = p_reporte) || '|'
      || (select count(*) from public.decisiones where reporte_id = p_reporte) || '|'
      || (select count(*) from public.custodia_eventos
           where reporte_id = p_reporte and accion = 'decision_registrada') || '|'
      || (select count(*) from public.auditoria_log
           where reporte_id = p_reporte and accion like 'decision.%')
$f$;

-- ── Identidades ─────────────────────────────────────────────────────────────
insert into auth.users (instance_id, id, aud, role, email, created_at, updated_at)
values
 ('00000000-0000-0000-0000-000000000000','36000000-0000-4000-8000-000000000001','authenticated','authenticated','autor@t36.test',now(),now()),
 ('00000000-0000-0000-0000-000000000000','36000000-0000-4000-8000-000000000002','authenticated','authenticated','val@t36.test',now(),now()),
 ('00000000-0000-0000-0000-000000000000','36000000-0000-4000-8000-000000000003','authenticated','authenticated','admin@t36.test',now(),now()),
 ('00000000-0000-0000-0000-000000000000','36000000-0000-4000-8000-000000000004','authenticated','authenticated','ciu@t36.test',now(),now())
on conflict (id) do nothing;
update public.perfiles set rol = 'validador'     where id = '36000000-0000-4000-8000-000000000002';
update public.perfiles set rol = 'administrador' where id = '36000000-0000-4000-8000-000000000003';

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
  -- La propuesta de la IA que el validador tendra delante: una clasificacion VLM de la corrida.
  insert into public.clasificaciones (id, analisis_id, reporte_id, fuente, codigo_infraccion, literal,
                                      confianza, razonamiento, esquema_valido, modelo_id, prompt_version)
  values (('36000000-0000-4000-8000-0000000000c' || right(p_reporte::text, 1))::uuid, v_ana, p_reporte,
          'vlm', 'C.02', 'a', 0.9, 'Vehiculo estacionado sobre el anden.', true,
          (select id from public.modelos_ia where clave = 'vlm-claude-haiku-4-5'), 'p1');
  update public.analisis set estado = 'completado' where id = v_ana;
  return v_ana;
end $$;

-- a1..a5: del ciudadano, en revision (score 55 = banda revisar), cada uno con su
-- clasificacion VLM c1..c5.
select pg_temp.corrida_completa(('36000000-0000-4000-8000-0000000000a' || n::text)::uuid,
  '36000000-0000-4000-8000-000000000001', ('36000000-0000-4000-8000-0000000000e' || n::text)::uuid, 55)
  from generate_series(1, 5) as n;

select is(
  (select count(*)::int from public.reportes r
    where r.id::text like '36000000-0000-4000-8000-0000000000a%'
      and r.estado = 'en_revision' and r.score_vigente_id is not null
      and exists (select 1 from public.clasificaciones c
                   where c.reporte_id = r.id and c.fuente = 'vlm')), 5,
  'fixture: cinco reportes en revision con score oficial y una clasificacion VLM cada uno');

-- =============================================================================
-- 1. Privilegios y politicas: ninguna sesion escribe decisiones
-- =============================================================================
-- E12
select table_privs_are('public', 'decisiones', 'authenticated', array['SELECT'],
  'authenticated solo tiene SELECT sobre decisiones: sin INSERT, UPDATE, DELETE ni TRUNCATE');
select table_privs_are('public', 'decisiones', 'anon', array[]::text[],
  'anon no tiene ningun privilegio sobre decisiones');
select table_privs_are('public', 'decisiones', 'qtpillo_api', array['SELECT'],
  'qtpillo_api solo lee decisiones: inserta unicamente a traves de registrar_decision_api()');
select table_privs_are('public', 'decisiones', 'qtpillo_worker', array[]::text[],
  'qtpillo_worker sigue sin privilegio alguno sobre decisiones');
select table_privs_are('public', 'decisiones', 'qtpillo_simulador', array[]::text[],
  'qtpillo_simulador sigue sin privilegio alguno sobre decisiones');
select policies_are('public', 'decisiones',
  array['decisiones_select_backoffice', 'decisiones_select_api'],
  'decisiones solo tiene politicas de lectura: backoffice y api; ninguna de INSERT');
select is(
  (select count(*)::int from pg_policies
    where schemaname = 'public' and tablename = 'decisiones' and cmd <> 'SELECT'), 0,
  'ninguna politica de escritura sobre decisiones, para ningun rol');

-- =============================================================================
-- 2. INSERT directo: 42501 de privilegio para toda sesion
-- =============================================================================
-- E12: el mensaje es el del privilegio (permission denied for table), no el de la RLS.
select matches(pg_temp.como('authenticated', pg_temp.claims('36000000-0000-4000-8000-000000000002'),
  $$insert into public.decisiones (reporte_id, validador_id, accion, categoria_motivo, motivo)
    values ('36000000-0000-4000-8000-0000000000a5', '36000000-0000-4000-8000-000000000002',
            'devolver', 'datos_incompletos', 'Faltan datos del vehiculo.')$$),
  pg_temp.denegado('decisiones'),
  'el validador no inserta decisiones por PostgREST: permiso denegado sobre la tabla');
select matches(pg_temp.como('authenticated', pg_temp.claims('36000000-0000-4000-8000-000000000003'),
  $$insert into public.decisiones (reporte_id, validador_id, accion, categoria_motivo, motivo)
    values ('36000000-0000-4000-8000-0000000000a5', '36000000-0000-4000-8000-000000000003',
            'rechazar', 'no_es_infraccion', 'La imagen no muestra la infraccion alegada.')$$),
  pg_temp.denegado('decisiones'),
  'la administracion tampoco: la decision entra por la API');
select matches(pg_temp.como('authenticated', pg_temp.claims('36000000-0000-4000-8000-000000000004'),
  $$insert into public.decisiones (reporte_id, validador_id, accion, categoria_motivo, motivo)
    values ('36000000-0000-4000-8000-0000000000a5', '36000000-0000-4000-8000-000000000004',
            'devolver', 'datos_incompletos', 'Un ciudadano intentando decidir.')$$),
  pg_temp.denegado('decisiones'),
  'ni un ciudadano con sesion');
select matches(pg_temp.como('authenticated', pg_temp.claims('36000000-0000-4000-8000-000000000002', true),
  $$insert into public.decisiones (reporte_id, validador_id, accion, categoria_motivo, motivo)
    values ('36000000-0000-4000-8000-0000000000a5', '36000000-0000-4000-8000-000000000002',
            'devolver', 'datos_incompletos', 'Sesion anonima con sub de validador.')$$),
  pg_temp.denegado('decisiones'),
  'ni una sesion anonima aunque el sub tenga rol de validacion');
select matches(pg_temp.como('anon', null,
  $$insert into public.decisiones (reporte_id, validador_id, accion, categoria_motivo, motivo)
    values ('36000000-0000-4000-8000-0000000000a5', '36000000-0000-4000-8000-000000000002',
            'devolver', 'datos_incompletos', 'anon intentando decidir.')$$),
  pg_temp.denegado('decisiones'),
  'ni anon');
select matches(pg_temp.como('authenticated', pg_temp.claims('36000000-0000-4000-8000-000000000002'),
  $$insert into public.decisiones (reporte_id, validador_id, accion, categoria_motivo, motivo)
    values ('36000000-0000-4000-8000-0000000000a5', '36000000-0000-4000-8000-000000000003',
            'devolver', 'datos_incompletos', 'Intento de firmar en nombre de otra persona.')$$),
  pg_temp.denegado('decisiones'),
  'firmar a nombre de otro se rechaza por privilegio, antes de que la RLS tenga que juzgarlo');
select matches(pg_temp.como('qtpillo_api', pg_temp.claims('36000000-0000-4000-8000-000000000002'),
  $$insert into public.decisiones (reporte_id, validador_id, accion, categoria_motivo, motivo, via)
    values ('36000000-0000-4000-8000-0000000000a5', '36000000-0000-4000-8000-000000000002',
            'devolver', 'datos_incompletos', 'Faltan datos del vehiculo.', 'api')$$),
  pg_temp.denegado('decisiones'),
  'qtpillo_api no escribe decisiones directamente: solo por la funcion');
select is(pg_temp.huella('36000000-0000-4000-8000-0000000000a5'), 'en_revision|0|0|0',
  'ningun intento directo dejo fila, evento ni auditoria: a5 sigue en revision');

-- =============================================================================
-- 3. La API sigue decidiendo: registrar_decision_api como qtpillo_api con claims
-- =============================================================================
-- E12: aprobar a1 citando la clasificacion VLM del propio reporte y el score vigente
do $$ begin
  perform set_config('qtpillo.t36_a1', pg_temp.decidir(pg_temp.claims('36000000-0000-4000-8000-000000000002'),
    '36000000-0000-4000-8000-0000000000a1',
    jsonb_build_object('accion', 'aprobar', 'motivo', 'Vehiculo claramente sobre el anden, placa legible.',
      'codigo_confirmado', 'C.02', 'literal_confirmado', 'a',
      'clasificacion_ia_id', '36000000-0000-4000-8000-0000000000c1',
      'score_id', (select score_vigente_id from public.reportes where id = '36000000-0000-4000-8000-0000000000a1'))::text), true);
end $$;
select matches(pg_temp.j('qtpillo.t36_a1') ->> 'decision_id', '^[0-9a-f]{8}-[0-9a-f]{4}-',
  'el validador aprueba por la API y recibe el id de la decision');
select is(
  (select d.validador_id::text || '|' || d.accion::text || '|' || d.via::text || '|' || d.clasificacion_ia_id::text
       || '|' || d.codigo_confirmado || '|' || d.literal_confirmado
     from public.decisiones d where d.id::text = pg_temp.j('qtpillo.t36_a1') ->> 'decision_id'),
  '36000000-0000-4000-8000-000000000002|aprobar|api|36000000-0000-4000-8000-0000000000c1|C.02|a',
  'la decision queda con via = api, validador_id = sub y la clasificacion del propio reporte');
select is(
  (pg_temp.j('qtpillo.t36_a1') ->> 'estado_reporte') || '|'
    || (select estado::text from public.reportes where id = '36000000-0000-4000-8000-0000000000a1'),
  'aprobado|aprobado', 'decisiones_aplicar dejo el reporte aprobado');
select is(
  (select integra::text || '|' || hash_cabeza from public.verificar_cadena('36000000-0000-4000-8000-0000000000a1')),
  'true|' || (pg_temp.j('qtpillo.t36_a1') ->> 'hash'),
  'la cadena sigue integra y el hash devuelto es su cabeza');

-- =============================================================================
-- 4. A-07: las referencias de la solicitud pertenecen al reporte
-- =============================================================================
-- Rechazos sobre a2 y a3, todos 22023 decision_solicitud_invalida y sin huella.
select matches(pg_temp.decidir(pg_temp.claims('36000000-0000-4000-8000-000000000002'), '36000000-0000-4000-8000-0000000000a2',
    '{"accion":"aprobar","motivo":"Vehiculo sobre el anden, placa legible.","codigo_confirmado":"C.02","literal_confirmado":"a","clasificacion_ia_id":"36000000-0000-4000-8000-0000000000c1"}'),
  '^ERROR 22023: decision_solicitud_invalida', 'una clasificacion de OTRO reporte se rechaza como solicitud invalida');
select matches(pg_temp.decidir(pg_temp.claims('36000000-0000-4000-8000-000000000003'), '36000000-0000-4000-8000-0000000000a2',
    '{"accion":"rechazar","motivo":"La imagen no muestra la infraccion alegada.","categoria_motivo":"no_es_infraccion","clasificacion_ia_id":"36000000-0000-4000-8000-0000000000c3"}'),
  '^ERROR 22023: decision_solicitud_invalida', 'tambien para la administracion y en cualquier accion');
select matches(pg_temp.decidir(pg_temp.claims('36000000-0000-4000-8000-000000000002'), '36000000-0000-4000-8000-0000000000a2',
    '{"accion":"aprobar","motivo":"Vehiculo sobre el anden, placa legible.","codigo_confirmado":"C.02","literal_confirmado":"a","clasificacion_ia_id":"36000000-0000-4000-8000-00000000ffff"}'),
  '^ERROR 22023: decision_solicitud_invalida', 'una clasificacion inexistente tampoco es del reporte');
select matches(pg_temp.decidir(pg_temp.claims('36000000-0000-4000-8000-000000000002'), '36000000-0000-4000-8000-0000000000a3',
    '{"accion":"marcar_duplicado","motivo":"Mismo vehiculo, misma esquina, un minuto despues.","reporte_duplicado_de":"36000000-0000-4000-8000-0000000000a3"}'),
  '^ERROR 22023: decision_solicitud_invalida', 'un reporte no es duplicado de si mismo');
select matches(pg_temp.decidir(pg_temp.claims('36000000-0000-4000-8000-000000000002'), '36000000-0000-4000-8000-0000000000a3',
    '{"accion":"devolver","motivo":"Faltan datos del vehiculo.","categoria_motivo":"datos_incompletos","reporte_duplicado_de":"36000000-0000-4000-8000-0000000000a3"}'),
  '^ERROR 22023: decision_solicitud_invalida', 'la referencia a si mismo se rechaza aunque la accion no sea marcar_duplicado');
select is(pg_temp.huella('36000000-0000-4000-8000-0000000000a2') || '/' || pg_temp.huella('36000000-0000-4000-8000-0000000000a3'),
  'en_revision|0|0|0/en_revision|0|0|0',
  'ningun rechazo de A-07 dejo fila, evento ni auditoria: a2 y a3 siguen en revision');
select is(
  (select duplicado_de::text from public.reportes where id = '36000000-0000-4000-8000-0000000000a3'), null,
  'a3 no quedo marcado como duplicado de si mismo');

-- Precedencia: identidad y rol antes; solicitud antes que reporte y que score.
select matches(pg_temp.decidir(pg_temp.claims('36000000-0000-4000-8000-000000000004'), '36000000-0000-4000-8000-0000000000a2',
    '{"accion":"aprobar","motivo":"Vehiculo sobre el anden, placa legible.","codigo_confirmado":"C.02","literal_confirmado":"a","clasificacion_ia_id":"36000000-0000-4000-8000-0000000000c1"}'),
  '^ERROR 42501: decision_no_autorizada', 'el rol se juzga antes que la pertenencia de la clasificacion');
select matches(pg_temp.decidir(null, '36000000-0000-4000-8000-0000000000a3',
    '{"accion":"marcar_duplicado","motivo":"Mismo vehiculo, misma esquina, un minuto despues.","reporte_duplicado_de":"36000000-0000-4000-8000-0000000000a3"}'),
  '^ERROR 42501: decision_sin_identidad', 'y la identidad antes que la referencia a si mismo');
select matches(pg_temp.decidir(pg_temp.claims('36000000-0000-4000-8000-000000000002'), '36000000-0000-4000-8000-00000000eeee',
    '{"accion":"marcar_duplicado","motivo":"Mismo vehiculo, misma esquina, un minuto despues.","reporte_duplicado_de":"36000000-0000-4000-8000-00000000eeee"}'),
  '^ERROR 22023: decision_solicitud_invalida', 'la referencia a si mismo se juzga antes que la existencia del reporte');
select matches(pg_temp.decidir(pg_temp.claims('36000000-0000-4000-8000-000000000002'), '36000000-0000-4000-8000-00000000eeee',
    '{"accion":"aprobar","motivo":"Vehiculo sobre el anden, placa legible.","codigo_confirmado":"C.02","literal_confirmado":"a","clasificacion_ia_id":"36000000-0000-4000-8000-0000000000c1"}'),
  '^ERROR 22023: decision_solicitud_invalida', 'y la pertenencia de la clasificacion tambien: la solicitud antes que el reporte');
select matches(pg_temp.decidir(pg_temp.claims('36000000-0000-4000-8000-000000000002'), '36000000-0000-4000-8000-0000000000a3',
    jsonb_build_object('accion', 'aprobar', 'motivo', 'Vehiculo sobre el anden, placa legible.',
      'codigo_confirmado', 'C.02', 'literal_confirmado', 'a',
      'clasificacion_ia_id', '36000000-0000-4000-8000-0000000000c1',
      'score_id', (select score_vigente_id from public.reportes where id = '36000000-0000-4000-8000-0000000000a2'))::text),
  '^ERROR 22023: decision_solicitud_invalida', 'la solicitud antes que el score desactualizado');
select matches(pg_temp.decidir(pg_temp.claims('36000000-0000-4000-8000-000000000002'), '36000000-0000-4000-8000-0000000000a3',
    '{"accion":"aprobar","motivo":"Vehiculo sobre el anden, placa legible.","codigo_confirmado":"C.02","literal_confirmado":"a","clasificacion_ia_id":"no-es-uuid"}'),
  '^ERROR 22P02', 'una clasificacion que no es uuid falla por tipo, sin codigo nuevo');
select is(pg_temp.huella('36000000-0000-4000-8000-0000000000a2') || '/' || pg_temp.huella('36000000-0000-4000-8000-0000000000a3'),
  'en_revision|0|0|0/en_revision|0|0|0',
  'las comprobaciones de precedencia tampoco dejaron huella');

-- Lo que si pasa: clasificacion del propio reporte (ya visto en a1), clasificacion_ia_id
-- null explicito, sin clasificacion, y duplicado de otro reporte.
do $$ begin
  perform set_config('qtpillo.t36_a2', pg_temp.decidir(pg_temp.claims('36000000-0000-4000-8000-000000000003'),
    '36000000-0000-4000-8000-0000000000a2',
    '{"accion":"rechazar","motivo":"La imagen no muestra la infraccion alegada.","categoria_motivo":"no_es_infraccion","clasificacion_ia_id":null}'), true);
end $$;
select is(
  (pg_temp.j('qtpillo.t36_a2') ->> 'estado_reporte') || '|'
    || (select d.clasificacion_ia_id is null and d.via = 'api' from public.decisiones d
         where d.id::text = pg_temp.j('qtpillo.t36_a2') ->> 'decision_id')::text,
  'rechazado|true', 'clasificacion_ia_id null explicito equivale a ausente: la administracion rechaza a2');
do $$ begin
  perform set_config('qtpillo.t36_a3', pg_temp.decidir(pg_temp.claims('36000000-0000-4000-8000-000000000002'),
    '36000000-0000-4000-8000-0000000000a3',
    '{"accion":"devolver","motivo":"Faltan datos del vehiculo y la hora.","categoria_motivo":"datos_incompletos"}'), true);
end $$;
select is(
  (pg_temp.j('qtpillo.t36_a3') ->> 'estado_reporte') || '|'
    || (select count(*)::int from public.analisis a
         where a.reporte_id = '36000000-0000-4000-8000-0000000000a3' and a.version = 2 and a.estado = 'pendiente'),
  'devuelto|1', 'sin clasificacion ni duplicado la solicitud pasa: devolver encola la corrida 2');
do $$ begin
  perform set_config('qtpillo.t36_a4', pg_temp.decidir(pg_temp.claims('36000000-0000-4000-8000-000000000002'),
    '36000000-0000-4000-8000-0000000000a4',
    '{"accion":"marcar_duplicado","motivo":"Mismo vehiculo, misma esquina, un minuto despues.","reporte_duplicado_de":"36000000-0000-4000-8000-0000000000a1","clasificacion_ia_id":"36000000-0000-4000-8000-0000000000c4"}'), true);
end $$;
select is(
  (pg_temp.j('qtpillo.t36_a4') ->> 'estado_reporte') || '|'
    || (select estado::text || '|' || duplicado_de::text from public.reportes where id = '36000000-0000-4000-8000-0000000000a4'),
  'duplicado|duplicado|36000000-0000-4000-8000-0000000000a1',
  'duplicado de OTRO reporte con la clasificacion propia: marcar_duplicado deja a4 duplicado de a1');

-- =============================================================================
-- 5. Lectura intacta
-- =============================================================================
-- E12
select is(pg_temp.como('authenticated', pg_temp.claims('36000000-0000-4000-8000-000000000002'),
    $$select count(*)::text from public.decisiones where reporte_id::text like '36000000-0000-4000-8000-0000000000a%'$$),
  '4', 'el validador lee las cuatro decisiones (decisiones_select_backoffice)');
select is(pg_temp.como('authenticated', pg_temp.claims('36000000-0000-4000-8000-000000000003'),
    $$select count(*)::text from public.decisiones where reporte_id::text like '36000000-0000-4000-8000-0000000000a%'$$),
  '4', 'la administracion tambien');
select is(pg_temp.como('qtpillo_api', null,
    $$select count(*)::text from public.decisiones where reporte_id::text like '36000000-0000-4000-8000-0000000000a%'$$),
  '4', 'qtpillo_api las lee (decisiones_select_api)');
select is(pg_temp.como('authenticated', pg_temp.claims('36000000-0000-4000-8000-000000000001'),
    $$select count(*)::text from public.decisiones$$),
  '0', 'el autor no lee la tabla decisiones: el motivo y quien decide no son superficie del ciudadano');
select is(pg_temp.como('authenticated', pg_temp.claims('36000000-0000-4000-8000-000000000001'),
    $$select decision_accion::text from public.v_mis_reportes where reporte_id = '36000000-0000-4000-8000-0000000000a1'$$),
  'aprobar', 'y sabe por v_mis_reportes que su reporte se aprobo');
select matches(pg_temp.como('anon', null, $$select count(*)::text from public.decisiones$$),
  pg_temp.denegado('decisiones'), 'anon no lee decisiones');
select matches(pg_temp.como('qtpillo_worker', null, $$select count(*)::text from public.decisiones$$),
  pg_temp.denegado('decisiones'), 'ni el worker');

-- =============================================================================
-- 6. Append-only con la unica excepcion de la retencion, intacta
-- =============================================================================
-- E12: ningun rol de aplicacion muta; el owner anula el motivo solo sobre un reporte elegible.
select matches(pg_temp.como('authenticated', pg_temp.claims('36000000-0000-4000-8000-000000000002'),
    $$update public.decisiones set motivo = null where reporte_id = '36000000-0000-4000-8000-0000000000a1'$$),
  pg_temp.denegado('decisiones'), 'el validador no tiene UPDATE sobre decisiones');
select matches(pg_temp.como('authenticated', pg_temp.claims('36000000-0000-4000-8000-000000000003'),
    $$delete from public.decisiones where reporte_id = '36000000-0000-4000-8000-0000000000a1'$$),
  pg_temp.denegado('decisiones'), 'la administracion no tiene DELETE');
select matches(pg_temp.como('qtpillo_api', null,
    $$update public.decisiones set motivo = null where reporte_id = '36000000-0000-4000-8000-0000000000a1'$$),
  pg_temp.denegado('decisiones'), 'qtpillo_api no tiene UPDATE');
select throws_ok(
  $$update public.decisiones set motivo = null where reporte_id = '36000000-0000-4000-8000-0000000000a1'$$,
  'P0001', 'mutacion_prohibida: la tabla public.decisiones es append-only',
  'el owner no anula el motivo de un expediente que la retencion aun no elige');
update public.reportes
   set decision_final_en = now() - interval '400 days', estado_cambiado_en = now() - interval '400 days'
 where id = '36000000-0000-4000-8000-0000000000a1';
select throws_ok(
  $$update public.decisiones set motivo = 'Otro motivo con mas de diez caracteres' where reporte_id = '36000000-0000-4000-8000-0000000000a1'$$,
  'P0001', 'mutacion_prohibida: la tabla public.decisiones es append-only',
  'elegible: reescribir el motivo sigue prohibido');
select lives_ok(
  $$update public.decisiones set motivo = null where reporte_id = '36000000-0000-4000-8000-0000000000a1'$$,
  'elegible: el owner anula solo el motivo (la retencion sigue funcionando)');
select is(
  (select motivo is null and via = 'api' from public.decisiones where reporte_id = '36000000-0000-4000-8000-0000000000a1'),
  true, 'el motivo queda null y la decision sigue existiendo');
select ok((select integra from public.verificar_cadena('36000000-0000-4000-8000-0000000000a1')),
  'la cadena conserva el hash del motivo y sigue integra');

-- =============================================================================
-- 7. Firma, columnas y ACL de la funcion sin cambios
-- =============================================================================
-- E12
select has_function('public', 'registrar_decision_api', array['uuid','jsonb'],
  'registrar_decision_api(uuid, jsonb) existe');
select is_definer('public', 'registrar_decision_api', array['uuid','jsonb'],
  'sigue siendo SECURITY DEFINER: el EXECUTE es la guarda');
select is(
  (select pg_get_function_result(to_regprocedure('public.registrar_decision_api(uuid,jsonb)'))),
  'TABLE(decision_id uuid, creado_en timestamp with time zone, estado_reporte estado_reporte, '
  || 'evento_id bigint, secuencia integer, hash text)',
  'devuelve las mismas seis columnas del contrato');
select function_privs_are('public', 'registrar_decision_api', array['uuid','jsonb'], 'qtpillo_api',
  array['EXECUTE'], 'qtpillo_api ejecuta registrar_decision_api');
select is(pg_temp.puede(r, 'public.registrar_decision_api(uuid,jsonb)'), false,
  r || ' no ejecuta registrar_decision_api')
  from (values ('authenticated'), ('anon'), ('qtpillo_worker'), ('qtpillo_simulador'), ('service_role')) as v(r);
select matches(pg_temp.como('authenticated', pg_temp.claims('36000000-0000-4000-8000-000000000002'),
  $$select public.registrar_decision_api('36000000-0000-4000-8000-0000000000a5',
      '{"accion":"devolver","motivo":"Faltan datos del vehiculo.","categoria_motivo":"datos_incompletos"}')::text$$),
  '^ERROR 42501', 'un validador con sesion authenticated no llama a la funcion: decide por la API');
select is(
  (select count(*)::int from public.decisiones d
    where d.via = 'api' and d.reporte_id::text like '36000000-0000-4000-8000-0000000000a%'), 4,
  'exactamente cuatro decisiones, todas via api');
select is(pg_temp.huella('36000000-0000-4000-8000-0000000000a5'), 'en_revision|0|0|0',
  'a5 termina como empezo: ninguna via distinta de la API dejo huella');
select ok(
  (select bool_and((select integra from public.verificar_cadena(r.id)))
     from public.reportes r where r.id::text like '36000000-0000-4000-8000-0000000000a%'),
  'las cinco cadenas siguen integras');

select * from finish();
rollback;

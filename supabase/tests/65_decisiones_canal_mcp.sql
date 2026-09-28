-- =============================================================================
-- QTPillo · test 65 · decisiones canal MCP
-- Cubre E5, E8, E9 (sdd/reto1-mcp-dominio/spec) · valida lote 86
-- Garantia: registrar_decision_canal(uuid, jsonb, via_decision, uuid) es el unico cuerpo
-- que registra una decision por un canal de integracion y nadie la ejecuta directamente;
-- registrar_decision_mcp(uuid, jsonb, uuid) la expone solo a qtpillo_api con las 7
-- columnas decision_id, creado_en, estado_reporte, evento_id, secuencia, hash, repetida;
-- registrar_decision_api(uuid, jsonb) conserva firma, columnas y ACL. La decision MCP
-- exige persona identificada en los claims (42501 decision_sin_identidad), rol de
-- validacion en cuenta real (42501 decision_no_autorizada), solicitud con solo las claves
-- de decision_solicitud.v1 y un cliente de integracion activo (22023
-- decision_solicitud_invalida), reporte existente (P0002 reporte_no_encontrado) y score
-- vigente (P0001 score_desactualizado); inserta con via = 'mcp', cliente_integracion_id y
-- validador_id = sub; la misma persona que repite la misma decision por el mismo cliente
-- recibe la fila existente con repetida = true, sin fila ni evento nuevos y sin tocar la
-- firma Ed25519 que el servicio ya habia puesto sobre ese evento; la clave de idempotencia
-- es la solicitud normalizada entera, asi que basta un literal, una clasificacion citada o
-- un reporte_duplicado_de distinto para que sea otra decision sobre un reporte ya decidido
-- (P0001 decision_estado_invalido) y no un reintento; el CHECK decisiones_mcp_cliente
-- impide una decision mcp sin cliente y la cadena queda integra.
-- El cuerpo comun rechaza el canal api con cliente, el canal backoffice y un cliente
-- vencido (22023). qtpillo_api lee las ocho vistas de metricas con SELECT solo sobre las
-- cinco columnas del dataset que ellas usan y, por dataset_muestras_select_api, solo las
-- muestras vinculadas a un reporte.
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
select plan(129);

-- ── Helpers ─────────────────────────────────────────────────────────────────
-- claims() construye los claims verificados que la API/MCP reenvia con set_config.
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
-- mcp() es la llamada del canal MCP: transaccion como qtpillo_api con los claims del
-- validador y el cliente de integracion autenticado. Devuelve la fila como JSON o
-- 'ERROR <sqlstate>: <mensaje>'.
create function pg_temp.mcp(p_claims text, p_reporte text, p_solicitud text, p_cliente text) returns text
language sql as $f$
  select pg_temp.como('qtpillo_api', p_claims,
    format('select to_jsonb(r)::text from public.registrar_decision_mcp(%L::uuid, %L::jsonb, %L::uuid) as r',
           p_reporte, p_solicitud, p_cliente))
$f$;
-- api() es la llamada de la API con la firma de registrar_decision_api, que no cambia.
create function pg_temp.api(p_claims text, p_reporte text, p_solicitud text) returns text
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
-- sin_publico(): la funcion existe, tiene ACL explicita (null = EXECUTE para PUBLIC) y
-- PUBLIC no figura en ella.
create function pg_temp.sin_publico(p_firma text) returns boolean
language sql stable as $f$
  select case when to_regprocedure(p_firma) is null then null
              else (select p.proacl is not null
                           and not exists (select 1 from aclexplode(p.proacl) a
                                            where a.grantee = 0 and a.privilege_type = 'EXECUTE')
                      from pg_proc p where p.oid = to_regprocedure(p_firma)) end
$f$;
-- firmas(): las firmas Ed25519 de la cadena de un reporte, como secuencia:firma:clave.
create function pg_temp.firmas(p_reporte uuid) returns text
language sql stable as $f$
  select coalesce(string_agg(ce.secuencia::text || ':' || encode(ce.firma, 'hex') || ':'
                             || ce.clave_firma_id::text, ',' order by ce.secuencia), '<sin firmas>')
    from public.custodia_eventos ce
   where ce.reporte_id = p_reporte and (ce.firma is not null or ce.clave_firma_id is not null)
$f$;
-- hash_recalculado(): el hash canonico de un evento a partir de sus columnas.
create function pg_temp.hash_recalculado(p_evento bigint) returns text
language sql stable as $f$
  select public.custodia_hash_canonico(jsonb_build_object(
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
    from public.custodia_eventos ce where ce.id = p_evento
$f$;

-- ── Identidades ─────────────────────────────────────────────────────────────
insert into auth.users (instance_id, id, aud, role, email, created_at, updated_at)
values
 ('00000000-0000-0000-0000-000000000000','56000000-0000-4000-8000-000000000001','authenticated','authenticated','autor@t56.test',now(),now()),
 ('00000000-0000-0000-0000-000000000000','56000000-0000-4000-8000-000000000002','authenticated','authenticated','val@t56.test',now(),now()),
 ('00000000-0000-0000-0000-000000000000','56000000-0000-4000-8000-000000000003','authenticated','authenticated','admin@t56.test',now(),now()),
 ('00000000-0000-0000-0000-000000000000','56000000-0000-4000-8000-000000000004','authenticated','authenticated','ciu@t56.test',now(),now())
on conflict (id) do nothing;
update public.perfiles set rol = 'validador'     where id = '56000000-0000-4000-8000-000000000002';
update public.perfiles set rol = 'administrador' where id = '56000000-0000-4000-8000-000000000003';

-- ── Clientes de integracion ─────────────────────────────────────────────────
-- c1 y c3 activos con expedientes:decidir; c2 desactivado. Solo el hash de la clave.
insert into public.clientes_integracion (id, nombre, prefijo_clave, api_key_hash, scopes, activo)
values
 ('56000000-0000-4000-8000-0000000000c1', 'Innti t56',    'qtp_c1t5', repeat('c1', 32),
  array['expedientes:leer','expedientes:decidir'], true),
 ('56000000-0000-4000-8000-0000000000c2', 'Inactivo t56', 'qtp_c2t5', repeat('c2', 32),
  array['expedientes:leer','expedientes:decidir'], false),
 ('56000000-0000-4000-8000-0000000000c3', 'SSDD t56',     'qtp_c3t5', repeat('c3', 32),
  array['expedientes:leer','expedientes:decidir'], true);

-- ── Fixture: reporte + evidencia + corrida completa con score oficial ────────
-- Mismo helper que el test 34: deja el reporte en_revision con score_vigente_id fijado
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

-- a1, a2, a5, a8: del ciudadano, en revision (score 55 = banda revisar).
select pg_temp.corrida_completa(('56000000-0000-4000-8000-0000000000a' || n::text)::uuid,
  '56000000-0000-4000-8000-000000000001', ('56000000-0000-4000-8000-0000000000e' || n::text)::uuid, 55)
  from unnest(array[1, 2, 5, 8]) as n;
-- a6: del validador, en revision (autoevaluacion).
select pg_temp.corrida_completa('56000000-0000-4000-8000-0000000000a6',
  '56000000-0000-4000-8000-000000000002', '56000000-0000-4000-8000-0000000000e6', 55);
-- a7: recibido, sin corrida ni score.
insert into public.reportes (id, autor_id, ubicacion, aviso_legal_id, consentimiento_hash)
values ('56000000-0000-4000-8000-0000000000a7', '56000000-0000-4000-8000-000000000001',
  extensions.st_setsrid(extensions.st_makepoint(-75.5812, 6.2442), 4326)::extensions.geography,
  (select id from public.avisos_legales where vigente_hasta is null),
  (select sha256 from public.avisos_legales where vigente_hasta is null));

-- 1
select is(
  (select count(*)::int from public.reportes
    where id::text like '56000000-0000-4000-8000-0000000000a%'
      and estado = 'en_revision' and score_vigente_id is not null), 5,
  'fixture: cinco reportes en revision con score oficial fijado por la base; a7 recibido');

-- =============================================================================
-- 1. Firmas, columnas y SECURITY DEFINER
-- =============================================================================
-- C-E9: el cuerpo comun y la puerta MCP existen, son DEFINER con search_path vacio
select has_function('public', 'registrar_decision_canal', array['uuid','jsonb','via_decision','uuid'],
  'registrar_decision_canal(uuid, jsonb, via_decision, uuid) existe');                                   -- 2
select has_function('public', 'registrar_decision_mcp', array['uuid','jsonb','uuid'],
  'registrar_decision_mcp(uuid, jsonb, uuid) existe');                                                   -- 3
select has_function('public', 'registrar_decision_api', array['uuid','jsonb'],
  'registrar_decision_api(uuid, jsonb) sigue existiendo');                                               -- 4
select ok(coalesce((select prosecdef from pg_proc
                     where oid = to_regprocedure('public.registrar_decision_canal(uuid,jsonb,public.via_decision,uuid)')), false),
  'registrar_decision_canal es SECURITY DEFINER');                                                       -- 5
select ok(coalesce((select prosecdef from pg_proc
                     where oid = to_regprocedure('public.registrar_decision_mcp(uuid,jsonb,uuid)')), false),
  'registrar_decision_mcp es SECURITY DEFINER: el EXECUTE es la guarda');                                -- 6
select ok(coalesce((select proconfig @> array['search_path=""'] from pg_proc
                     where oid = to_regprocedure('public.registrar_decision_canal(uuid,jsonb,public.via_decision,uuid)')), false),
  'registrar_decision_canal fija search_path vacio');                                                    -- 7
select ok(coalesce((select proconfig @> array['search_path=""'] from pg_proc
                     where oid = to_regprocedure('public.registrar_decision_mcp(uuid,jsonb,uuid)')), false),
  'registrar_decision_mcp fija search_path vacio');                                                      -- 8
select is(
  (select pg_get_function_result(to_regprocedure('public.registrar_decision_canal(uuid,jsonb,public.via_decision,uuid)'))),
  'TABLE(decision_id uuid, creado_en timestamp with time zone, estado_reporte estado_reporte, '
  || 'evento_id bigint, secuencia integer, hash text, repetida boolean)',
  'registrar_decision_canal devuelve las 7 columnas del canal');                                         -- 9
select is(
  (select pg_get_function_result(to_regprocedure('public.registrar_decision_mcp(uuid,jsonb,uuid)'))),
  'TABLE(decision_id uuid, creado_en timestamp with time zone, estado_reporte estado_reporte, '
  || 'evento_id bigint, secuencia integer, hash text, repetida boolean)',
  'registrar_decision_mcp devuelve decision_id, creado_en, estado_reporte, evento_id, secuencia, hash y repetida'); -- 10
-- C-E9: registrar_decision_api conserva sus 6 columnas
select is(
  (select pg_get_function_result(to_regprocedure('public.registrar_decision_api(uuid,jsonb)'))),
  'TABLE(decision_id uuid, creado_en timestamp with time zone, estado_reporte estado_reporte, '
  || 'evento_id bigint, secuencia integer, hash text)',
  'registrar_decision_api conserva sus 6 columnas, sin repetida');                                       -- 11
select ok(coalesce((select prosecdef and proconfig @> array['search_path=""'] from pg_proc
                     where oid = to_regprocedure('public.registrar_decision_api(uuid,jsonb)')), false),
  'registrar_decision_api sigue siendo DEFINER con search_path vacio');                                  -- 12

-- =============================================================================
-- 2. EXECUTE: canal nadie, mcp solo qtpillo_api, api intacta
-- =============================================================================
-- C-E9: registrar_decision_canal sin EXECUTE para ningun rol de aplicacion ni PUBLIC
select is(pg_temp.puede(r, 'public.registrar_decision_canal(uuid,jsonb,public.via_decision,uuid)'), false,
  r || ' no ejecuta registrar_decision_canal')                                                           -- 13..18
  from (values ('qtpillo_api'), ('authenticated'), ('anon'), ('service_role'),
               ('qtpillo_worker'), ('qtpillo_simulador')) as v(r);
select is(pg_temp.sin_publico('public.registrar_decision_canal(uuid,jsonb,public.via_decision,uuid)'), true,
  'PUBLIC no ejecuta registrar_decision_canal');                                                         -- 19
-- C-E9: registrar_decision_mcp solo para qtpillo_api
select is(pg_temp.puede('qtpillo_api', 'public.registrar_decision_mcp(uuid,jsonb,uuid)'), true,
  'qtpillo_api ejecuta registrar_decision_mcp');                                                         -- 20
select is(pg_temp.puede(r, 'public.registrar_decision_mcp(uuid,jsonb,uuid)'), false,
  r || ' no ejecuta registrar_decision_mcp')                                                             -- 21..25
  from (values ('authenticated'), ('anon'), ('service_role'), ('qtpillo_worker'), ('qtpillo_simulador')) as v(r);
select is(pg_temp.sin_publico('public.registrar_decision_mcp(uuid,jsonb,uuid)'), true,
  'PUBLIC no ejecuta registrar_decision_mcp');                                                           -- 26
-- C-E9: registrar_decision_api conserva su ACL
select is(pg_temp.puede('qtpillo_api', 'public.registrar_decision_api(uuid,jsonb)'), true,
  'qtpillo_api sigue ejecutando registrar_decision_api');                                                -- 27
select is(pg_temp.puede(r, 'public.registrar_decision_api(uuid,jsonb)'), false,
  r || ' sigue sin ejecutar registrar_decision_api')                                                     -- 28..32
  from (values ('authenticated'), ('anon'), ('service_role'), ('qtpillo_worker'), ('qtpillo_simulador')) as v(r);
select is(pg_temp.sin_publico('public.registrar_decision_api(uuid,jsonb)'), true,
  'PUBLIC sigue sin ejecutar registrar_decision_api');                                                   -- 33
-- C-E9: la negacion se observa al llamar
select matches(pg_temp.como('qtpillo_api', pg_temp.claims('56000000-0000-4000-8000-000000000002'),
  $$select public.registrar_decision_canal('56000000-0000-4000-8000-0000000000a5',
      '{"accion":"rechazar","motivo":"La imagen no muestra la infraccion alegada.","categoria_motivo":"no_es_infraccion"}',
      'mcp', '56000000-0000-4000-8000-0000000000c1')::text$$),
  '^ERROR 42501', 'qtpillo_api no llama al cuerpo comun: solo a las puertas por canal');                 -- 34
select matches(pg_temp.como('authenticated', pg_temp.claims('56000000-0000-4000-8000-000000000002'),
  $$select public.registrar_decision_mcp('56000000-0000-4000-8000-0000000000a5',
      '{"accion":"rechazar","motivo":"La imagen no muestra la infraccion alegada.","categoria_motivo":"no_es_infraccion"}',
      '56000000-0000-4000-8000-0000000000c1')::text$$),
  '^ERROR 42501', 'un validador con sesion authenticated no llama a la puerta MCP');                     -- 35
select matches(pg_temp.como('anon', null,
  $$select public.registrar_decision_mcp('56000000-0000-4000-8000-0000000000a5',
      '{"accion":"rechazar","motivo":"La imagen no muestra la infraccion alegada.","categoria_motivo":"no_es_infraccion"}',
      '56000000-0000-4000-8000-0000000000c1')::text$$),
  '^ERROR 42501', 'anon tampoco');                                                                       -- 36
select matches(pg_temp.como('qtpillo_worker', pg_temp.claims('56000000-0000-4000-8000-000000000002'),
  $$select public.registrar_decision_mcp('56000000-0000-4000-8000-0000000000a5',
      '{"accion":"rechazar","motivo":"La imagen no muestra la infraccion alegada.","categoria_motivo":"no_es_infraccion"}',
      '56000000-0000-4000-8000-0000000000c1')::text$$),
  '^ERROR 42501', 'el worker no decide por MCP ni con claims de validador');                             -- 37

-- =============================================================================
-- 3. Aprobar por MCP: el validador decide con el score vigente a traves de c1
-- =============================================================================
-- C-E9
do $$ begin
  perform set_config('qtpillo.t56_a1', pg_temp.mcp(pg_temp.claims('56000000-0000-4000-8000-000000000002'),
    '56000000-0000-4000-8000-0000000000a1',
    jsonb_build_object('accion', 'aprobar', 'motivo', 'Vehiculo claramente sobre el anden, placa legible.',
      'codigo_confirmado', 'C.02', 'literal_confirmado', 'a',
      'score_id', (select score_vigente_id from public.reportes where id = '56000000-0000-4000-8000-0000000000a1'))::text,
    '56000000-0000-4000-8000-0000000000c1'), true);
end $$;
select matches(coalesce(pg_temp.j('qtpillo.t56_a1') ->> 'decision_id', current_setting('qtpillo.t56_a1')),
  '^[0-9a-f]{8}-[0-9a-f]{4}-', 'el validador aprueba por MCP y recibe el id de la decision');            -- 38
select is(pg_temp.j('qtpillo.t56_a1') ->> 'repetida', 'false',
  'la primera decision no es repetida');                                                                 -- 39
select is(
  (select d.reporte_id::text || '|' || d.validador_id::text || '|' || d.accion::text || '|' || d.via::text
       || '|' || d.score_id::text || '|' || d.codigo_confirmado || '|' || d.literal_confirmado
       || '|' || coalesce(d.cliente_integracion_id::text, '')
     from public.decisiones d where d.id::text = pg_temp.j('qtpillo.t56_a1') ->> 'decision_id'),
  '56000000-0000-4000-8000-0000000000a1|56000000-0000-4000-8000-000000000002|aprobar|mcp|'
  || (select score_vigente_id::text from public.reportes where id = '56000000-0000-4000-8000-0000000000a1')
  || '|C.02|a|56000000-0000-4000-8000-0000000000c1',
  'la decision queda con via = mcp, cliente_integracion_id = c1, validador_id = sub y el score vigente'); -- 40
select ok(
  coalesce((select d.creado_en = (pg_temp.j('qtpillo.t56_a1') ->> 'creado_en')::timestamptz
     from public.decisiones d where d.id::text = pg_temp.j('qtpillo.t56_a1') ->> 'decision_id'), false),
  'creado_en devuelto es el de la fila de decisiones');                                                  -- 41
select is(
  coalesce(pg_temp.j('qtpillo.t56_a1') ->> 'estado_reporte', '') || '|'
    || (select estado::text from public.reportes where id = '56000000-0000-4000-8000-0000000000a1'),
  'aprobado|aprobado', 'estado_reporte devuelto es el que dejo decisiones_aplicar: aprobado');           -- 42
select ok(
  exists (select 1 from public.custodia_eventos ce
           where ce.reporte_id = '56000000-0000-4000-8000-0000000000a1' and ce.accion = 'decision_registrada'
             and ce.objeto_tipo = 'decision' and ce.objeto_id::text = pg_temp.j('qtpillo.t56_a1') ->> 'decision_id'
             and ce.id::text = pg_temp.j('qtpillo.t56_a1') ->> 'evento_id'
             and ce.secuencia::text = pg_temp.j('qtpillo.t56_a1') ->> 'secuencia'
             and ce.hash = pg_temp.j('qtpillo.t56_a1') ->> 'hash'),
  'evento_id, secuencia y hash devueltos son los del decision_registrada de esa decision');              -- 43
select is(
  (select ce.actor_tipo::text || '|' || ce.actor_id::text || '|' || (ce.payload ->> 'via')
          || '|' || (ce.payload ? 'hash_motivo')::text || '|' || (ce.payload ? 'motivo')::text
     from public.custodia_eventos ce
    where ce.reporte_id = '56000000-0000-4000-8000-0000000000a1' and ce.accion = 'decision_registrada'),
  'validador|56000000-0000-4000-8000-000000000002|mcp|true|false',
  'el evento lo firma el validador de los claims, cita via = mcp y el motivo solo hasheado');            -- 44
select ok(
  exists (select 1 from public.auditoria_log a
           where a.reporte_id = '56000000-0000-4000-8000-0000000000a1' and a.accion = 'decision.aprobar'
             and a.actor_id = '56000000-0000-4000-8000-000000000002' and a.rol = 'validador'
             and a.cliente_integracion_id = '56000000-0000-4000-8000-0000000000c1'),
  'decisiones_aplicar dejo la auditoria a nombre del validador y del cliente c1');                       -- 45
-- C-E9: cadena integra y recomputable
select is(
  (select integra::text || '|' || hash_cabeza from public.verificar_cadena('56000000-0000-4000-8000-0000000000a1')),
  'true|' || coalesce(pg_temp.j('qtpillo.t56_a1') ->> 'hash', '<sin hash>'),
  'la cadena sigue integra y el hash devuelto es su cabeza');                                            -- 46
select is(
  coalesce(pg_temp.hash_recalculado(nullif(pg_temp.j('qtpillo.t56_a1') ->> 'evento_id', '')::bigint), '<sin evento>'),
  coalesce(pg_temp.j('qtpillo.t56_a1') ->> 'hash', '<sin hash>'),
  'el hash del evento se reproduce con custodia_hash_canonico desde sus columnas');                      -- 47
select ok(
  coalesce((select ce.hash_anterior = prev.hash
     from public.custodia_eventos ce
     join public.custodia_eventos prev on prev.reporte_id = ce.reporte_id and prev.secuencia = ce.secuencia - 1
    where ce.id::text = pg_temp.j('qtpillo.t56_a1') ->> 'evento_id'), false),
  'el evento de la decision encadena con el hash del eslabon anterior');                                 -- 48

-- C-E9: rechazar por MCP con la administracion, sin score_id (se toma el vigente)
do $$ begin
  perform set_config('qtpillo.t56_a2', pg_temp.mcp(pg_temp.claims('56000000-0000-4000-8000-000000000003'),
    '56000000-0000-4000-8000-0000000000a2',
    '{"accion":"rechazar","motivo":"La imagen no muestra la infraccion alegada.","categoria_motivo":"no_es_infraccion"}',
    '56000000-0000-4000-8000-0000000000c1'), true);
end $$;
select is(
  coalesce(pg_temp.j('qtpillo.t56_a2') ->> 'estado_reporte', '') || '|' || coalesce(pg_temp.j('qtpillo.t56_a2') ->> 'repetida', '')
    || '|' || (select estado::text from public.reportes where id = '56000000-0000-4000-8000-0000000000a2'),
  'rechazado|false|rechazado', 'la administracion rechaza por MCP');                                     -- 49
select is(
  (select d.validador_id::text || '|' || d.accion::text || '|' || d.via::text || '|' || d.categoria_motivo::text
       || '|' || d.score_id::text || '|' || coalesce(d.cliente_integracion_id::text, '')
     from public.decisiones d where d.id::text = pg_temp.j('qtpillo.t56_a2') ->> 'decision_id'),
  '56000000-0000-4000-8000-000000000003|rechazar|mcp|no_es_infraccion|'
  || (select score_vigente_id::text from public.reportes where id = '56000000-0000-4000-8000-0000000000a2')
  || '|56000000-0000-4000-8000-0000000000c1',
  'sin score_id la decision cita el score vigente, con via = mcp y el cliente');                         -- 50

-- =============================================================================
-- 4. Idempotencia: misma persona, misma decision, mismo cliente
-- =============================================================================
-- C-E8: la firma Ed25519 del evento llega en una transaccion posterior a la decision (DA-23).
-- Se emite ANTES de repetir para que «la repeticion no firma» se mida sobre una firma que
-- existe: contar firmas en una cadena que nadie firmo daria cero con repeticion y sin ella.
insert into public.claves_firma (id, nombre, clave_publica, huella)
values ('56000000-0000-4000-8000-00000000f156', 'clave-t56', 'MCowBQYDK2VwAyEA', repeat('56', 32));
do $$ begin
  perform set_config('qtpillo.t56_firmado', pg_temp.como('qtpillo_api', null,
    format($f$select 'firmado' from (select public.firmar_evento(%L::bigint,
             '56000000-0000-4000-8000-00000000f156'::uuid, decode(repeat('56', 64), 'hex'))) as f$f$,
           coalesce(pg_temp.j('qtpillo.t56_a1') ->> 'evento_id', '-1'))), true);
  perform set_config('qtpillo.t56_firmas_a1',
    pg_temp.firmas('56000000-0000-4000-8000-0000000000a1'), true);
  perform set_config('qtpillo.t56_ev_a1',
    (select count(*)::text from public.custodia_eventos where reporte_id = '56000000-0000-4000-8000-0000000000a1'), true);
  perform set_config('qtpillo.t56_a1r', pg_temp.mcp(pg_temp.claims('56000000-0000-4000-8000-000000000002'),
    '56000000-0000-4000-8000-0000000000a1',
    jsonb_build_object('literal_confirmado', 'a', 'codigo_confirmado', 'C.02',
      'motivo', 'Vehiculo claramente sobre el anden, placa legible.', 'accion', 'aprobar',
      'score_id', (select score_vigente_id from public.reportes where id = '56000000-0000-4000-8000-0000000000a1'))::text,
    '56000000-0000-4000-8000-0000000000c1'), true);
  perform set_config('qtpillo.t56_a2r', pg_temp.mcp(pg_temp.claims('56000000-0000-4000-8000-000000000003'),
    '56000000-0000-4000-8000-0000000000a2',
    '{"accion":"rechazar","motivo":"La imagen no muestra la infraccion alegada.","categoria_motivo":"no_es_infraccion"}',
    '56000000-0000-4000-8000-0000000000c1'), true);
end $$;
select is(
  coalesce(pg_temp.j('qtpillo.t56_a1r') ->> 'repetida', current_setting('qtpillo.t56_a1r')),
  'true', 'repetir la misma aprobacion devuelve repetida = true');                                       -- 51
select is(
  coalesce(nullif(pg_temp.j('qtpillo.t56_a1r') - 'repetida', '{}'::jsonb), '{"sin":"repeticion"}'::jsonb),
  coalesce(nullif(pg_temp.j('qtpillo.t56_a1') - 'repetida', '{}'::jsonb), '{"sin":"original"}'::jsonb),
  'la repeticion devuelve la misma decision, creado_en, estado, evento, secuencia y hash');              -- 52
select is(
  (select count(*)::int from public.decisiones where reporte_id = '56000000-0000-4000-8000-0000000000a1'), 1,
  'la repeticion no inserta otra decision');                                                             -- 53
select is(
  (select count(*)::text from public.custodia_eventos where reporte_id = '56000000-0000-4000-8000-0000000000a1'),
  current_setting('qtpillo.t56_ev_a1'),
  'ni emite otro evento de custodia');                                                                   -- 54
select is(current_setting('qtpillo.t56_firmado', true), 'firmado',
  'qtpillo_api firma con firmar_evento() el evento de la decision, antes de la repeticion');             -- 55
select is(pg_temp.firmas('56000000-0000-4000-8000-0000000000a1'),
  coalesce(pg_temp.j('qtpillo.t56_a1') ->> 'secuencia', '<sin secuencia>')
    || ':' || repeat('56', 64) || ':56000000-0000-4000-8000-00000000f156',
  'la unica firma de la cadena de a1 es esa: la del evento decision_registrada');                        -- 56
select is(pg_temp.firmas('56000000-0000-4000-8000-0000000000a1'),
  current_setting('qtpillo.t56_firmas_a1', true),
  'la repeticion no firma otro evento ni toca la firma ni la clave ya fijadas');                         -- 57
select is(
  (select integra::text || '|' || eventos::text || '|' || hash_cabeza
     from public.verificar_cadena('56000000-0000-4000-8000-0000000000a1')),
  'true|' || current_setting('qtpillo.t56_ev_a1') || '|' || coalesce(pg_temp.j('qtpillo.t56_a1') ->> 'hash', '<sin hash>'),
  'la cadena sigue integra con la misma cabeza');                                                        -- 58
select is(
  coalesce(pg_temp.j('qtpillo.t56_a2r') ->> 'repetida', current_setting('qtpillo.t56_a2r')) || '|'
    || coalesce(pg_temp.j('qtpillo.t56_a2r') ->> 'decision_id', '') || '|'
    || (select count(*)::text from public.decisiones where reporte_id = '56000000-0000-4000-8000-0000000000a2'),
  'true|' || coalesce(pg_temp.j('qtpillo.t56_a2') ->> 'decision_id', '<sin id>') || '|1',
  'repetir el mismo rechazo devuelve la decision existente sin insertar');                               -- 59
-- C-E8: lo que no es la misma decision no es idempotente: el reporte ya esta cerrado
select matches(pg_temp.mcp(pg_temp.claims('56000000-0000-4000-8000-000000000002'), '56000000-0000-4000-8000-0000000000a1',
    '{"accion":"aprobar","motivo":"Segunda aprobacion con otro motivo distinto.","codigo_confirmado":"C.02","literal_confirmado":"a"}',
    '56000000-0000-4000-8000-0000000000c1'),
  '^ERROR P0001: decision_estado_invalido', 'otro motivo de la misma persona no es una repeticion');     -- 60
select matches(pg_temp.mcp(pg_temp.claims('56000000-0000-4000-8000-000000000003'), '56000000-0000-4000-8000-0000000000a1',
    '{"accion":"aprobar","motivo":"Vehiculo claramente sobre el anden, placa legible.","codigo_confirmado":"C.02","literal_confirmado":"a"}',
    '56000000-0000-4000-8000-0000000000c1'),
  '^ERROR P0001: decision_estado_invalido', 'la misma decision de otra persona no es una repeticion');   -- 61
select matches(pg_temp.mcp(pg_temp.claims('56000000-0000-4000-8000-000000000002'), '56000000-0000-4000-8000-0000000000a1',
    '{"accion":"aprobar","motivo":"Vehiculo claramente sobre el anden, placa legible.","codigo_confirmado":"C.02","literal_confirmado":"a"}',
    '56000000-0000-4000-8000-0000000000c3'),
  '^ERROR P0001: decision_estado_invalido', 'la misma decision por otro cliente no es una repeticion');  -- 62
select matches(pg_temp.mcp(pg_temp.claims('56000000-0000-4000-8000-000000000002'), '56000000-0000-4000-8000-0000000000a1',
    '{"accion":"rechazar","motivo":"Vehiculo claramente sobre el anden, placa legible.","categoria_motivo":"no_es_infraccion"}',
    '56000000-0000-4000-8000-0000000000c1'),
  '^ERROR P0001: decision_estado_invalido', 'otra accion de la misma persona no es una repeticion');     -- 63
select matches(pg_temp.api(pg_temp.claims('56000000-0000-4000-8000-000000000002'), '56000000-0000-4000-8000-0000000000a1',
    '{"accion":"aprobar","motivo":"Vehiculo claramente sobre el anden, placa legible.","codigo_confirmado":"C.02","literal_confirmado":"a"}'),
  '^ERROR P0001: decision_estado_invalido', 'la misma decision por la API, sin cliente, no repite la de MCP'); -- 64
-- C-E8: la clave de idempotencia es la solicitud normalizada ENTERA. Si un campo que la
-- decision escribe quedara fuera de la comparacion, el integrador recibiria repetida = true
-- por una decision distinta de la registrada y su expediente divergiria del de QTPillo.
select matches(pg_temp.mcp(pg_temp.claims('56000000-0000-4000-8000-000000000002'), '56000000-0000-4000-8000-0000000000a1',
    '{"accion":"aprobar","motivo":"Vehiculo claramente sobre el anden, placa legible.","codigo_confirmado":"C.02","literal_confirmado":"e"}',
    '56000000-0000-4000-8000-0000000000c1'),
  '^ERROR P0001: decision_estado_invalido', 'otro literal del mismo codigo no es una repeticion');       -- 65
select matches(pg_temp.mcp(pg_temp.claims('56000000-0000-4000-8000-000000000002'), '56000000-0000-4000-8000-0000000000a1',
    jsonb_build_object('accion', 'aprobar', 'motivo', 'Vehiculo claramente sobre el anden, placa legible.',
      'codigo_confirmado', 'C.02', 'literal_confirmado', 'a',
      'clasificacion_ia_id', (select clasificacion_vigente_id from public.reportes
                               where id = '56000000-0000-4000-8000-0000000000a1'))::text,
    '56000000-0000-4000-8000-0000000000c1'),
  '^ERROR P0001: decision_estado_invalido',
  'citar una clasificacion del propio reporte que la decision no cito tampoco lo es');                   -- 66
select matches(pg_temp.mcp(pg_temp.claims('56000000-0000-4000-8000-000000000002'), '56000000-0000-4000-8000-0000000000a1',
    '{"accion":"aprobar","motivo":"Vehiculo claramente sobre el anden, placa legible.","codigo_confirmado":"C.02",'
    || '"literal_confirmado":"a","reporte_duplicado_de":"56000000-0000-4000-8000-0000000000a2"}',
    '56000000-0000-4000-8000-0000000000c1'),
  '^ERROR P0001: decision_estado_invalido', 'ni anadir reporte_duplicado_de a la misma decision');       -- 67
select is(
  (select count(*)::int from public.decisiones where reporte_id = '56000000-0000-4000-8000-0000000000a1'), 1,
  'a1 sigue con una sola decision');                                                                     -- 68

-- =============================================================================
-- 5. Rechazos de la puerta MCP
-- =============================================================================
-- C-E9: identidad y rol
select matches(pg_temp.mcp(null, '56000000-0000-4000-8000-0000000000a5',
    '{"accion":"rechazar","motivo":"La imagen no muestra la infraccion alegada.","categoria_motivo":"no_es_infraccion"}',
    '56000000-0000-4000-8000-0000000000c1'),
  '^ERROR 42501: decision_sin_identidad', 'sin claims no hay decision por MCP');                         -- 69
select matches(pg_temp.mcp(pg_temp.claims('56000000-0000-4000-8000-000000000004'), '56000000-0000-4000-8000-0000000000a5',
    '{"accion":"rechazar","motivo":"La imagen no muestra la infraccion alegada.","categoria_motivo":"no_es_infraccion"}',
    '56000000-0000-4000-8000-0000000000c1'),
  '^ERROR 42501: decision_no_autorizada', 'un ciudadano no decide por MCP');                             -- 70
select matches(pg_temp.mcp(pg_temp.claims('56000000-0000-4000-8000-000000000002', true), '56000000-0000-4000-8000-0000000000a5',
    '{"accion":"rechazar","motivo":"La imagen no muestra la infraccion alegada.","categoria_motivo":"no_es_infraccion"}',
    '56000000-0000-4000-8000-0000000000c1'),
  '^ERROR 42501: decision_no_autorizada', 'una sesion anonima no decide aunque el sub tenga rol de validacion'); -- 71
-- C-E9: forma de la solicitud
select matches(pg_temp.mcp(pg_temp.claims('56000000-0000-4000-8000-000000000002'), '56000000-0000-4000-8000-0000000000a5',
    '{"accion":"rechazar","motivo":"La imagen no muestra la infraccion alegada.","categoria_motivo":"no_es_infraccion","validador_ref":"INNTI-7"}',
    '56000000-0000-4000-8000-0000000000c1'),
  '^ERROR 22023: decision_solicitud_invalida', 'una clave fuera de decision_solicitud.v1 se rechaza');   -- 72
select matches(pg_temp.mcp(pg_temp.claims('56000000-0000-4000-8000-000000000002'), '56000000-0000-4000-8000-0000000000a5',
    '[]', '56000000-0000-4000-8000-0000000000c1'),
  '^ERROR 22023: decision_solicitud_invalida', 'un arreglo no es una solicitud');                        -- 73
select matches(pg_temp.mcp(pg_temp.claims('56000000-0000-4000-8000-000000000002'), '56000000-0000-4000-8000-0000000000a5',
    jsonb_build_object('accion', 'rechazar', 'motivo', 'La propuesta citada es de otro expediente.',
      'categoria_motivo', 'no_es_infraccion',
      'clasificacion_ia_id', (select clasificacion_vigente_id from public.reportes
                               where id = '56000000-0000-4000-8000-0000000000a1'))::text,
    '56000000-0000-4000-8000-0000000000c1'),
  '^ERROR 22023: decision_solicitud_invalida', 'una clasificacion de otro reporte se rechaza');          -- 74
-- C-E9: cliente de integracion
select matches(pg_temp.mcp(pg_temp.claims('56000000-0000-4000-8000-000000000002'), '56000000-0000-4000-8000-0000000000a5',
    '{"accion":"rechazar","motivo":"La imagen no muestra la infraccion alegada.","categoria_motivo":"no_es_infraccion"}',
    null),
  '^ERROR 22023: decision_solicitud_invalida', 'sin cliente de integracion no hay decision por MCP');    -- 75
select matches(pg_temp.mcp(pg_temp.claims('56000000-0000-4000-8000-000000000002'), '56000000-0000-4000-8000-0000000000a5',
    '{"accion":"rechazar","motivo":"La imagen no muestra la infraccion alegada.","categoria_motivo":"no_es_infraccion"}',
    '56000000-0000-4000-8000-0000000000c2'),
  '^ERROR 22023: decision_solicitud_invalida', 'un cliente desactivado no decide');                      -- 76
select matches(pg_temp.mcp(pg_temp.claims('56000000-0000-4000-8000-000000000002'), '56000000-0000-4000-8000-0000000000a5',
    '{"accion":"rechazar","motivo":"La imagen no muestra la infraccion alegada.","categoria_motivo":"no_es_infraccion"}',
    '56000000-0000-4000-8000-0000000000cf'),
  '^ERROR 22023: decision_solicitud_invalida', 'ni un cliente inexistente');                             -- 77
-- C-E9: reporte, score y triggers de decisiones
select matches(pg_temp.mcp(pg_temp.claims('56000000-0000-4000-8000-000000000002'), '56000000-0000-4000-8000-00000000eeee',
    '{"accion":"rechazar","motivo":"La imagen no muestra la infraccion alegada.","categoria_motivo":"no_es_infraccion"}',
    '56000000-0000-4000-8000-0000000000c1'),
  '^ERROR P0002: reporte_no_encontrado', 'un reporte inexistente');                                      -- 78
select matches(pg_temp.mcp(pg_temp.claims('56000000-0000-4000-8000-000000000002'), '56000000-0000-4000-8000-0000000000a5',
    '{"accion":"aprobar","motivo":"Vehiculo sobre el anden, placa legible.","codigo_confirmado":"C.02","literal_confirmado":"a","score_id":"56000000-0000-4000-8000-00000000ffff"}',
    '56000000-0000-4000-8000-0000000000c1'),
  '^ERROR P0001: score_desactualizado', 'un score que no es el vigente');                                -- 79
select matches(pg_temp.mcp(pg_temp.claims('56000000-0000-4000-8000-000000000002'), '56000000-0000-4000-8000-0000000000a6',
    '{"accion":"rechazar","motivo":"La imagen no muestra la infraccion alegada.","categoria_motivo":"no_es_infraccion"}',
    '56000000-0000-4000-8000-0000000000c1'),
  '^ERROR P0001: decision_autoevaluacion', 'el autor del reporte no decide sobre el suyo por MCP');      -- 80
select matches(pg_temp.mcp(pg_temp.claims('56000000-0000-4000-8000-000000000002'), '56000000-0000-4000-8000-0000000000a7',
    '{"accion":"rechazar","motivo":"La imagen no muestra la infraccion alegada.","categoria_motivo":"no_es_infraccion"}',
    '56000000-0000-4000-8000-0000000000c1'),
  '^ERROR P0001: decision_estado_invalido', 'un reporte recibido no admite decision');                   -- 81
select matches(pg_temp.mcp(pg_temp.claims('56000000-0000-4000-8000-000000000002'), '56000000-0000-4000-8000-0000000000a5',
    '{"accion":"rechazar","motivo":"corto","categoria_motivo":"no_es_infraccion"}',
    '56000000-0000-4000-8000-0000000000c1'),
  '^ERROR 23514: .*decisiones_motivo_largo', 'motivo corto: decisiones_motivo_largo');                   -- 82

-- =============================================================================
-- 6. CHECK decisiones_mcp_cliente
-- =============================================================================
-- C-E9: una decision mcp sin cliente no entra ni siquiera por el owner
select matches(pg_temp.como('postgres', null,
  $$insert into public.decisiones (reporte_id, validador_id, accion, score_id, categoria_motivo, motivo, via)
    values ('56000000-0000-4000-8000-0000000000a5', '56000000-0000-4000-8000-000000000002', 'rechazar',
            (select score_vigente_id from public.reportes where id = '56000000-0000-4000-8000-0000000000a5'),
            'no_es_infraccion', 'La imagen no muestra la infraccion alegada.', 'mcp')$$),
  '^ERROR 23514: .*decisiones_mcp_cliente', 'via = mcp sin cliente_integracion_id: decisiones_mcp_cliente'); -- 83

-- =============================================================================
-- 7. La API sigue igual y nada de lo rechazado dejo huella
-- =============================================================================
-- C-E9: registrar_decision_api registra con via = api, sin cliente y con sus 6 columnas
do $$ begin
  perform set_config('qtpillo.t56_a8', pg_temp.api(pg_temp.claims('56000000-0000-4000-8000-000000000002'),
    '56000000-0000-4000-8000-0000000000a8',
    '{"accion":"devolver","motivo":"Faltan datos del vehiculo y la hora.","categoria_motivo":"datos_incompletos"}'), true);
end $$;
select is(
  (select string_agg(k, ',' order by k) from jsonb_object_keys(pg_temp.j('qtpillo.t56_a8')) as k),
  'creado_en,decision_id,estado_reporte,evento_id,hash,secuencia',
  'registrar_decision_api devuelve exactamente sus 6 columnas');                                         -- 84
select is(
  (select d.via::text || '|' || coalesce(d.cliente_integracion_id::text, '') || '|' || r.estado::text
     from public.decisiones d join public.reportes r on r.id = d.reporte_id
    where d.id::text = pg_temp.j('qtpillo.t56_a8') ->> 'decision_id'),
  'api||devuelto', 'la API sigue decidiendo con via = api y sin cliente');                               -- 85
-- C-E8, C-E9
select is(
  (select string_agg(r.id::text || ':' || r.estado::text, ',' order by r.id)
     from public.reportes r
    where r.id in ('56000000-0000-4000-8000-0000000000a5', '56000000-0000-4000-8000-0000000000a6',
                   '56000000-0000-4000-8000-0000000000a7'))
  || '|' || (select count(*)::int from public.decisiones d
              where d.reporte_id in ('56000000-0000-4000-8000-0000000000a5', '56000000-0000-4000-8000-0000000000a6',
                                     '56000000-0000-4000-8000-0000000000a7')),
  '56000000-0000-4000-8000-0000000000a5:en_revision,56000000-0000-4000-8000-0000000000a6:en_revision,'
  || '56000000-0000-4000-8000-0000000000a7:recibido|0',
  'los reportes de los rechazos siguen como estaban y sin decisiones');                                  -- 86
select is(
  (select count(*)::int from public.decisiones d
    where d.via = 'mcp' and d.cliente_integracion_id = '56000000-0000-4000-8000-0000000000c1'
      and d.reporte_id::text like '56000000-0000-4000-8000-0000000000a%'), 2,
  'exactamente dos decisiones via mcp, ambas del cliente c1');                                           -- 87
select is(
  (select count(*)::int from public.custodia_eventos ce
    where ce.accion = 'decision_registrada' and ce.payload ->> 'via' = 'mcp'
      and ce.reporte_id::text like '56000000-0000-4000-8000-0000000000a%')
  || '|' || (select count(*)::int from public.auditoria_log a
              where a.accion like 'decision.%' and a.cliente_integracion_id = '56000000-0000-4000-8000-0000000000c1'),
  '2|2', 'dos decision_registrada via mcp y dos entradas de auditoria del cliente: las repeticiones no suman'); -- 88
select ok(
  (select bool_and((select integra from public.verificar_cadena(r.id)))
     from public.reportes r where r.id::text like '56000000-0000-4000-8000-0000000000a%'),
  'las seis cadenas siguen integras');                                                                   -- 89

-- =============================================================================
-- 8. El cuerpo comun solo acepta el canal que corresponde a su cliente
-- =============================================================================
-- C-E9: registrar_decision_canal se invoca aqui como su owner, la unica identidad que
-- conserva EXECUTE; la solicitud es valida para que decida solo la regla del canal.
insert into public.clientes_integracion (id, nombre, prefijo_clave, api_key_hash, scopes, activo, expira_en)
values ('56000000-0000-4000-8000-0000000000c4', 'Vencido t56', 'qtp_c4t5', repeat('c4', 32),
        array['expedientes:leer','expedientes:decidir'], true, now() - interval '1 day');
select matches(pg_temp.como('postgres', pg_temp.claims('56000000-0000-4000-8000-000000000002'),
  $$select public.registrar_decision_canal('56000000-0000-4000-8000-0000000000a5',
      '{"accion":"rechazar","motivo":"La imagen no muestra la infraccion alegada.","categoria_motivo":"no_es_infraccion"}',
      'api', '56000000-0000-4000-8000-0000000000c1')::text$$),
  '^ERROR 22023: decision_solicitud_invalida', 'el canal api con cliente de integracion se rechaza');    -- 90
select matches(pg_temp.como('postgres', pg_temp.claims('56000000-0000-4000-8000-000000000002'),
  $$select public.registrar_decision_canal('56000000-0000-4000-8000-0000000000a5',
      '{"accion":"rechazar","motivo":"La imagen no muestra la infraccion alegada.","categoria_motivo":"no_es_infraccion"}',
      'backoffice', null)::text$$),
  '^ERROR 22023: decision_solicitud_invalida', 'el canal backoffice no tiene puerta en el cuerpo comun'); -- 91
select matches(pg_temp.mcp(pg_temp.claims('56000000-0000-4000-8000-000000000002'), '56000000-0000-4000-8000-0000000000a5',
    '{"accion":"rechazar","motivo":"La imagen no muestra la infraccion alegada.","categoria_motivo":"no_es_infraccion"}',
    '56000000-0000-4000-8000-0000000000c4'),
  '^ERROR 22023: decision_solicitud_invalida', 'un cliente activo con expira_en pasado no decide');      -- 92
select is(
  (select r.estado::text || '|' || (select count(*) from public.decisiones d where d.reporte_id = r.id)::text
     from public.reportes r where r.id = '56000000-0000-4000-8000-0000000000a5'),
  'en_revision|0', 'a5 sigue en revision y sin decisiones tras los rechazos del canal');                 -- 93

-- =============================================================================
-- 9. qtpillo_api lee las vistas de metricas y del dataset solo lo que ellas usan
-- =============================================================================
-- C-E5: privilegio por columna, nunca la tabla completa
select is(has_column_privilege('qtpillo_api', 'public.dataset_muestras', c, 'SELECT'), true,
  'qtpillo_api lee dataset_muestras.' || c)                                                              -- 94..98
  from unnest(array['reporte_id','categoria','etiqueta_fraude','codigo_esperado','placa_esperada']) as c;
select is(has_column_privilege('qtpillo_api', 'public.dataset_muestras', c, 'SELECT'), false,
  'qtpillo_api NO lee dataset_muestras.' || c)                                                           -- 99..105
  from unnest(array['ruta_storage','nombre_archivo','anotador_id','notas','fuente','licencia','sha256']) as c;
-- C-E5: las ocho vistas responden como qtpillo_api
select matches(coalesce(pg_temp.como('qtpillo_api', null, format('select count(*)::text from public.%I', v)), 'null'),
  '^\d+$', 'qtpillo_api consulta public.' || v)                                                          -- 106..113
  from unnest(array['v_metricas_fraude','v_metricas_clasificacion','v_metricas_ocr','v_metricas_guardrails',
                    'v_latencias_etapas','v_integridad_cadena','v_cobertura_metricas','v_trazabilidad']) as v;
select matches(pg_temp.como('qtpillo_api', null, $$select notas from public.dataset_muestras limit 1$$),
  '^ERROR 42501', 'leer dataset_muestras.notas como qtpillo_api: 42501');                                -- 114
-- C-E5: la politica dataset_muestras_select_api solo abre las muestras vinculadas a un reporte
insert into public.dataset_muestras (nombre_archivo, categoria, codigo_esperado, placa_esperada,
  licencia, sha256, reporte_id, evidencia_id, origen_captura)
values
  ('t56_vinculada.jpg', 'autentica', 'C.02', 'TQA561', 'propia', repeat('56', 32),
   '56000000-0000-4000-8000-0000000000a1', '56000000-0000-4000-8000-0000000000e1', 'live'),
  ('t56_suelta.jpg',    'autentica', 'C.02', 'TQB562', 'propia', repeat('65', 32), null, null, 'live');
select is(
  (select count(*)::int from public.dataset_muestras where placa_esperada in ('TQA561','TQB562')), 2,
  'fixture: una muestra vinculada y una sin reporte');                                                   -- 115
select is(
  pg_temp.como('qtpillo_api', null,
    $$select string_agg(placa_esperada || ':' || coalesce(reporte_id::text, 'null'), ',' order by placa_esperada)
        from public.dataset_muestras where placa_esperada in ('TQA561','TQB562')$$),
  'TQA561:56000000-0000-4000-8000-0000000000a1',
  'qtpillo_api ve la muestra vinculada y no la que no tiene reporte');                                   -- 116
select is(
  (select string_agg(cmd || ':' || array_to_string(roles, ','), ';')
     from pg_policies where schemaname = 'public' and tablename = 'dataset_muestras'
      and 'qtpillo_api' = any(roles)),
  'SELECT:qtpillo_api', 'la unica politica de qtpillo_api sobre el dataset es la de lectura');           -- 117

-- =============================================================================
-- 10. Cerrar el bucle del error de análisis por MCP (lote 98)
-- =============================================================================
-- b9: en revision con score, devuelto, reanalisis cerrado como incompleto.
select pg_temp.corrida_completa('56000000-0000-4000-8000-0000000000b9',
  '56000000-0000-4000-8000-000000000001', '56000000-0000-4000-8000-0000000000e9', 55);
-- La devolucion se inserta con el uuid minimo: en la transaccion de la prueba todas las
-- decisiones comparten su `creado_en`, asi que el desempate `id desc` de la idempotencia
-- tiene que dejar como ultima decision, sin ambiguedad, al rechazo excepcional.
insert into public.decisiones (id, reporte_id, validador_id, accion, categoria_motivo, motivo)
values ('00000000-0000-4000-8000-000000000001', '56000000-0000-4000-8000-0000000000b9',
        '56000000-0000-4000-8000-000000000002', 'devolver', 'datos_incompletos',
        'Primera devolucion del expediente b9.');
update public.analisis set estado = 'en_proceso'
 where reporte_id = '56000000-0000-4000-8000-0000000000b9' and version = 2;
set local role qtpillo_worker;
select public.marcar_analisis_incompleto_definitivo(
  (select id from public.analisis where reporte_id = '56000000-0000-4000-8000-0000000000b9' and version = 2),
  'reanalisis_fallido', 'El reanalisis de b9 volvio a fallar.');
reset role;
do $$ begin
  perform set_config('qtpillo.t65_b9', pg_temp.mcp(pg_temp.claims('56000000-0000-4000-8000-000000000002'),
    '56000000-0000-4000-8000-0000000000b9',
    '{"accion":"rechazar","categoria_motivo":"otro","motivo":"No fue posible verificar el expediente tras el reanalisis fallido."}',
    '56000000-0000-4000-8000-0000000000c1'), true);
end $$;
select matches(pg_temp.j('qtpillo.t65_b9') ->> 'decision_id', '^[0-9a-f]{8}-[0-9a-f]{4}-',
  'la MCP acepta el rechazo excepcional sin score del reanalisis fallido');                              -- 118
select is(
  (select d.accion::text || '|' || d.categoria_motivo::text || '|' || coalesce(d.score_id::text, 'null')
        || '|' || d.via::text
     from public.decisiones d where d.id::text = pg_temp.j('qtpillo.t65_b9') ->> 'decision_id')
  || '|' || (select estado::text from public.reportes where id = '56000000-0000-4000-8000-0000000000b9'),
  'rechazar|otro|null|mcp|rechazado',
  'la fila excepcional queda rechazada, via mcp y con score_id nulo aunque el reporte tenia score');      -- 119
select ok(
  (select decision_final_en is not null from public.reportes where id = '56000000-0000-4000-8000-0000000000b9'),
  'el rechazo excepcional por MCP fija el ancla de retencion');                                           -- 120
select is(
  (select bool_and(x like 'ERROR P0001: decision_estado_invalido%') from unnest(array[
     pg_temp.mcp(pg_temp.claims('56000000-0000-4000-8000-000000000002'), '56000000-0000-4000-8000-0000000000b9',
       '{"accion":"devolver","categoria_motivo":"datos_incompletos","motivo":"Segunda devolucion desde la recurrencia."}',
       '56000000-0000-4000-8000-0000000000c1'),
     pg_temp.mcp(pg_temp.claims('56000000-0000-4000-8000-000000000002'), '56000000-0000-4000-8000-0000000000b9',
       '{"accion":"aprobar","codigo_confirmado":"C.02","literal_confirmado":"a","motivo":"Aprobar pese al reanalisis fallido."}',
       '56000000-0000-4000-8000-0000000000c1'),
     pg_temp.mcp(pg_temp.claims('56000000-0000-4000-8000-000000000002'), '56000000-0000-4000-8000-0000000000b9',
       '{"accion":"marcar_duplicado","reporte_duplicado_de":"56000000-0000-4000-8000-0000000000a1","motivo":"Marcar duplicado pese al reanalisis fallido."}',
       '56000000-0000-4000-8000-0000000000c1')
   ]) as t(x)),
  true, 'la MCP no puede aprobar, duplicar ni devolver de nuevo la misma recurrencia');                   -- 121
select ok(
  (select integra from public.verificar_cadena('56000000-0000-4000-8000-0000000000b9')),
  'la cadena de b9 sigue integra tras el rechazo excepcional');                                           -- 122
do $$ begin
  perform set_config('qtpillo.t65_b9r', pg_temp.mcp(pg_temp.claims('56000000-0000-4000-8000-000000000002'),
    '56000000-0000-4000-8000-0000000000b9',
    '{"accion":"rechazar","categoria_motivo":"otro","motivo":"No fue posible verificar el expediente tras el reanalisis fallido."}',
    '56000000-0000-4000-8000-0000000000c1'), true);
end $$;
select is(
  coalesce(pg_temp.j('qtpillo.t65_b9r') ->> 'repetida', pg_temp.j('qtpillo.t65_b9r') ->> 'decision_id') || '|'
    || coalesce(pg_temp.j('qtpillo.t65_b9r') ->> 'decision_id', '') || '|'
    || (select count(*)::text from public.decisiones where reporte_id = '56000000-0000-4000-8000-0000000000b9'),
  'true|' || (pg_temp.j('qtpillo.t65_b9') ->> 'decision_id') || '|2',
  'el reintento MCP del rechazo excepcional devuelve repetida = true sin nueva fila');                    -- 123

-- =============================================================================
-- 11. Rechazo sin evaluación vigente por MCP (lote 100)
-- =============================================================================
-- b8: en revision sin score vigente.
insert into public.reportes (id, autor_id, ubicacion, aviso_legal_id, consentimiento_hash)
values ('56000000-0000-4000-8000-0000000000b8', '56000000-0000-4000-8000-000000000001',
  extensions.st_setsrid(extensions.st_makepoint(-75.5812, 6.2442), 4326)::extensions.geography,
  (select id from public.avisos_legales where vigente_hasta is null),
  (select sha256 from public.avisos_legales where vigente_hasta is null));
update public.reportes set estado = 'en_analisis' where id = '56000000-0000-4000-8000-0000000000b8';
update public.reportes set estado = 'en_revision' where id = '56000000-0000-4000-8000-0000000000b8';
-- La categoría sigue restringida sin evaluación.
select matches(pg_temp.mcp(pg_temp.claims('56000000-0000-4000-8000-000000000002'), '56000000-0000-4000-8000-0000000000b8',
    '{"accion":"rechazar","categoria_motivo":"no_es_infraccion","motivo":"La imagen no muestra la infraccion alegada."}',
    '56000000-0000-4000-8000-0000000000c1'),
  '^ERROR P0001: decision_categoria_invalida', 'sin evaluacion la MCP no describe el fondo');            -- 124
-- Aprobar y duplicar sin score siguen bloqueados por el CHECK.
select matches(pg_temp.mcp(pg_temp.claims('56000000-0000-4000-8000-000000000002'), '56000000-0000-4000-8000-0000000000b8',
    '{"accion":"aprobar","codigo_confirmado":"C.02","literal_confirmado":"a","motivo":"Vehiculo sobre el anden, placa legible."}',
    '56000000-0000-4000-8000-0000000000c1'),
  '^ERROR 23514', 'aprobar sin evaluacion no pasa el CHECK decisiones_score');                            -- 125
select matches(pg_temp.mcp(pg_temp.claims('56000000-0000-4000-8000-000000000002'), '56000000-0000-4000-8000-0000000000b8',
    '{"accion":"marcar_duplicado","reporte_duplicado_de":"56000000-0000-4000-8000-0000000000a2","motivo":"Mismo vehiculo, misma esquina, un minuto despues."}',
    '56000000-0000-4000-8000-0000000000c1'),
  '^ERROR 23514', 'marcar duplicado sin evaluacion no pasa el CHECK decisiones_score');                   -- 126
-- El rechazo sin evaluación es la salida.
do $$ begin
  perform set_config('qtpillo.t65_b8', pg_temp.mcp(pg_temp.claims('56000000-0000-4000-8000-000000000002'),
    '56000000-0000-4000-8000-0000000000b8',
    '{"accion":"rechazar","categoria_motivo":"otro","motivo":"El analisis no produjo evaluacion oficial para este expediente."}',
    '56000000-0000-4000-8000-0000000000c1'), true);
end $$;
select matches(pg_temp.j('qtpillo.t65_b8') ->> 'decision_id', '^[0-9a-f]{8}-[0-9a-f]{4}-',
  'la MCP acepta el rechazo sin evaluacion de un expediente en revision');                                -- 127
select is(
  (select d.accion::text || '|' || d.categoria_motivo::text || '|' || coalesce(d.score_id::text, 'null')
        || '|' || d.via::text
     from public.decisiones d where d.id::text = pg_temp.j('qtpillo.t65_b8') ->> 'decision_id')
  || '|' || (select estado::text from public.reportes where id = '56000000-0000-4000-8000-0000000000b8'),
  'rechazar|otro|null|mcp|rechazado',
  'la fila sin evaluacion queda rechazada, via mcp y con score_id nulo');                                 -- 128
select ok(
  (select decision_final_en is not null from public.reportes where id = '56000000-0000-4000-8000-0000000000b8'),
  'el rechazo sin evaluacion por MCP fija el ancla de retencion');                                        -- 129

select * from finish();
rollback;

-- =============================================================================
-- QTPillo · test 126 · confirmación consumida con la decisión y refresh OAuth ligado (lote 126)
-- Garantiza: registrar_decision_mcp_confirmada exige una confirmación confirmada y vigente
-- del intento exacto y la marca aplicada, con su decision_id, en la misma transacción que
-- registra la decisión; una decisión fallida deja la confirmación confirmada y sin decisión;
-- una aplicada solo cubre la repetición idempotente de esa decisión; pendiente, vencida,
-- cancelada o inexistente nunca escriben; el resolver no consume y solicitar crea una
-- pendiente nueva tras una aplicada. El refresh solo rota para su client_id, uno ya rotado
-- revoca el grant y sus tokens salvo el inmediatamente previo dentro de 30 s (carrera de dos
-- refresh: error recuperable, grant vigente), y revocar acepta un access token. Solo qtpillo_api
-- ejecuta.
-- =============================================================================
begin;
-- Preparación exclusiva de pruebas: postgres alojado no es superusuario.
grant qtpillo_worker, qtpillo_api to postgres;
grant usage on schema extensions to qtpillo_worker, qtpillo_api;
select plan(48);

-- ── Helpers ─────────────────────────────────────────────────────────────────
create function pg_temp.claims(p_sub text) returns text
language sql immutable as $f$
  select json_build_object('sub', p_sub, 'role', 'authenticated', 'is_anonymous', false)::text
$f$;

-- como() ejecuta con un rol y unos claims y devuelve el resultado como texto o
-- 'ERROR <sqlstate>: <mensaje>'. Cada llamada es una subtransacción: un fallo revierte
-- todo lo que hizo, como la transacción del adaptador.
create function pg_temp.como(p_rol text, p_claims text, p_sql text) returns text
language plpgsql as $f$
declare v text;
begin
  begin
    perform set_config('request.jwt.claims', coalesce(p_claims, ''), true);
    execute format('set local role %I', p_rol);
    execute p_sql into v;
    reset role;
    perform set_config('request.jwt.claims', '', true);
    return v;
  exception when others then
    return 'ERROR ' || sqlstate || ': ' || sqlerrm;
  end;
end $f$;

create function pg_temp.v(p_sql text) returns text
language sql as $f$ select pg_temp.como('qtpillo_api', '', p_sql) $f$;

-- decidir(): la llamada del canal OpenCode como qtpillo_api con los claims de la persona.
create function pg_temp.decidir(p_sub text, p_reporte uuid, p_solicitud jsonb, p_numero text, p_hash text) returns text
language sql as $f$
  select pg_temp.como('qtpillo_api', pg_temp.claims(p_sub),
    format('select to_jsonb(r)::text from public.registrar_decision_mcp_confirmada(%L::uuid, %L::jsonb, %L::uuid, %L, %L) as r',
           p_reporte, p_solicitud, '17000000-0000-4000-8000-0000000000c1', p_numero, p_hash))
$f$;

create function pg_temp.conf(p_hash text) returns text
language sql stable as $f$
  select c.estado || '|' || coalesce(c.decision_id::text, '-')
    from public.mcp_confirmaciones_decision c where c.cuerpo_hash = p_hash
   order by c.creado_en desc, c.id desc limit 1
$f$;

create function pg_temp.nueva_conf(p_numero text, p_accion text, p_hash text, p_estado text, p_expira timestamptz) returns uuid
language sql as $f$
  insert into public.mcp_confirmaciones_decision
    (uid, cliente_integracion_id, numero_expediente, accion, cuerpo_hash, estado, expira_en)
  values ('17000000-0000-4000-8000-000000000002', '17000000-0000-4000-8000-0000000000c1',
          p_numero, p_accion, p_hash, p_estado, p_expira)
  returning id
$f$;

create function pg_temp.resolver(p_numero text, p_accion text, p_hash text) returns text
language sql as $f$
  select pg_temp.v(format('select r.estado from public.mcp_confirmacion_resolver(%L::uuid,%L::uuid,%L,%L,%L) as r',
                          '17000000-0000-4000-8000-000000000002', '17000000-0000-4000-8000-0000000000c1',
                          p_numero, p_accion, p_hash))
$f$;

create function pg_temp.solicitar(p_numero text, p_accion text, p_hash text) returns text
language sql as $f$
  select pg_temp.v(format('select to_jsonb(r)::text from public.mcp_confirmacion_solicitar(%L::uuid,%L::uuid,%L,%L,%L,%L::timestamptz) as r',
                          '17000000-0000-4000-8000-000000000002', '17000000-0000-4000-8000-0000000000c1',
                          p_numero, p_accion, p_hash, now() + interval '10 min'))
$f$;

create function pg_temp.puede(p_rol text, p_firma text) returns boolean
language sql stable as $f$
  select case when to_regrole(p_rol) is null or to_regprocedure(p_firma) is null then null
              else has_function_privilege(p_rol::name, to_regprocedure(p_firma)::oid, 'EXECUTE') end
$f$;

-- ── Identidades y cliente de integración ────────────────────────────────────
insert into auth.users (instance_id, id, aud, role, email, created_at, updated_at)
values
 ('00000000-0000-0000-0000-000000000000','17000000-0000-4000-8000-000000000001','authenticated','authenticated','autor@t117.test',now(),now()),
 ('00000000-0000-0000-0000-000000000000','17000000-0000-4000-8000-000000000002','authenticated','authenticated','val@t117.test',now(),now())
on conflict (id) do nothing;
update public.perfiles set rol = 'validador' where id = '17000000-0000-4000-8000-000000000002';

insert into public.clientes_integracion (id, nombre, prefijo_clave, api_key_hash, scopes, activo)
values ('17000000-0000-4000-8000-0000000000c1', 'OpenCode t117', 'qtp_c1t7', repeat('17', 32),
        array['expedientes:leer','expedientes:decidir'], true);

-- ── Fixture: dos reportes en revisión con score oficial (mismo helper que el test 65) ──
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

create or replace function pg_temp.corrida_completa(p_reporte uuid, p_autor uuid, p_evidencia uuid, p_puntaje numeric)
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
  values (p_reporte, 1, 'simulado') returning id into v_ana;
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

select pg_temp.corrida_completa(('17000000-0000-4000-8000-0000000000a' || n::text)::uuid,
  '17000000-0000-4000-8000-000000000001', ('17000000-0000-4000-8000-0000000000e' || n::text)::uuid, 55)
  from unnest(array[1, 2]) as n;

create temp table t117 as
  select (select numero_expediente from public.reportes where id = '17000000-0000-4000-8000-0000000000a1') as n1,
         (select numero_expediente from public.reportes where id = '17000000-0000-4000-8000-0000000000a2') as n2,
         jsonb_build_object('accion', 'aprobar', 'motivo', 'Vehiculo sobre el anden, placa legible.',
                            'codigo_confirmado', 'C.02') as aprobar;

select is((select count(*)::int from public.reportes
            where id::text like '17000000-0000-4000-8000-0000000000a%' and estado = 'en_revision'
              and numero_expediente is not null), 2,
          'fixture: dos reportes en revisión con número de expediente');                               -- 1

-- =============================================================================
-- 1. Sin confirmación utilizable no se escribe
-- =============================================================================
select matches(pg_temp.decidir('17000000-0000-4000-8000-000000000002', '17000000-0000-4000-8000-0000000000a1',
                               (select aprobar from t117), (select n1 from t117), repeat('1', 64)),
               '^ERROR P0001: confirmacion_requerida', 'sin confirmación: confirmacion_requerida');     -- 2

select pg_temp.nueva_conf((select n1 from t117), 'aprobar', repeat('1', 64), 'pendiente', now() + interval '10 min');
select matches(pg_temp.decidir('17000000-0000-4000-8000-000000000002', '17000000-0000-4000-8000-0000000000a1',
                               (select aprobar from t117), (select n1 from t117), repeat('1', 64)),
               '^ERROR P0001: confirmacion_requerida', 'pendiente: confirmacion_requerida');            -- 3
select is(pg_temp.resolver((select n1 from t117), 'aprobar', repeat('1', 64)), 'pendiente',
          'el resolver informa pendiente');                                                            -- 4

-- confirmada pero vencida: nunca escribe
select pg_temp.nueva_conf((select n1 from t117), 'aprobar', repeat('2', 64), 'confirmada', now() - interval '1 s');
select matches(pg_temp.decidir('17000000-0000-4000-8000-000000000002', '17000000-0000-4000-8000-0000000000a1',
                               (select aprobar from t117), (select n1 from t117), repeat('2', 64)),
               '^ERROR P0001: confirmacion_requerida', 'confirmada vencida: confirmacion_requerida');   -- 5
select is(pg_temp.resolver((select n1 from t117), 'aprobar', repeat('2', 64)), 'pendiente',
          'una confirmada vencida se informa como pendiente');                                          -- 6

-- cancelada: rechazada
select pg_temp.nueva_conf((select n1 from t117), 'aprobar', repeat('3', 64), 'cancelada', now() + interval '10 min');
select matches(pg_temp.decidir('17000000-0000-4000-8000-000000000002', '17000000-0000-4000-8000-0000000000a1',
                               (select aprobar from t117), (select n1 from t117), repeat('3', 64)),
               '^ERROR P0001: confirmacion_rechazada', 'cancelada: confirmacion_rechazada');            -- 7

-- sin persona en los claims
select matches(pg_temp.como('qtpillo_api', '',
                 format('select to_jsonb(r)::text from public.registrar_decision_mcp_confirmada(%L::uuid, %L::jsonb, %L::uuid, %L, %L) as r',
                        '17000000-0000-4000-8000-0000000000a1', (select aprobar from t117),
                        '17000000-0000-4000-8000-0000000000c1', (select n1 from t117), repeat('1', 64))),
               '^ERROR 42501: decision_sin_identidad', 'sin claims: decision_sin_identidad');            -- 8

select is((select count(*)::int from public.decisiones
            where reporte_id in ('17000000-0000-4000-8000-0000000000a1','17000000-0000-4000-8000-0000000000a2')),
          0, 'ningún intento sin confirmación utilizable registró una decisión');                       -- 9

-- =============================================================================
-- 2. Confirmada y vigente: una decisión fallida no consume la confirmación
-- =============================================================================
select pg_temp.nueva_conf((select n1 from t117), 'aprobar', repeat('4', 64), 'confirmada', now() + interval '10 min');
select is(pg_temp.resolver((select n1 from t117), 'aprobar', repeat('4', 64)), 'confirmada',
          'el resolver informa confirmada');                                                           -- 10
select is(pg_temp.conf(repeat('4', 64)), 'confirmada|-', 'el resolver no consume la confirmación');     -- 11

-- expediente que no corresponde al reporte
select matches(pg_temp.decidir('17000000-0000-4000-8000-000000000002', '17000000-0000-4000-8000-0000000000a1',
                               (select aprobar from t117), (select n2 from t117), repeat('4', 64)),
               '^ERROR P0002: reporte_no_encontrado', 'el número debe ser el del reporte');               -- 12

-- score citado que no es el vigente: la decisión falla dentro de la transacción
select matches(pg_temp.decidir('17000000-0000-4000-8000-000000000002', '17000000-0000-4000-8000-0000000000a1',
                               (select aprobar from t117) || jsonb_build_object('score_id', gen_random_uuid()),
                               (select n1 from t117), repeat('4', 64)),
               '^ERROR P0001: score_desactualizado', 'la decisión con score desactualizado falla');       -- 13
select is(pg_temp.conf(repeat('4', 64)), 'confirmada|-',
          'una decisión fallida deja la confirmación confirmada');                                      -- 14
select is((select count(*)::int from public.decisiones where reporte_id = '17000000-0000-4000-8000-0000000000a1'),
          0, 'la decisión fallida no dejó fila');                                                       -- 15

-- =============================================================================
-- 3. Decisión correcta: confirmación aplicada en la misma transacción
-- =============================================================================
do $$ begin
  perform set_config('qtpillo.t117_a1', pg_temp.decidir('17000000-0000-4000-8000-000000000002',
    '17000000-0000-4000-8000-0000000000a1', (select aprobar from t117), (select n1 from t117), repeat('4', 64)), true);
end $$;
select matches(current_setting('qtpillo.t117_a1'), '^\{', 'la decisión confirmada se registra');        -- 16
select is(current_setting('qtpillo.t117_a1')::jsonb ->> 'repetida', 'false', 'la primera no es repetida'); -- 17
select is(pg_temp.conf(repeat('4', 64)),
          'aplicada|' || (current_setting('qtpillo.t117_a1')::jsonb ->> 'decision_id'),
          'la confirmación queda aplicada con el decision_id de la decisión');                          -- 18
select is((select d.via::text || '|' || d.cliente_integracion_id::text || '|' || d.validador_id::text
             from public.decisiones d
            where d.id::text = current_setting('qtpillo.t117_a1')::jsonb ->> 'decision_id'),
          'mcp|17000000-0000-4000-8000-0000000000c1|17000000-0000-4000-8000-000000000002',
          'la decisión queda con via mcp, el cliente y la persona de los claims');                      -- 19

-- repetición idempotente de la misma decisión
do $$ begin
  perform set_config('qtpillo.t117_a1r', pg_temp.decidir('17000000-0000-4000-8000-000000000002',
    '17000000-0000-4000-8000-0000000000a1', (select aprobar from t117), (select n1 from t117), repeat('4', 64)), true);
end $$;
select is(current_setting('qtpillo.t117_a1r')::jsonb ->> 'repetida', 'true',
          'la repetición exacta es idempotente');                                                       -- 20
select is(current_setting('qtpillo.t117_a1r')::jsonb ->> 'decision_id',
          current_setting('qtpillo.t117_a1')::jsonb ->> 'decision_id',
          'la repetición devuelve la misma decisión');                                                  -- 21
select is((select count(*)::int from public.decisiones where reporte_id = '17000000-0000-4000-8000-0000000000a1'),
          1, 'la repetición no crea otra decisión');                                                     -- 22
select is(pg_temp.resolver((select n1 from t117), 'aprobar', repeat('4', 64)), 'aplicada',
          'el resolver informa aplicada');                                                             -- 23

-- =============================================================================
-- 4. Una aplicada no cubre otra escritura
-- =============================================================================
-- Aplicada sin decisión registrada (consumida fuera de una decisión): no escribe en a2.
select pg_temp.nueva_conf((select n2 from t117), 'aprobar', repeat('5', 64), 'aplicada', now() + interval '10 min');
select matches(pg_temp.decidir('17000000-0000-4000-8000-000000000002', '17000000-0000-4000-8000-0000000000a2',
                               (select aprobar from t117), (select n2 from t117), repeat('5', 64)),
               '^ERROR P0001: confirmacion_requerida', 'una aplicada sin su decisión exige confirmar');  -- 24
select is((select count(*)::int from public.decisiones where reporte_id = '17000000-0000-4000-8000-0000000000a2'),
          0, 'la escritura no cubierta se revierte por completo');                                       -- 25
select is(pg_temp.conf(repeat('5', 64)), 'aplicada|-', 'la aplicada no cambia');                       -- 26

-- solicitar tras una aplicada crea una pendiente nueva; confirmarla habilita la decisión.
-- Cada llamada real es su propia transacción: la aplicada es la más antigua.
update public.mcp_confirmaciones_decision set creado_en = now() - interval '1 min' where cuerpo_hash = repeat('5', 64);
select is(pg_temp.solicitar((select n2 from t117), 'aprobar', repeat('5', 64))::jsonb ->> 'estado', 'pendiente',
          'solicitar tras una aplicada crea una pendiente nueva');                                      -- 27
select is((select count(*)::int from public.mcp_confirmaciones_decision where cuerpo_hash = repeat('5', 64)), 2,
          'conviven la aplicada y la pendiente nueva');                                                 -- 28
select is(pg_temp.resolver((select n2 from t117), 'aprobar', repeat('5', 64)), 'pendiente',
          'el resolver informa la más reciente: pendiente');                                            -- 29
select is(pg_temp.solicitar((select n2 from t117), 'aprobar', repeat('5', 64))::jsonb ->> 'id',
          (select id::text from public.mcp_confirmaciones_decision
            where cuerpo_hash = repeat('5', 64) and estado = 'pendiente'),
          'solicitar de nuevo reutiliza la pendiente vigente');                                         -- 30
update public.mcp_confirmaciones_decision set estado = 'confirmada', confirmada_en = now()
 where cuerpo_hash = repeat('5', 64) and estado = 'pendiente';
select matches(pg_temp.decidir('17000000-0000-4000-8000-000000000002', '17000000-0000-4000-8000-0000000000a2',
                               (select aprobar from t117), (select n2 from t117), repeat('5', 64)),
               '^\{', 'con la nueva confirmación la decisión se registra');                             -- 31

-- =============================================================================
-- 5. Refresh ligado al cliente, reutilización y revocación por access
-- =============================================================================
select ok(pg_temp.v($q$select public.mcp_oauth_registrar_cliente('opencode-cliente-t117-0001', 'A', '{http://127.0.0.1:9/cb}')::text$q$)::boolean
          and pg_temp.v($q$select public.mcp_oauth_registrar_cliente('opencode-cliente-t117-0002', 'B', '{http://127.0.0.1:9/cb}')::text$q$)::boolean,
          'dos clientes OAuth registrados');                                                           -- 32
insert into public.mcp_oauth_grants (client_id, uid, refresh_hash, expira_en)
values ('opencode-cliente-t117-0001', '17000000-0000-4000-8000-000000000002', repeat('a', 64), now() + interval '8 h');
insert into public.mcp_oauth_tokens (grant_id, access_hash, expira_en)
select id, repeat('b', 64), now() + interval '5 min' from public.mcp_oauth_grants where refresh_hash = repeat('a', 64);

create function pg_temp.rotar(p_refresh text, p_client text, p_nuevo text, p_access text) returns text
language sql as $f$
  select pg_temp.v(format('select to_jsonb(r)::text from public.mcp_oauth_rotar_refresh(%L,%L,%L,%L,%L::timestamptz) as r',
                          p_refresh, p_client, p_nuevo, p_access, now() + interval '5 min'))
$f$;

select is(pg_temp.rotar(repeat('a', 64), 'opencode-cliente-t117-0002', repeat('c', 64), repeat('d', 64)), null,
          'otro client_id no rota el refresh');                                                         -- 33
select ok((select revocado_en is null from public.mcp_oauth_grants where refresh_hash = repeat('a', 64)),
          'el intento de otro cliente no altera el grant');                                              -- 34
select ok((pg_temp.rotar(repeat('a', 64), 'opencode-cliente-t117-0001', repeat('c', 64), repeat('d', 64))::jsonb
           ->> 'grant_id') is not null, 'el cliente dueño rota su refresh');                             -- 35

-- Gracia: el refresh inmediatamente previo, recién rotado, es la carrera de dos refresh.
select is(pg_temp.rotar(repeat('a', 64), 'opencode-cliente-t117-0001', repeat('e', 64), repeat('f', 64)), null,
          'dentro de la gracia, el refresh previo no rota');                                            -- 36
select ok((select revocado_en is null from public.mcp_oauth_grants where refresh_hash = repeat('c', 64)),
          'dentro de la gracia, el grant sigue vigente');                                               -- 37
select ok((select revocado_en is null from public.mcp_oauth_tokens where access_hash = repeat('d', 64)),
          'dentro de la gracia, el access recién emitido sigue vigente');                                -- 38
select is(pg_temp.rotar(repeat('a', 64), 'opencode-cliente-t117-0002', repeat('e', 64), repeat('f', 64)), null,
          'la gracia no cubre a otro cliente');                                                         -- 39
select ok((select revocado_en is not null from public.mcp_oauth_grants where refresh_hash = repeat('c', 64)),
          'el refresh previo presentado por otro cliente revoca el grant');                              -- 40
update public.mcp_oauth_grants set revocado_en = null where refresh_hash = repeat('c', 64);
update public.mcp_oauth_tokens set revocado_en = null where access_hash = repeat('d', 64);

-- Fuera de la gracia: reutilización.
update public.mcp_oauth_grants set ultimo_refresh_en = now() - interval '31 seconds' where refresh_hash = repeat('c', 64);
select is(pg_temp.rotar(repeat('a', 64), 'opencode-cliente-t117-0001', repeat('e', 64), repeat('f', 64)), null,
          'un refresh ya rotado no rota');                                                              -- 41
select ok((select revocado_en is not null from public.mcp_oauth_grants where refresh_hash = repeat('c', 64)),
          'presentar un refresh ya rotado revoca el grant completo');                                    -- 42
select is((select count(*)::int from public.mcp_oauth_tokens t join public.mcp_oauth_grants g on g.id = t.grant_id
            where g.refresh_hash = repeat('c', 64) and t.revocado_en is null), 0,
          'y revoca todos sus access tokens');                                                          -- 43
select is(pg_temp.rotar(repeat('c', 64), 'opencode-cliente-t117-0001', repeat('e', 64), repeat('f', 64)), null,
          'tras la reutilización tampoco rota el refresh vigente');                                     -- 44

-- revocar con un access token revoca su grant
insert into public.mcp_oauth_grants (client_id, uid, refresh_hash, expira_en)
values ('opencode-cliente-t117-0001', '17000000-0000-4000-8000-000000000002', repeat('7', 64), now() + interval '8 h');
insert into public.mcp_oauth_tokens (grant_id, access_hash, expira_en)
select id, repeat('8', 64), now() + interval '5 min' from public.mcp_oauth_grants where refresh_hash = repeat('7', 64);
select ok(pg_temp.v(format('select public.mcp_oauth_revocar_grant(%L)::text', repeat('8', 64)))::boolean,
          'revocar acepta un access token');                                                            -- 45
select ok((select revocado_en is not null from public.mcp_oauth_grants where refresh_hash = repeat('7', 64)),
          'revocar con un access token revoca su grant');                                               -- 46

-- =============================================================================
-- 6. ACL
-- =============================================================================
select ok(pg_temp.puede('qtpillo_api', 'public.registrar_decision_mcp_confirmada(uuid,jsonb,uuid,text,text)')
          and not pg_temp.puede('authenticated', 'public.registrar_decision_mcp_confirmada(uuid,jsonb,uuid,text,text)')
          and not pg_temp.puede('anon', 'public.registrar_decision_mcp_confirmada(uuid,jsonb,uuid,text,text)')
          and not pg_temp.puede('qtpillo_worker', 'public.registrar_decision_mcp_confirmada(uuid,jsonb,uuid,text,text)'),
          'solo qtpillo_api registra decisiones confirmadas');                                          -- 47
select ok(to_regprocedure('public.mcp_oauth_rotar_refresh(text,text,text,timestamptz)') is null
          and pg_temp.puede('qtpillo_api', 'public.mcp_oauth_rotar_refresh(text,text,text,text,timestamptz)')
          and not pg_temp.puede('authenticated', 'public.mcp_oauth_rotar_refresh(text,text,text,text,timestamptz)'),
          'la rotación existe solo con client_id y es exclusiva de qtpillo_api');                        -- 48

select * from finish();
rollback;

-- =============================================================================
-- QTPillo · test 151 · mapa territorial estrategico: cifras exactas y resumen del alcance
-- Valida el lote 151 (DA-97)
-- Garantia: mapa_territorial_k() vale 1, es inmutable, con search_path vacio y sin EXECUTE de
-- ningun rol de cliente; mapa_territorial_reportes y detalle_territorial_reportes publican
-- cifras exactas (meta.k_minimo = 1, un territorio con un solo reporte sale publicado y no
-- hay territorios suprimidos); resumen_territorial_reportes es SECURITY DEFINER con search_path
-- vacio, solo la ejecuta authenticated y solo responde a validacion y administracion, con las
-- validaciones y errores de mapa_territorial_reportes; su respuesta trae el alcance del
-- agregado (padre, municipio de la ciudad o todo lo mapeado), n y n_anterior iguales a
-- reportes_alcance y reportes_alcance_anterior del agregado con los mismos argumentos, los
-- codigos vigentes con su periodo anterior ordenados por n, los nueve estados, los ocho tipos
-- de vehiculo, las 168 celdas de dia ISO x hora de Bogota y los decididos con su mediana y su
-- percentil 90 (null sin decididos). En el arnes con stubs de PostGIS todo reporte cae en la
-- primera hoja por id, que es donde estan todas las fixtures.
-- =============================================================================
begin;
select plan(51);

-- Configuracion de prueba, revertida con el ROLLBACK final.
update public.configuraciones set vigente_hasta = now()
 where clave = 'limites_ingesta' and vigente_hasta is null;
insert into public.configuraciones (clave, version, valor, descripcion)
select 'limites_ingesta', max(version) + 1,
       '{"version":1,"ventana_minutos":60,"max_por_autor":1000,"max_por_dispositivo":1000}',
       'limite de prueba 151'
  from public.configuraciones where clave = 'limites_ingesta';

create temp table t151 (clave text primary key, valor text);
create temp table t151_id (clave text primary key, id text);

-- como(rol, claims, sql): texto del resultado o 'ERROR <sqlstate>: <mensaje>'.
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
    reset role;
    perform set_config('request.jwt.claims', '', true);
    return 'ERROR ' || sqlstate || ': ' || sqlerrm;
  end;
end $f$;
create function pg_temp.claims(p_sub text, p_anonimo boolean default false) returns text
language sql immutable as $f$
  select json_build_object('sub', p_sub, 'role', 'authenticated', 'is_anonymous', p_anonimo)::text
$f$;
create function pg_temp.puede(p_rol text, p_firma text) returns boolean
language sql stable as $f$
  select case when to_regrole(p_rol) is null or to_regprocedure(p_firma) is null then null
              else has_function_privilege(p_rol::name, to_regprocedure(p_firma)::oid, 'EXECUTE') end
$f$;
create function pg_temp.id(p_clave text) returns text
language sql stable as $f$
  select id from t151_id where clave = p_clave
$f$;
create function pg_temp.j(p_clave text) returns jsonb
language plpgsql stable as $f$
declare v text;
begin
  select t.valor into v from t151 t where t.clave = p_clave;
  return v::jsonb;
exception when others then
  return null;
end $f$;
create function pg_temp.guardar(p_clave text, p_sub text, p_sql text) returns void
language sql as $f$
  insert into t151 (clave, valor)
  values (p_clave, pg_temp.como('authenticated', pg_temp.claims(p_sub), p_sql))
  on conflict (clave) do update set valor = excluded.valor;
$f$;
-- sql_rpc(funcion, nivel, padre, desde, hasta, origenes): llamada con argumentos nombrados.
create function pg_temp.sql_rpc(p_funcion text, p_nivel int, p_padre text, p_desde date, p_hasta date,
  p_origenes text default null)
returns text language sql immutable as $f$
  select format('select public.%I(p_ciudad_id => %L, p_desde => %L::date, p_hasta => %L::date, '
                'p_nivel => %s::smallint', p_funcion, '05001', p_desde, p_hasta, p_nivel)
      || case when p_padre is not null then format(', p_padre_id => %L', p_padre) else '' end
      || case when p_origenes is not null then format(', p_origenes => %L::text[]', p_origenes) else '' end
      || ')::text'
$f$;
-- filas(clave, lista, campos): 'a:b' de cada elemento de una lista de la respuesta, en orden.
create function pg_temp.filas(p_clave text, p_lista text, p_campos text[]) returns text
language sql stable as $f$
  select string_agg((select string_agg(coalesce(e ->> c, 'null'), ':' order by i)
                        from unnest(p_campos) with ordinality as x(c, i)), ',' order by o)
    from jsonb_array_elements(pg_temp.j(p_clave) -> p_lista) with ordinality as y(e, o)
$f$;

-- Identidades: 1 administrador · 2 validador · 3 ciudadano (autor) · 4 sesion anonima
insert into auth.users (instance_id, id, aud, role, email, created_at, updated_at)
select '00000000-0000-0000-0000-000000000000', ('15100000-0000-4000-8000-00000000000' || n)::uuid,
       'authenticated', 'authenticated', 'u' || n || '@t151.test', now(), now()
  from generate_series(1, 3) as n
on conflict (id) do nothing;
insert into auth.users (instance_id, id, aud, role, email, created_at, updated_at, is_anonymous)
values ('00000000-0000-0000-0000-000000000000', '15100000-0000-4000-8000-000000000004',
        'authenticated', 'authenticated', null, now(), now(), true)
on conflict (id) do nothing;
update public.perfiles set rol = 'administrador' where id = '15100000-0000-4000-8000-000000000001';
update public.perfiles set rol = 'validador'     where id = '15100000-0000-4000-8000-000000000002';

-- =============================================================================
-- 1. Estructura y privilegios
-- =============================================================================
select has_function('public', 'mapa_territorial_k', array[]::text[], 'mapa_territorial_k() existe');
select is(public.mapa_territorial_k(), 1, 'el k del mapa territorial es 1: cifras exactas');
select is((select p.provolatile::text || ':' || array_to_string(p.proconfig, ',')
             from pg_proc p where p.oid = 'public.mapa_territorial_k()'::regprocedure),
  'i:search_path=""', 'mapa_territorial_k es inmutable con search_path vacio');
select is(pg_temp.puede(r, 'public.mapa_territorial_k()'), false, r || ' no ejecuta mapa_territorial_k')
  from (values ('anon'), ('authenticated'), ('service_role')) as v(r);

select is((select p.prosecdef::text || ':' || array_to_string(p.proconfig, ',')
             from pg_proc p
            where p.oid = 'public.resumen_territorial_reportes(text,date,date,smallint,text,text[],public.estado_reporte[],text[],public.tipo_vehiculo[])'::regprocedure),
  'true:search_path=""', 'resumen_territorial_reportes es SECURITY DEFINER con search_path vacio');
select is(pg_temp.puede(r, 'public.resumen_territorial_reportes(text,date,date,smallint,text,text[],public.estado_reporte[],text[],public.tipo_vehiculo[])'),
          r = 'authenticated', r || case when r = 'authenticated' then ' ejecuta' else ' no ejecuta' end || ' resumen_territorial_reportes')
  from (values ('anon'), ('authenticated'), ('service_role'), ('qtpillo_worker'), ('qtpillo_api')) as v(r);

-- =============================================================================
-- 2. Fixtures en la primera hoja de la ciudad
-- =============================================================================
insert into t151_id (clave, id)
select 'hoja', t.id from public.territorios t
 where t.ciudad_id = '05001' and not exists (select 1 from public.territorios h where h.padre_id = t.id)
 order by t.id limit 1;
insert into t151_id (clave, id)
select 'comuna', padre_id from public.territorios where id = pg_temp.id('hoja');
select is((select t.nivel || ':' || p.padre_id from public.territorios t join public.territorios p on p.id = t.padre_id
            where t.id = pg_temp.id('hoja')), '3:M05001', 'la hoja es de nivel 3 y su comuna es hija de M05001');

create function pg_temp.reporte_en(p_id uuid, p_territorio text, p_recibido timestamptz,
                                   p_vehiculo public.tipo_vehiculo default null)
returns void language plpgsql as $f$
begin
  insert into public.reportes (id, autor_id, ubicacion, aviso_legal_id, consentimiento_hash, tipo_vehiculo_declarado)
  select p_id, '15100000-0000-4000-8000-000000000003',
         extensions.st_setsrid(extensions.st_makepoint(t.etiqueta_lon::double precision,
                                                       t.etiqueta_lat::double precision), 4326)::extensions.geography,
         (select id from public.avisos_legales where vigente_hasta is null),
         (select sha256 from public.avisos_legales where vigente_hasta is null),
         p_vehiculo
    from public.territorios t where t.id = p_territorio;
  update public.reportes set recibido_en = p_recibido, ciudad_id = '05001' where id = p_id;
end $f$;
-- Proyeccion de las mediciones persistidas en score_card.v3 (la de las pruebas 16, 76 y 111).
create function pg_temp.card_evidencias(p_analisis uuid) returns jsonb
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
-- puntuar(reporte, puntaje) completa una corrida real con score uniforme; el score se vuelve el
-- vigente del reporte (95 acepta: el reporte queda en_revision).
create function pg_temp.puntuar(p_reporte uuid, p_puntaje numeric) returns uuid
language plpgsql as $f$
declare
  v_ana       uuid;
  v_perfil    uuid;
  v_bajo      numeric;
  v_alto      numeric;
  v_banda     public.decision_umbral;
  v_plagio    numeric;
  v_evidencia uuid := gen_random_uuid();
  v_sha       text := encode(extensions.digest(v_evidencia::text, 'sha256'), 'hex');
begin
  insert into public.evidencias (id, reporte_id, tipo, orden, bucket, ruta_storage, mime,
                                 tamano_bytes, sha256_servidor, hash_cliente)
  values (v_evidencia, p_reporte, 'original', 1, 'evidencias-originales',
          '15100000-0000-4000-8000-000000000003/' || p_reporte::text || '/' || v_evidencia::text || '.jpg',
          'image/jpeg', 500000, v_sha, v_sha);
  insert into public.analisis (reporte_id, version, origen_dato)
  values (p_reporte, 1, 'real') returning id into v_ana;
  update public.analisis set estado = 'en_proceso', worker_id = 'w-test-151' where id = v_ana;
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
    (v_ana, v_evidencia, 'ia_generada',  'ia_generada_prob',   0.30, null, p_puntaje, 0.90, 0.2200, 0.25,
       (select id from public.modelos_ia where clave = 'detector-ia-siglip-dinov2'), 'ia'),
    (v_ana, v_evidencia, 'recaptura',    'moire_fft',          0.20, null, p_puntaje, 0.90, 0.1800, 0.20,
       (select id from public.modelos_ia where clave = 'recaptura-fft-gb'), 'moire'),
    (v_ana, v_evidencia, 'hash_cliente', 'hash_coincide',      null, true, p_puntaje, 1.00, 0.0600, 0.10, null, 'hash'),
    (v_ana, v_evidencia, 'duplicado',    'embedding_near_dup', 0.50, null, p_puntaje, 0.90, 0.0780, 0.15,
       (select id from public.modelos_ia where clave = 'embedding-dinov2-base'), 'dup'),
    (v_ana, v_evidencia, 'duplicado',    'phash_dup',          20,   null, p_puntaje, 0.90, 0.0520, 0.10,
       (select id from public.modelos_ia where clave = 'hash-phash-imagehash'), 'phash'),
    (v_ana, v_evidencia, 'gps_hora',     'gps_en_ciudad',      null, true, p_puntaje, 1.00, 0.0385, 0.20, null, 'gps');
  v_banda  := antifraude.banda_score(p_puntaje, v_bajo, v_alto);
  v_plagio := round((100 - p_puntaje) / 100, 4);
  insert into antifraude.scores_evidencia
    (analisis_id, evidencia_id, score_bruto, score, decision_umbral, probabilidad_plagio,
     senales_evaluadas, confianza_media)
  values (v_ana, v_evidencia, p_puntaje, p_puntaje, v_banda, v_plagio, 6, 0.930);
  insert into antifraude.scores
    (analisis_id, reporte_id, perfil_ejecucion_id, score_bruto, score, umbral_bajo, umbral_alto,
     decision_umbral, revision_sugerida, evidencia_determinante_id, probabilidad_plagio,
     agregacion, score_card)
  values (v_ana, p_reporte, v_perfil, p_puntaje, p_puntaje, v_bajo, v_alto, v_banda, false,
          v_evidencia, v_plagio,
          jsonb_build_object('metodo', 'minimo_con_consenso', 'promedio', p_puntaje,
                             'divergencia', 0, 'revision_sugerida', false,
                             'evidencia_determinante_id', v_evidencia::text),
          jsonb_build_object('version', 3, 'score', p_puntaje, 'score_bruto', p_puntaje,
                             'decision_umbral', v_banda, 'perfil_id', v_perfil::text,
                             'calibrado', false, 'umbral_bajo', v_bajo, 'umbral_alto', v_alto,
                             'perfil_clave', (select clave from antifraude.perfiles_ejecucion where id = v_perfil),
                             'probabilidad_plagio', v_plagio, 'probabilidad_fraude', null,
                             'revision_sugerida', false, 'evidencia_determinante_id', v_evidencia,
                             'senales_evaluadas', 6, 'senales_catalogo', 17,
                             'evidencias', pg_temp.card_evidencias(v_ana),
                             'agregacion', jsonb_build_object('metodo', 'minimo_con_consenso',
                               'promedio', p_puntaje, 'divergencia', 0, 'revision_sugerida', false,
                               'evidencia_determinante_id', v_evidencia),
                             'vetos', '[]'::jsonb, 'omitidas', '[]'::jsonb));
  update public.analisis set estado = 'completado' where id = v_ana;
  return v_ana;
end $f$;

-- Ventana: semana ISO del lunes 4 al domingo 10 de marzo de 2024 de Bogota; su periodo anterior
-- va del 26 de febrero al 3 de marzo.
--   a0001 sin score vigente (moto), miercoles 6 18:30
--   a0002 real (carro), sabado 9 07:10, aprobado con C.02
--   a0003 sin score vigente, miercoles 28 de febrero 12:00 (periodo anterior)
--   a0004 sin score vigente (taxi), domingo 10 23:30 (04:30 UTC del lunes 11)
--   a0005 sin score vigente, lunes 11 00:30: fuera de la ventana
do $$
declare v_hoja text := pg_temp.id('hoja');
begin
  perform pg_temp.reporte_en('15100000-0000-4000-8000-0000000a0001', v_hoja, timestamptz '2024-03-06 18:30:00-05', 'moto');
  perform pg_temp.reporte_en('15100000-0000-4000-8000-0000000a0002', v_hoja, timestamptz '2024-03-09 07:10:00-05', 'carro');
  perform pg_temp.reporte_en('15100000-0000-4000-8000-0000000a0003', v_hoja, timestamptz '2024-02-28 12:00:00-05');
  perform pg_temp.reporte_en('15100000-0000-4000-8000-0000000a0004', v_hoja, timestamptz '2024-03-10 23:30:00-05', 'taxi');
  perform pg_temp.reporte_en('15100000-0000-4000-8000-0000000a0005', v_hoja, timestamptz '2024-03-11 00:30:00-05');
  perform pg_temp.puntuar('15100000-0000-4000-8000-0000000a0002', 95);
  insert into public.decisiones (reporte_id, validador_id, accion, score_id, codigo_confirmado, motivo)
  values ('15100000-0000-4000-8000-0000000a0002', '15100000-0000-4000-8000-000000000002', 'aprobar',
          (select r.score_vigente_id from public.reportes r where r.id = '15100000-0000-4000-8000-0000000a0002'),
          'C.02', 'Decision sintetica de la prueba 151.');
end $$;

select is((select count(*)::int from public.reportes
            where autor_id <> '15100000-0000-4000-8000-000000000003' and ciudad_id = '05001'
              and recibido_en >= timestamptz '2024-02-26 00:00:00-05'
              and recibido_en <  timestamptz '2024-03-12 00:00:00-05'), 0,
  'fixture: ningun otro reporte de la ciudad cae en la ventana de la prueba');
select is((select string_agg(estado::text, ',' order by id) from public.reportes
            where autor_id = '15100000-0000-4000-8000-000000000003'),
  'recibido,aprobado,recibido,recibido,recibido', 'fixture: a0002 aprobado y los demas recibidos');

-- =============================================================================
-- 3. Cifras exactas en el agregado y el detalle
-- =============================================================================
do $$
declare
  v_val text := '15100000-0000-4000-8000-000000000002';
  v_hoja text := pg_temp.id('hoja');
  v_comuna text := pg_temp.id('comuna');
begin
  perform pg_temp.guardar('m3_real', v_val, pg_temp.sql_rpc('mapa_territorial_reportes', 3, v_comuna, '2024-03-04', '2024-03-10', '{real}'));
  perform pg_temp.guardar('d_real', v_val, format('select public.detalle_territorial_reportes(p_territorio_id => %L, '
    'p_desde => %L::date, p_hasta => %L::date, p_origenes => %L::text[])::text', v_hoja, '2024-03-04', '2024-03-10', '{real}'));
  perform pg_temp.guardar('m1', v_val, pg_temp.sql_rpc('mapa_territorial_reportes', 1, null, '2024-03-04', '2024-03-10', '{sin_origen,real}'));
  perform pg_temp.guardar('m2', v_val, pg_temp.sql_rpc('mapa_territorial_reportes', 2, null, '2024-03-04', '2024-03-10', '{sin_origen,real}'));
  perform pg_temp.guardar('m3', v_val, pg_temp.sql_rpc('mapa_territorial_reportes', 3, v_comuna, '2024-03-04', '2024-03-10', '{sin_origen,real}'));
  perform pg_temp.guardar('r1', v_val, pg_temp.sql_rpc('resumen_territorial_reportes', 1, null, '2024-03-04', '2024-03-10', '{sin_origen,real}'));
  perform pg_temp.guardar('r2', v_val, pg_temp.sql_rpc('resumen_territorial_reportes', 2, null, '2024-03-04', '2024-03-10', '{sin_origen,real}'));
  perform pg_temp.guardar('r3', '15100000-0000-4000-8000-000000000001', pg_temp.sql_rpc('resumen_territorial_reportes', 3, v_comuna, '2024-03-04', '2024-03-10', '{sin_origen,real}'));
  perform pg_temp.guardar('r3_real', v_val, pg_temp.sql_rpc('resumen_territorial_reportes', 3, v_comuna, '2024-03-04', '2024-03-10', '{real}'));
  perform pg_temp.guardar('r3_vacio', v_val, pg_temp.sql_rpc('resumen_territorial_reportes', 3, v_comuna, '2023-03-04', '2023-03-10', null));
end $$;

select is((select (e ->> 'n') || ':' || (e ->> 'suprimido')
             from jsonb_array_elements(pg_temp.j('m3_real') -> 'territorios') e where e ->> 'id' = pg_temp.id('hoja')),
  '1:false', 'un barrio con un solo reporte real sale publicado con n = 1');
select is((pg_temp.j('m3_real') -> 'meta' ->> 'k_minimo') || ':' || (pg_temp.j('m3_real') -> 'meta' ->> 'territorios_suprimidos')
          || ':' || (pg_temp.j('m3_real') -> 'meta' -> 'reportes_alcance' ->> 'n'),
  '1:0:1', 'el agregado declara k = 1, ningun territorio suprimido y el alcance con su cifra exacta');
select is((pg_temp.j('d_real') ->> 'suprimido') || ':' || (pg_temp.j('d_real') ->> 'n') || ':'
          || (pg_temp.j('d_real') -> 'meta' ->> 'k_minimo'),
  'false:1:1', 'el detalle del barrio con un reporte se publica con k = 1');
select is((select string_agg((e ->> 'clave') || '=' || (e ->> 'n'), ',' order by o)
             from jsonb_array_elements(pg_temp.j('d_real') -> 'por_codigo') with ordinality as x(e, o)
            where (e ->> 'n')::int > 0), 'C.02=1', 'y su particion por codigo es exacta');
select ok(pg_temp.j('d_real') ->> 'mediana_horas_decision' is not null,
  'con un solo decidido el detalle publica la mediana de horas a la decision');

-- =============================================================================
-- 4. Resumen del alcance
-- =============================================================================
select is(pg_temp.j('r3') ->> 'version', '1', 'la administracion recibe el resumen');
select is((select string_agg(k, ',' order by k collate "C") from jsonb_object_keys(pg_temp.j('r3')) k),
  'decision,meta,n,n_anterior,por_codigo,por_dia_hora,por_estado,por_tipo_vehiculo,version',
  'claves exactas del resumen');
select is((select string_agg(k, ',' order by k collate "C") from jsonb_object_keys(pg_temp.j('r3') -> 'meta') k),
  'alcance_id,anterior_desde,anterior_hasta,ciudad_id,desde,filtros,hasta,nivel,origenes,padre_id',
  'claves exactas de meta (sin k: cifras exactas)');
select is(pg_temp.j('r3') -> 'meta',
  jsonb_build_object('ciudad_id', '05001', 'nivel', 3, 'padre_id', pg_temp.id('comuna'), 'alcance_id', pg_temp.id('comuna'),
                     'desde', '2024-03-04', 'hasta', '2024-03-10', 'anterior_desde', '2024-02-26',
                     'anterior_hasta', '2024-03-03', 'origenes', jsonb_build_array('real', 'sin_origen'),
                     'filtros', jsonb_build_object('estados', null, 'codigos', null, 'tipos_vehiculo', null)),
  'meta: alcance del padre, periodo anterior de siete dias y origenes en orden canonico');
select is((pg_temp.j('r3') ->> 'n') || ':' || (pg_temp.j('r3') ->> 'n_anterior'), '3:1',
  'tres reportes en la semana (el del lunes 11 queda fuera) y uno en el periodo anterior');
select is(pg_temp.filas('r3', 'por_codigo', array['codigo', 'n', 'n_anterior']), 'sin_clasificar:2:1,C.02:1:0',
  'codigos vigentes con su periodo anterior, ordenados por n y luego por n_anterior');
select is(pg_temp.filas('r3', 'por_estado', array['estado', 'n']),
  'recibido:2,en_analisis:0,error_analisis:0,descartado:0,en_revision:0,aprobado:1,rechazado:0,devuelto:0,duplicado:0',
  'los nueve estados en el orden del enum');
select is(pg_temp.filas('r3', 'por_tipo_vehiculo', array['tipo', 'n']),
  'carro:1,moto:1,taxi:1,bus:0,camion:0,bicicleta:0,otro:0,no_declarado:0',
  'los ocho tipos de vehiculo con no_declarado al final');
select is((select count(*)::int || ':' || sum((e ->> 'n')::int)
             from jsonb_array_elements(pg_temp.j('r3') -> 'por_dia_hora') e), '168:3',
  '168 celdas de dia x hora que suman n');
select is((select string_agg((e ->> 'dia') || '-' || (e ->> 'hora') || '=' || (e ->> 'n'), ',' order by o)
             from jsonb_array_elements(pg_temp.j('r3') -> 'por_dia_hora') with ordinality as x(e, o)
            where (e ->> 'n')::int > 0), '3-18=1,6-7=1,7-23=1',
  'dia ISO y hora de Bogota: miercoles 18 h, sabado 7 h y domingo 23 h (04:30 UTC del lunes)');
select is((select string_agg((e ->> 'dia') || '-' || (e ->> 'hora'), ',' order by o)
             from jsonb_array_elements(pg_temp.j('r3') -> 'por_dia_hora') with ordinality as x(e, o)
            where o in (1, 24, 25, 168)), '1-0,1-23,2-0,7-23', 'celdas en orden de dia y hora');
select is((pg_temp.j('r3') -> 'decision' ->> 'decididos') || ':' || (pg_temp.j('r3') -> 'decision' ->> 'aprobados')
          || ':' || (pg_temp.j('r3') -> 'decision' ->> 'rechazados'), '1:1:0', 'un decidido, aprobado');
select ok((pg_temp.j('r3') -> 'decision' ->> 'mediana_horas')::numeric > 0
          and (pg_temp.j('r3') -> 'decision' ->> 'mediana_horas') = (pg_temp.j('r3') -> 'decision' ->> 'p90_horas'),
  'con un solo decidido la mediana y el p90 coinciden y son positivos');
select is(pg_temp.j('r3_vacio') -> 'decision',
  '{"decididos":0,"aprobados":0,"rechazados":0,"mediana_horas":null,"p90_horas":null}'::jsonb,
  'sin decididos la mediana y el p90 son null');
select is((pg_temp.j('r3_vacio') ->> 'n') || ':' || jsonb_array_length(pg_temp.j('r3_vacio') -> 'por_codigo')
          || ':' || (pg_temp.j('r3_vacio') -> 'meta' -> 'origenes')::text, '0:0:["real"]',
  'periodo vacio: n = 0, sin codigos y origenes por defecto real');
select is((pg_temp.j('r3_real') ->> 'n') || ':' || pg_temp.filas('r3_real', 'por_codigo', array['codigo', 'n']), '1:C.02:1',
  'el resumen respeta los origenes: solo el reporte real');

-- Cruce con el agregado del mismo alcance y corte
select is((pg_temp.j('r3') ->> 'n') || ':' || (pg_temp.j('r3') ->> 'n_anterior'),
          (pg_temp.j('m3') -> 'meta' -> 'reportes_alcance' ->> 'n') || ':' || (pg_temp.j('m3') -> 'meta' -> 'reportes_alcance_anterior' ->> 'n'),
  'nivel 3: n y n_anterior son los del alcance en el agregado');
select is((pg_temp.j('r2') ->> 'n') || ':' || (pg_temp.j('r2') ->> 'n_anterior') || ':' || (pg_temp.j('r2') -> 'meta' ->> 'alcance_id'),
          (pg_temp.j('m2') -> 'meta' -> 'reportes_alcance' ->> 'n') || ':' || (pg_temp.j('m2') -> 'meta' -> 'reportes_alcance_anterior' ->> 'n')
          || ':' || (pg_temp.j('m2') -> 'meta' ->> 'alcance_id'),
  'nivel 2 sin padre: el alcance es el municipio de la ciudad, como en el agregado');
select is((pg_temp.j('r1') ->> 'n') || ':' || coalesce(pg_temp.j('r1') -> 'meta' ->> 'alcance_id', 'null'),
          (pg_temp.j('m1') -> 'meta' -> 'reportes_dentro' ->> 'n') || ':null',
  'nivel 1 sin padre: todo lo mapeado (reportes_dentro) y sin alcance_id');
select is(pg_temp.j('r1') ->> 'n', '3', 'y con estas fixtures son los tres de la semana');

-- =============================================================================
-- 5. Autorizacion y validacion
-- =============================================================================
create function pg_temp.resumen_como(p_rol text, p_sub text, p_anonimo boolean, p_sql text) returns text
language sql as $f$
  select pg_temp.como(p_rol, case when p_sub is null then null else pg_temp.claims(p_sub, p_anonimo) end, p_sql)
$f$;
select matches(pg_temp.resumen_como('authenticated', '15100000-0000-4000-8000-000000000003', false,
  pg_temp.sql_rpc('resumen_territorial_reportes', 2, null, '2024-03-04', '2024-03-10')),
  '^ERROR 42501: mapa_territorial_no_autorizado', 'el ciudadano no recibe el resumen');
select matches(pg_temp.resumen_como('authenticated', '15100000-0000-4000-8000-000000000004', true,
  pg_temp.sql_rpc('resumen_territorial_reportes', 2, null, '2024-03-04', '2024-03-10')),
  '^ERROR 42501: mapa_territorial_no_autorizado', 'la sesion anonima no recibe el resumen');
select matches(pg_temp.resumen_como('anon', null, false,
  pg_temp.sql_rpc('resumen_territorial_reportes', 2, null, '2024-03-04', '2024-03-10')),
  '^ERROR 42501: ', 'anon no ejecuta el resumen');

create function pg_temp.resumen_val(p_sql text) returns text
language sql as $f$
  select pg_temp.como('authenticated', pg_temp.claims('15100000-0000-4000-8000-000000000002'), p_sql)
$f$;
select matches(pg_temp.resumen_val($$select public.resumen_territorial_reportes('99999', '2024-03-04', '2024-03-10', 2::smallint)::text$$),
  '^ERROR P0002: ciudad_inexistente', 'ciudad inexistente');
select matches(pg_temp.resumen_val($$select public.resumen_territorial_reportes('05001', '2024-03-04', '2024-03-10', 4::smallint)::text$$),
  '^ERROR 22023: nivel_invalido', 'nivel fuera de 1..3');
select matches(pg_temp.resumen_val($$select public.resumen_territorial_reportes('05001', '2024-03-04', '2024-03-10', 3::smallint, 'M05001-CZZZ')::text$$),
  '^ERROR P0002: territorio_inexistente', 'padre inexistente');
select matches(pg_temp.resumen_val(format($$select public.resumen_territorial_reportes('05001', '2024-03-04', '2024-03-10', 2::smallint, %L)::text$$, pg_temp.id('comuna'))),
  '^ERROR 22023: padre_no_corresponde', 'un padre que no esta por encima del nivel');
select matches(pg_temp.resumen_val($$select public.resumen_territorial_reportes('05001', '2024-03-10', '2024-03-04', 2::smallint)::text$$),
  '^ERROR 22023: rango_fechas_invalido', 'rango de fechas invertido');
select matches(pg_temp.resumen_val($$select public.resumen_territorial_reportes('05001', '2024-03-04', '2024-03-10', 2::smallint, p_origenes => '{real,real}')::text$$),
  '^ERROR 22023: origen_invalido', 'origenes repetidos');
select matches(pg_temp.resumen_val($$select public.resumen_territorial_reportes('05001', '2024-03-04', '2024-03-10', 2::smallint, p_codigos => '{C2}')::text$$),
  '^ERROR 22023: codigo_invalido', 'codigo con formato invalido');
select is(pg_temp.resumen_val($$select (public.resumen_territorial_reportes('05001', '2024-03-04', '2024-03-10', 2::smallint,
            p_origenes => '{real,sin_origen}', p_estados => '{aprobado}', p_tipos_vehiculo => '{carro}') ->> 'n')$$),
  '1', 'los filtros de estado y tipo de vehiculo se aplican');

select * from finish();
rollback;

-- =============================================================================
-- QTPillo · test 131 · metricas de la retroalimentacion del equipo
-- Cubre RB-16 (sdd/reto1-expediente-validador/spec; DA-12, DA-67, DA-79, DA-84) · valida lote 131
-- Garantia: metricas_retroalimentacion(origen, desde, hasta, ciudad) es SECURITY DEFINER, STABLE,
-- con search_path vacio, una sola firma y EXECUTE solo para authenticated. Rechaza con los
-- errores y el orden de metricas_guardas: 42501 metricas_no_autorizadas fuera de validacion y
-- administracion con cuenta (ciudadano, sesion anonima, sin sesion; aun con parametros
-- invalidos), P0001 origen_invalido, rango_fechas_invalido y ciudad_invalida. El universo son
-- los reportes recibidos en los dias de Bogota del rango (extremos incluidos), de la ciudad si se
-- filtra, cuyo score vigente sale de un analisis del origen pedido: real y simulado no se
-- mezclan y los reportes sin score vigente solo cuentan en universo.sin_origen. Cuenta solo las
-- retroalimentaciones vigentes (no reemplazadas) de todo el equipo: por campo y fuente n,
-- correctos, incorrectos, parciales y no_evaluables; cobertura sobre los reportes con decision
-- humana, total y por campo; auditoria de los descartes de la IA por los veredictos sobre su
-- evaluacion de autenticidad; y acuerdo entre personas por campo (objetivos con dos o mas
-- personas, pares y pares que coinciden). La salida solo tiene conteos y enums: ningun uuid,
-- placa, comentario ni identificador de persona.
-- En el arnes pg_jsonschema es un stub: la validacion de la salida contra
-- metricas_retroalimentacion.v1 se omite con skip y corre en Supabase con la copia literal.
-- =============================================================================
begin;
select plan(50);

-- Preparacion exclusiva de pruebas: membresias para ejecutar como los roles de conexion y un
-- limite de ingesta holgado (los reportes se insertan directamente); se revierten con el
-- ROLLBACK final.
grant qtpillo_worker, qtpillo_api to postgres;
update public.configuraciones set vigente_hasta = now()
 where clave = 'limites_ingesta' and vigente_hasta is null;
insert into public.configuraciones (clave, version, valor, descripcion)
select 'limites_ingesta', max(version) + 1,
       '{"version":1,"ventana_minutos":60,"max_por_autor":1000,"max_por_dispositivo":1000}',
       'limite de prueba 116'
  from public.configuraciones where clave = 'limites_ingesta';

-- 1 ciudadano autor · 2 validador · 3 administrador · 4 ciudadano con sesion anonima ·
-- 7 y 8 otros validadores
insert into auth.users (instance_id, id, aud, role, email, created_at, updated_at, is_anonymous)
select '00000000-0000-0000-0000-000000000000', ('11600000-0000-4000-8000-00000000000' || n)::uuid,
       'authenticated', 'authenticated', case when n = 4 then null else 'u' || n || '@t116.test' end,
       now(), now(), n = 4
  from unnest(array[1, 2, 3, 4, 7, 8]) as n
on conflict (id) do nothing;
update public.perfiles set rol = 'validador'
 where id in ('11600000-0000-4000-8000-000000000002', '11600000-0000-4000-8000-000000000007',
              '11600000-0000-4000-8000-000000000008');
update public.perfiles set rol = 'administrador' where id = '11600000-0000-4000-8000-000000000003';

-- Dos ciudades de prueba (codigos DANE que no existen) inactivas: la geocerca no las asigna.
insert into public.ciudades (codigo_dane, nombre, departamento, centro, activa)
values ('98116', 'Ciudad de prueba 116', 'Prueba',
        extensions.st_setsrid(extensions.st_makepoint(-75.58, 6.24), 4326)::extensions.geography, false),
       ('98117', 'Otra ciudad de prueba 116', 'Prueba',
        extensions.st_setsrid(extensions.st_makepoint(-75.60, 6.26), 4326)::extensions.geography, false)
on conflict (codigo_dane) do nothing;

create temp table t116 (clave text primary key, valor text);

-- como(rol, sub, sql, anonimo) ejecuta sql con ese rol y esos claims; devuelve el texto o
-- 'ERROR <sqlstate>: <mensaje>'.
create function pg_temp.como(p_rol text, p_sub text, p_sql text, p_anonimo boolean default false)
returns text language plpgsql as $f$
declare v text;
begin
  begin
    perform set_config('request.jwt.claims',
      case when p_sub is null then ''
           else json_build_object('sub', p_sub, 'role', 'authenticated', 'is_anonymous', p_anonimo)::text end,
      true);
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
-- u(n): la persona n · x(sufijo): un id de la prueba.
create function pg_temp.u(p_n integer) returns text
language sql immutable as $f$ select '11600000-0000-4000-8000-00000000000' || p_n $f$;
create function pg_temp.x(p_sufijo text) returns text
language sql immutable as $f$ select '11600000-0000-4000-8000-0000000000' || p_sufijo $f$;
-- sol(...) arma retroalimentacion_solicitud.v1.
create function pg_temp.sol(
  p_reporte text, p_campo text, p_tipo text, p_objetivo text, p_veredicto text,
  p_valor jsonb default null, p_clave text default null, p_evidencia text default null,
  p_comentario text default null, p_reemplaza text default null)
returns jsonb language sql immutable as $f$
  select jsonb_build_object('version', 1, 'reporte_id', p_reporte, 'campo', p_campo,
                            'objetivo_tipo', p_tipo, 'objetivo_id', p_objetivo,
                            'objetivo_clave', p_clave, 'objetivo_evidencia_id', p_evidencia,
                            'veredicto', p_veredicto, 'valor_corregido', p_valor,
                            'comentario', p_comentario, 'reemplaza_id', p_reemplaza)
$f$;
-- retro(persona, solicitud, anonimo): registrar_retroalimentacion como esa persona.
create function pg_temp.retro(p_n integer, p_sol jsonb, p_anonimo boolean default false)
returns text language sql as $f$
  select pg_temp.como('authenticated', pg_temp.u(p_n),
                      format('select public.registrar_retroalimentacion(%L::jsonb)::text', p_sol), p_anonimo)
$f$;
-- guardar(clave, texto) guarda una respuesta y la devuelve; j(clave) la lee como jsonb (null si
-- fue un error); id(clave) es el id de la retroalimentacion guardada.
create function pg_temp.guardar(p_clave text, p_valor text) returns text
language sql as $f$
  insert into t116 (clave, valor) values (p_clave, p_valor)
  on conflict (clave) do update set valor = excluded.valor
  returning valor;
$f$;
create function pg_temp.j(p_clave text) returns jsonb
language plpgsql as $f$
declare v text;
begin
  select t.valor into v from t116 t where t.clave = p_clave;
  return v::jsonb;
exception when others then
  return null;
end $f$;
create function pg_temp.id(p_clave text) returns text
language sql as $f$ select pg_temp.j(p_clave) ->> 'id' $f$;
create function pg_temp.v(p_clave text) returns text
language sql as $f$ select t.valor from t116 t where t.clave = p_clave $f$;
-- evidencia(reporte, tipo): la original o la redactada del reporte (la crea la primera vez).
create function pg_temp.evidencia(p_reporte text, p_tipo public.tipo_evidencia default 'original')
returns uuid language plpgsql as $f$
declare
  v_id  uuid;
  v_sha text;
  v_ori uuid;
begin
  select e.id into v_id from public.evidencias e
   where e.reporte_id = p_reporte::uuid and e.tipo = p_tipo and e.orden = 1;
  if v_id is not null then
    return v_id;
  end if;
  v_id  := gen_random_uuid();
  v_sha := encode(extensions.digest(v_id::text, 'sha256'), 'hex');
  if p_tipo = 'original' then
    insert into public.evidencias (id, reporte_id, tipo, orden, bucket, ruta_storage, mime,
                                   tamano_bytes, sha256_servidor, hash_cliente)
    select v_id, r.id, 'original', 1, 'evidencias-originales',
           r.autor_id::text || '/' || r.id::text || '/' || v_id::text || '.jpg',
           'image/jpeg', 500000, v_sha, v_sha
      from public.reportes r where r.id = p_reporte::uuid;
  else
    v_ori := pg_temp.evidencia(p_reporte);
    insert into public.evidencias (id, reporte_id, tipo, orden, bucket, ruta_storage, mime,
                                   tamano_bytes, sha256_servidor, derivada_de, modelo_id,
                                   regiones_redactadas, ancho_px, alto_px, integridad_verificada_en)
    select v_id, r.id, 'redactada', 1, 'evidencias-derivadas',
           r.autor_id::text || '/' || r.id::text || '/' || v_id::text || '_redactada.jpg',
           'image/jpeg', 500, v_sha, v_ori,
           (select m.id from public.modelos_ia m where m.clave = 'redaccion-egoblur-gen2'),
           '[{"tipo":"rostro","bbox":[0.05,0.05,0.2,0.25]}]'::jsonb, 100, 100, now()
      from public.reportes r where r.id = p_reporte::uuid;
  end if;
  return v_id;
end $f$;
-- Proyeccion de las mediciones persistidas en score_card.v3.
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
-- puntuar(reporte, puntaje, completar, real): corrida real (o simulada) tomada por el worker con seis senales
-- evaluadas con el mismo puntaje, score por evidencia y score oficial con el perfil vigente y
-- sus umbrales. Con completar, la corrida termina y la base lleva el reporte a en_revision o a
-- descartado segun la banda; sin completar, el reporte queda en_analisis.
create function pg_temp.puntuar(p_reporte text, p_puntaje numeric, p_completar boolean default true,
                                p_real boolean default true)
returns uuid language plpgsql as $f$
declare
  v_ana       uuid;
  v_perfil    uuid;
  v_bajo      numeric;
  v_alto      numeric;
  v_banda     public.decision_umbral;
  v_plagio    numeric := round((100 - p_puntaje) / 100, 4);
  v_evidencia uuid := pg_temp.evidencia(p_reporte);
begin
  insert into public.analisis (reporte_id, version) values (p_reporte::uuid, 1)
  returning id into v_ana;
  update public.analisis a
     set estado = 'en_proceso', worker_id = 'w-test-116',
         pipeline_version = (select c.valor ->> 'version' from antifraude.perfiles_ejecucion p
                               join public.configuraciones c on c.id = p.configuracion_pipeline_id
                              where p.id = a.perfil_ejecucion_id)
   where a.id = v_ana;
  if p_real then
    update public.analisis set origen_dato = 'real' where id = v_ana and origen_dato = 'simulado';
  end if;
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
  v_banda := antifraude.banda_score(p_puntaje, v_bajo, v_alto);
  insert into antifraude.scores_evidencia
    (analisis_id, evidencia_id, score_bruto, score, decision_umbral, probabilidad_plagio,
     senales_evaluadas, confianza_media, vetos_aplicados)
  values (v_ana, v_evidencia, p_puntaje, p_puntaje, v_banda, v_plagio, 6, 0.930, '[]');
  insert into antifraude.scores
    (analisis_id, reporte_id, perfil_ejecucion_id, score_bruto, score, umbral_bajo, umbral_alto,
     decision_umbral, revision_sugerida, evidencia_determinante_id, probabilidad_plagio,
     vetos_aplicados, calculado_en, agregacion, score_card)
  values (v_ana, p_reporte::uuid, v_perfil, p_puntaje, p_puntaje, v_bajo, v_alto, v_banda, false,
          v_evidencia, v_plagio, '[]', now() - interval '1 hour',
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
  if p_completar then
    update public.analisis set estado = 'completado' where id = v_ana;
  end if;
  return v_ana;
end $f$;
-- vehiculo(id, reporte, objetivo, tipo, placa, color, marca): ficha del analisis con la lectura
-- del OCR.
create function pg_temp.vehiculo(p_id text, p_reporte text, p_objetivo boolean, p_tipo public.tipo_vehiculo,
                                 p_placa text default null, p_color text default null, p_marca text default null)
returns void language sql as $f$
  insert into public.vehiculos_reporte (id, reporte_id, evidencia_id, es_objetivo, bbox, tipo_vehiculo, placa,
                                        placa_confianza, placa_legible, intento_estado, modelo_ocr_id, color, marca)
  values (p_id::uuid, p_reporte::uuid, pg_temp.evidencia(p_reporte), p_objetivo, '[0.1,0.1,0.5,0.5]'::jsonb,
          p_tipo, p_placa, case when p_placa is not null then 0.91 end, p_placa is not null,
          case when p_placa is not null then 'obtenida' else 'sin_resultado' end,
          (select m.id from public.modelos_ia m where m.clave = 'ocr-plate-recognizer'), p_color, p_marca);
$f$;
-- clasificar(id, analisis, fuente, codigo, literal): propuesta de una corrida; la humana la firma
-- el validador 2.
create function pg_temp.clasificar(p_id text, p_ana uuid, p_fuente public.fuente_clasificacion,
                                   p_codigo text, p_literal text default null)
returns void language sql as $f$
  insert into public.clasificaciones (id, analisis_id, reporte_id, fuente, codigo_infraccion, literal, confianza,
                                      razonamiento, esquema_valido, modelo_id, prompt_version, guardrails, detalle,
                                      creado_por)
  select p_id::uuid, a.id, a.reporte_id, p_fuente, p_codigo, p_literal,
         case when p_fuente = 'humano' then 1 else 0.9 end,
         'Razonamiento centinela de la prueba 116', true,
         (select m.id from public.modelos_ia m
           where m.clave = case p_fuente when 'vlm' then 'vlm-innti-dev' when 'motor_reglas' then 'motor-reglas-pico-placa' end),
         case when p_fuente = 'vlm' then 'clasificacion.v1' end, '{}'::jsonb,
         case when p_fuente = 'motor_reglas' then '{"regla_verificada":false,"aplica":true}'::jsonb
              else '{}'::jsonb end,
         case when p_fuente = 'humano' then pg_temp.u(2)::uuid end
    from public.analisis a where a.id = p_ana;
$f$;
-- reporte(id, ciudad, recibido, tipo declarado): reporte del ciudadano 1, insertado como postgres,
-- con la ciudad y el instante de recepcion de la prueba.
create function pg_temp.reporte(p_id text, p_ciudad text, p_recibido timestamptz,
                                p_tipo public.tipo_vehiculo default null)
returns void language plpgsql as $f$
begin
  insert into public.reportes (id, autor_id, ubicacion, aviso_legal_id, consentimiento_hash, tipo_vehiculo_declarado)
  values (p_id::uuid, pg_temp.u(1)::uuid,
          extensions.st_setsrid(extensions.st_makepoint(-75.5812, 6.2442), 4326)::extensions.geography,
          (select id from public.avisos_legales where vigente_hasta is null),
          (select sha256 from public.avisos_legales where vigente_hasta is null), p_tipo);
  update public.reportes set recibido_en = p_recibido, ciudad_id = p_ciudad where id = p_id::uuid;
end $f$;
-- metricas(origen, desde, hasta, ciudad) arma la llamada como texto SQL.
create function pg_temp.metricas(p_origen text, p_desde text, p_hasta text, p_ciudad text default null)
returns text language sql immutable as $f$
  select format('select public.metricas_retroalimentacion(%s, %s, %s, %s)::text',
                coalesce(quote_literal(p_origen) || '::public.origen_dato', 'null::public.origen_dato'),
                coalesce(quote_literal(p_desde) || '::date', 'null::date'),
                coalesce(quote_literal(p_hasta) || '::date', 'null::date'),
                coalesce(quote_literal(p_ciudad), 'null::text'))
$f$;
-- norm(salida): la salida sin generado_en y con sus listas ordenadas por campo y fuente, para
-- comparar sin depender del orden de los arreglos.
create function pg_temp.norm(p jsonb) returns jsonb
language sql immutable as $f$
  select (p - 'generado_en')
         || jsonb_build_object(
              'por_campo', coalesce((select jsonb_agg(e order by e ->> 'campo', e ->> 'fuente')
                                       from jsonb_array_elements(p -> 'por_campo') as e), '[]'::jsonb),
              'acuerdo', coalesce((select jsonb_agg(e order by e ->> 'campo')
                                     from jsonb_array_elements(p -> 'acuerdo') as e), '[]'::jsonb),
              'cobertura', (p -> 'cobertura') || jsonb_build_object('por_campo',
                coalesce((select jsonb_agg(e order by e ->> 'campo')
                            from jsonb_array_elements(p -> 'cobertura' -> 'por_campo') as e), '[]'::jsonb)))
$f$;
-- fila_campo(campo, fuente, n, c, i, p, ne): una fila de por_campo.
create function pg_temp.fc(p_campo text, p_fuente text, p_n integer, p_c integer, p_i integer,
                           p_p integer, p_ne integer)
returns jsonb language sql immutable as $f$
  select jsonb_build_object('campo', p_campo, 'fuente', p_fuente, 'n', p_n, 'correctos', p_c,
                            'incorrectos', p_i, 'parciales', p_p, 'no_evaluables', p_ne)
$f$;
-- decidir(reporte, accion, codigo, literal): decision del validador 2.
create function pg_temp.decidir(p_reporte text, p_accion public.accion_decision, p_codigo text default null,
                                p_literal text default null)
returns void language sql as $f$
  insert into public.decisiones (reporte_id, validador_id, accion, score_id, codigo_confirmado,
                                 literal_confirmado, categoria_motivo, motivo, via)
  select r.id, pg_temp.u(2)::uuid, p_accion, r.score_vigente_id, p_codigo, p_literal,
         case when p_accion = 'rechazar' then 'evidencia_insuficiente'::public.categoria_motivo end,
         'Motivo centinela de la prueba 116.', 'backoffice'
    from public.reportes r where r.id = p_reporte::uuid;
$f$;

-- =============================================================================
-- Fixtures: semana del lunes 3 al domingo 9 de marzo de 2025 (Bogota), ciudad 98116
-- =============================================================================
-- a1 real 80 · aprobado; placa del objetivo b1: validadores 2 y 7 incorrecto, 8 correcto;
--    infraccion c1 (VLM C.02 a) correcto; tipo declarado carro incorrecto
-- a2 real 80 · en revision; placa b2 correcto reemplazada por parcial (validador 2); infraccion
--    c2 (pico y placa C.14) incorrecto
-- a3 real 20 · descartado por la IA; autenticidad: 2 incorrecto, 7 correcto; senal no_evaluable
-- a4 real 80 · aprobado sin retroalimentacion
-- a5 simulado 80 · placa correcto · a6 real en 98117 · placa correcto
-- a7 real recibido el domingo 2 a las 23:59:59 (fuera del rango) · placa correcto
-- a8 en 98116 sin score vigente · a9 real el domingo 9 a las 23:59:59 · otro no_evaluable
select pg_temp.reporte(pg_temp.x(v.id), v.ciudad, v.recibido::timestamptz, v.tipo::public.tipo_vehiculo)
  from (values
    ('a1', '98116', '2025-03-03 08:00:00-05', 'carro'),
    ('a2', '98116', '2025-03-04 09:00:00-05', null),
    ('a3', '98116', '2025-03-05 10:00:00-05', null),
    ('a4', '98116', '2025-03-06 11:00:00-05', null),
    ('a5', '98116', '2025-03-07 12:00:00-05', null),
    ('a6', '98117', '2025-03-07 13:00:00-05', null),
    ('a7', '98116', '2025-03-02 23:59:59-05', null),
    ('a8', '98116', '2025-03-08 14:00:00-05', null),
    ('a9', '98116', '2025-03-09 23:59:59-05', null)) as v(id, ciudad, recibido, tipo);
select pg_temp.guardar('an' || v.id, pg_temp.puntuar(pg_temp.x('a' || v.id), v.puntaje, true, v.real)::text)
  from (values ('1', 80, true), ('2', 80, true), ('3', 20, true), ('4', 80, true), ('5', 80, false),
               ('6', 80, true), ('7', 80, true), ('9', 80, true)) as v(id, puntaje, real);
select pg_temp.vehiculo(pg_temp.x('b' || v.id), pg_temp.x('a' || v.id), true, 'carro', v.placa)
  from (values ('1', 'ABC123'), ('2', 'DEF456'), ('5', 'GHI789'), ('6', 'JKL012'), ('7', 'MNO345')) as v(id, placa);
select pg_temp.clasificar(pg_temp.x('c1'), pg_temp.v('an1')::uuid, 'vlm', 'C.02', 'a');
select pg_temp.clasificar(pg_temp.x('c2'), pg_temp.v('an2')::uuid, 'motor_reglas', 'C.14');

select is((select array_agg(r.id::text || ':' || r.estado order by r.id) from public.reportes r
            where r.id::text like '11600000-%'),
          array[pg_temp.x('a1') || ':en_revision', pg_temp.x('a2') || ':en_revision',
                pg_temp.x('a3') || ':descartado', pg_temp.x('a4') || ':en_revision',
                pg_temp.x('a5') || ':en_revision', pg_temp.x('a6') || ':en_revision',
                pg_temp.x('a7') || ':en_revision', pg_temp.x('a8') || ':recibido',
                pg_temp.x('a9') || ':en_revision'],
          'fixture: los nueve reportes en el estado de la prueba');

select pg_temp.guardar(v.clave, pg_temp.retro(v.persona, v.sol))
  from (values
    ('r01', 2, pg_temp.sol(pg_temp.x('a1'), 'placa', 'vehiculo', pg_temp.x('b1'), 'incorrecto', '{"placa": "ABC12D"}',
                           null, null, 'Comentario centinela de la prueba 116.')),
    ('r02', 7, pg_temp.sol(pg_temp.x('a1'), 'placa', 'vehiculo', pg_temp.x('b1'), 'incorrecto', '{"placa": "ABC12E"}')),
    ('r03', 8, pg_temp.sol(pg_temp.x('a1'), 'placa', 'vehiculo', pg_temp.x('b1'), 'correcto')),
    ('r04', 2, pg_temp.sol(pg_temp.x('a1'), 'infraccion', 'clasificacion', pg_temp.x('c1'), 'correcto')),
    ('r05', 2, pg_temp.sol(pg_temp.x('a1'), 'tipo_vehiculo', 'reporte', null, 'incorrecto', '{"tipo": "moto"}',
                           'declarado')),
    ('r06', 2, pg_temp.sol(pg_temp.x('a2'), 'placa', 'vehiculo', pg_temp.x('b2'), 'correcto')),
    ('r08', 2, pg_temp.sol(pg_temp.x('a2'), 'infraccion', 'clasificacion', pg_temp.x('c2'), 'incorrecto',
                           '{"codigo": "C.03", "literal": null}')),
    ('r09', 2, pg_temp.sol(pg_temp.x('a3'), 'evaluacion_autenticidad', 'score',
                           (select score_vigente_id::text from public.reportes where id = pg_temp.x('a3')::uuid),
                           'incorrecto', '{"autenticidad": "autentica"}')),
    ('r10', 7, pg_temp.sol(pg_temp.x('a3'), 'evaluacion_autenticidad', 'score',
                           (select score_vigente_id::text from public.reportes where id = pg_temp.x('a3')::uuid),
                           'correcto')),
    ('r11', 2, pg_temp.sol(pg_temp.x('a3'), 'senal', 'senal',
                           (select score_vigente_id::text from public.reportes where id = pg_temp.x('a3')::uuid),
                           'no_evaluable', null, 'moire_fft', pg_temp.evidencia(pg_temp.x('a3'))::text)),
    ('r12', 2, pg_temp.sol(pg_temp.x('a5'), 'placa', 'vehiculo', pg_temp.x('b5'), 'correcto')),
    ('r13', 2, pg_temp.sol(pg_temp.x('a6'), 'placa', 'vehiculo', pg_temp.x('b6'), 'correcto')),
    ('r14', 2, pg_temp.sol(pg_temp.x('a7'), 'placa', 'vehiculo', pg_temp.x('b7'), 'correcto')),
    ('r15', 2, pg_temp.sol(pg_temp.x('a9'), 'otro', 'reporte', null, 'no_evaluable', null, null, null,
                           'Nota centinela de la prueba 116.'))
  ) as v(clave, persona, sol);
select pg_temp.guardar('r07', pg_temp.retro(2, pg_temp.sol(pg_temp.x('a2'), 'placa', 'vehiculo', pg_temp.x('b2'),
                                            'parcial', '{"placa": "DEF45A"}', null, null, null, pg_temp.id('r06'))));
select is((select count(*)::int from t116 where clave ~ '^r[0-9]+$' and valor !~ '^\{'), 0,
          'fixture: las quince retroalimentaciones se registran');
select pg_temp.decidir(pg_temp.x('a1'), 'aprobar', 'C.02', 'a');
select pg_temp.decidir(pg_temp.x('a4'), 'aprobar', 'C.02', 'a');

-- =============================================================================
-- 1. Estructura y EXECUTE
-- =============================================================================
-- RB-16
select is(
  (select array_agg(p.prosecdef::text || ':' || p.provolatile::text || ':' || (p.proconfig = array['search_path=""'])::text
                    || ':' || (obj_description(p.oid, 'pg_proc') is not null)::text)
     from pg_proc p join pg_namespace n on n.oid = p.pronamespace
    where n.nspname = 'public' and p.proname = 'metricas_retroalimentacion'),
  array['true:s:true:true'],
  'metricas_retroalimentacion: una sola firma, SECURITY DEFINER, STABLE, search_path vacio y comentario');
select is(
  (select coalesce(array_agg(r order by r), '{}')
     from unnest(array['anon', 'authenticated', 'service_role', 'qtpillo_api', 'qtpillo_worker',
                       'qtpillo_simulador']) as r
    where has_function_privilege(r, 'public.metricas_retroalimentacion(public.origen_dato,date,date,text)', 'EXECUTE')),
  array['authenticated'], 'EXECUTE de metricas_retroalimentacion solo para authenticated');
select ok(not exists (
  select 1 from pg_proc p
   cross join lateral aclexplode(coalesce(p.proacl, acldefault('f', p.proowner))) as a
   where p.oid = 'public.metricas_retroalimentacion(public.origen_dato,date,date,text)'::regprocedure
     and a.grantee = 0 and a.privilege_type = 'EXECUTE'),
  'PUBLIC no conserva EXECUTE sobre metricas_retroalimentacion');
select matches(pg_temp.como(v.rol, null, pg_temp.metricas('real', '2025-03-03', '2025-03-09')), '^ERROR 42501',
               v.rol || ' no ejecuta metricas_retroalimentacion')
  from unnest(array['anon', 'qtpillo_api', 'qtpillo_worker']) as v(rol);

-- =============================================================================
-- 2. Guardas en orden (las de metricas_guardas)
-- =============================================================================
-- RB-16
select matches(pg_temp.como('authenticated', v.sub, v.sql, v.anonimo), v.error, v.descripcion)
  from (values
    (pg_temp.u(1), false, pg_temp.metricas('real', '2025-03-03', '2025-03-09', '98116'),
     '^ERROR 42501: metricas_no_autorizadas:', 'un ciudadano recibe 42501 metricas_no_autorizadas'),
    (pg_temp.u(1), false, pg_temp.metricas(null, '2025-03-09', '2025-03-03', 'Medellin'),
     '^ERROR 42501: metricas_no_autorizadas:', 'el rol se comprueba antes que cualquier parametro invalido'),
    (pg_temp.u(4), true, pg_temp.metricas('real', '2025-03-03', '2025-03-09'),
     '^ERROR 42501: metricas_no_autorizadas:', 'una sesion anonima recibe 42501 metricas_no_autorizadas'),
    (pg_temp.u(2), true, pg_temp.metricas('real', '2025-03-03', '2025-03-09'),
     '^ERROR 42501: metricas_no_autorizadas:',
     'una cuenta de validacion en sesion anonima recibe 42501: V/A es con cuenta'),
    (null, false, pg_temp.metricas('real', '2025-03-03', '2025-03-09'),
     '^ERROR 42501: metricas_no_autorizadas:', 'sin sesion: 42501 metricas_no_autorizadas'),
    (pg_temp.u(2), false, pg_temp.metricas(null, '2025-03-09', '2025-03-03', 'Medellin'),
     '^ERROR P0001: origen_invalido:', 'el origen nulo se comprueba antes que el rango y la ciudad'),
    (pg_temp.u(2), false, pg_temp.metricas('real', null, '2025-03-09'),
     '^ERROR P0001: rango_fechas_invalido:', 'desde nulo'),
    (pg_temp.u(2), false, pg_temp.metricas('real', '2025-03-03', null),
     '^ERROR P0001: rango_fechas_invalido:', 'hasta nulo'),
    (pg_temp.u(2), false, pg_temp.metricas('real', '2025-03-09', '2025-03-03'),
     '^ERROR P0001: rango_fechas_invalido:', 'rango invertido'),
    (pg_temp.u(2), false, pg_temp.metricas('real', '2025-01-01', '2026-01-02'),
     '^ERROR P0001: rango_fechas_invalido:', '367 dias'),
    (pg_temp.u(2), false, pg_temp.metricas('real', '2025-03-09', '2025-03-03', 'Medellin'),
     '^ERROR P0001: rango_fechas_invalido:', 'el rango se comprueba antes que la ciudad'),
    (pg_temp.u(2), false, pg_temp.metricas('real', '2025-03-03', '2025-03-09', '5001'),
     '^ERROR P0001: ciudad_invalida:', 'ciudad de cuatro digitos'),
    (pg_temp.u(2), false, pg_temp.metricas('real', '2025-03-03', '2025-03-09', 'Medellin'),
     '^ERROR P0001: ciudad_invalida:', 'ciudad que no es un codigo DANE'),
    (pg_temp.u(2), false, pg_temp.metricas('real', '2025-01-01', '2026-01-01'),
     '^\{', '366 dias exactos son un rango valido'),
    (pg_temp.u(3), false, pg_temp.metricas('real', '2025-03-03', '2025-03-03'),
     '^\{', 'el administrador consulta y un solo dia es un rango valido')
  ) as v(sub, anonimo, sql, error, descripcion);

-- =============================================================================
-- 3. Salidas
-- =============================================================================
select pg_temp.guardar('real', pg_temp.como('authenticated', pg_temp.u(2),
                                            pg_temp.metricas('real', '2025-03-03', '2025-03-09', '98116')));
select pg_temp.guardar('sim', pg_temp.como('authenticated', pg_temp.u(3),
                                           pg_temp.metricas('simulado', '2025-03-03', '2025-03-09', '98116')));
select pg_temp.guardar('sin_ciudad', pg_temp.como('authenticated', pg_temp.u(7),
                                                  pg_temp.metricas('real', '2025-03-03', '2025-03-09')));
select pg_temp.guardar('vacio', pg_temp.como('authenticated', pg_temp.u(2),
                                             pg_temp.metricas('real', '2025-04-01', '2025-04-02', '98116')));

-- RB-16 · origen real en 98116: a1, a2, a3, a4 y a9; las vigentes de todo el equipo
select is(pg_temp.norm(pg_temp.j('real')) - array['por_campo', 'cobertura', 'descartados', 'acuerdo'],
          jsonb_build_object('version', 1, 'origen', 'real', 'desde', '2025-03-03', 'hasta', '2025-03-09',
                             'ciudad_id', '98116',
                             'universo', jsonb_build_object('reportes', 5, 'con_decision', 2,
                                                            'con_retroalimentacion', 4, 'sin_origen', 1)),
          'real: universo de cinco reportes, dos con decision, cuatro con retroalimentacion y uno sin origen');
select is(pg_temp.norm(pg_temp.j('real')) -> 'por_campo',
          jsonb_build_array(
            pg_temp.fc('evaluacion_autenticidad', 'pixelguard', 2, 1, 1, 0, 0),
            pg_temp.fc('infraccion', 'motor_reglas', 1, 0, 1, 0, 0),
            pg_temp.fc('infraccion', 'vlm', 1, 1, 0, 0, 0),
            pg_temp.fc('otro', 'sistema', 1, 0, 0, 0, 1),
            pg_temp.fc('placa', 'ocr', 4, 1, 2, 1, 0),
            pg_temp.fc('senal', 'pixelguard', 1, 0, 0, 0, 1),
            pg_temp.fc('tipo_vehiculo', 'declarado', 1, 0, 1, 0, 0)),
          'real: por campo y fuente, solo vigentes (la placa reemplazada de a2 no cuenta) y de todo el equipo');
select is(pg_temp.norm(pg_temp.j('real')) -> 'cobertura',
          jsonb_build_object('revisados', 2, 'con_retroalimentacion', 1,
                             'por_campo', jsonb_build_array(
                               jsonb_build_object('campo', 'infraccion', 'reportes', 1),
                               jsonb_build_object('campo', 'placa', 'reportes', 1),
                               jsonb_build_object('campo', 'tipo_vehiculo', 'reportes', 1))),
          'real: cobertura sobre lo revisado (a1 y a4), con retroalimentacion solo a1');
select is(pg_temp.j('real') -> 'descartados',
          '{"reportes": 1, "con_retroalimentacion": 1, "correctos": 1, "incorrectos": 1, "no_evaluables": 0}'::jsonb,
          'real: descartes de la IA auditados por los veredictos sobre su autenticidad');
select is(pg_temp.norm(pg_temp.j('real')) -> 'acuerdo',
          jsonb_build_array(
            jsonb_build_object('campo', 'evaluacion_autenticidad', 'objetivos', 1, 'pares', 1, 'coinciden', 0),
            jsonb_build_object('campo', 'placa', 'objetivos', 1, 'pares', 3, 'coinciden', 1)),
          'real: acuerdo entre personas sobre el mismo objetivo (tres personas = tres pares)');

-- DA-67 · simulado en 98116: solo a5; a8 sin score cuenta en sin_origen en los dos origenes
select is(pg_temp.norm(pg_temp.j('sim')),
          jsonb_build_object('version', 1, 'origen', 'simulado', 'desde', '2025-03-03', 'hasta', '2025-03-09',
                             'ciudad_id', '98116',
                             'universo', jsonb_build_object('reportes', 1, 'con_decision', 0,
                                                            'con_retroalimentacion', 1, 'sin_origen', 1),
                             'por_campo', jsonb_build_array(pg_temp.fc('placa', 'ocr', 1, 1, 0, 0, 0)),
                             'cobertura', jsonb_build_object('revisados', 0, 'con_retroalimentacion', 0,
                                                             'por_campo', '[]'::jsonb),
                             'descartados', jsonb_build_object('reportes', 0, 'con_retroalimentacion', 0,
                                                               'correctos', 0, 'incorrectos', 0, 'no_evaluables', 0),
                             'acuerdo', '[]'::jsonb),
          'simulado: real y simulado nunca se mezclan');
-- Sin filtro de ciudad entra a6 (98117); a7 sigue fuera del rango
select is(pg_temp.norm(pg_temp.j('sin_ciudad')) -> 'universo',
          '{"reportes": 6, "con_decision": 2, "con_retroalimentacion": 5, "sin_origen": 1}'::jsonb,
          'real sin ciudad: entra el reporte de 98117 y el de la vispera del rango no');
select is((select e from jsonb_array_elements(pg_temp.j('sin_ciudad') -> 'por_campo') as e
            where e ->> 'campo' = 'placa'),
          pg_temp.fc('placa', 'ocr', 5, 2, 2, 1, 0), 'real sin ciudad: la placa de a6 suma un correcto');
select is(pg_temp.j('sin_ciudad') ->> 'ciudad_id', null, 'ciudad_id null sin filtro');
select is(pg_temp.norm(pg_temp.j('vacio')) - array['desde', 'hasta'],
          jsonb_build_object('version', 1, 'origen', 'real', 'ciudad_id', '98116',
                             'universo', jsonb_build_object('reportes', 0, 'con_decision', 0,
                                                            'con_retroalimentacion', 0, 'sin_origen', 0),
                             'por_campo', '[]'::jsonb,
                             'cobertura', jsonb_build_object('revisados', 0, 'con_retroalimentacion', 0,
                                                             'por_campo', '[]'::jsonb),
                             'descartados', jsonb_build_object('reportes', 0, 'con_retroalimentacion', 0,
                                                               'correctos', 0, 'incorrectos', 0, 'no_evaluables', 0),
                             'acuerdo', '[]'::jsonb),
          'un rango sin reportes devuelve ceros y listas vacias');
select ok((pg_temp.j('real') ->> 'generado_en') is not null, 'generado_en presente');

-- RB-16 · solo conteos y enums
select ok(t.valor !~ v.patron, t.clave || ': ' || v.descripcion)
  from t116 t
 cross join (values
    ('[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}', 'sin uuids'),
    ('(ABC1|DEF4|GHI7|JKL0|MNO3)', 'sin placas leidas ni corregidas'),
    ('(?i)centinela', 'sin comentarios ni motivos'),
    ('@', 'sin correos')
  ) as v(patron, descripcion)
 where t.clave in ('real', 'sim', 'sin_ciudad');

-- =============================================================================
-- 4. Salida frente a su contrato en pg_jsonschema real
-- =============================================================================
-- RB-16
select case when current_setting('qtpillo.harness', true) = 'true'
  then skip('pg_jsonschema no disponible en arnes; lo comprueba Supabase', 1)
  else ok(extensions.json_matches_schema('{"$schema":"https://json-schema.org/draft/2020-12/schema","$id":"https://qtpillo.quipux.com/schemas/metricas_retroalimentacion.v1.json","title":"metricas_retroalimentacion.v1","description":"Acierto de las sugerencias del sistema según la retroalimentación del equipo: salida de public.metricas_retroalimentacion(p_origen, p_desde, p_hasta, p_ciudad_id), que solo ejecutan validación y administración (errores de metricas_guardas). Un solo origen por respuesta, el del análisis del score vigente de cada reporte (DA-12, DA-67); los reportes del rango sin score vigente solo cuentan en universo.sin_origen. Cuenta las retroalimentaciones vigentes (no reemplazadas) de los reportes del origen recibidos en el rango (días de America/Bogota, extremos incluidos, 1 a 366 días) y de la ciudad si se filtra. Mide solo lo que el equipo revisó y opinó: no es la exactitud global del motor (sesgo de verificación) y no repite la concordancia del código propuesto con el confirmado de metricas_evaluacion_continua.v1. Solo conteos y enums de catálogo: sin placas, identificadores, autores, validadores, coordenadas ni textos. Los intervalos de Wilson y el aviso de n pequeño los calcula la web.","type":"object","additionalProperties":false,"required":["version","origen","desde","hasta","ciudad_id","generado_en","universo","por_campo","cobertura","descartados","acuerdo"],"properties":{"version":{"type":"integer","const":1},"origen":{"type":"string","enum":["real","simulado"]},"desde":{"type":"string","minLength":10,"maxLength":10,"pattern":"^[0-9]{4}-[0-9]{2}-[0-9]{2}$","format":"date"},"hasta":{"type":"string","minLength":10,"maxLength":10,"pattern":"^[0-9]{4}-[0-9]{2}-[0-9]{2}$","format":"date"},"ciudad_id":{"description":"Código DANE de la ciudad filtrada; null sin filtro.","anyOf":[{"type":"string","minLength":5,"maxLength":5,"pattern":"^[0-9]{5}$"},{"type":"null"}]},"generado_en":{"type":"string","minLength":1,"maxLength":40,"format":"date-time"},"universo":{"description":"reportes: del origen en el rango; con_decision: con al menos una decisión humana; con_retroalimentacion: con al menos una retroalimentación vigente; sin_origen: del rango sin score vigente, fuera de todos los demás bloques.","type":"object","additionalProperties":false,"required":["reportes","con_decision","con_retroalimentacion","sin_origen"],"properties":{"reportes":{"type":"integer","minimum":0},"con_decision":{"type":"integer","minimum":0},"con_retroalimentacion":{"type":"integer","minimum":0},"sin_origen":{"type":"integer","minimum":0}}},"por_campo":{"description":"Una fila por combinación presente de campo y fuente de la sugerencia, con n retroalimentaciones vigentes (n = correctos + incorrectos + parciales + no_evaluables). Una combinación ausente vale 0; la combinación no se repite.","type":"array","maxItems":15,"items":{"type":"object","additionalProperties":false,"required":["campo","fuente","n","correctos","incorrectos","parciales","no_evaluables"],"properties":{"campo":{"type":"string","enum":["placa","tipo_vehiculo","color","marca","vehiculo_objetivo","infraccion","hecho_visual","evaluacion_autenticidad","senal","contexto","otro"]},"fuente":{"type":"string","enum":["ocr","analisis","declarado","dispositivo","vlm","motor_reglas","neurocnt","neurocnt_percepcion","pixelguard","contexto","sistema"]},"n":{"type":"integer","minimum":1},"correctos":{"type":"integer","minimum":0},"incorrectos":{"type":"integer","minimum":0},"parciales":{"type":"integer","minimum":0},"no_evaluables":{"type":"integer","minimum":0}},"allOf":[{"if":{"required":["campo"],"properties":{"campo":{"const":"placa"}}},"then":{"properties":{"fuente":{"const":"ocr"}}}},{"$comment":"Color y marca son los observados por el VLM (vehiculos_reporte.color_obs y marca_obs), nunca la ficha registral.","if":{"required":["campo"],"properties":{"campo":{"enum":["color","marca"]}}},"then":{"properties":{"fuente":{"const":"vlm"}}}},{"if":{"required":["campo"],"properties":{"campo":{"const":"tipo_vehiculo"}}},"then":{"properties":{"fuente":{"enum":["analisis","declarado","dispositivo"]}}}},{"if":{"required":["campo"],"properties":{"campo":{"const":"vehiculo_objetivo"}}},"then":{"properties":{"fuente":{"const":"analisis"},"no_evaluables":{"const":0}}}},{"if":{"required":["campo"],"properties":{"campo":{"const":"infraccion"}}},"then":{"properties":{"fuente":{"enum":["vlm","motor_reglas","neurocnt"]}}}},{"if":{"required":["campo"],"properties":{"campo":{"const":"hecho_visual"}}},"then":{"properties":{"fuente":{"const":"neurocnt_percepcion"}}}},{"if":{"required":["campo"],"properties":{"campo":{"enum":["evaluacion_autenticidad","senal"]}}},"then":{"properties":{"fuente":{"const":"pixelguard"}}}},{"if":{"required":["campo"],"properties":{"campo":{"const":"contexto"}}},"then":{"properties":{"fuente":{"const":"contexto"}}}},{"if":{"required":["campo"],"properties":{"campo":{"const":"otro"}}},"then":{"properties":{"fuente":{"const":"sistema"},"correctos":{"const":0},"incorrectos":{"const":0}}}},{"$comment":"parcial solo existe en placa e infraccion.","if":{"required":["campo"],"properties":{"campo":{"not":{"enum":["placa","infraccion"]}}}},"then":{"properties":{"parciales":{"const":0}}}}]}},"cobertura":{"description":"Reportes del origen con decisión humana (revisados), cuántos de ellos tienen retroalimentación vigente y, por campo, cuántos reportes revisados tienen al menos una retroalimentación vigente de ese campo (los campos sin ninguna se omiten).","type":"object","additionalProperties":false,"required":["revisados","con_retroalimentacion","por_campo"],"properties":{"revisados":{"type":"integer","minimum":0},"con_retroalimentacion":{"type":"integer","minimum":0},"por_campo":{"type":"array","maxItems":11,"items":{"type":"object","additionalProperties":false,"required":["campo","reportes"],"properties":{"campo":{"type":"string","enum":["placa","tipo_vehiculo","color","marca","vehiculo_objetivo","infraccion","hecho_visual","evaluacion_autenticidad","senal","contexto","otro"]},"reportes":{"type":"integer","minimum":1}}}}}},"descartados":{"description":"Auditoría de los descartes de la IA por muestreo: reportes del origen descartados por la IA en el rango, cuántos tienen retroalimentación vigente y el veredicto vigente sobre su evaluacion_autenticidad.","type":"object","additionalProperties":false,"required":["reportes","con_retroalimentacion","correctos","incorrectos","no_evaluables"],"properties":{"reportes":{"type":"integer","minimum":0},"con_retroalimentacion":{"type":"integer","minimum":0},"correctos":{"type":"integer","minimum":0},"incorrectos":{"type":"integer","minimum":0},"no_evaluables":{"type":"integer","minimum":0}}},"acuerdo":{"description":"Acuerdo entre personas por campo: objetivos con retroalimentación vigente de dos o más personas, pares de personas sobre el mismo objetivo y cuántos de esos pares dan el mismo veredicto. Los campos sin objetivos compartidos se omiten.","type":"array","maxItems":11,"items":{"type":"object","additionalProperties":false,"required":["campo","objetivos","pares","coinciden"],"properties":{"campo":{"type":"string","enum":["placa","tipo_vehiculo","color","marca","vehiculo_objetivo","infraccion","hecho_visual","evaluacion_autenticidad","senal","contexto","otro"]},"objetivos":{"type":"integer","minimum":1},"pares":{"type":"integer","minimum":1},"coinciden":{"type":"integer","minimum":0}}}}},"$defs":{"dia":{"type":"string","minLength":10,"maxLength":10,"pattern":"^[0-9]{4}-[0-9]{2}-[0-9]{2}$","format":"date"},"conteo":{"type":"integer","minimum":0},"conteo_positivo":{"type":"integer","minimum":1},"campo":{"type":"string","enum":["placa","tipo_vehiculo","color","marca","vehiculo_objetivo","infraccion","hecho_visual","evaluacion_autenticidad","senal","contexto","otro"]},"fuente":{"type":"string","enum":["ocr","analisis","declarado","dispositivo","vlm","motor_reglas","neurocnt","neurocnt_percepcion","pixelguard","contexto","sistema"]}}}'::json::json, pg_temp.j(c)::json),
          c || ' cumple metricas_retroalimentacion.v1') end
  from unnest(array['real', 'sim', 'sin_ciudad', 'vacio']) as c;

select * from finish();
rollback;

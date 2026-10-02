-- =============================================================================
-- QTPillo · test 140 · retroalimentacion del equipo sobre las sugerencias del sistema
-- Cubre RB-03, RB-04, RB-05, RB-06, RB-07, RB-08, RB-09, RB-10, RB-11, RB-12 y RB-13
-- (sdd/reto1-expediente-validador/spec; DA-89) · valida lote 140
-- Garantia: public.retroalimentaciones tiene RLS sin politicas y no concede ningun privilegio a
-- los roles de cliente ni de conexion: se escribe solo con registrar_retroalimentacion(jsonb) y
-- se lee solo con retroalimentaciones_reporte(uuid), dos RPC SECURITY DEFINER con search_path
-- vacio que solo ejecuta authenticated; las funciones auxiliares no tienen EXECUTE para nadie.
-- registrar_retroalimentacion rechaza en orden: 42501 retroalimentacion_no_autorizada sin
-- sesion, con sesion anonima o con rol ciudadano (aun con una solicitud invalida); 22023
-- retroalimentacion_contrato_invalido si la solicitud no es retroalimentacion_solicitud.v1
-- (propiedades exactas, sin valor_sistema, fuente, modelo, prompt ni analisis, forma de cada
-- valor y combinaciones por campo, igual en Supabase y en el arnes); P0001
-- retroalimentacion_objetivo_invalido si el reporte no existe; P0001
-- retroalimentacion_estado_invalido con el reporte recibido, en analisis o purgado; P0001
-- retroalimentacion_autoevaluacion sobre un reporte propio; P0001
-- retroalimentacion_objetivo_invalido si el objetivo no existe, es de otro reporte (un uuid
-- valido de otro expediente) o no tiene la sugerencia que se evalua; 22023
-- retroalimentacion_valor_invalido si el valor corregido no esta en el catalogo vigente (se exige
-- vigente, no que el codigo aplique hoy) o no es de este reporte; P0001 retroalimentacion_desactualizada si reemplaza_id no nombra la vigente
-- propia del mismo campo y objetivo; y P0001 retroalimentacion_limite pasadas 120 por persona en
-- 60 minutos. El servidor copia del objetivo la fuente, el valor del sistema, el modelo, la
-- version del prompt y el analisis; en placa no guarda la placa leida sino placa_distancia
-- (distancia_edicion) y placa_forma_valida. Cada registro deja una fila
-- retroalimentacion.registrada en auditoria_log con {campo, veredicto, fuente}, sin placa ni
-- comentario, y ningun evento de custodia. La lectura trae la retroalimentacion de todo el
-- equipo sin identificar a las personas (es_propia, vigente). La fila es inmutable: la unica
-- modificacion es la de la retencion al purgar el reporte, que anula la placa corregida, el
-- comentario y el contexto copiado y lo deja en la cadena (retencion_datos_anonimizados).
-- El contrato decide igual en los dos entornos: la replica en SQL
-- (retroalimentacion_solicitud_valida) da el mismo veredicto que jsonschema en los casos de
-- packages/contracts/retroalimentacion_contracts.py, y en Supabase la RPC aplica ademas
-- json_matches_schema con la copia literal del esquema.
-- =============================================================================
begin;
select plan(235);

-- Preparacion exclusiva de pruebas: membresias para ejecutar como los roles de conexion; se
-- revierten con el ROLLBACK final.
grant qtpillo_worker, qtpillo_api to postgres;
do $$
begin
  if exists (select 1 from pg_roles where rolname = 'qtpillo_simulador') then
    execute 'grant qtpillo_simulador to postgres';
  end if;
end
$$;

-- 1 ciudadano autor · 2 validador · 3 administrador · 4 otro ciudadano · 5 ciudadano con sesion
-- anonima · 6 validador autor de su propio reporte · 7 otro validador
insert into auth.users (instance_id, id, aud, role, email, created_at, updated_at, is_anonymous)
select '00000000-0000-0000-0000-000000000000', ('11500000-0000-4000-8000-00000000000' || n)::uuid,
       'authenticated', 'authenticated', case when n = 5 then null else 'u' || n || '@t115.test' end,
       now(), now(), n = 5
  from generate_series(1, 7) as n
on conflict (id) do nothing;
update public.perfiles set rol = 'validador'
 where id in ('11500000-0000-4000-8000-000000000002', '11500000-0000-4000-8000-000000000006',
              '11500000-0000-4000-8000-000000000007');
update public.perfiles set rol = 'administrador' where id = '11500000-0000-4000-8000-000000000003';

create temp table t115 (clave text primary key, valor text);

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
language sql immutable as $f$ select '11500000-0000-4000-8000-00000000000' || p_n $f$;
create function pg_temp.x(p_sufijo text) returns text
language sql immutable as $f$ select '11500000-0000-4000-8000-0000000000' || p_sufijo $f$;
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
-- leer(persona, reporte, anonimo): retroalimentaciones_reporte como esa persona.
create function pg_temp.leer(p_n integer, p_reporte text, p_anonimo boolean default false)
returns text language sql as $f$
  select pg_temp.como('authenticated', pg_temp.u(p_n),
                      format('select public.retroalimentaciones_reporte(%L::uuid)::text', p_reporte), p_anonimo)
$f$;
-- guardar(clave, texto) guarda una respuesta y la devuelve; j(clave) la lee como jsonb (null si
-- fue un error); id(clave) es el id de la retroalimentacion guardada.
create function pg_temp.guardar(p_clave text, p_valor text) returns text
language sql as $f$
  insert into t115 (clave, valor) values (p_clave, p_valor)
  on conflict (clave) do update set valor = excluded.valor
  returning valor;
$f$;
create function pg_temp.j(p_clave text) returns jsonb
language plpgsql as $f$
declare v text;
begin
  select t.valor into v from t115 t where t.clave = p_clave;
  return v::jsonb;
exception when others then
  return null;
end $f$;
create function pg_temp.id(p_clave text) returns text
language sql as $f$ select pg_temp.j(p_clave) ->> 'id' $f$;
create function pg_temp.v(p_clave text) returns text
language sql as $f$ select t.valor from t115 t where t.clave = p_clave $f$;
-- fila(clave): la fila persistida de una retroalimentacion guardada.
create function pg_temp.fila(p_clave text) returns public.retroalimentaciones
language sql as $f$ select r from public.retroalimentaciones r where r.id = pg_temp.id(p_clave)::uuid $f$;

-- reporte(id, autor, tipo declarado, metadatos): reporte recibido, insertado como postgres.
create function pg_temp.reporte(p_id text, p_autor integer, p_tipo public.tipo_vehiculo default null,
                                p_metadatos jsonb default null)
returns void language plpgsql as $f$
begin
  insert into public.reportes (id, autor_id, ubicacion, aviso_legal_id, consentimiento_hash,
                               tipo_vehiculo_declarado, origen_captura, metadatos_captura)
  values (p_id::uuid, pg_temp.u(p_autor)::uuid,
          extensions.st_setsrid(extensions.st_makepoint(-75.5812, 6.2442), 4326)::extensions.geography,
          (select id from public.avisos_legales where vigente_hasta is null),
          (select sha256 from public.avisos_legales where vigente_hasta is null),
          p_tipo, case when p_metadatos is null then 'desconocido' else 'live' end::public.origen_captura,
          p_metadatos);
end $f$;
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
-- puntuar(reporte, puntaje, completar): corrida real tomada por el worker con seis senales
-- evaluadas con el mismo puntaje, score por evidencia y score oficial con el perfil vigente y
-- sus umbrales. Con completar, la corrida termina y la base lleva el reporte a en_revision o a
-- descartado segun la banda; sin completar, el reporte queda en_analisis.
create function pg_temp.puntuar(p_reporte text, p_puntaje numeric, p_completar boolean default true)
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
     set estado = 'en_proceso', worker_id = 'w-test-115',
         pipeline_version = (select c.valor ->> 'version' from antifraude.perfiles_ejecucion p
                               join public.configuraciones c on c.id = p.configuracion_pipeline_id
                              where p.id = a.perfil_ejecucion_id)
   where a.id = v_ana;
  update public.analisis set origen_dato = 'real' where id = v_ana and origen_dato = 'simulado';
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
-- vehiculo(id, reporte, objetivo, tipo, placa, color, marca, color_obs, marca_obs): ficha del
-- analisis con la lectura del OCR, el color y la marca de la ficha registral (RUNT) y lo que
-- observo el VLM en la imagen.
create function pg_temp.vehiculo(p_id text, p_reporte text, p_objetivo boolean, p_tipo public.tipo_vehiculo,
                                 p_placa text default null, p_color text default null, p_marca text default null,
                                 p_color_obs text default null, p_marca_obs text default null)
returns void language sql as $f$
  insert into public.vehiculos_reporte (id, reporte_id, evidencia_id, es_objetivo, bbox, tipo_vehiculo, placa,
                                        placa_confianza, placa_legible, intento_estado, modelo_ocr_id, color, marca,
                                        color_obs, marca_obs, color_obs_conf, marca_obs_conf)
  values (p_id::uuid, p_reporte::uuid, pg_temp.evidencia(p_reporte), p_objetivo, '[0.1,0.1,0.5,0.5]'::jsonb,
          p_tipo, p_placa, case when p_placa is not null then 0.91 end, p_placa is not null,
          case when p_placa is not null then 'obtenida' else 'sin_resultado' end,
          (select m.id from public.modelos_ia m where m.clave = 'ocr-plate-recognizer'), p_color, p_marca,
          p_color_obs, p_marca_obs, case when p_color_obs is not null then 0.8 end,
          case when p_marca_obs is not null then 0.7 end);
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
         'Razonamiento centinela de la prueba 115', true,
         (select m.id from public.modelos_ia m
           where m.clave = case p_fuente when 'vlm' then 'vlm-innti-dev' when 'motor_reglas' then 'motor-reglas-pico-placa' end),
         case when p_fuente = 'vlm' then 'clasificacion.v1' end, '{}'::jsonb,
         case when p_fuente = 'motor_reglas' then '{"regla_verificada":false,"aplica":true}'::jsonb
              else '{}'::jsonb end,
         case when p_fuente = 'humano' then pg_temp.u(2)::uuid end
    from public.analisis a where a.id = p_ana;
$f$;
-- cadena(persona, reporte, veces): registra seguidas retroalimentaciones de campo otro sobre el
-- reporte, cada una reemplazando a la anterior; devuelve cuantas aceptaron y guarda la ultima.
create function pg_temp.cadena(p_n integer, p_reporte text, p_veces integer) returns integer
language plpgsql as $f$
declare
  v_prev text;
  v_res  text;
  v_ok   integer := 0;
begin
  for i in 1..p_veces loop
    v_res := pg_temp.retro(p_n, pg_temp.sol(p_reporte, 'otro', 'reporte', null, 'no_evaluable',
                                            null, null, null, 'Nota de la prueba 115 numero ' || i, v_prev));
    exit when v_res like 'ERROR%';
    v_prev := v_res::jsonb ->> 'id';
    v_ok := v_ok + 1;
  end loop;
  perform pg_temp.guardar('cadena_ultima', jsonb_build_object('id', v_prev)::text);
  return v_ok;
end $f$;

-- =============================================================================
-- Fixtures
-- =============================================================================
-- a1 del ciudadano 1: en revision, tipo declarado carro, el detector del dispositivo eligio
--    una moto, contexto calculado; vehiculos b1 (objetivo, ABC123; ficha registral Rojo y Renault;
--    el VLM observo Blanco y Mazda), b2 (sin lectura ni observacion, con ficha registral Azul y
--    Chevrolet) y b3 (XYZ12A); propuestas c1 (VLM C.02 a), c2 (pico y placa C.14) y c3 (humana);
--    hechos de NeuroCNT e1 (casco ausente) y e2 (personas 2).
-- a2 del ciudadano 1: en revision, vehiculo b4 (objetivo, XYZ789) y propuesta c4 (VLM C.03).
-- a3 recibido · a4 en analisis · a5 descartado por el score · a6 del validador 6 en revision.
select pg_temp.reporte(pg_temp.x('a1'), 1, 'carro',
  '{"version":1,"via":"camara","dispositivo":{"plataforma":"Android","movil":true},
    "camara":{"ancho_px":1920,"alto_px":1440},"exif_escrito":{"gps":true},
    "campos":{"capturado_en":"camara","ubicacion":"gps_dispositivo"},"campos_completados":[],
    "objetivo":{"bbox":[0.31,0.42,0.28,0.22],"clase":"motorcycle","confianza":0.87,
                "detector":"efficientdet-lite0","seleccion":"detector"}}'::jsonb);
select pg_temp.reporte(pg_temp.x(v.id), v.autor)
  from (values ('a2', 1), ('a3', 1), ('a4', 1), ('a5', 1), ('a6', 6)) as v(id, autor);

select pg_temp.guardar('an1', pg_temp.puntuar(pg_temp.x('a1'), 80, false)::text);
select pg_temp.guardar('an2', pg_temp.puntuar(pg_temp.x('a2'), 80)::text);
select pg_temp.guardar('an4', pg_temp.puntuar(pg_temp.x('a4'), 80, false)::text);
select pg_temp.guardar('an5', pg_temp.puntuar(pg_temp.x('a5'), 20)::text);
select pg_temp.guardar('an6', pg_temp.puntuar(pg_temp.x('a6'), 80)::text);

select pg_temp.vehiculo(pg_temp.x('b1'), pg_temp.x('a1'), true,  'carro', 'ABC123', 'Rojo', 'Renault', 'Blanco ', 'Mazda');
select pg_temp.vehiculo(pg_temp.x('b2'), pg_temp.x('a1'), false, 'moto', null, 'Azul', 'Chevrolet');
select pg_temp.vehiculo(pg_temp.x('b3'), pg_temp.x('a1'), false, 'carro', 'XYZ12A');
select pg_temp.vehiculo(pg_temp.x('b4'), pg_temp.x('a2'), true,  'carro', 'XYZ789');
select pg_temp.vehiculo(pg_temp.x('b6'), pg_temp.x('a6'), true,  'carro', 'DEF456');
select pg_temp.clasificar(pg_temp.x('c1'), pg_temp.v('an1')::uuid, 'vlm',          'C.02', 'a');
select pg_temp.clasificar(pg_temp.x('c2'), pg_temp.v('an1')::uuid, 'motor_reglas', 'C.14');
select pg_temp.clasificar(pg_temp.x('c3'), pg_temp.v('an1')::uuid, 'humano',       'B.03');
select pg_temp.clasificar(pg_temp.x('c4'), pg_temp.v('an2')::uuid, 'vlm',          'C.03');
insert into public.contexto_reporte (reporte_id, direccion_aproximada, barrio, posicion_sol, clima)
values (pg_temp.x('a1')::uuid, 'Calle 10 # 43-12', 'Laureles', 'dia', '{"weather_code": 3}');

-- Hechos visuales de NeuroCNT sobre la redactada de a1: la ejecucion la toma el worker de la
-- prueba y la extraccion queda abierta (sus comprobaciones diferidas no corren: ROLLBACK).
select pg_temp.evidencia(pg_temp.x('a1'), 'redactada');
select pg_temp.guardar('nc1', public.registrar_neurocnt(pg_temp.v('an1')::uuid, pg_temp.x('a1')::uuid,
         (select pipeline_version from public.analisis where id = pg_temp.v('an1')::uuid), 'test115')::text);
select count(*) from public.tomar_neurocnt('test115-worker');
select set_config('qtpillo.neurocnt_token', (select token::text from public.neurocnt_ejecuciones
                                              where id = pg_temp.v('nc1')::uuid), true);
insert into public.extracciones_visuales (id, ejecucion_id, modelo_id, prompt_version, schema_version, entrada_canonica)
select pg_temp.x('d1')::uuid, pg_temp.v('nc1')::uuid, m.id, m.prompt_version, 'neurocnt_hechos_visuales.v1',
       jsonb_build_object('schema_version', 'neurocnt_solicitud_visual.v1',
         'extraccion_id', pg_temp.x('d1'), 'modelo_id', m.id,
         'prompt_version', m.prompt_version, 'schema_salida', 'neurocnt_hechos_visuales.v1',
         'catalogo_version', 1,
         'evidencias', jsonb_build_array(jsonb_build_object(
           'evidencia_id', pg_temp.evidencia(pg_temp.x('a1'), 'redactada'), 'orden', 1,
           'transformacion_version', 'redaccion.v1', 'mime_type', 'image/jpeg', 'bytes', 500,
           'longitud_px', 100, 'altura_px', 100)),
         'catalogo', (select jsonb_agg(to_jsonb(h) - 'activo') from public.hechos_catalogo h
                       where h.clave in ('conductor.casco', 'personas.cantidad') and h.version = 1))
  from public.modelos_ia m where m.clave = 'neurocnt-vlm-innti-dev';
insert into public.extraccion_evidencias
values (pg_temp.x('d1')::uuid, pg_temp.evidencia(pg_temp.x('a1'), 'redactada'), 1);
insert into public.hechos_visuales (id, extraccion_id, orden, clave, catalogo_version, valor_texto, valor_numero, confianza)
values (pg_temp.x('e1')::uuid, pg_temp.x('d1')::uuid, 1, 'conductor.casco',   1, 'ausente', null, 0.93),
       (pg_temp.x('e2')::uuid, pg_temp.x('d1')::uuid, 2, 'personas.cantidad', 1, null,      2,    0.80);
insert into public.hechos_evidencias
select h.id, pg_temp.evidencia(pg_temp.x('a1'), 'redactada'), 0.1, 0.2, 0.3, 0.4, 'Region de la prueba 115'
  from public.hechos_visuales h where h.extraccion_id = pg_temp.x('d1')::uuid;
update public.extracciones_visuales
   set traza_id = 'traza-visual-sintetica-115', estado = 'valida',
       respuesta_canonica = jsonb_build_object('schema_version', 'neurocnt_hechos_visuales.v1', 'hechos',
         (select jsonb_agg(jsonb_build_object('clave', h.clave, 'catalogo_version', 1,
                             'valor', coalesce(to_jsonb(h.valor_texto), to_jsonb(h.valor_numero)),
                             'indeterminado', false, 'confianza', h.confianza,
                             'soportes', jsonb_build_array(jsonb_build_object(
                               'evidencia_id', pg_temp.evidencia(pg_temp.x('a1'), 'redactada'),
                               'bbox', jsonb_build_array(0.1, 0.2, 0.3, 0.4),
                               'descripcion', 'Region de la prueba 115'))) order by h.orden)
            from public.hechos_visuales h where h.extraccion_id = pg_temp.x('d1')::uuid))
 where id = pg_temp.x('d1')::uuid;
-- La evaluacion normativa no forma parte de esta prueba: la ejecucion termina sin ella.
select public.finalizar_neurocnt(pg_temp.v('nc1')::uuid,
         (select token from public.neurocnt_ejecuciones where id = pg_temp.v('nc1')::uuid),
         'fallida_definitiva', 'evaluacion_fuera_de_prueba', '[]'::jsonb);
update public.analisis set estado = 'completado' where id = pg_temp.v('an1')::uuid;

select pg_temp.guardar('s1', (select score_vigente_id::text from public.reportes where id = pg_temp.x('a1')::uuid));
select pg_temp.guardar('s2', (select score_vigente_id::text from public.reportes where id = pg_temp.x('a2')::uuid));
select pg_temp.guardar('s5', (select score_vigente_id::text from public.reportes where id = pg_temp.x('a5')::uuid));
select pg_temp.guardar('ev1', pg_temp.evidencia(pg_temp.x('a1'))::text);
select pg_temp.guardar('ev2', pg_temp.evidencia(pg_temp.x('a2'))::text);
select pg_temp.guardar('custodia_antes',
  (select count(*)::text from public.custodia_eventos where reporte_id::text like '11500000-%'));

select is((select array_agg(r.id::text || ':' || r.estado order by r.id) from public.reportes r
            where r.id::text like '11500000-%'),
          array[pg_temp.x('a1') || ':en_revision', pg_temp.x('a2') || ':en_revision',
                pg_temp.x('a3') || ':recibido', pg_temp.x('a4') || ':en_analisis',
                pg_temp.x('a5') || ':descartado', pg_temp.x('a6') || ':en_revision'],
          'fixture: los seis reportes en el estado de la prueba');

-- copia(clave): lo que el servidor copio del objetivo en la fila de una respuesta guardada.
create function pg_temp.copia(p_clave text) returns jsonb
language sql as $f$
  select jsonb_build_object('fuente', r.fuente, 'valor_sistema', r.valor_sistema,
                            'modelo', (select m.clave from public.modelos_ia m where m.id = r.modelo_id),
                            'prompt_version', r.prompt_version, 'analisis_id', r.analisis_id,
                            'placa_distancia', r.placa_distancia, 'placa_forma_valida', r.placa_forma_valida)
    from public.retroalimentaciones r where r.id = pg_temp.id(p_clave)::uuid
$f$;
-- esperado(fuente, valor_sistema, modelo, prompt, analisis, distancia, forma).
create function pg_temp.esperado(p_fuente text, p_sistema jsonb, p_modelo text default null,
                                 p_prompt text default null, p_analisis text default null,
                                 p_distancia integer default null, p_forma boolean default null)
returns jsonb language sql immutable as $f$
  select jsonb_build_object('fuente', p_fuente, 'valor_sistema', p_sistema, 'modelo', p_modelo,
                            'prompt_version', p_prompt, 'analisis_id', p_analisis,
                            'placa_distancia', p_distancia, 'placa_forma_valida', p_forma)
$f$;
-- prompt_vlm(): el prompt que declara hoy la identidad visual, el mismo con el que la fixture
-- abre su extraccion.
create function pg_temp.prompt_vlm() returns text language sql stable as $f$
  select m.prompt_version from public.modelos_ia m where m.clave = 'neurocnt-vlm-innti-dev'
$f$;

-- La solicitud valida de referencia: el validador 2 corrige la placa del objetivo de a1.
select pg_temp.guardar('vp', pg_temp.sol(pg_temp.x('a1'), 'placa', 'vehiculo', pg_temp.x('b1'), 'incorrecto',
                                         '{"placa":"ABC12D"}', null, null,
                                         'El OCR confundio la ultima letra con un tres.')::text);

-- =============================================================================
-- 1. Estructura y privilegios
-- =============================================================================
-- RB-12
select is(enum_range(null::public.campo_retroalimentacion)::text[],
          array['placa','tipo_vehiculo','color','marca','vehiculo_objetivo','infraccion','hecho_visual',
                'evaluacion_autenticidad','senal','contexto','otro'],
          'campo_retroalimentacion: los once campos de retroalimentacion_solicitud.v1');
select is(enum_range(null::public.objetivo_retroalimentacion)::text[],
          array['vehiculo','reporte','clasificacion','hecho','score','senal'],
          'objetivo_retroalimentacion: vehiculo, reporte, clasificacion, hecho, score, senal');
select is(enum_range(null::public.veredicto_retroalimentacion)::text[],
          array['correcto','incorrecto','parcial','no_evaluable'],
          'veredicto_retroalimentacion: correcto, incorrecto, parcial, no_evaluable');
select is(enum_range(null::public.fuente_sugerencia)::text[],
          array['ocr','analisis','declarado','dispositivo','vlm','motor_reglas','neurocnt',
                'neurocnt_percepcion','pixelguard','contexto','sistema'],
          'fuente_sugerencia: las once fuentes que fija el servidor');
select has_table('public', 'retroalimentaciones', 'existe public.retroalimentaciones');
select ok((select c.relrowsecurity from pg_class c where c.oid = 'public.retroalimentaciones'::regclass),
          'retroalimentaciones tiene RLS activa');
select is((select count(*)::int from pg_policies where schemaname = 'public' and tablename = 'retroalimentaciones'),
          0, 'retroalimentaciones no tiene politicas: nadie la lee ni la escribe desde PostgREST');
select is(
  (select coalesce(array_agg(r || ':' || p order by r, p), '{}')
     from unnest(array['anon', 'authenticated', 'service_role', 'qtpillo_api', 'qtpillo_worker',
                       'qtpillo_simulador']) as r
    cross join unnest(array['SELECT', 'INSERT', 'UPDATE', 'DELETE', 'TRUNCATE', 'REFERENCES', 'TRIGGER']) as p
    where has_table_privilege(r, 'public.retroalimentaciones', p)),
  '{}'::text[], 'ningun rol de cliente ni de conexion tiene privilegios sobre retroalimentaciones');
select col_is_unique('public', 'retroalimentaciones', 'reemplaza_id',
  'reemplaza_id es unico: una retroalimentacion se reemplaza una sola vez');
select is(
  (select array_agg(p.proname || ':' || p.prosecdef::text || ':' || p.provolatile::text order by p.proname collate "C")
     from pg_proc p join pg_namespace n on n.oid = p.pronamespace
    where n.nspname = 'public'
      and p.proname in ('registrar_retroalimentacion', 'retroalimentaciones_reporte', 'distancia_edicion',
                        'retroalimentacion_solicitud_valida', 'retroalimentacion_item',
                        'retroalimentaciones_inmutable', 'retroalimentacion_purgar_reporte')),
  array['distancia_edicion:false:i', 'registrar_retroalimentacion:true:v', 'retroalimentacion_item:false:s',
        'retroalimentacion_purgar_reporte:true:v', 'retroalimentacion_solicitud_valida:false:i',
        'retroalimentaciones_inmutable:true:v', 'retroalimentaciones_reporte:true:s'],
  'una sola firma por funcion; las dos RPC y los triggers son SECURITY DEFINER, las auxiliares INVOKER');
select ok(
  (select bool_and(p.proconfig = array['search_path=""'] and obj_description(p.oid, 'pg_proc') is not null)
     from pg_proc p join pg_namespace n on n.oid = p.pronamespace
    where n.nspname = 'public'
      and p.proname in ('registrar_retroalimentacion', 'retroalimentaciones_reporte', 'distancia_edicion',
                        'retroalimentacion_solicitud_valida', 'retroalimentacion_item',
                        'retroalimentaciones_inmutable', 'retroalimentacion_purgar_reporte')),
  'las siete fijan search_path vacio y tienen comentario');
select is(
  (select coalesce(array_agg(r order by r), '{}')
     from unnest(array['anon', 'authenticated', 'service_role', 'qtpillo_api', 'qtpillo_worker',
                       'qtpillo_simulador']) as r
    where has_function_privilege(r, f, 'EXECUTE')),
  e, 'EXECUTE de ' || f)
  from (values
    ('public.registrar_retroalimentacion(jsonb)',                      array['authenticated']),
    ('public.retroalimentaciones_reporte(uuid)',                       array['authenticated']),
    ('public.distancia_edicion(text,text)',                            '{}'::text[]),
    ('public.retroalimentacion_solicitud_valida(jsonb)',               '{}'::text[]),
    ('public.retroalimentacion_item(public.retroalimentaciones,uuid)', '{}'::text[]),
    ('public.retroalimentaciones_inmutable()',                         '{}'::text[]),
    ('public.retroalimentacion_purgar_reporte()',                      '{}'::text[])) as v(f, e);
select ok(not exists (
  select 1 from pg_proc p
   join pg_namespace n on n.oid = p.pronamespace
   cross join lateral aclexplode(coalesce(p.proacl, acldefault('f', p.proowner))) as a
   where n.nspname = 'public'
     and p.proname in ('registrar_retroalimentacion', 'retroalimentaciones_reporte', 'distancia_edicion',
                       'retroalimentacion_solicitud_valida', 'retroalimentacion_item',
                       'retroalimentaciones_inmutable', 'retroalimentacion_purgar_reporte')
     and a.grantee = 0 and a.privilege_type = 'EXECUTE'),
  'PUBLIC no conserva EXECUTE sobre ninguna de las siete');
select trigger_is('public', 'retroalimentaciones', 'trg_retroalimentaciones_inmutable',
                  'public', 'retroalimentaciones_inmutable',
                  'trg_retroalimentaciones_inmutable ejecuta retroalimentaciones_inmutable()');
select trigger_is('public', 'reportes', 'trg_retroalimentacion_retencion',
                  'public', 'retroalimentacion_purgar_reporte',
                  'trg_retroalimentacion_retencion ejecuta retroalimentacion_purgar_reporte() sobre reportes');
select ok((select (t.tgtype & 2) <> 0 and (t.tgtype & 4) <> 0 and (t.tgtype & 8) <> 0 and (t.tgtype & 16) <> 0
             from pg_trigger t
            where t.tgrelid = 'public.retroalimentaciones'::regclass
              and t.tgname = 'trg_retroalimentaciones_inmutable'),
          'trg_retroalimentaciones_inmutable es BEFORE y cubre INSERT, DELETE y UPDATE');

-- =============================================================================
-- 2. distancia_edicion
-- =============================================================================
-- RB-06
select is(public.distancia_edicion(v.a, v.b), v.d, 'distancia_edicion(' || coalesce(v.a, 'null') || ', ' || v.b || ') = ' || coalesce(v.d::text, 'null'))
  from (values ('ABC123', 'ABC123', 0), ('ABC123', 'ABC12D', 1), ('ABC123', 'XYZ789', 6),
               ('ABC12',  'ABC123', 1), ('',       'ABC',    3), (null,     'ABC',    null)) as v(a, b, d);
select matches(pg_temp.como('authenticated', pg_temp.u(2), $$select public.distancia_edicion('A', 'B')::text$$),
               '^ERROR 42501', 'ni el validador ejecuta distancia_edicion directamente');

-- =============================================================================
-- 3. Ninguna escritura ni lectura directa
-- =============================================================================
-- RB-12
select matches(pg_temp.como(v.rol, v.sub, o.sql), '^ERROR 42501',
               v.quien || ': ' || o.op || ' directo sobre retroalimentaciones da 42501')
  from (values ('authenticated', pg_temp.u(2), 'validador'),
               ('authenticated', pg_temp.u(3), 'administrador'),
               ('authenticated', pg_temp.u(1), 'ciudadano'),
               ('anon',              null,     'anon'),
               ('qtpillo_api',       null,     'qtpillo_api'),
               ('qtpillo_worker',    null,     'qtpillo_worker'),
               ('qtpillo_simulador', null,     'qtpillo_simulador')) as v(rol, sub, quien)
 cross join (values
    ('SELECT', 'select count(*)::text from public.retroalimentaciones'),
    ('INSERT', format($s$insert into public.retroalimentaciones (reporte_id, validador_id, campo, objetivo_tipo,
                       objetivo_id, fuente, veredicto)
                       values (%L, %L, 'tipo_vehiculo', 'vehiculo', %L, 'analisis', 'correcto') returning id::text$s$,
                      pg_temp.x('a1'), pg_temp.u(2), pg_temp.x('b1'))),
    ('UPDATE', 'update public.retroalimentaciones set comentario = null returning id::text'),
    ('DELETE', 'delete from public.retroalimentaciones returning id::text')) as o(op, sql);

-- =============================================================================
-- 4. Guardas de registrar_retroalimentacion, en orden
-- =============================================================================
-- RB-03 · rol: validacion o administracion con cuenta, antes que cualquier otra comprobacion
select matches(pg_temp.como(v.rol, v.sub,
                 format('select public.registrar_retroalimentacion(%L::jsonb)::text', v.sol), v.anonimo),
               v.error, v.descripcion)
  from (values
    ('authenticated', null::text, false, pg_temp.j('vp'), '^ERROR 42501: retroalimentacion_no_autorizada:',
     'sin sesion: 42501 retroalimentacion_no_autorizada'),
    ('authenticated', pg_temp.u(5), true, pg_temp.j('vp'), '^ERROR 42501: retroalimentacion_no_autorizada:',
     'sesion anonima de un ciudadano: 42501 retroalimentacion_no_autorizada'),
    ('authenticated', pg_temp.u(2), true, pg_temp.j('vp'), '^ERROR 42501: retroalimentacion_no_autorizada:',
     'una cuenta de validacion en sesion anonima: 42501 retroalimentacion_no_autorizada'),
    ('authenticated', pg_temp.u(1), false, pg_temp.j('vp'), '^ERROR 42501: retroalimentacion_no_autorizada:',
     'el ciudadano autor: 42501 retroalimentacion_no_autorizada'),
    ('authenticated', pg_temp.u(4), false, pg_temp.j('vp'), '^ERROR 42501: retroalimentacion_no_autorizada:',
     'otro ciudadano: 42501 retroalimentacion_no_autorizada'),
    ('authenticated', pg_temp.u(4), false, pg_temp.j('vp') || '{"version": 2, "fuente": "ocr"}',
     '^ERROR 42501: retroalimentacion_no_autorizada:', 'el rol se comprueba antes que el contrato'),
    ('anon',           null, false, pg_temp.j('vp'), '^ERROR 42501', 'anon no ejecuta registrar_retroalimentacion'),
    ('qtpillo_api',    null, false, pg_temp.j('vp'), '^ERROR 42501', 'qtpillo_api no ejecuta registrar_retroalimentacion'),
    ('qtpillo_worker', null, false, pg_temp.j('vp'), '^ERROR 42501', 'qtpillo_worker no ejecuta registrar_retroalimentacion')
  ) as v(rol, sub, anonimo, sol, error, descripcion);

-- RB-06, RB-07 · contrato: retroalimentacion_solicitud.v1 exacta, igual en Supabase y en el arnes
select matches(pg_temp.retro(2, v.sol), '^ERROR 22023: retroalimentacion_contrato_invalido:', v.descripcion)
  from (values
    (pg_temp.j('vp') || '{"version": 2}', 'version distinta de 1'),
    (pg_temp.j('vp') || '{"valor_sistema": {"placa": "ABC123"}}', 'la solicitud no admite valor_sistema'),
    (pg_temp.j('vp') || '{"fuente": "ocr"}', 'la solicitud no admite fuente'),
    (pg_temp.j('vp') || jsonb_build_object('modelo_id', pg_temp.x('fc')), 'la solicitud no admite modelo_id'),
    (pg_temp.j('vp') || '{"prompt_version": "clasificacion.v1"}', 'la solicitud no admite prompt_version'),
    (pg_temp.j('vp') || jsonb_build_object('analisis_id', pg_temp.v('an1')), 'la solicitud no admite analisis_id'),
    (pg_temp.j('vp') || jsonb_build_object('validador_id', pg_temp.u(7)), 'la identidad no viaja en el cuerpo'),
    (pg_temp.j('vp') - 'comentario', 'falta una propiedad obligatoria'),
    ('null'::jsonb, 'JSON null'),
    ('[]'::jsonb, 'un arreglo'),
    (pg_temp.j('vp') || '{"valor_corregido": {"placa": "abc-12d"}}', 'placa fuera de forma (minusculas y guion)'),
    (pg_temp.j('vp') || '{"valor_corregido": {"placa": "ABC12D", "ilegible": true}}', 'valor con dos formas a la vez'),
    (pg_temp.j('vp') || jsonb_build_object('objetivo_tipo', 'clasificacion', 'objetivo_id', pg_temp.x('c1')),
     'placa sobre una clasificacion: combinacion de campo y objetivo invalida'),
    (pg_temp.j('vp') || '{"veredicto": "correcto"}', 'correcto con valor corregido'),
    (pg_temp.sol(pg_temp.x('a1'), 'infraccion', 'clasificacion', pg_temp.x('c1'), 'incorrecto'),
     'incorrecto sin valor corregido en infraccion'),
    (pg_temp.sol(pg_temp.x('a1'), 'tipo_vehiculo', 'vehiculo', pg_temp.x('b1'), 'parcial', '{"tipo": "moto"}'),
     'parcial solo existe en placa e infraccion'),
    (pg_temp.sol(pg_temp.x('a1'), 'senal', 'senal', pg_temp.v('s1'), 'incorrecto', '{"valor": 1}', 'moire_fft',
                 pg_temp.v('ev1')), 'senal no admite valor corregido'),
    (pg_temp.sol(pg_temp.x('a1'), 'contexto', 'reporte', null, 'incorrecto', null, 'temperatura'),
     'contexto fuera de via, clima, luz y barrio'),
    (pg_temp.sol(pg_temp.x('a1'), 'otro', 'reporte', null, 'no_evaluable'), 'otro sin comentario'),
    (pg_temp.j('vp') || jsonb_build_object('comentario', repeat('x', 501)), 'comentario de 501 caracteres'),
    (pg_temp.j('vp') || jsonb_build_object('reporte_id', upper(pg_temp.x('a1'))), 'uuid en mayusculas'),
    (pg_temp.j('vp') || jsonb_build_object('reporte_id', pg_temp.x('a3'), 'version', 2),
     'el contrato se comprueba antes que el estado del reporte'),
    (pg_temp.j('vp') || jsonb_build_object('reporte_id', pg_temp.x('ff'), 'version', 2),
     'el contrato se comprueba antes que la existencia del reporte')
  ) as v(sol, descripcion);
select matches(pg_temp.como('authenticated', pg_temp.u(2), 'select public.registrar_retroalimentacion(null)::text'),
               '^ERROR 22023: retroalimentacion_contrato_invalido:', 'una solicitud nula es un contrato invalido');

-- RB-06 · la replica en SQL decide como el esquema: los casos de
-- packages/contracts/retroalimentacion_contracts.py (--casos-sql), que alli se validan con jsonschema
-- (2020-12 y draft-7). Asi el arnes, sin pg_jsonschema, comprueba el mismo contrato que Supabase.
select is(public.retroalimentacion_solicitud_valida(caso.solicitud), caso.aceptada,
          'retroalimentacion_solicitud_valida: ' || caso.etiqueta)
  from (values
  ('placa corregida', '{"version":1,"reporte_id":"11111111-1111-4111-8111-111111111111","campo":"placa","objetivo_tipo":"vehiculo","objetivo_id":"22222222-2222-4222-8222-222222222222","objetivo_clave":null,"objetivo_evidencia_id":null,"veredicto":"incorrecto","valor_corregido":{"placa":"ABC12D"},"comentario":null,"reemplaza_id":null}'::jsonb, true),
  ('placa ilegible', '{"version":1,"reporte_id":"11111111-1111-4111-8111-111111111111","campo":"placa","objetivo_tipo":"vehiculo","objetivo_id":"22222222-2222-4222-8222-222222222222","objetivo_clave":null,"objetivo_evidencia_id":null,"veredicto":"incorrecto","valor_corregido":{"ilegible":true},"comentario":null,"reemplaza_id":null}'::jsonb, true),
  ('placa correcta sin valor', '{"version":1,"reporte_id":"11111111-1111-4111-8111-111111111111","campo":"placa","objetivo_tipo":"vehiculo","objetivo_id":"22222222-2222-4222-8222-222222222222","objetivo_clave":null,"objetivo_evidencia_id":null,"veredicto":"correcto","valor_corregido":null,"comentario":null,"reemplaza_id":null}'::jsonb, true),
  ('tipo declarado', '{"version":1,"reporte_id":"11111111-1111-4111-8111-111111111111","campo":"tipo_vehiculo","objetivo_tipo":"reporte","objetivo_id":null,"objetivo_clave":"declarado","objetivo_evidencia_id":null,"veredicto":"incorrecto","valor_corregido":{"tipo":"moto"},"comentario":null,"reemplaza_id":null}'::jsonb, true),
  ('infraccion parcial', '{"version":1,"reporte_id":"11111111-1111-4111-8111-111111111111","campo":"infraccion","objetivo_tipo":"clasificacion","objetivo_id":"22222222-2222-4222-8222-222222222222","objetivo_clave":null,"objetivo_evidencia_id":null,"veredicto":"parcial","valor_corregido":{"codigo":"C.24","literal":"e"},"comentario":null,"reemplaza_id":null}'::jsonb, true),
  ('senal sin valor', '{"version":1,"reporte_id":"11111111-1111-4111-8111-111111111111","campo":"senal","objetivo_tipo":"senal","objetivo_id":"22222222-2222-4222-8222-222222222222","objetivo_clave":"moire","objetivo_evidencia_id":"11111111-1111-4111-8111-111111111111","veredicto":"incorrecto","valor_corregido":null,"comentario":null,"reemplaza_id":null}'::jsonb, true),
  ('contexto via', '{"version":1,"reporte_id":"11111111-1111-4111-8111-111111111111","campo":"contexto","objetivo_tipo":"reporte","objetivo_id":null,"objetivo_clave":"via","objetivo_evidencia_id":null,"veredicto":"incorrecto","valor_corregido":null,"comentario":null,"reemplaza_id":null}'::jsonb, true),
  ('otro con comentario', '{"version":1,"reporte_id":"11111111-1111-4111-8111-111111111111","campo":"otro","objetivo_tipo":"reporte","objetivo_id":null,"objetivo_clave":null,"objetivo_evidencia_id":null,"veredicto":"no_evaluable","valor_corregido":null,"comentario":"Falta una foto del frente.","reemplaza_id":null}'::jsonb, true),
  ('hecho indeterminado', '{"version":1,"reporte_id":"11111111-1111-4111-8111-111111111111","campo":"hecho_visual","objetivo_tipo":"hecho","objetivo_id":"22222222-2222-4222-8222-222222222222","objetivo_clave":null,"objetivo_evidencia_id":null,"veredicto":"incorrecto","valor_corregido":{"indeterminado":true},"comentario":null,"reemplaza_id":null}'::jsonb, true),
  ('autenticidad', '{"version":1,"reporte_id":"11111111-1111-4111-8111-111111111111","campo":"evaluacion_autenticidad","objetivo_tipo":"score","objetivo_id":"22222222-2222-4222-8222-222222222222","objetivo_clave":null,"objetivo_evidencia_id":null,"veredicto":"incorrecto","valor_corregido":{"autenticidad":"manipulada"},"comentario":null,"reemplaza_id":null}'::jsonb, true),
  ('valor_sistema no se admite', '{"version":1,"reporte_id":"11111111-1111-4111-8111-111111111111","campo":"placa","objetivo_tipo":"vehiculo","objetivo_id":"22222222-2222-4222-8222-222222222222","objetivo_clave":null,"objetivo_evidencia_id":null,"veredicto":"incorrecto","valor_corregido":{"placa":"ABC12D"},"comentario":null,"reemplaza_id":null,"valor_sistema":null}'::jsonb, false),
  ('fuente no se admite', '{"version":1,"reporte_id":"11111111-1111-4111-8111-111111111111","campo":"placa","objetivo_tipo":"vehiculo","objetivo_id":"22222222-2222-4222-8222-222222222222","objetivo_clave":null,"objetivo_evidencia_id":null,"veredicto":"incorrecto","valor_corregido":{"placa":"ABC12D"},"comentario":null,"reemplaza_id":null,"fuente":"ocr"}'::jsonb, false),
  ('falta comentario', '{"version":1,"reporte_id":"11111111-1111-4111-8111-111111111111","campo":"placa","objetivo_tipo":"vehiculo","objetivo_id":"22222222-2222-4222-8222-222222222222","objetivo_clave":null,"objetivo_evidencia_id":null,"veredicto":"incorrecto","valor_corregido":{"placa":"ABC12D"},"reemplaza_id":null}'::jsonb, false),
  ('version 2', '{"version":2,"reporte_id":"11111111-1111-4111-8111-111111111111","campo":"placa","objetivo_tipo":"vehiculo","objetivo_id":"22222222-2222-4222-8222-222222222222","objetivo_clave":null,"objetivo_evidencia_id":null,"veredicto":"incorrecto","valor_corregido":{"placa":"ABC12D"},"comentario":null,"reemplaza_id":null}'::jsonb, false),
  ('uuid en mayusculas', '{"version":1,"reporte_id":"AAAAAAAA-1111-4111-8111-111111111111","campo":"placa","objetivo_tipo":"vehiculo","objetivo_id":"22222222-2222-4222-8222-222222222222","objetivo_clave":null,"objetivo_evidencia_id":null,"veredicto":"incorrecto","valor_corregido":{"placa":"ABC12D"},"comentario":null,"reemplaza_id":null}'::jsonb, false),
  ('placa en minusculas', '{"version":1,"reporte_id":"11111111-1111-4111-8111-111111111111","campo":"placa","objetivo_tipo":"vehiculo","objetivo_id":"22222222-2222-4222-8222-222222222222","objetivo_clave":null,"objetivo_evidencia_id":null,"veredicto":"incorrecto","valor_corregido":{"placa":"abc12d"},"comentario":null,"reemplaza_id":null}'::jsonb, false),
  ('incorrecto sin valor', '{"version":1,"reporte_id":"11111111-1111-4111-8111-111111111111","campo":"placa","objetivo_tipo":"vehiculo","objetivo_id":"22222222-2222-4222-8222-222222222222","objetivo_clave":null,"objetivo_evidencia_id":null,"veredicto":"incorrecto","valor_corregido":null,"comentario":null,"reemplaza_id":null}'::jsonb, false),
  ('correcto con valor', '{"version":1,"reporte_id":"11111111-1111-4111-8111-111111111111","campo":"placa","objetivo_tipo":"vehiculo","objetivo_id":"22222222-2222-4222-8222-222222222222","objetivo_clave":null,"objetivo_evidencia_id":null,"veredicto":"correcto","valor_corregido":{"placa":"ABC12D"},"comentario":null,"reemplaza_id":null}'::jsonb, false),
  ('placa sobre un score', '{"version":1,"reporte_id":"11111111-1111-4111-8111-111111111111","campo":"placa","objetivo_tipo":"score","objetivo_id":"22222222-2222-4222-8222-222222222222","objetivo_clave":null,"objetivo_evidencia_id":null,"veredicto":"incorrecto","valor_corregido":{"placa":"ABC12D"},"comentario":null,"reemplaza_id":null}'::jsonb, false),
  ('valor de otro campo', '{"version":1,"reporte_id":"11111111-1111-4111-8111-111111111111","campo":"placa","objetivo_tipo":"vehiculo","objetivo_id":"22222222-2222-4222-8222-222222222222","objetivo_clave":null,"objetivo_evidencia_id":null,"veredicto":"incorrecto","valor_corregido":{"tipo":"moto"},"comentario":null,"reemplaza_id":null}'::jsonb, false),
  ('senal sin evidencia', '{"version":1,"reporte_id":"11111111-1111-4111-8111-111111111111","campo":"senal","objetivo_tipo":"senal","objetivo_id":"22222222-2222-4222-8222-222222222222","objetivo_clave":"moire","objetivo_evidencia_id":null,"veredicto":"incorrecto","valor_corregido":null,"comentario":null,"reemplaza_id":null}'::jsonb, false),
  ('vehiculo con clave', '{"version":1,"reporte_id":"11111111-1111-4111-8111-111111111111","campo":"placa","objetivo_tipo":"vehiculo","objetivo_id":"22222222-2222-4222-8222-222222222222","objetivo_clave":"declarado","objetivo_evidencia_id":null,"veredicto":"incorrecto","valor_corregido":{"placa":"ABC12D"},"comentario":null,"reemplaza_id":null}'::jsonb, false),
  ('otro sin comentario', '{"version":1,"reporte_id":"11111111-1111-4111-8111-111111111111","campo":"otro","objetivo_tipo":"reporte","objetivo_id":null,"objetivo_clave":null,"objetivo_evidencia_id":null,"veredicto":"no_evaluable","valor_corregido":null,"comentario":null,"reemplaza_id":null}'::jsonb, false),
  ('contexto con clave ajena', '{"version":1,"reporte_id":"11111111-1111-4111-8111-111111111111","campo":"contexto","objetivo_tipo":"reporte","objetivo_id":null,"objetivo_clave":"declarado","objetivo_evidencia_id":null,"veredicto":"incorrecto","valor_corregido":null,"comentario":null,"reemplaza_id":null}'::jsonb, false),
  ('tipo parcial', '{"version":1,"reporte_id":"11111111-1111-4111-8111-111111111111","campo":"tipo_vehiculo","objetivo_tipo":"vehiculo","objetivo_id":"22222222-2222-4222-8222-222222222222","objetivo_clave":null,"objetivo_evidencia_id":null,"veredicto":"parcial","valor_corregido":{"tipo":"moto"},"comentario":null,"reemplaza_id":null}'::jsonb, false),
  ('comentario de 501', '{"version":1,"reporte_id":"11111111-1111-4111-8111-111111111111","campo":"placa","objetivo_tipo":"vehiculo","objetivo_id":"22222222-2222-4222-8222-222222222222","objetivo_clave":null,"objetivo_evidencia_id":null,"veredicto":"incorrecto","valor_corregido":{"placa":"ABC12D"},"comentario":"xxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxx","reemplaza_id":null}'::jsonb, false)
) as caso(etiqueta, solicitud, aceptada);

-- RB-08 · reporte y estado
select matches(pg_temp.retro(2, v.sol), v.error, v.descripcion)
  from (values
    (pg_temp.j('vp') || jsonb_build_object('reporte_id', pg_temp.x('ff')),
     '^ERROR P0001: retroalimentacion_objetivo_invalido:', 'reporte inexistente: P0001 retroalimentacion_objetivo_invalido'),
    (pg_temp.j('vp') || jsonb_build_object('reporte_id', pg_temp.x('a3')),
     '^ERROR P0001: retroalimentacion_estado_invalido:',
     'reporte recibido: P0001 retroalimentacion_estado_invalido (antes que el objetivo, que es de otro reporte)'),
    (pg_temp.sol(pg_temp.x('a4'), 'otro', 'reporte', null, 'no_evaluable', null, null, null, 'Nota'),
     '^ERROR P0001: retroalimentacion_estado_invalido:', 'reporte en analisis: P0001 retroalimentacion_estado_invalido')
  ) as v(sol, error, descripcion);

-- RB-04 · autoria
select matches(pg_temp.retro(6, v.sol), '^ERROR P0001: retroalimentacion_autoevaluacion:', v.descripcion)
  from (values
    (pg_temp.sol(pg_temp.x('a6'), 'placa', 'vehiculo', pg_temp.x('b6'), 'correcto'),
     'un validador sobre su propio reporte: P0001 retroalimentacion_autoevaluacion'),
    (pg_temp.sol(pg_temp.x('a6'), 'placa', 'vehiculo', pg_temp.x('b1'), 'correcto'),
     'la autoria se comprueba antes que el objetivo')
  ) as v(sol, descripcion);

-- RB-05 · objetivo del mismo reporte y con la sugerencia que se evalua
select matches(pg_temp.retro(2, v.sol), '^ERROR P0001: retroalimentacion_objetivo_invalido:', v.descripcion)
  from (values
    (pg_temp.j('vp') || jsonb_build_object('objetivo_id', pg_temp.x('fe')), 'vehiculo inexistente'),
    (pg_temp.j('vp') || jsonb_build_object('objetivo_id', pg_temp.x('b4')),
     'un vehiculo valido de otro expediente se rechaza'),
    (pg_temp.sol(pg_temp.x('a1'), 'tipo_vehiculo', 'vehiculo', pg_temp.x('b4'), 'correcto'),
     'tipo de un vehiculo de otro expediente'),
    (pg_temp.sol(pg_temp.x('a1'), 'color', 'vehiculo', pg_temp.x('b2'), 'correcto'),
     'color sin color observado por el VLM, aunque la ficha registral tenga color'),
    (pg_temp.sol(pg_temp.x('a1'), 'marca', 'vehiculo', pg_temp.x('b2'), 'correcto'),
     'marca sin marca observada por el VLM, aunque la ficha registral tenga marca'),
    (pg_temp.sol(pg_temp.x('a1'), 'vehiculo_objetivo', 'vehiculo', pg_temp.x('b3'), 'correcto'),
     'vehiculo_objetivo sobre un vehiculo que no es el objetivo'),
    (pg_temp.sol(pg_temp.x('a1'), 'infraccion', 'clasificacion', pg_temp.x('c4'), 'correcto'),
     'una propuesta valida de otro expediente se rechaza'),
    (pg_temp.sol(pg_temp.x('a1'), 'infraccion', 'clasificacion', pg_temp.x('c3'), 'correcto'),
     'una clasificacion humana no es una sugerencia del sistema'),
    (pg_temp.sol(pg_temp.x('a1'), 'infraccion', 'clasificacion', pg_temp.x('b1'), 'correcto'),
     'el id de un vehiculo no es una clasificacion'),
    (pg_temp.sol(pg_temp.x('a1'), 'hecho_visual', 'hecho', pg_temp.x('fe'), 'correcto'), 'hecho inexistente'),
    (pg_temp.sol(pg_temp.x('a1'), 'hecho_visual', 'hecho', pg_temp.x('b1'), 'correcto'),
     'el id de un vehiculo no es un hecho'),
    (pg_temp.sol(pg_temp.x('a1'), 'evaluacion_autenticidad', 'score', pg_temp.v('s2'), 'correcto'),
     'un score valido de otro expediente se rechaza'),
    (pg_temp.sol(pg_temp.x('a1'), 'senal', 'senal', pg_temp.v('s1'), 'correcto', null, 'no_existe', pg_temp.v('ev1')),
     'una senal que el score no tiene'),
    (pg_temp.sol(pg_temp.x('a1'), 'senal', 'senal', pg_temp.v('s1'), 'correcto', null, 'moire_fft', pg_temp.v('ev2')),
     'la senal de una evidencia de otro expediente'),
    (pg_temp.sol(pg_temp.x('a1'), 'senal', 'senal', pg_temp.v('s2'), 'correcto', null, 'moire_fft', pg_temp.v('ev1')),
     'una senal de un score de otro expediente'),
    (pg_temp.sol(pg_temp.x('a2'), 'contexto', 'reporte', null, 'correcto', null, 'barrio'),
     'contexto de un reporte sin contexto calculado')
  ) as v(sol, descripcion);

-- RB-07 · valor corregido contra el catalogo vigente y el propio reporte
select matches(pg_temp.retro(2, v.sol), '^ERROR 22023: retroalimentacion_valor_invalido:', v.descripcion)
  from (values
    (pg_temp.sol(pg_temp.x('a1'), 'infraccion', 'clasificacion', pg_temp.x('c1'), 'incorrecto',
                 '{"codigo": "H.99", "literal": null}'), 'un codigo con forma valida que no esta en el catalogo'),
    (pg_temp.sol(pg_temp.x('a1'), 'infraccion', 'clasificacion', pg_temp.x('c1'), 'incorrecto',
                 '{"codigo": "C.02", "literal": "z"}'), 'un literal que el codigo no tiene'),
    (pg_temp.sol(pg_temp.x('a1'), 'infraccion', 'clasificacion', pg_temp.x('c1'), 'incorrecto',
                 '{"codigo": "C.02", "literal": null}'), 'sin literal en un codigo que los tiene'),
    (pg_temp.sol(pg_temp.x('a1'), 'infraccion', 'clasificacion', pg_temp.x('c1'), 'incorrecto',
                 '{"codigo": "C.03", "literal": "a"}'), 'un literal en un codigo que no los tiene'),
    (pg_temp.sol(pg_temp.x('a1'), 'vehiculo_objetivo', 'vehiculo', pg_temp.x('b1'), 'incorrecto',
                 jsonb_build_object('vehiculo_id', pg_temp.x('b4'))), 'el vehiculo corregido es de otro expediente'),
    (pg_temp.sol(pg_temp.x('a1'), 'vehiculo_objetivo', 'vehiculo', pg_temp.x('b1'), 'incorrecto',
                 jsonb_build_object('vehiculo_id', pg_temp.x('b1'))), 'el vehiculo corregido es el mismo objetivo'),
    (pg_temp.sol(pg_temp.x('a1'), 'hecho_visual', 'hecho', pg_temp.x('e1'), 'incorrecto', '{"valor": "roto"}'),
     'un valor fuera de valores_permitidos del hecho'),
    (pg_temp.sol(pg_temp.x('a1'), 'hecho_visual', 'hecho', pg_temp.x('e1'), 'incorrecto', '{"valor": 3}'),
     'un numero en un hecho de texto'),
    (pg_temp.sol(pg_temp.x('a1'), 'hecho_visual', 'hecho', pg_temp.x('e2'), 'incorrecto', '{"valor": "dos"}'),
     'un texto en un hecho numerico')
  ) as v(sol, descripcion);

-- RB-07 · la correccion exige un codigo vigente, no que hoy se opere (aplica): C.03 deja de
-- aplicar por la via humana auditada y sigue siendo una correccion valida.
select set_config('request.jwt.claims', json_build_object('sub', pg_temp.u(3), 'role', 'authenticated')::text, true);
select public.publicar_corpus_cnt(jsonb_build_array(
  jsonb_build_object('op', 'actualizar', 'objeto', 'infraccion', 'codigo', 'C.03',
    'esperado', (select jsonb_build_object('descripcion', descripcion, 'fuente_normativa', fuente_normativa, 'vigente', vigente,
                                           'verificado', verificado, 'aplica', aplica) from public.infracciones where codigo = 'C.03'),
    'nuevo', (select jsonb_build_object('descripcion', descripcion, 'fuente_normativa', fuente_normativa, 'vigente', vigente,
                                        'verificado', verificado, 'aplica', false) from public.infracciones where codigo = 'C.03'))));
select set_config('request.jwt.claims', '', true);
select is((select aplica::text || ':' || vigente::text from public.infracciones where codigo = 'C.03'), 'false:true',
          'fixture: C.03 vigente pero sin aplicar');
select pg_temp.guardar('inf_no_aplica', pg_temp.retro(7, pg_temp.sol(pg_temp.x('a1'), 'infraccion', 'clasificacion',
                                                                     pg_temp.x('c1'), 'incorrecto',
                                                                     '{"codigo": "C.03", "literal": null}')));
select ok(pg_temp.j('inf_no_aplica') is not null,
          'una correccion a un codigo vigente que hoy no aplica se registra: vigente, no aplica');

-- =============================================================================
-- 5. Registro: el servidor copia la sugerencia del objetivo
-- =============================================================================
-- RB-06
select pg_temp.guardar('placa_v2', pg_temp.retro(2, pg_temp.j('vp')));
select ok(pg_temp.j('placa_v2') is not null, 'el validador registra la correccion de la placa del objetivo');
select is(pg_temp.copia('placa_v2'),
          pg_temp.esperado('ocr', null, 'ocr-plate-recognizer', null, null, 1, true),
          'placa: fuente ocr y modelo del OCR; valor_sistema null; distancia 1 y forma valida');
select ok((select to_jsonb(r)::text !~ 'ABC123' from public.retroalimentaciones r
            where r.id = pg_temp.id('placa_v2')::uuid)
          and pg_temp.v('placa_v2') !~ 'ABC123',
          'la placa leida por el OCR no se copia ni a la fila ni a la respuesta');
select is((select jsonb_build_object('reporte_id', r.reporte_id, 'validador_id', r.validador_id, 'campo', r.campo,
                                     'veredicto', r.veredicto, 'valor_corregido', r.valor_corregido,
                                     'comentario', r.comentario, 'reemplaza_id', r.reemplaza_id)
             from public.retroalimentaciones r where r.id = pg_temp.id('placa_v2')::uuid),
          jsonb_build_object('reporte_id', pg_temp.x('a1'), 'validador_id', pg_temp.u(2), 'campo', 'placa',
                             'veredicto', 'incorrecto', 'valor_corregido', jsonb_build_object('placa', 'ABC12D'),
                             'comentario', 'El OCR confundio la ultima letra con un tres.', 'reemplaza_id', null),
          'la fila guarda la persona de la sesion y lo que la persona afirma');
select is((select array_agg(k order by k) from jsonb_object_keys(pg_temp.j('placa_v2')) as k),
          array['anonimizada', 'campo', 'comentario', 'creado_en', 'es_propia', 'fuente', 'id', 'objetivo_clave',
                'objetivo_evidencia_id', 'objetivo_id', 'objetivo_tipo', 'placa_distancia', 'placa_forma_valida',
                'reemplaza_id', 'valor_corregido', 'valor_sistema', 'veredicto', 'vigente'],
          'la respuesta es un item de retroalimentacion_expediente.v1, sin el id de la persona');
select is(pg_temp.j('placa_v2') - array['id', 'creado_en'],
          jsonb_build_object('campo', 'placa', 'objetivo_tipo', 'vehiculo', 'objetivo_id', pg_temp.x('b1'),
                             'objetivo_clave', null, 'objetivo_evidencia_id', null, 'fuente', 'ocr',
                             'veredicto', 'incorrecto', 'valor_sistema', null,
                             'valor_corregido', jsonb_build_object('placa', 'ABC12D'), 'placa_distancia', 1,
                             'placa_forma_valida', true,
                             'comentario', 'El OCR confundio la ultima letra con un tres.',
                             'es_propia', true, 'vigente', true, 'reemplaza_id', null, 'anonimizada', false),
          'la respuesta trae es_propia, vigente y anonimizada');

select pg_temp.guardar(v.clave, pg_temp.retro(v.persona, v.sol))
  from (values
    ('placa_v7',     7, pg_temp.sol(pg_temp.x('a1'), 'placa', 'vehiculo', pg_temp.x('b1'), 'correcto')),
    ('placa_b2',     2, pg_temp.sol(pg_temp.x('a1'), 'placa', 'vehiculo', pg_temp.x('b2'), 'no_evaluable')),
    ('placa_b3',     2, pg_temp.sol(pg_temp.x('a1'), 'placa', 'vehiculo', pg_temp.x('b3'), 'incorrecto',
                                    '{"ilegible": true}')),
    ('tipo_b1',      2, pg_temp.sol(pg_temp.x('a1'), 'tipo_vehiculo', 'vehiculo', pg_temp.x('b1'), 'correcto')),
    ('tipo_decl',    2, pg_temp.sol(pg_temp.x('a1'), 'tipo_vehiculo', 'reporte', null, 'incorrecto',
                                    '{"tipo": "moto"}', 'declarado')),
    ('tipo_disp',    2, pg_temp.sol(pg_temp.x('a1'), 'tipo_vehiculo', 'reporte', null, 'correcto', null,
                                    'dispositivo')),
    ('color',        2, pg_temp.sol(pg_temp.x('a1'), 'color', 'vehiculo', pg_temp.x('b1'), 'incorrecto',
                                    '{"color": "gris"}')),
    ('marca',        2, pg_temp.sol(pg_temp.x('a1'), 'marca', 'vehiculo', pg_temp.x('b1'), 'correcto')),
    ('vobj',         2, pg_temp.sol(pg_temp.x('a1'), 'vehiculo_objetivo', 'vehiculo', pg_temp.x('b1'), 'incorrecto',
                                    jsonb_build_object('vehiculo_id', pg_temp.x('b3')))),
    ('inf_vlm',      2, pg_temp.sol(pg_temp.x('a1'), 'infraccion', 'clasificacion', pg_temp.x('c1'), 'parcial',
                                    '{"codigo": "C.02", "literal": "b"}')),
    ('inf_motor',    2, pg_temp.sol(pg_temp.x('a1'), 'infraccion', 'clasificacion', pg_temp.x('c2'), 'incorrecto',
                                    '{"codigo": "C.03", "literal": null}')),
    ('hecho',        2, pg_temp.sol(pg_temp.x('a1'), 'hecho_visual', 'hecho', pg_temp.x('e1'), 'incorrecto',
                                    '{"valor": "presente"}')),
    ('hecho_num',    2, pg_temp.sol(pg_temp.x('a1'), 'hecho_visual', 'hecho', pg_temp.x('e2'), 'incorrecto',
                                    '{"valor": 3}')),
    ('autenticidad', 2, pg_temp.sol(pg_temp.x('a1'), 'evaluacion_autenticidad', 'score', pg_temp.v('s1'), 'correcto')),
    ('senal',        2, pg_temp.sol(pg_temp.x('a1'), 'senal', 'senal', pg_temp.v('s1'), 'incorrecto', null,
                                    'moire_fft', pg_temp.v('ev1'))),
    ('ctx_barrio',   2, pg_temp.sol(pg_temp.x('a1'), 'contexto', 'reporte', null, 'incorrecto', null, 'barrio',
                                    null, 'El barrio es otro.')),
    ('ctx_via',      2, pg_temp.sol(pg_temp.x('a1'), 'contexto', 'reporte', null, 'correcto', null, 'via')),
    ('ctx_luz',      2, pg_temp.sol(pg_temp.x('a1'), 'contexto', 'reporte', null, 'correcto', null, 'luz')),
    ('ctx_clima',    2, pg_temp.sol(pg_temp.x('a1'), 'contexto', 'reporte', null, 'no_evaluable', null, 'clima')),
    ('otro',         2, pg_temp.sol(pg_temp.x('a1'), 'otro', 'reporte', null, 'no_evaluable', null, null, null,
                                    'La foto se tomo de noche.')),
    ('descartado',   2, pg_temp.sol(pg_temp.x('a5'), 'evaluacion_autenticidad', 'score', pg_temp.v('s5'),
                                    'incorrecto', '{"autenticidad": "autentica"}'))
  ) as v(clave, persona, sol);

select is(pg_temp.copia(v.clave), v.esperado, v.descripcion)
  from (values
    ('placa_v7', pg_temp.esperado('ocr', null, 'ocr-plate-recognizer', null, null, 0, true),
     'otra persona confirma la misma placa sin reemplazar nada: distancia 0'),
    ('placa_b2', pg_temp.esperado('ocr', null, 'ocr-plate-recognizer', null, null, null, false),
     'placa no leida: sin distancia y forma no valida'),
    ('placa_b3', pg_temp.esperado('ocr', null, 'ocr-plate-recognizer', null, null, null, true),
     'placa ilegible para la persona: sin distancia'),
    ('tipo_b1', pg_temp.esperado('analisis', '{"tipo": "carro"}'),
     'tipo de un vehiculo: fuente analisis con el tipo del analisis'),
    ('tipo_decl', pg_temp.esperado('declarado', '{"tipo": "carro"}'),
     'tipo declarado: fuente declarado con el tipo que declaro el ciudadano'),
    ('tipo_disp', pg_temp.esperado('dispositivo', '{"tipo": "moto"}'),
     'tipo del dispositivo: la clase del detector del navegador en el vocabulario del sistema'),
    ('color', pg_temp.esperado('vlm', '{"color": "blanco"}', null, 'atributos_vehiculo.v1'),
     'color: lo observado por el VLM (fuente vlm), normalizado al vocabulario; nunca la ficha registral'),
    ('marca', pg_temp.esperado('vlm', '{"marca": "Mazda"}', null, 'atributos_vehiculo.v1'),
     'marca: lo observado por el VLM (fuente vlm); nunca la ficha registral'),
    ('vobj', pg_temp.esperado('analisis', jsonb_build_object('vehiculo_id', pg_temp.x('b1'))),
     'vehiculo objetivo: fuente analisis con el objetivo que eligio el sistema'),
    ('inf_vlm', pg_temp.esperado('vlm', '{"codigo": "C.02", "literal": "a"}', 'vlm-innti-dev',
                                 'clasificacion.v1', pg_temp.v('an1')),
     'infraccion del VLM: codigo y literal, modelo, prompt y analisis de la propuesta'),
    ('inf_motor', pg_temp.esperado('motor_reglas', '{"codigo": "C.14", "literal": null}', 'motor-reglas-pico-placa',
                                   null, pg_temp.v('an1')),
     'infraccion del motor de reglas: fuente motor_reglas'),
    ('hecho', pg_temp.esperado('neurocnt_percepcion', '{"valor": "ausente"}', 'neurocnt-vlm-innti-dev',
                               pg_temp.prompt_vlm(), pg_temp.v('an1')),
     'hecho visual: fuente neurocnt_percepcion con el modelo y el prompt de la extraccion'),
    ('hecho_num', pg_temp.esperado('neurocnt_percepcion', '{"valor": 2}', 'neurocnt-vlm-innti-dev',
                                   pg_temp.prompt_vlm(), pg_temp.v('an1')),
     'hecho numerico: el valor del catalogo es un numero'),
    ('autenticidad', pg_temp.esperado('pixelguard', '{"autenticidad": "autentica"}', null, null, pg_temp.v('an1')),
     'evaluacion de autenticidad: banda aceptar = autentica'),
    ('senal', pg_temp.esperado('pixelguard', '{"valor": 0.20}', 'recaptura-fft-gb', null, pg_temp.v('an1')),
     'senal: fuente pixelguard con el valor medido y el modelo de la senal'),
    ('ctx_barrio', pg_temp.esperado('contexto', '{"valor": "Laureles"}'), 'contexto barrio'),
    ('ctx_via', pg_temp.esperado('contexto', '{"valor": "Calle 10 # 43-12"}'), 'contexto via'),
    ('ctx_luz', pg_temp.esperado('contexto', '{"valor": "dia"}'), 'contexto luz'),
    ('ctx_clima', pg_temp.esperado('contexto', '{"valor": 3}'), 'contexto clima'),
    ('otro', pg_temp.esperado('sistema', null), 'otro: fuente sistema sin valor'),
    ('descartado', pg_temp.esperado('pixelguard', '{"autenticidad": "manipulada"}', null, null, pg_temp.v('an5')),
     'un reporte descartado por el score admite retroalimentacion: banda descartar = manipulada')
  ) as v(clave, esperado, descripcion);

select ok(not exists (select 1 from public.retroalimentaciones r
                      where r.reporte_id::text like '11500000-%' and r.valor_sistema::text ~* '(rojo|renault|azul|chevrolet)'),
          'la ficha registral (RUNT) nunca es el valor del sistema');

-- =============================================================================
-- 6. Vigente propia y reemplazo
-- =============================================================================
-- RB-09
select matches(pg_temp.retro(2, v.sol), '^ERROR P0001: retroalimentacion_desactualizada:', v.descripcion)
  from (values
    (pg_temp.j('vp'), 'la misma persona, campo y objetivo sin reemplaza_id'),
    (pg_temp.j('vp') || jsonb_build_object('reemplaza_id', pg_temp.x('fd')), 'reemplaza_id que no existe'),
    (pg_temp.j('vp') || jsonb_build_object('reemplaza_id', pg_temp.id('placa_v7')),
     'la vigente de otra persona no se reemplaza'),
    (pg_temp.j('vp') || jsonb_build_object('reemplaza_id', pg_temp.id('tipo_b1')),
     'la vigente propia de otro campo no se reemplaza')
  ) as v(sol, descripcion);
select pg_temp.guardar('placa_v2b', pg_temp.retro(2, pg_temp.j('vp') ||
         jsonb_build_object('veredicto', 'parcial', 'valor_corregido', jsonb_build_object('placa', 'ABC12B'),
                            'reemplaza_id', pg_temp.id('placa_v2'))));
select is((select jsonb_build_object('reemplaza_id', r.reemplaza_id, 'veredicto', r.veredicto,
                                     'placa_distancia', r.placa_distancia)
             from public.retroalimentaciones r where r.id = pg_temp.id('placa_v2b')::uuid),
          jsonb_build_object('reemplaza_id', pg_temp.id('placa_v2'), 'veredicto', 'parcial', 'placa_distancia', 1),
          'con reemplaza_id = la vigente propia se registra una fila nueva que la nombra');
select is((select jsonb_build_object('veredicto', r.veredicto, 'valor_corregido', r.valor_corregido)
             from public.retroalimentaciones r where r.id = pg_temp.id('placa_v2')::uuid),
          '{"veredicto": "incorrecto", "valor_corregido": {"placa": "ABC12D"}}'::jsonb,
          'la reemplazada no se modifica');
select matches(pg_temp.retro(2, pg_temp.j('vp') || jsonb_build_object('reemplaza_id', pg_temp.id('placa_v2'))),
               '^ERROR P0001: retroalimentacion_desactualizada:', 'la reemplazada ya no es la vigente');
select matches(pg_temp.retro(2, pg_temp.sol(pg_temp.x('a1'), 'infraccion', 'clasificacion', pg_temp.x('c1'),
                                            'incorrecto', '{"codigo": "H.99", "literal": null}', null, null, null,
                                            pg_temp.x('fd'))),
               '^ERROR 22023: retroalimentacion_valor_invalido:', 'el valor se comprueba antes que la vigente');

-- =============================================================================
-- 7. Limite de 120 por persona en 60 minutos
-- =============================================================================
-- RB-10
select pg_temp.guardar('admin_1', pg_temp.retro(3, pg_temp.sol(pg_temp.x('a1'), 'tipo_vehiculo', 'vehiculo',
                                                               pg_temp.x('b3'), 'correcto')));
select ok(pg_temp.j('admin_1') is not null, 'el administrador registra retroalimentacion');
select is(pg_temp.cadena(3, pg_temp.x('a2'), 119), 119, '119 mas en la misma hora: 120 en total');
select matches(pg_temp.retro(3, pg_temp.sol(pg_temp.x('a2'), 'otro', 'reporte', null, 'no_evaluable', null, null,
                                            null, 'La 121', pg_temp.id('cadena_ultima'))),
               '^ERROR P0001: retroalimentacion_limite:', 'la 121 en 60 minutos: P0001 retroalimentacion_limite');
select matches(pg_temp.retro(3, pg_temp.sol(pg_temp.x('a2'), 'otro', 'reporte', null, 'no_evaluable', null, null,
                                            null, 'Sin reemplazo')),
               '^ERROR P0001: retroalimentacion_desactualizada:', 'el reemplazo se comprueba antes que el limite');
select is((select count(*)::int from public.retroalimentaciones where validador_id = pg_temp.u(3)::uuid), 120,
          'la que excede el limite no se guarda');
select ok(pg_temp.retro(7, pg_temp.sol(pg_temp.x('a2'), 'placa', 'vehiculo', pg_temp.x('b4'), 'correcto'))
            !~ '^ERROR', 'el limite es por persona: otro validador sigue registrando');

-- =============================================================================
-- 8. Auditoria sin placa ni comentario y ninguna custodia
-- =============================================================================
-- RB-11
select is(
  (select count(*)::int from public.retroalimentaciones r
    where r.reporte_id::text like '11500000-%'
      and (select count(*) from public.auditoria_log a
            where a.accion = 'retroalimentacion.registrada' and a.objeto_id = r.id) <> 1),
  0, 'cada retroalimentacion registrada deja exactamente una fila retroalimentacion.registrada');
select is(
  (select count(*)::int from public.auditoria_log a
    where a.accion = 'retroalimentacion.registrada' and a.reporte_id::text like '11500000-%'),
  (select count(*)::int from public.retroalimentaciones r where r.reporte_id::text like '11500000-%'),
  'los intentos rechazados no dejan auditoria');
select ok(
  (select bool_and(a.detalle = jsonb_build_object('campo', r.campo, 'veredicto', r.veredicto, 'fuente', r.fuente)
                   and a.actor_id = r.validador_id and a.reporte_id = r.reporte_id
                   and a.objeto_tipo = 'retroalimentacion' and a.resultado = 'ok'
                   and a.actor_tipo::text = case when r.validador_id = pg_temp.u(3)::uuid then 'administrador'
                                                 else 'validador' end)
     from public.retroalimentaciones r
     join public.auditoria_log a on a.objeto_id = r.id and a.accion = 'retroalimentacion.registrada'
    where r.reporte_id::text like '11500000-%'),
  'la auditoria lleva solo {campo, veredicto, fuente}, la persona, su rol y el reporte');
select ok(not exists (
  select 1 from public.auditoria_log a
   where a.accion = 'retroalimentacion.registrada' and a.reporte_id::text like '11500000-%'
     and to_jsonb(a)::text ~ '(ABC12|ABC123|XYZ12A|OCR confundio|barrio es otro|Nota de la prueba)'),
  'la auditoria no contiene placas ni comentarios');
select is((select count(*)::text from public.custodia_eventos where reporte_id::text like '11500000-%'),
          pg_temp.v('custodia_antes'), 'registrar retroalimentacion no emite ningun evento de custodia');

-- =============================================================================
-- 9. Lectura sin identificar a las personas
-- =============================================================================
-- RB-12
select pg_temp.guardar('lec_v2', pg_temp.leer(2, pg_temp.x('a1')));
select pg_temp.guardar('lec_v7', pg_temp.leer(7, pg_temp.x('a1')));
select pg_temp.guardar('lec_a3', pg_temp.leer(3, pg_temp.x('a1')));
select is(pg_temp.j('lec_v2') - array['generado_en', 'items'],
          jsonb_build_object('version', 1, 'reporte_id', pg_temp.x('a1')),
          'retroalimentaciones_reporte entrega retroalimentacion_expediente.v1 del reporte');
select is((select array_agg(it ->> 'id' order by o) from jsonb_array_elements(pg_temp.j('lec_v2') -> 'items')
                                                         with ordinality as e(it, o)),
          (select array_agg(r.id::text order by r.creado_en, r.id) from public.retroalimentaciones r
            where r.reporte_id = pg_temp.x('a1')::uuid),
          'trae la de todo el equipo, vigente y reemplazada, por creado_en e id');
select is((select array_agg((it ->> 'es_propia')::boolean order by o)
             from jsonb_array_elements(pg_temp.j('lec_v2') -> 'items') with ordinality as e(it, o)),
          (select array_agg(r.validador_id = pg_temp.u(2)::uuid order by r.creado_en, r.id)
             from public.retroalimentaciones r where r.reporte_id = pg_temp.x('a1')::uuid),
          'es_propia distingue lo propio para el validador 2');
select is((select array_agg((it ->> 'es_propia')::boolean order by o)
             from jsonb_array_elements(pg_temp.j('lec_v7') -> 'items') with ordinality as e(it, o)),
          (select array_agg(r.validador_id = pg_temp.u(7)::uuid order by r.creado_en, r.id)
             from public.retroalimentaciones r where r.reporte_id = pg_temp.x('a1')::uuid),
          'y para el validador 7');
select is((select count(*)::int from jsonb_array_elements(pg_temp.j('lec_a3') -> 'items') as e(it)
            where (it ->> 'es_propia')::boolean),
          1, 'y para el administrador, que ve todo el equipo');
select ok(pg_temp.v('lec_v2') !~ (pg_temp.u(2) || '|' || pg_temp.u(3) || '|' || pg_temp.u(7) || '|' || pg_temp.u(1)),
          'la lectura no contiene el id de ninguna persona');
select is((select array_agg(it ->> 'id' order by it ->> 'id')
             from jsonb_array_elements(pg_temp.j('lec_v2') -> 'items') as e(it)
            where not (it ->> 'vigente')::boolean),
          array[pg_temp.id('placa_v2')], 'solo la reemplazada figura como no vigente');
select is((select it from jsonb_array_elements(pg_temp.j('lec_v2') -> 'items') as e(it)
            where it ->> 'id' = pg_temp.id('placa_v2b')) - array['creado_en'],
          pg_temp.j('placa_v2b') - array['creado_en'],
          'cada item es el que devolvio el registro');
select is(jsonb_array_length(pg_temp.leer(2, pg_temp.x('a4'))::jsonb -> 'items'), 0,
          'un reporte sin retroalimentacion devuelve items vacio');
select matches(v.res, v.error, v.descripcion)
  from (values
    (pg_temp.leer(1, pg_temp.x('a1')), '^ERROR 42501: retroalimentacion_no_autorizada:', 'el ciudadano autor no la lee'),
    (pg_temp.leer(4, pg_temp.x('a1')), '^ERROR 42501: retroalimentacion_no_autorizada:', 'otro ciudadano no la lee'),
    (pg_temp.leer(5, pg_temp.x('a1'), true), '^ERROR 42501: retroalimentacion_no_autorizada:',
     'una sesion anonima no la lee'),
    (pg_temp.leer(2, pg_temp.x('a1'), true), '^ERROR 42501: retroalimentacion_no_autorizada:',
     'una cuenta de validacion en sesion anonima no la lee'),
    (pg_temp.como('authenticated', null, format('select public.retroalimentaciones_reporte(%L::uuid)::text', pg_temp.x('a1'))),
     '^ERROR 42501: retroalimentacion_no_autorizada:', 'sin sesion no se lee'),
    (pg_temp.como('anon', null, format('select public.retroalimentaciones_reporte(%L::uuid)::text', pg_temp.x('a1'))),
     '^ERROR 42501', 'anon no ejecuta retroalimentaciones_reporte'),
    (pg_temp.como('qtpillo_api', null, format('select public.retroalimentaciones_reporte(%L::uuid)::text', pg_temp.x('a1'))),
     '^ERROR 42501', 'qtpillo_api no ejecuta retroalimentaciones_reporte'),
    (pg_temp.como('authenticated', pg_temp.u(2), 'select public.retroalimentaciones_reporte(null)::text'),
     '^ERROR P0001: retroalimentacion_objetivo_invalido:', 'el reporte es obligatorio')
  ) as v(res, error, descripcion);

-- =============================================================================
-- 10. Inmutabilidad
-- =============================================================================
-- RB-13
select matches(pg_temp.como('postgres', null, v.sql), '^ERROR P0001: retroalimentacion_inmutable:', v.descripcion)
  from (values
    (format('update public.retroalimentaciones set veredicto = %L where id = %L returning id::text',
            'correcto', pg_temp.id('placa_v2')), 'ni el owner cambia un veredicto'),
    (format('update public.retroalimentaciones set comentario = null, anonimizado_en = now() where id = %L returning id::text',
            pg_temp.id('placa_v2')), 'la anonimizacion solo vale con el reporte purgado'),
    (format('delete from public.retroalimentaciones where id = %L returning id::text', pg_temp.id('placa_v2')),
     'ni el owner borra una retroalimentacion'),
    (format($s$insert into public.retroalimentaciones (reporte_id, validador_id, campo, objetivo_tipo, objetivo_id,
                 fuente, veredicto, anonimizado_en)
               values (%L, %L, 'tipo_vehiculo', 'vehiculo', %L, 'analisis', 'correcto', now()) returning id::text$s$,
            pg_temp.x('a2'), pg_temp.u(7), pg_temp.x('b4')),
     'una retroalimentacion nace sin anonimizar')
  ) as v(sql, descripcion);

-- =============================================================================
-- 11. Retencion: la purga del reporte anula placa corregida, comentario y contexto copiado
-- =============================================================================
-- RB-13
create temp table antes115 as
select r.id, r.campo, r.valor_corregido, r.valor_sistema,
       to_jsonb(r) - array['comentario', 'valor_corregido', 'valor_sistema', 'anonimizado_en'] as resto
  from public.retroalimentaciones r where r.reporte_id::text like '11500000-%';
insert into public.decisiones (reporte_id, validador_id, accion, score_id, codigo_confirmado, literal_confirmado,
                               motivo, via)
values (pg_temp.x('a1')::uuid, pg_temp.u(2)::uuid, 'aprobar', pg_temp.v('s1')::uuid, 'C.02', 'a',
        'Motivo centinela de la prueba 115.', 'backoffice');
select ok((select estado = 'aprobado' from public.reportes where id = pg_temp.x('a1')::uuid),
          'fixture: a1 aprobado por el validador 2');
select is(pg_temp.retro(7, pg_temp.sol(pg_temp.x('a1'), 'marca', 'vehiculo', pg_temp.x('b1'), 'correcto')) ~ '^\{',
          true, 'un reporte aprobado admite retroalimentacion');
select pg_temp.guardar('color_v7', pg_temp.retro(7, pg_temp.sol(pg_temp.x('a1'), 'color', 'vehiculo', pg_temp.x('b1'),
                                                                'correcto', null, null, null,
                                                                'Comentario que la retencion borra.')));
insert into antes115
select r.id, r.campo, r.valor_corregido, r.valor_sistema,
       to_jsonb(r) - array['comentario', 'valor_corregido', 'valor_sistema', 'anonimizado_en']
  from public.retroalimentaciones r
 where r.reporte_id = pg_temp.x('a1')::uuid and r.id not in (select id from antes115);
update public.reportes
   set decision_final_en = now() - interval '400 days', estado_cambiado_en = now() - interval '400 days'
 where id = pg_temp.x('a1')::uuid;
select lives_ok($$select public.ejecutar_retencion(true)$$, 'ejecutar_retencion(simular := true) corre sin red');
select is((select estado from public.reportes where id = pg_temp.x('a1')::uuid), 'purgado'::public.estado_reporte,
          'a1 queda purgado');
select is((select count(*)::int from public.retroalimentaciones
            where reporte_id = pg_temp.x('a1')::uuid and anonimizado_en is null), 0,
          'todas las retroalimentaciones de a1 quedan anonimizadas');
select is((select count(*)::int from public.retroalimentaciones
            where reporte_id = pg_temp.x('a1')::uuid and comentario is not null), 0,
          'ningun comentario sobrevive a la purga');
select is((select count(*)::int from public.retroalimentaciones
            where reporte_id = pg_temp.x('a1')::uuid and valor_corregido ? 'placa'), 0,
          'ninguna placa corregida sobrevive a la purga');
select is((select valor_corregido from public.retroalimentaciones where id = pg_temp.id('placa_b3')::uuid),
          '{"ilegible": true}'::jsonb, 'ilegible no es una placa: se conserva');
select is((select count(*)::int from public.retroalimentaciones
            where reporte_id = pg_temp.x('a1')::uuid and campo = 'contexto' and valor_sistema is not null), 0,
          'el contexto copiado (via, barrio, luz, clima) se anula como contexto_reporte');
select is(
  (select count(*)::int from public.retroalimentaciones r join antes115 a on a.id = r.id
    where (to_jsonb(r) - array['comentario', 'valor_corregido', 'valor_sistema', 'anonimizado_en']) <> a.resto
       or (r.campo <> 'contexto' and r.valor_sistema is distinct from a.valor_sistema)
       or (not (r.campo = 'placa' and a.valor_corregido ? 'placa')
           and r.valor_corregido is distinct from a.valor_corregido)),
  0, 'la purga no cambia nada mas: veredicto, fuente, objetivo, valor del sistema y fechas intactos');
select is((select count(*)::int from public.retroalimentaciones
            where reporte_id = pg_temp.x('a2')::uuid and anonimizado_en is not null), 0,
          'las retroalimentaciones de otros reportes no se tocan');
select ok(exists (
  select 1 from public.custodia_eventos c
   where c.reporte_id = pg_temp.x('a1')::uuid and c.accion = 'retencion_datos_anonimizados'
     and c.payload -> 'campos' ? 'retroalimentacion_placa_corregida'
     and c.payload -> 'campos' ? 'retroalimentacion_comentario'
     and (c.payload ->> 'retroalimentaciones')::int =
         (select count(*) from public.retroalimentaciones where reporte_id = pg_temp.x('a1')::uuid)),
  'la cadena deja constancia de la anonimizacion con el numero de retroalimentaciones');
select matches(pg_temp.retro(2, pg_temp.sol(pg_temp.x('a1'), 'tipo_vehiculo', 'vehiculo', pg_temp.x('b2'), 'correcto')),
               '^ERROR P0001: retroalimentacion_estado_invalido:',
               'reporte purgado: P0001 retroalimentacion_estado_invalido');
select ok((select bool_and((it ->> 'anonimizada')::boolean and it -> 'comentario' = 'null'::jsonb)
             from jsonb_array_elements(pg_temp.leer(2, pg_temp.x('a1'))::jsonb -> 'items') as e(it)),
          'la lectura del reporte purgado marca todo anonimizado y sin comentarios');
select matches(pg_temp.como('postgres', null, v.sql), '^ERROR P0001: retroalimentacion_inmutable:', v.descripcion)
  from (values
    (format('update public.retroalimentaciones set veredicto = %L where id = %L returning id::text',
            'correcto', pg_temp.id('placa_v2b')), 'tras la purga tampoco cambia un veredicto'),
    (format('update public.retroalimentaciones set anonimizado_en = now() where id = %L returning id::text',
            pg_temp.id('placa_v2b')), 'la anonimizacion ocurre una sola vez'),
    (format('delete from public.retroalimentaciones where id = %L returning id::text', pg_temp.id('placa_v2b')),
     'tras la purga tampoco se borra')
  ) as v(sql, descripcion);

-- La base fija creado_en: ni el owner registra una fila con fecha pasada (el limite no se elude).
select pg_temp.guardar('directa', pg_temp.como('postgres', null, format(
  $s$insert into public.retroalimentaciones (reporte_id, validador_id, campo, objetivo_tipo, objetivo_id, fuente,
                                             veredicto, creado_en)
     values (%L, %L, 'tipo_vehiculo', 'vehiculo', %L, 'analisis', 'correcto', now() - interval '2 hours')
     returning jsonb_build_object('id', id)::text$s$, pg_temp.x('a2'), pg_temp.u(7), pg_temp.x('b4'))));
select ok((select creado_en > now() - interval '1 minute' from public.retroalimentaciones
            where id = pg_temp.id('directa')::uuid),
          'creado_en lo fija la base al insertar');

select * from finish();
rollback;

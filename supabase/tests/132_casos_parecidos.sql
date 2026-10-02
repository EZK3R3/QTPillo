-- =============================================================================
-- QTPillo · test 132 · casos parecidos ya decididos por el equipo
-- Cubre RC-01 (sdd/reto1-expediente-validador/spec; DA-66, DA-67, DA-90) · valida lote 132
-- Garantia: casos_parecidos(reporte, origen default real) es SECURITY DEFINER, STABLE, con
-- search_path vacio y una sola firma; la ejecutan authenticated y qtpillo_worker, y dentro solo
-- validacion y administracion con cuenta o el rol de conexion qtpillo_worker pasan (42501
-- casos_parecidos_no_autorizado para ciudadanos, sesiones anonimas y sin sesion, antes que
-- cualquier parametro); P0001 origen_invalido y casos_parecidos_reporte_inexistente.
-- casos_parecidos_firma no la ejecuta nadie. La firma de un reporte es la propuesta del sistema
-- (la vigente no humana, la que tuvo delante la ultima decision o la ultima no humana con
-- codigo) con su codigo, literal, fuente, el tipo del vehiculo objetivo (o el declarado) y los
-- hechos clave de la ultima extraccion valida. El universo son los otros reportes cuyo score
-- vigente sale de un analisis del mismo origen (DA-67) con ultima decision aprobar o rechazar;
-- se responde con el primer nivel (1: codigo, literal, fuente, tipo y hechos; 2: codigo,
-- literal y tipo; 3: codigo) que reune k = greatest(5, k_minimo de mapa_calor) casos, con la
-- firma recortada a ese nivel, los grupos por ultima decision de al menos k casos de mayor a
-- menor y el resto en otros; sin propuesta o sin k casos la respuesta va suprimida. La salida
-- no lleva ids, placas, fechas (salvo generado_en), textos ni coordenadas.
-- En el arnes pg_jsonschema es un stub: la validacion de las salidas contra casos_parecidos.v1
-- se omite con skip y corre en Supabase con la copia literal.
-- =============================================================================
begin;
select plan(80);

-- Preparacion exclusiva de pruebas: membresias para ejecutar como los roles de conexion y un
-- limite de ingesta holgado (los reportes se insertan directamente); se revierten con el
-- ROLLBACK final.
grant qtpillo_worker, qtpillo_api to postgres;
do $$
begin
  if exists (select 1 from pg_roles where rolname = 'qtpillo_simulador') then
    execute 'grant qtpillo_simulador to postgres';
  end if;
end
$$;
update public.configuraciones set vigente_hasta = now()
 where clave = 'limites_ingesta' and vigente_hasta is null;
insert into public.configuraciones (clave, version, valor, descripcion)
select 'limites_ingesta', max(version) + 1,
       '{"version":1,"ventana_minutos":60,"max_por_autor":1000,"max_por_dispositivo":1000}',
       'limite de prueba 117'
  from public.configuraciones where clave = 'limites_ingesta';

-- 1 ciudadano autor · 2 validador · 3 administrador · 4 ciudadano con sesion anonima
insert into auth.users (instance_id, id, aud, role, email, created_at, updated_at, is_anonymous)
select '00000000-0000-0000-0000-000000000000', ('11700000-0000-4000-8000-00000000000' || n)::uuid,
       'authenticated', 'authenticated', case when n = 4 then null else 'u' || n || '@t117.test' end,
       now(), now(), n = 4
  from generate_series(1, 4) as n
on conflict (id) do nothing;
update public.perfiles set rol = 'validador'     where id = '11700000-0000-4000-8000-000000000002';
update public.perfiles set rol = 'administrador' where id = '11700000-0000-4000-8000-000000000003';

create temp table t117 (clave text primary key, valor text);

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
language sql immutable as $f$ select '11700000-0000-4000-8000-00000000000' || p_n $f$;
create function pg_temp.x(p_sufijo text) returns text
language sql immutable as $f$ select '11700000-0000-4000-8000-' || lpad(p_sufijo, 12, '0') $f$;
-- guardar(clave, texto) guarda una respuesta y la devuelve; j(clave) la lee como jsonb (null si
-- fue un error); id(clave) es el id de la retroalimentacion guardada.
create function pg_temp.guardar(p_clave text, p_valor text) returns text
language sql as $f$
  insert into t117 (clave, valor) values (p_clave, p_valor)
  on conflict (clave) do update set valor = excluded.valor
  returning valor;
$f$;
create function pg_temp.j(p_clave text) returns jsonb
language plpgsql as $f$
declare v text;
begin
  select t.valor into v from t117 t where t.clave = p_clave;
  return v::jsonb;
exception when others then
  return null;
end $f$;
create function pg_temp.id(p_clave text) returns text
language sql as $f$ select pg_temp.j(p_clave) ->> 'id' $f$;
create function pg_temp.v(p_clave text) returns text
language sql as $f$ select t.valor from t117 t where t.clave = p_clave $f$;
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
     set estado = 'en_proceso', worker_id = 'w-test-117',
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
         'Razonamiento centinela de la prueba 117', true,
         (select m.id from public.modelos_ia m
           where m.clave = case p_fuente when 'vlm' then 'vlm-innti-dev' when 'motor_reglas' then 'motor-reglas-pico-placa' end),
         case when p_fuente = 'vlm' then 'clasificacion.v1' end, '{}'::jsonb,
         case when p_fuente = 'motor_reglas' then '{"regla_verificada":false,"aplica":true}'::jsonb
              else '{}'::jsonb end,
         case when p_fuente = 'humano' then pg_temp.u(2)::uuid end
    from public.analisis a where a.id = p_ana;
$f$;
-- reporte(id, tipo declarado): reporte del ciudadano 1, insertado como postgres.
create function pg_temp.reporte(p_id text, p_tipo public.tipo_vehiculo default null)
returns void language sql as $f$
  insert into public.reportes (id, autor_id, ubicacion, aviso_legal_id, consentimiento_hash, tipo_vehiculo_declarado)
  values (pg_temp.x(p_id)::uuid, pg_temp.u(1)::uuid,
          extensions.st_setsrid(extensions.st_makepoint(-75.5812, 6.2442), 4326)::extensions.geography,
          (select id from public.avisos_legales where vigente_hasta is null),
          (select sha256 from public.avisos_legales where vigente_hasta is null), p_tipo);
$f$;
-- caso(id, fuente, codigo, literal, tipo, real, completar, declarado): reporte con score 80 y,
-- si hay fuente, la propuesta 2<id>; con tipo, el vehiculo objetivo 1<id> de ese tipo y con una
-- placa. Sin completar, la corrida queda abierta.
create function pg_temp.caso(p_id text, p_fuente public.fuente_clasificacion, p_codigo text, p_literal text,
                             p_tipo public.tipo_vehiculo, p_real boolean default true,
                             p_completar boolean default true, p_declarado public.tipo_vehiculo default null)
returns uuid language plpgsql as $f$
declare
  v_ana uuid;
begin
  perform pg_temp.reporte(p_id, p_declarado);
  v_ana := pg_temp.puntuar(pg_temp.x(p_id), 80, false, p_real);
  if p_tipo is not null then
    perform pg_temp.vehiculo(pg_temp.x('1' || p_id), pg_temp.x(p_id), true, p_tipo, 'ABC123');
  end if;
  if p_fuente is not null then
    perform pg_temp.clasificar(pg_temp.x('2' || p_id), v_ana, p_fuente, p_codigo, p_literal);
  end if;
  if p_completar then
    update public.analisis set estado = 'completado' where id = v_ana;
  end if;
  perform pg_temp.guardar('an_' || p_id, v_ana::text);
  return v_ana;
end $f$;
-- decidir(id, accion, codigo, literal, con_propuesta): decision del validador 2; con_propuesta
-- nombra la propuesta 2<id> que tuvo delante.
create function pg_temp.decidir(p_id text, p_accion public.accion_decision, p_codigo text default null,
                                p_literal text default null, p_con_propuesta boolean default false)
returns void language sql as $f$
  insert into public.decisiones (reporte_id, validador_id, accion, score_id, clasificacion_ia_id, codigo_confirmado,
                                 literal_confirmado, categoria_motivo, motivo, via)
  select r.id, pg_temp.u(2)::uuid, p_accion, r.score_vigente_id,
         case when p_con_propuesta then pg_temp.x('2' || p_id)::uuid end, p_codigo, p_literal,
         case p_accion when 'rechazar' then 'evidencia_insuficiente'::public.categoria_motivo
                       when 'devolver' then 'datos_incompletos'::public.categoria_motivo end,
         'Motivo centinela de la prueba 117.', 'backoffice'
    from public.reportes r where r.id = pg_temp.x(p_id)::uuid;
$f$;
-- hechos(id): extraccion visual valida de NeuroCNT sobre la redactada del reporte, con casco
-- ausente, personas 2 y un hecho indeterminado; la corrida del reporte debe estar abierta.
create function pg_temp.hechos(p_id text) returns void
language plpgsql as $f$
declare
  v_ana uuid := pg_temp.v('an_' || p_id)::uuid;
  v_eje uuid;
  v_red uuid := pg_temp.evidencia(pg_temp.x(p_id), 'redactada');
  v_ext uuid := pg_temp.x('3' || p_id)::uuid;
begin
  v_eje := public.registrar_neurocnt(v_ana, pg_temp.x(p_id)::uuid,
                                     (select pipeline_version from public.analisis where id = v_ana), 'test117');
  perform public.tomar_neurocnt('test117-worker');
  perform set_config('qtpillo.neurocnt_token', (select token::text from public.neurocnt_ejecuciones where id = v_eje), true);
  insert into public.extracciones_visuales (id, ejecucion_id, modelo_id, prompt_version, schema_version, entrada_canonica)
  select v_ext, v_eje, m.id, m.prompt_version, 'neurocnt_hechos_visuales.v1',
         jsonb_build_object('schema_version', 'neurocnt_solicitud_visual.v1',
           'extraccion_id', v_ext, 'modelo_id', m.id,
           'prompt_version', m.prompt_version, 'schema_salida', 'neurocnt_hechos_visuales.v1',
           'catalogo_version', 1,
           'evidencias', jsonb_build_array(jsonb_build_object(
             'evidencia_id', v_red, 'orden', 1, 'transformacion_version', 'redaccion.v1',
             'mime_type', 'image/jpeg', 'bytes', 500, 'longitud_px', 100, 'altura_px', 100)),
           'catalogo', (select jsonb_agg(to_jsonb(h) - 'activo') from public.hechos_catalogo h
                         where h.clave in ('conductor.casco', 'personas.cantidad', 'calzada.bloqueada')
                           and h.version = 1))
    from public.modelos_ia m where m.clave = 'neurocnt-vlm-innti-dev';
  insert into public.extraccion_evidencias values (v_ext, v_red, 1);
  insert into public.hechos_visuales (id, extraccion_id, orden, clave, catalogo_version, valor_texto, valor_numero,
                                      indeterminado, confianza)
  values (pg_temp.x('4' || p_id)::uuid, v_ext, 1, 'personas.cantidad', 1, null,      2,    false, 0.80),
         (pg_temp.x('5' || p_id)::uuid, v_ext, 2, 'conductor.casco',   1, 'ausente', null, false, 0.93),
         (pg_temp.x('6' || p_id)::uuid, v_ext, 3, 'calzada.bloqueada', 1, null,      null, true,  0.40);
  insert into public.hechos_evidencias
  select h.id, v_red, 0.1, 0.2, 0.3, 0.4, 'Region de la prueba 117'
    from public.hechos_visuales h where h.extraccion_id = v_ext;
  update public.extracciones_visuales
     set traza_id = 'traza-visual-sintetica-117', estado = 'valida',
         respuesta_canonica = jsonb_build_object('schema_version', 'neurocnt_hechos_visuales.v1', 'hechos',
           (select jsonb_agg(jsonb_build_object('clave', h.clave, 'catalogo_version', 1,
                               'valor', coalesce(to_jsonb(h.valor_texto), to_jsonb(h.valor_numero), 'null'::jsonb),
                               'indeterminado', h.indeterminado, 'confianza', h.confianza,
                               'soportes', jsonb_build_array(jsonb_build_object(
                                 'evidencia_id', v_red, 'bbox', jsonb_build_array(0.1, 0.2, 0.3, 0.4),
                                 'descripcion', 'Region de la prueba 117'))) order by h.orden)
              from public.hechos_visuales h where h.extraccion_id = v_ext))
   where id = v_ext;
  perform public.finalizar_neurocnt(v_eje, (select token from public.neurocnt_ejecuciones where id = v_eje),
                                    'fallida_definitiva', 'evaluacion_fuera_de_prueba', '[]'::jsonb);
end $f$;
-- casos(id, origen): la llamada a casos_parecidos como texto SQL (origen omitido = default).
create function pg_temp.casos(p_id text, p_origen text default null) returns text
language sql immutable as $f$
  select format('select public.casos_parecidos(%s%s)::text',
                coalesce(quote_literal(pg_temp.x(p_id)) || '::uuid', 'null::uuid'),
                case when p_origen is null then ''
                     when p_origen = 'nulo' then ', null::public.origen_dato'
                     else ', ' || quote_literal(p_origen) || '::public.origen_dato' end)
$f$;
-- ver(clave, persona, id, origen): guarda la respuesta del validador 2 (o la persona dada).
create function pg_temp.ver(p_clave text, p_id text, p_origen text default null, p_n integer default 2)
returns text language sql as $f$
  select pg_temp.guardar(p_clave, pg_temp.como('authenticated', pg_temp.u(p_n), pg_temp.casos(p_id, p_origen)))
$f$;
-- k(valor): publica una version nueva de mapa_calor con ese k_minimo.
create function pg_temp.k(p_k integer) returns void
language plpgsql as $f$
begin
  update public.configuraciones set vigente_hasta = clock_timestamp()
   where clave = 'mapa_calor' and vigente_hasta is null;
  insert into public.configuraciones (clave, version, valor, descripcion)
  select 'mapa_calor', max(version) + 1, jsonb_build_object('version', 1, 'k_minimo', p_k), 'k de prueba 117'
    from public.configuraciones where clave = 'mapa_calor';
end $f$;
-- res(accion, codigo, literal, categoria, n): un resultado de casos_parecidos.v1.
create function pg_temp.res(p_accion text, p_codigo text, p_literal text, p_categoria text, p_n integer)
returns jsonb language sql immutable as $f$
  select jsonb_build_object('accion', p_accion, 'codigo', p_codigo, 'literal', p_literal,
                            'categoria_motivo', p_categoria, 'n', p_n)
$f$;
-- firma(codigo, literal, fuente, tipo, hechos).
create function pg_temp.firma(p_codigo text, p_literal text, p_fuente text, p_tipo text,
                              p_hechos jsonb default '[]')
returns jsonb language sql immutable as $f$
  select jsonb_build_object('codigo', p_codigo, 'literal', p_literal, 'fuente', p_fuente,
                            'tipo_vehiculo', p_tipo, 'hechos', p_hechos)
$f$;
-- resp(origen, k, nivel, firma, casos, resultados, otros): respuesta publicada sin generado_en.
create function pg_temp.resp(p_origen text, p_k integer, p_nivel integer, p_firma jsonb, p_casos integer,
                             p_resultados jsonb, p_otros integer)
returns jsonb language sql immutable as $f$
  select jsonb_build_object('version', 1, 'origen', p_origen, 'k', p_k, 'suprimido', false,
                            'motivo_supresion', null, 'nivel', p_nivel, 'firma', p_firma, 'casos', p_casos,
                            'resultados', p_resultados, 'otros', p_otros)
$f$;
-- suprimida(origen, k, motivo): respuesta suprimida sin generado_en.
create function pg_temp.suprimida(p_origen text, p_k integer, p_motivo text)
returns jsonb language sql immutable as $f$
  select jsonb_build_object('version', 1, 'origen', p_origen, 'k', p_k, 'suprimido', true,
                            'motivo_supresion', p_motivo, 'nivel', null, 'firma', null, 'casos', null,
                            'resultados', '[]'::jsonb, 'otros', 0)
$f$;

-- =============================================================================
-- Fixtures (todos los reportes del ciudadano 1, decisiones del validador 2)
-- =============================================================================
-- a1-a5 real: VLM C.02 a, objetivo carro; aprobados C.02 a con la propuesta a la vista (a5 se
--           decide despues)
-- b1-b3 real: pico y placa C.02 a, objetivo carro; aprobados C.02 a sin propuesta a la vista
-- c1-c5 real: VLM C.02 b, objetivo moto; rechazados por evidencia insuficiente (c4 y c5 despues)
-- d1-d6 simulado: VLM C.02 a, objetivo carro; aprobados C.02 a
-- f1 real: VLM C.02 a, objetivo carro; devuelto (su ultima decision no cuenta)
-- e1 real en revision: VLM C.02 a, objetivo carro · e3: VLM C.02 c, objetivo bus · e4: VLM C.14 ·
-- e5: sin propuesta · e6: VLM C.02 a, objetivo carro y hechos de NeuroCNT · e7: VLM C.02 a sin
-- vehiculo objetivo y tipo declarado carro
select pg_temp.caso(v.id, v.fuente::public.fuente_clasificacion, v.codigo, v.literal, v.tipo::public.tipo_vehiculo,
                    v.real, v.id <> 'e6', v.declarado::public.tipo_vehiculo)
  from (values
    ('a1', 'vlm', 'C.02', 'a', 'carro', true, null), ('a2', 'vlm', 'C.02', 'a', 'carro', true, null),
    ('a3', 'vlm', 'C.02', 'a', 'carro', true, null), ('a4', 'vlm', 'C.02', 'a', 'carro', true, null),
    ('a5', 'vlm', 'C.02', 'a', 'carro', true, null),
    ('b1', 'motor_reglas', 'C.02', 'a', 'carro', true, null), ('b2', 'motor_reglas', 'C.02', 'a', 'carro', true, null),
    ('b3', 'motor_reglas', 'C.02', 'a', 'carro', true, null),
    ('c1', 'vlm', 'C.02', 'b', 'moto', true, null), ('c2', 'vlm', 'C.02', 'b', 'moto', true, null),
    ('c3', 'vlm', 'C.02', 'b', 'moto', true, null), ('c4', 'vlm', 'C.02', 'b', 'moto', true, null),
    ('c5', 'vlm', 'C.02', 'b', 'moto', true, null),
    ('d1', 'vlm', 'C.02', 'a', 'carro', false, null), ('d2', 'vlm', 'C.02', 'a', 'carro', false, null),
    ('d3', 'vlm', 'C.02', 'a', 'carro', false, null), ('d4', 'vlm', 'C.02', 'a', 'carro', false, null),
    ('d5', 'vlm', 'C.02', 'a', 'carro', false, null), ('d6', 'vlm', 'C.02', 'a', 'carro', false, null),
    ('f1', 'vlm', 'C.02', 'a', 'carro', true, null),
    ('e1', 'vlm', 'C.02', 'a', 'carro', true, null), ('e3', 'vlm', 'C.02', 'c', 'bus', true, null),
    ('e4', 'vlm', 'C.14', null, 'carro', true, null), ('e5', null, null, null, 'carro', true, null),
    ('e6', 'vlm', 'C.02', 'a', 'carro', true, null), ('e7', 'vlm', 'C.02', 'a', null, true, 'carro')
  ) as v(id, fuente, codigo, literal, tipo, real, declarado);
select pg_temp.hechos('e6');
update public.analisis set estado = 'completado' where id = pg_temp.v('an_e6')::uuid;
select pg_temp.decidir(v.id, v.accion::public.accion_decision, v.codigo, v.literal, v.propuesta)
  from (values
    ('a1', 'aprobar', 'C.02', 'a', true), ('a2', 'aprobar', 'C.02', 'a', true), ('a3', 'aprobar', 'C.02', 'a', true),
    ('a4', 'aprobar', 'C.02', 'a', true),
    ('b1', 'aprobar', 'C.02', 'a', false), ('b2', 'aprobar', 'C.02', 'a', false), ('b3', 'aprobar', 'C.02', 'a', false),
    ('c1', 'rechazar', null, null, true), ('c2', 'rechazar', null, null, true), ('c3', 'rechazar', null, null, true),
    ('d1', 'aprobar', 'C.02', 'a', true), ('d2', 'aprobar', 'C.02', 'a', true), ('d3', 'aprobar', 'C.02', 'a', true),
    ('d4', 'aprobar', 'C.02', 'a', true), ('d5', 'aprobar', 'C.02', 'a', true), ('d6', 'aprobar', 'C.02', 'a', true),
    ('f1', 'devolver', null, null, true)
  ) as v(id, accion, codigo, literal, propuesta);
select is((select array_agg(r.estado::text order by r.id) from public.reportes r
            where r.id::text like '11700000-%'),
          array['aprobado','aprobado','aprobado','aprobado','en_revision','aprobado','aprobado','aprobado',
                'rechazado','rechazado','rechazado','en_revision','en_revision',
                'aprobado','aprobado','aprobado','aprobado','aprobado','aprobado',
                'en_revision','en_revision','en_revision','en_revision','en_revision','en_revision',
                'devuelto'],
          'fixture: los veintiseis reportes en el estado de la prueba');

-- =============================================================================
-- 1. Estructura y EXECUTE
-- =============================================================================
-- RC-01
select is(
  (select array_agg(p.proname || ':' || p.prosecdef::text || ':' || p.provolatile::text || ':'
                    || (p.proconfig = array['search_path=""'])::text || ':'
                    || (obj_description(p.oid, 'pg_proc') is not null)::text order by p.proname collate "C")
     from pg_proc p join pg_namespace n on n.oid = p.pronamespace
    where n.nspname = 'public' and p.proname in ('casos_parecidos', 'casos_parecidos_firma')),
  array['casos_parecidos:true:s:true:true', 'casos_parecidos_firma:false:s:true:true'],
  'una firma cada una; casos_parecidos SECURITY DEFINER y la firma INVOKER, ambas STABLE con search_path vacio y comentario');
select is(pg_get_function_identity_arguments('public.casos_parecidos(uuid,public.origen_dato)'::regprocedure),
          'p_reporte_id uuid, p_origen origen_dato', 'casos_parecidos(p_reporte_id, p_origen)');
select ok(pg_get_function_arguments('public.casos_parecidos(uuid,public.origen_dato)'::regprocedure)
            ~ 'p_origen (public\.)?origen_dato DEFAULT ''real''',
          'p_origen vale real por defecto: lo simulado solo se pide de forma explicita');
select is(
  (select coalesce(array_agg(r order by r), '{}')
     from unnest(array['anon', 'authenticated', 'service_role', 'qtpillo_api', 'qtpillo_worker',
                       'qtpillo_simulador']) as r
    where has_function_privilege(r, f, 'EXECUTE')),
  e, 'EXECUTE de ' || f)
  from (values ('public.casos_parecidos(uuid,public.origen_dato)', array['authenticated', 'qtpillo_worker']),
               ('public.casos_parecidos_firma(uuid)', '{}'::text[])) as v(f, e);
select ok(not exists (
  select 1 from pg_proc p
   join pg_namespace n on n.oid = p.pronamespace
   cross join lateral aclexplode(coalesce(p.proacl, acldefault('f', p.proowner))) as a
   where n.nspname = 'public' and p.proname in ('casos_parecidos', 'casos_parecidos_firma')
     and a.grantee = 0 and a.privilege_type = 'EXECUTE'),
  'PUBLIC no conserva EXECUTE sobre ninguna de las dos');
select matches(pg_temp.como('authenticated', pg_temp.u(2),
                            format('select public.casos_parecidos_firma(%L::uuid)::text', pg_temp.x('e1'))),
               '^ERROR 42501', 'ni el validador ejecuta casos_parecidos_firma directamente');

-- =============================================================================
-- 2. Firma de la propuesta
-- =============================================================================
-- RC-01
select is(public.casos_parecidos_firma(pg_temp.x(v.id)::uuid), v.firma, v.descripcion)
  from (values
    ('e1', pg_temp.firma('C.02', 'a', 'vlm', 'carro'), 'la propuesta vigente con el tipo del vehiculo objetivo'),
    ('e7', pg_temp.firma('C.02', 'a', 'vlm', 'carro'), 'sin vehiculo objetivo, el tipo declarado'),
    ('e6', pg_temp.firma('C.02', 'a', 'vlm', 'carro', '[{"clave": "conductor.casco", "valor": "ausente"},
                                                      {"clave": "personas.cantidad", "valor": 2}]'),
     'los hechos clave de la extraccion valida, por clave y sin indeterminados'),
    ('a1', pg_temp.firma('C.02', 'a', 'vlm', 'carro'),
     'en un reporte aprobado, la propuesta que la decision tuvo delante'),
    ('b1', pg_temp.firma('C.02', 'a', 'motor_reglas', 'carro'),
     'sin propuesta a la vista, la ultima no humana con codigo'),
    ('e5', null::jsonb, 'sin propuesta con codigo no hay firma')
  ) as v(id, firma, descripcion);
select ok((select fuente = 'humano' from public.clasificaciones
            where id = (select clasificacion_vigente_id from public.reportes where id = pg_temp.x('a1')::uuid)),
          'fixture: aprobar deja vigente una clasificacion humana en a1');

-- =============================================================================
-- 3. Quien la ejecuta y guardas
-- =============================================================================
-- RC-01
select matches(pg_temp.como(v.rol, v.sub, v.sql, v.anonimo), v.error, v.descripcion)
  from (values
    ('authenticated', pg_temp.u(1), false, pg_temp.casos('e1'), '^ERROR 42501: casos_parecidos_no_autorizado:',
     'un ciudadano recibe 42501 casos_parecidos_no_autorizado'),
    ('authenticated', pg_temp.u(1), false, pg_temp.casos('ff', 'nulo'), '^ERROR 42501: casos_parecidos_no_autorizado:',
     'el rol se comprueba antes que el origen y el reporte'),
    ('authenticated', pg_temp.u(4), true, pg_temp.casos('e1'), '^ERROR 42501: casos_parecidos_no_autorizado:',
     'una sesion anonima recibe 42501'),
    ('authenticated', pg_temp.u(2), true, pg_temp.casos('e1'), '^ERROR 42501: casos_parecidos_no_autorizado:',
     'una cuenta de validacion en sesion anonima recibe 42501'),
    ('authenticated', null, false, pg_temp.casos('e1'), '^ERROR 42501: casos_parecidos_no_autorizado:',
     'sin sesion: 42501'),
    ('anon', null, false, pg_temp.casos('e1'), '^ERROR 42501', 'anon no ejecuta casos_parecidos'),
    ('qtpillo_api', null, false, pg_temp.casos('e1'), '^ERROR 42501', 'qtpillo_api no ejecuta casos_parecidos'),
    ('qtpillo_simulador', null, false, pg_temp.casos('e1'), '^ERROR 42501', 'qtpillo_simulador no ejecuta casos_parecidos'),
    ('authenticated', pg_temp.u(2), false, pg_temp.casos('e1', 'nulo'), '^ERROR P0001: origen_invalido:',
     'origen nulo: P0001 origen_invalido'),
    ('authenticated', pg_temp.u(2), false, pg_temp.casos(null), '^ERROR P0001: casos_parecidos_reporte_inexistente:',
     'reporte nulo: P0001 casos_parecidos_reporte_inexistente'),
    ('authenticated', pg_temp.u(2), false, pg_temp.casos('ff'), '^ERROR P0001: casos_parecidos_reporte_inexistente:',
     'reporte que no existe: P0001 casos_parecidos_reporte_inexistente'),
    ('authenticated', pg_temp.u(3), false, pg_temp.casos('e1'), '^\{', 'el administrador la consulta'),
    ('qtpillo_worker', null, false, pg_temp.casos('e1'), '^\{', 'el worker la consulta como rol de conexion')
  ) as v(rol, sub, anonimo, sql, error, descripcion);

-- =============================================================================
-- 4. Niveles, k y supresion
-- =============================================================================
-- RC-01 · a1-a4 coinciden en nivel 1 con e1 pero no llegan a k = 5; con b1-b3 si en nivel 2
select pg_temp.ver('e1_n2', 'e1');
select is(pg_temp.j('e1_n2') - 'generado_en',
          pg_temp.resp('real', 5, 2, pg_temp.firma('C.02', 'a', null, 'carro'), 7,
                       jsonb_build_array(pg_temp.res('aprobar', 'C.02', 'a', null, 7)), 0),
          'nivel 1 con 4 casos no basta: nivel 2 con 7 (sin fuente ni hechos en la firma); el devuelto no cuenta');
select pg_temp.ver('e3_n3', 'e3');
select is(pg_temp.j('e3_n3') - 'generado_en',
          pg_temp.resp('real', 5, 3, pg_temp.firma('C.02', null, null, null), 10,
                       jsonb_build_array(pg_temp.res('aprobar', 'C.02', 'a', null, 7)), 3),
          'nivel 3 por codigo: los 3 rechazos no llegan a k y van a otros');
select pg_temp.ver('e4', 'e4');
select is(pg_temp.j('e4') - 'generado_en', pg_temp.suprimida('real', 5, 'casos_insuficientes'),
          'sin k casos en ningun nivel: suprimida por casos_insuficientes');
select pg_temp.ver('e5', 'e5');
select is(pg_temp.j('e5') - 'generado_en', pg_temp.suprimida('real', 5, 'sin_propuesta'),
          'sin propuesta con codigo: suprimida por sin_propuesta');
select pg_temp.decidir('a5', 'aprobar', 'C.02', 'a', true);
select pg_temp.ver('e1_n1', 'e1');
select is(pg_temp.j('e1_n1') - 'generado_en',
          pg_temp.resp('real', 5, 1, pg_temp.firma('C.02', 'a', 'vlm', 'carro'), 5,
                       jsonb_build_array(pg_temp.res('aprobar', 'C.02', 'a', null, 5)), 0),
          'con a5 decidido, nivel 1 con 5 casos y la firma completa');
select pg_temp.ver('a1', 'a1');
select is(pg_temp.j('a1') - 'generado_en',
          pg_temp.resp('real', 5, 2, pg_temp.firma('C.02', 'a', null, 'carro'), 7,
                       jsonb_build_array(pg_temp.res('aprobar', 'C.02', 'a', null, 7)), 0),
          'el propio reporte se excluye: para a1 solo quedan 4 en nivel 1');
select pg_temp.ver('e6', 'e6');
select is(pg_temp.j('e6') - 'generado_en',
          pg_temp.resp('real', 5, 2, pg_temp.firma('C.02', 'a', null, 'carro'), 8,
                       jsonb_build_array(pg_temp.res('aprobar', 'C.02', 'a', null, 8)), 0),
          'los hechos son parte del nivel 1: con otros hechos responde el nivel 2');
select pg_temp.ver('e1_sim', 'e1', 'simulado', 3);
select is(pg_temp.j('e1_sim') - 'generado_en',
          pg_temp.resp('simulado', 5, 1, pg_temp.firma('C.02', 'a', 'vlm', 'carro'), 6,
                       jsonb_build_array(pg_temp.res('aprobar', 'C.02', 'a', null, 6)), 0),
          'origen simulado: solo los casos simulados; lo real no se mezcla (DA-67)');
select pg_temp.guardar('e1_worker', pg_temp.como('qtpillo_worker', null, pg_temp.casos('e1')));
select is(pg_temp.j('e1_worker') - 'generado_en', pg_temp.j('e1_n1') - 'generado_en',
          'el worker recibe la misma respuesta que el equipo');

-- k = greatest(5, k_minimo de mapa_calor)
select pg_temp.k(8);
select pg_temp.ver('e1_k8', 'e1');
select is(pg_temp.j('e1_k8') - 'generado_en',
          pg_temp.resp('real', 8, 2, pg_temp.firma('C.02', 'a', null, 'carro'), 8,
                       jsonb_build_array(pg_temp.res('aprobar', 'C.02', 'a', null, 8)), 0),
          'con k_minimo 8, nivel 1 (5) no basta y el nivel 2 reune 8');
select pg_temp.ver('e3_k8', 'e3');
select is(pg_temp.j('e3_k8') - 'generado_en',
          pg_temp.resp('real', 8, 3, pg_temp.firma('C.02', null, null, null), 11,
                       jsonb_build_array(pg_temp.res('aprobar', 'C.02', 'a', null, 8)), 3),
          'con k 8 un grupo de 8 se publica y los 3 rechazos van a otros');
select pg_temp.k(3);
select is((pg_temp.como('authenticated', pg_temp.u(2), pg_temp.casos('e1'))::jsonb ->> 'k')::int, 5,
          'un k_minimo menor que 5 no baja el piso de 5');
select pg_temp.decidir('c4', 'rechazar', null, null, true);
select pg_temp.decidir('c5', 'rechazar', null, null, true);
select pg_temp.ver('e3_dos', 'e3');
select is(pg_temp.j('e3_dos') - 'generado_en',
          pg_temp.resp('real', 5, 3, pg_temp.firma('C.02', null, null, null), 13,
                       jsonb_build_array(pg_temp.res('aprobar', 'C.02', 'a', null, 8),
                                         pg_temp.res('rechazar', null, null, 'evidencia_insuficiente', 5)), 0),
          'dos grupos de al menos k, de mayor a menor: aprobar con el codigo confirmado y rechazar con su categoria');

-- =============================================================================
-- 5. Sin ids, placas, fechas, textos ni coordenadas
-- =============================================================================
-- RC-01
select ok(((t.valor::jsonb) - 'generado_en')::text !~ v.patron, t.clave || ': ' || v.descripcion)
  from t117 t
 cross join (values
    ('[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}', 'sin uuids'),
    ('ABC12', 'sin placas'),
    ('[0-9]{4}-[0-9]{2}-[0-9]{2}', 'sin fechas salvo generado_en'),
    ('(?i)centinela', 'sin motivos ni razonamientos'),
    ('-75\.|6\.24', 'sin coordenadas')
  ) as v(patron, descripcion)
 where t.clave in ('e1_n2', 'e3_n3', 'e1_n1', 'e6', 'e1_sim', 'e3_dos');

-- =============================================================================
-- 6. Salidas frente a su contrato en pg_jsonschema real
-- =============================================================================
-- RC-01
select case when current_setting('qtpillo.harness', true) = 'true'
  then skip('pg_jsonschema no disponible en arnes; lo comprueba Supabase', 1)
  else ok(extensions.json_matches_schema('{"$schema":"https://json-schema.org/draft/2020-12/schema","$id":"https://qtpillo.quipux.com/schemas/casos_parecidos.v1.json","title":"casos_parecidos.v1","description":"Casos parecidos ya decididos por el equipo: salida de public.casos_parecidos(p_reporte_id, p_origen), que ejecutan validación y administración con cuenta y qtpillo_worker. Compara la firma estructurada de la propuesta vigente del reporte con los otros reportes del mismo origen (DA-67) cuya última decisión es aprobar o rechazar, nivel por nivel: 1 (código, literal, fuente, tipo de vehículo y hechos clave), 2 (código, literal y tipo de vehículo) y 3 (código), y responde con el primer nivel que reúne k casos, k = greatest(5, k_minimo de mapa_calor). Cada resultado agrupa los casos por la última decisión; los grupos con menos de k casos se suman en otros (casos = suma de resultados + otros). Sin propuesta o sin k casos en ningún nivel, la respuesta va suprimida. Es una referencia del equipo, no evidencia del caso: sin ids, placas, fechas, textos ni coordenadas.","type":"object","additionalProperties":false,"required":["version","origen","k","suprimido","motivo_supresion","nivel","firma","casos","resultados","otros","generado_en"],"properties":{"version":{"type":"integer","const":1},"origen":{"type":"string","enum":["real","simulado"]},"k":{"description":"Mínimo de casos por nivel y por resultado publicado.","type":"integer","minimum":5,"maximum":100},"suprimido":{"type":"boolean"},"motivo_supresion":{"description":"sin_propuesta: el reporte no tiene una propuesta con código; casos_insuficientes: ningún nivel reúne k casos. null si no está suprimida.","anyOf":[{"type":"string","enum":["sin_propuesta","casos_insuficientes"]},{"type":"null"}]},"nivel":{"description":"Nivel de la firma que reunió k casos; null si está suprimida.","anyOf":[{"type":"integer","enum":[1,2,3]},{"type":"null"}]},"firma":{"description":"Firma de la propuesta con la que se buscó, recortada al nivel: en 2 sin fuente ni hechos; en 3 solo el código. null si está suprimida.","anyOf":[{"type":"object","additionalProperties":false,"required":["codigo","literal","fuente","tipo_vehiculo","hechos"],"properties":{"codigo":{"type":"string","minLength":4,"maxLength":4,"pattern":"^[A-H][.][0-9]{2}$"},"literal":{"anyOf":[{"type":"string","minLength":1,"maxLength":1,"pattern":"^[a-z]$"},{"type":"null"}]},"fuente":{"anyOf":[{"type":"string","enum":["vlm","motor_reglas","neurocnt"]},{"type":"null"}]},"tipo_vehiculo":{"anyOf":[{"type":"string","enum":["carro","moto","taxi","bus","camion","bicicleta","otro"]},{"type":"null"}]},"hechos":{"description":"Hechos clave de la propuesta (clave de public.hechos_catalogo y su valor), sin repetir clave.","type":"array","maxItems":5,"items":{"type":"object","additionalProperties":false,"required":["clave","valor"],"properties":{"clave":{"type":"string","minLength":3,"maxLength":60,"pattern":"^[a-z][a-z_]*[.][a-z][a-z_]*$"},"valor":{"anyOf":[{"type":"string","minLength":1,"maxLength":60,"pattern":"^[a-z0-9_]+$"},{"type":"number","minimum":0,"maximum":1000},{"type":"boolean"}]}}}}}},{"type":"null"}]},"casos":{"description":"Casos parecidos del nivel; null si está suprimida.","anyOf":[{"type":"integer","minimum":5},{"type":"null"}]},"resultados":{"description":"Grupos de al menos k casos por última decisión, de mayor a menor n: aprobar con el código y el literal confirmados, rechazar con la categoría del motivo.","type":"array","maxItems":50,"items":{"type":"object","additionalProperties":false,"required":["accion","codigo","literal","categoria_motivo","n"],"properties":{"accion":{"type":"string","enum":["aprobar","rechazar"]},"codigo":{"anyOf":[{"type":"string","minLength":4,"maxLength":4,"pattern":"^[A-H][.][0-9]{2}$"},{"type":"null"}]},"literal":{"anyOf":[{"type":"string","minLength":1,"maxLength":1,"pattern":"^[a-z]$"},{"type":"null"}]},"categoria_motivo":{"anyOf":[{"type":"string","enum":["evidencia_insuficiente","fraude_sospechado","no_es_infraccion","duplicado","datos_incompletos","fuera_de_jurisdiccion","otro"]},{"type":"null"}]},"n":{"type":"integer","minimum":5}},"allOf":[{"if":{"required":["accion"],"properties":{"accion":{"const":"aprobar"}}},"then":{"properties":{"codigo":{"type":"string"},"categoria_motivo":{"type":"null"}}},"else":{"properties":{"codigo":{"type":"null"},"literal":{"type":"null"},"categoria_motivo":{"type":"string"}}}}]}},"otros":{"description":"Casos de los grupos con menos de k casos.","type":"integer","minimum":0},"generado_en":{"type":"string","minLength":1,"maxLength":40,"format":"date-time"}},"allOf":[{"if":{"required":["suprimido"],"properties":{"suprimido":{"const":true}}},"then":{"properties":{"motivo_supresion":{"type":"string"},"nivel":{"type":"null"},"firma":{"type":"null"},"casos":{"type":"null"},"resultados":{"maxItems":0},"otros":{"const":0}}},"else":{"properties":{"motivo_supresion":{"type":"null"},"nivel":{"type":"integer"},"firma":{"type":"object"},"casos":{"type":"integer"}}}},{"if":{"required":["nivel"],"properties":{"nivel":{"const":2}}},"then":{"properties":{"firma":{"properties":{"fuente":{"type":"null"},"hechos":{"maxItems":0}}}}}},{"if":{"required":["nivel"],"properties":{"nivel":{"const":3}}},"then":{"properties":{"firma":{"properties":{"literal":{"type":"null"},"fuente":{"type":"null"},"tipo_vehiculo":{"type":"null"},"hechos":{"maxItems":0}}}}}}],"$defs":{"codigo":{"type":"string","minLength":4,"maxLength":4,"pattern":"^[A-H][.][0-9]{2}$"},"literal":{"anyOf":[{"type":"string","minLength":1,"maxLength":1,"pattern":"^[a-z]$"},{"type":"null"}]},"firma":{"type":"object","additionalProperties":false,"required":["codigo","literal","fuente","tipo_vehiculo","hechos"],"properties":{"codigo":{"type":"string","minLength":4,"maxLength":4,"pattern":"^[A-H][.][0-9]{2}$"},"literal":{"anyOf":[{"type":"string","minLength":1,"maxLength":1,"pattern":"^[a-z]$"},{"type":"null"}]},"fuente":{"anyOf":[{"type":"string","enum":["vlm","motor_reglas","neurocnt"]},{"type":"null"}]},"tipo_vehiculo":{"anyOf":[{"type":"string","enum":["carro","moto","taxi","bus","camion","bicicleta","otro"]},{"type":"null"}]},"hechos":{"description":"Hechos clave de la propuesta (clave de public.hechos_catalogo y su valor), sin repetir clave.","type":"array","maxItems":5,"items":{"type":"object","additionalProperties":false,"required":["clave","valor"],"properties":{"clave":{"type":"string","minLength":3,"maxLength":60,"pattern":"^[a-z][a-z_]*[.][a-z][a-z_]*$"},"valor":{"anyOf":[{"type":"string","minLength":1,"maxLength":60,"pattern":"^[a-z0-9_]+$"},{"type":"number","minimum":0,"maximum":1000},{"type":"boolean"}]}}}}}},"resultado":{"type":"object","additionalProperties":false,"required":["accion","codigo","literal","categoria_motivo","n"],"properties":{"accion":{"type":"string","enum":["aprobar","rechazar"]},"codigo":{"anyOf":[{"type":"string","minLength":4,"maxLength":4,"pattern":"^[A-H][.][0-9]{2}$"},{"type":"null"}]},"literal":{"anyOf":[{"type":"string","minLength":1,"maxLength":1,"pattern":"^[a-z]$"},{"type":"null"}]},"categoria_motivo":{"anyOf":[{"type":"string","enum":["evidencia_insuficiente","fraude_sospechado","no_es_infraccion","duplicado","datos_incompletos","fuera_de_jurisdiccion","otro"]},{"type":"null"}]},"n":{"type":"integer","minimum":5}},"allOf":[{"if":{"required":["accion"],"properties":{"accion":{"const":"aprobar"}}},"then":{"properties":{"codigo":{"type":"string"},"categoria_motivo":{"type":"null"}}},"else":{"properties":{"codigo":{"type":"null"},"literal":{"type":"null"},"categoria_motivo":{"type":"string"}}}}]}}}'::json::json, pg_temp.j(c)::json),
          c || ' cumple casos_parecidos.v1') end
  from unnest(array['e1_n2', 'e3_n3', 'e4', 'e5', 'e1_n1', 'e6', 'e1_sim', 'e3_k8', 'e3_dos']) as c;

select * from finish();
rollback;

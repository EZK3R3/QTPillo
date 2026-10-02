-- =============================================================================
-- QTPillo · test 135 · NeuroCNT v3 con casos de referencia y concordancia del evaluador
-- Cubre RE-01, RE-02 y RE-04 (sdd/reto1-expediente-validador/spec; DA-67, DA-94) · valida lote 135
-- Garantia: el CHECK neurocnt_evaluacion_entrada_esquema admite las tres generaciones de la
-- solicitud (v1, v2 y v3); neurocnt-evaluador-innti-dev avanza en la misma fila (misma clave,
-- un solo modelo) al prompt neurocnt-evaluacion.v3 con el esquema de entrada v3, y
-- trg_modelo_publicado_inmutable vuelve a quedar habilitado; la guarda de llamadas del lote 28
-- rechaza una evaluacion con el prompt v2 contra la identidad v3 (neurocnt_modelo_invalido).
-- La clave neurocnt_casos_referencia entra en el dominio de configuraciones con su CHECK y nace
-- encendida (version 1, max_casos 3); solo la administracion la cambia con
-- publicar_configuracion y el cambio rige en la lectura siguiente.
-- neurocnt_casos_referencia_vigente() la entrega solo a qtpillo_worker (42501 para el resto).
-- metricas_concordancia_evaluador(origen, desde, hasta, ciudad) es SECURITY DEFINER, STABLE,
-- solo de authenticated y rechaza con los errores y el orden de las metricas (42501
-- metricas_no_autorizadas fuera de validacion y administracion con cuenta); por prompt_version
-- cuenta los aprobados del origen con evaluacion cerrada del analisis vigente, cuantos con la
-- candidata principal igual al codigo confirmado, cuantos con el confirmado entre las candidatas
-- y cuantos sin candidatas; real y simulado no se mezclan; solo conteos y versiones.
-- En el arnes pg_jsonschema es un stub: el CHECK de la entrada y el de la configuracion se
-- comprueban por su definicion y los vigila packages/contracts/neurocnt_v3_contracts.py.
-- =============================================================================
begin;
select plan(38);

-- Preparacion exclusiva de pruebas: membresias, limite de ingesta holgado y la guardia de
-- fuentes simuladas (lote 83) en modo desarrollo; se revierte con el ROLLBACK final.
grant qtpillo_worker, qtpillo_api to postgres;
select set_config('qtpillo.entorno', 'desarrollo', true);
update public.configuraciones set vigente_hasta = now()
 where clave = 'limites_ingesta' and vigente_hasta is null;
insert into public.configuraciones (clave, version, valor, descripcion)
select 'limites_ingesta', max(version) + 1,
       '{"version":1,"ventana_minutos":60,"max_por_autor":1000,"max_por_dispositivo":1000}',
       'limite de prueba 123'
  from public.configuraciones where clave = 'limites_ingesta';

-- 1 ciudadano autor · 2 validador · 3 administrador · 4 ciudadano con sesion anonima
insert into auth.users (instance_id, id, aud, role, email, created_at, updated_at, is_anonymous)
select '00000000-0000-0000-0000-000000000000', ('12300000-0000-4000-8000-00000000000' || n)::uuid,
       'authenticated', 'authenticated', case when n = 4 then null else 'u' || n || '@t123.test' end,
       now(), now(), n = 4
  from generate_series(1, 4) as n
on conflict (id) do nothing;
update public.perfiles set rol = 'validador'     where id = '12300000-0000-4000-8000-000000000002';
update public.perfiles set rol = 'administrador' where id = '12300000-0000-4000-8000-000000000003';

insert into public.ciudades (codigo_dane, nombre, departamento, centro, activa)
values ('98123', 'Ciudad de prueba 123', 'Prueba',
        extensions.st_setsrid(extensions.st_makepoint(-75.58, 6.24), 4326)::extensions.geography, false)
on conflict (codigo_dane) do nothing;

create temp table t123 (clave text primary key, valor text);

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
language sql immutable as $f$ select '12300000-0000-4000-8000-00000000000' || p_n $f$;
create function pg_temp.x(p_sufijo text) returns text
language sql immutable as $f$ select '12300000-0000-4000-8000-' || lpad(p_sufijo, 12, '0') $f$;
-- guardar(clave, texto) guarda una respuesta y la devuelve; j(clave) la lee como jsonb (null si
-- fue un error); id(clave) es el id de la retroalimentacion guardada.
create function pg_temp.guardar(p_clave text, p_valor text) returns text
language sql as $f$
  insert into t123 (clave, valor) values (p_clave, p_valor)
  on conflict (clave) do update set valor = excluded.valor
  returning valor;
$f$;
create function pg_temp.j(p_clave text) returns jsonb
language plpgsql as $f$
declare v text;
begin
  select t.valor into v from t123 t where t.clave = p_clave;
  return v::jsonb;
exception when others then
  return null;
end $f$;
create function pg_temp.id(p_clave text) returns text
language sql as $f$ select pg_temp.j(p_clave) ->> 'id' $f$;
create function pg_temp.v(p_clave text) returns text
language sql as $f$ select t.valor from t123 t where t.clave = p_clave $f$;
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
     set estado = 'en_proceso', worker_id = 'w-test-123',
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
         'Razonamiento centinela de la prueba 123', true,
         (select m.id from public.modelos_ia m
           where m.clave = case p_fuente when 'vlm' then 'vlm-innti-dev' when 'motor_reglas' then 'motor-reglas-pico-placa' end),
         case when p_fuente = 'vlm' then 'clasificacion.v1' end, '{}'::jsonb,
         case when p_fuente = 'motor_reglas' then '{"regla_verificada":false,"aplica":true}'::jsonb
              else '{}'::jsonb end,
         case when p_fuente = 'humano' then pg_temp.u(2)::uuid end
    from public.analisis a where a.id = p_ana;
$f$;
-- reporte(id): reporte del ciudadano 1 en la ciudad de prueba, insertado como postgres.
create function pg_temp.reporte(p_id text) returns void
language plpgsql as $f$
begin
  insert into public.reportes (id, autor_id, ubicacion, aviso_legal_id, consentimiento_hash)
  values (pg_temp.x(p_id)::uuid, pg_temp.u(1)::uuid,
          extensions.st_setsrid(extensions.st_makepoint(-75.5812, 6.2442), 4326)::extensions.geography,
          (select id from public.avisos_legales where vigente_hasta is null),
          (select sha256 from public.avisos_legales where vigente_hasta is null));
  update public.reportes set ciudad_id = '98123' where id = pg_temp.x(p_id)::uuid;
end $f$;
-- modelo(clave): el id de un modelo del catalogo.
create function pg_temp.modelo(p_clave text) returns uuid
language sql stable as $f$ select m.id from public.modelos_ia m where m.clave = p_clave $f$;
-- nc(id, real, evaluador, codigo, estado): reporte con score 80 y una corrida de NeuroCNT completa
-- (extraccion valida con casco ausente, consulta normativa simulada y evaluacion cerrada en el
-- estado dado con el evaluador y su prompt; con codigo, una candidata neurocnt de ese codigo).
-- La corrida se cierra y el reporte queda en revision.
create function pg_temp.nc(p_id text, p_real boolean, p_evaluador text, p_codigo text,
                           p_estado text default 'con_candidatas')
returns void language plpgsql as $f$
declare
  v_ana  uuid;
  v_eje  uuid;
  v_red  uuid;
  v_ext  uuid := pg_temp.x('3' || p_id)::uuid;
  v_hec  uuid := pg_temp.x('4' || p_id)::uuid;
  v_con  uuid := pg_temp.x('5' || p_id)::uuid;
  v_eva  uuid := pg_temp.x('6' || p_id)::uuid;
  v_cla  uuid := pg_temp.x('7' || p_id)::uuid;
  v_llm  uuid := pg_temp.modelo(p_evaluador);
  v_pv   text := (select m.prompt_version from public.modelos_ia m where m.clave = p_evaluador);
  v_vlm  public.modelos_ia%rowtype;
begin
  perform pg_temp.reporte(p_id);
  v_ana := pg_temp.puntuar(pg_temp.x(p_id), 80, false, p_real);
  v_red := pg_temp.evidencia(pg_temp.x(p_id), 'redactada');
  select * into v_vlm from public.modelos_ia m where m.clave = 'neurocnt-vlm-innti-dev';
  v_eje := public.registrar_neurocnt(v_ana, pg_temp.x(p_id)::uuid,
                                     (select pipeline_version from public.analisis where id = v_ana), 'test123-' || p_id);
  perform public.tomar_neurocnt('test123-worker');
  perform set_config('qtpillo.neurocnt_token', (select token::text from public.neurocnt_ejecuciones where id = v_eje), true);
  perform pg_temp.guardar('eje_' || p_id, v_eje::text);
  insert into public.extracciones_visuales (id, ejecucion_id, modelo_id, prompt_version, schema_version, entrada_canonica)
  values (v_ext, v_eje, v_vlm.id, v_vlm.prompt_version, 'neurocnt_hechos_visuales.v1',
          jsonb_build_object('schema_version', 'neurocnt_solicitud_visual.v1', 'extraccion_id', v_ext,
            'modelo_id', v_vlm.id, 'prompt_version', v_vlm.prompt_version, 'schema_salida', 'neurocnt_hechos_visuales.v1',
            'catalogo_version', 1,
            'evidencias', jsonb_build_array(jsonb_build_object('evidencia_id', v_red, 'orden', 1,
              'transformacion_version', 'redaccion.v1', 'mime_type', 'image/jpeg', 'bytes', 500,
              'longitud_px', 100, 'altura_px', 100)),
            'catalogo', (select jsonb_agg(to_jsonb(h) - 'activo') from public.hechos_catalogo h
                          where h.clave = 'conductor.casco' and h.version = 1)));
  insert into public.extraccion_evidencias values (v_ext, v_red, 1);
  insert into public.hechos_visuales (id, extraccion_id, orden, clave, catalogo_version, valor_texto, confianza)
  values (v_hec, v_ext, 1, 'conductor.casco', 1, 'ausente', 0.93);
  insert into public.hechos_evidencias values (v_hec, v_red, 0.1, 0.2, 0.3, 0.4, 'Region cabeza');
  update public.extracciones_visuales
     set traza_id = 'traza-visual-123', estado = 'valida',
         respuesta_canonica = jsonb_build_object('schema_version', 'neurocnt_hechos_visuales.v1', 'hechos', jsonb_build_array(
           jsonb_build_object('clave', 'conductor.casco', 'catalogo_version', 1, 'valor', 'ausente', 'indeterminado', false,
                              'confianza', 0.93, 'soportes', jsonb_build_array(jsonb_build_object(
                                'evidencia_id', v_red, 'bbox', jsonb_build_array(0.1, 0.2, 0.3, 0.4),
                                'descripcion', 'Region cabeza')))))
   where id = v_ext;
  insert into public.consultas_normativas (id, ejecucion_id, fuente_id, entrada_canonica, terminos_busqueda, url_solicitada,
                                           proveedor_version)
  values (v_con, v_eje, pg_temp.x('f50')::uuid,
          jsonb_build_object('schema_version', 'neurocnt_solicitud_consulta_normativa.v1', 'fuente_id', pg_temp.x('f50'),
            'ejecucion_id', v_eje, 'hechos', jsonb_build_array(jsonb_build_object('hecho_id', v_hec, 'clave', 'conductor.casco',
              'catalogo_version', 1, 'valor', 'ausente', 'indeterminado', false, 'confianza', 0.93)),
            'jurisdiccion', null, 'fecha', null, 'codigos_habilitados', jsonb_build_array('C.24')),
          'casco', 'https://normativa.example.test/ley/casco', 'mock.v1');
  insert into public.consulta_resultados (consulta_id, orden, url_final, titulo, referencia_detectada, fragmento_snapshot,
                                          puntaje_recuperacion)
  values (v_con, 1, 'https://normativa.example.test/ley/casco', 'Prueba', 'Referencia simulada',
          'Texto normativo simulado de prueba', 0.9);
  update public.consultas_normativas set estado = 'completada' where id = v_con;
  insert into public.evaluaciones_normativas (id, ejecucion_id, modelo_id, prompt_version, schema_version, entrada_canonica)
  values (v_eva, v_eje, v_llm, v_pv, 'neurocnt_resultado_normativo.v1',
          jsonb_build_object('schema_version', 'neurocnt_solicitud_evaluacion_normativa.v1', 'evaluacion_id', v_eva,
            'modelo_id', v_llm, 'prompt_version', v_pv, 'schema_salida', 'neurocnt_resultado_normativo.v1',
            'catalogo_version', 1, 'confianza_version', 'autodeclarada.v1',
            'caso', jsonb_build_object('schema_version', 'neurocnt_caso_clasificacion.v1', 'ejecucion_id', v_eje,
              'hechos', jsonb_build_array(jsonb_build_object('hecho_id', v_hec, 'clave', 'conductor.casco',
                'catalogo_version', 1, 'valor', 'ausente', 'indeterminado', false, 'confianza', 0.93)),
              'contexto', jsonb_build_object('disponible', false, 'ciudad_id', null, 'fecha_hora_local', null),
              'vehiculo', null, 'capacidades_evaluables', jsonb_build_array('casco'), 'capacidades_omitidas', '[]'::jsonb),
            'consultas', jsonb_build_array(jsonb_build_object('consulta_id', v_con, 'fuente_id', pg_temp.x('f50'),
              'estado', 'completada', 'resultados', (select jsonb_agg(to_jsonb(r) - 'consulta_id')
                                                       from public.consulta_resultados r where r.consulta_id = v_con))),
            'catalogo_habilitado', jsonb_build_array(jsonb_build_object('codigo', 'C.24', 'literal', null))));
  insert into public.evaluacion_hechos values (v_eva, v_hec);
  insert into public.evaluacion_consultas values (v_eva, v_con);
  if p_codigo is not null then
    insert into public.clasificaciones (id, analisis_id, reporte_id, fuente, codigo_infraccion, confianza, razonamiento,
                                        esquema_valido, modelo_id, prompt_version, neurocnt_ejecucion_id,
                                        evaluacion_normativa_id, metodo)
    values (v_cla, v_ana, pg_temp.x(p_id)::uuid, 'neurocnt', p_codigo, 0.86, 'Fundamento de prueba', true, v_llm, v_pv,
            v_eje, v_eva, 'llm_fundamentado');
    insert into public.clasificacion_hechos values (v_cla, v_hec);
    insert into public.clasificacion_soportes_normativos values (v_cla, v_con, 1);
  end if;
  update public.evaluaciones_normativas
     set traza_id = 'traza-normativa-123', estado = p_estado::public.estado_evaluacion_normativa,
         respuesta_canonica = jsonb_build_object('schema_version', 'neurocnt_resultado_normativo.v1', 'estado', p_estado,
           'candidatas', case when p_codigo is null then '[]'::jsonb
                              else jsonb_build_array(jsonb_build_object('codigo', p_codigo, 'literal', null,
                                     'confianza', 0.86, 'hechos_ids', jsonb_build_array(v_hec),
                                     'soportes_normativos', jsonb_build_array(jsonb_build_object('consulta_id', v_con,
                                       'resultado_orden', 1)),
                                     'explicacion', 'Fundamento de prueba', 'incertidumbres', '[]'::jsonb)) end,
           'omisiones', '[]'::jsonb)
   where id = v_eva;
  if p_estado in ('con_candidatas', 'sin_coincidencias') then
    perform public.finalizar_neurocnt(v_eje, (select token from public.neurocnt_ejecuciones where id = v_eje), 'completada');
  else
    perform public.finalizar_neurocnt(v_eje, (select token from public.neurocnt_ejecuciones where id = v_eje),
                                      'fallida_definitiva', 'evaluacion_sin_datos', '[]'::jsonb);
  end if;
  update public.analisis set estado = 'completado' where id = v_ana;
end $f$;
-- sin_nc(id, real): reporte con score 80 en revision, sin NeuroCNT.
create function pg_temp.sin_nc(p_id text, p_real boolean default true) returns void
language plpgsql as $f$
begin
  perform pg_temp.reporte(p_id);
  perform pg_temp.puntuar(pg_temp.x(p_id), 80, true, p_real);
end $f$;
-- decidir(id, accion, codigo): decision del validador 2.
create function pg_temp.decidir(p_id text, p_accion public.accion_decision, p_codigo text default null)
returns void language sql as $f$
  insert into public.decisiones (reporte_id, validador_id, accion, score_id, codigo_confirmado, categoria_motivo, motivo, via)
  select r.id, pg_temp.u(2)::uuid, p_accion, r.score_vigente_id, p_codigo,
         case when p_accion = 'rechazar' then 'evidencia_insuficiente'::public.categoria_motivo end,
         'Motivo centinela de la prueba 123.', 'backoffice'
    from public.reportes r where r.id = pg_temp.x(p_id)::uuid;
$f$;
-- concordancia(origen, ciudad): la llamada como texto SQL sobre el dia de hoy en Bogota.
create function pg_temp.concordancia(p_origen text, p_ciudad text default '98123') returns text
language sql stable as $f$
  select format('select public.metricas_concordancia_evaluador(%s, %L::date, %L::date, %s)::text',
                coalesce(quote_literal(p_origen) || '::public.origen_dato', 'null::public.origen_dato'),
                (now() at time zone 'America/Bogota')::date, (now() at time zone 'America/Bogota')::date,
                coalesce(quote_literal(p_ciudad), 'null::text'))
$f$;

-- =============================================================================
-- Fixtures
-- =============================================================================
-- C.24 habilitado por la via humana auditada (publicar_corpus_cnt), como en la prueba 21.
select set_config('request.jwt.claims', '{"sub":"12300000-0000-4000-8000-000000000003","role":"authenticated"}', true);
select public.publicar_corpus_cnt(jsonb_build_array(
  jsonb_build_object('op', 'actualizar', 'objeto', 'infraccion', 'codigo', 'C.24',
    'esperado', (select jsonb_build_object('descripcion', descripcion, 'fuente_normativa', fuente_normativa, 'vigente', vigente,
                                           'verificado', verificado, 'aplica', aplica) from public.infracciones where codigo = 'C.24'),
    'nuevo', (select jsonb_build_object('descripcion', descripcion, 'fuente_normativa', fuente_normativa, 'vigente', true,
                                        'verificado', true, 'aplica', aplica) from public.infracciones where codigo = 'C.24'))));
select set_config('request.jwt.claims', '', true);
-- Un evaluador de prueba con el prompt v2: las evaluaciones v2 que ya existen siguen atribuidas a
-- su prompt_version.
insert into public.modelos_ia (id, clave, nombre, proveedor, tipo, version, prompt_version, licencia)
values (pg_temp.x('f41')::uuid, 't123-llm-v2', 't123-llm-v2', 'mock', 'llm', '1', 'neurocnt-evaluacion.v2', 'MIT');
insert into public.fuentes_normativas (id, tipo, titulo, dominio, url_base, referencia_oficial, activa, verificada, simulada)
values (pg_temp.x('f50')::uuid, 'ley', 'Fuente simulada de prueba 123', 'normativa.example.test',
        'https://normativa.example.test/ley', 'Solo prueba', true, true, true);
-- r1 v3 candidata C.24, aprobado C.24 · r2 v3 candidata C.24, aprobado C.03 · r3 v2 candidata C.24,
-- aprobado C.24 · r4 v3 datos insuficientes, aprobado C.24 · r5 v3 candidata C.24, rechazado ·
-- r6 simulado v3 candidata C.24, aprobado C.24 · r7 sin NeuroCNT, aprobado C.24
select pg_temp.nc('a1', true,  'neurocnt-evaluador-innti-dev', 'C.24');
select pg_temp.nc('a2', true,  'neurocnt-evaluador-innti-dev', 'C.24');
select pg_temp.nc('a3', true,  't123-llm-v2',                  'C.24');
select pg_temp.nc('a4', true,  'neurocnt-evaluador-innti-dev', null, 'datos_insuficientes');
select pg_temp.nc('a5', true,  'neurocnt-evaluador-innti-dev', 'C.24');
select pg_temp.nc('a6', false, 'neurocnt-evaluador-innti-dev', 'C.24');
select pg_temp.sin_nc('a7');
select pg_temp.decidir(v.id, v.accion::public.accion_decision, v.codigo)
  from (values ('a1', 'aprobar', 'C.24'), ('a2', 'aprobar', 'C.03'), ('a3', 'aprobar', 'C.24'), ('a4', 'aprobar', 'C.24'),
               ('a5', 'rechazar', null), ('a6', 'aprobar', 'C.24'), ('a7', 'aprobar', 'C.24')) as v(id, accion, codigo);
select is((select array_agg(right(r.id::text, 2) || ':' || r.estado order by r.id) from public.reportes r
            where r.id::text like '12300000-%'),
          array['a1:aprobado', 'a2:aprobado', 'a3:aprobado', 'a4:aprobado', 'a5:rechazado', 'a6:aprobado', 'a7:aprobado'],
          'fixture: los siete reportes decididos');
select is((select array_agg(right(n.reporte_id::text, 2) || ':' || e.prompt_version || ':' || e.estado order by n.reporte_id)
             from public.evaluaciones_normativas e join public.neurocnt_ejecuciones n on n.id = e.ejecucion_id
            where n.reporte_id::text like '12300000-%'),
          array['a1:neurocnt-evaluacion.v3:con_candidatas', 'a2:neurocnt-evaluacion.v3:con_candidatas',
                'a3:neurocnt-evaluacion.v2:con_candidatas', 'a4:neurocnt-evaluacion.v3:datos_insuficientes',
                'a5:neurocnt-evaluacion.v3:con_candidatas', 'a6:neurocnt-evaluacion.v3:con_candidatas'],
          'el evaluador real acepta evaluaciones con su prompt v3');

-- =============================================================================
-- 1. Contrato de entrada v1 | v2 | v3 e identidad v3 en la misma fila
-- =============================================================================
-- RE-01
select ok((select pg_get_constraintdef(c.oid) like '%neurocnt_solicitud_evaluacion_normativa.v1%'
                  and pg_get_constraintdef(c.oid) like '%neurocnt_solicitud_evaluacion_normativa.v2%'
                  and pg_get_constraintdef(c.oid) like '%neurocnt_solicitud_evaluacion_normativa.v3%'
                  and pg_get_constraintdef(c.oid) like '%casos_referencia%'
             from pg_constraint c
            where c.conrelid = 'public.evaluaciones_normativas'::regclass and c.conname = 'neurocnt_evaluacion_entrada_esquema'),
          'el CHECK de la entrada admite las generaciones v1, v2 y v3 (con casos_referencia)');
select is((select array_agg(m.version || '|' || m.prompt_version || '|' || (m.parametros ->> 'schema_entrada') || '|'
                            || m.tipo || '|' || m.activo)
             from public.modelos_ia m where m.clave = 'neurocnt-evaluador-innti-dev'),
          array['innti-dev+prompt:neurocnt-evaluacion.v3|neurocnt-evaluacion.v3|neurocnt_solicitud_evaluacion_normativa.v3|llm|true'],
          'una sola fila del evaluador, ahora con la revision y el prompt v3 y el esquema de entrada v3');
select is((select count(*)::int from public.modelos_ia
            where prompt_version = 'neurocnt-evaluacion.v3' and clave <> 'neurocnt-evaluador-innti-dev'), 0,
          'ninguna clave nueva en paralelo declara el prompt v3');
select is((select t.tgenabled::text from pg_trigger t
            where t.tgrelid = 'public.modelos_ia'::regclass and t.tgname = 'trg_modelo_publicado_inmutable'), 'O',
          'trg_modelo_publicado_inmutable vuelve a quedar habilitado');
-- La guarda del lote 28 contra la identidad v3: una evaluacion con el prompt v2 no entra.
select pg_temp.reporte('a8');
select pg_temp.guardar('an_a8', pg_temp.puntuar(pg_temp.x('a8'), 80, false)::text);
select pg_temp.guardar('eje_a8', public.registrar_neurocnt(pg_temp.v('an_a8')::uuid, pg_temp.x('a8')::uuid,
         (select pipeline_version from public.analisis where id = pg_temp.v('an_a8')::uuid), 'test123-a8')::text);
select is((select count(*)::int from public.tomar_neurocnt('test123-worker')), 1, 'fixture: la ejecucion de a8 tomada');
select set_config('qtpillo.neurocnt_token', (select token::text from public.neurocnt_ejecuciones
                                              where id = pg_temp.v('eje_a8')::uuid), true);
select matches(pg_temp.como('postgres', null, format(
  $s$insert into public.evaluaciones_normativas (ejecucion_id, modelo_id, prompt_version, schema_version, entrada_canonica)
     values (%L, %L, 'neurocnt-evaluacion.v2', 'neurocnt_resultado_normativo.v1', '{}') returning id::text$s$,
  pg_temp.v('eje_a8'), pg_temp.modelo('neurocnt-evaluador-innti-dev'))),
  'neurocnt_modelo_invalido', 'una evaluacion v2 contra la identidad v3 se rechaza con neurocnt_modelo_invalido');

-- =============================================================================
-- 2. Interruptor de los casos de referencia
-- =============================================================================
-- RE-02
select ok((select pg_get_constraintdef(c.oid) like '%''neurocnt_casos_referencia''%' from pg_constraint c
            where c.conrelid = 'public.configuraciones'::regclass and c.conname = 'configuraciones_clave_dominio'),
          'neurocnt_casos_referencia entra en el dominio de claves de configuraciones');
select ok(exists (select 1 from pg_constraint c where c.conrelid = 'public.configuraciones'::regclass
                   and c.conname = 'config_neurocnt_casos_referencia_esquema'
                   and pg_get_constraintdef(c.oid) like '%neurocnt_casos_referencia.v1%'),
          'y tiene su CHECK con la copia de neurocnt_casos_referencia.v1');
select is((select jsonb_build_object('version', version, 'valor', valor) from public.configuraciones
            where clave = 'neurocnt_casos_referencia' and vigente_hasta is null),
          '{"version": 1, "valor": {"schema_version": "neurocnt_casos_referencia.v1", "habilitado": true, "max_casos": 3}}'::jsonb,
          'nace con la version 1 encendida y hasta tres casos');
select is(
  (select array_agg(p.prosecdef::text || ':' || p.provolatile::text || ':' || (p.proconfig = array['search_path=""'])::text
                    || ':' || (obj_description(p.oid, 'pg_proc') is not null)::text)
     from pg_proc p join pg_namespace n on n.oid = p.pronamespace
    where n.nspname = 'public' and p.proname = 'neurocnt_casos_referencia_vigente'),
  array['true:s:true:true'], 'neurocnt_casos_referencia_vigente: una firma, SECURITY DEFINER, STABLE, search_path vacio');
select is(
  (select coalesce(array_agg(r order by r), '{}')
     from unnest(array['anon', 'authenticated', 'service_role', 'qtpillo_api', 'qtpillo_worker',
                       'qtpillo_simulador']) as r
    where has_function_privilege(r, f, 'EXECUTE')),
  e, 'EXECUTE de ' || f)
  from (values ('public.neurocnt_casos_referencia_vigente()', array['qtpillo_worker']),
               ('public.metricas_concordancia_evaluador(public.origen_dato,date,date,text)', array['authenticated'])) as v(f, e);
select is(pg_temp.como('qtpillo_worker', null, 'select public.neurocnt_casos_referencia_vigente()::text')::jsonb,
          '{"schema_version": "neurocnt_casos_referencia.v1", "habilitado": true, "max_casos": 3}'::jsonb,
          'el worker lee el interruptor encendido');
select matches(pg_temp.como(v.rol, v.sub, 'select public.neurocnt_casos_referencia_vigente()::text'), '^ERROR 42501',
               v.quien || ' no lee el interruptor')
  from (values ('authenticated', pg_temp.u(3), 'el administrador'), ('authenticated', pg_temp.u(2), 'el validador'),
               ('anon', null, 'anon'), ('qtpillo_api', null, 'qtpillo_api')) as v(rol, sub, quien);
select matches(pg_temp.como('authenticated', pg_temp.u(2),
                 $$select public.publicar_configuracion('neurocnt_casos_referencia',
                     '{"schema_version":"neurocnt_casos_referencia.v1","habilitado":false,"max_casos":3}', 'Prueba 123')::text$$),
               '^ERROR', 'un validador no apaga el interruptor');
select ok(pg_temp.como('authenticated', pg_temp.u(3),
            $$select public.publicar_configuracion('neurocnt_casos_referencia',
                '{"schema_version":"neurocnt_casos_referencia.v1","habilitado":false,"max_casos":3}', 'Prueba 123')::text$$) !~ '^ERROR',
          'la administracion lo apaga con publicar_configuracion');
select is(pg_temp.como('qtpillo_worker', null, 'select public.neurocnt_casos_referencia_vigente() ->> ''habilitado'''),
          'false', 'y el worker lee el cambio en la lectura siguiente, sin redespliegue');
select is((select count(*)::int from public.configuraciones where clave = 'neurocnt_casos_referencia' and vigente_hasta is null),
          1, 'una sola version vigente del interruptor');

-- =============================================================================
-- 3. Concordancia del evaluador por prompt_version
-- =============================================================================
-- RE-04
select is(
  (select array_agg(p.prosecdef::text || ':' || p.provolatile::text || ':' || (p.proconfig = array['search_path=""'])::text)
     from pg_proc p join pg_namespace n on n.oid = p.pronamespace
    where n.nspname = 'public' and p.proname = 'metricas_concordancia_evaluador'),
  array['true:s:true'], 'metricas_concordancia_evaluador: una firma, SECURITY DEFINER, STABLE, search_path vacio');
select matches(pg_temp.como(v.rol, v.sub, v.sql, v.anonimo), v.error, v.descripcion)
  from (values
    ('authenticated', pg_temp.u(1), false, pg_temp.concordancia('real'), '^ERROR 42501: metricas_no_autorizadas:',
     'un ciudadano recibe 42501 metricas_no_autorizadas'),
    ('authenticated', pg_temp.u(4), true, pg_temp.concordancia('real'), '^ERROR 42501: metricas_no_autorizadas:',
     'una sesion anonima recibe 42501'),
    ('authenticated', pg_temp.u(2), true, pg_temp.concordancia('real'), '^ERROR 42501: metricas_no_autorizadas:',
     'una cuenta de validacion en sesion anonima recibe 42501: V/A es con cuenta'),
    ('authenticated', pg_temp.u(1), false, pg_temp.concordancia(null, 'Medellin'), '^ERROR 42501: metricas_no_autorizadas:',
     'el rol se comprueba antes que los parametros'),
    ('authenticated', pg_temp.u(2), false, pg_temp.concordancia(null), '^ERROR P0001: origen_invalido:', 'origen nulo'),
    ('authenticated', pg_temp.u(2), false, pg_temp.concordancia('real', 'Medellin'), '^ERROR P0001: ciudad_invalida:',
     'ciudad que no es un codigo DANE'),
    ('authenticated', pg_temp.u(2), false,
     'select public.metricas_concordancia_evaluador(''real'', ''2025-01-01'', ''2026-01-02'', null)::text',
     '^ERROR P0001: rango_fechas_invalido:', 'mas de 366 dias'),
    ('anon', null, false, pg_temp.concordancia('real'), '^ERROR 42501', 'anon no ejecuta metricas_concordancia_evaluador'),
    ('qtpillo_worker', null, false, pg_temp.concordancia('real'), '^ERROR 42501', 'el worker no ejecuta metricas_concordancia_evaluador')
  ) as v(rol, sub, anonimo, sql, error, descripcion);
select pg_temp.guardar('real', pg_temp.como('authenticated', pg_temp.u(2), pg_temp.concordancia('real')));
select pg_temp.guardar('sim', pg_temp.como('authenticated', pg_temp.u(3), pg_temp.concordancia('simulado')));
select is(pg_temp.j('real') - array['generado_en', 'desde', 'hasta'],
          jsonb_build_object('version', 1, 'origen', 'real', 'ciudad_id', '98123',
            'universo', jsonb_build_object('aprobados', 5, 'con_evaluacion', 4, 'sin_origen', 0),
            'por_prompt', jsonb_build_array(
              jsonb_build_object('prompt_version', 'neurocnt-evaluacion.v2', 'n', 1, 'coincide', 1, 'en_candidatas', 1,
                                 'sin_candidatas', 0),
              jsonb_build_object('prompt_version', 'neurocnt-evaluacion.v3', 'n', 3, 'coincide', 1, 'en_candidatas', 1,
                                 'sin_candidatas', 1))),
          'real: aprobados con evaluacion cerrada por prompt_version; el rechazado y el simulado no cuentan');
select is(pg_temp.j('sim') -> 'por_prompt',
          '[{"prompt_version": "neurocnt-evaluacion.v3", "n": 1, "coincide": 1, "en_candidatas": 1, "sin_candidatas": 0}]'::jsonb,
          'simulado: solo lo simulado (DA-67)');
select ok(pg_temp.v('real') !~ '[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-' and pg_temp.v('real') !~ '(?i)centinela|fundamento',
          'solo conteos y versiones: sin uuids ni textos');
select case when current_setting('qtpillo.harness', true) = 'true'
  then skip('pg_jsonschema no disponible en arnes; lo comprueba Supabase', 1)
  else ok(extensions.json_matches_schema('{"$schema":"https://json-schema.org/draft/2020-12/schema","$id":"https://qtpillo.quipux.com/schemas/metricas_concordancia_evaluador.v1.json","title":"metricas_concordancia_evaluador.v1","description":"Concordancia del evaluador normativo NeuroCNT con la decisión humana, por versión del prompt: salida de public.metricas_concordancia_evaluador(p_origen, p_desde, p_hasta, p_ciudad_id), que solo ejecutan validación y administración (errores de metricas_guardas). Un solo origen por respuesta (DA-12, DA-67); días de America/Bogota sobre recibido_en, extremos incluidos, de 1 a 366 días; ciudad opcional. Cuenta los reportes del origen cuya última decisión es aprobar y que tienen una evaluación NeuroCNT cerrada del análisis del score vigente; cada uno cuenta en la prompt_version de esa evaluación. Solo conteos y versiones de catálogo: sin códigos por reporte, identificadores, placas, autores, validadores, coordenadas ni textos. La web calcula los intervalos de Wilson.","type":"object","additionalProperties":false,"required":["version","origen","desde","hasta","ciudad_id","generado_en","universo","por_prompt"],"properties":{"version":{"type":"integer","const":1},"origen":{"type":"string","enum":["real","simulado"]},"desde":{"type":"string","minLength":10,"maxLength":10,"pattern":"^[0-9]{4}-[0-9]{2}-[0-9]{2}$","format":"date"},"hasta":{"type":"string","minLength":10,"maxLength":10,"pattern":"^[0-9]{4}-[0-9]{2}-[0-9]{2}$","format":"date"},"ciudad_id":{"description":"Código DANE de la ciudad filtrada; null sin filtro.","anyOf":[{"type":"string","minLength":5,"maxLength":5,"pattern":"^[0-9]{5}$"},{"type":"null"}]},"generado_en":{"type":"string","minLength":1,"maxLength":40,"format":"date-time"},"universo":{"description":"aprobados: reportes del origen en el rango cuya última decisión es aprobar; con_evaluacion: cuántos de ellos tienen una evaluación NeuroCNT cerrada; sin_origen: reportes del rango sin score vigente, fuera de los demás conteos.","type":"object","additionalProperties":false,"required":["aprobados","con_evaluacion","sin_origen"],"properties":{"aprobados":{"type":"integer","minimum":0},"con_evaluacion":{"type":"integer","minimum":0},"sin_origen":{"type":"integer","minimum":0}}},"por_prompt":{"description":"Una fila por prompt_version presente, sin repetirla. n: aprobados evaluados con esa versión; coincide: la candidata principal (mayor confianza) propone el código confirmado; en_candidatas: el código confirmado aparece en alguna candidata; sin_candidatas: la evaluación no propuso candidatas. coincide ≤ en_candidatas ≤ n − sin_candidatas.","type":"array","maxItems":20,"items":{"type":"object","additionalProperties":false,"required":["prompt_version","n","coincide","en_candidatas","sin_candidatas"],"properties":{"prompt_version":{"type":"string","minLength":1,"maxLength":120,"pattern":"^[a-zA-Z0-9_.:-]{1,120}$"},"n":{"type":"integer","minimum":1},"coincide":{"type":"integer","minimum":0},"en_candidatas":{"type":"integer","minimum":0},"sin_candidatas":{"type":"integer","minimum":0}}}}},"$defs":{"dia":{"type":"string","minLength":10,"maxLength":10,"pattern":"^[0-9]{4}-[0-9]{2}-[0-9]{2}$","format":"date"},"conteo":{"type":"integer","minimum":0}}}'::json::json, pg_temp.j(c)::json),
          c || ' cumple metricas_concordancia_evaluador.v1') end
  from unnest(array['real', 'sim']) as c;

select * from finish();
rollback;

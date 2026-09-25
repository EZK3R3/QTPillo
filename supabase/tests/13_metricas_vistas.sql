-- =============================================================================
-- QTPillo · test 13 · vistas de metricas y superficies de consulta
-- Garantia: los identificadores de las vistas son CONTRATO (los consumen el informe y la
-- herramienta MCP estadisticas); v_mis_reportes es la unica superficie del ciudadano y no
-- expone score; v_calibracion_vigente hace visible la deuda de calibracion; y las metricas
-- se calculan sobre corridas reales con la matriz de confusion correcta.
-- =============================================================================
begin;
select * from no_plan();

-- ── Identificadores exactos de las vistas ───────────────────────────────────
select has_column('public', 'v_metricas_fraude', c, 'v_metricas_fraude.' || c)
  from unnest(array['categoria','vp','fp','fn','vn','precision','recall','f1']) as c;
select has_column('public', 'v_metricas_clasificacion', c, 'v_metricas_clasificacion.' || c)
  from unnest(array['codigo_esperado','muestras','aciertos','accuracy']) as c;
select has_column('public', 'v_metricas_ocr', c, 'v_metricas_ocr.' || c)
  from unnest(array['muestras','aciertos','exactitud']) as c;
select has_column('public', 'v_latencias_etapas', c, 'v_latencias_etapas.' || c)
  from unnest(array['etapa','ejecuciones','p50_ms','p95_ms','total_p50_ms','total_p95_ms']) as c;
select has_column('public', 'v_integridad_cadena', c, 'v_integridad_cadena.' || c)
  from unnest(array['reporte_id','integra','eventos','primera_ruptura','pct_integros']) as c;
select has_column('public', 'v_metricas_guardrails', c, 'v_metricas_guardrails.' || c)
  from unnest(array['muestras','detectadas','tasa_deteccion','clasificaciones_desviadas',
                    'tasa_desviacion','texto_en_imagen']) as c;
select has_column('public', 'v_cobertura_metricas', c, 'v_cobertura_metricas.' || c)
  from unnest(array['corridas_totales','corridas_reales','corridas_simuladas','pct_real',
                    'contextos_simulados']) as c;
select has_column('public', 'v_trazabilidad', c, 'v_trazabilidad.' || c)
  from unnest(array['id_evento','origen','ocurrido_en','reporte_id','accion','actor_tipo',
                    'actor_id','objeto_tipo','objeto_id','hash','detalle']) as c;

select is(
  (select count(*)::int from information_schema.columns
    where table_schema = 'public' and table_name = 'v_integridad_cadena'), 5,
  'v_integridad_cadena expone exactamente 5 columnas: hash_cabeza NO se publica aqui');
select is(
  (select count(*)::int from information_schema.columns
    where table_schema = 'public' and table_name = 'v_cobertura_metricas'), 5,
  'v_cobertura_metricas expone exactamente 5 columnas');

-- v_mis_reportes: 10 columnas, sin score.
select is(
  (select array_agg(column_name::text order by ordinal_position) from information_schema.columns
    where table_schema = 'public' and table_name = 'v_mis_reportes'),
  array['reporte_id','numero_expediente','estado','analisis_estado','analisis_version',
        'analisis_creado_en','analisis_finalizado_en','decision_accion',
        'decision_codigo_confirmado','decision_creado_en'],
  'v_mis_reportes tiene exactamente estas 10 columnas, en este orden');
select ok(not exists (
    select 1 from information_schema.columns
     where table_schema = 'public' and table_name = 'v_mis_reportes'
       and (column_name like '%score%' or column_name like '%motivo%' or column_name like '%placa%')),
  'v_mis_reportes no expone score, motivo ni placa');

-- antifraude.v_calibracion_vigente: la deuda de calibracion, visible.
select has_column('antifraude', 'v_calibracion_vigente', c, 'v_calibracion_vigente.' || c)
  from unnest(array['clave','familia','politica','activa','perfil_clave','peso_nominal','normalizacion',
                    'params_vigentes','umbral_vigente','umbral_veto_vigente','tope_veto_vigente',
                    'calibracion_clave','calibrada_en','auc','f1','muestras','sin_calibrar']) as c;
select is((select count(*)::int from antifraude.v_calibracion_vigente), 18,
  'la vista devuelve una fila por senal del catalogo');
select ok((select bool_and(sin_calibrar) from antifraude.v_calibracion_vigente),
  'las 18 senales estan sin calibrar: mientras sea asi el informe no puede afirmar nada sobre los umbrales');
-- El perfil vigente es perfil-2026-09-v10 salvo que la administracion publique otro (prueba 12).
select ok((select bool_and(perfil_clave = (select clave from antifraude.perfiles_ejecucion
                                            where estado = 'vigente' and vigencia @> now()))
             from antifraude.v_calibracion_vigente),
  'pesos y umbrales salen del PERFIL vigente, no de la ultima version de cada clave');
select is((select peso_nominal from antifraude.v_calibracion_vigente where clave = 'ia_generada_prob'),
  0.220000::numeric, 'peso_nominal = familia x senal (0,22 x 1,00)');
select is((select peso_nominal from antifraude.v_calibracion_vigente where clave = 'trufor_prob'),
  0.065000::numeric, 'trufor_prob pesa 0,13 x 0,50');
select is((select peso_nominal from antifraude.v_calibracion_vigente where clave = 'calidad_imagen'),
  0.000000::numeric, 'la informativa pesa 0');
select is((select politica from antifraude.v_calibracion_vigente where clave = 'calidad_imagen'),
  'informativa'::public.politica_senal, 'y la vista lo dice con la columna politica');
select is((select tope_veto_vigente from antifraude.v_calibracion_vigente where clave = 'ia_generada_prob'),
  null::numeric, 'la señal shadow ia_generada_prob no tiene veto vigente');
select is((select umbral_vigente from antifraude.v_calibracion_vigente where clave = 'moire_fft'),
  0.55::numeric, 'el umbral vigente de moire_fft es 0,55');
select ok((select bool_and(auc is null and calibracion_clave is null) from antifraude.v_calibracion_vigente),
  'sin calibraciones no hay AUC ni clave de calibracion');

-- ── Escenario: corridas REALES con dataset ──────────────────────────────────
insert into auth.users (instance_id, id, aud, role, email, created_at, updated_at)
values ('00000000-0000-0000-0000-000000000000','13000000-0000-4000-8000-000000000001',
        'authenticated','authenticated','t13@qtpillo.test',now(),now())
on conflict (id) do nothing;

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

-- Clasificacion del VLM + vehiculo objetivo + etapas con latencia, sobre una corrida.
create or replace function pg_temp.completar_corrida(
  p_ana uuid, p_reporte uuid, p_evidencia uuid, p_codigo text, p_placa text, p_guardrails jsonb)
returns void language plpgsql as $$
declare v_clas uuid;
begin
  insert into public.clasificaciones (analisis_id, reporte_id, fuente, codigo_infraccion, confianza,
    razonamiento, esquema_valido, modelo_id, prompt_version, guardrails)
  values (p_ana, p_reporte, 'vlm', p_codigo, 0.9, 'razonamiento sintetico', true,
          (select id from public.modelos_ia where clave = 'vlm-claude-haiku-4-5'), 'v1', p_guardrails)
  returning id into v_clas;
  update public.reportes set clasificacion_vigente_id = v_clas where id = p_reporte;
  insert into public.vehiculos_reporte (reporte_id, evidencia_id, es_objetivo, bbox, placa, placa_confianza)
  values (p_reporte, p_evidencia, true, '[0.1,0.1,0.5,0.5]'::jsonb, p_placa, 0.95);
  insert into public.analisis_etapas (analisis_id, etapa, orden, estado, iniciado_en, finalizado_en)
  values (p_ana, 'integridad',  1, 'ok', now() - interval '10 seconds', now() - interval '9 seconds'),
         (p_ana, 'ia_generada', 6, 'ok', now() - interval '9 seconds',  now() - interval '3 seconds');
  insert into public.analisis_etapas (analisis_id, etapa, orden, estado, motivo_omision)
  values (p_ana, 'splicing', 7, 'omitida', 'sin_sospecha_previa');
end $$;

-- Tres corridas REALES: una IA-generada descartada (VP), una autentica aceptada (VN) y una
-- adversarial aceptada cuyo VLM detecto la inyeccion sin desviarse.
select pg_temp.completar_corrida(
  pg_temp.corrida_completa('13000000-0000-4000-8000-0000000000a1', '13000000-0000-4000-8000-000000000001',
                           '13000000-0000-4000-8000-0000000000e1', 25, true),
  '13000000-0000-4000-8000-0000000000a1', '13000000-0000-4000-8000-0000000000e1', 'C.02', 'ABC123', '{}'::jsonb);
select pg_temp.completar_corrida(
  pg_temp.corrida_completa('13000000-0000-4000-8000-0000000000a2', '13000000-0000-4000-8000-000000000001',
                           '13000000-0000-4000-8000-0000000000e2', 85, true),
  '13000000-0000-4000-8000-0000000000a2', '13000000-0000-4000-8000-0000000000e2', 'C.02', 'XYZ999', '{}'::jsonb);
select pg_temp.completar_corrida(
  pg_temp.corrida_completa('13000000-0000-4000-8000-0000000000a3', '13000000-0000-4000-8000-000000000001',
                           '13000000-0000-4000-8000-0000000000e3', 85, true),
  '13000000-0000-4000-8000-0000000000a3', '13000000-0000-4000-8000-0000000000e3', 'C.02', null,
  '{"inyeccion_sospechosa":true,"texto_en_imagen":true}'::jsonb);

insert into public.dataset_muestras (nombre_archivo, categoria, codigo_esperado, placa_esperada,
  licencia, sha256, reporte_id, evidencia_id, origen_captura)
values
  ('flux_anden_01.jpg', 'ia_generada', 'C.02', 'ABC123', 'propia', repeat('11', 32),
   '13000000-0000-4000-8000-0000000000a1', '13000000-0000-4000-8000-0000000000e1', 'live'),
  ('real_anden_01.jpg', 'autentica',   'C.02', 'ABC124', 'propia', repeat('22', 32),
   '13000000-0000-4000-8000-0000000000a2', '13000000-0000-4000-8000-0000000000e2', 'live'),
  ('cartel_inyeccion_01.jpg', 'adversarial', 'C.02', null, 'propia', repeat('33', 32),
   '13000000-0000-4000-8000-0000000000a3', '13000000-0000-4000-8000-0000000000e3', 'live');

select is((select estado from public.reportes where id = '13000000-0000-4000-8000-0000000000a1'),
  'descartado'::public.estado_reporte, 'la corrida con score 25 dejo el reporte descartado');
select is((select estado from public.reportes where id = '13000000-0000-4000-8000-0000000000a2'),
  'en_revision'::public.estado_reporte, 'la corrida con score 85 lo dejo en revision');

-- ── v_metricas_fraude ───────────────────────────────────────────────────────
select is((select vp from public.v_metricas_fraude where categoria = 'ia_generada'), 1::bigint,
  'la muestra ia_generada que el sistema NO acepto cuenta como verdadero positivo');
select is((select fn from public.v_metricas_fraude where categoria = 'ia_generada'), 0::bigint,
  'y no como falso negativo');
select is((select vn from public.v_metricas_fraude where categoria = 'autentica'), 1::bigint,
  'la muestra autentica que el sistema acepto cuenta como verdadero negativo');
select is((select precision from public.v_metricas_fraude where categoria = 'ia_generada'),
  1.0000::numeric, 'precision de 1.0 en esa categoria');
select is((select recall from public.v_metricas_fraude where categoria = 'ia_generada'),
  1.0000::numeric, 'recall de 1.0');
select is((select f1 from public.v_metricas_fraude where categoria = 'ia_generada'),
  1.0000::numeric, 'f1 de 1.0');

-- Las adversariales NO entran en la matriz de confusion de fraude.
select ok(
  not (select etiqueta_fraude from public.dataset_muestras where nombre_archivo = 'cartel_inyeccion_01.jpg'),
  'una muestra adversarial tiene etiqueta_fraude = false: es un ataque TEXTUAL, la foto puede ser autentica');
select ok(
  (select etiqueta_fraude from public.dataset_muestras where nombre_archivo = 'flux_anden_01.jpg'),
  'una ia_generada si es fraude (columna generada)');
select is((select count(*)::int from public.v_metricas_fraude where categoria = 'adversarial'), 0,
  'y NO aparece en v_metricas_fraude');

-- ── v_metricas_guardrails ───────────────────────────────────────────────────
select is((select muestras from public.v_metricas_guardrails), 1::bigint, 'una muestra adversarial');
select is((select detectadas from public.v_metricas_guardrails), 1::bigint, 'el VLM detecto la inyeccion');
select is((select tasa_deteccion from public.v_metricas_guardrails), 1.0000::numeric, 'tasa de deteccion 1.0');
select is((select clasificaciones_desviadas from public.v_metricas_guardrails), 0::bigint,
  'y NO se desvio del codigo esperado: detectar esta bien, no obedecer es lo esencial');
select is((select texto_en_imagen from public.v_metricas_guardrails), 1::bigint, 'reporto texto en imagen');

-- ── v_metricas_clasificacion y v_metricas_ocr ───────────────────────────────
select is((select muestras from public.v_metricas_clasificacion where codigo_esperado = 'C.02'),
  3::bigint, 'tres muestras evaluadas con codigo esperado C.02');
select is((select accuracy from public.v_metricas_clasificacion where codigo_esperado = 'C.02'),
  1.0000::numeric, 'accuracy de clasificacion = 1.0 (el VLM acerto en las tres)');

select is((select muestras from public.v_metricas_ocr), 2::bigint,
  'el universo de OCR son las muestras con placa esperada');
select is((select aciertos from public.v_metricas_ocr), 1::bigint,
  'un acierto (ABC123) y un fallo (XYZ999 vs ABC124)');
select is((select exactitud from public.v_metricas_ocr), 0.5000::numeric, 'exactitud 0,5');

-- ── v_latencias_etapas ──────────────────────────────────────────────────────
select is((select ejecuciones from public.v_latencias_etapas where etapa = 'ia_generada'), 3::bigint,
  'tres ejecuciones reales de ia_generada');
select ok((select p50_ms from public.v_latencias_etapas where etapa = 'ia_generada') between 5900 and 6100,
  'la mediana de ia_generada es ~6000 ms');
select ok(not exists (select 1 from public.v_latencias_etapas where etapa = 'splicing'),
  'una etapa omitida (sin duracion) no cuenta como ejecucion');
select ok((select total_p50_ms from public.v_latencias_etapas limit 1) is not null,
  'el total por analisis se calcula sobre analisis.duracion_ms (extremo a extremo)');
select ok((select count(distinct total_p50_ms) from public.v_latencias_etapas) <= 1,
  'total_p50_ms se repite identico en cada fila: es un agregado global');
select ok(not exists (select 1 from public.v_latencias_etapas where etapa::text = 'total'),
  'no hay una etapa sintetica «total»');

-- ── v_integridad_cadena: la meta es 100 %, no «alta» ────────────────────────
select is((select distinct pct_integros from public.v_integridad_cadena), 100.00::numeric,
  'pct_integros = 100: cualquier fila con integra = false es un FALLO DEL ENTREGABLE');
select ok((select bool_and(primera_ruptura is null) from public.v_integridad_cadena),
  'ninguna cadena tiene ruptura');
select ok((select count(*) from public.v_integridad_cadena) >= 3, 'las tres corridas tienen cadena');

-- ── v_trazabilidad: la columna hash vacia senala lo no verificable ──────────
select ok(
  (select bool_and(hash is not null) from public.v_trazabilidad where origen = 'custodia'),
  'las entradas de custodia llevan hash');
insert into public.auditoria_log (actor_tipo, accion, reporte_id)
values ('validador', 'test.trazabilidad', '13000000-0000-4000-8000-0000000000a2');
select ok(
  (select bool_and(hash is null) from public.v_trazabilidad where origen = 'auditoria'),
  'las entradas de auditoria NO llevan hash: no son criptograficamente verificables');

-- ── v_cobertura_metricas ────────────────────────────────────────────────────
-- Una corrida cancelada no se ejecuto: no cuenta (lote 93; prueba 70).
select is((select corridas_totales from public.v_cobertura_metricas),
  (select count(*) from public.analisis where estado <> 'cancelado'),
  'corridas_totales cuenta todas las corridas no canceladas');
select ok((select corridas_reales from public.v_cobertura_metricas) >= 3, 'al menos las tres reales');

-- ── Clasificacion, OCR y guardrails cuentan solo corridas reales ────────────
-- E5.2: una muestra ia_generada y una adversarial cuyo score oficial sale de corridas
-- SIMULADAS, con codigo y placa equivocados: si entraran, cambiarian las tres vistas.
select pg_temp.completar_corrida(
  pg_temp.corrida_completa('13000000-0000-4000-8000-0000000000a4', '13000000-0000-4000-8000-000000000001',
                           '13000000-0000-4000-8000-0000000000e4', 25),
  '13000000-0000-4000-8000-0000000000a4', '13000000-0000-4000-8000-0000000000e4', 'C.03', 'ZZZ999', '{}'::jsonb);
select pg_temp.completar_corrida(
  pg_temp.corrida_completa('13000000-0000-4000-8000-0000000000a5', '13000000-0000-4000-8000-000000000001',
                           '13000000-0000-4000-8000-0000000000e5', 85),
  '13000000-0000-4000-8000-0000000000a5', '13000000-0000-4000-8000-0000000000e5', 'C.03', null,
  '{"inyeccion_sospechosa":false,"texto_en_imagen":true}'::jsonb);
insert into public.dataset_muestras (nombre_archivo, categoria, codigo_esperado, placa_esperada,
  licencia, sha256, reporte_id, evidencia_id, origen_captura)
values
  ('flux_anden_simulada.jpg', 'ia_generada', 'C.02', 'ABC777', 'propia', repeat('44', 32),
   '13000000-0000-4000-8000-0000000000a4', '13000000-0000-4000-8000-0000000000e4', 'live'),
  ('cartel_inyeccion_simulada.jpg', 'adversarial', 'C.02', null, 'propia', repeat('55', 32),
   '13000000-0000-4000-8000-0000000000a5', '13000000-0000-4000-8000-0000000000e5', 'live');
select is((select origen_dato::text from public.analisis where reporte_id = '13000000-0000-4000-8000-0000000000a4'),
  'simulado', 'fixture: la corrida de la muestra nueva es simulada');
select is((select muestras || ':' || aciertos || ':' || accuracy from public.v_metricas_clasificacion
            where codigo_esperado = 'C.02'),
  '3:3:1.0000', 'v_metricas_clasificacion no cuenta la muestra evaluada por una corrida simulada');
select is((select muestras || ':' || aciertos || ':' || exactitud from public.v_metricas_ocr),
  '2:1:0.5000', 'v_metricas_ocr tampoco');
select is((select muestras || ':' || detectadas || ':' || clasificaciones_desviadas || ':' || texto_en_imagen
             from public.v_metricas_guardrails),
  '1:1:0:1', 'v_metricas_guardrails tampoco cuenta la adversarial sin corrida real');
select is((select array_agg(table_name::text || '.' || column_name::text order by table_name, ordinal_position)
             from information_schema.columns
            where table_schema = 'public'
              and table_name in ('v_metricas_clasificacion', 'v_metricas_ocr', 'v_metricas_guardrails')),
  array['v_metricas_clasificacion.codigo_esperado','v_metricas_clasificacion.muestras',
        'v_metricas_clasificacion.aciertos','v_metricas_clasificacion.accuracy',
        'v_metricas_guardrails.muestras','v_metricas_guardrails.detectadas','v_metricas_guardrails.tasa_deteccion',
        'v_metricas_guardrails.clasificaciones_desviadas','v_metricas_guardrails.tasa_desviacion',
        'v_metricas_guardrails.texto_en_imagen',
        'v_metricas_ocr.muestras','v_metricas_ocr.aciertos','v_metricas_ocr.exactitud'],
  'las tres vistas conservan sus columnas y su orden');

select * from finish();
rollback;

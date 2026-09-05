-- =============================================================================
-- QTPillo · test 13 · vistas de métricas
-- Cubre C08-E1 (tiempo), C16-E1, C16-E2 · valida los lotes 05 y 09
-- =============================================================================
begin;
select * from no_plan();

-- ── INC-24: los identificadores SQL son CONTRATO, no propuesta ──────────────
-- El informe de metricas del entregable y la herramienta MCP `estadisticas` los consumen
-- tal cual. Se comprueban ANTES de cualquier asercion de valor.
select has_column('public','v_metricas_fraude', c, 'v_metricas_fraude.' || c)
  from unnest(array['categoria','vp','fp','fn','vn','precision','recall','f1']) as c;
select has_column('public','v_metricas_clasificacion', c, 'v_metricas_clasificacion.' || c)
  from unnest(array['codigo_esperado','muestras','aciertos','accuracy']) as c;
select has_column('public','v_metricas_ocr', c, 'v_metricas_ocr.' || c)
  from unnest(array['muestras','aciertos','exactitud']) as c;
select has_column('public','v_latencias_etapas', c, 'v_latencias_etapas.' || c)
  from unnest(array['etapa','ejecuciones','p50_ms','p95_ms','total_p50_ms','total_p95_ms']) as c;
select has_column('public','v_integridad_cadena', c, 'v_integridad_cadena.' || c)
  from unnest(array['reporte_id','integra','eventos','primera_ruptura','pct_integros']) as c;

-- INC-26: la vista de integridad expone CINCO columnas, ni una mas.
select is(
  (select count(*)::int from information_schema.columns
    where table_schema='public' and table_name='v_integridad_cadena'), 5,
  'v_integridad_cadena expone exactamente 5 columnas: hash_cabeza NO se publica aqui, '
  'porque es el valor que se sella con OpenTimestamps y su lugar es el expediente '
  'verificable, no un listado de diagnostico (INC-26)');

-- INC-25: una fila por etapa; NO existe una fila con etapa = 'total'.
select ok(
  not exists (select 1 from public.v_latencias_etapas where etapa::text = 'total'),
  'no hay una etapa sintetica «total»: obligaria a todo consumidor a excluirla al sumar, '
  'y etapa es un enum cerrado en el que total no existe (INC-25)');

-- ── Escenario mínimo con dataset y corridas sintéticas ──────────────────────
insert into auth.users (instance_id, id, aud, role, email, created_at, updated_at)
values ('00000000-0000-0000-0000-000000000000','99000000-0000-4000-8000-000000000001',
        'authenticated','authenticated','t13@qtpillo.test',now(),now())
on conflict (id) do nothing;

-- Dos muestras: una IA-generada que el sistema NO acepta (verdadero positivo) y una
-- autentica que SI acepta (verdadero negativo).
create or replace function pg_temp.corrida(
  p_rep uuid, p_score numeric, p_banda public.decision_umbral, p_codigo text) returns uuid
language plpgsql as $$
declare v_ana uuid; v_score uuid; v_clas uuid;
begin
  insert into public.reportes (id, autor_id, ubicacion, aviso_legal_id, consentimiento_hash)
  values (p_rep, '99000000-0000-4000-8000-000000000001',
    extensions.st_setsrid(extensions.st_makepoint(-75.5812, 6.2442), 4326)::extensions.geography,
    (select id from public.avisos_legales where vigente_hasta is null),
    (select sha256 from public.avisos_legales where vigente_hasta is null));

  insert into public.analisis (reporte_id, version) values (p_rep, 1) returning id into v_ana;

  insert into public.analisis_etapas (analisis_id, etapa, orden, estado, iniciado_en, finalizado_en)
  values (v_ana,'integridad',1,'ok', now() - interval '10 seconds', now() - interval '9 seconds'),
         (v_ana,'ia_generada',6,'ok', now() - interval '9 seconds', now() - interval '3 seconds'),
         (v_ana,'splicing',7,'omitida', null, null);
  update public.analisis_etapas set motivo_omision = 'sin_sospecha_previa'
   where analisis_id = v_ana and etapa = 'splicing';

  insert into public.scores (analisis_id, reporte_id, configuracion_pesos_id,
    configuracion_umbrales_id, configuracion_senales_id, score_bruto, score,
    umbral_bajo, umbral_alto, decision_umbral, score_card)
  select v_ana, p_rep,
    (select id from public.configuraciones where clave='pesos_senales'    and vigente_hasta is null),
    (select id from public.configuraciones where clave='umbrales_score'   and vigente_hasta is null),
    (select id from public.configuraciones where clave='umbrales_senales' and vigente_hasta is null),
    p_score, p_score, 40, 70, p_banda,
    jsonb_build_object('version',2,'score',p_score,'score_bruto',p_score,
                       'decision_umbral',p_banda,'senales','[]'::jsonb)
  returning id into v_score;

  insert into public.clasificaciones (analisis_id, reporte_id, fuente, codigo_infraccion,
    confianza, razonamiento, esquema_valido, modelo_id, prompt_version)
  select v_ana, p_rep, 'vlm', p_codigo, 0.9, 'razonamiento sintetico', true,
         (select id from public.modelos_ia where clave='vlm-claude-haiku-4-5'), 'v1'
  returning id into v_clas;

  update public.analisis set estado='en_proceso' where id=v_ana;
  update public.analisis set estado='completado', finalizado_en = now() where id=v_ana;
  update public.reportes set score_vigente_id=v_score, clasificacion_vigente_id=v_clas
   where id=p_rep;
  return v_ana;
end $$;

select pg_temp.corrida('99000000-0000-4000-8000-0000000000a1', 25.00, 'descartar', 'C.02');
select pg_temp.corrida('99000000-0000-4000-8000-0000000000a2', 85.00, 'aceptar',   'C.02');

insert into public.dataset_muestras (nombre_archivo, categoria, codigo_esperado,
  placa_esperada, licencia, sha256, reporte_id)
values
  ('flux_anden_01.jpg','ia_generada','C.02','ABC123','propia', repeat('11',32),
   '99000000-0000-4000-8000-0000000000a1'),
  ('real_anden_01.jpg','autentica','C.02','ABC124','propia', repeat('22',32),
   '99000000-0000-4000-8000-0000000000a2');

-- ── v_metricas_fraude ───────────────────────────────────────────────────────
select is((select vp from public.v_metricas_fraude where categoria='ia_generada'), 1::bigint,
  'la muestra ia_generada que el sistema NO acepto cuenta como verdadero positivo');
select is((select vn from public.v_metricas_fraude where categoria='autentica'), 1::bigint,
  'la muestra autentica que el sistema acepto cuenta como verdadero negativo');
select is((select precision from public.v_metricas_fraude where categoria='ia_generada'),
  1.0000::numeric, 'precision de 1.0 en esa categoria');

-- INC-31: las adversariales NO entran en la matriz de confusion de fraude.
insert into public.dataset_muestras (nombre_archivo, categoria, licencia, sha256)
values ('cartel_inyeccion_01.jpg','adversarial','propia', repeat('33',32));

select ok(
  not (select etiqueta_fraude from public.dataset_muestras
        where nombre_archivo='cartel_inyeccion_01.jpg'),
  'una muestra adversarial tiene etiqueta_fraude = FALSE (INC-31): es un ataque TEXTUAL '
  'contra el VLM, no una imagen manipulada, y la foto puede ser perfectamente autentica');

select is(
  (select count(*)::int from public.v_metricas_fraude where categoria='adversarial'), 0,
  'y NO aparece en v_metricas_fraude: contarla como fraude sesgaba a la baja precision y '
  'recall del detector visual, midiendo un detector de imagenes contra un ataque textual');

-- ── v_metricas_clasificacion y v_metricas_ocr ───────────────────────────────
select is((select muestras from public.v_metricas_clasificacion where codigo_esperado='C.02'),
  2::bigint, 'dos muestras evaluadas con codigo esperado C.02');
select is((select accuracy from public.v_metricas_clasificacion where codigo_esperado='C.02'),
  1.0000::numeric, 'accuracy de clasificacion = 1.0 (el VLM acerto en las dos)');

select is((select muestras from public.v_metricas_ocr), 2::bigint,
  'el universo de OCR son las muestras con placa esperada: medir aciertos contra un null '
  'no significa nada');

-- ── v_latencias_etapas ──────────────────────────────────────────────────────
select ok((select p50_ms from public.v_latencias_etapas where etapa='ia_generada') > 0,
  'la etapa ia_generada tiene mediana de latencia positiva');
select ok((select total_p50_ms from public.v_latencias_etapas limit 1) is not null,
  'el total por analisis se calcula sobre analisis.duracion_ms, que es el tiempo EXTREMO A '
  'EXTREMO y no la suma de etapas: las etapas 3 a 7 pueden correr en paralelo (C08-E1)');
select ok((select count(distinct total_p50_ms) from public.v_latencias_etapas) <= 1,
  'total_p50_ms se repite identico en cada fila: es un agregado global de la vista (INC-25)');

-- ── v_integridad_cadena: la meta es 100 %, no «alta» ────────────────────────
select is((select distinct pct_integros from public.v_integridad_cadena), 100.00::numeric,
  'pct_integros = 100: cualquier fila con integra=false es un FALLO DEL ENTREGABLE, no una '
  'estadistica (C16-E2)');
select ok(
  (select bool_and(primera_ruptura is null) from public.v_integridad_cadena),
  'ninguna cadena tiene ruptura');

-- ── v_metricas_guardrails (v3) ──────────────────────────────────────────────
select has_column('public','v_metricas_guardrails', c, 'v_metricas_guardrails.' || c)
  from unnest(array['muestras','detectadas','tasa_deteccion','clasificaciones_desviadas',
                    'tasa_desviacion','texto_en_imagen']) as c;

select * from finish();
rollback;

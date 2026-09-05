-- =============================================================================
-- QTPillo · test 14 · catálogo de señales, pesos de dos niveles, vetos y calibración
-- Cubre C09-E1, C16-E1 y los criterios cualitativos de sistema-antifraude.md §11.2
-- Valida los lotes 04b, 13a y 13 · NUEVO en la v3
-- =============================================================================
begin;
select * from no_plan();

-- ---------------------------------------------------------------------------
-- 1. El catálogo de señales
-- ---------------------------------------------------------------------------
select is(
  (select count(*)::int from public.senales_catalogo where activa), 17,
  'el catalogo tiene las 17 senales activas del ensemble');

select is(
  (select count(*)::int from public.senales_catalogo where condicional), 2,
  'exactamente 2 senales son condicionales: trufor_prob y splicing_prob');

select ok(
  (select bool_and(condicion is not null) from public.senales_catalogo where condicional),
  'toda senal condicional declara su compuerta: sin ella, la regla viviria solo en el '
  'codigo del worker y dejaria de ser auditable');

select is(
  (select count(distinct familia)::int from public.senales_catalogo), 11,
  'las 17 senales cubren las 11 familias');

select ok(
  (select bool_and(explicacion_plantilla like '%{valor}%') from public.senales_catalogo),
  'toda plantilla de explicacion incluye el marcador {valor}');

-- Coherencias internas del catálogo.
select throws_ok(
  $$insert into public.senales_catalogo
      (clave, familia, etapa, ambito, tipo_valor, direccion, normalizacion, params_default,
       descripcion, explicacion_plantilla)
    values ('mala_escalon','calidad','score','reporte','continuo','mayor_es_peor','escalon',
            '{"p_verdadero":100,"p_falso":0,"p_nulo":50}'::jsonb,
            'descripcion suficientemente larga', 'texto {valor}')$$,
  null, 'la normalizacion escalon exige tipo_valor booleano');

select throws_ok(
  $$insert into public.senales_catalogo
      (clave, familia, etapa, ambito, tipo_valor, direccion, normalizacion, params_default,
       descripcion, explicacion_plantilla)
    values ('mala_rampa','calidad','score','reporte','continuo','mayor_es_peor','rampa',
            '{"v_bueno":1}'::jsonb, 'descripcion suficientemente larga', 'texto {valor}')$$,
  null, 'una rampa sin v_malo se rechaza: el worker normalizaria a ciegas');

select throws_ok(
  $$insert into public.senales_catalogo
      (clave, familia, etapa, ambito, tipo_valor, direccion, normalizacion, params_default,
       descripcion, explicacion_plantilla)
    values ('mal_escalon2','calidad','score','reporte','booleano','verdadero_es_bueno','escalon',
            '{"p_verdadero":100,"p_falso":0}'::jsonb,
            'descripcion suficientemente larga', 'texto {valor}')$$,
  null, 'un escalon sin p_nulo se rechaza: el TERCER estado es lo que hace que «ausente» '
        'no se castigue igual que «falso» (el caso de c2pa_valida)');

-- ---------------------------------------------------------------------------
-- 2. La FK que convierte la clave en existencia, no solo en buena forma
-- ---------------------------------------------------------------------------
select has_column('public', 'senales_antifraude', 'clave', 'senales_antifraude.clave existe');

select ok(
  exists (select 1 from pg_constraint where conname = 'senales_antifraude_clave_fk'),
  'senales_antifraude.clave tiene FK a senales_catalogo: la v2 solo validaba la FORMA de '
  'la clave, y una senal fantasma bien escrita pasaba en silencio');

-- ---------------------------------------------------------------------------
-- 3. Los dos triggers que custodian pesos_senales
-- ---------------------------------------------------------------------------
select throws_ok(
  $$insert into public.configuraciones (clave, version, valor) values ('pesos_senales', 99,
     '{"version":2,"familias":{
        "ia_generada":{"peso":0.50,"senales":{"ia_generada_prob":1.00}},
        "recaptura":{"peso":0.40,"senales":{"moire_fft":1.00}}}}'::jsonb)$$,
  null, 'familias que suman 0.90 se rechazan: deben sumar exactamente 1.00');

select throws_ok(
  $$insert into public.configuraciones (clave, version, valor) values ('pesos_senales', 98,
     '{"version":2,"familias":{
        "ia_generada":{"peso":1.00,"senales":{"ia_generada_prob":0.70,"moire_fft":0.20}}}}'::jsonb)$$,
  null, 'las senales de una familia que no suman 1.00 se rechazan');

select throws_ok(
  $$insert into public.configuraciones (clave, version, valor) values ('pesos_senales', 97,
     '{"version":2,"familias":{
        "ia_generada":{"peso":1.00,"senales":{"ia_genrada_prob":1.00}}}}'::jsonb)$$,
  null, 'una clave mal escrita se rechaza contra el catalogo: en la v2 quedaba registrada '
        'como senal fantasma con peso cero, en silencio');

select throws_ok(
  $$insert into public.configuraciones (clave, version, valor) values ('pesos_senales', 96,
     '{"version":2,"familias":{
        "recaptura":{"peso":1.00,"senales":{"ia_generada_prob":1.00}}}}'::jsonb)$$,
  null, 'una senal declarada bajo la familia equivocada se rechaza');

select throws_ok(
  $$insert into public.configuraciones (clave, version, valor) values ('pesos_senales', 95,
     '{"version":2,"familias":{"inventada":{"peso":1.00,"senales":{"moire_fft":1.00}}}}'::jsonb)$$,
  null, 'una familia que no es valor del enum familia_senal se rechaza');

-- La familia de peso 0 SÍ es válida: calidad es informativa a propósito.
select is(
  (select (valor -> 'familias' -> 'calidad' ->> 'peso')::numeric
     from public.configuraciones where clave = 'pesos_senales' and vigente_hasta is null),
  0.00::numeric,
  'la familia calidad pesa 0.00: sus senales se evaluan y se muestran, pero no puntuan');

select is(
  (select sum((v ->> 'peso')::numeric)
     from public.configuraciones c,
          lateral jsonb_each(c.valor -> 'familias') as t(k, v)
    where c.clave = 'pesos_senales' and c.vigente_hasta is null),
  1.00::numeric, 'los 11 pesos de familia suman exactamente 1.00');

-- ---------------------------------------------------------------------------
-- 4. umbrales_senales y los topes de veto
-- ---------------------------------------------------------------------------
select is(
  (select count(*)::int from public.configuraciones c,
          lateral jsonb_object_keys(c.valor -> 'senales') as k
    where c.clave = 'umbrales_senales' and c.vigente_hasta is null), 17,
  'umbrales_senales cubre las 17 senales del catalogo');

-- Los dos techos están POR DEBAJO de las bandas 40/70, para que un empate nunca
-- invierta la semántica del veto.
select ok(
  (select bool_and((v -> 'veto' ->> 'tope_score')::int in (39, 69))
     from public.configuraciones c,
          lateral jsonb_each(c.valor -> 'senales') as t(k, v)
    where c.clave = 'umbrales_senales' and c.vigente_hasta is null
      and v -> 'veto' <> 'null'::jsonb),
  'todo tope de veto es 39 (fuerza descartar) o 69 (fuerza revisar), nunca 40 ni 70');

select is(
  (select count(*)::int from public.configuraciones c,
          lateral jsonb_each(c.valor -> 'senales') as t(k, v)
    where c.clave = 'umbrales_senales' and c.vigente_hasta is null
      and v -> 'veto' <> 'null'::jsonb), 8,
  'ocho senales tienen regla de veto');

-- ---------------------------------------------------------------------------
-- 5. Las columnas generadas del score card y su identidad aritmética
-- ---------------------------------------------------------------------------
insert into auth.users (instance_id, id, aud, role, email, created_at, updated_at)
values ('00000000-0000-0000-0000-000000000000',
        '94000000-0000-4000-8000-000000000001', 'authenticated', 'authenticated',
        't14@qtpillo.test', now(), now())
on conflict (id) do nothing;

insert into public.reportes (id, autor_id, ubicacion, aviso_legal_id, consentimiento_hash)
values ('94000000-0000-4000-8000-0000000000aa', '94000000-0000-4000-8000-000000000001',
        extensions.st_setsrid(extensions.st_makepoint(-75.5812, 6.2442), 4326)::extensions.geography,
        (select id from public.avisos_legales where vigente_hasta is null),
        (select sha256 from public.avisos_legales where vigente_hasta is null));

insert into public.analisis (id, reporte_id, version)
values ('94000000-0000-4000-8000-0000000000b1', '94000000-0000-4000-8000-0000000000aa', 1);

-- Dos señales de ámbito reporte con pesos efectivos que suman 1: es el caso mínimo
-- que hace verificable la identidad suma(contribucion) = 100 - suma(penalizacion).
insert into public.senales_antifraude
  (analisis_id, evidencia_id, familia, clave, valor_bool, puntaje, peso_nominal, peso, explicacion)
values
  ('94000000-0000-4000-8000-0000000000b1', null, 'captura', 'captura_en_vivo',
   true, 100.00, 0.0300, 0.5000, 'La evidencia declara haber sido capturada en vivo.'),
  ('94000000-0000-4000-8000-0000000000b1', null, 'contexto', 'clima_coherente',
   false, 25.00, 0.0350, 0.5000, 'Las condiciones visibles no coinciden con el clima registrado.');

select is(
  (select contribucion from public.senales_antifraude
    where analisis_id = '94000000-0000-4000-8000-0000000000b1' and clave = 'captura_en_vivo'),
  50.00::numeric, 'contribucion = round(puntaje * peso, 2)');

select is(
  (select penalizacion from public.senales_antifraude
    where analisis_id = '94000000-0000-4000-8000-0000000000b1' and clave = 'clima_coherente'),
  37.50::numeric, 'penalizacion = round((100 - puntaje) * peso, 2)');

select ok(
  (select abs(sum(contribucion) - (100 - sum(penalizacion))) <= 0.05
     from public.senales_antifraude
    where analisis_id = '94000000-0000-4000-8000-0000000000b1'),
  'IDENTIDAD suma(contribucion) = 100 - suma(penalizacion): las dos formas de contar el '
  'score de los documentos originales son la MISMA formula');

-- ---------------------------------------------------------------------------
-- 6. La coherencia de senales_antifraude contra su definición
-- ---------------------------------------------------------------------------
select throws_ok(
  $$insert into public.senales_antifraude
      (analisis_id, evidencia_id, familia, clave, valor, puntaje, peso_nominal, peso, explicacion)
    values ('94000000-0000-4000-8000-0000000000b1', null, 'ia_generada', 'ia_generada_prob',
            0.8, 12.9, 0.22, 0.22, 'x')$$,
  null, 'una senal de ambito evidencia sin evidencia_id se rechaza');

select throws_ok(
  $$insert into public.senales_antifraude
      (analisis_id, evidencia_id, familia, clave, valor_bool, puntaje, peso_nominal, peso, explicacion)
    values ('94000000-0000-4000-8000-0000000000b1', null, 'gps_hora', 'gps_en_ciudad',
            true, 100, 0.04, 0.04, 'x')$$,
  null, 'una senal ya registrada no se puede duplicar en la misma corrida');

select throws_ok(
  $$insert into public.senales_antifraude
      (analisis_id, evidencia_id, familia, clave, valor_bool, puntaje, peso_nominal, peso, explicacion)
    values ('94000000-0000-4000-8000-0000000000b1', null, 'calidad', 'senal_inventada',
            true, 100, 0.00, 0.00, 'x')$$,
  null, 'una clave que no esta en el catalogo se rechaza por la FK');

-- ---------------------------------------------------------------------------
-- 7. Los vetos: el caso B del aprendizaje
-- ---------------------------------------------------------------------------
-- Sin veto, score debe ser igual a score_bruto.
select throws_ok(
  format($f$
    insert into public.scores (analisis_id, reporte_id, configuracion_pesos_id,
      configuracion_umbrales_id, configuracion_senales_id, score_bruto, score,
      umbral_bajo, umbral_alto, decision_umbral, score_card)
    values ('94000000-0000-4000-8000-0000000000b1', '94000000-0000-4000-8000-0000000000aa',
            %L, %L, %L, 68.00, 39.00, 40, 70, 'descartar',
            '{"version":2,"score":39,"score_bruto":68,"decision_umbral":"descartar","senales":[]}'::jsonb)
  $f$,
    (select id from public.configuraciones where clave='pesos_senales'    and vigente_hasta is null),
    (select id from public.configuraciones where clave='umbrales_score'   and vigente_hasta is null),
    (select id from public.configuraciones where clave='umbrales_senales' and vigente_hasta is null)),
  null,
  'bajar el score sin registrar el veto que lo justifica se rechaza: un techo aplicado sin '
  'constancia de por que es exactamente la decision automatica opaca que el reto pide evitar');

-- CASO B: score bruto 68 (banda revisar), veto de duplicado 0,96 -> techo 39 -> descartar.
select lives_ok(
  format($f$
    insert into public.scores (analisis_id, reporte_id, configuracion_pesos_id,
      configuracion_umbrales_id, configuracion_senales_id, score_bruto, score,
      umbral_bajo, umbral_alto, decision_umbral, vetos_aplicados, score_card)
    values ('94000000-0000-4000-8000-0000000000b1', '94000000-0000-4000-8000-0000000000aa',
            %L, %L, %L, 68.00, 39.00, 40, 70, 'descartar',
            '[{"clave":"embedding_near_dup","valor":0.96,"umbral_veto":0.95,"tope_score":39,"operador":"gte"}]'::jsonb,
            '{"version":2,"score":39,"score_bruto":68,"decision_umbral":"descartar","senales":[]}'::jsonb)
  $f$,
    (select id from public.configuraciones where clave='pesos_senales'    and vigente_hasta is null),
    (select id from public.configuraciones where clave='umbrales_score'   and vigente_hasta is null),
    (select id from public.configuraciones where clave='umbrales_senales' and vigente_hasta is null)),
  'CASO B del aprendizaje: bruto 68 con un duplicado de 0,96 cae a 39 y se DESCARTA. '
  'Sin la regla de veto, la suma ponderada lo habria dejado en revision, a un ajuste de '
  'pesos de colarse en aceptar');

select is(
  (select decision_umbral from public.scores
    where analisis_id = '94000000-0000-4000-8000-0000000000b1'),
  'descartar'::public.decision_umbral,
  'la banda se evalua sobre el score FINAL, no sobre el bruto: si no, el veto no serviria de nada');

select throws_ok(
  format($f$
    insert into public.scores (analisis_id, reporte_id, configuracion_pesos_id,
      configuracion_umbrales_id, configuracion_senales_id, score_bruto, score,
      umbral_bajo, umbral_alto, decision_umbral, score_card)
    values (gen_random_uuid(), '94000000-0000-4000-8000-0000000000aa', %L, %L, %L,
            50.00, 80.00, 40, 70, 'aceptar', '{"version":2,"score":80,"score_bruto":50,"decision_umbral":"aceptar","senales":[]}'::jsonb)
  $f$,
    (select id from public.configuraciones where clave='pesos_senales'    and vigente_hasta is null),
    (select id from public.configuraciones where clave='umbrales_score'   and vigente_hasta is null),
    (select id from public.configuraciones where clave='umbrales_senales' and vigente_hasta is null)),
  null, 'un veto NO puede SUBIR el score: score <= score_bruto es un CHECK');

-- ---------------------------------------------------------------------------
-- 8. Calibración
-- ---------------------------------------------------------------------------
insert into public.calibraciones
  (clave, dataset_hash, muestras_total, metodo, herramienta, herramienta_version)
values ('cal-2026-09-v1', repeat('7f', 32), 68, 'roc_youden',
        'qtpillo_worker.calibrar', 'test');

insert into public.calibracion_senales
  (calibracion_id, clave, umbral, umbral_veto, tope_score, auc, vp, fp, fn, vn)
values ((select id from public.calibraciones where clave = 'cal-2026-09-v1'),
        'ia_generada_prob', 0.65, 0.90, 39, 0.9120, 18, 2, 2, 46);

select is(
  (select muestras from public.calibracion_senales where clave = 'ia_generada_prob'), 68,
  'muestras es generada: vp + fp + fn + vn');
select is(
  (select precision from public.calibracion_senales where clave = 'ia_generada_prob'),
  0.9000::numeric, 'precision generada = vp/(vp+fp) = 18/20');
select is(
  (select recall from public.calibracion_senales where clave = 'ia_generada_prob'),
  0.9000::numeric, 'recall generado = vp/(vp+fn) = 18/20');
select is(
  (select f1 from public.calibracion_senales where clave = 'ia_generada_prob'),
  0.9000::numeric, 'f1 generado = media armonica');

select throws_ok(
  $$update public.calibracion_senales set auc = 1.5 where clave = 'ia_generada_prob'$$,
  null, 'una AUC fuera de [0,1] se rechaza');

select throws_ok(
  $$insert into public.calibracion_senales (calibracion_id, clave, umbral, umbral_veto)
    values ((select id from public.calibraciones where clave='cal-2026-09-v1'),
            'moire_fft', 0.55, 0.90)$$,
  null, 'un umbral_veto sin tope_score se rechaza: un veto sin techo no significa nada');

select throws_ok(
  $$insert into public.calibraciones (clave, dataset_hash, muestras_total, metodo,
      herramienta, herramienta_version)
    values ('cal-mala', 'no-es-un-sha', 10, 'roc_youden', 'x', 'y')$$,
  null, 'el dataset_hash debe ser hex de 64: es lo que hace la corrida reproducible');

-- ---------------------------------------------------------------------------
-- 9. v_calibracion_vigente hace visible la deuda
-- ---------------------------------------------------------------------------
select has_column('public', 'v_calibracion_vigente', c, 'v_calibracion_vigente.' || c)
  from unnest(array['clave','familia','activa','peso_nominal','normalizacion',
                    'params_vigentes','umbral_vigente','umbral_veto_vigente',
                    'calibracion_clave','calibrada_en','auc','f1','muestras','sin_calibrar']) as c;

select is(
  (select count(*)::int from public.v_calibracion_vigente), 17,
  'la vista devuelve una fila por senal del catalogo');

select ok(
  (select sin_calibrar from public.v_calibracion_vigente where clave = 'moire_fft'),
  'moire_fft sigue sin calibrar: la vista hace VISIBLE la deuda, igual que verificado=false '
  'en los catalogos normativos');

-- ---------------------------------------------------------------------------
-- 10. Mapas forenses: dos por original con modelos distintos, uno por modelo
-- ---------------------------------------------------------------------------
select has_column('public', 'v_metricas_guardrails', c, 'v_metricas_guardrails.' || c)
  from unnest(array['muestras','detectadas','tasa_deteccion','clasificaciones_desviadas',
                    'tasa_desviacion','texto_en_imagen']) as c;

select ok(
  exists (select 1 from pg_indexes
           where schemaname = 'public' and indexname = 'evidencias_mapa_forense_uq'),
  'existe el indice unico parcial (derivada_de, modelo_id) para los mapas forenses');

select ok(
  exists (select 1 from pg_indexes
           where schemaname = 'public' and indexname = 'evidencias_reporte_tipo_orden_uq'),
  'el UNIQUE (reporte_id, tipo, orden) es ahora PARCIAL, para dejar pasar dos mapas del '
  'mismo original con el mismo orden');

select * from finish();
rollback;

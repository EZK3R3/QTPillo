-- =============================================================================
-- QTPillo · test 15 · plagio separado del fraude, procedencia del dato y confianza
-- Valida los lotes 04c y 05b (§15.15) · NUEVO en la v3c
-- Origen: las tres ideas adoptadas de PixelGuard CA-001
-- =============================================================================
begin;
select * from no_plan();

-- ── Estructura ──────────────────────────────────────────────────────────────
select has_type('public', 'origen_dato', 'el enum origen_dato existe');
select has_column('public', 'analisis',         'origen_dato', 'analisis.origen_dato');
select has_column('public', 'contexto_reporte', 'origen_dato', 'contexto_reporte.origen_dato');
select has_column('public', 'scores', 'probabilidad_plagio', 'scores.probabilidad_plagio');
select has_view('public', 'v_cobertura_metricas', 'la vista de cobertura existe');

-- El default es `simulado` a PROPÓSITO: olvidarlo solo puede dejar fuera de las
-- métricas una corrida real, nunca meter dentro una simulada.
select is(
  (select column_default from information_schema.columns
    where table_schema='public' and table_name='analisis' and column_name='origen_dato'),
  '''simulado''::origen_dato',
  'analisis.origen_dato viene por defecto en simulado: el error por omision SUB-reporta, '
  'que es la unica direccion de fallo aceptable en una metrica que se entrega como '
  'resultado del reto');

select col_not_null('public', 'analisis', 'origen_dato',
  'origen_dato es not null: no hay un tercer estado ambiguo');

-- ── Escenario ───────────────────────────────────────────────────────────────
insert into auth.users (instance_id, id, aud, role, email, created_at, updated_at)
values ('00000000-0000-0000-0000-000000000000','a5000000-0000-4000-8000-000000000001',
        'authenticated','authenticated','t15@qtpillo.test',now(),now())
on conflict (id) do nothing;

insert into public.reportes (id, autor_id, ubicacion, aviso_legal_id, consentimiento_hash)
values ('a5000000-0000-4000-8000-0000000000aa','a5000000-0000-4000-8000-000000000001',
        extensions.st_setsrid(extensions.st_makepoint(-75.5812, 6.2442), 4326)::extensions.geography,
        (select id from public.avisos_legales where vigente_hasta is null),
        (select sha256 from public.avisos_legales where vigente_hasta is null));

insert into public.evidencias (id, reporte_id, tipo, orden, bucket, ruta_storage, mime,
       tamano_bytes, sha256_servidor)
values ('a5000000-0000-4000-8000-0000000000e1','a5000000-0000-4000-8000-0000000000aa',
        'original',1,'evidencias-originales',
        'a5000000-0000-4000-8000-000000000001/a5000000-0000-4000-8000-0000000000aa/a5000000-0000-4000-8000-0000000000e1.jpg',
        'image/jpeg',500000, repeat('ab',32));

insert into public.analisis (id, reporte_id, version)
values ('a5000000-0000-4000-8000-0000000000b1','a5000000-0000-4000-8000-0000000000aa',1);

select is(
  (select origen_dato from public.analisis where id='a5000000-0000-4000-8000-0000000000b1'),
  'simulado'::public.origen_dato,
  'una corrida que no declara su procedencia nace como simulada');

-- ── probabilidad_plagio: no se acepta a ciegas ──────────────────────────────
create or replace function pg_temp.mete_score(p_plagio numeric) returns void
language plpgsql as $$
begin
  insert into public.scores (analisis_id, reporte_id, configuracion_pesos_id,
    configuracion_umbrales_id, configuracion_senales_id, score_bruto, score,
    umbral_bajo, umbral_alto, decision_umbral, probabilidad_plagio, score_card)
  select 'a5000000-0000-4000-8000-0000000000b1','a5000000-0000-4000-8000-0000000000aa',
    (select id from public.configuraciones where clave='pesos_senales'    and vigente_hasta is null),
    (select id from public.configuraciones where clave='umbrales_score'   and vigente_hasta is null),
    (select id from public.configuraciones where clave='umbrales_senales' and vigente_hasta is null),
    80.00, 80.00, 40, 70, 'aceptar', p_plagio,
    '{"version":2,"score":80,"score_bruto":80,"decision_umbral":"aceptar","senales":[]}'::jsonb;
end $$;

select throws_ok(
  $$select pg_temp.mete_score(0.5000)$$, null,
  'sin senales de la familia duplicado, probabilidad_plagio DEBE ser NULL: no se puede '
  'afirmar un plagio que ninguna senal sostiene');

-- Dos señales de duplicado. embedding_near_dup con similitud 0,96 -> puntaje 0.
insert into public.senales_antifraude
  (analisis_id, evidencia_id, familia, clave, valor, puntaje, peso_nominal, peso,
   modelo_id, explicacion, detalle)
values
  ('a5000000-0000-4000-8000-0000000000b1','a5000000-0000-4000-8000-0000000000e1',
   'duplicado','embedding_near_dup', 0.9600, 0.00, 0.0780, 0.5000,
   (select id from public.modelos_ia where clave='embedding-dinov2-base'),
   'La imagen se parece a una evidencia ya reportada (similitud 0,96 sobre un umbral de 0,92).',
   '{"similitud":0.96,"umbral":0.92,"confianza":0.95,"origen_dato":"real"}'::jsonb),
  ('a5000000-0000-4000-8000-0000000000b1','a5000000-0000-4000-8000-0000000000e1',
   'duplicado','phash_dup', 21.0000, 100.00, 0.0520, 0.5000,
   (select id from public.modelos_ia where clave='hash-phash-imagehash'),
   'El hash perceptual difiere en 21 bits de la evidencia mas cercana (umbral 6).',
   '{"hamming":21,"umbral":6,"confianza":1.0}'::jsonb);

select throws_ok(
  $$select pg_temp.mete_score(0.2000)$$, null,
  'un plagio inventado se rechaza: el trigger lo recomputa desde las senales de la '
  'misma corrida. El motor puede equivocarse, la base no le deja registrarlo');

select throws_ok(
  $$select pg_temp.mete_score(null)$$, null,
  'y si la familia duplicado SI se evaluo, probabilidad_plagio no puede quedar NULL');

-- El valor correcto: (100 - min(puntaje)) / 100 = (100 - 0) / 100 = 1.0000
select lives_ok(
  $$insert into public.scores (analisis_id, reporte_id, configuracion_pesos_id,
      configuracion_umbrales_id, configuracion_senales_id, score_bruto, score,
      umbral_bajo, umbral_alto, decision_umbral, probabilidad_plagio,
      vetos_aplicados, score_card)
    select 'a5000000-0000-4000-8000-0000000000b1','a5000000-0000-4000-8000-0000000000aa',
      (select id from public.configuraciones where clave='pesos_senales'    and vigente_hasta is null),
      (select id from public.configuraciones where clave='umbrales_score'   and vigente_hasta is null),
      (select id from public.configuraciones where clave='umbrales_senales' and vigente_hasta is null),
      62.00, 39.00, 40, 70, 'descartar', 1.0000,
      '[{"clave":"embedding_near_dup","valor":0.96,"umbral_veto":0.95,"tope_score":39,"operador":"gte"}]'::jsonb,
      '{"version":2,"score":39,"score_bruto":62,"decision_umbral":"descartar","senales":[]}'::jsonb$$,
  'el plagio derivado de las senales SI se acepta');

-- La separación es el punto: dos hechos distintos sobre el mismo expediente.
select is(
  (select probabilidad_plagio from public.scores
    where analisis_id='a5000000-0000-4000-8000-0000000000b1'),
  1.0000::numeric,
  'plagio = 1.0: la evidencia ES un reenvio');
select is(
  (select score from public.scores where analisis_id='a5000000-0000-4000-8000-0000000000b1'),
  39.00::numeric,
  'y el score de FRAUDE es 39, un numero distinto: reciclar no es falsificar, y el '
  'validador necesita ver las dos cosas por separado para decidir');

-- ── confianza en el detalle ─────────────────────────────────────────────────
select is(
  (select detalle->>'confianza' from public.senales_antifraude
    where analisis_id='a5000000-0000-4000-8000-0000000000b1' and clave='embedding_near_dup'),
  '0.95', 'el detalle admite confianza: cuanto vale la MEDICION, eje independiente del puntaje');

select throws_ok(
  $$update public.senales_antifraude set detalle = '{"confianza":1.5}'::jsonb
     where analisis_id='a5000000-0000-4000-8000-0000000000b1' and clave='phash_dup'$$,
  null, 'una confianza fuera de [0,1] se rechaza por esquema');

select throws_ok(
  $$update public.senales_antifraude set detalle = '{"telefono":"3001234567"}'::jsonb
     where analisis_id='a5000000-0000-4000-8000-0000000000b1' and clave='phash_dup'$$,
  null, 'y el detalle sigue cerrado: additionalProperties=false impide colar datos personales');

-- ── Las vistas filtran a real ───────────────────────────────────────────────
select is(
  (select corridas_simuladas from public.v_cobertura_metricas) >= 1, true,
  'v_cobertura_metricas cuenta las corridas simuladas');

select ok(
  (select pct_real from public.v_cobertura_metricas) < 100,
  'con corridas simuladas presentes, pct_real es menor que 100: la vista responde «¿las '
  'metricas estan vacias porque no hay datos o porque todos son simulados?»');

update public.analisis set origen_dato='real'
 where id='a5000000-0000-4000-8000-0000000000b1';

select ok(
  (select corridas_reales from public.v_cobertura_metricas) >= 1,
  'al marcar la corrida como real, la cobertura lo refleja');

-- La latencia de un mock no dice nada sobre el tiempo de procesamiento del reto.
insert into public.analisis_etapas (analisis_id, etapa, orden, estado, iniciado_en, finalizado_en)
values ('a5000000-0000-4000-8000-0000000000b1','ia_generada',6,'ok',
        now() - interval '6 seconds', now() - interval '1 second');

select ok(
  (select p50_ms from public.v_latencias_etapas where etapa='ia_generada') > 0,
  'la etapa de una corrida REAL si aparece en v_latencias_etapas');

-- ---------------------------------------------------------------------------
-- v3d 15.16: las ENTRADAS de la ingesta que el detector necesita leer
-- ---------------------------------------------------------------------------
select has_type('public', 'origen_captura', 'el enum origen_captura existe');
select has_column('public', 'reportes', c, 'reportes.' || c)
  from unnest(array['origen_captura','fingerprint_dispositivo','reporte_externo_id']) as c;
select has_column('public', 'scores', 'probabilidad_fraude', 'scores.probabilidad_fraude');

-- ESTE es el hueco que cerro la v3d: la senal captura_en_vivo estaba en el catalogo
-- con su peso y su umbral, y NINGUNA columna guardaba el dato del que se deriva.
select ok(
  exists (select 1 from public.senales_catalogo where clave = 'captura_en_vivo' and activa),
  'la senal captura_en_vivo esta en el catalogo...');
select ok(
  exists (select 1 from information_schema.columns
           where table_schema='public' and table_name='reportes' and column_name='origen_captura'),
  '...y AHORA existe la columna de la que se deriva: antes la senal no era computable');

select is(
  (select column_default from information_schema.columns
    where table_schema='public' and table_name='reportes' and column_name='origen_captura'),
  '''desconocido''::origen_captura',
  'el default es desconocido, no live: quien no declara no obtiene el beneficio de la duda');

-- probabilidad_fraude es GENERADA: no puede divergir del score.
select is(
  (select probabilidad_fraude from public.scores
    where analisis_id='a5000000-0000-4000-8000-0000000000b1'),
  0.6100::numeric,
  'probabilidad_fraude = (100 - 39)/100 = 0.61, complemento exacto del score');

select throws_ok(
  $$update public.scores set probabilidad_fraude = 0.1
     where analisis_id='a5000000-0000-4000-8000-0000000000b1'$$,
  null, 'no se puede escribir: es una columna generada');

-- El par que devuelve el detector: dos preguntas distintas sobre el mismo expediente.
select is(
  (select probabilidad_plagio::text || ' / ' || probabilidad_fraude::text
     from public.scores where analisis_id='a5000000-0000-4000-8000-0000000000b1'),
  '1.0000 / 0.6100',
  'plagio 1,00 y fraude 0,61: «ya se uso» y «es falsa» son dos hechos distintos');

select throws_ok(
  $$update public.reportes set fingerprint_dispositivo = 'no-es-hex!'
     where id='a5000000-0000-4000-8000-0000000000aa'$$,
  null, 'el fingerprint debe ser hex de 16 a 64: acota la forma sin identificar a nadie');

select lives_ok(
  $$update public.reportes set reporte_externo_id = 'SSDD-2026-1'
     where id='a5000000-0000-4000-8000-0000000000aa'$$,
  'reporte_externo_id se acepta; NO es UNIQUE porque dos sistemas distintos pueden usar '
  'el mismo identificador y desde aqui no hay forma de saberlo');

select * from finish();
rollback;

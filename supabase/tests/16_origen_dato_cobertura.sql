-- =============================================================================
-- QTPillo · test 16 · procedencia del dato y cobertura de las metricas
-- Garantia: una corrida o un contexto que no declara su procedencia nace `simulado` (el
-- error por omision sub-reporta, nunca infla); las vistas de metricas del motor ignoran
-- las corridas simuladas desde su definicion; v_cobertura_metricas responde «¿vacias
-- porque no hay datos o porque todo es simulado?» sobre las corridas no canceladas; y las
-- entradas declaradas del reporte (origen_captura, fingerprint, id externo) tienen la forma
-- que el motor espera.
-- =============================================================================
begin;
select * from no_plan();

-- ── Estructura y defaults ───────────────────────────────────────────────────
select has_type('public', 'origen_dato', 'el enum origen_dato existe');
select col_not_null('public', 'analisis', 'origen_dato', 'analisis.origen_dato es not null');
select col_not_null('public', 'contexto_reporte', 'origen_dato', 'contexto_reporte.origen_dato es not null');
select ok(
  (select column_default like '%simulado%' from information_schema.columns
    where table_schema = 'public' and table_name = 'analisis' and column_name = 'origen_dato'),
  'analisis.origen_dato viene por defecto en simulado');
select ok(
  (select column_default like '%simulado%' from information_schema.columns
    where table_schema = 'public' and table_name = 'contexto_reporte' and column_name = 'origen_dato'),
  'contexto_reporte.origen_dato tambien: son dos hechos distintos y se marcan por separado');
select ok(
  (select column_default like '%desconocido%' from information_schema.columns
    where table_schema = 'public' and table_name = 'reportes' and column_name = 'origen_captura'),
  'reportes.origen_captura viene por defecto en desconocido: quien no declara no obtiene el beneficio de la duda');

insert into auth.users (instance_id, id, aud, role, email, created_at, updated_at)
values ('00000000-0000-0000-0000-000000000000','16000000-0000-4000-8000-000000000001',
        'authenticated','authenticated','t16@qtpillo.test',now(),now())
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

-- ── Nacen simulados ─────────────────────────────────────────────────────────
insert into public.reportes (id, autor_id, ubicacion, aviso_legal_id, consentimiento_hash)
values ('16000000-0000-4000-8000-0000000000a0', '16000000-0000-4000-8000-000000000001',
        extensions.st_setsrid(extensions.st_makepoint(-75.5812, 6.2442), 4326)::extensions.geography,
        (select id from public.avisos_legales where vigente_hasta is null),
        (select sha256 from public.avisos_legales where vigente_hasta is null));
insert into public.analisis (reporte_id, version) values ('16000000-0000-4000-8000-0000000000a0', 1);
insert into public.contexto_reporte (reporte_id, barrio) values ('16000000-0000-4000-8000-0000000000a0', 'Laureles');

select is(
  (select origen_dato from public.analisis where reporte_id = '16000000-0000-4000-8000-0000000000a0'),
  'simulado'::public.origen_dato, 'una corrida que no declara su procedencia nace como simulada');
select is(
  (select origen_dato from public.contexto_reporte where reporte_id = '16000000-0000-4000-8000-0000000000a0'),
  'simulado'::public.origen_dato, 'un contexto que no declara su procedencia nace como simulado');
select is(
  (select origen_captura from public.reportes where id = '16000000-0000-4000-8000-0000000000a0'),
  'desconocido'::public.origen_captura, 'un reporte que no declara su captura nace como desconocido');

-- ── Dos corridas gemelas: una simulada y una real ───────────────────────────
select pg_temp.corrida_completa('16000000-0000-4000-8000-0000000000a1', '16000000-0000-4000-8000-000000000001',
                                '16000000-0000-4000-8000-0000000000e1', 85, false);
select pg_temp.corrida_completa('16000000-0000-4000-8000-0000000000a2', '16000000-0000-4000-8000-000000000001',
                                '16000000-0000-4000-8000-0000000000e2', 85, true);
insert into public.analisis_etapas (analisis_id, etapa, orden, estado, iniciado_en, finalizado_en)
select a.id, 'ia_generada', 6, 'ok', now() - interval '6 seconds', now() - interval '1 second'
  from public.analisis a
 where a.reporte_id in ('16000000-0000-4000-8000-0000000000a1', '16000000-0000-4000-8000-0000000000a2');
insert into public.dataset_muestras (nombre_archivo, categoria, licencia, sha256, reporte_id, evidencia_id)
values ('real_a.jpg', 'autentica', 'propia', repeat('a1', 32), '16000000-0000-4000-8000-0000000000a1', '16000000-0000-4000-8000-0000000000e1'),
       ('real_b.jpg', 'autentica', 'propia', repeat('b2', 32), '16000000-0000-4000-8000-0000000000a2', '16000000-0000-4000-8000-0000000000e2');

select is((select vn from public.v_metricas_fraude where categoria = 'autentica'), 1::bigint,
  'v_metricas_fraude cuenta SOLO la corrida real: la simulada no entra en la matriz de confusion');
select is((select ejecuciones from public.v_latencias_etapas where etapa = 'ia_generada'), 1::bigint,
  'v_latencias_etapas cuenta SOLO la etapa de la corrida real: la latencia de un mock no dice nada');
select ok((select p50_ms from public.v_latencias_etapas where etapa = 'ia_generada') between 4900 and 5100,
  'y su mediana es la de la corrida real (~5000 ms)');

-- ── v_cobertura_metricas cuenta bien ────────────────────────────────────────
-- Sobre las corridas no canceladas: una cancelada no se ejecuto y conserva el DEFAULT
-- simulado sin que nadie declarara su procedencia (lote 93; prueba 70).
select is((select corridas_totales from public.v_cobertura_metricas),
  (select count(*) from public.analisis where estado <> 'cancelado'),
  'corridas_totales = todas las corridas no canceladas');
select is((select corridas_reales from public.v_cobertura_metricas),
  (select count(*) from public.analisis where origen_dato = 'real' and estado <> 'cancelado'),
  'corridas_reales = las marcadas real');
select is((select corridas_simuladas from public.v_cobertura_metricas),
  (select count(*) from public.analisis where origen_dato = 'simulado' and estado <> 'cancelado'),
  'corridas_simuladas = las marcadas simulado');
select is((select corridas_reales + corridas_simuladas from public.v_cobertura_metricas),
  (select corridas_totales from public.v_cobertura_metricas),
  'reales + simuladas = totales: no hay un tercer estado');
select ok((select pct_real from public.v_cobertura_metricas) < 100,
  'con corridas simuladas presentes pct_real es menor que 100');
select ok((select contextos_simulados from public.v_cobertura_metricas) >= 1,
  'cuenta los contextos simulados');

-- Al marcar la corrida gemela como real, todo se mueve a la vez.
update public.analisis set origen_dato = 'real'
 where reporte_id = '16000000-0000-4000-8000-0000000000a1';
select is((select vn from public.v_metricas_fraude where categoria = 'autentica'), 2::bigint,
  'ahora las dos cuentan como verdadero negativo');
select is((select ejecuciones from public.v_latencias_etapas where etapa = 'ia_generada'), 2::bigint,
  'y las dos etapas entran en las latencias');
select is((select corridas_reales from public.v_cobertura_metricas),
  (select count(*) from public.analisis where origen_dato = 'real' and estado <> 'cancelado'),
  'y la cobertura lo refleja');

-- ── Las entradas declaradas del reporte ─────────────────────────────────────
select throws_ok(
  $$update public.reportes set fingerprint_dispositivo = 'no-es-hex!' where id = '16000000-0000-4000-8000-0000000000a0'$$,
  '23514', null, 'el fingerprint debe ser hex de 16 a 64: acota la forma sin identificar a nadie');
select throws_ok(
  $$update public.reportes set fingerprint_dispositivo = 'abcdef' where id = '16000000-0000-4000-8000-0000000000a0'$$,
  '23514', null, 'y de al menos 16 caracteres');
select lives_ok(
  $$update public.reportes set reporte_externo_id = 'SSDD-2026-1' where id = '16000000-0000-4000-8000-0000000000a0'$$,
  'reporte_externo_id se acepta');
select lives_ok(
  $$update public.reportes set reporte_externo_id = 'SSDD-2026-1' where id = '16000000-0000-4000-8000-0000000000a1'$$,
  'y NO es UNIQUE: dos sistemas distintos pueden usar el mismo identificador');
select throws_ok(
  $$update public.reportes set reporte_externo_id = repeat('x', 81) where id = '16000000-0000-4000-8000-0000000000a0'$$,
  '23514', null, 'pero esta acotado a 80 caracteres');
select lives_ok(
  $$update public.reportes set origen_captura = 'galeria' where id = '16000000-0000-4000-8000-0000000000a0'$$,
  'galeria NO se rechaza: se registra y penaliza, porque bloquearla solo empujaria el fraude a fotografiar la pantalla');
select ok(
  exists (select 1 from antifraude.senales_catalogo where clave = 'captura_en_vivo' and activa and familia = 'captura'),
  'la senal captura_en_vivo existe en el catalogo y se deriva de reportes.origen_captura');

select * from finish();
rollback;

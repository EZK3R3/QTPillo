-- =============================================================================
-- QTPillo · test 15 · antifraude: senales, score por evidencia y score oficial (caso B)
-- Garantia: la base no acepta un score a ciegas. Con DOS evidencias, el worker registra
-- las senales (incluida una omitida con peso 0 y una de ambito reporte replicada), la base
-- recomputa Σ contribucion = score_bruto, pesos = 1, conteo, piso de senales, plagio, veto y
-- banda por evidencia; agrega «minimo con consenso» (score = minimo, determinante, plagio =
-- maximo, revision sugerida si divergen mas de 25); y al completar mueve el reporte,
-- fija score_vigente_id y el ancla, y encadena score_calculado + analisis_completado.
-- Caso B: bruto 72 con duplicado 0,96 -> veto 39 -> descartar.
-- =============================================================================
begin;
-- Preparacion exclusiva de pruebas: postgres alojado no es superusuario.
-- Membresia y acceso a pgTAP se revierten con el ROLLBACK final.
grant qtpillo_worker, qtpillo_api to postgres;
grant usage on schema extensions to qtpillo_worker, qtpillo_api;
select * from no_plan();

insert into auth.users (instance_id, id, aud, role, email, created_at, updated_at)
values ('00000000-0000-0000-0000-000000000000','15000000-0000-4000-8000-000000000001',
        'authenticated','authenticated','t15@qtpillo.test',now(),now())
on conflict (id) do nothing;

-- Helper (owner): reporte + evidencia + corrida completa con puntaje uniforme.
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
-- El DEFAULT ahora exige permisos explicitos tambien para helpers temporales.
grant execute on function pg_temp.card_evidencias(uuid) to qtpillo_worker;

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

-- ── Escenario auxiliar: un reporte ajeno ya calificado (55 = revisar -> en_revision) ──
select pg_temp.corrida_completa('15000000-0000-4000-8000-0000000000b2',
  '15000000-0000-4000-8000-000000000001', '15000000-0000-4000-8000-0000000000e4', 55);
select ok(
  (select estado = 'en_revision' and numero_expediente is not null and decision_final_en is null
      and score_vigente_id is not null
     from public.reportes where id = '15000000-0000-4000-8000-0000000000b2'),
  'con banda revisar el reporte pasa a en_revision con su numero de expediente y NO fija el ancla');

-- ── Escenario principal: reporte con 3 evidencias, tomado por el worker ─────
update public.analisis set disponible_en = now() + interval '1 day' where estado = 'pendiente';
insert into public.reportes (id, autor_id, ubicacion, aviso_legal_id, consentimiento_hash)
values ('15000000-0000-4000-8000-0000000000b1', '15000000-0000-4000-8000-000000000001',
        extensions.st_setsrid(extensions.st_makepoint(-75.5812, 6.2442), 4326)::extensions.geography,
        (select id from public.avisos_legales where vigente_hasta is null),
        (select sha256 from public.avisos_legales where vigente_hasta is null));
insert into public.evidencias (id, reporte_id, tipo, orden, bucket, ruta_storage, mime, tamano_bytes, sha256_servidor, hash_cliente)
select ('15000000-0000-4000-8000-0000000000e' || n)::uuid, '15000000-0000-4000-8000-0000000000b1', 'original', n,
       'evidencias-originales',
       '15000000-0000-4000-8000-000000000001/15000000-0000-4000-8000-0000000000b1/15000000-0000-4000-8000-0000000000e' || n || '.jpg',
       'image/jpeg', 500000, repeat('e' || n, 32), repeat('e' || n, 32)
  from generate_series(1, 3) as n;
insert into public.analisis (id, reporte_id, version, prioridad)
values ('15000000-0000-4000-8000-0000000000c1', '15000000-0000-4000-8000-0000000000b1', 1, 1);
-- El numero de expediente lo fija la base al crear el reporte; el resto del flujo no lo cambia.
do $$ begin
  perform set_config('qtpillo.t15_numero_b1', (select numero_expediente from public.reportes
    where id = '15000000-0000-4000-8000-0000000000b1'), true);
end $$;
select matches(current_setting('qtpillo.t15_numero_b1'), '^QTP-[0-9]{4}-[0-9]{6}$',
  'el reporte nace con numero de expediente QTP-YYYY-NNNNNN');

set local role qtpillo_worker;
select is((select analisis_id from public.tomar_analisis('w-15')), '15000000-0000-4000-8000-0000000000c1'::uuid,
  'el worker toma la corrida');
select ok(
  (select perfil_ejecucion_id = (select perfil_id from antifraude.perfil_vigente())
     from public.analisis where id = '15000000-0000-4000-8000-0000000000c1'),
  'la corrida lleva el perfil vigente, que es lo unico que el worker lee para configurarse');

-- ── Senales de la evidencia 1 (caso B) ──────────────────────────────────────
-- Pesos efectivos renormalizados sobre las 6 evaluadas con peso: 0.25+0.20+0.10+0.15+0.10+0.20 = 1.
insert into antifraude.senales_antifraude
  (analisis_id, evidencia_id, familia, clave, estado_evaluacion, motivo_omision, valor, valor_bool,
   puntaje, confianza, peso_nominal, peso, umbral_aplicado, modelo_id, explicacion, detalle)
values
  ('15000000-0000-4000-8000-0000000000c1', '15000000-0000-4000-8000-0000000000e1', 'ia_generada', 'ia_generada_prob',
   'evaluada', null, 0.40, null, 80, 0.90, 0.2200, 0.25, 0.65,
   (select id from public.modelos_ia where clave = 'detector-ia-siglip-dinov2'),
   'La imagen presenta indicios de haber sido generada por IA (P=0.40 sobre un umbral de 0.65).', '{"confianza":0.9}'),
  ('15000000-0000-4000-8000-0000000000c1', '15000000-0000-4000-8000-0000000000e1', 'recaptura', 'moire_fft',
   'evaluada', null, 0.25, null, 90, 0.90, 0.1800, 0.20, 0.55,
   (select id from public.modelos_ia where clave = 'recaptura-fft-gb'), 'moire 0.25', '{}'),
  ('15000000-0000-4000-8000-0000000000c1', '15000000-0000-4000-8000-0000000000e1', 'hash_cliente', 'hash_coincide',
   'evaluada', null, null, true, 100, 1.00, 0.0600, 0.10, null, null, 'La huella coincide.', '{}'),
  ('15000000-0000-4000-8000-0000000000c1', '15000000-0000-4000-8000-0000000000e1', 'duplicado', 'embedding_near_dup',
   'evaluada', null, 0.96, null, 0, 0.98, 0.0780, 0.15, 0.92,
   (select id from public.modelos_ia where clave = 'embedding-dinov2-base'),
   'La imagen se parece a una evidencia ya reportada (similitud 0.96 sobre un umbral de 0.92).',
   '{"similitud":0.96,"umbral":0.92,"confianza":0.98}'),
  ('15000000-0000-4000-8000-0000000000c1', '15000000-0000-4000-8000-0000000000e1', 'duplicado', 'phash_dup',
   'evaluada', null, 8, null, 40, 0.90, 0.0520, 0.10, 6,
   (select id from public.modelos_ia where clave = 'hash-phash-imagehash'), 'phash 8 bits', '{"hamming":8}'),
  -- ambito reporte: se mide una vez y se replica por evidencia
  ('15000000-0000-4000-8000-0000000000c1', '15000000-0000-4000-8000-0000000000e1', 'gps_hora', 'gps_en_ciudad',
   'evaluada', null, null, true, 100, 1.00, 0.0385, 0.20, null, null, 'La ubicacion esta dentro de la jurisdiccion.', '{}'),
  -- informativa: evaluada, se muestra, pesa 0
  ('15000000-0000-4000-8000-0000000000c1', '15000000-0000-4000-8000-0000000000e1', 'calidad', 'calidad_imagen',
   'evaluada', null, 0.80, null, 90, 0.90, 0.0000, 0.00, 0.40, null, 'La calidad de la imagen es de 0.80 sobre 1.', '{}'),
  -- omitida: peso 0 y motivo
  ('15000000-0000-4000-8000-0000000000c1', '15000000-0000-4000-8000-0000000000e1', 'contexto', 'clima_coherente',
   'omitida', 'fuente_externa_no_disponible', null, null, null, null, 0.0350, 0.00, null, null,
   'Clima no disponible.', '{}');

select is(
  (select contribucion from antifraude.senales_antifraude
    where analisis_id = '15000000-0000-4000-8000-0000000000c1' and evidencia_id = '15000000-0000-4000-8000-0000000000e1'
      and clave = 'ia_generada_prob'), 20.00::numeric,
  'contribucion = round(puntaje x peso, 2) = 80 x 0.25 = 20');
select is(
  (select penalizacion from antifraude.senales_antifraude
    where analisis_id = '15000000-0000-4000-8000-0000000000c1' and evidencia_id = '15000000-0000-4000-8000-0000000000e1'
      and clave = 'ia_generada_prob'), 5.00::numeric,
  'penalizacion = round((100 - puntaje) x peso, 2) = 20 x 0.25 = 5');
select is(
  (select sum(contribucion) from antifraude.senales_antifraude
    where analisis_id = '15000000-0000-4000-8000-0000000000c1' and evidencia_id = '15000000-0000-4000-8000-0000000000e1'
      and estado_evaluacion = 'evaluada'), 72.00::numeric,
  'la suma de contribuciones de la evidencia 1 es 72');
select ok(
  (select contribucion = 0 and penalizacion = 0 from antifraude.senales_antifraude
    where analisis_id = '15000000-0000-4000-8000-0000000000c1' and evidencia_id = '15000000-0000-4000-8000-0000000000e1'
      and clave = 'calidad_imagen'),
  'la informativa contribuye 0 y penaliza 0: se muestra, no puntua');
select ok(
  (select contribucion = 0 and penalizacion = 0 and puntaje is null from antifraude.senales_antifraude
    where analisis_id = '15000000-0000-4000-8000-0000000000c1' and evidencia_id = '15000000-0000-4000-8000-0000000000e1'
      and clave = 'clima_coherente'),
  'la omitida no aporta ni quita puntos');

-- Senales que la base NO acepta.
select throws_like(
  $$insert into antifraude.senales_antifraude (analisis_id, evidencia_id, familia, clave, puntaje, peso_nominal, peso, explicacion)
    values ('15000000-0000-4000-8000-0000000000c1', '15000000-0000-4000-8000-0000000000e2', 'calidad', 'senal_inventada', 100, 0, 0, 'x')$$,
  '%senal_desconocida%', 'una clave que no esta en el catalogo se rechaza');
select throws_like(
  $$insert into antifraude.senales_antifraude (analisis_id, evidencia_id, familia, clave, valor, puntaje, peso_nominal, peso, modelo_id, explicacion)
    values ('15000000-0000-4000-8000-0000000000c1', '15000000-0000-4000-8000-0000000000e2', 'recaptura', 'ia_generada_prob', 0.1, 100, 0.22, 0.25,
            (select id from public.modelos_ia where clave = 'detector-ia-siglip-dinov2'), 'x')$$,
  '%senal_familia_incoherente%', 'una senal bajo otra familia se rechaza');
select throws_like(
  $$insert into antifraude.senales_antifraude (analisis_id, evidencia_id, familia, clave, valor, puntaje, peso_nominal, peso, explicacion)
    values ('15000000-0000-4000-8000-0000000000c1', '15000000-0000-4000-8000-0000000000e2', 'ia_generada', 'ia_generada_prob', 0.1, 100, 0.22, 0.25, 'x')$$,
  '%senal_sin_modelo%', 'una senal que exige modelo sin modelo_id se rechaza');
select throws_like(
  $$insert into antifraude.senales_antifraude (analisis_id, evidencia_id, familia, clave, puntaje, peso_nominal, peso, modelo_id, explicacion)
    values ('15000000-0000-4000-8000-0000000000c1', '15000000-0000-4000-8000-0000000000e2', 'ia_generada', 'ia_generada_prob', 100, 0.22, 0.25,
            (select id from public.modelos_ia where clave = 'detector-ia-siglip-dinov2'), 'x')$$,
  '%senal_valor_ausente%', 'una senal continua sin valor se rechaza');
select throws_like(
  $$insert into antifraude.senales_antifraude (analisis_id, evidencia_id, familia, clave, valor, valor_bool, puntaje, peso_nominal, peso, explicacion)
    values ('15000000-0000-4000-8000-0000000000c1', '15000000-0000-4000-8000-0000000000e2', 'hash_cliente', 'hash_coincide', 1, true, 100, 0.06, 0.10, 'x')$$,
  '%senal_valor_ambiguo%', 'valor y valor_bool a la vez se rechaza');
select throws_like(
  $$insert into antifraude.senales_antifraude (analisis_id, evidencia_id, familia, clave, estado_evaluacion, motivo_omision, valor, peso_nominal, peso, explicacion)
    values ('15000000-0000-4000-8000-0000000000c1', '15000000-0000-4000-8000-0000000000e2', 'contexto', 'clima_coherente', 'omitida', 'dato_ausente', 1, 0.035, 0, 'x')$$,
  '%senal_no_evaluada_con_valor%', 'una omitida con valor se rechaza');
select throws_ok(
  $$insert into antifraude.senales_antifraude (analisis_id, evidencia_id, familia, clave, estado_evaluacion, motivo_omision, peso_nominal, peso, explicacion)
    values ('15000000-0000-4000-8000-0000000000c1', '15000000-0000-4000-8000-0000000000e2', 'contexto', 'clima_coherente', 'omitida', 'dato_ausente', 0.035, 0.05, 'x')$$,
  '23514', null, 'una omitida con peso > 0 se rechaza: omitir no regala ni quita puntos');
select throws_ok(
  $$insert into antifraude.senales_antifraude (analisis_id, evidencia_id, familia, clave, estado_evaluacion, peso_nominal, peso, explicacion)
    values ('15000000-0000-4000-8000-0000000000c1', '15000000-0000-4000-8000-0000000000e2', 'contexto', 'clima_coherente', 'omitida', 0.035, 0, 'x')$$,
  '23514', null, 'una omitida sin motivo se rechaza');
select throws_ok(
  $$insert into antifraude.senales_antifraude (analisis_id, evidencia_id, familia, clave, valor_bool, puntaje, peso_nominal, peso, explicacion)
    values ('15000000-0000-4000-8000-0000000000c1', '15000000-0000-4000-8000-0000000000e1', 'gps_hora', 'gps_en_ciudad', true, 100, 0.0385, 0.20, 'x')$$,
  '23505', null, 'una senal ya registrada para esa evidencia no se duplica en la misma corrida');
select throws_like(
  $$insert into antifraude.senales_antifraude (analisis_id, evidencia_id, familia, clave, valor, puntaje, peso_nominal, peso, modelo_id, evidencia_salida_id, explicacion)
    values ('15000000-0000-4000-8000-0000000000c1', '15000000-0000-4000-8000-0000000000e2', 'splicing', 'trufor_prob', 0.1, 100, 0.065, 0.1,
            (select id from public.modelos_ia where clave = 'splicing-trufor'), '15000000-0000-4000-8000-0000000000e1', 'x')$$,
  '%senal_salida_invalida%', 'evidencia_salida_id tiene que apuntar a un mapa forense, no a un original');

-- ── Score de la evidencia 1: lo que la base rechaza, y el caso B ────────────
create or replace function pg_temp.score_ev(
  p_ev uuid, p_bruto numeric, p_score numeric, p_banda public.decision_umbral, p_plagio numeric,
  p_vetos jsonb, p_n int, p_omitidas jsonb default '[]'::jsonb) returns void language plpgsql as $$
begin
  insert into antifraude.scores_evidencia
    (analisis_id, evidencia_id, score_bruto, score, decision_umbral, probabilidad_plagio,
     vetos_aplicados, senales_evaluadas, senales_omitidas, confianza_media)
  values ('15000000-0000-4000-8000-0000000000c1', p_ev, p_bruto, p_score, p_banda, p_plagio, p_vetos, p_n, p_omitidas, 0.95);
end $$;

select throws_like(
  $$select pg_temp.score_ev('15000000-0000-4000-8000-0000000000e1', 72, 80, 'aceptar', 1.0, '[]', 7)$$,
  '%score_mayor_que_bruto%', 'un veto NO puede subir el score');
select throws_like(
  $$select pg_temp.score_ev('15000000-0000-4000-8000-0000000000e1', 72, 39, 'revisar', 1.0,
      '[{"clave":"embedding_near_dup","valor":0.96,"umbral_veto":0.95,"tope_score":39,"operador":"gte"}]', 7)$$,
  '%score_banda_incoherente%', 'la banda se evalua sobre el score FINAL: 39 es descartar, no revisar');
select throws_like(
  $$select pg_temp.score_ev('15000000-0000-4000-8000-0000000000e1', 72, 39, 'descartar', 1.0, '[]', 7)$$,
  '%score_sin_veto_distinto%', 'bajar el score sin registrar el veto que lo justifica se rechaza');
select throws_like(
  $$select pg_temp.score_ev('15000000-0000-4000-8000-0000000000e1', 72, 50, 'revisar', 1.0,
      '[{"clave":"embedding_near_dup","valor":0.96,"umbral_veto":0.95,"tope_score":39,"operador":"gte"}]', 7)$$,
  '%score_veto_incoherente%', 'con veto, score = min(bruto, tope): 50 no es min(72, 39)');
select throws_like(
  $$select pg_temp.score_ev('15000000-0000-4000-8000-0000000000e1', 72, 39, 'descartar', 1.0,
      '[{"clave":"embedding_near_dup","valor":0.96,"umbral_veto":0.95,"tope_score":39,"operador":"gte"}]', 6)$$,
  '%senales_evaluadas_incoherente%', 'senales_evaluadas debe coincidir con las filas evaluadas (7, incluida la informativa)');
select throws_like(
  $$select pg_temp.score_ev('15000000-0000-4000-8000-0000000000e1', 70, 39, 'descartar', 1.0,
      '[{"clave":"embedding_near_dup","valor":0.96,"umbral_veto":0.95,"tope_score":39,"operador":"gte"}]', 7)$$,
  '%score_bruto_incoherente%', 'score_bruto debe ser la suma de contribuciones (72, tolerancia 0.05)');
select throws_like(
  $$select pg_temp.score_ev('15000000-0000-4000-8000-0000000000e1', 72, 39, 'descartar', 0.5,
      '[{"clave":"embedding_near_dup","valor":0.96,"umbral_veto":0.95,"tope_score":39,"operador":"gte"}]', 7)$$,
  '%plagio_incoherente%', 'probabilidad_plagio se deriva de la familia duplicado: 1 - min(0, 40)/100 = 1.0');
select throws_like(
  $$select pg_temp.score_ev('15000000-0000-4000-8000-0000000000e1', 72, 39, 'descartar', null,
      '[{"clave":"embedding_near_dup","valor":0.96,"umbral_veto":0.95,"tope_score":39,"operador":"gte"}]', 7)$$,
  '%plagio_incoherente%', 'y no puede quedar NULL si la familia duplicado se evaluo');
select throws_like(
  $$select pg_temp.score_ev('15000000-0000-4000-8000-0000000000e4', 55, 55, 'revisar', 0.45, '[]', 6)$$,
  '%scores_ev_evidencia_ajena%', 'una evidencia de OTRO reporte no puede recibir score en esta corrida');

select lives_ok(
  $$select pg_temp.score_ev('15000000-0000-4000-8000-0000000000e1', 72, 39, 'descartar', 1.0,
      '[{"clave":"embedding_near_dup","valor":0.96,"umbral_veto":0.95,"tope_score":39,"operador":"gte"}]', 7,
      '[{"clave":"clima_coherente","motivo":"fuente_externa_no_disponible"}]')$$,
  'CASO B: bruto 72 (revisar) con duplicado 0,96 cae a 39 y se DESCARTA');

-- ── Evidencia 2: piso de senales y una foto limpia ──────────────────────────
insert into antifraude.senales_antifraude
  (analisis_id, evidencia_id, familia, clave, valor, valor_bool, puntaje, confianza, peso_nominal, peso, modelo_id, explicacion)
values
  ('15000000-0000-4000-8000-0000000000c1', '15000000-0000-4000-8000-0000000000e2', 'ia_generada', 'ia_generada_prob', 0.10, null, 100, 0.9, 0.2200, 0.25,
   (select id from public.modelos_ia where clave = 'detector-ia-siglip-dinov2'), 'ia'),
  ('15000000-0000-4000-8000-0000000000c1', '15000000-0000-4000-8000-0000000000e2', 'recaptura', 'moire_fft', 0.10, null, 100, 0.9, 0.1800, 0.20,
   (select id from public.modelos_ia where clave = 'recaptura-fft-gb'), 'moire'),
  ('15000000-0000-4000-8000-0000000000c1', '15000000-0000-4000-8000-0000000000e2', 'duplicado', 'embedding_near_dup', 0.50, null, 100, 0.9, 0.0780, 0.15,
   (select id from public.modelos_ia where clave = 'embedding-dinov2-base'), 'dup'),
  ('15000000-0000-4000-8000-0000000000c1', '15000000-0000-4000-8000-0000000000e2', 'duplicado', 'phash_dup', 20, null, 100, 0.9, 0.0520, 0.10,
   (select id from public.modelos_ia where clave = 'hash-phash-imagehash'), 'phash'),
  ('15000000-0000-4000-8000-0000000000c1', '15000000-0000-4000-8000-0000000000e2', 'gps_hora', 'gps_en_ciudad', null, true, 100, 1.0, 0.0385, 0.20, null, 'gps'),
  ('15000000-0000-4000-8000-0000000000c1', '15000000-0000-4000-8000-0000000000e2', 'calidad', 'calidad_imagen', 0.90, null, 95, 0.9, 0.0000, 0.00, null, 'calidad');

select is(
  (select array_agg(valor_bool) from antifraude.senales_antifraude
    where analisis_id = '15000000-0000-4000-8000-0000000000c1' and clave = 'gps_en_ciudad'),
  array[true, true], 'la senal de ambito reporte esta replicada en las dos evidencias con el mismo valor');

select throws_like(
  $$select pg_temp.score_ev('15000000-0000-4000-8000-0000000000e2', 90, 90, 'aceptar', 0.0, '[]', 6)$$,
  '%senales_insuficientes%', 'sin ninguna senal de la familia obligatoria hash_cliente no hay score');

insert into antifraude.senales_antifraude
  (analisis_id, evidencia_id, familia, clave, valor_bool, puntaje, confianza, peso_nominal, peso, explicacion)
values ('15000000-0000-4000-8000-0000000000c1', '15000000-0000-4000-8000-0000000000e2', 'hash_cliente', 'hash_coincide', true, 100, 1.0, 0.0600, 0.10, 'hash');

select lives_ok(
  $$select pg_temp.score_ev('15000000-0000-4000-8000-0000000000e2', 100, 100, 'aceptar', 0.0, '[]', 7)$$,
  'la evidencia 2, limpia, vale 100 (aceptar) con plagio 0');

-- ── Evidencia 3: conteo minimo y pesos no renormalizados ────────────────────
insert into antifraude.senales_antifraude
  (analisis_id, evidencia_id, familia, clave, valor, valor_bool, puntaje, peso_nominal, peso, modelo_id, explicacion)
values
  ('15000000-0000-4000-8000-0000000000c1', '15000000-0000-4000-8000-0000000000e3', 'ia_generada', 'ia_generada_prob', 0.10, null, 100, 0.2200, 0.25,
   (select id from public.modelos_ia where clave = 'detector-ia-siglip-dinov2'), 'ia'),
  ('15000000-0000-4000-8000-0000000000c1', '15000000-0000-4000-8000-0000000000e3', 'recaptura', 'moire_fft', 0.10, null, 100, 0.1800, 0.20,
   (select id from public.modelos_ia where clave = 'recaptura-fft-gb'), 'moire'),
  ('15000000-0000-4000-8000-0000000000c1', '15000000-0000-4000-8000-0000000000e3', 'hash_cliente', 'hash_coincide', null, true, 100, 0.0600, 0.10, null, 'hash');
select throws_like(
  $$select pg_temp.score_ev('15000000-0000-4000-8000-0000000000e3', 55, 55, 'revisar', null, '[]', 3)$$,
  '%senales_insuficientes%', 'con 3 senales evaluadas no hay score: el pipeline exige al menos 6');
insert into antifraude.senales_antifraude
  (analisis_id, evidencia_id, familia, clave, valor, valor_bool, puntaje, peso_nominal, peso, modelo_id, explicacion)
values
  ('15000000-0000-4000-8000-0000000000c1', '15000000-0000-4000-8000-0000000000e3', 'duplicado', 'embedding_near_dup', 0.50, null, 100, 0.0780, 0.15,
   (select id from public.modelos_ia where clave = 'embedding-dinov2-base'), 'dup'),
  ('15000000-0000-4000-8000-0000000000c1', '15000000-0000-4000-8000-0000000000e3', 'duplicado', 'phash_dup', 20, null, 100, 0.0520, 0.10,
   (select id from public.modelos_ia where clave = 'hash-phash-imagehash'), 'phash'),
  ('15000000-0000-4000-8000-0000000000c1', '15000000-0000-4000-8000-0000000000e3', 'gps_hora', 'gps_en_ciudad', null, true, 100, 0.0385, 0.10, null, 'gps');
select throws_like(
  $$select pg_temp.score_ev('15000000-0000-4000-8000-0000000000e3', 90, 90, 'aceptar', 0.0, '[]', 6)$$,
  '%pesos_no_renormalizados%', 'pesos efectivos que suman 0.90 se rechazan: deben sumar 1.00');

-- ── El score oficial: agregacion «minimo con consenso» ──────────────────────
create or replace function pg_temp.score(
  p_reporte uuid, p_perfil uuid, p_bruto numeric, p_score numeric, p_bajo numeric, p_alto numeric,
  p_banda public.decision_umbral, p_rev boolean, p_det uuid, p_plagio numeric, p_fraude numeric)
returns uuid language plpgsql as $$
declare v_id uuid;
begin
  insert into antifraude.scores
    (analisis_id, reporte_id, perfil_ejecucion_id, score_bruto, score, umbral_bajo, umbral_alto,
     decision_umbral, revision_sugerida, evidencia_determinante_id, probabilidad_plagio, probabilidad_fraude,
     vetos_aplicados, senales_omitidas, agregacion, score_card)
  values ('15000000-0000-4000-8000-0000000000c1', p_reporte, p_perfil, p_bruto, p_score, p_bajo, p_alto,
          p_banda, p_rev, p_det, p_plagio, p_fraude,
          '[{"clave":"embedding_near_dup","evidencia_id":"15000000-0000-4000-8000-0000000000e1","valor":0.96,"umbral_veto":0.95,"tope_score":39,"operador":"gte"}]',
          '[{"clave":"clima_coherente","motivo":"fuente_externa_no_disponible"}]',
          jsonb_build_object('metodo', 'minimo_con_consenso', 'promedio', 69.5, 'divergencia', 30.5,
                             'revision_sugerida', p_rev, 'evidencia_determinante_id', p_det::text),
          jsonb_build_object('version', 3, 'score', p_score, 'score_bruto', p_bruto, 'decision_umbral', p_banda,
                             'umbral_bajo', p_bajo, 'umbral_alto', p_alto, 'perfil_id', p_perfil::text,
                             'perfil_clave', 'perfil-2026-09-v1', 'calibrado', false,
                             'probabilidad_plagio', p_plagio, 'probabilidad_fraude', p_fraude,
                             'revision_sugerida', p_rev, 'evidencia_determinante_id', p_det::text,
                             'evidencias', pg_temp.card_evidencias('15000000-0000-4000-8000-0000000000c1'),
                             'agregacion', jsonb_build_object('metodo', 'minimo_con_consenso', 'promedio', 69.5,
                                                              'divergencia', 30.5, 'revision_sugerida', p_rev, 'evidencia_determinante_id', p_det),
                             'vetos', '[]'::jsonb, 'omitidas', '[]'::jsonb, 'senales_evaluadas', 14, 'senales_catalogo', 17))
  returning id into v_id;
  return v_id;
end $$;

select set_config('qtpillo.t15_perfil', (select perfil_id::text from antifraude.perfil_vigente()), false);

select throws_like(
  $$select pg_temp.score('15000000-0000-4000-8000-0000000000b1', gen_random_uuid(), 72, 39, 40, 70, 'descartar', true, '15000000-0000-4000-8000-0000000000e1', 1.0, null)$$,
  '%score_perfil_incoherente%', 'el score se calcula con el perfil de la corrida, no con otro');
select throws_like(
  $$select pg_temp.score('15000000-0000-4000-8000-0000000000b2', current_setting('qtpillo.t15_perfil')::uuid, 72, 39, 40, 70, 'descartar', true, '15000000-0000-4000-8000-0000000000e1', 1.0, null)$$,
  '%score_reporte_incoherente%', 'y pertenece al reporte de la corrida');
select throws_like(
  $$select pg_temp.score('15000000-0000-4000-8000-0000000000b1', current_setting('qtpillo.t15_perfil')::uuid, 72, 39, 30, 70, 'descartar', true, '15000000-0000-4000-8000-0000000000e1', 1.0, null)$$,
  '%score_bandas_incoherente%', 'las bandas registradas son las del perfil (40/70)');
select throws_like(
  $$select pg_temp.score('15000000-0000-4000-8000-0000000000b1', current_setting('qtpillo.t15_perfil')::uuid, 72, 45, 40, 70, 'revisar', true, '15000000-0000-4000-8000-0000000000e1', 1.0, null)$$,
  '%score_agregacion_incoherente%', 'el score del reporte es el MINIMO por evidencia (39), no otro');
select throws_like(
  $$select pg_temp.score('15000000-0000-4000-8000-0000000000b1', current_setting('qtpillo.t15_perfil')::uuid, 72, 39, 40, 70, 'revisar', true, '15000000-0000-4000-8000-0000000000e1', 1.0, null)$$,
  '%score_banda_incoherente%', 'la banda corresponde al score final: 39 es descartar');
select throws_like(
  $$select pg_temp.score('15000000-0000-4000-8000-0000000000b1', current_setting('qtpillo.t15_perfil')::uuid, 72, 39, 40, 70, 'descartar', true, '15000000-0000-4000-8000-0000000000e2', 1.0, null)$$,
  '%evidencia_determinante_incoherente%', 'la evidencia determinante es la del minimo (e1), no e2');
select throws_like(
  $$select pg_temp.score('15000000-0000-4000-8000-0000000000b1', current_setting('qtpillo.t15_perfil')::uuid, 72, 39, 40, 70, 'descartar', true, null, 1.0, null)$$,
  '%evidencia_determinante_incoherente%', 'y no puede ser NULL habiendo evidencias');
select throws_like(
  $$select pg_temp.score('15000000-0000-4000-8000-0000000000b1', current_setting('qtpillo.t15_perfil')::uuid, 72, 39, 40, 70, 'descartar', true, '15000000-0000-4000-8000-0000000000e1', 0.5, null)$$,
  '%plagio_agregacion_incoherente%', 'el plagio del reporte es el MAXIMO por evidencia (1.0)');
select throws_like(
  $$select pg_temp.score('15000000-0000-4000-8000-0000000000b1', current_setting('qtpillo.t15_perfil')::uuid, 72, 39, 40, 70, 'descartar', true, '15000000-0000-4000-8000-0000000000e1', 1.0, 0.61)$$,
  '%probabilidad_sin_calibracion%', 'sin calibracion en el perfil, probabilidad_fraude debe ser NULL');
select throws_like(
  $$select pg_temp.score('15000000-0000-4000-8000-0000000000b1', current_setting('qtpillo.t15_perfil')::uuid, 72, 39, 40, 70, 'descartar', false, '15000000-0000-4000-8000-0000000000e1', 1.0, null)$$,
  '%revision_sugerida_incoherente%',
  'las fotos divergen 30,5 puntos (promedio 69,5 - minimo 39) > 25: revision_sugerida tiene que ser true');

select lives_ok(
  $$select pg_temp.score('15000000-0000-4000-8000-0000000000b1', current_setting('qtpillo.t15_perfil')::uuid, 72, 39, 40, 70, 'descartar', true, '15000000-0000-4000-8000-0000000000e1', 1.0, null)$$,
  'el score oficial correcto se acepta: 72 -> 39, descartar, determinante e1, plagio 1.0, revision sugerida');

-- ── Completar la corrida ────────────────────────────────────────────────────
select lives_ok(
  $$select public.completar_analisis('15000000-0000-4000-8000-0000000000c1')$$,
  'con el score presente la corrida se completa');
reset role; set local request.jwt.claims to '';

select is(
  (select estado from public.reportes where id = '15000000-0000-4000-8000-0000000000b1'),
  'descartado'::public.estado_reporte,
  'con decision_umbral = descartar la BASE mueve el reporte a descartado, sin intervencion humana');
select is(
  (select score_vigente_id from public.reportes where id = '15000000-0000-4000-8000-0000000000b1'),
  (select id from antifraude.scores where analisis_id = '15000000-0000-4000-8000-0000000000c1'),
  'score_vigente_id lo fija la base al insertar el score');
select ok(
  (select decision_final_en is not null
      and numero_expediente = current_setting('qtpillo.t15_numero_b1')
     from public.reportes where id = '15000000-0000-4000-8000-0000000000b1'),
  'descartado fija el ancla de retencion y conserva el numero de expediente que recibio al crearse');
select is(
  (select count(*)::int from public.custodia_eventos
    where reporte_id = '15000000-0000-4000-8000-0000000000b1' and accion = 'expediente_asignado'), 1,
  'pasar a descartado no emite un segundo expediente_asignado');
select ok(
  (select duracion_ms is not null and finalizado_en is not null
     from public.analisis where id = '15000000-0000-4000-8000-0000000000c1'),
  'la corrida queda con duracion extremo a extremo');

select is(
  (select array_agg(accion::text order by secuencia) from public.custodia_eventos
    where reporte_id = '15000000-0000-4000-8000-0000000000b1'
      and secuencia > (select min(ce.secuencia) from public.custodia_eventos ce
                        where ce.reporte_id = '15000000-0000-4000-8000-0000000000b1'
                          and ce.accion = 'analisis_encolado')),
  array['estado_cambiado','analisis_iniciado','score_calculado','estado_cambiado','analisis_completado'],
  'tras encolar: el reporte entra en analisis, se calcula el score, la banda lo descarta '
  'y la corrida se cierra; el estado del reporte cambia ANTES de que la corrida termine, '
  'porque lo mueve el mismo trigger que valida la transicion');
select ok(
  (select actor_tipo = 'ia' and objeto_tipo = 'score'
      and (payload ->> 'score_x100')::int = 3900 and (payload ->> 'score_bruto_x100')::int = 7200
      and payload ->> 'decision_umbral' = 'descartar' and (payload ->> 'vetos')::int = 1
      and (payload ->> 'evidencias')::int = 2 and (payload ->> 'revision_sugerida')::boolean
      and payload ->> 'perfil_id' = current_setting('qtpillo.t15_perfil')
     from public.custodia_eventos
    where reporte_id = '15000000-0000-4000-8000-0000000000b1' and accion = 'score_calculado'),
  'score_calculado lleva score x100 (sin decimales), bruto, banda, vetos, evidencias, revision y perfil');
select ok(
  (select integra from public.verificar_cadena('15000000-0000-4000-8000-0000000000b1')),
  'la cadena esta integra');

-- ── La identidad aritmetica, por evidencia ──────────────────────────────────
select ok(
  (select bool_and(abs(s.contrib - (100 - s.penal)) <= 0.05)
     from (select evidencia_id, sum(contribucion) contrib, sum(penalizacion) penal
             from antifraude.senales_antifraude
            where analisis_id = '15000000-0000-4000-8000-0000000000c1'
              and evidencia_id in ('15000000-0000-4000-8000-0000000000e1','15000000-0000-4000-8000-0000000000e2')
              and estado_evaluacion = 'evaluada'
            group by evidencia_id) s),
  'IDENTIDAD por evidencia: Σ contribucion = 100 - Σ penalizacion, porque los pesos efectivos suman 1');
select is(
  (select score_bruto from antifraude.scores_evidencia
    where analisis_id = '15000000-0000-4000-8000-0000000000c1' and evidencia_id = '15000000-0000-4000-8000-0000000000e2'),
  100.00::numeric, 'la evidencia limpia vale 100');
select is(
  (select probabilidad_plagio from antifraude.scores where analisis_id = '15000000-0000-4000-8000-0000000000c1'),
  1.0000::numeric, 'plagio del reporte = 1.0: reciclar y falsificar son dos hechos distintos');

-- Append-only: ni el score ni las senales se corrigen; se recalculan en otra corrida.
set local role qtpillo_worker;
select throws_ok(
  $$update antifraude.scores set score = 80 where analisis_id = '15000000-0000-4000-8000-0000000000c1'$$,
  '42501', null, 'el worker no actualiza scores');
select throws_ok(
  $$delete from antifraude.senales_antifraude where analisis_id = '15000000-0000-4000-8000-0000000000c1'$$,
  '42501', null, 'ni borra senales');
select throws_ok(
  $$select pg_temp.score('15000000-0000-4000-8000-0000000000b1', current_setting('qtpillo.t15_perfil')::uuid, 72, 39, 40, 70, 'descartar', true, '15000000-0000-4000-8000-0000000000e1', 1.0, null)$$,
  '23505', null, 'un segundo score para la misma corrida se rechaza: una fila por analisis');
reset role; set local request.jwt.claims to '';

select * from finish();
rollback;

-- =============================================================================
-- QTPillo · test 14 · antifraude: catalogo de senales, pesos, umbrales, calibracion y perfiles
-- Garantia: el catalogo declara 18 senales coherentes con su politica; los triggers de
-- configuraciones hacen cumplir sumas, existencia, familia y politica (una informativa nunca
-- pesa ni veta; un veto degradante nunca descarta; uno bloqueante siempre); en el perfil
-- vigente cada veto respeta la politica efectiva de su senal; un perfil de ejecucion es
-- atomico, unico en vigencia, inmutable una vez vigente y sin modelos no entra en vigor;
-- perfil_vigente() entrega la configuracion completa de una sola vez.
-- =============================================================================
begin;
select * from no_plan();

-- ── 1. El catalogo de senales ───────────────────────────────────────────────
select is((select count(*)::int from antifraude.senales_catalogo where activa), 18,
  'el catalogo tiene las 18 senales activas del ensemble');
select is((select count(*)::int from antifraude.senales_catalogo where politica = 'bloqueante'), 6,
  '6 senales bloqueantes: pueden descartar por si solas');
select is((select count(*)::int from antifraude.senales_catalogo where politica = 'degradante'), 10,
  '10 degradantes: bajan el score y como mucho fuerzan revision');
select is(
  (select array_agg(clave order by clave) from antifraude.senales_catalogo where politica = 'informativa'),
  array['calidad_imagen','phash_dup'],
  '2 informativas (calidad_imagen y phash_dup): se miden y se muestran; phash_dup solo puntua o veta si el perfil se lo asigna');
select is(
  (select array_agg(clave order by clave) from antifraude.senales_catalogo where politica = 'bloqueante'),
  array['embedding_near_dup','hash_coincide','ia_generada_prob','moire_fft','sha256_dup','trufor_prob'],
  'las bloqueantes son las que prueban por si solas que la imagen no es una captura real de la escena');
select is((select count(*)::int from antifraude.senales_catalogo where condicional), 2,
  'exactamente 2 senales son condicionales: trufor_prob y splicing_prob');
select ok((select bool_and(condicion is not null) from antifraude.senales_catalogo where condicional),
  'toda senal condicional declara su compuerta');
select is((select count(distinct familia)::int from antifraude.senales_catalogo), 11,
  'las 18 senales cubren las 11 familias');
select is((select count(*)::int from antifraude.senales_catalogo where requiere_modelo), 7,
  '7 senales exigen modelo_id al registrarse');
select is((select count(*)::int from antifraude.senales_catalogo where ambito = 'reporte'), 6,
  '6 senales se miden por reporte y se replican por evidencia');
select ok((select bool_and(explicacion_plantilla like '%{valor}%') from antifraude.senales_catalogo),
  'toda plantilla de explicacion incluye el marcador {valor}');

-- Coherencias internas del catalogo.
select throws_like(
  $$insert into antifraude.senales_catalogo
      (clave, familia, etapa, ambito, tipo_valor, direccion, normalizacion, params_default,
       descripcion, explicacion_plantilla)
    values ('mala_escalon', 'calidad', 'score', 'reporte', 'continuo', 'mayor_es_peor', 'escalon',
            '{"p_verdadero":100,"p_falso":0,"p_nulo":50}'::jsonb,
            'descripcion suficientemente larga', 'texto {valor}')$$,
  '%senal_incoherente%', 'la normalizacion escalon exige tipo_valor booleano');
select throws_like(
  $$insert into antifraude.senales_catalogo
      (clave, familia, etapa, ambito, tipo_valor, direccion, normalizacion, params_default,
       descripcion, explicacion_plantilla)
    values ('mala_rampa', 'calidad', 'score', 'reporte', 'continuo', 'mayor_es_peor', 'rampa',
            '{"v_bueno":1}'::jsonb, 'descripcion suficientemente larga', 'texto {valor}')$$,
  '%senal_params_incompletos%', 'una rampa sin v_malo se rechaza: el worker normalizaria a ciegas');
select throws_like(
  $$insert into antifraude.senales_catalogo
      (clave, familia, etapa, ambito, tipo_valor, direccion, normalizacion, params_default,
       descripcion, explicacion_plantilla)
    values ('mal_escalon2', 'calidad', 'score', 'reporte', 'booleano', 'verdadero_es_bueno', 'escalon',
            '{"p_verdadero":100,"p_falso":0}'::jsonb,
            'descripcion suficientemente larga', 'texto {valor}')$$,
  '%senal_params_incompletos%',
  'un escalon sin p_nulo se rechaza: el TERCER estado es lo que hace que «ausente» no se castigue como «falso»');
select throws_like(
  $$insert into antifraude.senales_catalogo
      (clave, familia, etapa, ambito, tipo_valor, direccion, normalizacion, params_default,
       descripcion, explicacion_plantilla)
    values ('bool_mal', 'calidad', 'score', 'reporte', 'booleano', 'mayor_es_peor', 'escalon',
            '{"p_verdadero":100,"p_falso":0,"p_nulo":50}'::jsonb,
            'descripcion suficientemente larga', 'texto {valor}')$$,
  '%senal_incoherente%', 'una senal booleana solo admite direccion verdadero_es_bueno');
select throws_ok(
  $$insert into antifraude.senales_catalogo
      (clave, familia, etapa, ambito, tipo_valor, direccion, normalizacion, params_default,
       descripcion, explicacion_plantilla)
    values ('sin_valor', 'calidad', 'score', 'reporte', 'continuo', 'mayor_es_peor', 'rampa',
            '{"v_bueno":1,"v_malo":0}'::jsonb, 'descripcion suficientemente larga', 'texto sin marcador')$$,
  '23514', null, 'una plantilla sin {valor} se rechaza');

-- ── 2. pesos_senales: dos niveles custodiados por triggers ──────────────────
select throws_like(
  $$insert into public.configuraciones (clave, version, valor, vigente_hasta) values ('pesos_senales', 99,
     '{"version":2,"familias":{
        "ia_generada":{"peso":0.50,"senales":{"ia_generada_prob":1.00}},
        "recaptura":{"peso":0.40,"senales":{"moire_fft":1.00}}}}'::jsonb, now())$$,
  '%pesos_familias%', 'familias que suman 0.90 se rechazan: deben sumar exactamente 1.00');
select throws_like(
  $$insert into public.configuraciones (clave, version, valor, vigente_hasta) values ('pesos_senales', 98,
     '{"version":2,"familias":{
        "ia_generada":{"peso":1.00,"senales":{"ia_generada_prob":0.70,"moire_fft":0.20}}}}'::jsonb, now())$$,
  '%pesos_intra_familia%', 'las senales de una familia que no suman 1.00 se rechazan');
select throws_like(
  $$insert into public.configuraciones (clave, version, valor, vigente_hasta) values ('pesos_senales', 97,
     '{"version":2,"familias":{
        "ia_generada":{"peso":1.00,"senales":{"ia_genrada_prob":1.00}}}}'::jsonb, now())$$,
  '%pesos_senal_inexistente%', 'una clave mal escrita se rechaza contra el catalogo');
select throws_like(
  $$insert into public.configuraciones (clave, version, valor, vigente_hasta) values ('pesos_senales', 96,
     '{"version":2,"familias":{
        "recaptura":{"peso":1.00,"senales":{"ia_generada_prob":1.00}}}}'::jsonb, now())$$,
  '%pesos_senal_familia%', 'una senal declarada bajo la familia equivocada se rechaza');
select throws_like(
  $$insert into public.configuraciones (clave, version, valor, vigente_hasta) values ('pesos_senales', 95,
     '{"version":2,"familias":{"inventada":{"peso":1.00,"senales":{"moire_fft":1.00}}}}'::jsonb, now())$$,
  '%pesos_familia_invalida%', 'una familia que no es valor del enum familia_senal se rechaza');
select throws_like(
  $$insert into public.configuraciones (clave, version, valor, vigente_hasta) values ('pesos_senales', 94,
     '{"version":2,"familias":{
        "calidad":{"peso":0.10,"senales":{"calidad_imagen":1.00}},
        "ia_generada":{"peso":0.90,"senales":{"ia_generada_prob":1.00}}}}'::jsonb, now())$$,
  '%pesos_senal_informativa%', 'una senal INFORMATIVA con peso efectivo > 0 se rechaza: no puede mover el score');
select throws_like(
  $$insert into public.configuraciones (clave, version, valor, vigente_hasta) values ('pesos_senales', 93,
     '{"version":2,"familias":{"ia_generada":{"peso":1.00,"senales":{}}}}'::jsonb, now())$$,
  '%pesos_familia_vacia%', 'una familia sin senales se rechaza');
select throws_like(
  $$insert into public.configuraciones (clave, version, valor, vigente_hasta) values ('pesos_senales', 92,
     '{"version":2}'::jsonb, now())$$,
  '%pesos_estructura%', 'pesos_senales exige la clave familias');
select lives_ok(
  $$insert into public.configuraciones (clave, version, valor, vigente_hasta)
    select 'pesos_senales', 90, valor, now() from public.configuraciones
     where clave = 'pesos_senales' and vigente_hasta is null$$,
  'una version nueva y coherente (cerrada) se acepta');
select throws_ok(
  $$insert into public.configuraciones (clave, version, valor)
    select 'pesos_senales', 89, valor from public.configuraciones
     where clave = 'pesos_senales' and vigente_hasta is null$$,
  '23505', null, 'pero no una segunda version ABIERTA de la misma clave (una sola vigente)');
select throws_like(
  $$insert into public.configuraciones (clave, version, valor, vigente_hasta)
    select 'pesos_senales', 88, valor, now() from public.configuraciones
     where clave = 'pesos_senales' and version = 1$$,
  '%pesos_senal_informativa%',
  'una version nueva que devuelve peso a phash_dup se rechaza: en el catalogo es informativa');

select is(
  (select (valor -> 'familias' -> 'calidad' ->> 'peso')::numeric
     from public.configuraciones where clave = 'pesos_senales' and vigente_hasta is null),
  0.00::numeric, 'la familia calidad pesa 0.00: sus senales se evaluan y se muestran, pero no puntuan');
select is(
  (select (valor -> 'familias' -> 'duplicado' -> 'senales' ->> 'phash_dup')::numeric
     from public.configuraciones where clave = 'pesos_senales' and vigente_hasta is null),
  0.00::numeric, 'phash_dup pesa 0.00 en los pesos vigentes: la distancia pHash se muestra, no puntua');
select is(
  (select sum((v ->> 'peso')::numeric)
     from public.configuraciones c, lateral jsonb_each(c.valor -> 'familias') as t(k, v)
    where c.clave = 'pesos_senales' and c.vigente_hasta is null),
  1.00::numeric, 'los 11 pesos de familia vigentes suman exactamente 1.00');

-- ── 3. umbrales_senales: el veto respeta la politica ────────────────────────
select throws_like(
  $$insert into public.configuraciones (clave, version, valor, vigente_hasta) values ('umbrales_senales', 99,
     '{"version":9,"senales":{"calidad_imagen":{"umbral":0.4,"veto":{"valor":0.1,"operador":"lte","tope_score":39}}}}'::jsonb, now())$$,
  '%veto_senal_informativa%', 'un veto en una senal informativa se rechaza');
select throws_like(
  $$insert into public.configuraciones (clave, version, valor, vigente_hasta) values ('umbrales_senales', 98,
     '{"version":9,"senales":{"gps_en_ciudad":{"veto":{"valor":0,"operador":"lte","tope_score":30}}}}'::jsonb, now())$$,
  '%veto_degradante_tope_bajo%',
  'una DEGRADANTE con tope_score < umbral_bajo se rechaza: solo puede forzar revision, nunca descartar');
select throws_like(
  $$insert into public.configuraciones (clave, version, valor, vigente_hasta) values ('umbrales_senales', 97,
     '{"version":9,"senales":{"ia_generada_prob":{"veto":{"valor":0.9,"operador":"gte","tope_score":50}}}}'::jsonb, now())$$,
  '%veto_bloqueante_tope_alto%',
  'una BLOQUEANTE con tope_score >= umbral_bajo se rechaza: su veto tiene que descartar');
select throws_like(
  $$insert into public.configuraciones (clave, version, valor, vigente_hasta) values ('umbrales_senales', 96,
     '{"version":9,"senales":{"ia_generada_prob":{"veto":{"valor":0.9,"operador":"gte"}}}}'::jsonb, now())$$,
  '%veto_sin_tope%', 'un veto sin tope_score se rechaza: un veto sin techo no significa nada');
select throws_like(
  $$insert into public.configuraciones (clave, version, valor, vigente_hasta) values ('umbrales_senales', 95,
     '{"version":9,"senales":{"senal_fantasma":{"umbral":1}}}'::jsonb, now())$$,
  '%umbrales_senal_inexistente%', 'una senal que no esta en el catalogo se rechaza');
select throws_like(
  $$insert into public.configuraciones (clave, version, valor, vigente_hasta) values ('umbrales_senales', 94,
     '{"version":9}'::jsonb, now())$$,
  '%umbrales_estructura%', 'umbrales_senales exige la clave senales');

select is(
  (select count(*)::int from public.configuraciones c, lateral jsonb_object_keys(c.valor -> 'senales') as k
    where c.clave = 'umbrales_senales' and c.vigente_hasta is null), 18,
  'umbrales_senales vigente cubre las 18 senales del catalogo');
select is(
  (select array_agg(t.k order by t.k) from public.configuraciones c, lateral jsonb_each(c.valor -> 'senales') as t(k, v)
    where c.clave = 'umbrales_senales' and c.vigente_hasta is null and v -> 'veto' <> 'null'::jsonb),
  array['embedding_near_dup','exif_gps_desvio','gps_en_ciudad','hash_coincide','hora_vs_sol','sha256_dup'],
  'seis senales tienen regla de veto vigente; las shadow (ia_generada_prob, moire_fft, splicing_prob, trufor_prob) no vetan');
select ok(
  (select bool_and((v -> 'veto' ->> 'tope_score')::int =
            case antifraude.politica_senal_perfil(p.id, t.k) when 'bloqueante' then 39 else 69 end)
     from antifraude.perfiles_ejecucion p
     join public.configuraciones c on c.id = p.configuracion_umbrales_id,
     lateral jsonb_each(c.valor -> 'senales') as t(k, v)
    where p.estado = 'vigente' and v -> 'veto' <> 'null'::jsonb),
  'en el perfil vigente todo veto bloqueante tiene tope 39 (descartar) y todo veto degradante tope 69 (revisar): '
  'por debajo de las bandas 40/70 para que un empate nunca invierta la semantica');

-- ── 4. Calibracion ──────────────────────────────────────────────────────────
insert into antifraude.calibraciones
  (id, clave, dataset_hash, muestras_total, metodo, herramienta, herramienta_version)
values ('14000000-0000-4000-8000-00000000ca01', 'cal-2026-09-v1', repeat('7f', 32), 68, 'roc_youden',
        'qtpillo_worker.calibrar', 'test');
insert into antifraude.calibracion_senales
  (calibracion_id, clave, umbral, umbral_veto, tope_score, auc, vp, fp, fn, vn)
values ('14000000-0000-4000-8000-00000000ca01', 'ia_generada_prob', 0.65, 0.90, 39, 0.9120, 18, 2, 2, 46);

select is((select muestras from antifraude.calibracion_senales where clave = 'ia_generada_prob'), 68,
  'muestras es generada: vp + fp + fn + vn');
select is((select precision from antifraude.calibracion_senales where clave = 'ia_generada_prob'),
  0.9000::numeric, 'precision generada = vp/(vp+fp) = 18/20');
select is((select recall from antifraude.calibracion_senales where clave = 'ia_generada_prob'),
  0.9000::numeric, 'recall generado = vp/(vp+fn) = 18/20');
select is((select f1 from antifraude.calibracion_senales where clave = 'ia_generada_prob'),
  0.9000::numeric, 'f1 generado = media armonica');
select throws_ok(
  $$update antifraude.calibracion_senales set auc = 1.5 where clave = 'ia_generada_prob'$$,
  '23514', null, 'una AUC fuera de [0,1] se rechaza');
select throws_ok(
  $$insert into antifraude.calibracion_senales (calibracion_id, clave, umbral, umbral_veto)
    values ('14000000-0000-4000-8000-00000000ca01', 'moire_fft', 0.55, 0.90)$$,
  '23514', null, 'un umbral_veto sin tope_score se rechaza');
select throws_ok(
  $$insert into antifraude.calibraciones (clave, dataset_hash, muestras_total, metodo, herramienta, herramienta_version)
    values ('cal-mala', 'no-es-un-sha', 10, 'roc_youden', 'x', 'y')$$,
  '23514', null, 'la clave y el dataset_hash tienen formato: es lo que hace la corrida reproducible');
select ok(
  (select not sin_calibrar and auc = 0.9120 and calibracion_clave = 'cal-2026-09-v1'
     from antifraude.v_calibracion_vigente where clave = 'ia_generada_prob'),
  'v_calibracion_vigente refleja la calibracion de ia_generada_prob (y solo esa)');
select is((select count(*)::int from antifraude.v_calibracion_vigente where sin_calibrar), 17,
  'las otras 17 siguen sin calibrar');

-- ── 5. Perfiles de ejecucion ────────────────────────────────────────────────
create or replace function pg_temp.cfg(p_clave text, p_version int) returns uuid language sql as $$
  select id from public.configuraciones where clave = p_clave and version = p_version
$$;
create or replace function pg_temp.cfg_vigente(p_clave text) returns uuid language sql as $$
  select id from public.configuraciones where clave = p_clave and vigente_hasta is null
$$;
select set_config('qtpillo.t14_vigente',
  (select clave from antifraude.perfiles_ejecucion where estado = 'vigente'), true);

select throws_like(
  format($f$insert into antifraude.perfiles_ejecucion
      (clave, configuracion_pipeline_id, configuracion_pesos_id, configuracion_umbrales_id,
       configuracion_bandas_id, regla_agregacion)
    values ('perfil-2099-01-v1', %L, %L, %L, %L,
            '{"version":1,"metodo":"minimo_con_consenso","divergencia_max_puntos":25,"confianza_minima_veto":0.8}')$f$,
    pg_temp.cfg_vigente('pipeline'), pg_temp.cfg_vigente('pipeline'), pg_temp.cfg_vigente('umbrales_senales'),
    pg_temp.cfg_vigente('umbrales_score')),
  '%perfil_configuracion_incoherente%',
  'configuracion_pesos_id apuntando a una fila de clave pipeline se rechaza');

select throws_ok(
  format($f$insert into antifraude.perfiles_ejecucion
      (clave, estado, configuracion_pipeline_id, configuracion_pesos_id, configuracion_umbrales_id,
       configuracion_bandas_id, regla_agregacion, aprobado_en, aprobacion_origen)
    values ('perfil-2099-01-v2', 'vigente', %L, %L, %L, %L,
            '{"version":1,"metodo":"minimo_con_consenso","divergencia_max_puntos":25,"confianza_minima_veto":0.8}',
            now(), 'migracion')$f$,
    pg_temp.cfg_vigente('pipeline'), pg_temp.cfg_vigente('pesos_senales'), pg_temp.cfg_vigente('umbrales_senales'),
    pg_temp.cfg_vigente('umbrales_score')),
  '23P01', null, 'un segundo perfil VIGENTE se rechaza por la exclusion gist: uno solo en cada instante');

select throws_ok(
  format($f$insert into antifraude.perfiles_ejecucion
      (clave, estado, configuracion_pipeline_id, configuracion_pesos_id, configuracion_umbrales_id,
       configuracion_bandas_id, regla_agregacion, vigencia)
    values ('perfil-2099-01-v3', 'vigente', %L, %L, %L, %L,
            '{"version":1,"metodo":"minimo_con_consenso","divergencia_max_puntos":25,"confianza_minima_veto":0.8}',
            tstzrange(now() + interval '10 years', null, '[)'))$f$,
    pg_temp.cfg_vigente('pipeline'), pg_temp.cfg_vigente('pesos_senales'), pg_temp.cfg_vigente('umbrales_senales'),
    pg_temp.cfg_vigente('umbrales_score')),
  '23514', null, 'vigente sin aprobacion (ni persona ni migracion) se rechaza');

-- Un perfil vigente es inmutable salvo estado, vigencia y notas.
select throws_like(
  $$update antifraude.perfiles_ejecucion
       set regla_agregacion = '{"version":1,"metodo":"minimo_con_consenso","divergencia_max_puntos":10,"confianza_minima_veto":0.8}'
     where clave = current_setting('qtpillo.t14_vigente')$$,
  '%perfil_vigente_inmutable%', 'cambiar la regla de agregacion de un perfil vigente se rechaza');
select throws_like(
  format($f$update antifraude.perfiles_ejecucion set configuracion_pesos_id = %L where clave = %L$f$,
         pg_temp.cfg('pesos_senales', 90), current_setting('qtpillo.t14_vigente')),
  '%perfil_vigente_inmutable%', 'cambiarle los pesos tambien: publicar cambios es crear otro perfil');
select lives_ok(
  $$update antifraude.perfiles_ejecucion set notas = 'nota operativa'
     where clave = current_setting('qtpillo.t14_vigente')$$,
  'las notas si se pueden editar');

-- La calibracion citada tiene que haber producido los umbrales del perfil.
insert into public.configuraciones (clave, version, valor, vigente_hasta)
select 'umbrales_senales', 91, valor, now() from public.configuraciones where clave = 'umbrales_senales' and vigente_hasta is null;
insert into antifraude.calibraciones
  (id, clave, dataset_hash, muestras_total, metodo, herramienta, herramienta_version, configuracion_umbrales_id)
values ('14000000-0000-4000-8000-00000000ca02', 'cal-2026-09-v2', repeat('7e', 32), 68, 'roc_youden',
        'qtpillo_worker.calibrar', 'test', pg_temp.cfg('umbrales_senales', 91));
select throws_like(
  format($f$insert into antifraude.perfiles_ejecucion
      (clave, configuracion_pipeline_id, configuracion_pesos_id, configuracion_umbrales_id,
       configuracion_bandas_id, calibracion_id, regla_agregacion)
    values ('perfil-2099-01-v4', %L, %L, %L, %L, '14000000-0000-4000-8000-00000000ca02',
            '{"version":1,"metodo":"minimo_con_consenso","divergencia_max_puntos":25,"confianza_minima_veto":0.8}')$f$,
    pg_temp.cfg_vigente('pipeline'), pg_temp.cfg_vigente('pesos_senales'), pg_temp.cfg_vigente('umbrales_senales'),
    pg_temp.cfg_vigente('umbrales_score')),
  '%perfil_calibracion_incoherente%',
  'un perfil que cita una calibracion cuyos umbrales no son los suyos se rechaza');

-- Transiciones: borrador -> retirado es terminal; retirado -> vigente no existe.
insert into antifraude.perfiles_ejecucion
  (id, clave, configuracion_pipeline_id, configuracion_pesos_id, configuracion_umbrales_id,
   configuracion_bandas_id, regla_agregacion)
values ('14000000-0000-4000-8000-000000000e01', 'perfil-2099-01-v5',
        pg_temp.cfg_vigente('pipeline'), pg_temp.cfg_vigente('pesos_senales'), pg_temp.cfg_vigente('umbrales_senales'),
        pg_temp.cfg_vigente('umbrales_score'),
        '{"version":1,"metodo":"minimo_con_consenso","divergencia_max_puntos":25,"confianza_minima_veto":0.8}');
select is((select estado from antifraude.perfiles_ejecucion where clave = 'perfil-2099-01-v5'),
  'borrador'::public.estado_perfil, 'un perfil nace en borrador');
select lives_ok(
  $$update antifraude.perfiles_ejecucion set estado = 'retirado' where clave = 'perfil-2099-01-v5'$$,
  'borrador -> retirado');
select ok(
  (select not upper_inf(vigencia) from antifraude.perfiles_ejecucion where clave = 'perfil-2099-01-v5'),
  'al retirar se cierra la vigencia');
select throws_like(
  $$update antifraude.perfiles_ejecucion set estado = 'vigente' where clave = 'perfil-2099-01-v5'$$,
  '%perfil_transicion_no_permitida%', 'retirado -> vigente esta prohibido: retirado es terminal');
select throws_like(
  $$update antifraude.perfiles_ejecucion set estado = 'borrador' where clave = 'perfil-2099-01-v5'$$,
  '%perfil_transicion_no_permitida%', 'retirado -> borrador tampoco');

-- ── 6. perfil_vigente(): toda la configuracion de una vez ───────────────────
select is((select count(*)::int from antifraude.perfil_vigente()), 1, 'hay exactamente un perfil vigente');
-- El vigente es perfil-2026-09-v10 salvo que la administracion publique otro (prueba 12):
-- perfil_vigente() se contrasta con la fila vigente y sus configuraciones, y el contenido
-- sembrado de v10 se lee de sus filas por su clave.
select ok(
  (select v.clave = p.clave and v.calibrado = (p.calibracion_id is not null)
      and v.pipeline = cp.valor and v.pesos = cw.valor and v.bandas = cb.valor
      and v.umbrales - 'senales' = cu.valor - 'senales'
     from antifraude.perfil_vigente() v
     join antifraude.perfiles_ejecucion p on p.id = v.perfil_id
     join public.configuraciones cp on cp.id = p.configuracion_pipeline_id
     join public.configuraciones cw on cw.id = p.configuracion_pesos_id
     join public.configuraciones cu on cu.id = p.configuracion_umbrales_id
     join public.configuraciones cb on cb.id = p.configuracion_bandas_id
    where p.estado = 'vigente' and p.vigencia @> now()),
  'perfil_vigente() devuelve la clave, calibrado y los 4 JSON de configuracion del perfil vigente');
select ok(
  (select p.calibracion_id is null
      and (select count(*) from antifraude.perfil_modelos pm where pm.perfil_id = p.id) = 13
      and p.regla_agregacion ->> 'metodo' = 'minimo_con_consenso'
      and (cb.valor ->> 'umbral_bajo')::int = 40
     from antifraude.perfiles_ejecucion p
     join public.configuraciones cb on cb.id = p.configuracion_bandas_id
    where p.clave = 'perfil-2026-09-v10'),
  'el perfil sembrado v10: sin calibrar, 13 modelos, minimo_con_consenso y umbral_bajo 40');
select ok(
  (select jsonb_array_length(v.modelos) = (select count(*)::int from antifraude.perfil_modelos pm
                                             where pm.perfil_id = v.perfil_id)
     from antifraude.perfil_vigente() v),
  'y un modelo por cada asignacion del perfil vigente');
select ok(
  (select v.regla_agregacion = p.regla_agregacion
     from antifraude.perfil_vigente() v join antifraude.perfiles_ejecucion p on p.id = v.perfil_id),
  'y la regla de agregacion');
select ok(
  (select v.bandas = cb.valor
     from antifraude.perfil_vigente() v
     join antifraude.perfiles_ejecucion p on p.id = v.perfil_id
     join public.configuraciones cb on cb.id = p.configuracion_bandas_id),
  'las bandas vienen del perfil, no de config_vigente()');
select ok(
  (select bool_and(m ? 'etapa' and m ? 'modelo_id' and m ? 'clave' and m ? 'version')
     from antifraude.perfil_vigente() p, lateral jsonb_array_elements(p.modelos) as m),
  'cada modelo declara etapa, modelo_id, clave y version: la corrida es reproducible');
select ok(
  (select perfil_id from antifraude.perfil_vigente())
    = (select id from antifraude.perfiles_ejecucion where estado = 'vigente' and vigencia @> now()),
  'perfil_id es el del perfil vigente');

-- ── 7. Sin perfil vigente no se toma ninguna corrida; y sin modelos no hay perfil ──
-- (al final: retira el perfil vigente y deja la base sin perfil vigente hasta el rollback)
insert into auth.users (instance_id, id, aud, role, email, created_at, updated_at)
values ('00000000-0000-0000-0000-000000000000','14000000-0000-4000-8000-000000000001',
        'authenticated','authenticated','t14@qtpillo.test',now(),now())
on conflict (id) do nothing;

select lives_ok(
  $$update antifraude.perfiles_ejecucion set estado = 'retirado'
     where clave = current_setting('qtpillo.t14_vigente')$$,
  'vigente -> retirado');
select is((select count(*)::int from antifraude.perfil_vigente()), 0,
  'sin perfil vigente, perfil_vigente() devuelve 0 filas');
select ok((select bool_and(perfil_clave is null) from antifraude.v_calibracion_vigente),
  'y v_calibracion_vigente deja de citar un perfil');

update public.analisis set disponible_en = now() + interval '1 day' where estado = 'pendiente';
insert into public.reportes (id, autor_id, ubicacion, aviso_legal_id, consentimiento_hash)
values ('14000000-0000-4000-8000-0000000000aa', '14000000-0000-4000-8000-000000000001',
        extensions.st_setsrid(extensions.st_makepoint(-75.5812, 6.2442), 4326)::extensions.geography,
        (select id from public.avisos_legales where vigente_hasta is null),
        (select sha256 from public.avisos_legales where vigente_hasta is null));
insert into public.analisis (reporte_id, version, prioridad) values ('14000000-0000-4000-8000-0000000000aa', 1, 1);
select ok(
  (select perfil_ejecucion_id is null from public.analisis where reporte_id = '14000000-0000-4000-8000-0000000000aa'),
  'la ingesta NUNCA falla por configuracion: la corrida nace con perfil null');
select is(
  (select payload ->> 'perfil_id' from public.custodia_eventos
    where reporte_id = '14000000-0000-4000-8000-0000000000aa' and accion = 'analisis_encolado'), '',
  'y analisis_encolado lo deja a la vista con perfil_id vacio');
select throws_like($$select * from public.tomar_analisis('w-test')$$, '%sin_perfil_vigente%',
  'pero el worker no puede tomarla: sin perfil no sabe con que pesos medir');

insert into antifraude.perfiles_ejecucion
  (clave, configuracion_pipeline_id, configuracion_pesos_id, configuracion_umbrales_id,
   configuracion_bandas_id, regla_agregacion)
values ('perfil-2099-01-v9',
        pg_temp.cfg_vigente('pipeline'), pg_temp.cfg_vigente('pesos_senales'), pg_temp.cfg_vigente('umbrales_senales'),
        pg_temp.cfg_vigente('umbrales_score'),
        '{"version":1,"metodo":"minimo_con_consenso","divergencia_max_puntos":25,"confianza_minima_veto":0.8}');
select throws_like(
  $$update antifraude.perfiles_ejecucion set estado = 'vigente' where clave = 'perfil-2099-01-v9';
    set constraints all immediate$$,
  '%perfil_sin_modelos%',
  'un perfil sin modelos para las etapas del piso no puede quedar vigente (constraint trigger diferido)');

select * from finish();
rollback;

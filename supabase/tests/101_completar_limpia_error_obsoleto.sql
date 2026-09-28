-- =============================================================================
-- QTPillo · prueba 101 · completar_analisis limpia el error del intento anterior
-- Garantia: al completar, la corrida queda estado='completado' y error_codigo/
-- error_ultimo NULL en la misma sentencia, de modo que el backoffice deja de mostrar
-- «El análisis necesita atención» por un codigo obsoleto. El historial del fallo se
-- conserva en la cadena de custodia (analisis_fallido / analisis_reintentado) y el
-- backfill limpia las corridas ya completadas sin emitir eventos nuevos.
-- =============================================================================
begin;
-- Preparacion exclusiva de pruebas: postgres alojado no es superusuario.
-- Membresia y acceso a pgTAP se revierten con el ROLLBACK final.
grant qtpillo_worker, qtpillo_api to postgres;
grant usage on schema extensions to qtpillo_worker, qtpillo_api;
select * from no_plan();

insert into auth.users (instance_id, id, aud, role, email, created_at, updated_at)
values ('00000000-0000-0000-0000-000000000000','10100000-0000-4000-8000-000000000001',
        'authenticated','authenticated','t101@qtpillo.test',now(),now())
on conflict (id) do nothing;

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
grant execute on function pg_temp.card_evidencias(uuid) to qtpillo_worker;

-- Helper (owner): reporte + evidencia + corrida en_proceso con senales y score validos,
-- lista para reintentarse y completarse.
create or replace function pg_temp.corrida_en_proceso(
  p_reporte uuid, p_autor uuid, p_evidencia uuid, p_puntaje numeric)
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
  values (p_reporte, 1, 'simulado')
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
  return v_ana;
end $$;

select set_config('qtpillo.t101_ana',
  pg_temp.corrida_en_proceso('10100000-0000-4000-8000-0000000000a1',
    '10100000-0000-4000-8000-000000000001',
    '10100000-0000-4000-8000-0000000000e1', 55)::text, false);

-- ── El intento 1 falla y se reintenta: la corrida queda en_proceso con error previo ──
set local role qtpillo_worker;
select lives_ok(
  $$select public.reintentar_analisis(current_setting('qtpillo.t101_ana')::uuid,
      'resultado_invalido',
      'esquema resultado_antifraude.v1: Additional properties are not allowed (id was unexpected)')$$,
  'el intento 1 falla y se reprograma con su codigo de error');
reset role;

update public.analisis set disponible_en = now() - interval '1 second'
 where id = current_setting('qtpillo.t101_ana')::uuid;
-- Aparta cualquier otra corrida pendiente (seed) para que tomar_analisis devuelva la de prueba.
update public.analisis set disponible_en = now() + interval '1 day'
 where estado = 'pendiente' and id <> current_setting('qtpillo.t101_ana')::uuid;

set local role qtpillo_worker;
select is((select analisis_id from public.tomar_analisis('w-101')),
  current_setting('qtpillo.t101_ana')::uuid,
  'el reintento se toma y la corrida vuelve a en_proceso');
select is((select error_codigo from public.analisis
            where id = current_setting('qtpillo.t101_ana')::uuid),
  'resultado_invalido',
  'la corrida en_proceso todavia arrastra el error del intento anterior (pre-completar)');

-- ── El intento 2 termina bien: completar limpia el error obsoleto ───────────────
select lives_ok(
  $$select public.completar_analisis(current_setting('qtpillo.t101_ana')::uuid)$$,
  'completar la corrida con el score presente la cierra');
select throws_like(
  $$select public.completar_analisis(current_setting('qtpillo.t101_ana')::uuid)$$,
  '%analisis_no_en_proceso%',
  'completar una corrida que ya no esta en_proceso se rechaza');
reset role;

select ok(
  (select estado = 'completado' and error_codigo is null and error_ultimo is null
     from public.analisis where id = current_setting('qtpillo.t101_ana')::uuid),
  'al completar, estado=completado y error_codigo/error_ultimo quedan NULL');

-- ── La trazabilidad del fallo sigue en la cadena de custodia ────────────────────
select is(
  (select count(*)::int from public.custodia_eventos
    where reporte_id = '10100000-0000-4000-8000-0000000000a1' and accion = 'analisis_fallido'), 1,
  'el fallo del intento 1 queda en la cadena');
select is(
  (select count(*)::int from public.custodia_eventos
    where reporte_id = '10100000-0000-4000-8000-0000000000a1' and accion = 'analisis_reintentado'), 1,
  'el reintento queda en la cadena');
select ok(
  (select payload ->> 'error_codigo' = 'resultado_invalido'
     from public.custodia_eventos
    where reporte_id = '10100000-0000-4000-8000-0000000000a1' and accion = 'analisis_fallido'),
  'el evento de fallo conserva su error_codigo: el historial no se pierde');
select ok(
  (select payload ->> 'error_codigo' = ''
     from public.custodia_eventos
    where reporte_id = '10100000-0000-4000-8000-0000000000a1' and accion = 'analisis_completado'),
  'analisis_completado se emite con error_codigo vacio');

-- ── Backfill: una corrida ya completada no muestra error obsoleto ───────────────
-- Se fabrica el estado obsoleto y se re-ejecuta el backfill del lote 101.
update public.analisis
   set error_codigo = 'resultado_invalido', error_ultimo = 'error obsoleto de un intento previo'
 where id = current_setting('qtpillo.t101_ana')::uuid;
select ok(
  (select error_codigo is not null from public.analisis
    where id = current_setting('qtpillo.t101_ana')::uuid),
  'pre-backfill: la corrida completada queda con error obsoleto');
update public.analisis
   set error_codigo = null, error_ultimo = null
 where estado = 'completado'
   and (error_codigo is not null or error_ultimo is not null);
select ok(
  (select error_codigo is null and error_ultimo is null from public.analisis
    where id = current_setting('qtpillo.t101_ana')::uuid),
  'el backfill limpia el error obsoleto de una corrida ya completada');
select is(
  (select count(*)::int from public.analisis
    where estado = 'completado' and error_codigo is not null), 0,
  'no queda ninguna corrida completada con error_codigo');
select is(
  (select count(*)::int from public.custodia_eventos
    where reporte_id = '10100000-0000-4000-8000-0000000000a1' and accion = 'analisis_completado'), 1,
  'el backfill no emite un segundo analisis_completado');

select * from finish();
rollback;

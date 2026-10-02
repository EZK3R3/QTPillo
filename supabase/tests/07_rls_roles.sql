-- =============================================================================
-- QTPillo · test 07 · Row Level Security por rol
-- Cubre E1.2 y E11 (sdd/reto1-bo-base-datos/spec) · valida lotes 13, 35, 36, 42, 73, 78, 82, 86 y 124
-- Garantia (deny-by-default en todas las tablas): el ciudadano ve solo lo suyo y NUNCA el
-- score ni su desglose, ni lee analisis, clasificaciones o decisiones; ni con cuenta ni en
-- sesion anonima ve configuracion o perfiles, pero si limites_captura(); anon solo
-- catalogos; el validador ve el backoffice pero no lo administrativo y lee el perfil de una
-- corrida con perfil_por_id(); perfil_vigente() es solo del worker; el worker opera por
-- politicas explicitas y NUNCA decide; el simulador tiene politicas propias limitadas al
-- pipeline.
-- =============================================================================
begin;
-- Preparacion exclusiva de pruebas: postgres alojado no es superusuario.
-- Membresia y acceso a pgTAP se revierten con el ROLLBACK final.
grant qtpillo_worker, qtpillo_api to postgres;
grant usage on schema extensions to qtpillo_worker, qtpillo_api;
select * from no_plan();

insert into auth.users (instance_id, id, aud, role, email, created_at, updated_at)
values
 ('00000000-0000-0000-0000-000000000000','07000000-0000-4000-8000-000000000001','authenticated','authenticated','c1@t07.test',now(),now()),
 ('00000000-0000-0000-0000-000000000000','07000000-0000-4000-8000-000000000002','authenticated','authenticated','c2@t07.test',now(),now()),
 ('00000000-0000-0000-0000-000000000000','07000000-0000-4000-8000-000000000003','authenticated','authenticated','v1@t07.test',now(),now())
on conflict (id) do nothing;

select is(
  (select rol from public.perfiles where id = '07000000-0000-4000-8000-000000000001'),
  'ciudadano'::public.rol_usuario,
  'el trigger de auth.users creo el perfil con rol ciudadano');
update public.perfiles set rol = 'validador' where id = '07000000-0000-4000-8000-000000000003';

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
                             'senales_evaluadas', 6, 'senales_catalogo', (select count(*)::int from antifraude.senales_catalogo),
                             'evidencias', pg_temp.card_evidencias(v_ana),
                             'agregacion', jsonb_build_object('metodo', 'minimo_con_consenso',
                               'promedio', p_puntaje, 'divergencia', 0, 'revision_sugerida', false,
                               'evidencia_determinante_id', p_evidencia),
                             'vetos', '[]'::jsonb, 'omitidas', '[]'::jsonb));
  update public.analisis set estado = 'completado' where id = v_ana;
  return v_ana;
end $$;

-- El ciudadano 1 tiene un reporte con corrida completa (score y senales existen); el 2, uno plano.
select pg_temp.corrida_completa('07000000-0000-4000-8000-0000000000a1',
  '07000000-0000-4000-8000-000000000001', '07000000-0000-4000-8000-0000000000e1', 55);
insert into public.reportes (id, autor_id, ubicacion, aviso_legal_id, consentimiento_hash)
values ('07000000-0000-4000-8000-0000000000a2', '07000000-0000-4000-8000-000000000002',
        extensions.st_setsrid(extensions.st_makepoint(-75.5812, 6.2442), 4326)::extensions.geography,
        (select id from public.avisos_legales where vigente_hasta is null),
        (select sha256 from public.avisos_legales where vigente_hasta is null));

-- ── RLS habilitada en todas las tablas y matriz exacta de politicas ─────────
select is(
  (select count(*)::int from pg_class c join pg_namespace n on n.oid = c.relnamespace
    where n.nspname in ('public','antifraude') and c.relkind = 'r' and not c.relrowsecurity), 0,
  'no queda ninguna tabla de public ni antifraude sin RLS habilitada');
-- E1.2 y E11: la cuenta excluye las del simulador, cuya lista se fija por nombre al final.
select is(
  (select count(*)::int from pg_policies
    where schemaname in ('public','antifraude') and not ('qtpillo_simulador' = any(roles))), 204,
  'hay exactamente 204 politicas fuera del simulador: el corpus CNT (lote 75) retiro sus cuatro politicas de escritura y la RPC es su unica puerta, el lote 78 agrego las tres de dataset_retiros_version, el lote 82 retiro las dos de escritura de fuentes_normativas, el lote 86 agrego dataset_muestras_select_api, por la que qtpillo_api lee del dataset unicamente las muestras vinculadas a un reporte, el lote 96 retiro las tres de INSERT del ciudadano (reportes, evidencias, analisis) porque la ingesta entra solo por crear_reporte, el lote 116 sumo las seis de avisos_salientes y avisos_intentos, el lote 118 sumo las tres de avisos_intervenciones_manuales, el lote 120 sumo las tres de reportes_clips, el lote 127 sumo las tres de clips_fotogramas, el lote 124 retiro auditoria_log_insert_cuenta, auditoria_log_insert_worker y custodia_eventos_insert_worker porque la auditoria y la cadena las escriben funciones SECURITY DEFINER el lote 128 sumo las tres de clips_videos_temporales y el lote 130 sumo las dos de video_hechos y video_propuestas; una celda vacia de la matriz es una denegacion, no un olvido');

-- ---------------------------------------------------------------------------
-- Ciudadano 1: solo lo suyo, y nunca el score
-- ---------------------------------------------------------------------------
set local role authenticated;
set local request.jwt.claims to '{"sub":"07000000-0000-4000-8000-000000000001","role":"authenticated"}';

select is((select count(*)::int from public.reportes), 1, 'el ciudadano ve exactamente 1 reporte: el suyo');
select is((select count(*)::int from public.reportes where id = '07000000-0000-4000-8000-0000000000a2'), 0,
  'el reporte del otro ciudadano es INVISIBLE, no «prohibido»: RLS filtra filas');
select is((select count(*)::int from public.evidencias), 1, 've su evidencia');
-- E1.2
select is((select count(*)::int from public.analisis), 0,
  'el autor NO lee analisis: el estado de su corrida le llega por v_mis_reportes');
select is((select count(*)::int from public.custodia_eventos),
  (select count(*)::int from public.custodia_eventos where reporte_id = '07000000-0000-4000-8000-0000000000a1'),
  've la cadena de su reporte y solo la suya');

select is((select count(*)::int from antifraude.scores), 0,
  'el autor NO lee antifraude.scores: un marcador numerico le permitiria calibrar falsificaciones por ensayo y error');
select is((select count(*)::int from antifraude.scores_evidencia), 0,
  'ni antifraude.scores_evidencia');
select is((select count(*)::int from antifraude.senales_antifraude), 0,
  'ni antifraude.senales_antifraude: la suma de contribucion ES el score');
select is((select count(*)::int from antifraude.evidencia_embeddings), 0,
  'ni los vectores: son la superficie de ataque de la busqueda de duplicados');
select is((select count(*)::int from public.analisis_etapas), 0,
  'el ciudadano no ve la telemetria del pipeline');
select is((select count(*)::int from antifraude.calibraciones), 0,
  'ni las calibraciones');
select is((select count(*)::int from public.clientes_integracion), 0,
  'clientes_integracion es invisible para el ciudadano');
select is((select count(*)::int from public.perfiles), 1, 've solo su propio perfil');

-- Su unica superficie sobre el expediente: v_mis_reportes.
select is((select count(*)::int from public.v_mis_reportes), 1, 'v_mis_reportes le devuelve su reporte');
select ok(not exists (
    select 1 from information_schema.columns
     where table_schema = 'public' and table_name = 'v_mis_reportes' and column_name like '%score%'),
  'v_mis_reportes NO expone ninguna columna de score');
select is(
  (select count(*)::int from information_schema.columns
    where table_schema = 'public' and table_name = 'v_mis_reportes'), 10,
  'v_mis_reportes tiene exactamente 10 columnas: es la superficie completa del ciudadano');
select is((select estado from public.v_mis_reportes), 'en_revision'::public.estado_reporte,
  'su retroalimentacion es el ESTADO, no un numero');

-- Nadie se auto-promueve; el alias si es suyo, el ajeno no.
select throws_like(
  $$update public.perfiles set rol = 'administrador' where id = '07000000-0000-4000-8000-000000000001'$$,
  '%rol_no_autorizado%', 'el ciudadano no puede auto-promoverse a administrador');
select lives_ok(
  $$update public.perfiles set alias = 'yo' where id = '07000000-0000-4000-8000-000000000001'$$,
  'si puede cambiar su alias');
select lives_ok(
  $$update public.perfiles set alias = 'hack' where id = '07000000-0000-4000-8000-000000000002'$$,
  'un UPDATE sobre el perfil ajeno NO lanza error (RLS filtra filas)...');

-- Sin INSERT directo en la cadena ni en los resultados del motor.
select throws_ok(
  $$insert into public.custodia_eventos (reporte_id, accion, actor_tipo)
    values ('07000000-0000-4000-8000-0000000000a1', 'estado_cambiado', 'ciudadano')$$,
  '42501', null, 'el ciudadano no inserta en custodia_eventos: solo por funciones SECURITY DEFINER');
select throws_ok(
  $$insert into antifraude.scores (analisis_id, reporte_id, perfil_ejecucion_id, score_bruto, score,
      umbral_bajo, umbral_alto, decision_umbral, agregacion, score_card)
    values (gen_random_uuid(), '07000000-0000-4000-8000-0000000000a1', gen_random_uuid(),
            99, 99, 40, 70, 'aceptar', '{}', '{}')$$,
  '42501', null, 'el ciudadano no inserta scores');
select throws_ok(
  $$delete from public.reportes where id = '07000000-0000-4000-8000-0000000000a1'$$,
  '42501', null, 'nadie borra reportes: no hay DELETE para ningun rol');

-- Catalogos si; configuracion no, ni siquiera con cuenta real.
select ok((select count(*) from public.infracciones) > 0,
  'los catalogos normativos son legibles: el debido proceso llega hasta el ciudadano');
select is((select count(*)::int from antifraude.senales_catalogo), 18,
  'senales_catalogo es publico: QUE se mide es parte de la explicabilidad');
select is((select count(*)::int from public.configuraciones), 0,
  'una cuenta ciudadana real NO ve configuraciones: pesos y umbrales solo para validacion');
select throws_ok($$select * from antifraude.perfil_vigente()$$, '42501', null,
  'ni el perfil vigente: perfil_vigente() es solo del worker');
reset role; set local request.jwt.claims to '';

select is((select alias from public.perfiles where id = '07000000-0000-4000-8000-000000000002'), null,
  '...y el alias ajeno sigue intacto: el UPDATE no alcanzo ninguna fila');

-- ---------------------------------------------------------------------------
-- Sesion ANONIMA de Auth: tampoco ve configuracion ni perfiles
-- ---------------------------------------------------------------------------
set local role authenticated;
set local request.jwt.claims to
  '{"sub":"07000000-0000-4000-8000-000000000001","role":"authenticated","is_anonymous":true}';

select is((select count(*)::int from public.configuraciones), 0,
  'una sesion ANONIMA no ve pesos ni umbrales: son informacion sensible frente al fraude');
select is((select count(*)::int from public.politicas_retencion), 0, 'ni las politicas de retencion');
select is((select count(*)::int from antifraude.perfiles_ejecucion), 0, 'ni los perfiles de ejecucion');
select is((select count(*)::int from antifraude.perfil_modelos), 0, 'ni sus modelos');
select throws_ok($$select * from antifraude.perfil_vigente()$$, '42501', null,
  'una sesion anonima no ejecuta perfil_vigente(): es solo del worker');
select is((select count(*)::int from antifraude.perfil_por_id(
            (select id from antifraude.perfiles_ejecucion where estado = 'vigente'))), 0,
  'y perfil_por_id() le devuelve 0 filas: su guarda solo admite worker, simulador y backoffice');
select ok(public.limites_captura() is not null, 'pero SI lee limites_captura(): es el contrato PWA <-> bucket');
select is(public.limites_captura() ->> 'max_fotos', '3', 'limites_captura declara 3 fotos');
select is((select count(*)::int from public.reportes), 1,
  'y SI ve sus propios reportes: autor_id = auth.uid() vale igual para una sesion anonima');
select throws_ok(
  $$insert into public.auditoria_log (actor_tipo, actor_id, accion)
    values ('ciudadano', '07000000-0000-4000-8000-000000000001', 'test.anonimo')$$,
  '42501', null, 'una sesion anonima no puede escribir en el log de auditoria');
reset role; set local request.jwt.claims to '';

-- ---------------------------------------------------------------------------
-- Validador: todo el backoffice, nada de lo administrativo
-- ---------------------------------------------------------------------------
set local role authenticated;
set local request.jwt.claims to '{"sub":"07000000-0000-4000-8000-000000000003","role":"authenticated"}';

select is((select count(*)::int from public.reportes
            where id in ('07000000-0000-4000-8000-0000000000a1','07000000-0000-4000-8000-0000000000a2')), 2,
  'el validador ve los reportes de ambos ciudadanos');
-- Conteos sobre las corridas de los reportes del fixture: la base puede traer otras.
select is((select count(*)::int from antifraude.scores
            where reporte_id in ('07000000-0000-4000-8000-0000000000a1','07000000-0000-4000-8000-0000000000a2')), 1,
  'el validador SI lee el score: el score card explicable es su herramienta de decision');
select is((select count(*)::int from antifraude.scores_evidencia
            where analisis_id in (select a.id from public.analisis a
                                   where a.reporte_id in ('07000000-0000-4000-8000-0000000000a1',
                                                          '07000000-0000-4000-8000-0000000000a2'))), 1,
  'y el score por evidencia');
select is((select count(*)::int from antifraude.senales_antifraude
            where analisis_id in (select a.id from public.analisis a
                                   where a.reporte_id in ('07000000-0000-4000-8000-0000000000a1',
                                                          '07000000-0000-4000-8000-0000000000a2'))), 6,
  'y el desglose por senal');
select ok((select count(*) from public.custodia_eventos) > 3, 'y las cadenas de custodia');
select lives_ok($$select count(*) from public.v_trazabilidad$$, 'y la linea de tiempo unificada');
select lives_ok($$select count(*) from antifraude.calibraciones$$,
  'tiene lectura sobre calibraciones para explicar de donde sale un umbral');
select lives_ok($$select count(*) from public.dataset_muestras$$, 'y sobre el dataset');
select is((select count(*)::int from public.clientes_integracion), 0,
  'clientes_integracion es invisible incluso para el validador');
select is((select count(*)::int from public.auditoria_log where reporte_id is null), 0,
  'el validador no ve el log administrativo (filas sin reporte_id)');
select throws_ok(
  $$update public.reportes set estado = 'aprobado' where id = '07000000-0000-4000-8000-0000000000a1'$$,
  '42501', null, 'el validador no escribe reportes: decide por la API (registrar_decision_api)');
select throws_ok(
  $$insert into antifraude.senales_antifraude (analisis_id, evidencia_id, familia, clave, puntaje,
      peso_nominal, peso, explicacion)
    values (gen_random_uuid(), gen_random_uuid(), 'captura', 'captura_en_vivo', 100, 0, 0, 'x')$$,
  '42501', null, 'el validador no escribe senales: append-only para todo rol de cliente');
select throws_ok($$select * from antifraude.perfil_vigente()$$, '42501', null,
  'el validador no ejecuta perfil_vigente(): la corrida en curso es del worker');
select is((select count(*)::int from antifraude.perfil_por_id(
            (select id from antifraude.perfiles_ejecucion where estado = 'vigente'))), 1,
  'y lee el perfil de una corrida con perfil_por_id()');
reset role; set local request.jwt.claims to '';

-- ---------------------------------------------------------------------------
-- anon: solo catalogos publicos y las dos funciones de verificacion
-- ---------------------------------------------------------------------------
set local role anon;
select is((select count(*)::int from antifraude.senales_catalogo), 18,
  'anon lee antifraude.senales_catalogo: que se mide es publico');
select ok((select count(*) from public.infracciones) > 0, 'anon ve el catalogo de infracciones');
select ok((select count(*) from public.avisos_legales) > 0, 'anon ve el aviso legal: tiene que poder leerlo antes de aceptarlo');
select lives_ok($$select count(*) from public.claves_firma$$,
  'anon ve claves_firma: sin la clave publica, la verificacion por terceros seria imposible');
select throws_ok($$select count(*) from public.reportes$$, '42501', null,
  'anon no tiene ni SELECT sobre reportes');
select throws_ok($$select count(*) from public.configuraciones$$, '42501', null,
  'anon NO lee configuraciones (sin GRANT)');
select throws_ok($$select count(*) from antifraude.perfiles_ejecucion$$, '42501', null,
  'anon NO lee perfiles_ejecucion: cuanto pesa cada senal no es publico');
select throws_ok($$select count(*) from public.custodia_eventos$$, '42501', null,
  'anon no lee la cadena directamente: llega a ella solo por verificar_expediente()');
select throws_ok($$select * from antifraude.perfil_vigente()$$, '42501', null,
  'anon no ejecuta perfil_vigente()');
select throws_ok($$select public.config_vigente('pipeline')$$, '42501', null,
  'anon no ejecuta config_vigente()');
select ok(public.limites_captura() is not null, 'anon SI ejecuta limites_captura()');
select throws_ok($$select * from public.verificar_cadena(gen_random_uuid())$$, '42501', null,
  'anon NO ejecuta verificar_cadena(): la verificacion publica es verificar_expediente()');
reset role; set local request.jwt.claims to '';

-- ---------------------------------------------------------------------------
-- Worker: opera por politicas explicitas y NUNCA decide
-- ---------------------------------------------------------------------------
set local role qtpillo_worker;
select ok((select count(*) from public.reportes) >= 2, 'el worker lee todos los reportes');
select ok((select count(*) from antifraude.scores) >= 1, 'y los scores');
select ok((select count(*) from public.configuraciones) > 0, 'y la configuracion');
select is((select count(*)::int from antifraude.perfil_vigente()), 1, 'y el perfil vigente');
select throws_ok(
  $$insert into public.decisiones (reporte_id, validador_id, accion, motivo, categoria_motivo)
    values ('07000000-0000-4000-8000-0000000000a1', '07000000-0000-4000-8000-000000000003',
            'devolver', 'la IA quiere devolver este caso', 'datos_incompletos')$$,
  '42501', null, 'el worker NO puede insertar en decisiones: ninguna IA decide');
select throws_ok($$select count(*) from public.decisiones$$, '42501', null,
  'ni siquiera las lee');
select throws_ok($$select count(*) from public.perfiles$$, '42501', null,
  'el worker no lee perfiles: usa app_rol() cuando lo necesita');
select throws_ok($$select count(*) from antifraude.calibraciones$$, '42501', null,
  'el worker no lee calibraciones: solo aplica el perfil vigente');
select throws_ok($$select count(*) from public.clientes_integracion$$, '42501', null,
  'el worker jamas lee api_key_hash: compara dentro de autenticar_cliente_integracion()');
select throws_ok($$delete from public.reportes where true$$, '42501', null, 'el worker no borra reportes');
select throws_ok($$update public.custodia_eventos set firma = null where true$$, '42501', null,
  'el worker no actualiza la cadena');
select throws_ok($$select public.recuperar_analisis_colgados()$$, '42501', null,
  'recuperar_analisis_colgados es solo de pg_cron');
select throws_ok($$select public.ejecutar_retencion(true)$$, '42501', null,
  'ejecutar_retencion es solo de pg_cron');
select throws_ok($$select public.vault_secreto('supabase_url')$$, '42501', null,
  'vault_secreto es solo de postgres');
reset role; set local request.jwt.claims to '';

-- ---------------------------------------------------------------------------
-- qtpillo_api: lee el expediente sin usuario detras, nunca lo escribe ni decide
-- ---------------------------------------------------------------------------
set local role qtpillo_api;
select ok((select count(*) from public.reportes) >= 2, 'qtpillo_api lee todos los reportes');
select ok((select count(*) from antifraude.scores) >= 1, 'y los scores oficiales');
select ok((select count(*) from public.custodia_eventos) > 3, 'y las cadenas');
select ok((select count(*) from public.perfiles) >= 3, 'y los perfiles (para resolver roles al auditar)');
select lives_ok($$select count(*) from public.v_trazabilidad$$, 'y las vistas de metricas y trazabilidad');
select lives_ok(
  $$insert into public.auditoria_log (actor_tipo, accion, resultado) values ('integracion', 'mcp.listar_reportes', 'ok')$$,
  'su unica escritura es auditoria_log: cada llamada de integracion queda registrada');
select throws_ok(
  $$insert into public.decisiones (reporte_id, validador_id, accion, motivo, categoria_motivo)
    values ('07000000-0000-4000-8000-0000000000a1', '07000000-0000-4000-8000-000000000003',
            'devolver', 'la API quiere devolver este caso', 'datos_incompletos')$$,
  '42501', null, 'qtpillo_api NO puede insertar en decisiones: decidir exige el JWT de una persona');
select throws_ok(
  $$insert into public.reportes (id, autor_id, ubicacion, aviso_legal_id, consentimiento_hash)
    values (gen_random_uuid(), '07000000-0000-4000-8000-000000000001',
            extensions.st_setsrid(extensions.st_makepoint(-75.5812, 6.2442), 4326)::extensions.geography,
            (select id from public.avisos_legales where vigente_hasta is null),
            (select sha256 from public.avisos_legales where vigente_hasta is null))$$,
  '42501', null, 'ni insertar reportes: la ingesta va con el JWT del ciudadano');
select throws_ok(
  $$update public.reportes set estado = 'aprobado' where id = '07000000-0000-4000-8000-0000000000a1'$$,
  '42501', null, 'ni actualizar reportes');
select throws_ok($$select count(*) from public.configuraciones$$, '42501', null,
  'ni leer configuraciones: pesos y umbrales no son cosa de la API');
select throws_ok($$select * from antifraude.perfil_vigente()$$, '42501', null,
  'ni ejecutar perfil_vigente()');
select throws_ok($$select count(*) from public.clientes_integracion$$, '42501', null,
  'ni leer clientes_integracion: autentica por autenticar_cliente_integracion()');
select lives_ok($$select * from public.autenticar_cliente_integracion('clave-inexistente')$$,
  'si ejecuta autenticar_cliente_integracion(), que devuelve 0 filas ante una clave invalida');
reset role; set local request.jwt.claims to '';

-- ---------------------------------------------------------------------------
-- La lista exacta de politicas en las tablas clave
-- ---------------------------------------------------------------------------
select policies_are('public', 'reportes',
  array['reportes_select_propio','reportes_select_backoffice','reportes_select_worker',
        'reportes_select_api','reportes_update_worker',
        'reportes_select_simulador','reportes_update_simulador'],
  'reportes: SELECT de autor, backoffice, worker, api y simulador; UPDATE de pipeline; sin INSERT de sesiones (solo crear_reporte) ni DELETE');
-- E1.2: el autor no tiene politica de lectura sobre decisiones, analisis ni clasificaciones
select policies_are('public', 'decisiones',
  array['decisiones_select_backoffice','decisiones_select_api'],
  'decisiones: solo lectura de backoffice y api; el INSERT entra por registrar_decision_api(); ni el autor, ni el worker, ni el simulador');
select policies_are('public', 'analisis',
  array['analisis_select_backoffice','analisis_select_worker','analisis_select_api',
        'analisis_update_worker',
        'analisis_select_simulador','analisis_update_simulador'],
  'analisis: el autor no la inserta (la corrida v1 la crea crear_reporte) ni la lee');
select policies_are('public', 'clasificaciones',
  array['clasificaciones_select_backoffice','clasificaciones_select_worker','clasificaciones_select_api',
        'clasificaciones_insert_worker','clasificaciones_select_simulador','clasificaciones_insert_simulador'],
  'clasificaciones: sin lectura del autor');
-- E1.1: la fila del mapa forense queda fuera de la lectura del autor
select policies_are('public', 'evidencias',
  array['evidencias_select_propio','evidencias_select_backoffice','evidencias_select_worker',
        'evidencias_select_api','evidencias_insert_worker',
        'evidencias_update_worker','evidencias_select_simulador','evidencias_insert_simulador'],
  'evidencias: politicas por audiencia, simulador incluido');
select ok(coalesce(
  (select qual like '%mapa_forense%' from pg_policies
    where schemaname = 'public' and tablename = 'evidencias' and policyname = 'evidencias_select_propio'), false),
  'evidencias_select_propio excluye el mapa forense');
select policies_are('antifraude', 'scores',
  array['scores_select_backoffice','scores_select_worker','scores_select_api','scores_insert_worker',
        'scores_select_simulador','scores_insert_simulador'],
  'antifraude.scores: backoffice, worker, api y simulador leen; worker y simulador insertan; nadie actualiza');

-- E11: las politicas del simulador, por nombre, y sus limites
select is(
  array(select n from unnest(array[
          'reportes_select_simulador','evidencias_select_simulador','analisis_select_simulador',
          'analisis_etapas_select_simulador','clasificaciones_select_simulador',
          'senales_antifraude_select_simulador','scores_evidencia_select_simulador','scores_select_simulador',
          'contexto_reporte_select_simulador','evaluaciones_corridas_select_simulador',
          'evaluacion_resultados_select_simulador',
          'analisis_etapas_insert_simulador','senales_antifraude_insert_simulador',
          'scores_evidencia_insert_simulador','scores_insert_simulador','clasificaciones_insert_simulador',
          'contexto_reporte_insert_simulador','evidencias_insert_simulador','auditoria_log_insert_simulador',
          'analisis_update_simulador','analisis_etapas_update_simulador','reportes_update_simulador']) as n
         where n not in (select policyname::text from pg_policies
                          where schemaname in ('public','antifraude') and 'qtpillo_simulador' = any(roles))
         order by 1),
  array[]::text[],
  'el simulador tiene sus politicas de lectura, insercion y actualizacion del pipeline');
select is(
  (select count(*)::int from pg_policies
    where schemaname in ('public','antifraude') and 'qtpillo_simulador' = any(roles)
      and cmd = 'UPDATE' and tablename not in ('analisis','analisis_etapas','reportes')), 0,
  'el simulador solo actualiza analisis, analisis_etapas y reportes');
select is(
  (select count(*)::int from pg_policies
    where schemaname in ('public','antifraude') and 'qtpillo_simulador' = any(roles)
      and cmd = 'INSERT'
      and tablename not in ('analisis_etapas','senales_antifraude','scores_evidencia','scores',
                            'clasificaciones','contexto_reporte','evidencias','auditoria_log')), 0,
  'y solo inserta resultados del pipeline, derivadas y auditoria');
select is(
  (select count(*)::int from pg_policies
    where schemaname in ('public','antifraude') and 'qtpillo_simulador' = any(roles)
      and (cmd in ('DELETE','ALL')
           or tablename in ('decisiones','sellos_tiempo','clientes_integracion','configuraciones',
                            'custodia_eventos'))), 0,
  'y ninguna politica le abre borrados, decisiones, sellos, clientes, configuraciones ni la cadena');
select policies_are('public', 'custodia_eventos',
  array['custodia_eventos_select_propio','custodia_eventos_select_backoffice',
        'custodia_eventos_select_worker','custodia_eventos_select_api'],
  'custodia_eventos: solo lectura; la escriben los triggers y emitir_custodia(), sin UPDATE ni DELETE para nadie');
-- E5 (sdd/reto1-mcp-dominio/spec): qtpillo_api lee el dataset solo para las vistas de metricas.
select policies_are('public', 'dataset_muestras',
  array['dataset_muestras_select_backoffice','dataset_muestras_select_worker','dataset_muestras_select_api',
        'dataset_muestras_insert_admin','dataset_muestras_insert_worker',
        'dataset_muestras_update_admin','dataset_muestras_update_worker','dataset_muestras_delete_admin'],
  'dataset_muestras: lectura de backoffice, worker y qtpillo_api (solo muestras vinculadas); escritura de administracion y worker');
select policies_are('public', 'configuraciones',
  array['configuraciones_select_backoffice','configuraciones_select_worker'],
  'configuraciones: lectura de validacion y worker; la escritura solo por publicar_configuracion()');

-- Sin DELETE en el nucleo, para ningun rol.
select is(
  (select count(*)::int from pg_policies
    where schemaname in ('public','antifraude') and cmd = 'DELETE'), 1,
  'existe UNA sola politica DELETE en todo el modelo');
select is(
  (select tablename from pg_policies where schemaname in ('public','antifraude') and cmd = 'DELETE'),
  'dataset_muestras',
  'y es la de dataset_muestras: material de evaluacion, no expediente');
select is(
  (select count(*)::int from pg_policies
    where schemaname = 'public' and tablename = 'decisiones' and 'qtpillo_worker' = any(roles)), 0,
  'el rol del worker NO tiene ninguna politica sobre decisiones');
select is(
  (select count(*)::int from pg_policies
    where schemaname in ('public','antifraude') and 'qtpillo_api' = any(roles)
      and cmd <> 'SELECT' and not (tablename = 'auditoria_log' and cmd = 'INSERT')), 0,
  'qtpillo_api solo tiene politicas SELECT (mas el INSERT de auditoria_log)');
select is(
  (select count(*)::int from pg_policies
    where schemaname = 'antifraude' and tablename in ('scores','scores_evidencia','senales_antifraude')
      and cmd in ('UPDATE','DELETE')), 0,
  'los resultados del motor son append-only: sin UPDATE ni DELETE para nadie');

select * from finish();
rollback;

-- =============================================================================
-- QTPillo · test 76 · metricas de operacion, cifras publicas y medicion de uso · valida lote 99
-- Garantia: metricas_operacion y metricas_uso son solo de validacion y administracion
-- (42501 metricas_no_autorizadas para el ciudadano; sin EXECUTE para anon ni para los roles
-- de conexion) y rechazan con P0001 un origen nulo, un rango nulo, invertido o de mas de
-- 366 dias y una ciudad que no es un codigo DANE; el origen de un reporte es el del
-- analisis de su score vigente y los reportes sin score vigente solo cuentan en
-- sin_origen; volumen, embudo, tiempos, cola, bandas, concordancia, mapa horario,
-- plataformas, integridad y custodia salen con dias y horas de Bogota, y un purgado cuenta
-- con el estado que tenia al purgarse; las cifras publicas cuentan solo reportes reales con
-- score vigente, suprimen toda cifra con n < k (k = greatest(5, k_minimo)) y aplican la
-- supresion complementaria; la instantanea la escribe solo el propietario, se conservan 48
-- y la leen anon y authenticated; registrar_eventos_uso solo lo ejecuta anon sin sesion,
-- valida el contrato y la coherencia por tipo, fija recibido_en y descarta sin error por
-- los topes diario y por visita; eventos_uso y la tabla de instantaneas no tienen
-- politicas ni privilegios de cliente; la retencion borra lo que supera 90 dias; y los dos
-- jobs estan programados.
-- En el arnes pg_jsonschema es un stub: el rechazo del CHECK y la validacion de las salidas
-- con pg_jsonschema real se omiten con skip y corren en Supabase; el export de contratos
-- valida en Python cada instantanea que queda en la tabla.
-- =============================================================================
begin;
-- Preparacion exclusiva de pruebas: postgres alojado no es superusuario.
-- Membresia y acceso a pgTAP se revierten con el ROLLBACK final.
grant qtpillo_worker, qtpillo_api to postgres;
grant usage on schema extensions to qtpillo_worker, qtpillo_api;
do $$
begin
  if exists (select 1 from pg_roles where rolname = 'qtpillo_simulador') then
    execute 'grant qtpillo_simulador to postgres';
  end if;
end
$$;
select plan(244);

-- Configuracion de prueba, revertida al final: limite de ingesta holgado y k_minimo 1
-- (k efectivo = greatest(5, 1) = 5).
update public.configuraciones set vigente_hasta = now()
 where clave in ('limites_ingesta', 'mapa_calor') and vigente_hasta is null;
insert into public.configuraciones (clave, version, valor, descripcion)
select 'limites_ingesta', max(version) + 1,
       '{"version":1,"ventana_minutos":60,"max_por_autor":1000,"max_por_dispositivo":1000}',
       'limite de prueba 76'
  from public.configuraciones where clave = 'limites_ingesta';
insert into public.configuraciones (clave, version, valor, descripcion)
select 'mapa_calor', max(version) + 1, '{"version":1,"k_minimo":1}', 'k de prueba 76'
  from public.configuraciones where clave = 'mapa_calor';

-- 1 autor (ciudadano) · 2 validador · 3 administrador
insert into auth.users (instance_id, id, aud, role, email, created_at, updated_at)
select '00000000-0000-0000-0000-000000000000', ('76000000-0000-4000-8000-00000000000' || n)::uuid,
       'authenticated', 'authenticated', 'u' || n || '@t76.test', now(), now()
  from generate_series(1, 3) as n
on conflict (id) do nothing;
update public.perfiles set rol = 'validador'     where id = '76000000-0000-4000-8000-000000000002';
update public.perfiles set rol = 'administrador' where id = '76000000-0000-4000-8000-000000000003';

-- Dos ciudades de prueba (codigos DANE que no existen) inactivas: la geocerca no las asigna.
insert into public.ciudades (codigo_dane, nombre, departamento, centro, activa)
values ('98001', 'Ciudad de prueba 76', 'Prueba',
        extensions.st_setsrid(extensions.st_makepoint(-75.58, 6.24), 4326)::extensions.geography, false),
       ('98002', 'Otra ciudad de prueba 76', 'Prueba',
        extensions.st_setsrid(extensions.st_makepoint(-75.60, 6.26), 4326)::extensions.geography, false)
on conflict (codigo_dane) do nothing;

create temp table t76 (clave text primary key, valor text);

-- como(rol, sub, sql) ejecuta sql con ese rol y esos claims; devuelve el texto o 'ERROR <sqlstate>: <mensaje>'.
create function pg_temp.como(p_rol text, p_sub text, p_sql text) returns text
language plpgsql as $f$
declare v text;
begin
  if to_regrole(p_rol) is null then
    return 'ERROR rol_inexistente: ' || p_rol;
  end if;
  begin
    perform set_config('request.jwt.claims',
      case when p_sub is null then '' else json_build_object('sub', p_sub, 'role', 'authenticated')::text end, true);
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
-- j(clave) lee un resultado guardado como jsonb (null si fue un error).
create function pg_temp.j(p_clave text) returns jsonb
language plpgsql as $f$
declare v text;
begin
  select t.valor into v from t76 t where t.clave = p_clave;
  return v::jsonb;
exception when others then
  return null;
end $f$;
-- Metadatos de captura validos (metadatos_captura.v1) con la plataforma dada.
create function pg_temp.meta(p_via text, p_plataforma text) returns jsonb
language sql immutable as $f$
  select case p_via
    when 'camara' then jsonb_build_object('version', 1, 'via', 'camara',
      'dispositivo', case when p_plataforma is null then '{}'::jsonb
                          else jsonb_build_object('plataforma', p_plataforma) end,
      'camara', jsonb_build_object('ancho_px', 1920, 'alto_px', 1440),
      'exif_escrito', jsonb_build_object('gps', true),
      'campos', jsonb_build_object('capturado_en', 'camara', 'ubicacion', 'gps_dispositivo'),
      'campos_completados', '[]'::jsonb)
    else jsonb_build_object('version', 1, 'via', 'galeria',
      'dispositivo', jsonb_build_object('plataforma', p_plataforma),
      'archivo', jsonb_build_object('mime_origen', 'image/jpeg', 'exif_presente', true, 'convertido', false),
      'exif_escrito', jsonb_build_object('gps', true),
      'campos', jsonb_build_object('capturado_en', 'exif_archivo', 'ubicacion', 'exif_archivo'),
      'campos_completados', '[]'::jsonb) end
$f$;
-- reporte(id, ciudad, recibido, origen, metadatos, capturado) inserta como postgres y fija
-- recibido_en, capturado_en y ciudad_id de la prueba.
create function pg_temp.reporte(
  p_id uuid, p_ciudad text, p_recibido timestamptz,
  p_origen public.origen_captura default 'desconocido', p_meta jsonb default null,
  p_capturado timestamptz default null)
returns void language plpgsql as $f$
begin
  insert into public.reportes (id, autor_id, ubicacion, aviso_legal_id, consentimiento_hash,
                               origen_captura, metadatos_captura)
  values (p_id, '76000000-0000-4000-8000-000000000001',
          extensions.st_setsrid(extensions.st_makepoint(-75.5812, 6.2442), 4326)::extensions.geography,
          (select id from public.avisos_legales where vigente_hasta is null),
          (select sha256 from public.avisos_legales where vigente_hasta is null),
          p_origen, p_meta);
  update public.reportes
     set recibido_en = p_recibido, capturado_en = p_capturado, ciudad_id = p_ciudad
   where id = p_id;
end $f$;
-- Proyeccion de las mediciones persistidas en score_card.v3 (la de la prueba 16).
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
-- puntuar(reporte, puntaje, real) completa una corrida con score uniforme: evidencia,
-- analisis (origen real o simulado), senales, score por evidencia y score oficial. La banda
-- la fija el perfil: 95 acepta, 55 revisa y 5 descarta con los umbrales sembrados.
create function pg_temp.puntuar(p_reporte uuid, p_puntaje numeric, p_real boolean) returns uuid
language plpgsql as $f$
declare
  v_ana       uuid;
  v_perfil    uuid;
  v_bajo      numeric;
  v_alto      numeric;
  v_banda     public.decision_umbral;
  v_plagio    numeric;
  v_evidencia uuid := gen_random_uuid();
  v_sha       text := encode(extensions.digest(v_evidencia::text, 'sha256'), 'hex');
begin
  insert into public.evidencias (id, reporte_id, tipo, orden, bucket, ruta_storage, mime,
                                 tamano_bytes, sha256_servidor, hash_cliente)
  values (v_evidencia, p_reporte, 'original', 1, 'evidencias-originales',
          '76000000-0000-4000-8000-000000000001/' || p_reporte::text || '/' || v_evidencia::text || '.jpg',
          'image/jpeg', 500000, v_sha, v_sha);
  insert into public.analisis (reporte_id, version, origen_dato)
  values (p_reporte, 1, case when p_real then 'real' else 'simulado' end::public.origen_dato)
  returning id into v_ana;
  update public.analisis set estado = 'en_proceso', worker_id = 'w-test-76' where id = v_ana;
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
  v_banda  := antifraude.banda_score(p_puntaje, v_bajo, v_alto);
  v_plagio := round((100 - p_puntaje) / 100, 4);
  insert into antifraude.scores_evidencia
    (analisis_id, evidencia_id, score_bruto, score, decision_umbral, probabilidad_plagio,
     senales_evaluadas, confianza_media)
  values (v_ana, v_evidencia, p_puntaje, p_puntaje, v_banda, v_plagio, 6, 0.930);
  insert into antifraude.scores
    (analisis_id, reporte_id, perfil_ejecucion_id, score_bruto, score, umbral_bajo, umbral_alto,
     decision_umbral, revision_sugerida, evidencia_determinante_id, probabilidad_plagio,
     agregacion, score_card)
  values (v_ana, p_reporte, v_perfil, p_puntaje, p_puntaje, v_bajo, v_alto, v_banda, false,
          v_evidencia, v_plagio,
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
  update public.analisis set estado = 'completado' where id = v_ana;
  return v_ana;
end $f$;
-- propuesta(reporte, codigo): clasificacion del VLM sobre la corrida del score vigente.
create function pg_temp.propuesta(p_reporte uuid, p_codigo text) returns uuid
language sql as $f$
  insert into public.clasificaciones (analisis_id, reporte_id, fuente, codigo_infraccion, confianza,
                                      razonamiento, esquema_valido, modelo_id, prompt_version)
  select s.analisis_id, p_reporte, 'vlm', p_codigo, 0.9, 'razonamiento sintetico de la prueba 76', true,
         (select m.id from public.modelos_ia m where m.clave = 'vlm-claude-haiku-4-5'), 'v1'
    from public.reportes r
    join antifraude.scores s on s.id = r.score_vigente_id
   where r.id = p_reporte
  returning id;
$f$;
-- decidir(reporte, accion, codigo, propuesta) registra la decision del validador 2.
create function pg_temp.decidir(p_reporte uuid, p_accion public.accion_decision,
                                p_codigo text default null, p_propuesta uuid default null)
returns void language sql as $f$
  insert into public.decisiones (reporte_id, validador_id, accion, score_id, clasificacion_ia_id,
                                 codigo_confirmado, categoria_motivo, motivo)
  values (p_reporte, '76000000-0000-4000-8000-000000000002', p_accion,
          (select r.score_vigente_id from public.reportes r where r.id = p_reporte),
          p_propuesta, p_codigo,
          case when p_accion in ('rechazar', 'devolver') then 'evidencia_insuficiente'::public.categoria_motivo end,
          'Decision sintetica de la prueba 76.');
$f$;
-- Lote eventos_uso.v1 de una visita con contexto fijo, y su envio como anon sin sesion.
create function pg_temp.lote(p_visita text, p_eventos jsonb) returns jsonb
language sql immutable as $f$
  select jsonb_build_object('version', 1, 'visita_id', p_visita, 'cliente_version', 'qtpillo-pwa/1.4.0',
    'contexto', '{"superficie":"portal","plataforma":"android","modo":"app","pantalla":"movil"}'::jsonb,
    'eventos', p_eventos)
$f$;
create function pg_temp.enviar(p_lote jsonb) returns text
language sql as $f$
  select pg_temp.como('anon', null, format('select public.registrar_eventos_uso(%L::jsonb)::text', p_lote::text))
$f$;
-- enviar_json: la respuesta como jsonb; un error queda como {"error": ...} para que la prueba lo muestre.
create function pg_temp.enviar_json(p_lote jsonb) returns jsonb
language plpgsql as $f$
declare v text := pg_temp.enviar(p_lote);
begin
  return v::jsonb;
exception when others then
  return jsonb_build_object('error', v);
end $f$;
-- Evento de uso insertado como postgres, con recibido_en fijado por la prueba.
create function pg_temp.evento(p_visita uuid, p_recibido timestamptz, p_plataforma text, p_modo text,
                               p_pantalla text, p_tipo text, p_ruta text, p_extra jsonb default '{}')
returns void language sql as $f$
  insert into public.eventos_uso (recibido_en, visita_id, cliente_version, superficie, plataforma, modo,
                                  pantalla, tipo, ruta, ms_desde_carga, paso, codigo, metrica, valor,
                                  preferencia, resultado)
  values (p_recibido, p_visita, 'qtpillo-pwa/1.4.0', 'portal', p_plataforma, p_modo, p_pantalla, p_tipo,
          p_ruta, 100, p_extra ->> 'paso', p_extra ->> 'codigo', p_extra ->> 'metrica',
          (p_extra ->> 'valor')::double precision, p_extra ->> 'preferencia', p_extra ->> 'resultado');
$f$;

-- =============================================================================
-- 1. Estructura, RLS, privilegios y contrato
-- =============================================================================
select has_table('public', 'estadisticas_publicas_instantaneas', 'existe la tabla de instantaneas publicas');
select has_table('public', 'eventos_uso', 'existe la tabla de eventos de uso');
select columns_are('public', 'eventos_uso',
  array['id', 'recibido_en', 'visita_id', 'cliente_version', 'superficie', 'plataforma', 'modo',
        'pantalla', 'tipo', 'ruta', 'ms_desde_carga', 'paso', 'codigo', 'metrica', 'valor',
        'preferencia', 'resultado'],
  'eventos_uso no tiene IP, User-Agent ni identificadores de reporte, expediente o persona');
select ok((select c.relrowsecurity from pg_class c where c.oid = t::regclass), t || ' tiene RLS')
  from unnest(array['public.estadisticas_publicas_instantaneas', 'public.eventos_uso']) as t;
select is((select count(*)::int from pg_policies
            where schemaname = 'public' and tablename in ('estadisticas_publicas_instantaneas', 'eventos_uso')), 0,
  'ninguna politica: deny-by-default para todo rol sujeto a RLS');
select ok(not has_table_privilege(r, t, 'SELECT, INSERT, UPDATE, DELETE, TRUNCATE'),
  r || ' no tiene privilegios sobre ' || t)
  from unnest(array['public.estadisticas_publicas_instantaneas', 'public.eventos_uso']) as t
 cross join unnest(array['anon', 'authenticated', 'service_role', 'qtpillo_api', 'qtpillo_worker',
                         'qtpillo_simulador']) as r;
select col_default_is('public', 'eventos_uso', 'recibido_en', 'now()',
  'recibido_en lo fija la base');

select is(
  (select replace((regexp_match(pg_get_expr(conbin, conrelid), $re$json_matches_schema\('((?:[^']|'')*)'::json$re$))[1], $q$''$q$, $q$'$q$)::jsonb
     from pg_constraint
    where conrelid = 'public.estadisticas_publicas_instantaneas'::regclass
      and conname = 'estadisticas_publicas_instantaneas_datos_esquema'),
  ('{"$schema":"https://json-schema.org/draft/2020-12/schema","$id":"https://qtpillo.quipux.com/schemas/estadisticas_publicas.v1.json","title":"estadisticas_publicas.v1","description":"Instantánea pública de las cifras del piloto (QTPillo en cifras y datos abiertos de /transparencia, resumen de la portada). La calcula public.calcular_estadisticas_publicas() cada hora (pg_cron) y la guarda en public.estadisticas_publicas_instantaneas.datos, cuyo CHECK es copia literal de este esquema expandido; anon y authenticated leen la última con public.estadisticas_publicas(). Solo cuentan los reportes de origen real, con el origen de metricas_operacion.v1 (el origen_dato del análisis de su score vigente, DA-67): los simulados y los que aún no tienen score vigente no se publican. totales cuenta todos esos reportes y ultimos_30_dias los recibidos en los últimos 30 días, ambos por su estado actual (un reporte purgado por la retención cuenta con el estado que tenía al purgarse). Cada cifra es un objeto {n, suprimido}: con menos de k reportes, o cuando la supresión complementaria la oculta porque restando cifras publicadas se podría deducir una celda suprimida, sale con n null y suprimido true. Toda n publicada está redondeada al múltiplo de 5 más cercano y nunca es menor que 5, así que las cifras de una desagregación no tienen por qué sumar su total. Sin score, banda, umbral, motivo, geografía, hora del día ni identificadores.","type":"object","additionalProperties":false,"required":["version","generado_en","k","totales","ultimos_30_dias","mediana_horas_decision_90d","integridad","por_codigo","por_mes"],"properties":{"version":{"type":"integer","const":1},"generado_en":{"type":"string","minLength":1,"maxLength":40,"format":"date-time"},"k":{"description":"Mínimo de reportes para publicar una cifra: greatest(5, k_minimo) con k_minimo de la configuración mapa_calor (mapa_calor.v1), redondeado hacia arriba a múltiplo de 5 para que el redondeo de las cifras nunca revele un valor exacto.","type":"integer","minimum":5,"maximum":100},"totales":{"description":"recibidos: reportes recibidos; en_proceso: aún sin resultado; decididos_por_persona: con una decisión humana que cerró el reporte; aprobados; rechazados; no_verificables: descartados por el análisis automático (estado descartado). en_proceso, aprobados, rechazados, no_verificables y un resto que nunca se publica (duplicados) reparten recibidos, y la supresión complementaria se aplica sobre ese reparto. decididos_por_persona (aprobados, rechazados y duplicados marcados por una persona) sale suprimida si lo está aprobados o rechazados o si esos duplicados son menos de k.","type":"object","additionalProperties":false,"required":["recibidos","en_proceso","decididos_por_persona","aprobados","rechazados","no_verificables"],"properties":{"recibidos":{"description":"n redondeado al múltiplo de 5 más cercano, de al menos 5, con suprimido false; o n null con suprimido true.","oneOf":[{"type":"object","additionalProperties":false,"required":["n","suprimido"],"properties":{"n":{"type":"integer","minimum":5},"suprimido":{"type":"boolean","const":false}}},{"type":"object","additionalProperties":false,"required":["n","suprimido"],"properties":{"n":{"type":"null"},"suprimido":{"type":"boolean","const":true}}}]},"en_proceso":{"description":"n redondeado al múltiplo de 5 más cercano, de al menos 5, con suprimido false; o n null con suprimido true.","oneOf":[{"type":"object","additionalProperties":false,"required":["n","suprimido"],"properties":{"n":{"type":"integer","minimum":5},"suprimido":{"type":"boolean","const":false}}},{"type":"object","additionalProperties":false,"required":["n","suprimido"],"properties":{"n":{"type":"null"},"suprimido":{"type":"boolean","const":true}}}]},"decididos_por_persona":{"description":"n redondeado al múltiplo de 5 más cercano, de al menos 5, con suprimido false; o n null con suprimido true.","oneOf":[{"type":"object","additionalProperties":false,"required":["n","suprimido"],"properties":{"n":{"type":"integer","minimum":5},"suprimido":{"type":"boolean","const":false}}},{"type":"object","additionalProperties":false,"required":["n","suprimido"],"properties":{"n":{"type":"null"},"suprimido":{"type":"boolean","const":true}}}]},"aprobados":{"description":"n redondeado al múltiplo de 5 más cercano, de al menos 5, con suprimido false; o n null con suprimido true.","oneOf":[{"type":"object","additionalProperties":false,"required":["n","suprimido"],"properties":{"n":{"type":"integer","minimum":5},"suprimido":{"type":"boolean","const":false}}},{"type":"object","additionalProperties":false,"required":["n","suprimido"],"properties":{"n":{"type":"null"},"suprimido":{"type":"boolean","const":true}}}]},"rechazados":{"description":"n redondeado al múltiplo de 5 más cercano, de al menos 5, con suprimido false; o n null con suprimido true.","oneOf":[{"type":"object","additionalProperties":false,"required":["n","suprimido"],"properties":{"n":{"type":"integer","minimum":5},"suprimido":{"type":"boolean","const":false}}},{"type":"object","additionalProperties":false,"required":["n","suprimido"],"properties":{"n":{"type":"null"},"suprimido":{"type":"boolean","const":true}}}]},"no_verificables":{"description":"n redondeado al múltiplo de 5 más cercano, de al menos 5, con suprimido false; o n null con suprimido true.","oneOf":[{"type":"object","additionalProperties":false,"required":["n","suprimido"],"properties":{"n":{"type":"integer","minimum":5},"suprimido":{"type":"boolean","const":false}}},{"type":"object","additionalProperties":false,"required":["n","suprimido"],"properties":{"n":{"type":"null"},"suprimido":{"type":"boolean","const":true}}}]}}},"ultimos_30_dias":{"description":"recibidos: reportes recibidos; en_proceso: aún sin resultado; decididos_por_persona: con una decisión humana que cerró el reporte; aprobados; rechazados; no_verificables: descartados por el análisis automático (estado descartado). en_proceso, aprobados, rechazados, no_verificables y un resto que nunca se publica (duplicados) reparten recibidos, y la supresión complementaria se aplica sobre ese reparto. decididos_por_persona (aprobados, rechazados y duplicados marcados por una persona) sale suprimida si lo está aprobados o rechazados o si esos duplicados son menos de k.","type":"object","additionalProperties":false,"required":["recibidos","en_proceso","decididos_por_persona","aprobados","rechazados","no_verificables"],"properties":{"recibidos":{"description":"n redondeado al múltiplo de 5 más cercano, de al menos 5, con suprimido false; o n null con suprimido true.","oneOf":[{"type":"object","additionalProperties":false,"required":["n","suprimido"],"properties":{"n":{"type":"integer","minimum":5},"suprimido":{"type":"boolean","const":false}}},{"type":"object","additionalProperties":false,"required":["n","suprimido"],"properties":{"n":{"type":"null"},"suprimido":{"type":"boolean","const":true}}}]},"en_proceso":{"description":"n redondeado al múltiplo de 5 más cercano, de al menos 5, con suprimido false; o n null con suprimido true.","oneOf":[{"type":"object","additionalProperties":false,"required":["n","suprimido"],"properties":{"n":{"type":"integer","minimum":5},"suprimido":{"type":"boolean","const":false}}},{"type":"object","additionalProperties":false,"required":["n","suprimido"],"properties":{"n":{"type":"null"},"suprimido":{"type":"boolean","const":true}}}]},"decididos_por_persona":{"description":"n redondeado al múltiplo de 5 más cercano, de al menos 5, con suprimido false; o n null con suprimido true.","oneOf":[{"type":"object","additionalProperties":false,"required":["n","suprimido"],"properties":{"n":{"type":"integer","minimum":5},"suprimido":{"type":"boolean","const":false}}},{"type":"object","additionalProperties":false,"required":["n","suprimido"],"properties":{"n":{"type":"null"},"suprimido":{"type":"boolean","const":true}}}]},"aprobados":{"description":"n redondeado al múltiplo de 5 más cercano, de al menos 5, con suprimido false; o n null con suprimido true.","oneOf":[{"type":"object","additionalProperties":false,"required":["n","suprimido"],"properties":{"n":{"type":"integer","minimum":5},"suprimido":{"type":"boolean","const":false}}},{"type":"object","additionalProperties":false,"required":["n","suprimido"],"properties":{"n":{"type":"null"},"suprimido":{"type":"boolean","const":true}}}]},"rechazados":{"description":"n redondeado al múltiplo de 5 más cercano, de al menos 5, con suprimido false; o n null con suprimido true.","oneOf":[{"type":"object","additionalProperties":false,"required":["n","suprimido"],"properties":{"n":{"type":"integer","minimum":5},"suprimido":{"type":"boolean","const":false}}},{"type":"object","additionalProperties":false,"required":["n","suprimido"],"properties":{"n":{"type":"null"},"suprimido":{"type":"boolean","const":true}}}]},"no_verificables":{"description":"n redondeado al múltiplo de 5 más cercano, de al menos 5, con suprimido false; o n null con suprimido true.","oneOf":[{"type":"object","additionalProperties":false,"required":["n","suprimido"],"properties":{"n":{"type":"integer","minimum":5},"suprimido":{"type":"boolean","const":false}}},{"type":"object","additionalProperties":false,"required":["n","suprimido"],"properties":{"n":{"type":"null"},"suprimido":{"type":"boolean","const":true}}}]}}},"mediana_horas_decision_90d":{"description":"Mediana, en horas, entre la recepción y la primera decisión humana de los reportes decididos por una persona en los últimos 90 días; null cuando fueron menos de k.","anyOf":[{"type":"number","minimum":0},{"type":"null"}]},"integridad":{"description":"Expedientes con la cadena de custodia verificada (verificar_cadena()) y cuántos resultaron íntegros.","type":"object","additionalProperties":false,"required":["expedientes","integros"],"properties":{"expedientes":{"description":"n redondeado al múltiplo de 5 más cercano, de al menos 5, con suprimido false; o n null con suprimido true.","oneOf":[{"type":"object","additionalProperties":false,"required":["n","suprimido"],"properties":{"n":{"type":"integer","minimum":5},"suprimido":{"type":"boolean","const":false}}},{"type":"object","additionalProperties":false,"required":["n","suprimido"],"properties":{"n":{"type":"null"},"suprimido":{"type":"boolean","const":true}}}]},"integros":{"description":"n redondeado al múltiplo de 5 más cercano, de al menos 5, con suprimido false; o n null con suprimido true.","oneOf":[{"type":"object","additionalProperties":false,"required":["n","suprimido"],"properties":{"n":{"type":"integer","minimum":5},"suprimido":{"type":"boolean","const":false}}},{"type":"object","additionalProperties":false,"required":["n","suprimido"],"properties":{"n":{"type":"null"},"suprimido":{"type":"boolean","const":true}}}]}}},"por_codigo":{"description":"Reportes aprobados por código de infracción confirmado (Res. 3027/2010); otros agrupa los códigos fuera de la lista. Sin repetir código.","type":"array","maxItems":6,"items":{"oneOf":[{"type":"object","additionalProperties":false,"required":["codigo","n","suprimido"],"properties":{"codigo":{"type":"string","enum":["C.02","C.03","C.14","C.24","B.03","otros"]},"n":{"type":"integer","minimum":5},"suprimido":{"type":"boolean","const":false}}},{"type":"object","additionalProperties":false,"required":["codigo","n","suprimido"],"properties":{"codigo":{"type":"string","enum":["C.02","C.03","C.14","C.24","B.03","otros"]},"n":{"type":"null"},"suprimido":{"type":"boolean","const":true}}}]}},"por_mes":{"description":"Hasta seis meses calendario de Bogotá, en orden ascendente y sin repetir: reportes recibidos en el mes y cuántos de ellos están aprobados.","type":"array","maxItems":6,"items":{"type":"object","additionalProperties":false,"required":["mes","recibidos","aprobados"],"properties":{"mes":{"type":"string","minLength":7,"maxLength":7,"pattern":"^[0-9]{4}-(0[1-9]|1[0-2])$"},"recibidos":{"description":"n redondeado al múltiplo de 5 más cercano, de al menos 5, con suprimido false; o n null con suprimido true.","oneOf":[{"type":"object","additionalProperties":false,"required":["n","suprimido"],"properties":{"n":{"type":"integer","minimum":5},"suprimido":{"type":"boolean","const":false}}},{"type":"object","additionalProperties":false,"required":["n","suprimido"],"properties":{"n":{"type":"null"},"suprimido":{"type":"boolean","const":true}}}]},"aprobados":{"description":"n redondeado al múltiplo de 5 más cercano, de al menos 5, con suprimido false; o n null con suprimido true.","oneOf":[{"type":"object","additionalProperties":false,"required":["n","suprimido"],"properties":{"n":{"type":"integer","minimum":5},"suprimido":{"type":"boolean","const":false}}},{"type":"object","additionalProperties":false,"required":["n","suprimido"],"properties":{"n":{"type":"null"},"suprimido":{"type":"boolean","const":true}}}]}}}}},"$defs":{"cifra":{"description":"n redondeado al múltiplo de 5 más cercano, de al menos 5, con suprimido false; o n null con suprimido true.","oneOf":[{"type":"object","additionalProperties":false,"required":["n","suprimido"],"properties":{"n":{"type":"integer","minimum":5},"suprimido":{"type":"boolean","const":false}}},{"type":"object","additionalProperties":false,"required":["n","suprimido"],"properties":{"n":{"type":"null"},"suprimido":{"type":"boolean","const":true}}}]},"cifras_periodo":{"description":"recibidos: reportes recibidos; en_proceso: aún sin resultado; decididos_por_persona: con una decisión humana que cerró el reporte; aprobados; rechazados; no_verificables: descartados por el análisis automático (estado descartado). en_proceso, aprobados, rechazados, no_verificables y un resto que nunca se publica (duplicados) reparten recibidos, y la supresión complementaria se aplica sobre ese reparto. decididos_por_persona (aprobados, rechazados y duplicados marcados por una persona) sale suprimida si lo está aprobados o rechazados o si esos duplicados son menos de k.","type":"object","additionalProperties":false,"required":["recibidos","en_proceso","decididos_por_persona","aprobados","rechazados","no_verificables"],"properties":{"recibidos":{"description":"n redondeado al múltiplo de 5 más cercano, de al menos 5, con suprimido false; o n null con suprimido true.","oneOf":[{"type":"object","additionalProperties":false,"required":["n","suprimido"],"properties":{"n":{"type":"integer","minimum":5},"suprimido":{"type":"boolean","const":false}}},{"type":"object","additionalProperties":false,"required":["n","suprimido"],"properties":{"n":{"type":"null"},"suprimido":{"type":"boolean","const":true}}}]},"en_proceso":{"description":"n redondeado al múltiplo de 5 más cercano, de al menos 5, con suprimido false; o n null con suprimido true.","oneOf":[{"type":"object","additionalProperties":false,"required":["n","suprimido"],"properties":{"n":{"type":"integer","minimum":5},"suprimido":{"type":"boolean","const":false}}},{"type":"object","additionalProperties":false,"required":["n","suprimido"],"properties":{"n":{"type":"null"},"suprimido":{"type":"boolean","const":true}}}]},"decididos_por_persona":{"description":"n redondeado al múltiplo de 5 más cercano, de al menos 5, con suprimido false; o n null con suprimido true.","oneOf":[{"type":"object","additionalProperties":false,"required":["n","suprimido"],"properties":{"n":{"type":"integer","minimum":5},"suprimido":{"type":"boolean","const":false}}},{"type":"object","additionalProperties":false,"required":["n","suprimido"],"properties":{"n":{"type":"null"},"suprimido":{"type":"boolean","const":true}}}]},"aprobados":{"description":"n redondeado al múltiplo de 5 más cercano, de al menos 5, con suprimido false; o n null con suprimido true.","oneOf":[{"type":"object","additionalProperties":false,"required":["n","suprimido"],"properties":{"n":{"type":"integer","minimum":5},"suprimido":{"type":"boolean","const":false}}},{"type":"object","additionalProperties":false,"required":["n","suprimido"],"properties":{"n":{"type":"null"},"suprimido":{"type":"boolean","const":true}}}]},"rechazados":{"description":"n redondeado al múltiplo de 5 más cercano, de al menos 5, con suprimido false; o n null con suprimido true.","oneOf":[{"type":"object","additionalProperties":false,"required":["n","suprimido"],"properties":{"n":{"type":"integer","minimum":5},"suprimido":{"type":"boolean","const":false}}},{"type":"object","additionalProperties":false,"required":["n","suprimido"],"properties":{"n":{"type":"null"},"suprimido":{"type":"boolean","const":true}}}]},"no_verificables":{"description":"n redondeado al múltiplo de 5 más cercano, de al menos 5, con suprimido false; o n null con suprimido true.","oneOf":[{"type":"object","additionalProperties":false,"required":["n","suprimido"],"properties":{"n":{"type":"integer","minimum":5},"suprimido":{"type":"boolean","const":false}}},{"type":"object","additionalProperties":false,"required":["n","suprimido"],"properties":{"n":{"type":"null"},"suprimido":{"type":"boolean","const":true}}}]}}},"fila_codigo":{"oneOf":[{"type":"object","additionalProperties":false,"required":["codigo","n","suprimido"],"properties":{"codigo":{"type":"string","enum":["C.02","C.03","C.14","C.24","B.03","otros"]},"n":{"type":"integer","minimum":5},"suprimido":{"type":"boolean","const":false}}},{"type":"object","additionalProperties":false,"required":["codigo","n","suprimido"],"properties":{"codigo":{"type":"string","enum":["C.02","C.03","C.14","C.24","B.03","otros"]},"n":{"type":"null"},"suprimido":{"type":"boolean","const":true}}}]},"fila_mes":{"type":"object","additionalProperties":false,"required":["mes","recibidos","aprobados"],"properties":{"mes":{"type":"string","minLength":7,"maxLength":7,"pattern":"^[0-9]{4}-(0[1-9]|1[0-2])$"},"recibidos":{"description":"n redondeado al múltiplo de 5 más cercano, de al menos 5, con suprimido false; o n null con suprimido true.","oneOf":[{"type":"object","additionalProperties":false,"required":["n","suprimido"],"properties":{"n":{"type":"integer","minimum":5},"suprimido":{"type":"boolean","const":false}}},{"type":"object","additionalProperties":false,"required":["n","suprimido"],"properties":{"n":{"type":"null"},"suprimido":{"type":"boolean","const":true}}}]},"aprobados":{"description":"n redondeado al múltiplo de 5 más cercano, de al menos 5, con suprimido false; o n null con suprimido true.","oneOf":[{"type":"object","additionalProperties":false,"required":["n","suprimido"],"properties":{"n":{"type":"integer","minimum":5},"suprimido":{"type":"boolean","const":false}}},{"type":"object","additionalProperties":false,"required":["n","suprimido"],"properties":{"n":{"type":"null"},"suprimido":{"type":"boolean","const":true}}}]}}}}}'::json)::jsonb,
  'estadisticas_publicas_instantaneas_datos_esquema: copia literal exacta de estadisticas_publicas.v1');
select case when current_setting('qtpillo.harness', true) = 'true'
  then skip('pg_jsonschema no disponible en arnes; lo comprueba Supabase', 1)
  else throws_ok(
    $$insert into public.estadisticas_publicas_instantaneas (datos) values ('{"version":1,"k":3}')$$,
    '23514', null, 'el CHECK rechaza una instantanea fuera de estadisticas_publicas.v1') end;

select is(
  (select array_agg(p.proname || ':' || p.prosecdef::text || ':' || p.provolatile::text order by p.proname)
     from pg_proc p join pg_namespace n on n.oid = p.pronamespace
    where n.nspname = 'public'
      and p.proname in ('metricas_operacion', 'metricas_uso', 'registrar_eventos_uso', 'estadisticas_publicas',
                        'calcular_estadisticas_publicas', 'estadisticas_suprimir', 'estadisticas_proteger_periodo',
                        'estadisticas_proteger_meses', 'estadisticas_cifra', 'retencion_eventos_uso')),
  array['calcular_estadisticas_publicas:false:v', 'estadisticas_cifra:false:i',
        'estadisticas_proteger_meses:false:i', 'estadisticas_proteger_periodo:false:i',
        'estadisticas_publicas:true:s', 'estadisticas_suprimir:false:i', 'metricas_operacion:true:s',
        'metricas_uso:true:s', 'registrar_eventos_uso:true:v', 'retencion_eventos_uso:false:v'],
  'SECURITY DEFINER solo en las cuatro puertas con guarda o publicas; una firma por funcion');
select ok(
  (select bool_and(array_to_string(p.proconfig, ',') like '%search_path=""%')
     from pg_proc p join pg_namespace n on n.oid = p.pronamespace
    where n.nspname = 'public'
      and p.proname in ('metricas_operacion', 'metricas_uso', 'registrar_eventos_uso', 'estadisticas_publicas',
                        'calcular_estadisticas_publicas', 'estadisticas_suprimir', 'estadisticas_proteger_periodo',
                        'estadisticas_proteger_meses', 'estadisticas_cifra', 'retencion_eventos_uso')),
  'las diez funciones fijan search_path vacio');
select is(
  (select coalesce(array_agg(r order by r), '{}')
     from unnest(array['anon', 'authenticated', 'service_role', 'qtpillo_api', 'qtpillo_worker',
                       'qtpillo_simulador']) as r
    where has_function_privilege(r, f, 'EXECUTE')),
  e, 'EXECUTE de ' || f)
  from (values
    ('public.estadisticas_publicas()', array['anon', 'authenticated']),
    ('public.registrar_eventos_uso(jsonb)', array['anon']),
    ('public.metricas_operacion(public.origen_dato,date,date,text)', array['authenticated']),
    ('public.metricas_uso(date,date)', array['authenticated']),
    ('public.calcular_estadisticas_publicas()', '{}'::text[]),
    ('public.retencion_eventos_uso()', '{}'::text[]),
    ('public.estadisticas_suprimir(bigint[],integer,boolean,boolean[],boolean[],integer[])', '{}'::text[]),
    ('public.estadisticas_proteger_periodo(bigint[],integer)', '{}'::text[]),
    ('public.estadisticas_proteger_meses(bigint[],bigint[],integer,boolean,boolean)', '{}'::text[]),
    ('public.estadisticas_cifra(bigint,boolean)', '{}'::text[])) as v(f, e);

select is((select schedule from cron.job where jobname = 'estadisticas_publicas_refrescar'), '7 * * * *',
  'job estadisticas_publicas_refrescar cada hora, al minuto 7');
select ok((select command like '%public.calcular_estadisticas_publicas()%' from cron.job
            where jobname = 'estadisticas_publicas_refrescar'),
  'que llama a calcular_estadisticas_publicas()');
select is((select schedule from cron.job where jobname = 'retencion_eventos_uso'), '45 3 * * *',
  'job retencion_eventos_uso diario a las 03:45 (UTC, como el resto de jobs)');
select ok((select command like '%public.retencion_eventos_uso()%' from cron.job where jobname = 'retencion_eventos_uso'),
  'que llama a retencion_eventos_uso()');
select is((select count(*)::int from cron.job
            where jobname in ('estadisticas_publicas_refrescar', 'retencion_eventos_uso')), 2,
  'un solo job por nombre: la migracion desprograma antes de programar');
select ok(public.estadisticas_publicas() is not null,
  'la migracion deja una instantanea: estadisticas_publicas() nunca responde vacio');

-- Acceso directo a las tablas: denegado por privilegio (42501), antes de la RLS.
select matches(pg_temp.como(r, s, $$select count(*)::text from public.eventos_uso$$), '^ERROR 42501',
  r || coalesce(' (' || s || ')', '') || ' no lee eventos_uso')
  from (values ('anon', null), ('authenticated', '76000000-0000-4000-8000-000000000003'),
               ('qtpillo_worker', null), ('qtpillo_api', null)) as v(r, s);
select matches(pg_temp.como('anon', null,
  $$insert into public.eventos_uso (visita_id, cliente_version, superficie, plataforma, modo, pantalla, tipo, ruta, ms_desde_carga)
    values ('76000000-0000-4000-8000-0000000000e0', 'qtpillo-pwa/1.4.0', 'portal', 'android', 'app', 'movil', 'vista', '/', 1)
    returning id::text$$), '^ERROR 42501', 'anon no inserta eventos directamente: solo por registrar_eventos_uso');
select matches(pg_temp.como(r, s, $$select count(*)::text from public.estadisticas_publicas_instantaneas$$), '^ERROR 42501',
  r || coalesce(' (' || s || ')', '') || ' no lee la tabla de instantaneas')
  from (values ('anon', null), ('authenticated', '76000000-0000-4000-8000-000000000003'),
               ('qtpillo_worker', null), ('qtpillo_api', null)) as v(r, s);

-- =============================================================================
-- 2. metricas_operacion: fixtures en la semana del lunes 6 de enero de 2025, ciudad 98001
-- =============================================================================
-- a001 aprobado C.02 (IA C.02)       lunes 08:15, Android por camara, capturado 10 s antes
-- a002 aprobado C.14 (IA C.02)       lunes 08:40, iOS por galeria, capturado 30 s antes
-- a003 aprobado C.03 (sin IA)        martes 23:30 de Bogota (miercoles en UTC), Windows,
--                                    capturado 20 s DESPUES (reloj adelantado: no cuenta)
-- a004 rechazado                     jueves 12:00, sin metadatos
-- a005 en_revision sin decision      domingo 23:59 de Bogota, KaiOS por camara
-- a006 descartado                    viernes 10:00, camara sin plataforma declarada
-- a007 devuelto (corrida 2 pendiente) sabado 09:00
-- a012 descartado y luego purgado    viernes 15:00
-- a008 simulado aprobado C.02        miercoles 10:00
-- a009 sin score vigente             miercoles 11:00
-- a010 real, lunes 13 00:00 de Bogota: fuera del rango
-- a011 real, jueves 13:00, en la ciudad 98002
select pg_temp.reporte('76000000-0000-4000-8000-00000000a001', '98001', timestamptz '2025-01-06 08:15:00-05',
                       'live', pg_temp.meta('camara', 'Android'), timestamptz '2025-01-06 08:14:50-05');
select pg_temp.reporte('76000000-0000-4000-8000-00000000a002', '98001', timestamptz '2025-01-06 08:40:00-05',
                       'galeria', pg_temp.meta('galeria', 'iOS'), timestamptz '2025-01-06 08:39:30-05');
select pg_temp.reporte('76000000-0000-4000-8000-00000000a003', '98001', timestamptz '2025-01-07 23:30:00-05',
                       'live', pg_temp.meta('camara', 'Windows'), timestamptz '2025-01-07 23:30:20-05');
select pg_temp.reporte('76000000-0000-4000-8000-00000000a004', '98001', timestamptz '2025-01-09 12:00:00-05');
select pg_temp.reporte('76000000-0000-4000-8000-00000000a005', '98001', timestamptz '2025-01-12 23:59:00-05',
                       'live', pg_temp.meta('camara', 'KaiOS'));
select pg_temp.reporte('76000000-0000-4000-8000-00000000a006', '98001', timestamptz '2025-01-10 10:00:00-05',
                       'live', pg_temp.meta('camara', null));
select pg_temp.reporte('76000000-0000-4000-8000-00000000a007', '98001', timestamptz '2025-01-11 09:00:00-05');
select pg_temp.reporte('76000000-0000-4000-8000-00000000a012', '98001', timestamptz '2025-01-10 15:00:00-05');
select pg_temp.reporte('76000000-0000-4000-8000-00000000a008', '98001', timestamptz '2025-01-08 10:00:00-05');
select pg_temp.reporte('76000000-0000-4000-8000-00000000a009', '98001', timestamptz '2025-01-08 11:00:00-05');
select pg_temp.reporte('76000000-0000-4000-8000-00000000a010', '98001', timestamptz '2025-01-13 00:00:00-05');
select pg_temp.reporte('76000000-0000-4000-8000-00000000a011', '98002', timestamptz '2025-01-09 13:00:00-05');

select pg_temp.puntuar(('76000000-0000-4000-8000-00000000' || v.id)::uuid, v.puntaje, v.es_real)
  from (values ('a001', 95, true), ('a002', 95, true), ('a003', 55, true), ('a004', 55, true),
               ('a005', 95, true), ('a006', 5, true), ('a007', 55, true), ('a012', 5, true),
               ('a008', 95, false), ('a010', 95, true), ('a011', 95, true)) as v(id, puntaje, es_real);

select pg_temp.decidir('76000000-0000-4000-8000-00000000a001', 'aprobar', 'C.02',
                       pg_temp.propuesta('76000000-0000-4000-8000-00000000a001', 'C.02'));
select pg_temp.decidir('76000000-0000-4000-8000-00000000a002', 'aprobar', 'C.14',
                       pg_temp.propuesta('76000000-0000-4000-8000-00000000a002', 'C.02'));
select pg_temp.decidir('76000000-0000-4000-8000-00000000a003', 'aprobar', 'C.03');
select pg_temp.decidir('76000000-0000-4000-8000-00000000a004', 'rechazar');
select pg_temp.decidir('76000000-0000-4000-8000-00000000a007', 'devolver');
select pg_temp.decidir('76000000-0000-4000-8000-00000000a008', 'aprobar', 'C.02');
update public.reportes set estado = 'purgado', purgado_en = now()
 where id = '76000000-0000-4000-8000-00000000a012';

insert into public.sellos_tiempo (objetivo_tipo, objetivo_id, hash_sellado, proveedor, estado)
values ('expediente', '76000000-0000-4000-8000-00000000a001', repeat('a1', 32), 'opentimestamps', 'pendiente'),
       ('evidencia', (select e.id from public.evidencias e where e.reporte_id = '76000000-0000-4000-8000-00000000a002'),
        repeat('a2', 32), 'opentimestamps', 'confirmado'),
       ('expediente', '76000000-0000-4000-8000-00000000a003', repeat('a3', 32), 'opentimestamps', 'fallido'),
       ('expediente', '76000000-0000-4000-8000-00000000a008', repeat('a8', 32), 'opentimestamps', 'pendiente');

select is(
  (select string_agg(right(id::text, 4) || ':' || estado::text, ',' order by id)
     from public.reportes where id::text like '76000000-0000-4000-8000-00000000a0%'),
  'a001:aprobado,a002:aprobado,a003:aprobado,a004:rechazado,a005:en_revision,a006:descartado,a007:devuelto,a008:aprobado,a009:recibido,a010:en_revision,a011:en_revision,a012:purgado',
  'fixture: estados de los doce reportes de la semana');

insert into t76 (clave, valor) values
  ('op_real', pg_temp.como('authenticated', '76000000-0000-4000-8000-000000000002',
     $$select public.metricas_operacion('real', date '2025-01-06', date '2025-01-12', '98001')::text$$)),
  ('op_admin', pg_temp.como('authenticated', '76000000-0000-4000-8000-000000000003',
     $$select public.metricas_operacion('real', date '2025-01-06', date '2025-01-12', '98001')::text$$)),
  ('op_simulado', pg_temp.como('authenticated', '76000000-0000-4000-8000-000000000002',
     $$select public.metricas_operacion('simulado', date '2025-01-06', date '2025-01-12', '98001')::text$$)),
  ('op_sin_ciudad', pg_temp.como('authenticated', '76000000-0000-4000-8000-000000000002',
     $$select public.metricas_operacion('real', date '2025-01-06', date '2025-01-12')::text$$)),
  ('op_hasta_13', pg_temp.como('authenticated', '76000000-0000-4000-8000-000000000002',
     $$select public.metricas_operacion('real', date '2025-01-06', date '2025-01-13', '98001')::text$$));

-- Guardas
select ok(pg_temp.j('op_real') is not null, 'el validador obtiene las metricas de operacion');
select is(pg_temp.j('op_admin'), pg_temp.j('op_real'), 'el administrador obtiene exactamente las mismas');
select matches(pg_temp.como('authenticated', '76000000-0000-4000-8000-000000000001',
  $$select public.metricas_operacion('real', date '2025-01-06', date '2025-01-12')::text$$),
  '^ERROR 42501: metricas_no_autorizadas', 'un ciudadano recibe 42501 metricas_no_autorizadas');
select matches(pg_temp.como(r, null,
  $$select public.metricas_operacion('real', date '2025-01-06', date '2025-01-12')::text$$),
  '^ERROR 42501', r || ' no ejecuta metricas_operacion')
  from unnest(array['anon', 'qtpillo_worker', 'qtpillo_api']) as r;
select matches(pg_temp.como('authenticated', '76000000-0000-4000-8000-000000000002', v.sql), v.esperado, v.descripcion)
  from (values
    ($$select public.metricas_operacion(null, date '2025-01-06', date '2025-01-12')::text$$,
     '^ERROR P0001: origen_invalido', 'un origen nulo es P0001 origen_invalido'),
    ($$select public.metricas_operacion('real', null, date '2025-01-12')::text$$,
     '^ERROR P0001: rango_fechas_invalido', 'una fecha nula es P0001 rango_fechas_invalido'),
    ($$select public.metricas_operacion('real', date '2025-01-12', date '2025-01-06')::text$$,
     '^ERROR P0001: rango_fechas_invalido', 'un rango invertido es P0001 rango_fechas_invalido'),
    ($$select public.metricas_operacion('real', date '2025-01-01', date '2026-01-02')::text$$,
     '^ERROR P0001: rango_fechas_invalido', '367 dias es P0001 rango_fechas_invalido'),
    ($$select public.metricas_operacion('real', date '2025-01-01', date '2026-01-01')::text$$,
     '^\{', '366 dias exactos son un rango valido'),
    ($$select public.metricas_operacion('real', date '2025-01-06', date '2025-01-06')::text$$,
     '^\{', 'un solo dia es un rango valido'),
    ($$select public.metricas_operacion('real', date '2025-01-06', date '2025-01-12', '5001')::text$$,
     '^ERROR P0001: ciudad_invalida', 'una ciudad de cuatro digitos es P0001 ciudad_invalida'),
    ($$select public.metricas_operacion('real', date '2025-01-06', date '2025-01-12', 'Medellin')::text$$,
     '^ERROR P0001: ciudad_invalida', 'una ciudad que no es un codigo DANE es P0001 ciudad_invalida')
  ) as v(sql, esperado, descripcion);

-- Cabecera
select is(
  pg_temp.j('op_real') - array['volumen', 'embudo', 'tiempos', 'cola', 'bandas_decision', 'concordancia',
                               'mapa_horario', 'plataformas', 'integridad', 'custodia', 'sin_origen', 'generado_en'],
  '{"version":1,"origen":"real","desde":"2025-01-06","hasta":"2025-01-12","ciudad_id":"98001"}'::jsonb,
  'cabecera: version, origen, rango y ciudad');
select ok((pg_temp.j('op_real') ->> 'generado_en')::timestamptz = now(), 'generado_en es la hora de la consulta');

-- Volumen
select is(jsonb_array_length(pg_temp.j('op_real') -> 'volumen'), 7,
  'volumen trae un elemento por dia del rango, tambien los dias sin reportes');
select is(
  (select array_agg(e ->> 'dia' order by i) from jsonb_array_elements(pg_temp.j('op_real') -> 'volumen') with ordinality as x(e, i)),
  array['2025-01-06', '2025-01-07', '2025-01-08', '2025-01-09', '2025-01-10', '2025-01-11', '2025-01-12'],
  'en orden ascendente');
select is(
  (select array_agg((e ->> 'total')::int order by i) from jsonb_array_elements(pg_temp.j('op_real') -> 'volumen') with ordinality as x(e, i)),
  array[2, 1, 0, 1, 2, 1, 1],
  'por dia de Bogota: el de las 23:30 del martes cuenta el martes y el del domingo 23:59, el domingo; el simulado y el sin score no cuentan');
select is(
  (select e -> 'por_estado' from jsonb_array_elements(pg_temp.j('op_real') -> 'volumen') as x(e) where e ->> 'dia' = '2025-01-10'),
  '{"recibido":0,"en_analisis":0,"error_analisis":0,"descartado":1,"en_revision":0,"aprobado":0,"rechazado":0,"devuelto":0,"duplicado":0,"purgado":1}'::jsonb,
  'por_estado usa el estado actual con los diez estados: el purgado cuenta como purgado');
select ok(
  (select bool_and((e ->> 'total')::int = (select sum(v::int) from jsonb_each_text(e -> 'por_estado') as s(k, v)))
     from jsonb_array_elements(pg_temp.j('op_real') -> 'volumen') as x(e)),
  'cada total es la suma de sus diez estados');

-- Embudo, tiempos y cola
select is(pg_temp.j('op_real') -> 'embudo',
  '{"recibidos":8,"analizados":8,"en_revision":1,"aprobados":3,"rechazados":1,"devueltos":1,"descartados":2,"duplicados":0,"error_analisis":0}'::jsonb,
  'embudo: el purgado cuenta como descartado, el estado que tenia al purgarse (cadena de custodia)');
select is(pg_temp.j('op_real') -> 'tiempos' -> 'captura_recepcion', '{"p50_s":20.0,"p95_s":29.0,"n":2}'::jsonb,
  'captura_recepcion: p50 y p95 con percentile_cont; la diferencia negativa del reloj adelantado no cuenta');
select is((pg_temp.j('op_real') -> 'tiempos' -> 'recepcion_analisis' ->> 'n')::int, 8,
  'recepcion_analisis mide las ocho corridas terminadas');
select is((pg_temp.j('op_real') -> 'tiempos' -> 'recepcion_decision' ->> 'n')::int, 5,
  'recepcion_decision mide los cinco reportes con decision humana');
select ok(
  (select bool_and((t ->> 'p50_s')::numeric <= (t ->> 'p95_s')::numeric and (t ->> 'p50_s')::numeric >= 0)
     from jsonb_each(pg_temp.j('op_real') -> 'tiempos') as x(k, t)),
  'en los tres tiempos p50 <= p95 y ninguno es negativo');
select is(
  (select count(*)::int from jsonb_each(pg_temp.j('op_real') -> 'tiempos') as x(k, t)
    where (t ->> 'n')::int > 0 and ((t -> 'p50_s') = 'null'::jsonb or (t -> 'p95_s') = 'null'::jsonb)),
  0, 'con mediciones los percentiles no son null');
select is(pg_temp.j('op_simulado') -> 'tiempos' -> 'captura_recepcion', '{"p50_s":null,"p95_s":null,"n":0}'::jsonb,
  'sin pares medidos los percentiles son null y n es 0');
select is(pg_temp.j('op_hasta_13') -> 'tiempos' -> 'captura_recepcion' -> 'n', '2'::jsonb,
  'y el rango de un dia mas no cambia los pares de captura');
select is(
  (pg_temp.j('op_real') -> 'cola') - 'mas_antigua_s',
  jsonb_build_object('consumidor', 'worker',
    'pendientes', (select count(*) from public.analisis where consumidor = 'worker' and estado = 'pendiente'),
    'en_proceso', (select count(*) from public.analisis where consumidor = 'worker' and estado = 'en_proceso')),
  'cola: estado actual del consumidor worker, sin filtros de rango ni ciudad');
select ok((pg_temp.j('op_real') -> 'cola' ->> 'mas_antigua_s')::numeric >= 0,
  'con corridas pendientes (la del devuelto) mas_antigua_s tiene los segundos de la mas antigua');

-- Bandas, concordancia, mapa, plataformas, integridad, custodia y sin_origen
select is(pg_temp.j('op_real') -> 'bandas_decision',
  '[{"banda":"descartar","accion":"sin_decision","n":2},{"banda":"revisar","accion":"aprobar","n":1},{"banda":"revisar","accion":"rechazar","n":1},{"banda":"revisar","accion":"devolver","n":1},{"banda":"aceptar","accion":"aprobar","n":2},{"banda":"aceptar","accion":"sin_decision","n":1}]'::jsonb,
  'bandas_decision: banda del score vigente por la accion de la ultima decision, sin pares en cero');
select is(pg_temp.j('op_real') -> 'concordancia', '{"n":3,"coincide":1,"corregido":1,"sin_propuesta":1}'::jsonb,
  'concordancia: el codigo de la IA frente al confirmado; n = coincide + corregido + sin_propuesta');
select is(pg_temp.j('op_real') -> 'mapa_horario',
  '[{"dia_semana":1,"hora":8,"n":2},{"dia_semana":2,"hora":23,"n":1},{"dia_semana":4,"hora":12,"n":1},{"dia_semana":5,"hora":10,"n":1},{"dia_semana":5,"hora":15,"n":1},{"dia_semana":6,"hora":9,"n":1},{"dia_semana":7,"hora":23,"n":1}]'::jsonb,
  'mapa_horario: dia ISO y hora de Bogota, sin celdas en cero');
select is(pg_temp.j('op_real') -> 'plataformas',
  '[{"plataforma":"android","via":"live","n":1},{"plataforma":"ios","via":"galeria","n":1},{"plataforma":"escritorio","via":"live","n":1},{"plataforma":"otra","via":"live","n":1},{"plataforma":"desconocida","via":"live","n":1},{"plataforma":"desconocida","via":"desconocido","n":3}]'::jsonb,
  'plataformas: Android, iOS, Windows, otra y desconocida sin el dato, por via de captura');
select is(pg_temp.j('op_real') -> 'integridad', '{"expedientes":8,"integros":8}'::jsonb,
  'integridad: las ocho cadenas se verifican integras, tambien la del purgado');
select is(pg_temp.j('op_real') -> 'custodia',
  '{"sellos":{"pendiente":1,"confirmado":1,"fallido":1},"firmas":{"firmadas":0,"pendientes":5}}'::jsonb,
  'custodia: sellos del expediente y de sus evidencias; decisiones firmadas y pendientes de firma');
select is(pg_temp.j('op_real') -> 'sin_origen', '{"reportes":1}'::jsonb,
  'sin_origen: el reporte sin score vigente, nunca mezclado en las demas cifras');

-- Un solo origen por respuesta, ciudad y limite del rango
select is(
  jsonb_build_array(pg_temp.j('op_simulado') -> 'embudo' -> 'recibidos', pg_temp.j('op_simulado') -> 'embudo' -> 'aprobados',
                    pg_temp.j('op_simulado') -> 'cola' -> 'consumidor', pg_temp.j('op_simulado') -> 'sin_origen' -> 'reportes',
                    pg_temp.j('op_simulado') -> 'concordancia'),
  '[1, 1, "simulador", 1, {"n":1,"coincide":0,"corregido":0,"sin_propuesta":1}]'::jsonb,
  'con origen simulado solo cuenta el simulado; la cola es la del simulador y sin_origen es el mismo');
select is(
  jsonb_build_array(pg_temp.j('op_sin_ciudad') -> 'ciudad_id', pg_temp.j('op_sin_ciudad') -> 'embudo' -> 'recibidos'),
  '[null, 9]'::jsonb,
  'sin filtro de ciudad entra el reporte de la otra ciudad');
select is(pg_temp.j('op_hasta_13') -> 'embudo' -> 'recibidos', '9'::jsonb,
  'el lunes 13 a las 00:00 de Bogota entra solo cuando el rango incluye ese dia');

-- =============================================================================
-- 3. metricas_uso: visitas de la misma semana
-- =============================================================================
-- e1 android/app/movil lunes 10:00 · e2 ios/navegador/movil lunes 23:30 de Bogota
-- e3 escritorio/navegador/escritorio miercoles 12:00 · e4 android/app/tableta domingo 23:00
-- e5 fuera del rango: lunes 13 00:30 de Bogota
select pg_temp.evento('76000000-0000-4000-8000-0000000000e1', timestamptz '2025-01-06 10:00:00-05', 'android', 'app', 'movil', v.tipo, v.ruta, v.extra::jsonb)
  from (values ('vista', '/', '{}'), ('vista', '/reportar', '{}'),
               ('captura', '/reportar', '{"paso":"abrir"}'), ('captura', '/reportar', '{"paso":"aviso_aceptado"}'),
               ('captura', '/reportar', '{"paso":"camara_concedida"}'), ('captura', '/reportar', '{"paso":"foto_tomada"}'),
               ('captura', '/reportar', '{"paso":"envio_directo"}'), ('captura', '/reportar', '{"paso":"envio_confirmado"}'),
               ('vital', '/', '{"metrica":"LCP","valor":2000}'), ('vital', '/', '{"metrica":"LCP","valor":3000}'),
               ('accesibilidad', '/', '{"preferencia":"texto_grande"}'),
               ('error', '/reportar', '{"codigo":"CAP-FALLO"}')) as v(tipo, ruta, extra);
select pg_temp.evento('76000000-0000-4000-8000-0000000000e2', timestamptz '2025-01-06 23:30:00-05', 'ios', 'navegador', 'movil', v.tipo, v.ruta, v.extra::jsonb)
  from (values ('vista', '/', '{}'), ('captura', '/reportar', '{"paso":"abrir"}'),
               ('captura', '/reportar', '{"paso":"camara_denegada"}'),
               ('vital', '/', '{"metrica":"LCP","valor":1000}'), ('vital', '/', '{"metrica":"CLS","valor":0.1}'),
               ('error', '/reportar', '{"codigo":"CAP-FALLO"}'),
               ('verificacion', '/verificar/:expediente', '{"resultado":"integra"}')) as v(tipo, ruta, extra);
select pg_temp.evento('76000000-0000-4000-8000-0000000000e3', timestamptz '2025-01-08 12:00:00-05', 'escritorio', 'navegador', 'escritorio', v.tipo, v.ruta, v.extra::jsonb)
  from (values ('vista', '/verificar', '{}'),
               ('verificacion', '/verificar', '{"resultado":"no_encontrado"}'),
               ('verificacion', '/verificar', '{"resultado":"integra"}'),
               ('accesibilidad', '/verificar', '{"preferencia":"contraste_alto"}'),
               ('accesibilidad', '/verificar', '{"preferencia":"texto_grande"}'),
               ('error', '/verificar', '{"codigo":"VER-RED-CAIDA"}')) as v(tipo, ruta, extra);
select pg_temp.evento('76000000-0000-4000-8000-0000000000e4', timestamptz '2025-01-12 23:00:00-05', 'android', 'app', 'tableta', 'vista', '/');
select pg_temp.evento('76000000-0000-4000-8000-0000000000e4', timestamptz '2025-01-12 23:00:00-05', 'android', 'app', 'tableta', 'vista', '/');
select pg_temp.evento('76000000-0000-4000-8000-0000000000e5', timestamptz '2025-01-13 00:30:00-05', 'ios', 'app', 'movil', 'vista', '/');

insert into t76 (clave, valor) values
  ('uso', pg_temp.como('authenticated', '76000000-0000-4000-8000-000000000002',
     $$select public.metricas_uso(date '2025-01-06', date '2025-01-12')::text$$)),
  ('uso_admin', pg_temp.como('authenticated', '76000000-0000-4000-8000-000000000003',
     $$select public.metricas_uso(date '2025-01-06', date '2025-01-12')::text$$));

select ok(pg_temp.j('uso') is not null, 'el validador obtiene las metricas de uso');
select is(pg_temp.j('uso_admin'), pg_temp.j('uso'), 'el administrador obtiene exactamente las mismas');
select matches(pg_temp.como('authenticated', '76000000-0000-4000-8000-000000000001',
  $$select public.metricas_uso(date '2025-01-06', date '2025-01-12')::text$$),
  '^ERROR 42501: metricas_no_autorizadas', 'un ciudadano recibe 42501 metricas_no_autorizadas');
select matches(pg_temp.como(r, null, $$select public.metricas_uso(date '2025-01-06', date '2025-01-12')::text$$),
  '^ERROR 42501', r || ' no ejecuta metricas_uso')
  from unnest(array['anon', 'qtpillo_worker', 'qtpillo_api']) as r;
select matches(pg_temp.como('authenticated', '76000000-0000-4000-8000-000000000002', v.sql), v.esperado, v.descripcion)
  from (values
    ($$select public.metricas_uso(null, date '2025-01-12')::text$$,
     '^ERROR P0001: rango_fechas_invalido', 'metricas_uso: una fecha nula es P0001'),
    ($$select public.metricas_uso(date '2025-01-12', date '2025-01-06')::text$$,
     '^ERROR P0001: rango_fechas_invalido', 'metricas_uso: un rango invertido es P0001'),
    ($$select public.metricas_uso(date '2025-01-01', date '2026-01-02')::text$$,
     '^ERROR P0001: rango_fechas_invalido', 'metricas_uso: 367 dias es P0001'),
    ($$select public.metricas_uso(date '2025-01-01', date '2026-01-01')::text$$,
     '^\{', 'metricas_uso: 366 dias exactos son un rango valido')
  ) as v(sql, esperado, descripcion);

select is(pg_temp.j('uso') - array['visitas', 'vistas', 'embudo_captura', 'vitales', 'errores', 'accesibilidad',
                                   'verificacion', 'generado_en'],
  '{"version":1,"desde":"2025-01-06","hasta":"2025-01-12"}'::jsonb, 'cabecera de metricas_uso');
select is((pg_temp.j('uso') -> 'visitas') - 'por_dia',
  '{"total":4,"por_plataforma":{"android":2,"ios":1,"escritorio":1,"otra":0},"por_modo":{"app":2,"navegador":2},"por_pantalla":{"movil":2,"tableta":1,"escritorio":1}}'::jsonb,
  'visitas: cuatro cargas de la app en el rango, repartidas por plataforma, modo y pantalla');
select is(
  (select array_agg((e ->> 'visitas')::int order by i)
     from jsonb_array_elements(pg_temp.j('uso') -> 'visitas' -> 'por_dia') with ordinality as x(e, i)),
  array[2, 0, 1, 0, 0, 0, 1],
  'visitas por dia de Bogota, un elemento por dia (la de las 23:30 del lunes cuenta el lunes)');
select is(pg_temp.j('uso') -> 'vistas',
  '[{"ruta":"/","n":4},{"ruta":"/reportar","n":1},{"ruta":"/verificar","n":1}]'::jsonb,
  'vistas por patron de ruta, de mayor a menor');
select is(pg_temp.j('uso') -> 'embudo_captura',
  '[{"paso":"abrir","visitas":2},{"paso":"aviso_aceptado","visitas":1},{"paso":"camara_concedida","visitas":1},{"paso":"camara_denegada","visitas":1},{"paso":"envio_confirmado","visitas":1},{"paso":"envio_directo","visitas":1},{"paso":"foto_tomada","visitas":1}]'::jsonb,
  'embudo de captura en visitas distintas por paso');
select is(pg_temp.j('uso') -> 'vitales',
  '[{"metrica":"CLS","ruta":"/","p75":0.1,"n":1},{"metrica":"LCP","ruta":"/","p75":2500,"n":3}]'::jsonb,
  'Web Vitals: p75 con percentile_cont(0.75) y n por metrica y ruta');
select is(pg_temp.j('uso') -> 'errores', '[{"codigo":"CAP-FALLO","n":2},{"codigo":"VER-RED-CAIDA","n":1}]'::jsonb,
  'errores por codigo de la interfaz, de mayor a menor');
select is(pg_temp.j('uso') -> 'accesibilidad',
  '[{"preferencia":"texto_grande","visitas":2},{"preferencia":"contraste_alto","visitas":1}]'::jsonb,
  'adopcion de accesibilidad en visitas distintas');
select is(pg_temp.j('uso') -> 'verificacion', '[{"resultado":"integra","n":2},{"resultado":"no_encontrado","n":1}]'::jsonb,
  'resultados de verificacion');

-- =============================================================================
-- 4a. registrar_eventos_uso: tamaño y via rapida sin candado
-- =============================================================================
-- Esta seccion va antes de cualquier llamada que tome el candado de los topes: un candado
-- de transaccion se mantiene hasta el ROLLBACK final, asi que solo aqui se puede comprobar
-- que la via rapida no lo toma. Que la llamada no espere cuando OTRA sesion tiene el
-- candado no se puede simular dentro de una transaccion (el candado es reentrante en la
-- misma sesion): lo garantiza pg_try_advisory_xact_lock, que nunca espera, y se comprobo
-- con dos sesiones de psql sobre el arnes (la segunda vuelve de inmediato con
-- {aceptados: 0, motivo: tope_diario} mientras la primera retiene el candado).
create function pg_temp.candado_topes() returns boolean
language sql stable as $f$
  select exists (
    select 1 from pg_locks l
     where l.locktype = 'advisory' and l.pid = pg_backend_pid() and l.objsubid = 1
       and ((l.classid::bigint << 32) | l.objid::bigint) = hashtextextended('eventos_uso:topes', 0))
$f$;

select ok(not pg_temp.candado_topes(), 'al empezar, esta transaccion no tiene el candado de los topes');

select matches(pg_temp.enviar(pg_temp.lote('76000000-0000-4000-8000-0000000000a4',
    '[{"tipo":"vista","ruta":"/","ms_desde_carga":1}]') || jsonb_build_object('relleno', repeat('x', 20000))),
  '^ERROR P0001: eventos_uso_invalido: el lote supera 16384 bytes',
  'un lote de mas de 16 384 bytes se rechaza antes de mirar su contenido');
select ok(pg_column_size(pg_temp.lote('76000000-0000-4000-8000-0000000000a4',
    (select jsonb_agg(jsonb_build_object('tipo', 'error', 'ruta', '/mis-reportes/:id/comprobante',
                                         'ms_desde_carga', 86400000,
                                         'codigo', 'ABCD-' || repeat('Z', 20) || '-' || repeat('Z', 20) || '-' || repeat('Z', 20)))
       from generate_series(1, 50)))) <= 16384,
  'el lote valido mas grande (50 eventos con los campos mas largos) cabe en 16 384 bytes');

-- Visita llena: 300 eventos de la visita a4 insertados como postgres.
insert into public.eventos_uso (visita_id, cliente_version, superficie, plataforma, modo, pantalla, tipo, ruta, ms_desde_carga)
select '76000000-0000-4000-8000-0000000000a4', 'qtpillo-pwa/0.0.76-lleno', 'portal', 'android', 'app', 'movil', 'vista', '/', g
  from generate_series(1, 300) as g;
select is(pg_temp.enviar_json(pg_temp.lote('76000000-0000-4000-8000-0000000000a4',
    '[{"tipo":"vista","ruta":"/","ms_desde_carga":1},{"tipo":"vista","ruta":"/","ms_desde_carga":2}]')),
  '{"aceptados":0,"descartados":2,"motivo":"tope_visita"}'::jsonb,
  'con la visita llena, la via rapida descarta el lote entero sin error');
select ok(not pg_temp.candado_topes(), 'y no toma el candado de los topes');

-- Dia lleno: 3 000 eventos de hoy (Bogota).
insert into public.eventos_uso (visita_id, cliente_version, superficie, plataforma, modo, pantalla, tipo, ruta, ms_desde_carga)
select gen_random_uuid(), 'qtpillo-pwa/0.0.76-lleno', 'portal', 'android', 'app', 'movil', 'vista', '/', g
  from generate_series(1, greatest(0, 3000 - (
    select count(*)::int from public.eventos_uso
     where recibido_en >= date_trunc('day', now() at time zone 'America/Bogota') at time zone 'America/Bogota'))) as g;
select is(pg_temp.enviar_json(pg_temp.lote('76000000-0000-4000-8000-0000000000a5',
    '[{"tipo":"vista","ruta":"/","ms_desde_carga":1},{"tipo":"vista","ruta":"/","ms_desde_carga":2},
      {"tipo":"vista","ruta":"/","ms_desde_carga":3}]')),
  '{"aceptados":0,"descartados":3,"motivo":"tope_diario"}'::jsonb,
  'con el dia lleno, la via rapida descarta el lote entero sin error');
select ok(not pg_temp.candado_topes(), 'y tampoco toma el candado');
select matches(pg_temp.enviar(pg_temp.lote('76000000-0000-4000-8000-0000000000a5',
    '[{"tipo":"vista","ruta":"/otra-ruta","ms_desde_carga":1}]')),
  '^ERROR P0001: eventos_uso_invalido',
  'con el dia lleno, un lote invalido sigue siendo un error: la forma se comprueba antes que los topes');
select is((select count(*)::int from public.eventos_uso
            where visita_id in ('76000000-0000-4000-8000-0000000000a4', '76000000-0000-4000-8000-0000000000a5')
              and cliente_version = 'qtpillo-pwa/1.4.0'), 0,
  'la via rapida no inserta nada');

-- Se retiran los eventos de relleno: las secciones siguientes empiezan con el dia vacio.
delete from public.eventos_uso where cliente_version = 'qtpillo-pwa/0.0.76-lleno';

-- =============================================================================
-- 4. registrar_eventos_uso: matriz, contrato, coherencia y hora del servidor
-- =============================================================================
insert into t76 (clave, valor) values ('lote_ok', pg_temp.enviar(pg_temp.lote('76000000-0000-4000-8000-0000000000f1',
  '[{"tipo":"vista","ruta":"/","ms_desde_carga":120},
    {"tipo":"vital","ruta":"/","ms_desde_carga":900,"metrica":"LCP","valor":1834.5},
    {"tipo":"accesibilidad","ruta":"/","ms_desde_carga":50,"preferencia":"texto_grande"}]')));
select is(pg_temp.j('lote_ok'), '{"aceptados":3,"descartados":0,"motivo":null}'::jsonb,
  'anon sin sesion registra un lote valido: {aceptados, descartados, motivo}');
select ok(pg_temp.candado_topes(), 'un lote que entra toma el candado de los topes (sin esperar) para recontar');
select is((select count(*)::int from public.eventos_uso
            where visita_id = '76000000-0000-4000-8000-0000000000f1' and recibido_en = now()), 3,
  'recibido_en lo fija la base (la hora de la transaccion), no el cliente');
select is(
  (select string_agg(tipo || ':' || ruta || ':' || coalesce(metrica, '') || ':' || coalesce(valor::text, '') || ':' ||
                     coalesce(preferencia, '') || ':' || plataforma || ':' || modo || ':' || pantalla, ',' order by id)
     from public.eventos_uso where visita_id = '76000000-0000-4000-8000-0000000000f1'),
  'vista:/::::android:app:movil,vital:/:LCP:1834.5::android:app:movil,accesibilidad:/:::texto_grande:android:app:movil',
  'cada evento guarda sus campos y el contexto de la visita');

select matches(pg_temp.como(r, s, format('select public.registrar_eventos_uso(%L::jsonb)::text',
    pg_temp.lote('76000000-0000-4000-8000-0000000000f2', '[{"tipo":"vista","ruta":"/","ms_desde_carga":1}]')::text)),
  '^ERROR 42501', r || coalesce(' (' || s || ')', '') || ' no ejecuta registrar_eventos_uso')
  from (values ('authenticated', '76000000-0000-4000-8000-000000000001'),
               ('authenticated', '76000000-0000-4000-8000-000000000002'),
               ('qtpillo_worker', null), ('qtpillo_api', null)) as v(r, s);
select matches(pg_temp.como('anon', '76000000-0000-4000-8000-000000000001',
    format('select public.registrar_eventos_uso(%L::jsonb)::text',
      pg_temp.lote('76000000-0000-4000-8000-0000000000f2', '[{"tipo":"vista","ruta":"/","ms_desde_carga":1}]')::text)),
  '^ERROR 42501: medicion_con_sesion', 'con el rol anon pero un JWT de persona: 42501 medicion_con_sesion');

select matches(pg_temp.enviar(v.lote), '^ERROR P0001: eventos_uso_invalido', v.descripcion)
  from (values
    (pg_temp.lote('76000000-0000-4000-8000-0000000000f3',
       (select jsonb_agg('{"tipo":"vista","ruta":"/","ms_desde_carga":1}'::jsonb) from generate_series(1, 51))),
     'un lote de 51 eventos falla por contrato'),
    (pg_temp.lote('76000000-0000-4000-8000-0000000000f3', '[]'), 'un lote vacio falla por contrato'),
    (pg_temp.lote('76000000-0000-4000-8000-0000000000f3', '[{"tipo":"vista","ruta":"/","ms_desde_carga":1}]')
       || '{"recibido_en":"2025-01-01T00:00:00Z"}', 'el cliente no manda la hora: recibido_en es un campo ajeno'),
    (pg_temp.lote('76000000-0000-4000-8000-0000000000f3', '[{"tipo":"vista","ruta":"/","ms_desde_carga":1}]')
       || '{"ip":"10.0.0.1"}', 'ni la IP'),
    (pg_temp.lote('76000000-0000-4000-8000-0000000000F3', '[{"tipo":"vista","ruta":"/","ms_desde_carga":1}]'),
     'visita_id en mayusculas no es el UUID v4 del contrato'),
    (pg_temp.lote('76000000-0000-1000-8000-0000000000f3', '[{"tipo":"vista","ruta":"/","ms_desde_carga":1}]'),
     'visita_id que no es v4'),
    (jsonb_set(pg_temp.lote('76000000-0000-4000-8000-0000000000f3', '[{"tipo":"vista","ruta":"/","ms_desde_carga":1}]'),
       '{cliente_version}', '"otra-app/1.0"'), 'cliente_version fuera de qtpillo-pwa/'),
    (jsonb_set(pg_temp.lote('76000000-0000-4000-8000-0000000000f3', '[{"tipo":"vista","ruta":"/","ms_desde_carga":1}]'),
       '{contexto,plataforma}', '"windows"'), 'plataforma del contexto fuera de la lista'),
    (jsonb_set(pg_temp.lote('76000000-0000-4000-8000-0000000000f3', '[{"tipo":"vista","ruta":"/","ms_desde_carga":1}]'),
       '{version}', '2'), 'version distinta de 1'),
    (pg_temp.lote('76000000-0000-4000-8000-0000000000f3', '[{"tipo":"vista","ruta":"/","ms_desde_carga":1,"paso":"abrir"}]'),
     'vista con un campo de otro tipo'),
    (pg_temp.lote('76000000-0000-4000-8000-0000000000f3', '[{"tipo":"captura","ruta":"/reportar","ms_desde_carga":1}]'),
     'captura sin paso'),
    (pg_temp.lote('76000000-0000-4000-8000-0000000000f3', '[{"tipo":"captura","ruta":"/reportar","ms_desde_carga":1,"paso":"galeria_abierta"}]'),
     'captura con un paso fuera de la lista'),
    (pg_temp.lote('76000000-0000-4000-8000-0000000000f3', '[{"tipo":"vital","ruta":"/","ms_desde_carga":1,"metrica":"LCP"}]'),
     'vital sin valor'),
    (pg_temp.lote('76000000-0000-4000-8000-0000000000f3', '[{"tipo":"vital","ruta":"/","ms_desde_carga":1,"metrica":"FID","valor":10}]'),
     'vital con una metrica fuera de la lista'),
    (pg_temp.lote('76000000-0000-4000-8000-0000000000f3', '[{"tipo":"vital","ruta":"/","ms_desde_carga":1,"metrica":"LCP","valor":600001}]'),
     'vital con un valor fuera de rango'),
    (pg_temp.lote('76000000-0000-4000-8000-0000000000f3', '[{"tipo":"error","ruta":"/","ms_desde_carga":1,"codigo":"no se pudo enviar"}]'),
     'error con texto libre en lugar de un codigo de la interfaz'),
    (pg_temp.lote('76000000-0000-4000-8000-0000000000f3', '[{"tipo":"accesibilidad","ruta":"/","ms_desde_carga":1,"preferencia":"modo_oscuro"}]'),
     'accesibilidad con una preferencia fuera de la lista'),
    (pg_temp.lote('76000000-0000-4000-8000-0000000000f3', '[{"tipo":"verificacion","ruta":"/verificar","ms_desde_carga":1,"resultado":"aprobado"}]'),
     'verificacion con el estado del reporte en lugar del resultado'),
    (pg_temp.lote('76000000-0000-4000-8000-0000000000f3', '[{"tipo":"vista","ruta":"/mis-reportes/5e8d1c2b","ms_desde_carga":1}]'),
     'una ruta con un identificador en lugar de su patron'),
    (pg_temp.lote('76000000-0000-4000-8000-0000000000f3', '[{"tipo":"vista","ruta":"/","ms_desde_carga":1.5}]'),
     'ms_desde_carga no entero'),
    (pg_temp.lote('76000000-0000-4000-8000-0000000000f3', '[{"tipo":"clic","ruta":"/","ms_desde_carga":1}]'),
     'un tipo fuera de la lista')
  ) as v(lote, descripcion);
select is((select count(*)::int from public.eventos_uso where visita_id = '76000000-0000-4000-8000-0000000000f3'), 0,
  'ningun lote invalido deja eventos: se rechaza entero');

-- =============================================================================
-- 5. Topes: 300 por visita y 3 000 por dia de Bogota, sin error
-- =============================================================================
insert into public.eventos_uso (visita_id, cliente_version, superficie, plataforma, modo, pantalla, tipo, ruta, ms_desde_carga)
select '76000000-0000-4000-8000-0000000000b1', 'qtpillo-pwa/1.4.0', 'portal', 'android', 'app', 'movil', 'vista', '/', g
  from generate_series(1, 299) as g;
insert into t76 (clave, valor) values ('tope_visita', pg_temp.enviar(pg_temp.lote('76000000-0000-4000-8000-0000000000b1',
  '[{"tipo":"vista","ruta":"/","ms_desde_carga":1},{"tipo":"vista","ruta":"/","ms_desde_carga":2},
    {"tipo":"vista","ruta":"/","ms_desde_carga":3}]')));
select is(pg_temp.j('tope_visita'), '{"aceptados":1,"descartados":2,"motivo":"tope_visita"}'::jsonb,
  'con 299 eventos la visita acepta el que cabe y descarta el resto sin error (tope_visita)');
select is((select count(*)::int from public.eventos_uso where visita_id = '76000000-0000-4000-8000-0000000000b1'), 300,
  'la visita queda en 300 eventos');

-- Se llena el dia de Bogota hasta 2 998 eventos.
insert into public.eventos_uso (visita_id, cliente_version, superficie, plataforma, modo, pantalla, tipo, ruta, ms_desde_carga)
select gen_random_uuid(), 'qtpillo-pwa/1.4.0', 'portal', 'android', 'app', 'movil', 'vista', '/', g
  from generate_series(1, greatest(0, 2998 - (
    select count(*)::int from public.eventos_uso
     where recibido_en >= date_trunc('day', now() at time zone 'America/Bogota') at time zone 'America/Bogota'))) as g;
insert into t76 (clave, valor) values ('tope_dia', pg_temp.enviar(pg_temp.lote('76000000-0000-4000-8000-0000000000b2',
  (select jsonb_agg(jsonb_build_object('tipo', 'vista', 'ruta', '/', 'ms_desde_carga', g)) from generate_series(1, 5) as g))));
insert into t76 (clave, valor) values ('tope_dia_2', pg_temp.enviar(pg_temp.lote('76000000-0000-4000-8000-0000000000b3',
  '[{"tipo":"vista","ruta":"/","ms_desde_carga":1}]')));
select is(pg_temp.j('tope_dia'), '{"aceptados":2,"descartados":3,"motivo":"tope_diario"}'::jsonb,
  'con 2 998 eventos en el dia se aceptan 2 y se descartan 3 sin error (tope_diario)');
select is(pg_temp.j('tope_dia_2'), '{"aceptados":0,"descartados":1,"motivo":"tope_diario"}'::jsonb,
  'con el dia lleno se descarta todo el lote, sin error');
select is(
  (select count(*)::int from public.eventos_uso
    where recibido_en >= date_trunc('day', now() at time zone 'America/Bogota') at time zone 'America/Bogota'), 3000,
  'el dia de Bogota queda en 3 000 eventos');

-- =============================================================================
-- 6. Retencion de 90 dias
-- =============================================================================
select pg_temp.evento('76000000-0000-4000-8000-0000000000c1', now() - interval '91 days', 'android', 'app', 'movil', 'vista', '/');
select pg_temp.evento('76000000-0000-4000-8000-0000000000c1', now() - interval '91 days', 'android', 'app', 'movil', 'vista', '/');
select pg_temp.evento('76000000-0000-4000-8000-0000000000c1', now() - interval '89 days', 'android', 'app', 'movil', 'vista', '/');
select matches(pg_temp.como(r, s, $$select public.retencion_eventos_uso()::text$$), '^ERROR 42501',
  r || coalesce(' (' || s || ')', '') || ' no ejecuta la retencion: solo el propietario y pg_cron')
  from (values ('anon', null), ('authenticated', '76000000-0000-4000-8000-000000000003'),
               ('qtpillo_worker', null), ('qtpillo_api', null)) as v(r, s);
insert into t76 (clave, valor) values ('retencion', (select public.retencion_eventos_uso()::text));
select ok((pg_temp.j('retencion') ->> 'borrados')::int >= 2, 'la retencion informa cuantos eventos borro');
select is((select count(*)::int from public.eventos_uso where visita_id = '76000000-0000-4000-8000-0000000000c1'), 1,
  'borra los eventos de mas de 90 dias y conserva el de 89');
select is((select count(*)::int from public.eventos_uso where recibido_en < now() - interval '90 days'), 0,
  'no queda ningun evento de mas de 90 dias');

-- =============================================================================
-- 7. Supresion: repartos, periodos, meses y redondeo
-- =============================================================================
select is(public.estadisticas_suprimir(v.conteos, v.k, v.total_suprimido, v.ocultas, null, v.prioridad),
          v.esperado, v.descripcion)
  from (values
    (array[20, 0, 4, 0, 0, 0]::bigint[], 5, false, null::boolean[], null::integer[], array[false, true, true, true, true, true],
     'con cinco celdas bajo k (0 incluido) que suman 4 no hace falta supresion complementaria'),
    (array[40, 7, 4, 9, 6, 5]::bigint[], 5, false, null, array[6, 5, 4, 3, 2, 1], array[false, false, true, false, false, true],
     'si C.14 (4) es la unica suprimida, se suprime tambien la primera en el orden fijo (otros, 5), no la menor'),
    (array[40, 7, 4, 9, 6, 50]::bigint[], 5, false, null, array[6, 5, 4, 3, 2, 1], array[false, false, true, false, false, true],
     'la complementaria no depende del valor: otros se suprime aunque sea la mayor'),
    (array[3, 20]::bigint[], 5, false, null, null, array[true, true], 'con dos celdas, la suprimida arrastra a la otra'),
    (array[3, 0, 20]::bigint[], 5, false, null, null, array[true, true, false], 'con dos suprimidas que suman 3 no se suprime nada mas'),
    (array[0, 0, 20, 30]::bigint[], 5, false, null, null, array[true, true, true, false],
     'dos celdas en 0 se deducirian como ceros: se suprime ademas la primera publicada'),
    (array[20, 30]::bigint[], 5, false, null, null, array[false, false], 'sin celdas bajo k no se suprime nada'),
    (array[20, 30]::bigint[], 5, true, null, null, array[true, true],
     'con el total suprimido, las celdas no pueden publicarse todas: la suma lo revelaria'),
    (array[5]::bigint[], 5, false, null, null, array[false], 'n = k se publica'),
    (array[4]::bigint[], 5, false, null, null, array[true], 'una celda sola bajo k se suprime'),
    (array[4, 20]::bigint[], 1, false, null, null, array[true, true], 'el piso de 5 vale aunque k sea menor'),
    (array[3, 6, 6]::bigint[], 5, false, null, null, array[true, true, false], 'sin prioridad, la complementaria es la primera celda publicada'),
    (array[8, 30]::bigint[], 7, false, null, null, array[true, true],
     'con k = 7 el umbral efectivo es 10 (multiplo de 5): 8 se suprime y arrastra a 30'),
    (array[20, 3]::bigint[], 5, false, array[false, true], null, array[true, true],
     'una celda oculta con menos de k cuenta como suprimida: arrastra a la publicada'),
    (array[20, 6]::bigint[], 5, false, array[false, true], null, array[false, true],
     'una celda oculta con k o mas no obliga a suprimir: sale suprimida solo porque no se publica'),
    (null::bigint[], 5, false, null, null, '{}'::boolean[], 'sin celdas, un arreglo vacio')
  ) as v(conteos, k, total_suprimido, ocultas, prioridad, esperado, descripcion);

-- Periodo: [en_proceso, aprobados, rechazados, no_verificables, duplicados marcados por una
-- persona, resto] -> supresion de [recibidos, en_proceso, decididos_por_persona, aprobados,
-- rechazados, no_verificables].
select is(public.estadisticas_proteger_periodo(v.celdas, 5), v.esperado, v.descripcion)
  from (values
    (array[11, 20, 3, 6, 0, 0]::bigint[], array[false, false, true, false, true, false],
     '40 recibidos (11 en proceso, 20 aprobados, 3 rechazados, 6 no verificables): rechazados (3) y el resto oculto (0) se protegen entre si y decididos_por_persona se suprime con rechazados'),
    (array[0, 17, 3, 0, 0, 0]::bigint[], array[false, true, true, false, true, true],
     '20 recibidos (17 aprobados y 3 rechazados): solo recibidos y aprobados se publican'),
    (array[21, 71, 25, 31, 0, 0]::bigint[], array[false, true, true, false, false, false],
     'sin duplicados, el resto oculto (0) necesita pareja (en_proceso, la primera del orden fijo) y decididos_por_persona se suprime porque lo revelaria'),
    (array[21, 71, 25, 31, 6, 0]::bigint[], array[false, true, false, false, false, false],
     'con 6 duplicados marcados por una persona, decididos_por_persona se publica y la pareja del resto (0) es en_proceso'),
    (array[40, 71, 25, 6, 0, 0]::bigint[], array[false, true, true, false, false, false],
     'la complementaria sigue el orden fijo (en_proceso), no la menor (no_verificables, 6)'),
    (array[10, 10, 0, 10, 0, 0]::bigint[], array[false, true, true, false, true, false],
     'rechazados (0) y el resto (0) sumarian 0: se suprime ademas en_proceso, la primera del orden fijo'),
    (array[1, 1, 1, 1, 0, 0]::bigint[], array[true, true, true, true, true, true],
     'con menos de k recibidos todo el periodo sale suprimido')
  ) as v(celdas, esperado, descripcion);

-- Ninguna celda suprimida se despeja: se enumeran todos los repartos compatibles con lo que ve
-- un atacante que conoce el algoritmo (el patron de supresion y las cifras publicadas, exactas o
-- redondeadas al multiplo de 5) y cada cifra suprimida, y cada celda oculta con menos de k, debe
-- admitir mas de un valor. Devuelve las que quedan determinadas.
create function pg_temp.despejables(p_celdas bigint[], p_redondeo boolean) returns text[]
language plpgsql as $f$
declare
  v_flags boolean[] := public.estadisticas_proteger_periodo(p_celdas, 5);
  v_verd  bigint[];
  v_pub   bigint[];
  v_lo    bigint[];
  v_hi    bigint[];
  v_cota  bigint;
  v_fijo  bigint := 0;
  v_salida text[];
  c_nombres constant text[] := array['recibidos', 'en_proceso', 'decididos_por_persona', 'aprobados',
                                     'rechazados', 'no_verificables'];
begin
  v_verd := array[p_celdas[1] + p_celdas[2] + p_celdas[3] + p_celdas[4] + p_celdas[5] + p_celdas[6],
                  p_celdas[1], p_celdas[2] + p_celdas[3] + p_celdas[5], p_celdas[2], p_celdas[3], p_celdas[4]];
  -- Lo que se publica: el valor exacto o redondeado; null si esta suprimida.
  v_pub := array(select case when v_flags[i] then null
                             when p_redondeo then 5 * round(v_verd[i] / 5.0)
                             else v_verd[i] end
                   from generate_series(1, 6) as i order by i);
  -- Rango de cada cifra publicada a los ojos del atacante.
  v_lo := array(select case when v_pub[i] is null then null when p_redondeo then greatest(0, v_pub[i] - 2) else v_pub[i] end
                  from generate_series(1, 6) as i order by i);
  v_hi := array(select case when v_pub[i] is null then null when p_redondeo then v_pub[i] + 2 else v_pub[i] end
                  from generate_series(1, 6) as i order by i);
  -- Cota de cada celda desconocida: recibidos menos lo minimo de las celdas publicadas.
  for i in 2 .. 6 loop
    if i <> 3 and v_lo[i] is not null then
      v_fijo := v_fijo + v_lo[i];
    end if;
  end loop;
  v_cota := case when v_hi[1] is null then 4 else greatest(0, v_hi[1] - v_fijo) end;

  with candidatos as (
    select e.v as e, a.v as a, x.v as x, n.v as n, dp.v as dp, o.v as o
      from generate_series(coalesce(v_lo[2], 0), coalesce(v_hi[2], v_cota)) as e(v)
     cross join generate_series(coalesce(v_lo[4], 0), coalesce(v_hi[4], v_cota)) as a(v)
     cross join generate_series(coalesce(v_lo[5], 0), coalesce(v_hi[5], v_cota)) as x(v)
     cross join generate_series(coalesce(v_lo[6], 0), coalesce(v_hi[6], v_cota)) as n(v)
     cross join generate_series(0, v_cota) as dp(v)
     cross join generate_series(0, v_cota) as o(v)
     where (v_hi[1] is null or (e.v + a.v + x.v + n.v + dp.v + o.v) between v_lo[1] and v_hi[1])
       and (v_hi[3] is null or (a.v + x.v + dp.v) between v_lo[3] and v_hi[3])
  ),
  compatibles as (
    select c.*, array[c.e + c.a + c.x + c.n + c.dp + c.o, c.e, c.a + c.x + c.dp, c.a, c.x, c.n] as cifras
      from candidatos c
     where public.estadisticas_proteger_periodo(array[c.e, c.a, c.x, c.n, c.dp, c.o], 5) = v_flags
  ),
  publicas_iguales as (
    select k.* from compatibles k
     where not exists (
       select 1 from generate_series(1, 6) as i
        where not v_flags[i]
          and (case when p_redondeo then 5 * round(k.cifras[i] / 5.0) else k.cifras[i] end) <> v_pub[i])
  ),
  valores as (
    select c_nombres[i] as nombre, count(distinct p.cifras[i]) as distintos
      from publicas_iguales p cross join generate_series(1, 6) as i
     where v_flags[i]
     group by i
    union all
    select 'duplicados_persona', count(distinct p.dp) from publicas_iguales p having p_celdas[5] < 5
    union all
    select 'resto', count(distinct p.o) from publicas_iguales p having p_celdas[6] < 5
    union all
    select 'resto_oculto', count(distinct p.dp + p.o) from publicas_iguales p having p_celdas[5] + p_celdas[6] < 5
  )
  select coalesce(array_agg(v.nombre order by v.nombre), '{}') into v_salida
    from valores v
   where v.distintos < 2;
  return v_salida;
end $f$;

select is(pg_temp.despejables(v.celdas, v.redondeo), '{}'::text[], v.descripcion)
  from (values
    (array[11, 20, 3, 6, 0, 0]::bigint[], false,
     '40 recibidos (en proceso, decididos, aprobados, rechazados y no verificables = [11,23,20,3,6]), cifras exactas: ninguna suprimida se despeja'),
    (array[11, 20, 3, 6, 0, 0]::bigint[], true,
     'los mismos 40 recibidos, cifras redondeadas a 5: ninguna suprimida se despeja'),
    (array[0, 17, 3, 0, 0, 0]::bigint[], false,
     '20 recibidos (en proceso, decididos, aprobados, rechazados y no verificables = [0,20,17,3,0]), cifras exactas: ninguna suprimida se despeja'),
    (array[0, 17, 3, 0, 0, 0]::bigint[], true,
     'los mismos 20 recibidos, cifras redondeadas a 5: ninguna suprimida se despeja'),
    (array[10, 10, 0, 10, 0, 0]::bigint[], false,
     'ceros que sumarian 0 (rechazados y resto), cifras exactas: ninguno se despeja'),
    (array[12, 20, 25, 8, 6, 2]::bigint[], false,
     'con decididos_por_persona publicada y 2 en el resto, cifras exactas: el resto no se despeja'),
    (array[6, 6, 6, 6, 2, 2]::bigint[], false,
     'cuatro cifras de 6 y un resto de 4: si la complementaria fuera la menor se despejaria; con el orden fijo nada se despeja')
  ) as v(celdas, redondeo, descripcion);

-- Con decididos_por_persona suprimida, ninguna resta de cifras publicadas da no_verificables ni rechazados.
select ok((public.estadisticas_proteger_periodo(array[11, 20, 3, 6, 0, 0]::bigint[], 5))[3],
  '40 recibidos: sin decididos_por_persona publicada no hay recibidos - en_proceso - decididos (= no_verificables) ni decididos - aprobados (= rechazados)');

-- Meses: [recibidos...] || [aprobados...]
select is(public.estadisticas_proteger_meses(v.recibidos, v.aprobados, 5, false, v.aprobados_suprimido), v.esperado, v.descripcion)
  from (values
    (array[3, 24]::bigint[], array[0, 24]::bigint[], false, array[true, true, true, true],
     'un mes con 3 recibidos arrastra al otro en cada columna'),
    (array[3, 20, 87]::bigint[], array[1, 9, 41]::bigint[], false, array[true, true, false, true, true, false],
     'julio (3 y 1) arrastra a agosto, la menor restante de cada columna'),
    (array[30, 40]::bigint[], array[28, 20]::bigint[], false, array[false, false, true, true],
     'un mes con 2 no aprobados suprime sus aprobados (se deducirian restando) y la columna arrastra al otro mes'),
    (array[30, 40]::bigint[], array[10, 20]::bigint[], true, array[false, false, true, true],
     'con aprobados de totales suprimida, los meses no pueden publicar todos sus aprobados'),
    (array[30, 40]::bigint[], array[10, 20]::bigint[], false, array[false, false, false, false],
     'sin celdas bajo k ni no aprobados bajo k no se suprime nada'),
    ('{}'::bigint[], '{}'::bigint[], false, '{}'::boolean[], 'sin meses, un arreglo vacio')
  ) as v(recibidos, aprobados, aprobados_suprimido, esperado, descripcion);

-- Cifra publicada: redondeo al multiplo de 5 mas cercano, nunca menor que 5.
select is(public.estadisticas_cifra(v.n, v.suprimida), v.esperado::jsonb, v.descripcion)
  from (values
    (5::bigint, false, '{"n":5,"suprimido":false}', '5 se publica como 5'),
    (7::bigint, false, '{"n":5,"suprimido":false}', '7 se publica como 5'),
    (8::bigint, false, '{"n":10,"suprimido":false}', '8 se publica como 10'),
    (148::bigint, false, '{"n":150,"suprimido":false}', '148 se publica como 150'),
    (4::bigint, false, '{"n":null,"suprimido":true}', 'con menos de 5 nunca se publica'),
    (40::bigint, true, '{"n":null,"suprimido":true}', 'una suprimida sale con n null'),
    (null::bigint, false, '{"n":null,"suprimido":true}', 'sin valor, suprimida')
  ) as v(n, suprimida, esperado, descripcion);

-- =============================================================================
-- 8. Cifras publicas: instantanea con k = 5
-- =============================================================================
-- Solo cuentan los reportes de esta seccion: dentro de la transaccion de la prueba (se
-- revierte al final) los reales anteriores pierden su score vigente y quedan sin origen.
update public.reportes r
   set score_vigente_id = null
  from antifraude.scores s
  join public.analisis a on a.id = s.analisis_id
 where s.id = r.score_vigente_id
   and a.origen_dato = 'real';

-- mes0: inicio del mes en curso de Bogota; en_mes: la mitad de lo que va del mes.
create function pg_temp.mes0() returns timestamptz language sql stable as $f$
  select date_trunc('month', now() at time zone 'America/Bogota') at time zone 'America/Bogota'
$f$;
create function pg_temp.en_mes() returns timestamptz language sql stable as $f$
  select pg_temp.mes0() + (now() - pg_temp.mes0()) / 2
$f$;

-- c0001-c0020 aprobados C.02 y c0021-c0024 aprobados C.14 en el mes en curso; d0001-d0003 en
-- revision del mes anterior; e0001-e0005 simulados aprobados C.14; f0001 sin score.
select pg_temp.reporte(('76000000-0000-4000-8000-0000000c' || lpad(g::text, 4, '0'))::uuid, null, pg_temp.en_mes())
  from generate_series(1, 24) as g;
select pg_temp.reporte(('76000000-0000-4000-8000-0000000d' || lpad(g::text, 4, '0'))::uuid, null,
                       pg_temp.mes0() - interval '1 day')
  from generate_series(1, 3) as g;
select pg_temp.reporte(('76000000-0000-4000-8000-0000000e' || lpad(g::text, 4, '0'))::uuid, null, pg_temp.en_mes())
  from generate_series(1, 5) as g;
select pg_temp.reporte('76000000-0000-4000-8000-0000000f0001', null, pg_temp.en_mes());
select pg_temp.puntuar(('76000000-0000-4000-8000-0000000c' || lpad(g::text, 4, '0'))::uuid, 95, true)
  from generate_series(1, 24) as g;
select pg_temp.puntuar(('76000000-0000-4000-8000-0000000d' || lpad(g::text, 4, '0'))::uuid, 95, true)
  from generate_series(1, 3) as g;
select pg_temp.puntuar(('76000000-0000-4000-8000-0000000e' || lpad(g::text, 4, '0'))::uuid, 95, false)
  from generate_series(1, 5) as g;
select pg_temp.decidir(('76000000-0000-4000-8000-0000000c' || lpad(g::text, 4, '0'))::uuid, 'aprobar',
                       case when g <= 20 then 'C.02' else 'C.14' end)
  from generate_series(1, 24) as g;
select pg_temp.decidir(('76000000-0000-4000-8000-0000000e' || lpad(g::text, 4, '0'))::uuid, 'aprobar', 'C.14')
  from generate_series(1, 5) as g;

insert into t76 (clave, valor) values ('pub', (select public.calcular_estadisticas_publicas()::text));

select is((pg_temp.j('pub') ->> 'k')::int, 5, 'k = greatest(5, k_minimo): con k_minimo 1 la base aplica el piso de 5');
select is(pg_temp.j('pub') -> 'totales',
  '{"recibidos":{"n":25,"suprimido":false},"en_proceso":{"n":null,"suprimido":true},"decididos_por_persona":{"n":null,"suprimido":true},"aprobados":{"n":25,"suprimido":false},"rechazados":{"n":null,"suprimido":true},"no_verificables":{"n":null,"suprimido":true}}'::jsonb,
  'totales: 27 reales con score vigente (sin los 5 simulados ni el sin score) y 24 aprobados, publicados redondeados a 25; en proceso (3), rechazados (0), no verificables (0) y el resto (0) se protegen entre si, y decididos_por_persona se suprime con rechazados');
select is(pg_temp.j('pub') -> 'ultimos_30_dias',
  case when pg_temp.mes0() - interval '1 day' >= now() - interval '30 days'
       then '{"recibidos":{"n":25,"suprimido":false},"en_proceso":{"n":null,"suprimido":true},"decididos_por_persona":{"n":null,"suprimido":true},"aprobados":{"n":25,"suprimido":false},"rechazados":{"n":null,"suprimido":true},"no_verificables":{"n":null,"suprimido":true}}'::jsonb
       else '{"recibidos":{"n":25,"suprimido":false},"en_proceso":{"n":null,"suprimido":true},"decididos_por_persona":{"n":null,"suprimido":true},"aprobados":{"n":null,"suprimido":true},"rechazados":{"n":null,"suprimido":true},"no_verificables":{"n":null,"suprimido":true}}'::jsonb end,
  'ultimos_30_dias: con los 3 en revision dentro de los 30 dias, igual que totales; si no, en_proceso, rechazados, no_verificables y el resto suman 0 y aprobados tambien se suprime');
select is((pg_temp.j('pub') ->> 'mediana_horas_decision_90d')::numeric,
  round((extract(epoch from (now() - pg_temp.en_mes()))::double precision / 3600)::numeric, 1),
  'mediana de horas entre la recepcion y la primera decision humana de los 24 decididos en 90 dias');
select is(pg_temp.j('pub') -> 'integridad',
  '{"expedientes":{"n":25,"suprimido":false},"integros":{"n":25,"suprimido":false}}'::jsonb,
  'integridad: las 27 cadenas se verifican integras (publicadas como 25)');
select is(pg_temp.j('pub') -> 'por_codigo',
  '[{"codigo":"C.02","n":20,"suprimido":false},{"codigo":"C.03","n":null,"suprimido":true},{"codigo":"C.14","n":null,"suprimido":true},{"codigo":"C.24","n":null,"suprimido":true},{"codigo":"B.03","n":null,"suprimido":true},{"codigo":"otros","n":null,"suprimido":true}]'::jsonb,
  'por_codigo: los 4 aprobados C.14 salen suprimidos (los 5 simulados C.14 no cuentan) y C.02 (20) se publica: cinco celdas suprimidas que suman 4 no necesitan mas supresion');
select is(pg_temp.j('pub') -> 'por_mes',
  jsonb_build_array(
    jsonb_build_object('mes', to_char((pg_temp.mes0() - interval '1 day') at time zone 'America/Bogota', 'YYYY-MM'),
                       'recibidos', '{"n":null,"suprimido":true}'::jsonb, 'aprobados', '{"n":null,"suprimido":true}'::jsonb),
    jsonb_build_object('mes', to_char(now() at time zone 'America/Bogota', 'YYYY-MM'),
                       'recibidos', '{"n":null,"suprimido":true}'::jsonb, 'aprobados', '{"n":null,"suprimido":true}'::jsonb)),
  'por_mes: el mes anterior (3 recibidos, 0 aprobados) es la unica celda suprimida de cada columna, asi que el mes en curso (24 y 24) tambien se suprime');
select is(
  (select array_agg(k order by k collate "C") from jsonb_object_keys(pg_temp.j('pub')) as k),
  array['generado_en', 'integridad', 'k', 'mediana_horas_decision_90d', 'por_codigo', 'por_mes', 'totales',
        'ultimos_30_dias', 'version'],
  'la instantanea lleva solo las nueve claves del contrato');
select ok(pg_temp.j('pub')::text !~* '"(score|banda|umbral|motivo|ubicacion|latitud|longitud|placa|reporte_id|numero_expediente|autor_id|ciudad_id|hora)"',
  'sin score, banda, umbral, motivo, geografia, hora ni identificadores');
select is(
  (select e.datos from public.estadisticas_publicas_instantaneas e order by e.generado_en desc, e.id desc limit 1),
  pg_temp.j('pub'), 'calcular_estadisticas_publicas guarda lo que devuelve');

-- k sigue a la configuracion vigente.
update public.configuraciones set vigente_hasta = now() where clave = 'mapa_calor' and vigente_hasta is null;
insert into public.configuraciones (clave, version, valor, descripcion)
select 'mapa_calor', max(version) + 1, '{"version":1,"k_minimo":30}', 'k de prueba 76'
  from public.configuraciones where clave = 'mapa_calor';
insert into t76 (clave, valor) values ('pub_k30', (select public.calcular_estadisticas_publicas()::text));
select is(
  jsonb_build_array(pg_temp.j('pub_k30') -> 'k', pg_temp.j('pub_k30') -> 'totales' -> 'recibidos',
                    pg_temp.j('pub_k30') -> 'por_codigo' -> 0),
  '[30, {"n":null,"suprimido":true}, {"codigo":"C.02","n":null,"suprimido":true}]'::jsonb,
  'k sigue a k_minimo de mapa_calor: con 30, los 27 recibidos y los 20 C.02 salen suprimidos');
update public.configuraciones set vigente_hasta = now() where clave = 'mapa_calor' and vigente_hasta is null;
insert into public.configuraciones (clave, version, valor, descripcion)
select 'mapa_calor', max(version) + 1, '{"version":1,"k_minimo":7}', 'k de prueba 76'
  from public.configuraciones where clave = 'mapa_calor';
insert into t76 (clave, valor) values ('pub_k7', (select public.calcular_estadisticas_publicas()::text));
select is((pg_temp.j('pub_k7') ->> 'k')::int, 10,
  'con k_minimo 7 el umbral es 10: multiplo de 5, para que el redondeo nunca deje un valor exacto');
-- k_minimo 10.0 es un entero en mapa_calor.v1: la instantanea no puede fallar por leerlo. Si el
-- CHECK de la configuracion (pg_jsonschema real) no lo admitiera, el caso no puede darse.
do $$
begin
  update public.configuraciones set vigente_hasta = now() where clave = 'mapa_calor' and vigente_hasta is null;
  begin
    insert into public.configuraciones (clave, version, valor, descripcion)
    select 'mapa_calor', max(version) + 1, '{"version":1,"k_minimo":10.0}', 'k de prueba 76 (10.0)'
      from public.configuraciones where clave = 'mapa_calor';
    insert into t76 (clave, valor) values ('k_10_0', public.calcular_estadisticas_publicas() ->> 'k');
  exception when check_violation then
    insert into t76 (clave, valor) values ('k_10_0', 'no admitido por el CHECK de mapa_calor.v1');
  end;
end
$$;
select ok((select valor from t76 where clave = 'k_10_0') in ('10', 'no admitido por el CHECK de mapa_calor.v1'),
  'un k_minimo escrito como 10.0 se lee sin error y da k = 10');

-- Conserva 48 y la ultima es la que se lee.
insert into public.estadisticas_publicas_instantaneas (generado_en, datos)
select now() - make_interval(hours => g), pg_temp.j('pub')
  from generate_series(1, 50) as g;
insert into t76 (clave, valor) values ('pub_final', (select public.calcular_estadisticas_publicas()::text));
select is((select count(*)::int from public.estadisticas_publicas_instantaneas), 48,
  'la tabla conserva las 48 instantaneas mas recientes');
insert into t76 (clave, valor) values
  ('pub_anon', pg_temp.como('anon', null, $$select public.estadisticas_publicas()::text$$)),
  ('pub_ciudadano', pg_temp.como('authenticated', '76000000-0000-4000-8000-000000000001',
                                 $$select public.estadisticas_publicas()::text$$));
select is(pg_temp.j('pub_anon'), pg_temp.j('pub_final'), 'anon lee la ultima instantanea con estadisticas_publicas()');
select is(pg_temp.j('pub_ciudadano'), pg_temp.j('pub_final'), 'y un ciudadano autenticado tambien');
select matches(pg_temp.como(r, null, $$select public.estadisticas_publicas()::text$$), '^ERROR 42501',
  r || ' no ejecuta estadisticas_publicas')
  from unnest(array['qtpillo_worker', 'qtpillo_api']) as r;
select matches(pg_temp.como(r, s, $$select public.calcular_estadisticas_publicas()::text$$), '^ERROR 42501',
  r || coalesce(' (' || s || ')', '') || ' no calcula la instantanea: solo el propietario y pg_cron')
  from (values ('anon', null), ('authenticated', '76000000-0000-4000-8000-000000000003'),
               ('qtpillo_worker', null), ('qtpillo_api', null)) as v(r, s);

-- =============================================================================
-- 8b. Instantanea con 40 reales = 11 en revision, 20 aprobados (15 C.02 y 5 C.03),
--     3 rechazados y 6 descartados
-- =============================================================================
update public.configuraciones set vigente_hasta = now() where clave = 'mapa_calor' and vigente_hasta is null;
insert into public.configuraciones (clave, version, valor, descripcion)
select 'mapa_calor', max(version) + 1, '{"version":1,"k_minimo":1}', 'k de prueba 76'
  from public.configuraciones where clave = 'mapa_calor';
update public.reportes r
   set score_vigente_id = null
  from antifraude.scores s
  join public.analisis a on a.id = s.analisis_id
 where s.id = r.score_vigente_id
   and a.origen_dato = 'real';
select pg_temp.reporte(('76000000-0000-4000-8000-0000000a' || lpad(g::text, 4, '0'))::uuid, null, pg_temp.en_mes())
  from generate_series(1, 40) as g;
select pg_temp.puntuar(('76000000-0000-4000-8000-0000000a' || lpad(g::text, 4, '0'))::uuid,
                       case when g > 34 then 5 else 95 end, true)
  from generate_series(1, 40) as g;
select pg_temp.decidir(('76000000-0000-4000-8000-0000000a' || lpad(g::text, 4, '0'))::uuid,
                       case when g <= 31 then 'aprobar' else 'rechazar' end::public.accion_decision,
                       case when g <= 26 then 'C.02' when g <= 31 then 'C.03' end)
  from generate_series(12, 34) as g;
select is(
  (select string_agg(estado::text || ':' || n, ',' order by estado::text)
     from (select estado, count(*) as n from public.reportes
            where id::text like '76000000-0000-4000-8000-0000000a%' group by estado) s),
  'aprobado:20,descartado:6,en_revision:11,rechazado:3',
  'fixture: 40 reales, 11 en revision, 20 aprobados, 3 rechazados y 6 descartados');
insert into t76 (clave, valor) values ('pub_40', (select public.calcular_estadisticas_publicas()::text));
select is(pg_temp.j('pub_40') -> 'totales',
  '{"recibidos":{"n":40,"suprimido":false},"en_proceso":{"n":10,"suprimido":false},"decididos_por_persona":{"n":null,"suprimido":true},"aprobados":{"n":20,"suprimido":false},"rechazados":{"n":null,"suprimido":true},"no_verificables":{"n":5,"suprimido":false}}'::jsonb,
  'totales de los 40 reales: rechazados (3) y decididos_por_persona suprimidas; lo publicado va redondeado (11 -> 10, 6 -> 5)');
select is(pg_temp.j('pub_40') -> 'ultimos_30_dias', pg_temp.j('pub_40') -> 'totales',
  'los 40 son de los ultimos 30 dias: el mismo periodo');
select ok(
  (pg_temp.j('pub_40') #>> '{totales,decididos_por_persona,n}') is null
  and (pg_temp.j('pub_40') #>> '{totales,rechazados,n}') is null,
  'no se despeja no_verificables = recibidos - en_proceso - decididos ni rechazados = decididos - aprobados');
select is(pg_temp.j('pub_40') -> 'por_codigo',
  '[{"codigo":"C.02","n":15,"suprimido":false},{"codigo":"C.03","n":null,"suprimido":true},{"codigo":"C.14","n":null,"suprimido":true},{"codigo":"C.24","n":null,"suprimido":true},{"codigo":"B.03","n":null,"suprimido":true},{"codigo":"otros","n":null,"suprimido":true}]'::jsonb,
  'por_codigo: los cuatro codigos en 0 sumarian 0, asi que C.03 (5) tambien se suprime');
select is(pg_temp.j('pub_40') -> 'por_mes',
  jsonb_build_array(jsonb_build_object('mes', to_char(now() at time zone 'America/Bogota', 'YYYY-MM'),
                                       'recibidos', '{"n":40,"suprimido":false}'::jsonb,
                                       'aprobados', '{"n":20,"suprimido":false}'::jsonb)),
  'por_mes: un solo mes con 40 recibidos y 20 aprobados (20 no aprobados): nada que suprimir');
select is(pg_temp.j('pub_40') -> 'integridad',
  '{"expedientes":{"n":40,"suprimido":false},"integros":{"n":40,"suprimido":false}}'::jsonb,
  'integridad: 40 expedientes integros');

-- =============================================================================
-- 9. Salidas frente a su contrato en pg_jsonschema real
-- =============================================================================
select case when current_setting('qtpillo.harness', true) = 'true'
  then skip('pg_jsonschema no disponible en arnes; lo comprueba Supabase', 1)
  else ok(extensions.json_matches_schema('{"$schema":"https://json-schema.org/draft/2020-12/schema","$id":"https://qtpillo.quipux.com/schemas/metricas_operacion.v1.json","title":"metricas_operacion.v1","description":"Métricas de operación del piloto para la pestaña Operación de /backoffice/metricas: salida de public.metricas_operacion(p_origen, p_desde, p_hasta, p_ciudad_id), que solo ejecutan validador y administrador. Un solo origen por respuesta, nunca mezclado (DA-12): el origen de un reporte es el origen_dato del análisis de su score vigente y los reportes sin score vigente se cuentan únicamente en sin_origen. Salvo cola, cada cifra se refiere a los reportes del origen recibidos en el rango (y de la ciudad, si se filtra); días y horas en America/Bogota sobre recibido_en; el rango [desde, hasta] incluye ambos extremos y tiene de 1 a 366 días. Solo conteos, percentiles y códigos de catálogo: sin identificadores de reportes ni datos personales.","type":"object","additionalProperties":false,"required":["version","origen","desde","hasta","ciudad_id","generado_en","volumen","embudo","tiempos","cola","bandas_decision","concordancia","mapa_horario","plataformas","integridad","custodia","sin_origen"],"properties":{"version":{"type":"integer","const":1},"origen":{"type":"string","enum":["real","simulado"]},"desde":{"type":"string","minLength":10,"maxLength":10,"pattern":"^[0-9]{4}-[0-9]{2}-[0-9]{2}$","format":"date"},"hasta":{"type":"string","minLength":10,"maxLength":10,"pattern":"^[0-9]{4}-[0-9]{2}-[0-9]{2}$","format":"date"},"ciudad_id":{"description":"Código DANE de la ciudad filtrada; null sin filtro.","anyOf":[{"type":"string","minLength":5,"maxLength":5,"pattern":"^[0-9]{5}$"},{"type":"null"}]},"generado_en":{"type":"string","minLength":1,"maxLength":40,"format":"date-time"},"volumen":{"description":"Un elemento por día del rango, en orden ascendente, también los días sin reportes: total recibido ese día y su reparto por estado actual.","type":"array","minItems":1,"maxItems":366,"items":{"type":"object","additionalProperties":false,"required":["dia","total","por_estado"],"properties":{"dia":{"type":"string","minLength":10,"maxLength":10,"pattern":"^[0-9]{4}-[0-9]{2}-[0-9]{2}$","format":"date"},"total":{"type":"integer","minimum":0},"por_estado":{"description":"Reportes por estado actual (enum estado_reporte); cada estado presente, con 0 si no hay.","type":"object","additionalProperties":false,"required":["recibido","en_analisis","error_analisis","descartado","en_revision","aprobado","rechazado","devuelto","duplicado","purgado"],"properties":{"recibido":{"type":"integer","minimum":0},"en_analisis":{"type":"integer","minimum":0},"error_analisis":{"type":"integer","minimum":0},"descartado":{"type":"integer","minimum":0},"en_revision":{"type":"integer","minimum":0},"aprobado":{"type":"integer","minimum":0},"rechazado":{"type":"integer","minimum":0},"devuelto":{"type":"integer","minimum":0},"duplicado":{"type":"integer","minimum":0},"purgado":{"type":"integer","minimum":0}}}}}},"embudo":{"description":"Recorrido de los reportes del rango: recibidos; analizados (análisis vigente terminado); y, por estado actual, en_revision (esperan una decisión humana), aprobados, rechazados, devueltos, descartados (No verificable, automático), duplicados y error_analisis.","type":"object","additionalProperties":false,"required":["recibidos","analizados","en_revision","aprobados","rechazados","devueltos","descartados","duplicados","error_analisis"],"properties":{"recibidos":{"type":"integer","minimum":0},"analizados":{"type":"integer","minimum":0},"en_revision":{"type":"integer","minimum":0},"aprobados":{"type":"integer","minimum":0},"rechazados":{"type":"integer","minimum":0},"devueltos":{"type":"integer","minimum":0},"descartados":{"type":"integer","minimum":0},"duplicados":{"type":"integer","minimum":0},"error_analisis":{"type":"integer","minimum":0}}},"tiempos":{"description":"Percentiles 50 y 95 en segundos (percentile_cont) y pares medidos: captura_recepcion (capturado_en que declara el dispositivo hasta recibido_en; las diferencias negativas por reloj adelantado no se cuentan), recepcion_analisis (recibido_en hasta finalizado_en del análisis vigente) y recepcion_decision (recibido_en hasta la primera decisión humana).","type":"object","additionalProperties":false,"required":["captura_recepcion","recepcion_analisis","recepcion_decision"],"properties":{"captura_recepcion":{"description":"p50_s y p95_s en segundos, null cuando n es 0; n es el número de pares medidos.","type":"object","additionalProperties":false,"required":["p50_s","p95_s","n"],"properties":{"p50_s":{"anyOf":[{"type":"number","minimum":0},{"type":"null"}]},"p95_s":{"anyOf":[{"type":"number","minimum":0},{"type":"null"}]},"n":{"type":"integer","minimum":0}}},"recepcion_analisis":{"description":"p50_s y p95_s en segundos, null cuando n es 0; n es el número de pares medidos.","type":"object","additionalProperties":false,"required":["p50_s","p95_s","n"],"properties":{"p50_s":{"anyOf":[{"type":"number","minimum":0},{"type":"null"}]},"p95_s":{"anyOf":[{"type":"number","minimum":0},{"type":"null"}]},"n":{"type":"integer","minimum":0}}},"recepcion_decision":{"description":"p50_s y p95_s en segundos, null cuando n es 0; n es el número de pares medidos.","type":"object","additionalProperties":false,"required":["p50_s","p95_s","n"],"properties":{"p50_s":{"anyOf":[{"type":"number","minimum":0},{"type":"null"}]},"p95_s":{"anyOf":[{"type":"number","minimum":0},{"type":"null"}]},"n":{"type":"integer","minimum":0}}}}},"cola":{"description":"Estado actual de la cola (tabla analisis) del consumidor que produce el origen: worker para real, simulador para simulado. No depende del rango ni de la ciudad. mas_antigua_s: segundos desde creado_en de la corrida pendiente más antigua; null sin pendientes.","type":"object","additionalProperties":false,"required":["consumidor","pendientes","en_proceso","mas_antigua_s"],"properties":{"consumidor":{"type":"string","enum":["worker","simulador"]},"pendientes":{"type":"integer","minimum":0},"en_proceso":{"type":"integer","minimum":0},"mas_antigua_s":{"anyOf":[{"type":"number","minimum":0},{"type":"null"}]}}},"bandas_decision":{"description":"Cruce de la banda del score vigente (decision_umbral; sin_score si no hay) con la acción de la última decisión humana (sin_decision si no hay). Sin repetir el par; un par ausente vale 0.","type":"array","maxItems":20,"items":{"type":"object","additionalProperties":false,"required":["banda","accion","n"],"properties":{"banda":{"type":"string","enum":["descartar","revisar","aceptar","sin_score"]},"accion":{"type":"string","enum":["aprobar","rechazar","devolver","marcar_duplicado","sin_decision"]},"n":{"type":"integer","minimum":0}}}},"concordancia":{"description":"Aprobaciones del rango según el código de la clasificación de IA que la decisión tuvo a la vista (decisiones.clasificacion_ia_id) frente al código confirmado por la persona: n = coincide + corregido + sin_propuesta.","type":"object","additionalProperties":false,"required":["n","coincide","corregido","sin_propuesta"],"properties":{"n":{"type":"integer","minimum":0},"coincide":{"type":"integer","minimum":0},"corregido":{"type":"integer","minimum":0},"sin_propuesta":{"type":"integer","minimum":0}}},"mapa_horario":{"description":"Reportes por día de la semana ISO (1 lunes, 7 domingo) y hora (0 a 23) de recibido_en en Bogotá. Sin repetir la celda; una celda ausente vale 0.","type":"array","maxItems":168,"items":{"type":"object","additionalProperties":false,"required":["dia_semana","hora","n"],"properties":{"dia_semana":{"type":"integer","minimum":1,"maximum":7},"hora":{"type":"integer","minimum":0,"maximum":23},"n":{"type":"integer","minimum":0}}}},"plataformas":{"description":"Reportes por plataforma del dispositivo (metadatos_captura.dispositivo.plataforma agrupada en android, ios, escritorio u otra; desconocida sin ese dato) y vía de captura (reportes.origen_captura). Sin repetir el par; un par ausente vale 0.","type":"array","maxItems":15,"items":{"type":"object","additionalProperties":false,"required":["plataforma","via","n"],"properties":{"plataforma":{"type":"string","enum":["android","ios","escritorio","otra","desconocida"]},"via":{"type":"string","enum":["live","galeria","desconocido"]},"n":{"type":"integer","minimum":0}}}},"integridad":{"description":"Expedientes del rango con la cadena de custodia verificada por verificar_cadena() y cuántos resultaron íntegros (integros no supera expedientes).","type":"object","additionalProperties":false,"required":["expedientes","integros"],"properties":{"expedientes":{"type":"integer","minimum":0},"integros":{"type":"integer","minimum":0}}},"custodia":{"description":"sellos: sellos de tiempo (sellos_tiempo) de los reportes del rango por estado; firmas: eventos decision_registrada firmados con Ed25519 o pendientes de firma.","type":"object","additionalProperties":false,"required":["sellos","firmas"],"properties":{"sellos":{"type":"object","additionalProperties":false,"required":["pendiente","confirmado","fallido"],"properties":{"pendiente":{"type":"integer","minimum":0},"confirmado":{"type":"integer","minimum":0},"fallido":{"type":"integer","minimum":0}}},"firmas":{"type":"object","additionalProperties":false,"required":["firmadas","pendientes"],"properties":{"firmadas":{"type":"integer","minimum":0},"pendientes":{"type":"integer","minimum":0}}}}},"sin_origen":{"description":"Reportes del rango (y de la ciudad) sin score vigente y, por tanto, sin origen: no entran en ninguna otra cifra de la respuesta y son los mismos para real y simulado.","type":"object","additionalProperties":false,"required":["reportes"],"properties":{"reportes":{"type":"integer","minimum":0}}}},"$defs":{"dia":{"type":"string","minLength":10,"maxLength":10,"pattern":"^[0-9]{4}-[0-9]{2}-[0-9]{2}$","format":"date"},"conteo":{"type":"integer","minimum":0},"segundos":{"anyOf":[{"type":"number","minimum":0},{"type":"null"}]},"tiempo":{"description":"p50_s y p95_s en segundos, null cuando n es 0; n es el número de pares medidos.","type":"object","additionalProperties":false,"required":["p50_s","p95_s","n"],"properties":{"p50_s":{"anyOf":[{"type":"number","minimum":0},{"type":"null"}]},"p95_s":{"anyOf":[{"type":"number","minimum":0},{"type":"null"}]},"n":{"type":"integer","minimum":0}}},"por_estado":{"description":"Reportes por estado actual (enum estado_reporte); cada estado presente, con 0 si no hay.","type":"object","additionalProperties":false,"required":["recibido","en_analisis","error_analisis","descartado","en_revision","aprobado","rechazado","devuelto","duplicado","purgado"],"properties":{"recibido":{"type":"integer","minimum":0},"en_analisis":{"type":"integer","minimum":0},"error_analisis":{"type":"integer","minimum":0},"descartado":{"type":"integer","minimum":0},"en_revision":{"type":"integer","minimum":0},"aprobado":{"type":"integer","minimum":0},"rechazado":{"type":"integer","minimum":0},"devuelto":{"type":"integer","minimum":0},"duplicado":{"type":"integer","minimum":0},"purgado":{"type":"integer","minimum":0}}}}}'::json, pg_temp.j(c)::json),
          c || ' cumple metricas_operacion.v1') end
  from unnest(array['op_real', 'op_simulado', 'op_sin_ciudad', 'op_hasta_13']) as c;
select case when current_setting('qtpillo.harness', true) = 'true'
  then skip('pg_jsonschema no disponible en arnes; lo comprueba Supabase', 1)
  else ok(extensions.json_matches_schema('{"$schema":"https://json-schema.org/draft/2020-12/schema","$id":"https://qtpillo.quipux.com/schemas/metricas_uso.v1.json","title":"metricas_uso.v1","description":"Métricas de uso de la interfaz ciudadana para la pestaña Uso de la app de /backoffice/metricas: salida de public.metricas_uso(p_desde, p_hasta), que solo ejecutan validador y administrador, calculada sobre public.eventos_uso (lotes eventos_uso.v1). Solo cuentan las visitas que permitieron la medición; una visita es una carga de la app (visita_id distinto), no una persona. Días en America/Bogota sobre recibido_en; el rango [desde, hasta] incluye ambos extremos y tiene de 1 a 366 días (los eventos se conservan 90 días). Las listas cerradas de ruta, paso, métrica, preferencia y resultado son las de eventos_uso.v1.","type":"object","additionalProperties":false,"required":["version","desde","hasta","generado_en","visitas","vistas","embudo_captura","vitales","errores","accesibilidad","verificacion"],"properties":{"version":{"type":"integer","const":1},"desde":{"type":"string","minLength":10,"maxLength":10,"pattern":"^[0-9]{4}-[0-9]{2}-[0-9]{2}$","format":"date"},"hasta":{"type":"string","minLength":10,"maxLength":10,"pattern":"^[0-9]{4}-[0-9]{2}-[0-9]{2}$","format":"date"},"generado_en":{"type":"string","minLength":1,"maxLength":40,"format":"date-time"},"visitas":{"description":"Visitas del rango: total, por día (un elemento por día del rango, en orden ascendente, también los días sin visitas) y su reparto por plataforma, modo y pantalla del contexto de la visita.","type":"object","additionalProperties":false,"required":["total","por_dia","por_plataforma","por_modo","por_pantalla"],"properties":{"total":{"type":"integer","minimum":0},"por_dia":{"type":"array","minItems":1,"maxItems":366,"items":{"type":"object","additionalProperties":false,"required":["dia","visitas"],"properties":{"dia":{"type":"string","minLength":10,"maxLength":10,"pattern":"^[0-9]{4}-[0-9]{2}-[0-9]{2}$","format":"date"},"visitas":{"type":"integer","minimum":0}}}},"por_plataforma":{"type":"object","additionalProperties":false,"required":["android","ios","escritorio","otra"],"properties":{"android":{"type":"integer","minimum":0},"ios":{"type":"integer","minimum":0},"escritorio":{"type":"integer","minimum":0},"otra":{"type":"integer","minimum":0}}},"por_modo":{"type":"object","additionalProperties":false,"required":["app","navegador"],"properties":{"app":{"type":"integer","minimum":0},"navegador":{"type":"integer","minimum":0}}},"por_pantalla":{"type":"object","additionalProperties":false,"required":["movil","tableta","escritorio"],"properties":{"movil":{"type":"integer","minimum":0},"tableta":{"type":"integer","minimum":0},"escritorio":{"type":"integer","minimum":0}}}}},"vistas":{"description":"Eventos vista por patrón de ruta. Sin repetir ruta; una ruta ausente vale 0.","type":"array","maxItems":21,"items":{"type":"object","additionalProperties":false,"required":["ruta","n"],"properties":{"ruta":{"type":"string","enum":["/","/reportar","/mis-reportes","/mis-reportes/:id","/mis-reportes/:id/comprobante","/mi-cuenta","/infracciones","/infracciones/pico-y-placa","/infracciones/transparencia","/verificar","/verificar/:expediente","/privacidad","/privacidad/politica","/terminos","/derechos-de-autor","/accesibilidad","/como-funciona","/transparencia","/contacto","/mapa-del-sitio","otra"]},"n":{"type":"integer","minimum":0}}}},"embudo_captura":{"description":"Visitas que alcanzaron cada paso de la captura. Sin repetir paso; un paso ausente vale 0.","type":"array","maxItems":10,"items":{"type":"object","additionalProperties":false,"required":["paso","visitas"],"properties":{"paso":{"type":"string","enum":["abrir","aviso_aceptado","camara_concedida","camara_denegada","foto_tomada","vehiculo_detector","vehiculo_manual","envio_directo","envio_en_cola","envio_confirmado"]},"visitas":{"type":"integer","minimum":0}}}},"vitales":{"description":"Percentil 75 (percentile_cont(0.75)) de cada Web Vital por ruta, en milisegundos salvo CLS, que no tiene unidad; n es el número de mediciones. Solo pares con mediciones, sin repetir el par.","type":"array","maxItems":105,"items":{"type":"object","additionalProperties":false,"required":["metrica","ruta","p75","n"],"properties":{"metrica":{"type":"string","enum":["LCP","INP","CLS","FCP","TTFB"]},"ruta":{"type":"string","enum":["/","/reportar","/mis-reportes","/mis-reportes/:id","/mis-reportes/:id/comprobante","/mi-cuenta","/infracciones","/infracciones/pico-y-placa","/infracciones/transparencia","/verificar","/verificar/:expediente","/privacidad","/privacidad/politica","/terminos","/derechos-de-autor","/accesibilidad","/como-funciona","/transparencia","/contacto","/mapa-del-sitio","otra"]},"p75":{"type":"number","minimum":0,"maximum":600000},"n":{"type":"integer","minimum":1}}}},"errores":{"description":"Eventos error por código de la interfaz, de mayor a menor; como máximo los 100 más frecuentes.","type":"array","maxItems":100,"items":{"type":"object","additionalProperties":false,"required":["codigo","n"],"properties":{"codigo":{"type":"string","minLength":5,"maxLength":67,"pattern":"^[A-Z]{2,4}(-[A-Z0-9]{2,20}){1,3}$"},"n":{"type":"integer","minimum":0}}}},"accesibilidad":{"description":"Visitas con cada preferencia de accesibilidad activa (adopción). Sin repetir preferencia; una preferencia ausente vale 0.","type":"array","maxItems":9,"items":{"type":"object","additionalProperties":false,"required":["preferencia","visitas"],"properties":{"preferencia":{"type":"string","enum":["texto_grande","texto_muy_grande","texto_maximo","contraste_alto","espaciado_amplio","enlaces_subrayados","movimiento_reducido","lectura_facil","lector_voz"]},"visitas":{"type":"integer","minimum":0}}}},"verificacion":{"description":"Eventos verificacion por resultado. Sin repetir resultado; un resultado ausente vale 0.","type":"array","maxItems":4,"items":{"type":"object","additionalProperties":false,"required":["resultado","n"],"properties":{"resultado":{"type":"string","enum":["integra","alterada","no_encontrado","error"]},"n":{"type":"integer","minimum":0}}}}},"$defs":{"dia":{"type":"string","minLength":10,"maxLength":10,"pattern":"^[0-9]{4}-[0-9]{2}-[0-9]{2}$","format":"date"},"conteo":{"type":"integer","minimum":0},"ruta":{"type":"string","enum":["/","/reportar","/mis-reportes","/mis-reportes/:id","/mis-reportes/:id/comprobante","/mi-cuenta","/infracciones","/infracciones/pico-y-placa","/infracciones/transparencia","/verificar","/verificar/:expediente","/privacidad","/privacidad/politica","/terminos","/derechos-de-autor","/accesibilidad","/como-funciona","/transparencia","/contacto","/mapa-del-sitio","otra"]},"paso":{"type":"string","enum":["abrir","aviso_aceptado","camara_concedida","camara_denegada","foto_tomada","vehiculo_detector","vehiculo_manual","envio_directo","envio_en_cola","envio_confirmado"]},"metrica":{"type":"string","enum":["LCP","INP","CLS","FCP","TTFB"]},"preferencia":{"type":"string","enum":["texto_grande","texto_muy_grande","texto_maximo","contraste_alto","espaciado_amplio","enlaces_subrayados","movimiento_reducido","lectura_facil","lector_voz"]},"resultado":{"type":"string","enum":["integra","alterada","no_encontrado","error"]}}}'::json, pg_temp.j('uso')::json),
          'uso cumple metricas_uso.v1') end;
select case when current_setting('qtpillo.harness', true) = 'true'
  then skip('pg_jsonschema no disponible en arnes; lo comprueba Supabase', 1)
  else ok(extensions.json_matches_schema('{"$schema":"https://json-schema.org/draft/2020-12/schema","$id":"https://qtpillo.quipux.com/schemas/estadisticas_publicas.v1.json","title":"estadisticas_publicas.v1","description":"Instantánea pública de las cifras del piloto (QTPillo en cifras y datos abiertos de /transparencia, resumen de la portada). La calcula public.calcular_estadisticas_publicas() cada hora (pg_cron) y la guarda en public.estadisticas_publicas_instantaneas.datos, cuyo CHECK es copia literal de este esquema expandido; anon y authenticated leen la última con public.estadisticas_publicas(). Solo cuentan los reportes de origen real, con el origen de metricas_operacion.v1 (el origen_dato del análisis de su score vigente, DA-67): los simulados y los que aún no tienen score vigente no se publican. totales cuenta todos esos reportes y ultimos_30_dias los recibidos en los últimos 30 días, ambos por su estado actual (un reporte purgado por la retención cuenta con el estado que tenía al purgarse). Cada cifra es un objeto {n, suprimido}: con menos de k reportes, o cuando la supresión complementaria la oculta porque restando cifras publicadas se podría deducir una celda suprimida, sale con n null y suprimido true. Toda n publicada está redondeada al múltiplo de 5 más cercano y nunca es menor que 5, así que las cifras de una desagregación no tienen por qué sumar su total. Sin score, banda, umbral, motivo, geografía, hora del día ni identificadores.","type":"object","additionalProperties":false,"required":["version","generado_en","k","totales","ultimos_30_dias","mediana_horas_decision_90d","integridad","por_codigo","por_mes"],"properties":{"version":{"type":"integer","const":1},"generado_en":{"type":"string","minLength":1,"maxLength":40,"format":"date-time"},"k":{"description":"Mínimo de reportes para publicar una cifra: greatest(5, k_minimo) con k_minimo de la configuración mapa_calor (mapa_calor.v1), redondeado hacia arriba a múltiplo de 5 para que el redondeo de las cifras nunca revele un valor exacto.","type":"integer","minimum":5,"maximum":100},"totales":{"description":"recibidos: reportes recibidos; en_proceso: aún sin resultado; decididos_por_persona: con una decisión humana que cerró el reporte; aprobados; rechazados; no_verificables: descartados por el análisis automático (estado descartado). en_proceso, aprobados, rechazados, no_verificables y un resto que nunca se publica (duplicados) reparten recibidos, y la supresión complementaria se aplica sobre ese reparto. decididos_por_persona (aprobados, rechazados y duplicados marcados por una persona) sale suprimida si lo está aprobados o rechazados o si esos duplicados son menos de k.","type":"object","additionalProperties":false,"required":["recibidos","en_proceso","decididos_por_persona","aprobados","rechazados","no_verificables"],"properties":{"recibidos":{"description":"n redondeado al múltiplo de 5 más cercano, de al menos 5, con suprimido false; o n null con suprimido true.","oneOf":[{"type":"object","additionalProperties":false,"required":["n","suprimido"],"properties":{"n":{"type":"integer","minimum":5},"suprimido":{"type":"boolean","const":false}}},{"type":"object","additionalProperties":false,"required":["n","suprimido"],"properties":{"n":{"type":"null"},"suprimido":{"type":"boolean","const":true}}}]},"en_proceso":{"description":"n redondeado al múltiplo de 5 más cercano, de al menos 5, con suprimido false; o n null con suprimido true.","oneOf":[{"type":"object","additionalProperties":false,"required":["n","suprimido"],"properties":{"n":{"type":"integer","minimum":5},"suprimido":{"type":"boolean","const":false}}},{"type":"object","additionalProperties":false,"required":["n","suprimido"],"properties":{"n":{"type":"null"},"suprimido":{"type":"boolean","const":true}}}]},"decididos_por_persona":{"description":"n redondeado al múltiplo de 5 más cercano, de al menos 5, con suprimido false; o n null con suprimido true.","oneOf":[{"type":"object","additionalProperties":false,"required":["n","suprimido"],"properties":{"n":{"type":"integer","minimum":5},"suprimido":{"type":"boolean","const":false}}},{"type":"object","additionalProperties":false,"required":["n","suprimido"],"properties":{"n":{"type":"null"},"suprimido":{"type":"boolean","const":true}}}]},"aprobados":{"description":"n redondeado al múltiplo de 5 más cercano, de al menos 5, con suprimido false; o n null con suprimido true.","oneOf":[{"type":"object","additionalProperties":false,"required":["n","suprimido"],"properties":{"n":{"type":"integer","minimum":5},"suprimido":{"type":"boolean","const":false}}},{"type":"object","additionalProperties":false,"required":["n","suprimido"],"properties":{"n":{"type":"null"},"suprimido":{"type":"boolean","const":true}}}]},"rechazados":{"description":"n redondeado al múltiplo de 5 más cercano, de al menos 5, con suprimido false; o n null con suprimido true.","oneOf":[{"type":"object","additionalProperties":false,"required":["n","suprimido"],"properties":{"n":{"type":"integer","minimum":5},"suprimido":{"type":"boolean","const":false}}},{"type":"object","additionalProperties":false,"required":["n","suprimido"],"properties":{"n":{"type":"null"},"suprimido":{"type":"boolean","const":true}}}]},"no_verificables":{"description":"n redondeado al múltiplo de 5 más cercano, de al menos 5, con suprimido false; o n null con suprimido true.","oneOf":[{"type":"object","additionalProperties":false,"required":["n","suprimido"],"properties":{"n":{"type":"integer","minimum":5},"suprimido":{"type":"boolean","const":false}}},{"type":"object","additionalProperties":false,"required":["n","suprimido"],"properties":{"n":{"type":"null"},"suprimido":{"type":"boolean","const":true}}}]}}},"ultimos_30_dias":{"description":"recibidos: reportes recibidos; en_proceso: aún sin resultado; decididos_por_persona: con una decisión humana que cerró el reporte; aprobados; rechazados; no_verificables: descartados por el análisis automático (estado descartado). en_proceso, aprobados, rechazados, no_verificables y un resto que nunca se publica (duplicados) reparten recibidos, y la supresión complementaria se aplica sobre ese reparto. decididos_por_persona (aprobados, rechazados y duplicados marcados por una persona) sale suprimida si lo está aprobados o rechazados o si esos duplicados son menos de k.","type":"object","additionalProperties":false,"required":["recibidos","en_proceso","decididos_por_persona","aprobados","rechazados","no_verificables"],"properties":{"recibidos":{"description":"n redondeado al múltiplo de 5 más cercano, de al menos 5, con suprimido false; o n null con suprimido true.","oneOf":[{"type":"object","additionalProperties":false,"required":["n","suprimido"],"properties":{"n":{"type":"integer","minimum":5},"suprimido":{"type":"boolean","const":false}}},{"type":"object","additionalProperties":false,"required":["n","suprimido"],"properties":{"n":{"type":"null"},"suprimido":{"type":"boolean","const":true}}}]},"en_proceso":{"description":"n redondeado al múltiplo de 5 más cercano, de al menos 5, con suprimido false; o n null con suprimido true.","oneOf":[{"type":"object","additionalProperties":false,"required":["n","suprimido"],"properties":{"n":{"type":"integer","minimum":5},"suprimido":{"type":"boolean","const":false}}},{"type":"object","additionalProperties":false,"required":["n","suprimido"],"properties":{"n":{"type":"null"},"suprimido":{"type":"boolean","const":true}}}]},"decididos_por_persona":{"description":"n redondeado al múltiplo de 5 más cercano, de al menos 5, con suprimido false; o n null con suprimido true.","oneOf":[{"type":"object","additionalProperties":false,"required":["n","suprimido"],"properties":{"n":{"type":"integer","minimum":5},"suprimido":{"type":"boolean","const":false}}},{"type":"object","additionalProperties":false,"required":["n","suprimido"],"properties":{"n":{"type":"null"},"suprimido":{"type":"boolean","const":true}}}]},"aprobados":{"description":"n redondeado al múltiplo de 5 más cercano, de al menos 5, con suprimido false; o n null con suprimido true.","oneOf":[{"type":"object","additionalProperties":false,"required":["n","suprimido"],"properties":{"n":{"type":"integer","minimum":5},"suprimido":{"type":"boolean","const":false}}},{"type":"object","additionalProperties":false,"required":["n","suprimido"],"properties":{"n":{"type":"null"},"suprimido":{"type":"boolean","const":true}}}]},"rechazados":{"description":"n redondeado al múltiplo de 5 más cercano, de al menos 5, con suprimido false; o n null con suprimido true.","oneOf":[{"type":"object","additionalProperties":false,"required":["n","suprimido"],"properties":{"n":{"type":"integer","minimum":5},"suprimido":{"type":"boolean","const":false}}},{"type":"object","additionalProperties":false,"required":["n","suprimido"],"properties":{"n":{"type":"null"},"suprimido":{"type":"boolean","const":true}}}]},"no_verificables":{"description":"n redondeado al múltiplo de 5 más cercano, de al menos 5, con suprimido false; o n null con suprimido true.","oneOf":[{"type":"object","additionalProperties":false,"required":["n","suprimido"],"properties":{"n":{"type":"integer","minimum":5},"suprimido":{"type":"boolean","const":false}}},{"type":"object","additionalProperties":false,"required":["n","suprimido"],"properties":{"n":{"type":"null"},"suprimido":{"type":"boolean","const":true}}}]}}},"mediana_horas_decision_90d":{"description":"Mediana, en horas, entre la recepción y la primera decisión humana de los reportes decididos por una persona en los últimos 90 días; null cuando fueron menos de k.","anyOf":[{"type":"number","minimum":0},{"type":"null"}]},"integridad":{"description":"Expedientes con la cadena de custodia verificada (verificar_cadena()) y cuántos resultaron íntegros.","type":"object","additionalProperties":false,"required":["expedientes","integros"],"properties":{"expedientes":{"description":"n redondeado al múltiplo de 5 más cercano, de al menos 5, con suprimido false; o n null con suprimido true.","oneOf":[{"type":"object","additionalProperties":false,"required":["n","suprimido"],"properties":{"n":{"type":"integer","minimum":5},"suprimido":{"type":"boolean","const":false}}},{"type":"object","additionalProperties":false,"required":["n","suprimido"],"properties":{"n":{"type":"null"},"suprimido":{"type":"boolean","const":true}}}]},"integros":{"description":"n redondeado al múltiplo de 5 más cercano, de al menos 5, con suprimido false; o n null con suprimido true.","oneOf":[{"type":"object","additionalProperties":false,"required":["n","suprimido"],"properties":{"n":{"type":"integer","minimum":5},"suprimido":{"type":"boolean","const":false}}},{"type":"object","additionalProperties":false,"required":["n","suprimido"],"properties":{"n":{"type":"null"},"suprimido":{"type":"boolean","const":true}}}]}}},"por_codigo":{"description":"Reportes aprobados por código de infracción confirmado (Res. 3027/2010); otros agrupa los códigos fuera de la lista. Sin repetir código.","type":"array","maxItems":6,"items":{"oneOf":[{"type":"object","additionalProperties":false,"required":["codigo","n","suprimido"],"properties":{"codigo":{"type":"string","enum":["C.02","C.03","C.14","C.24","B.03","otros"]},"n":{"type":"integer","minimum":5},"suprimido":{"type":"boolean","const":false}}},{"type":"object","additionalProperties":false,"required":["codigo","n","suprimido"],"properties":{"codigo":{"type":"string","enum":["C.02","C.03","C.14","C.24","B.03","otros"]},"n":{"type":"null"},"suprimido":{"type":"boolean","const":true}}}]}},"por_mes":{"description":"Hasta seis meses calendario de Bogotá, en orden ascendente y sin repetir: reportes recibidos en el mes y cuántos de ellos están aprobados.","type":"array","maxItems":6,"items":{"type":"object","additionalProperties":false,"required":["mes","recibidos","aprobados"],"properties":{"mes":{"type":"string","minLength":7,"maxLength":7,"pattern":"^[0-9]{4}-(0[1-9]|1[0-2])$"},"recibidos":{"description":"n redondeado al múltiplo de 5 más cercano, de al menos 5, con suprimido false; o n null con suprimido true.","oneOf":[{"type":"object","additionalProperties":false,"required":["n","suprimido"],"properties":{"n":{"type":"integer","minimum":5},"suprimido":{"type":"boolean","const":false}}},{"type":"object","additionalProperties":false,"required":["n","suprimido"],"properties":{"n":{"type":"null"},"suprimido":{"type":"boolean","const":true}}}]},"aprobados":{"description":"n redondeado al múltiplo de 5 más cercano, de al menos 5, con suprimido false; o n null con suprimido true.","oneOf":[{"type":"object","additionalProperties":false,"required":["n","suprimido"],"properties":{"n":{"type":"integer","minimum":5},"suprimido":{"type":"boolean","const":false}}},{"type":"object","additionalProperties":false,"required":["n","suprimido"],"properties":{"n":{"type":"null"},"suprimido":{"type":"boolean","const":true}}}]}}}}},"$defs":{"cifra":{"description":"n redondeado al múltiplo de 5 más cercano, de al menos 5, con suprimido false; o n null con suprimido true.","oneOf":[{"type":"object","additionalProperties":false,"required":["n","suprimido"],"properties":{"n":{"type":"integer","minimum":5},"suprimido":{"type":"boolean","const":false}}},{"type":"object","additionalProperties":false,"required":["n","suprimido"],"properties":{"n":{"type":"null"},"suprimido":{"type":"boolean","const":true}}}]},"cifras_periodo":{"description":"recibidos: reportes recibidos; en_proceso: aún sin resultado; decididos_por_persona: con una decisión humana que cerró el reporte; aprobados; rechazados; no_verificables: descartados por el análisis automático (estado descartado). en_proceso, aprobados, rechazados, no_verificables y un resto que nunca se publica (duplicados) reparten recibidos, y la supresión complementaria se aplica sobre ese reparto. decididos_por_persona (aprobados, rechazados y duplicados marcados por una persona) sale suprimida si lo está aprobados o rechazados o si esos duplicados son menos de k.","type":"object","additionalProperties":false,"required":["recibidos","en_proceso","decididos_por_persona","aprobados","rechazados","no_verificables"],"properties":{"recibidos":{"description":"n redondeado al múltiplo de 5 más cercano, de al menos 5, con suprimido false; o n null con suprimido true.","oneOf":[{"type":"object","additionalProperties":false,"required":["n","suprimido"],"properties":{"n":{"type":"integer","minimum":5},"suprimido":{"type":"boolean","const":false}}},{"type":"object","additionalProperties":false,"required":["n","suprimido"],"properties":{"n":{"type":"null"},"suprimido":{"type":"boolean","const":true}}}]},"en_proceso":{"description":"n redondeado al múltiplo de 5 más cercano, de al menos 5, con suprimido false; o n null con suprimido true.","oneOf":[{"type":"object","additionalProperties":false,"required":["n","suprimido"],"properties":{"n":{"type":"integer","minimum":5},"suprimido":{"type":"boolean","const":false}}},{"type":"object","additionalProperties":false,"required":["n","suprimido"],"properties":{"n":{"type":"null"},"suprimido":{"type":"boolean","const":true}}}]},"decididos_por_persona":{"description":"n redondeado al múltiplo de 5 más cercano, de al menos 5, con suprimido false; o n null con suprimido true.","oneOf":[{"type":"object","additionalProperties":false,"required":["n","suprimido"],"properties":{"n":{"type":"integer","minimum":5},"suprimido":{"type":"boolean","const":false}}},{"type":"object","additionalProperties":false,"required":["n","suprimido"],"properties":{"n":{"type":"null"},"suprimido":{"type":"boolean","const":true}}}]},"aprobados":{"description":"n redondeado al múltiplo de 5 más cercano, de al menos 5, con suprimido false; o n null con suprimido true.","oneOf":[{"type":"object","additionalProperties":false,"required":["n","suprimido"],"properties":{"n":{"type":"integer","minimum":5},"suprimido":{"type":"boolean","const":false}}},{"type":"object","additionalProperties":false,"required":["n","suprimido"],"properties":{"n":{"type":"null"},"suprimido":{"type":"boolean","const":true}}}]},"rechazados":{"description":"n redondeado al múltiplo de 5 más cercano, de al menos 5, con suprimido false; o n null con suprimido true.","oneOf":[{"type":"object","additionalProperties":false,"required":["n","suprimido"],"properties":{"n":{"type":"integer","minimum":5},"suprimido":{"type":"boolean","const":false}}},{"type":"object","additionalProperties":false,"required":["n","suprimido"],"properties":{"n":{"type":"null"},"suprimido":{"type":"boolean","const":true}}}]},"no_verificables":{"description":"n redondeado al múltiplo de 5 más cercano, de al menos 5, con suprimido false; o n null con suprimido true.","oneOf":[{"type":"object","additionalProperties":false,"required":["n","suprimido"],"properties":{"n":{"type":"integer","minimum":5},"suprimido":{"type":"boolean","const":false}}},{"type":"object","additionalProperties":false,"required":["n","suprimido"],"properties":{"n":{"type":"null"},"suprimido":{"type":"boolean","const":true}}}]}}},"fila_codigo":{"oneOf":[{"type":"object","additionalProperties":false,"required":["codigo","n","suprimido"],"properties":{"codigo":{"type":"string","enum":["C.02","C.03","C.14","C.24","B.03","otros"]},"n":{"type":"integer","minimum":5},"suprimido":{"type":"boolean","const":false}}},{"type":"object","additionalProperties":false,"required":["codigo","n","suprimido"],"properties":{"codigo":{"type":"string","enum":["C.02","C.03","C.14","C.24","B.03","otros"]},"n":{"type":"null"},"suprimido":{"type":"boolean","const":true}}}]},"fila_mes":{"type":"object","additionalProperties":false,"required":["mes","recibidos","aprobados"],"properties":{"mes":{"type":"string","minLength":7,"maxLength":7,"pattern":"^[0-9]{4}-(0[1-9]|1[0-2])$"},"recibidos":{"description":"n redondeado al múltiplo de 5 más cercano, de al menos 5, con suprimido false; o n null con suprimido true.","oneOf":[{"type":"object","additionalProperties":false,"required":["n","suprimido"],"properties":{"n":{"type":"integer","minimum":5},"suprimido":{"type":"boolean","const":false}}},{"type":"object","additionalProperties":false,"required":["n","suprimido"],"properties":{"n":{"type":"null"},"suprimido":{"type":"boolean","const":true}}}]},"aprobados":{"description":"n redondeado al múltiplo de 5 más cercano, de al menos 5, con suprimido false; o n null con suprimido true.","oneOf":[{"type":"object","additionalProperties":false,"required":["n","suprimido"],"properties":{"n":{"type":"integer","minimum":5},"suprimido":{"type":"boolean","const":false}}},{"type":"object","additionalProperties":false,"required":["n","suprimido"],"properties":{"n":{"type":"null"},"suprimido":{"type":"boolean","const":true}}}]}}}}}'::json, pg_temp.j(c)::json),
          c || ' cumple estadisticas_publicas.v1') end
  from unnest(array['pub', 'pub_k30', 'pub_k7', 'pub_final', 'pub_40']) as c;

select * from finish();
rollback;

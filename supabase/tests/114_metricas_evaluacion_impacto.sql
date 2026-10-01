-- =============================================================================
-- QTPillo · test 114 · metricas de evaluacion continua e impacto
-- Cubre SQ-01, SQ-02, SQ-03, SQ-04, SQ-05, SQ-06, SQ-07, SQ-08, SQ-09 y SQ-10
-- (sdd/reto1-metricas-evaluacion-impacto/spec; DA-67, DA-79, DA-80) · valida lote 114
-- Garantia: metricas_evaluacion_continua, metricas_impacto y metricas_guardas son SECURITY
-- DEFINER y metricas_universo SECURITY INVOKER, las cuatro STABLE y con search_path vacio;
-- solo authenticated ejecuta las dos RPC y ningun rol de cliente ni de conexion ejecuta
-- metricas_guardas ni metricas_universo. Las dos RPC rechazan en orden: 42501
-- metricas_no_autorizadas fuera de validacion y administracion (aun con parametros
-- invalidos), P0001 origen_invalido, rango_fechas_invalido (fechas nulas, invertidas o mas
-- de 366 dias) y ciudad_invalida. El universo son los reportes
-- recibidos en los dias de Bogota del rango (extremos incluidos), de la ciudad si se
-- filtra, cuyo score vigente sale de un analisis del origen pedido; real y simulado nunca
-- se mezclan y los reportes sin score vigente solo cuentan en universo.sin_origen, igual
-- para los dos origenes. resultado sale del estado (el previo a purgado para un purgado),
-- de la ultima decision para el duplicado y motivo solo acompana a rechazado y devuelto.
-- La evaluacion continua entrega triage por bins, umbrales del perfil, concordancia de la
-- clasificacion sobre la ultima decision, guardrails por fuente, costo de todas las
-- corridas del origen, etapas y duracion de los analisis vigentes, salud de senales con la
-- politica efectiva del perfil del score vigente mas reciente del universo y lectura de
-- placa; impacto entrega flujo, infracciones por propuesta principal y
-- confirmacion, vehiculos, ciudadania con tramos y reincidencia siempre completos,
-- placas y decisiones, en cifras exactas. Ninguna salida contiene uuid, placa, correo ni
-- texto libre, y ninguna recalcula verificar_cadena().
-- En el arnes pg_jsonschema es un stub: la validacion de las salidas contra
-- metricas_evaluacion_continua.v1 y metricas_impacto.v1 se omite con skip y corre en
-- Supabase con la copia literal de cada contrato.
-- =============================================================================
begin;
select plan(144);

-- Configuracion de prueba, revertida con el ROLLBACK final: este archivo crea mas reportes por
-- autor que el limite de ingesta sembrado.
update public.configuraciones set vigente_hasta = now()
 where clave = 'limites_ingesta' and vigente_hasta is null;
insert into public.configuraciones (clave, version, valor, descripcion)
select 'limites_ingesta', max(version) + 1,
       '{"version":1,"ventana_minutos":60,"max_por_autor":1000,"max_por_dispositivo":1000}',
       'limite de prueba 114'
  from public.configuraciones where clave = 'limites_ingesta';

-- 1 ciudadano registrado · 2 validador · 3 administrador · 4 ciudadano con sesion anonima
-- 5 ciudadano registrado con un reporte anterior al rango · 6 y 7 ciudadanos registrados
insert into auth.users (instance_id, id, aud, role, email, created_at, updated_at, is_anonymous)
select '00000000-0000-0000-0000-000000000000', ('11400000-0000-4000-8000-00000000000' || n)::uuid,
       'authenticated', 'authenticated', case when n = 4 then null else 'u' || n || '@t114.test' end,
       now(), now(), n = 4
  from generate_series(1, 7) as n
on conflict (id) do nothing;
update public.perfiles set rol = 'validador'     where id = '11400000-0000-4000-8000-000000000002';
update public.perfiles set rol = 'administrador' where id = '11400000-0000-4000-8000-000000000003';

-- Dos perfiles de prueba en borrador con los pesos, umbrales, bandas y regla del perfil
-- vigente: perfil-2099-01-v1 con el pipeline de perfil-2026-09-v6 (moire_fft bloqueante) y
-- perfil-2099-01-v2 con el de perfil-2026-09-v7 (moire_fft degradante, ia_generada_prob
-- bloqueante). La politica de las senales la fija el perfil del score vigente mas reciente.
create temp table p114 (clave text primary key, id uuid);
with v as (select * from antifraude.perfiles_ejecucion where id = (select perfil_id from antifraude.perfil_vigente())),
ins as (
  insert into antifraude.perfiles_ejecucion (clave, estado, configuracion_pipeline_id, configuracion_pesos_id,
                                             configuracion_umbrales_id, configuracion_bandas_id, regla_agregacion, notas)
  select x.clave, 'borrador',
         (select p.configuracion_pipeline_id from antifraude.perfiles_ejecucion p where p.clave = x.pipeline_de),
         v.configuracion_pesos_id, v.configuracion_umbrales_id, v.configuracion_bandas_id, v.regla_agregacion,
         'perfil de prueba 114'
    from v cross join (values ('perfil-2099-01-v1', 'perfil-2026-09-v6'),
                              ('perfil-2099-01-v2', 'perfil-2026-09-v7')) as x(clave, pipeline_de)
  returning clave, id)
insert into p114 (clave, id) select clave, id from ins;

-- Dos ciudades de prueba (codigos DANE que no existen) inactivas: la geocerca no las asigna.
insert into public.ciudades (codigo_dane, nombre, departamento, centro, activa)
values ('98114', 'Ciudad de prueba 114', 'Prueba',
        extensions.st_setsrid(extensions.st_makepoint(-75.58, 6.24), 4326)::extensions.geography, false),
       ('98115', 'Otra ciudad de prueba 114', 'Prueba',
        extensions.st_setsrid(extensions.st_makepoint(-75.60, 6.26), 4326)::extensions.geography, false)
on conflict (codigo_dane) do nothing;

create temp table t114 (clave text primary key, valor text);

-- como(rol, sub, sql, anonimo) ejecuta sql con ese rol y esos claims; devuelve el texto o
-- 'ERROR <sqlstate>: <mensaje>'.
create function pg_temp.como(p_rol text, p_sub text, p_sql text, p_anonimo boolean default false)
returns text language plpgsql as $f$
declare v text;
begin
  begin
    perform set_config('request.jwt.claims',
      case when p_sub is null then ''
           else json_build_object('sub', p_sub, 'role', 'authenticated', 'is_anonymous', p_anonimo)::text end,
      true);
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
-- guardar(clave, sub, sql) guarda la respuesta de una RPC pedida por esa persona.
create function pg_temp.guardar(p_clave text, p_sub text, p_sql text) returns void
language sql as $f$
  insert into t114 (clave, valor) values (p_clave, pg_temp.como('authenticated', p_sub, p_sql));
$f$;
-- j(clave) lee un resultado guardado como jsonb (null si fue un error).
create function pg_temp.j(p_clave text) returns jsonb
language plpgsql as $f$
declare v text;
begin
  select t.valor into v from t114 t where t.clave = p_clave;
  return v::jsonb;
exception when others then
  return null;
end $f$;
-- continua(origen, desde, hasta, ciudad) y impacto(...) arman la llamada como texto SQL.
create function pg_temp.continua(p_origen text, p_desde text, p_hasta text, p_ciudad text default null)
returns text language sql immutable as $f$
  select format('select public.metricas_evaluacion_continua(%s, %s, %s, %s)::text',
                coalesce(quote_literal(p_origen) || '::public.origen_dato', 'null::public.origen_dato'),
                coalesce(quote_literal(p_desde) || '::date', 'null::date'),
                coalesce(quote_literal(p_hasta) || '::date', 'null::date'),
                coalesce(quote_literal(p_ciudad), 'null::text'))
$f$;
create function pg_temp.impacto(p_origen text, p_desde text, p_hasta text, p_ciudad text default null)
returns text language sql immutable as $f$
  select replace(pg_temp.continua(p_origen, p_desde, p_hasta, p_ciudad),
                 'metricas_evaluacion_continua', 'metricas_impacto')
$f$;
-- reporte(id, autor, ciudad, recibido, tipo declarado, descripcion) inserta como postgres y
-- fija los datos de la prueba.
create function pg_temp.reporte(p_id uuid, p_autor uuid, p_ciudad text, p_recibido timestamptz,
                                p_tipo public.tipo_vehiculo default null, p_descripcion text default null)
returns void language plpgsql as $f$
begin
  insert into public.reportes (id, autor_id, ubicacion, aviso_legal_id, consentimiento_hash)
  values (p_id, p_autor,
          extensions.st_setsrid(extensions.st_makepoint(-75.5812, 6.2442), 4326)::extensions.geography,
          (select id from public.avisos_legales where vigente_hasta is null),
          (select sha256 from public.avisos_legales where vigente_hasta is null));
  update public.reportes
     set recibido_en = p_recibido, ciudad_id = p_ciudad,
         tipo_vehiculo_declarado = p_tipo, descripcion_ciudadano = p_descripcion
   where id = p_id;
end $f$;
-- evidencia(reporte): la foto original del reporte (la crea la primera vez).
create function pg_temp.evidencia(p_reporte uuid) returns uuid
language plpgsql as $f$
declare
  v_id  uuid;
  v_sha text;
begin
  select e.id into v_id from public.evidencias e
   where e.reporte_id = p_reporte and e.tipo = 'original' and e.orden = 1;
  if v_id is not null then
    return v_id;
  end if;
  v_id  := gen_random_uuid();
  v_sha := encode(extensions.digest(v_id::text, 'sha256'), 'hex');
  insert into public.evidencias (id, reporte_id, tipo, orden, bucket, ruta_storage, mime,
                                 tamano_bytes, sha256_servidor, hash_cliente)
  select v_id, p_reporte, 'original', 1, 'evidencias-originales',
         r.autor_id::text || '/' || p_reporte::text || '/' || v_id::text || '.jpg',
         'image/jpeg', 500000, v_sha, v_sha
    from public.reportes r where r.id = p_reporte;
  return v_id;
end $f$;
-- Proyeccion de las mediciones persistidas en score_card.v3.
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
-- puntuar(reporte, puntaje, real, ms, veto, tope, completar, extras, perfil, calculado, inicio)
-- mide la corrida abierta del reporte (o una nueva, con el perfil dado o el vigente): seis
-- senales evaluadas con el mismo puntaje, las senales extra en su estado (exif_consistente
-- omitida, clima_coherente fallida, trufor_prob en sombra), score por evidencia y score
-- oficial calculado en el instante dado (una hora antes por defecto). Un veto baja el score
-- al tope; la banda la fija el perfil de la corrida. Con completar, la corrida termina con
-- duracion ms desde su inicio. Un origen real se declara mientras la corrida esta en
-- proceso, como hace el worker.
create function pg_temp.puntuar(
  p_reporte uuid, p_puntaje numeric, p_real boolean, p_ms integer,
  p_veto_clave text default null, p_veto_tope integer default null,
  p_completar boolean default true, p_extras text[] default '{}',
  p_perfil uuid default null, p_calculado timestamptz default null, p_inicio timestamptz default null)
returns uuid language plpgsql as $f$
declare
  v_ana       uuid;
  v_perfil    uuid;
  v_bajo      numeric;
  v_alto      numeric;
  v_banda     public.decision_umbral;
  v_score     numeric := least(p_puntaje, coalesce(p_veto_tope, p_puntaje));
  v_plagio    numeric := round((100 - p_puntaje) / 100, 4);
  v_evidencia uuid := pg_temp.evidencia(p_reporte);
  v_veto_ev   jsonb := '[]';
  v_veto      jsonb := '[]';
begin
  select a.id into v_ana from public.analisis a
   where a.reporte_id = p_reporte and a.estado in ('pendiente', 'en_proceso')
   order by a.version desc limit 1;
  if v_ana is null then
    insert into public.analisis (reporte_id, version, origen_dato, perfil_ejecucion_id)
    values (p_reporte,
            coalesce((select max(a.version) from public.analisis a where a.reporte_id = p_reporte), 0) + 1,
            case when p_real then 'real' else 'simulado' end::public.origen_dato, p_perfil)
    returning id into v_ana;
  end if;
  update public.analisis set estado = 'en_proceso', worker_id = 'w-test-114',
                             iniciado_en = coalesce(p_inicio, timestamptz '2025-01-01 00:00:00+00')
   where id = v_ana and estado = 'pendiente';
  if p_real then
    update public.analisis set origen_dato = 'real' where id = v_ana and origen_dato = 'simulado';
  end if;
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
  if 'exif_consistente' = any (p_extras) then
    insert into antifraude.senales_antifraude
      (analisis_id, evidencia_id, familia, clave, estado_evaluacion, motivo_omision, puntaje,
       peso_nominal, peso, explicacion)
    values (v_ana, v_evidencia, 'metadatos', 'exif_consistente', 'omitida', 'dato_ausente', null,
            0.0500, 0, 'sin exif');
  end if;
  if 'clima_coherente' = any (p_extras) then
    insert into antifraude.senales_antifraude
      (analisis_id, evidencia_id, familia, clave, estado_evaluacion, motivo_omision, puntaje,
       peso_nominal, peso, explicacion)
    values (v_ana, v_evidencia, 'contexto', 'clima_coherente', 'fallida', 'error_modelo', null,
            0.0300, 0, 'clima no disponible');
  end if;
  if 'trufor_prob' = any (p_extras) then
    insert into antifraude.senales_antifraude
      (analisis_id, evidencia_id, familia, clave, estado_evaluacion, motivo_omision, puntaje,
       peso_nominal, peso, modelo_id, explicacion)
    values (v_ana, v_evidencia, 'splicing', 'trufor_prob', 'shadow', null, null, 0, 0,
            (select id from public.modelos_ia where clave = 'splicing-trufor'), 'en sombra');
  end if;
  if p_veto_clave is not null then
    v_veto_ev := jsonb_build_array(jsonb_build_object('clave', p_veto_clave, 'valor', 0.97,
                   'umbral_veto', 0.9, 'tope_score', p_veto_tope, 'operador', 'gte'));
    v_veto := jsonb_build_array(jsonb_build_object('clave', p_veto_clave, 'evidencia_id', v_evidencia,
                'valor', 0.97, 'umbral_veto', 0.9, 'tope_score', p_veto_tope, 'operador', 'gte'));
  end if;
  v_banda := antifraude.banda_score(v_score, v_bajo, v_alto);
  insert into antifraude.scores_evidencia
    (analisis_id, evidencia_id, score_bruto, score, decision_umbral, probabilidad_plagio,
     senales_evaluadas, confianza_media, vetos_aplicados)
  values (v_ana, v_evidencia, p_puntaje, v_score, v_banda, v_plagio, 6, 0.930, v_veto_ev);
  insert into antifraude.scores
    (analisis_id, reporte_id, perfil_ejecucion_id, score_bruto, score, umbral_bajo, umbral_alto,
     decision_umbral, revision_sugerida, evidencia_determinante_id, probabilidad_plagio,
     vetos_aplicados, calculado_en, agregacion, score_card)
  values (v_ana, p_reporte, v_perfil, p_puntaje, v_score, v_bajo, v_alto, v_banda, false,
          v_evidencia, v_plagio, v_veto, coalesce(p_calculado, now() - interval '1 hour'),
          jsonb_build_object('metodo', 'minimo_con_consenso', 'promedio', v_score,
                             'divergencia', 0, 'revision_sugerida', false,
                             'evidencia_determinante_id', v_evidencia::text),
          jsonb_build_object('version', 3, 'score', v_score, 'score_bruto', p_puntaje,
                             'decision_umbral', v_banda, 'perfil_id', v_perfil::text,
                             'calibrado', false, 'umbral_bajo', v_bajo, 'umbral_alto', v_alto,
                             'perfil_clave', (select clave from antifraude.perfiles_ejecucion where id = v_perfil),
                             'probabilidad_plagio', v_plagio, 'probabilidad_fraude', null,
                             'revision_sugerida', false, 'evidencia_determinante_id', v_evidencia,
                             'senales_evaluadas', 6, 'senales_catalogo', 17,
                             'evidencias', pg_temp.card_evidencias(v_ana),
                             'agregacion', jsonb_build_object('metodo', 'minimo_con_consenso',
                               'promedio', v_score, 'divergencia', 0, 'revision_sugerida', false,
                               'evidencia_determinante_id', v_evidencia),
                             'vetos', v_veto, 'omitidas', '[]'::jsonb));
  if p_completar then
    update public.analisis a set estado = 'completado',
                                 finalizado_en = a.iniciado_en + make_interval(secs => p_ms / 1000.0)
     where a.id = v_ana;
  end if;
  return v_ana;
end $f$;
-- tomar(reporte): el worker toma la corrida pendiente (el reporte pasa a en_analisis).
create function pg_temp.tomar(p_reporte uuid) returns void
language sql as $f$
  update public.analisis set estado = 'en_proceso', worker_id = 'w-test-114'
   where reporte_id = p_reporte and estado = 'pendiente';
$f$;
-- clasificar(id, analisis, fuente, codigo, confianza, esquema_valido, guardrails, tokens, costo,
-- creado_en): clasificacion no humana de una corrida.
create function pg_temp.clasificar(
  p_id uuid, p_ana uuid, p_fuente public.fuente_clasificacion, p_codigo text, p_confianza numeric,
  p_esquema boolean default true, p_guardrails jsonb default '{}',
  p_tokens_entrada integer default null, p_tokens_salida integer default null,
  p_costo numeric default null, p_creado_en timestamptz default null)
returns uuid language sql as $f$
  insert into public.clasificaciones (id, analisis_id, reporte_id, fuente, codigo_infraccion, confianza,
                                      razonamiento, esquema_valido, modelo_id, prompt_version, guardrails,
                                      detalle, tokens_entrada, tokens_salida, costo_usd, creado_en)
  select p_id, a.id, a.reporte_id, p_fuente, p_codigo, p_confianza,
         'Razonamiento centinela de la prueba 114', p_esquema,
         (select m.id from public.modelos_ia m
           where m.clave = case p_fuente when 'vlm' then 'vlm-innti-dev' else 'motor-reglas-pico-placa' end),
         case when p_fuente = 'vlm' then 'v1' end, p_guardrails,
         case when p_fuente = 'motor_reglas' then '{"regla_verificada":false,"aplica":true}'::jsonb
              else '{}'::jsonb end,
         p_tokens_entrada, p_tokens_salida, p_costo, coalesce(p_creado_en, now())
    from public.analisis a where a.id = p_ana
  returning id;
$f$;
-- decidir(id, reporte, accion, codigo, propuesta, categoria, via, duplicado_de): decision del
-- validador 2 con motivo centinela. Las decisiones de una transaccion comparten creado_en (lo
-- fija la base): el id de la prueba ordena la ultima.
create function pg_temp.decidir(
  p_id uuid, p_reporte uuid, p_accion public.accion_decision, p_codigo text default null,
  p_propuesta uuid default null, p_categoria public.categoria_motivo default null,
  p_via public.via_decision default 'backoffice', p_duplicado_de uuid default null)
returns void language sql as $f$
  insert into public.decisiones (id, reporte_id, validador_id, accion, score_id, clasificacion_ia_id,
                                 codigo_confirmado, categoria_motivo, motivo, via, reporte_duplicado_de)
  values (p_id, p_reporte, '11400000-0000-4000-8000-000000000002', p_accion,
          (select r.score_vigente_id from public.reportes r where r.id = p_reporte),
          p_propuesta, p_codigo, p_categoria, 'Motivo centinela de la prueba 114.', p_via, p_duplicado_de);
$f$;
-- vehiculo(reporte, objetivo, tipo, placa, intento, confianza, legible, consulta_fallida).
create function pg_temp.vehiculo(
  p_reporte uuid, p_objetivo boolean, p_tipo public.tipo_vehiculo, p_placa text, p_intento text,
  p_confianza numeric default null, p_legible boolean default true, p_fallida boolean default false)
returns void language sql as $f$
  insert into public.vehiculos_reporte (reporte_id, evidencia_id, es_objetivo, bbox, tipo_vehiculo, placa,
                                        placa_confianza, placa_legible, intento_estado, consulta_fallida)
  values (p_reporte, pg_temp.evidencia(p_reporte), p_objetivo, '[0.1,0.1,0.5,0.5]'::jsonb, p_tipo, p_placa,
          p_confianza, p_legible, p_intento, p_fallida);
$f$;
-- etapa(analisis, etapa, orden, estado, motivo, ms).
create function pg_temp.etapa(
  p_ana uuid, p_etapa public.etapa_analisis, p_orden smallint, p_estado public.estado_etapa,
  p_motivo text default null, p_ms integer default null)
returns void language sql as $f$
  insert into public.analisis_etapas (analisis_id, etapa, orden, estado, motivo_omision, iniciado_en, finalizado_en)
  values (p_ana, p_etapa, p_orden, p_estado, p_motivo,
          case when p_ms is not null then timestamptz '2025-01-01 00:00:00+00' end,
          case when p_ms is not null then timestamptz '2025-01-01 00:00:00+00' + make_interval(secs => p_ms / 1000.0) end);
$f$;

-- =============================================================================
-- 1. Estructura y EXECUTE
-- =============================================================================
-- SQ-08, SQ-10
select is(
  (select array_agg(p.proname || ':' || p.prosecdef::text || ':' || p.provolatile::text order by p.proname)
     from pg_proc p join pg_namespace n on n.oid = p.pronamespace
    where n.nspname = 'public'
      and p.proname in ('metricas_evaluacion_continua', 'metricas_impacto', 'metricas_guardas', 'metricas_universo')),
  array['metricas_evaluacion_continua:true:s', 'metricas_guardas:true:s', 'metricas_impacto:true:s',
        'metricas_universo:false:s'],
  'las dos RPC y metricas_guardas son SECURITY DEFINER, metricas_universo SECURITY INVOKER; las cuatro STABLE y con una sola firma');
select ok(
  (select bool_and(p.proconfig = array['search_path=""'] and obj_description(p.oid, 'pg_proc') is not null)
     from pg_proc p join pg_namespace n on n.oid = p.pronamespace
    where n.nspname = 'public'
      and p.proname in ('metricas_evaluacion_continua', 'metricas_impacto', 'metricas_guardas', 'metricas_universo')),
  'las cuatro fijan search_path vacio y tienen comentario');
select has_index('public', 'reportes', 'reportes_recibido_idx', array['recibido_en'],
  'reportes_recibido_idx sirve el rango de recepcion sin filtro de ciudad');
select is(
  (select coalesce(array_agg(r order by r), '{}')
     from unnest(array['anon', 'authenticated', 'service_role', 'qtpillo_api', 'qtpillo_worker',
                       'qtpillo_simulador']) as r
    where has_function_privilege(r, f, 'EXECUTE')),
  e, 'EXECUTE de ' || f)
  from (values
    ('public.metricas_evaluacion_continua(public.origen_dato,date,date,text)', array['authenticated']),
    ('public.metricas_impacto(public.origen_dato,date,date,text)', array['authenticated']),
    ('public.metricas_guardas(public.origen_dato,date,date,text)', '{}'::text[]),
    ('public.metricas_universo(public.origen_dato,date,date,text)', '{}'::text[])) as v(f, e);
select ok(not exists (
  select 1 from pg_proc p
   cross join lateral aclexplode(coalesce(p.proacl, acldefault('f', p.proowner))) as a
   where p.oid in ('public.metricas_evaluacion_continua(public.origen_dato,date,date,text)'::regprocedure,
                   'public.metricas_impacto(public.origen_dato,date,date,text)'::regprocedure,
                   'public.metricas_guardas(public.origen_dato,date,date,text)'::regprocedure,
                   'public.metricas_universo(public.origen_dato,date,date,text)'::regprocedure)
     and a.grantee = 0 and a.privilege_type = 'EXECUTE'),
  'PUBLIC no conserva EXECUTE sobre ninguna de las cuatro');
select ok(
  (select bool_and(p.prosrc !~ 'verificar_cadena')
     from pg_proc p join pg_namespace n on n.oid = p.pronamespace
    where n.nspname = 'public'
      and p.proname in ('metricas_evaluacion_continua', 'metricas_impacto', 'metricas_universo')),
  'ninguna recalcula verificar_cadena(): la integridad no forma parte de estas salidas');
select matches(pg_temp.como('anon', null, v.sql), '^ERROR 42501', 'anon no ejecuta ' || v.f)
  from (values ('metricas_evaluacion_continua', pg_temp.continua('real', '2025-02-03', '2025-02-09')),
               ('metricas_impacto', pg_temp.impacto('real', '2025-02-03', '2025-02-09'))) as v(f, sql);
select matches(pg_temp.como('authenticated', '11400000-0000-4000-8000-000000000002', v.sql), '^ERROR 42501',
  'ni el validador ejecuta ' || v.f || ' directamente')
  from (values ('metricas_guardas', $$select public.metricas_guardas('real', date '2025-02-03', date '2025-02-09', null)::text$$),
               ('metricas_universo', $$select count(*)::text from public.metricas_universo('real', date '2025-02-03', date '2025-02-09', null)$$)
       ) as v(f, sql);

-- =============================================================================
-- 2. Guardas en orden, identicas en las dos RPC
-- =============================================================================
-- SQ-01
select is(pg_temp.como('authenticated', v.sub, replace(v.sql, 'metricas_evaluacion_continua', f.nombre), v.anonimo),
          v.esperado, f.nombre || ': ' || v.descripcion)
  from (values ('metricas_evaluacion_continua'), ('metricas_impacto')) as f(nombre)
 cross join (values
    ('11400000-0000-4000-8000-000000000001', false, pg_temp.continua('real', '2025-02-03', '2025-02-09', '98114'),
     'ERROR 42501: metricas_no_autorizadas: las metricas son de validacion y administracion',
     'un ciudadano recibe 42501 metricas_no_autorizadas'),
    ('11400000-0000-4000-8000-000000000001', false, pg_temp.continua(null, '2025-02-09', '2025-02-03', 'Medellin'),
     'ERROR 42501: metricas_no_autorizadas: las metricas son de validacion y administracion',
     'el rol se comprueba antes que cualquier parametro invalido'),
    ('11400000-0000-4000-8000-000000000004', true, pg_temp.continua('real', '2025-02-03', '2025-02-09'),
     'ERROR 42501: metricas_no_autorizadas: las metricas son de validacion y administracion',
     'una sesion anonima recibe 42501 metricas_no_autorizadas'),
    ('11400000-0000-4000-8000-000000000002', false, pg_temp.continua(null, '2025-02-09', '2025-02-03', 'Medellin'),
     'ERROR P0001: origen_invalido: el origen es real o simulado',
     'el origen nulo se comprueba antes que el rango y la ciudad'),
    ('11400000-0000-4000-8000-000000000002', false, pg_temp.continua('real', null, '2025-02-09'),
     'ERROR P0001: rango_fechas_invalido: desde <= hasta y como maximo 366 dias', 'desde nulo'),
    ('11400000-0000-4000-8000-000000000002', false, pg_temp.continua('real', '2025-02-03', null),
     'ERROR P0001: rango_fechas_invalido: desde <= hasta y como maximo 366 dias', 'hasta nulo'),
    ('11400000-0000-4000-8000-000000000002', false, pg_temp.continua('real', '2025-02-09', '2025-02-03'),
     'ERROR P0001: rango_fechas_invalido: desde <= hasta y como maximo 366 dias', 'rango invertido'),
    ('11400000-0000-4000-8000-000000000002', false, pg_temp.continua('real', '2025-01-01', '2026-01-02'),
     'ERROR P0001: rango_fechas_invalido: desde <= hasta y como maximo 366 dias', '367 dias'),
    ('11400000-0000-4000-8000-000000000002', false, pg_temp.continua('real', '2025-02-09', '2025-02-03', 'Medellin'),
     'ERROR P0001: rango_fechas_invalido: desde <= hasta y como maximo 366 dias',
     'el rango se comprueba antes que la ciudad'),
    ('11400000-0000-4000-8000-000000000002', false, pg_temp.continua('real', '2025-02-03', '2025-02-09', '5001'),
     'ERROR P0001: ciudad_invalida: la ciudad es un codigo DANE de 5 digitos', 'ciudad de cuatro digitos'),
    ('11400000-0000-4000-8000-000000000002', false, pg_temp.continua('real', '2025-02-03', '2025-02-09', '050011'),
     'ERROR P0001: ciudad_invalida: la ciudad es un codigo DANE de 5 digitos', 'ciudad de seis digitos'),
    ('11400000-0000-4000-8000-000000000002', false, pg_temp.continua('real', '2025-02-03', '2025-02-09', 'Medellin'),
     'ERROR P0001: ciudad_invalida: la ciudad es un codigo DANE de 5 digitos', 'ciudad que no es un codigo DANE')
  ) as v(sub, anonimo, sql, esperado, descripcion);
select matches(pg_temp.como('authenticated', '11400000-0000-4000-8000-000000000002',
                            replace(v.sql, 'metricas_evaluacion_continua', f.nombre)),
               '^\{', f.nombre || ': ' || v.descripcion)
  from (values ('metricas_evaluacion_continua'), ('metricas_impacto')) as f(nombre)
 cross join (values
    (pg_temp.continua('real', '2025-01-01', '2026-01-01'), '366 dias exactos son un rango valido'),
    (pg_temp.continua('real', '2025-02-03', '2025-02-03'), 'un solo dia es un rango valido')
  ) as v(sql, descripcion);

-- =============================================================================
-- 3. Fixtures: semana del lunes 3 al domingo 9 de febrero de 2025 (Bogota), ciudad 98114
-- =============================================================================
-- Reales en el rango (autor · recibido · score vigente · recorrido). Los scores del perfil
-- vigente se calculan una hora antes de la consulta; a001 un dia antes con perfil-2099-01-v1 y
-- a011 en el instante de la consulta con perfil-2099-01-v2, el score vigente mas reciente.
-- a001 u1 lunes 00:00:00          39.99 descarta · descartado
-- a002 u1 martes 10:00           100 · aprobado C.02 viendo la propuesta del VLM C.02 (0.90);
--                                el motor de reglas propone C.14 con 0.95
-- a003 u1 miercoles 12:00         55 · aprobado B.03 sin propuesta a la vista (el VLM propuso C.02
--                                y una clasificacion humana de la corrida dice B.03)
-- a004 u5 jueves 08:00            corrida 1: 55 con veto a 50 · devuelto; corrida 2: 60 · aprobado
--                                C.14 viendo la propuesta C.14 de la corrida 2
-- a005 u1 viernes 09:00           95 · marcado duplicado por una persona
-- a006 u4 sabado 14:00            95 · devuelto; en la corrida 2 el worker lo marca duplicado
-- a007 u7 domingo 23:59:59        60 con veto a 50 · rechazado por fraude_sospechado y purgado
-- a008 u5 martes 15:00            55 · devuelto; la corrida 2 (real) calcula score 58 y falla
-- a009 u5 miercoles 16:00         58 · devuelto; la corrida 2 falla: error_analisis
-- a010 u6 jueves 17:00            55 · devuelto; la corrida 2 espera en la cola
-- a011 u7 viernes 18:00           95 con veto a 80 · en revision sin decision
-- a012 u6 sabado 20:00            55 · rechazado por evidencia_insuficiente via api
-- Autores en el rango: u1 cuatro reportes, u5 tres, u6 y u7 dos, u4 uno.
-- Fuera del universo real de 98114:
-- a021 u6 miercoles 10:00 en 98115, real 95 · a031 u5 domingo 2 23:59:59, real 95
-- a032 u1 lunes 10 00:00:00, real 95 · a041 u1 martes 11:00, simulado 95 · aprobado C.02
-- a042 u4 miercoles 11:00: corrida 1 real 55 · devuelto; corrida 2 simulada 65 · en revision
-- a051 u1 jueves 12:00 sin score · a052 u6 jueves 12:00 en 98115 sin score
select pg_temp.reporte(('11400000-0000-4000-8000-00000000' || v.id)::uuid,
                       ('11400000-0000-4000-8000-00000000000' || v.autor)::uuid,
                       v.ciudad, v.recibido::timestamptz, v.tipo::public.tipo_vehiculo, v.descripcion)
  from (values
    ('a001', 1, '98114', '2025-02-03 00:00:00-05', 'moto',  null),
    ('a002', 1, '98114', '2025-02-04 10:00:00-05', 'carro', 'Relato centinela de la prueba 114 con la placa ABC123'),
    ('a003', 1, '98114', '2025-02-05 12:00:00-05', null,    '   '),
    ('a004', 5, '98114', '2025-02-06 08:00:00-05', 'carro', null),
    ('a005', 1, '98114', '2025-02-07 09:00:00-05', null,    null),
    ('a006', 4, '98114', '2025-02-08 14:00:00-05', null,    'Relato centinela de la prueba 114'),
    ('a007', 7, '98114', '2025-02-09 23:59:59-05', null,    null),
    ('a008', 5, '98114', '2025-02-04 15:00:00-05', null,    null),
    ('a009', 5, '98114', '2025-02-05 16:00:00-05', null,    null),
    ('a010', 6, '98114', '2025-02-06 17:00:00-05', null,    'Relato centinela de la prueba 114'),
    ('a011', 7, '98114', '2025-02-07 18:00:00-05', null,    null),
    ('a012', 6, '98114', '2025-02-08 20:00:00-05', null,    null),
    ('a021', 6, '98115', '2025-02-05 10:00:00-05', null,    null),
    ('a031', 5, '98114', '2025-02-02 23:59:59-05', null,    null),
    ('a032', 1, '98114', '2025-02-10 00:00:00-05', null,    null),
    ('a041', 1, '98114', '2025-02-04 11:00:00-05', null,    null),
    ('a042', 4, '98114', '2025-02-05 11:00:00-05', null,    null),
    ('a051', 1, '98114', '2025-02-06 12:00:00-05', null,    null),
    ('a052', 6, '98115', '2025-02-06 12:00:00-05', null,    null)
  ) as v(id, autor, ciudad, recibido, tipo, descripcion);

-- a012 acepto la version anterior del aviso legal.
update public.reportes
   set aviso_legal_id = (select a.id from public.avisos_legales a where a.vigente_hasta is not null
                          order by a.version desc limit 1)
 where id = '11400000-0000-4000-8000-00000000a012';

create temp table c114 (clave text primary key, id uuid);
insert into c114 (clave, id)
select v.clave, pg_temp.puntuar(('11400000-0000-4000-8000-00000000' || v.id)::uuid, v.puntaje, v.es_real, v.ms,
                                v.veto, v.tope, true, v.extras::text[],
                                (select p.id from p114 p where p.clave = v.perfil),
                                case v.perfil when 'perfil-2099-01-v1' then now() - interval '1 day'
                                              when 'perfil-2099-01-v2' then now() end)
  from (values
    ('a001', 'a001', 39.99, true,   1000, null,               null, '{}', 'perfil-2099-01-v1'),
    ('a002', 'a002', 100,   true,   2000, null,               null, '{exif_consistente,clima_coherente,trufor_prob}', null),
    ('a003', 'a003', 55,    true,   3000, null,               null, '{exif_consistente}', null),
    ('a004v1', 'a004', 55,  true, 100000, 'ia_generada_prob', 50,   '{clima_coherente}', null),
    ('a005', 'a005', 95,    true,   5000, null,               null, '{}', null),
    ('a006', 'a006', 95,    true,   6000, null,               null, '{}', null),
    ('a007', 'a007', 60,    true,   7000, 'ia_generada_prob', 50,   '{}', null),
    ('a008v1', 'a008', 55,  true,   8000, null,               null, '{}', null),
    ('a009', 'a009', 58,    true,   9000, null,               null, '{}', null),
    ('a010', 'a010', 55,    true,  10000, null,               null, '{}', null),
    ('a011', 'a011', 95,    true,  11000, 'sha256_dup',       80,   '{}', 'perfil-2099-01-v2'),
    ('a012', 'a012', 55,    true,  12000, null,               null, '{}', null),
    ('a021', 'a021', 95,    true,   1000, null,               null, '{}', null),
    ('a031', 'a031', 95,    true,   1000, null,               null, '{}', null),
    ('a032', 'a032', 95,    true,   1000, null,               null, '{}', null),
    ('a041', 'a041', 95,    false, 50000, null,               null, '{}', null),
    ('a042v1', 'a042', 55,  true,   1000, null,               null, '{}', null)
  ) as v(clave, id, puntaje, es_real, ms, veto, tope, extras, perfil);

-- Clasificaciones no humanas.
select pg_temp.clasificar('11400000-0000-4000-8000-00000000c021', (select id from c114 where clave = 'a002'),
                          'vlm', 'C.02', 0.90, true, '{"texto_en_imagen":true}', 1000, 200, 0.004);
select pg_temp.clasificar('11400000-0000-4000-8000-00000000c022', (select id from c114 where clave = 'a002'),
                          'motor_reglas', 'C.14', 0.95);
select pg_temp.clasificar('11400000-0000-4000-8000-00000000c031', (select id from c114 where clave = 'a003'),
                          'vlm', 'C.02', 0.60, false, '{"inyeccion_sospechosa":true,"salida_truncada":true}', 800, 150);
select pg_temp.clasificar('11400000-0000-4000-8000-00000000c041', (select id from c114 where clave = 'a004v1'),
                          'vlm', 'C.03', 0.70, true, '{}', 500, 100, 0.001);
select pg_temp.clasificar('11400000-0000-4000-8000-00000000c111', (select id from c114 where clave = 'a011'),
                          'motor_reglas', 'C.14', 0.95, true, '{}', null, null, null, now() - interval '1 hour');
select pg_temp.clasificar('11400000-0000-4000-8000-00000000c112', (select id from c114 where clave = 'a011'),
                          'vlm', 'C.24', 0.95, true, '{"fuera_de_catalogo":true}', 300, 60, 0.002);
select pg_temp.clasificar('11400000-0000-4000-8000-00000000c121', (select id from c114 where clave = 'a012'),
                          'vlm', 'C.03', 0.50, true, '{"texto_en_imagen":false}');
select pg_temp.clasificar('11400000-0000-4000-8000-00000000c122', (select id from c114 where clave = 'a012'),
                          'vlm', 'C.02', 0.50);
select pg_temp.clasificar('11400000-0000-4000-8000-00000000c123', (select id from c114 where clave = 'a012'),
                          'vlm', null, 0.99);
select pg_temp.clasificar('11400000-0000-4000-8000-00000000c411', (select id from c114 where clave = 'a041'),
                          'vlm', 'C.02', 0.90, true, '{}', 100, 20, 0.010);
select pg_temp.clasificar('11400000-0000-4000-8000-00000000c421', (select id from c114 where clave = 'a042v1'),
                          'vlm', 'C.02', 0.90, true, '{}', 100, 20, 0.003);

-- Clasificacion humana ligada a la corrida vigente de a003: no es propuesta, alerta ni candidata.
insert into public.clasificaciones (analisis_id, reporte_id, fuente, codigo_infraccion, confianza, razonamiento,
                                    esquema_valido, creado_por)
select c.id, '11400000-0000-4000-8000-00000000a003', 'humano', 'B.03', 1, 'Razonamiento centinela de la prueba 114',
       true, '11400000-0000-4000-8000-000000000002'
  from c114 c where c.clave = 'a003';

-- Decisiones y segundas corridas.
select pg_temp.decidir('11400000-0000-4000-8000-00000000d021', '11400000-0000-4000-8000-00000000a002', 'aprobar',
                       'C.02', '11400000-0000-4000-8000-00000000c021');
select pg_temp.decidir('11400000-0000-4000-8000-00000000d031', '11400000-0000-4000-8000-00000000a003', 'aprobar', 'B.03');
select pg_temp.decidir('11400000-0000-4000-8000-00000000d041', '11400000-0000-4000-8000-00000000a004', 'devolver',
                       null, null, 'datos_incompletos');
insert into c114 (clave, id)
values ('a004', pg_temp.puntuar('11400000-0000-4000-8000-00000000a004', 60, true, 4000));
select pg_temp.clasificar('11400000-0000-4000-8000-00000000c042', (select id from c114 where clave = 'a004'),
                          'vlm', 'C.14', 0.80, true, '{}', 600, 120);
select pg_temp.decidir('11400000-0000-4000-8000-00000000d042', '11400000-0000-4000-8000-00000000a004', 'aprobar',
                       'C.14', '11400000-0000-4000-8000-00000000c042');
select pg_temp.decidir('11400000-0000-4000-8000-00000000d051', '11400000-0000-4000-8000-00000000a005',
                       'marcar_duplicado', null, null, null, 'backoffice', '11400000-0000-4000-8000-00000000a002');
select pg_temp.decidir('11400000-0000-4000-8000-00000000d061', '11400000-0000-4000-8000-00000000a006', 'devolver',
                       null, null, 'evidencia_insuficiente');
select pg_temp.tomar('11400000-0000-4000-8000-00000000a006');
update public.reportes set estado = 'duplicado', duplicado_de = '11400000-0000-4000-8000-00000000a002'
 where id = '11400000-0000-4000-8000-00000000a006';
select pg_temp.decidir('11400000-0000-4000-8000-00000000d071', '11400000-0000-4000-8000-00000000a007', 'rechazar',
                       null, null, 'fraude_sospechado');
update public.reportes set estado = 'purgado', purgado_en = now()
 where id = '11400000-0000-4000-8000-00000000a007';
select pg_temp.decidir('11400000-0000-4000-8000-00000000d081', '11400000-0000-4000-8000-00000000a008', 'devolver',
                       null, null, 'datos_incompletos');
insert into c114 (clave, id)
values ('a008', pg_temp.puntuar('11400000-0000-4000-8000-00000000a008', 58, true, 0, null, null, false, '{}',
                                null, null, now() - interval '5 seconds'));
update public.analisis set estado = 'fallido', error_codigo = 'worker_interrumpido'
 where id = (select id from c114 where clave = 'a008');
select pg_temp.decidir('11400000-0000-4000-8000-00000000d091', '11400000-0000-4000-8000-00000000a009', 'devolver',
                       null, null, 'otro');
select pg_temp.tomar('11400000-0000-4000-8000-00000000a009');
update public.reportes set estado = 'error_analisis' where id = '11400000-0000-4000-8000-00000000a009';
select pg_temp.decidir('11400000-0000-4000-8000-00000000d101', '11400000-0000-4000-8000-00000000a010', 'devolver',
                       null, null, 'datos_incompletos');
select pg_temp.decidir('11400000-0000-4000-8000-00000000d121', '11400000-0000-4000-8000-00000000a012', 'rechazar',
                       null, null, 'evidencia_insuficiente', 'api');
select pg_temp.decidir('11400000-0000-4000-8000-00000000d411', '11400000-0000-4000-8000-00000000a041', 'aprobar',
                       'C.02', '11400000-0000-4000-8000-00000000c411');
select pg_temp.decidir('11400000-0000-4000-8000-00000000d421', '11400000-0000-4000-8000-00000000a042', 'devolver',
                       null, null, 'datos_incompletos');
insert into c114 (clave, id)
values ('a042', pg_temp.puntuar('11400000-0000-4000-8000-00000000a042', 65, false, 1000));
select pg_temp.clasificar('11400000-0000-4000-8000-00000000c422', (select id from c114 where clave = 'a042'),
                          'vlm', 'C.02', 0.90, true, '{}', 100, 20, 0.005);

-- Vehiculos: el objetivo de cada reporte y uno que no lo es.
select pg_temp.vehiculo(('11400000-0000-4000-8000-00000000' || v.id)::uuid, v.objetivo, v.tipo::public.tipo_vehiculo,
                        v.placa, v.intento, v.confianza, v.legible, v.fallida)
  from (values
    ('a002', true,  'carro', 'ABC123', 'obtenida',     0.90, true,  false),
    ('a002', false, 'bus',   'NOP12C', 'obtenida',     0.10, true,  false),
    ('a003', true,  'moto',  'ABC123', 'obtenida',     0.80, false, false),
    ('a004', true,  'carro', 'KLM45B', 'obtenida',     0.70, true,  true),
    ('a005', true,  'carro', 'XYZ98A', 'obtenida',     null, true,  false),
    ('a006', true,  'moto',  'XYZ98A', 'obtenida',     0.95, true,  false),
    ('a007', true,  null,    null,     'sin_resultado', null, true, false),
    ('a008', true,  'bus',   null,     'no_intentada', null, true,  false),
    ('a011', true,  'taxi',  'XYZ98A', 'obtenida',     0.60, true,  false),
    ('a012', true,  null,    null,     'en_curso',     null, true,  false),
    ('a021', true,  'carro', 'XYZ98A', 'obtenida',     0.99, true,  false),
    ('a031', true,  'carro', 'ABC123', 'obtenida',     0.99, true,  false)
  ) as v(id, objetivo, tipo, placa, intento, confianza, legible, fallida);

-- Etapas de las corridas vigentes (y una de una corrida anterior, que no cuenta).
select pg_temp.etapa((select id from c114 where clave = v.clave), v.etapa::public.etapa_analisis, v.orden::smallint,
                     v.estado::public.estado_etapa, v.motivo, v.ms)
  from (values
    ('a002',   'integridad',  1,  'ok',       null,                           1000),
    ('a002',   'ia_generada', 6,  'ok',       null,                           6000),
    ('a002',   'splicing',    7,  'omitida',  'sin_sospecha_previa',          null),
    ('a003',   'integridad',  1,  'ok',       null,                           3000),
    ('a003',   'ia_generada', 6,  'fallido',  null,                           500),
    ('a003',   'splicing',    7,  'omitida',  'sin_sospecha_previa',          null),
    ('a011',   'integridad',  2,  'ok',       null,                           2000),
    ('a011',   'splicing',    7,  'omitida',  'recurso_no_accesible',         null),
    ('a011',   'runt',        11, 'omitida',  'fuente_externa_no_disponible', null),
    ('a012',   'deteccion',   9,  'pendiente', null,                          null),
    ('a004v1', 'integridad',  1,  'ok',       null,                           9999),
    ('a041',   'integridad',  1,  'ok',       null,                           50000)
  ) as v(clave, etapa, orden, estado, motivo, ms);

select is(
  (select string_agg(right(r.id::text, 4) || ':' || r.estado::text || ':' || coalesce(a.origen_dato::text, '-'), ','
                     order by r.id)
     from public.reportes r
     left join antifraude.scores s on s.id = r.score_vigente_id
     left join public.analisis a on a.id = s.analisis_id
    where r.id::text like '11400000-0000-4000-8000-00000000a0%'),
  'a001:descartado:real,a002:aprobado:real,a003:aprobado:real,a004:aprobado:real,a005:duplicado:real,'
  'a006:duplicado:real,a007:purgado:real,a008:en_analisis:real,a009:error_analisis:real,a010:devuelto:real,'
  'a011:en_revision:real,a012:rechazado:real,a021:en_revision:real,a031:en_revision:real,a032:en_revision:real,'
  'a041:aprobado:simulado,a042:en_revision:simulado,a051:recibido:-,a052:recibido:-',
  'fixture: estado y origen del score vigente de los diecinueve reportes');
select ok(
  antifraude.banda_score(39.99, (p.bandas ->> 'umbral_bajo')::numeric, (p.bandas ->> 'umbral_alto')::numeric) = 'descartar'
  and antifraude.banda_score(50, (p.bandas ->> 'umbral_bajo')::numeric, (p.bandas ->> 'umbral_alto')::numeric) = 'revisar'
  and antifraude.banda_score(65, (p.bandas ->> 'umbral_bajo')::numeric, (p.bandas ->> 'umbral_alto')::numeric) = 'revisar'
  and antifraude.banda_score(80, (p.bandas ->> 'umbral_bajo')::numeric, (p.bandas ->> 'umbral_alto')::numeric) = 'aceptar',
  'fixture: con el perfil vigente 39.99 descarta, 50 a 65 revisan y 80 a 100 aceptan')
  from antifraude.perfil_vigente() p;
select is(
  array[(select sc.politica::text from antifraude.senales_catalogo sc where sc.clave = 'moire_fft'),
        antifraude.politica_senal_perfil((select id from p114 where clave = 'perfil-2099-01-v1'), 'moire_fft')::text,
        antifraude.politica_senal_perfil((select id from p114 where clave = 'perfil-2099-01-v2'), 'moire_fft')::text],
  array['bloqueante', 'bloqueante', 'degradante'],
  'fixture: moire_fft es bloqueante en el catalogo y en perfil-2099-01-v1 y degradante en perfil-2099-01-v2');

select pg_temp.guardar(v.clave, v.sub, v.sql)
  from (values
    ('ec_real',       '11400000-0000-4000-8000-000000000002', pg_temp.continua('real', '2025-02-03', '2025-02-09', '98114')),
    ('ec_admin',      '11400000-0000-4000-8000-000000000003', pg_temp.continua('real', '2025-02-03', '2025-02-09', '98114')),
    ('ec_sim',        '11400000-0000-4000-8000-000000000002', pg_temp.continua('simulado', '2025-02-03', '2025-02-09', '98114')),
    ('ec_sin_ciudad', '11400000-0000-4000-8000-000000000002', pg_temp.continua('real', '2025-02-03', '2025-02-09')),
    ('ec_dia05',      '11400000-0000-4000-8000-000000000002', pg_temp.continua('real', '2025-02-05', '2025-02-05', '98114')),
    ('ec_vacio',      '11400000-0000-4000-8000-000000000002', pg_temp.continua('real', '2024-01-01', '2024-01-07', '98114')),
    ('im_real',       '11400000-0000-4000-8000-000000000002', pg_temp.impacto('real', '2025-02-03', '2025-02-09', '98114')),
    ('im_admin',      '11400000-0000-4000-8000-000000000003', pg_temp.impacto('real', '2025-02-03', '2025-02-09', '98114')),
    ('im_sim',        '11400000-0000-4000-8000-000000000002', pg_temp.impacto('simulado', '2025-02-03', '2025-02-09', '98114')),
    ('im_sin_ciudad', '11400000-0000-4000-8000-000000000002', pg_temp.impacto('real', '2025-02-03', '2025-02-09')),
    ('im_vacio',      '11400000-0000-4000-8000-000000000002', pg_temp.impacto('real', '2024-01-01', '2024-01-07', '98114')),
    ('im_d0202',      '11400000-0000-4000-8000-000000000002', pg_temp.impacto('real', '2025-02-02', '2025-02-02', '98114')),
    ('im_d0203',      '11400000-0000-4000-8000-000000000002', pg_temp.impacto('real', '2025-02-03', '2025-02-03', '98114')),
    ('im_d0209',      '11400000-0000-4000-8000-000000000002', pg_temp.impacto('real', '2025-02-09', '2025-02-09', '98114')),
    ('im_d0210',      '11400000-0000-4000-8000-000000000002', pg_temp.impacto('real', '2025-02-10', '2025-02-10', '98114'))
  ) as v(clave, sub, sql);

select ok(pg_temp.j(c) is not null, c || ': el validador obtiene la respuesta')
  from unnest(array['ec_real', 'ec_sim', 'ec_sin_ciudad', 'ec_dia05', 'ec_vacio', 'im_real', 'im_sim',
                    'im_sin_ciudad', 'im_vacio', 'im_d0202', 'im_d0203', 'im_d0209', 'im_d0210']) as c;
select is(pg_temp.j('ec_admin'), pg_temp.j('ec_real'),
  'el administrador obtiene exactamente la misma evaluacion continua');
select is(pg_temp.j('im_admin'), pg_temp.j('im_real'), 'el administrador obtiene exactamente el mismo impacto');

-- =============================================================================
-- 4. Cabecera, universo, origen (DA-67) y dias de Bogota
-- =============================================================================
-- SQ-02, SQ-03, SQ-09
select is((select array_agg(k order by k) from jsonb_object_keys(pg_temp.j('ec_real')) as k),
  array['ciudad_id', 'clasificacion', 'costo', 'desde', 'etapas', 'generado_en', 'guardrails', 'hasta', 'origen',
        'placa', 'senales', 'total', 'triage', 'umbrales', 'universo', 'version'],
  'metricas_evaluacion_continua: exactamente las claves de su contrato');
select is((select array_agg(k order by k) from jsonb_object_keys(pg_temp.j('im_real')) as k),
  array['ciudad_id', 'ciudadania', 'decisiones', 'desde', 'flujo', 'generado_en', 'hasta', 'infracciones', 'origen',
        'placas', 'universo', 'vehiculos', 'version'],
  'metricas_impacto: exactamente las claves de su contrato');
select is(jsonb_build_object('version', pg_temp.j(c) -> 'version', 'origen', pg_temp.j(c) -> 'origen',
                             'desde', pg_temp.j(c) -> 'desde', 'hasta', pg_temp.j(c) -> 'hasta',
                             'ciudad_id', pg_temp.j(c) -> 'ciudad_id'),
  '{"version":1,"origen":"real","desde":"2025-02-03","hasta":"2025-02-09","ciudad_id":"98114"}'::jsonb,
  c || ': cabecera con version, origen, rango y ciudad')
  from unnest(array['ec_real', 'im_real']) as c;
select ok((pg_temp.j('ec_real') ->> 'generado_en')::timestamptz = now()
          and (pg_temp.j('im_real') ->> 'generado_en')::timestamptz = now(),
  'generado_en es la hora de la consulta');
select is(pg_temp.j('ec_real') -> 'universo', '{"reportes":12,"con_decision":10,"sin_origen":1}'::jsonb,
  'SQ-02: la continua real cuenta solo los doce reportes cuyo score vigente es real; el simulado, el que paso a simulado en su segunda corrida y el que no tiene score quedan fuera');
select is(pg_temp.j('im_real') -> 'universo', '{"reportes":12,"decididos":10,"sin_origen":1}'::jsonb,
  'SQ-02: impacto real con el mismo universo');
select is(pg_temp.j('ec_sim') -> 'universo', '{"reportes":2,"con_decision":2,"sin_origen":1}'::jsonb,
  'con origen simulado cuentan el simulado y el reporte cuyo score vigente es de una corrida simulada');
select is(pg_temp.j('im_sim') -> 'universo', '{"reportes":2,"decididos":2,"sin_origen":1}'::jsonb,
  'impacto simulado con el mismo universo');
select is(jsonb_build_array(pg_temp.j('ec_sim') #> '{universo,sin_origen}', pg_temp.j('im_sim') #> '{universo,sin_origen}'),
          jsonb_build_array(pg_temp.j('ec_real') #> '{universo,sin_origen}', pg_temp.j('im_real') #> '{universo,sin_origen}'),
  'sin_origen es el mismo para real y simulado en las dos salidas');
select is(pg_temp.j('ec_sin_ciudad') -> 'universo', '{"reportes":13,"con_decision":10,"sin_origen":2}'::jsonb,
  'sin filtro de ciudad entran el reporte y el sin score de la otra ciudad');
select is(jsonb_build_array(pg_temp.j('ec_sin_ciudad') -> 'ciudad_id', pg_temp.j('im_sin_ciudad') -> 'ciudad_id',
                            pg_temp.j('im_sin_ciudad') -> 'universo'),
  '[null, null, {"reportes":13,"decididos":10,"sin_origen":2}]'::jsonb,
  'sin filtro ciudad_id es null en las dos salidas');
select is(
  jsonb_build_array(pg_temp.j('im_d0203') -> 'universo' -> 'reportes', pg_temp.j('im_d0209') -> 'universo' -> 'reportes'),
  '[1, 1]'::jsonb,
  'SQ-03: el lunes 3 a las 00:00:00 de Bogota cuenta en su dia y el domingo 9 a las 23:59:59 en el suyo');
select is(
  jsonb_build_array(pg_temp.j('im_d0202') -> 'universo' -> 'reportes', pg_temp.j('im_d0210') -> 'universo' -> 'reportes'),
  '[1, 1]'::jsonb,
  'SQ-03: el domingo 2 a las 23:59:59 y el lunes 10 a las 00:00 de Bogota cuentan en sus dias, fuera del rango del 3 al 9');

-- =============================================================================
-- 5. Evaluacion continua
-- =============================================================================
-- SQ-04
select is(pg_temp.j('ec_real') -> 'triage',
  '[{"score":39,"banda":"descartar","resultado":"descartado_ia","motivo":null,"n":1},
    {"score":50,"banda":"revisar","resultado":"rechazado","motivo":"fraude_sospechado","n":1},
    {"score":55,"banda":"revisar","resultado":"aprobado","motivo":null,"n":1},
    {"score":55,"banda":"revisar","resultado":"rechazado","motivo":"evidencia_insuficiente","n":1},
    {"score":55,"banda":"revisar","resultado":"devuelto","motivo":"datos_incompletos","n":1},
    {"score":58,"banda":"revisar","resultado":"en_proceso","motivo":null,"n":2},
    {"score":60,"banda":"revisar","resultado":"aprobado","motivo":null,"n":1},
    {"score":80,"banda":"aceptar","resultado":"en_espera","motivo":null,"n":1},
    {"score":95,"banda":"aceptar","resultado":"duplicado_humano","motivo":null,"n":1},
    {"score":95,"banda":"aceptar","resultado":"duplicado_ia","motivo":null,"n":1},
    {"score":100,"banda":"aceptar","resultado":"aprobado","motivo":null,"n":1}]'::jsonb,
  'triage: bins floor(score) por banda, resultado y motivo; el purgado cuenta como rechazado por fraude, en_analisis y error_analisis como en_proceso, motivo solo en rechazado y devuelto');
select ok(pg_temp.j('ec_real') -> 'triage' @> '[{"score":39,"banda":"descartar","resultado":"descartado_ia","motivo":null,"n":1}]',
  'SQ-04: score 39.99 en banda descartar sin decision sale en el bin 39 como descartado_ia sin motivo');
select is((select sum((e ->> 'n')::int)::int from jsonb_array_elements(pg_temp.j('ec_real') -> 'triage') as x(e)), 12,
  'las filas de triage suman el universo');
select is(
  (select jsonb_agg(e - 'ultimo_calculo' order by i)
     from jsonb_array_elements(pg_temp.j('ec_real') -> 'umbrales') with ordinality as x(e, i)),
  (select jsonb_agg(jsonb_build_object('perfil_clave', v.clave,
            'umbral_bajo', (p.bandas ->> 'umbral_bajo')::numeric, 'umbral_alto', (p.bandas ->> 'umbral_alto')::numeric,
            'reportes', v.n) order by v.orden)
     from antifraude.perfil_vigente() p
    cross join lateral (values (1, 'perfil-2099-01-v2', 1), (2, p.clave, 10), (3, 'perfil-2099-01-v1', 1)) as v(orden, clave, n)),
  'umbrales: una fila por perfil y par de umbrales con los reportes que puntuo');
select is(
  (select array_agg((e ->> 'ultimo_calculo')::timestamptz order by i)
     from jsonb_array_elements(pg_temp.j('ec_real') -> 'umbrales') with ordinality as x(e, i)),
  array[now(), now() - interval '1 hour', now() - interval '1 day'],
  'umbrales en orden de ultimo_calculo descendente, el instante del ultimo score de cada perfil');
select is(pg_temp.j('ec_real') -> 'clasificacion',
  '{"aprobaciones":3,"pares":[
     {"propuesto":null,"fuente":null,"confirmado":"B.03","en_candidatas":false,"n":1},
     {"propuesto":"C.02","fuente":"vlm","confirmado":"C.02","en_candidatas":true,"n":1},
     {"propuesto":"C.14","fuente":"vlm","confirmado":"C.14","en_candidatas":true,"n":1}]}'::jsonb,
  'clasificacion: aprobaciones son reportes cuya ultima decision es aprobar (el devuelto y luego aprobado cuenta una vez); propuesta y fuente de la clasificacion vista; en_candidatas sobre la corrida vigente');
select is(pg_temp.j('ec_real') -> 'guardrails',
  '[{"fuente":"vlm","clasificaciones":7,"esquema_valido":6,"texto_en_imagen":1,"inyeccion_sospechosa":1,"salida_truncada":1,"fuera_de_catalogo":1},
    {"fuente":"motor_reglas","clasificaciones":2,"esquema_valido":2,"texto_en_imagen":0,"inyeccion_sospechosa":0,"salida_truncada":0,"fuera_de_catalogo":0}]'::jsonb,
  'guardrails por fuente de las corridas vigentes; una alerta en false no cuenta y la corrida anterior no entra');
select is(pg_temp.j('ec_real') -> 'costo',
  '{"corridas":14,"componentes":[{"componente":"clasificacion_vlm","llamadas":8,"con_costo":3,"tokens_entrada":3200,"tokens_salida":630,"costo_usd":0.007}]}'::jsonb,
  'costo: todas las corridas reales de los reportes del universo, tambien las no vigentes; las simuladas no; sin llamadas de NeuroCNT no hay componente');
select is(pg_temp.j('ec_dia05') -> 'costo',
  '{"corridas":2,"componentes":[{"componente":"clasificacion_vlm","llamadas":1,"con_costo":0,"tokens_entrada":800,"tokens_salida":150,"costo_usd":null}]}'::jsonb,
  'costo_usd es null cuando ninguna llamada registra costo');
select is(pg_temp.j('ec_sim') -> 'costo',
  '{"corridas":2,"componentes":[{"componente":"clasificacion_vlm","llamadas":2,"con_costo":2,"tokens_entrada":200,"tokens_salida":40,"costo_usd":0.015}]}'::jsonb,
  'costo simulado: solo las corridas simuladas, no la corrida real anterior del reporte que paso a simulado');
select is(pg_temp.j('ec_real') -> 'etapas',
  '[{"etapa":"integridad","orden":1,"corridas":3,"ok":3,"omitidas":0,"fallidas":0,"p50_ms":2000.0,"p95_ms":2900.0,"omisiones":[]},
    {"etapa":"ia_generada","orden":6,"corridas":2,"ok":1,"omitidas":0,"fallidas":1,"p50_ms":6000.0,"p95_ms":6000.0,"omisiones":[]},
    {"etapa":"splicing","orden":7,"corridas":3,"ok":0,"omitidas":3,"fallidas":0,"p50_ms":null,"p95_ms":null,
     "omisiones":[{"motivo":"sin_sospecha_previa","n":2},{"motivo":"recurso_no_accesible","n":1}]},
    {"etapa":"deteccion","orden":9,"corridas":1,"ok":0,"omitidas":0,"fallidas":0,"p50_ms":null,"p95_ms":null,"omisiones":[]},
    {"etapa":"runt","orden":11,"corridas":1,"ok":0,"omitidas":1,"fallidas":0,"p50_ms":null,"p95_ms":null,
     "omisiones":[{"motivo":"fuente_externa_no_disponible","n":1}]}]'::jsonb,
  'etapas de las corridas vigentes en su orden mediano: p50 y p95 solo de las ok, omisiones por motivo; la corrida anterior no entra');
select is(pg_temp.j('ec_sim') -> 'etapas',
  '[{"etapa":"integridad","orden":1,"corridas":1,"ok":1,"omitidas":0,"fallidas":0,"p50_ms":50000.0,"p95_ms":50000.0,"omisiones":[]}]'::jsonb,
  'etapas simuladas solo con la corrida simulada');
select is(pg_temp.j('ec_real') -> 'total', '{"corridas":11,"p50_ms":6000.0,"p95_ms":11500.0}'::jsonb,
  'total: duracion de los once analisis vigentes completados; el vigente que fallo con duracion y las corridas anteriores no cuentan');
select is(
  (select array_agg(e ->> 'clave' order by i) from jsonb_array_elements(pg_temp.j('ec_real') -> 'senales') with ordinality as x(e, i)),
  array['exif_consistente', 'gps_en_ciudad', 'clima_coherente', 'sha256_dup', 'embedding_near_dup', 'phash_dup',
        'moire_fft', 'ia_generada_prob', 'trufor_prob', 'hash_coincide'],
  'senales: las medidas en las corridas vigentes y las que vetaron, por familia y orden de la score card');
select ok(
  (select bool_and(e ->> 'familia' = sc.familia::text
                   and e ->> 'politica' = antifraude.politica_senal_perfil(
                                            (select id from p114 where clave = 'perfil-2099-01-v2'), sc.clave)::text)
     from jsonb_array_elements(pg_temp.j('ec_real') -> 'senales') as x(e)
     join antifraude.senales_catalogo sc on sc.clave = e ->> 'clave'),
  'familia del catalogo y politica efectiva de perfil-2099-01-v2, el perfil del score vigente mas reciente del universo');
select is((select e ->> 'politica' from jsonb_array_elements(pg_temp.j('ec_real') -> 'senales') as x(e)
            where e ->> 'clave' = 'moire_fft'), 'degradante',
  'moire_fft sale degradante aunque el catalogo la declare bloqueante: la politica es la efectiva, no la del catalogo');
select ok(
  (select bool_and(e ->> 'politica' = antifraude.politica_senal_perfil(
                                        (select perfil_id from antifraude.perfil_vigente()), e ->> 'clave')::text)
     from jsonb_array_elements(pg_temp.j('ec_sim') -> 'senales') as x(e)),
  'en simulado la politica es la del perfil del score vigente mas reciente de su propio universo');
select is(e - 'familia' - 'politica', v.esperado::jsonb, 'senal ' || v.clave || ': ' || v.descripcion)
  from (values
    ('ia_generada_prob',
     '{"clave":"ia_generada_prob","mediciones":12,"evaluadas":12,"omitidas":0,"fallidas":0,"vetos":1,"puntaje_p50":59.00,
       "aprobados":{"reportes":3,"puntaje_p50":60.00},"rechazados_fraude":{"reportes":1,"puntaje_p50":60.00}}',
     'mediciones de las corridas vigentes, un veto vigente (el de la corrida anterior no cuenta), mediana del minimo por grupo'),
    ('sha256_dup',
     '{"clave":"sha256_dup","mediciones":0,"evaluadas":0,"omitidas":0,"fallidas":0,"vetos":1,"puntaje_p50":null,
       "aprobados":{"reportes":0,"puntaje_p50":null},"rechazados_fraude":{"reportes":0,"puntaje_p50":null}}',
     'una senal que solo aparece como veto sale con cero mediciones'),
    ('exif_consistente',
     '{"clave":"exif_consistente","mediciones":2,"evaluadas":0,"omitidas":2,"fallidas":0,"vetos":0,"puntaje_p50":null,
       "aprobados":{"reportes":0,"puntaje_p50":null},"rechazados_fraude":{"reportes":0,"puntaje_p50":null}}',
     'omitidas sin puntaje'),
    ('clima_coherente',
     '{"clave":"clima_coherente","mediciones":1,"evaluadas":0,"omitidas":0,"fallidas":1,"vetos":0,"puntaje_p50":null,
       "aprobados":{"reportes":0,"puntaje_p50":null},"rechazados_fraude":{"reportes":0,"puntaje_p50":null}}',
     'la fallida de la corrida vigente cuenta y la de la corrida anterior no'),
    ('trufor_prob',
     '{"clave":"trufor_prob","mediciones":1,"evaluadas":0,"omitidas":0,"fallidas":0,"vetos":0,"puntaje_p50":null,
       "aprobados":{"reportes":0,"puntaje_p50":null},"rechazados_fraude":{"reportes":0,"puntaje_p50":null}}',
     'una medicion en sombra cuenta en mediciones y en ningun estado')
  ) as v(clave, esperado, descripcion)
  left join lateral (select s.e from jsonb_array_elements(pg_temp.j('ec_real') -> 'senales') as s(e)
                      where s.e ->> 'clave' = v.clave) x on true;
select is(pg_temp.j('ec_real') -> 'placa',
  '{"vehiculos_objetivo":9,"intentadas":8,"obtenidas":6,"sin_resultado":1,"en_curso":1,"con_placa":6,"legibles":5,
    "consulta_fallida":1,"confianza_p50":0.8000,"con_confianza":5}'::jsonb,
  'placa: solo vehiculos objetivo del universo, por estado del intento, legibilidad, consulta y confianza');
select is(pg_temp.j('ec_sim') -> 'triage',
  '[{"score":65,"banda":"revisar","resultado":"en_espera","motivo":null,"n":1},
    {"score":95,"banda":"aceptar","resultado":"aprobado","motivo":null,"n":1}]'::jsonb,
  'triage simulado sin ningun reporte real');
select is(pg_temp.j('ec_sim') -> 'clasificacion',
  '{"aprobaciones":1,"pares":[{"propuesto":"C.02","fuente":"vlm","confirmado":"C.02","en_candidatas":true,"n":1}]}'::jsonb,
  'clasificacion simulada');
select is(pg_temp.j('ec_vacio') - array['version', 'origen', 'desde', 'hasta', 'ciudad_id', 'generado_en'],
  '{"universo":{"reportes":0,"con_decision":0,"sin_origen":0},"triage":[],"umbrales":[],
    "clasificacion":{"aprobaciones":0,"pares":[]},"guardrails":[],"costo":{"corridas":0,"componentes":[]},
    "etapas":[],"total":{"corridas":0,"p50_ms":null,"p95_ms":null},"senales":[],
    "placa":{"vehiculos_objetivo":0,"intentadas":0,"obtenidas":0,"sin_resultado":0,"en_curso":0,"con_placa":0,
             "legibles":0,"consulta_fallida":0,"confianza_p50":null,"con_confianza":0}}'::jsonb,
  'un rango sin reportes da arreglos vacios, conteos en cero y percentiles null');

-- =============================================================================
-- 6. Impacto
-- =============================================================================
-- SQ-05, SQ-06
select is(pg_temp.j('im_real') -> 'flujo',
  '[{"banda":"descartar","resultado":"descartado_ia","n":1},
    {"banda":"revisar","resultado":"aprobado","n":2},{"banda":"revisar","resultado":"rechazado","n":2},
    {"banda":"revisar","resultado":"devuelto","n":1},{"banda":"revisar","resultado":"en_proceso","n":2},
    {"banda":"aceptar","resultado":"aprobado","n":1},{"banda":"aceptar","resultado":"duplicado_humano","n":1},
    {"banda":"aceptar","resultado":"duplicado_ia","n":1},{"banda":"aceptar","resultado":"en_espera","n":1}]'::jsonb,
  'flujo: banda por resultado, sin pares en cero');
select is(pg_temp.j('im_real') -> 'infracciones',
  '{"sin_propuesta":7,"codigos":[
     {"codigo":"C.14","propuestos":2,"aprobados":2,"rechazados":0,"en_espera":0,"confirmados":1},
     {"codigo":"C.02","propuestos":1,"aprobados":1,"rechazados":0,"en_espera":0,"confirmados":1},
     {"codigo":"C.03","propuestos":1,"aprobados":0,"rechazados":1,"en_espera":0,"confirmados":0},
     {"codigo":"C.24","propuestos":1,"aprobados":0,"rechazados":0,"en_espera":1,"confirmados":0},
     {"codigo":"B.03","propuestos":0,"aprobados":0,"rechazados":0,"en_espera":0,"confirmados":1}]}'::jsonb,
  'infracciones: propuesta principal por confianza, luego la mas reciente y luego el id; una clasificacion sin codigo no propone; confirmados por la ultima decision aprobar');
select is(pg_temp.j('im_real') -> 'vehiculos',
  '[{"declarado":"no_declarado","detectado":"no_detectado","n":4},
    {"declarado":"carro","detectado":"carro","n":2},{"declarado":"no_declarado","detectado":"moto","n":2},
    {"declarado":"moto","detectado":"no_detectado","n":1},{"declarado":"no_declarado","detectado":"bus","n":1},
    {"declarado":"no_declarado","detectado":"carro","n":1},{"declarado":"no_declarado","detectado":"taxi","n":1}]'::jsonb,
  'vehiculos: tipo declarado por tipo del objetivo; el vehiculo que no es objetivo no cuenta');
select is((pg_temp.j('im_real') -> 'ciudadania') - array['tramos', 'avisos'],
  '{"autores":5,"nuevos":4,"recurrentes":1,"anonimas":1,"registradas":4,"con_relato":3,"con_tipo_declarado":3}'::jsonb,
  'ciudadania: autores distintos; recurrente con un reporte anterior al rango; anonima por la cuenta; una descripcion en blanco no es relato');
select is(pg_temp.j('im_real') -> 'ciudadania' -> 'tramos',
  '[{"tramo":"1","autores":1,"reportes":1,"aprobados":0,"rechazados":0},
    {"tramo":"2-3","autores":3,"reportes":7,"aprobados":1,"rechazados":2},
    {"tramo":"4-9","autores":1,"reportes":4,"aprobados":2,"rechazados":0},
    {"tramo":"10+","autores":0,"reportes":0,"aprobados":0,"rechazados":0}]'::jsonb,
  'SQ-06: los cuatro tramos siempre y en orden, con cifras exactas (un tramo de un autor sale como 1; dos y tres reportes caen en 2-3 y cuatro en 4-9)');
select is(pg_temp.j('im_real') -> 'ciudadania' -> 'avisos',
  (select jsonb_agg(jsonb_build_object('version', a.version, 'reportes', v.n) order by a.version)
     from (values ((select a2.id from public.avisos_legales a2 where a2.vigente_hasta is not null
                     order by a2.version desc limit 1), 1),
                  ((select a2.id from public.avisos_legales a2 where a2.vigente_hasta is null), 11)) as v(id, n)
     join public.avisos_legales a on a.id = v.id),
  'avisos: reportes por version del aviso legal aceptado');
select is(pg_temp.j('im_real') -> 'placas',
  '{"vehiculos_objetivo":9,"con_placa":6,"distintas":3,
    "reincidencia":[{"tramo":"1","placas":1},{"tramo":"2","placas":1},{"tramo":"3+","placas":1}],
    "pares_autor_placa_repetidos":1}'::jsonb,
  'placas como cantidades: reincidencia 1, 2 y 3+ y pares de autor y placa repetidos');
select is(pg_temp.j('im_real') -> 'decisiones',
  '[{"accion":"aprobar","categoria_motivo":null,"via":"backoffice","n":3},
    {"accion":"rechazar","categoria_motivo":"evidencia_insuficiente","via":"api","n":1},
    {"accion":"rechazar","categoria_motivo":"fraude_sospechado","via":"backoffice","n":1},
    {"accion":"devolver","categoria_motivo":"evidencia_insuficiente","via":"backoffice","n":1},
    {"accion":"devolver","categoria_motivo":"datos_incompletos","via":"backoffice","n":3},
    {"accion":"devolver","categoria_motivo":"otro","via":"backoffice","n":1},
    {"accion":"marcar_duplicado","categoria_motivo":null,"via":"backoffice","n":1}]'::jsonb,
  'decisiones: todas las de los reportes del universo por accion, motivo y via');
select is(jsonb_build_array(pg_temp.j('im_sim') -> 'flujo', pg_temp.j('im_sim') -> 'decisiones'),
  '[[{"banda":"revisar","resultado":"en_espera","n":1},{"banda":"aceptar","resultado":"aprobado","n":1}],
    [{"accion":"aprobar","categoria_motivo":null,"via":"backoffice","n":1},
     {"accion":"devolver","categoria_motivo":"datos_incompletos","via":"backoffice","n":1}]]'::jsonb,
  'impacto simulado: flujo y decisiones solo de los reportes simulados');
select is(pg_temp.j('im_vacio') - array['version', 'origen', 'desde', 'hasta', 'ciudad_id', 'generado_en'],
  '{"universo":{"reportes":0,"decididos":0,"sin_origen":0},"flujo":[],"infracciones":{"sin_propuesta":0,"codigos":[]},
    "vehiculos":[],
    "ciudadania":{"autores":0,"nuevos":0,"recurrentes":0,"anonimas":0,"registradas":0,
      "tramos":[{"tramo":"1","autores":0,"reportes":0,"aprobados":0,"rechazados":0},
                {"tramo":"2-3","autores":0,"reportes":0,"aprobados":0,"rechazados":0},
                {"tramo":"4-9","autores":0,"reportes":0,"aprobados":0,"rechazados":0},
                {"tramo":"10+","autores":0,"reportes":0,"aprobados":0,"rechazados":0}],
      "con_relato":0,"con_tipo_declarado":0,"avisos":[]},
    "placas":{"vehiculos_objetivo":0,"con_placa":0,"distintas":0,
      "reincidencia":[{"tramo":"1","placas":0},{"tramo":"2","placas":0},{"tramo":"3+","placas":0}],
      "pares_autor_placa_repetidos":0},
    "decisiones":[]}'::jsonb,
  'SQ-06: sin reportes los tramos y la reincidencia siguen completos y en orden, en cero');

-- =============================================================================
-- 7. Privacidad de las salidas
-- =============================================================================
-- SQ-06, SQ-07
select ok(
  exists (select 1 from public.decisiones where motivo like '%centinela%'
            and reporte_id = '11400000-0000-4000-8000-00000000a012')
  and exists (select 1 from public.clasificaciones where razonamiento like '%centinela%'
                and reporte_id = '11400000-0000-4000-8000-00000000a002')
  and exists (select 1 from public.reportes where descripcion_ciudadano like '%centinela%ABC123'
                and id = '11400000-0000-4000-8000-00000000a002')
  and exists (select 1 from auth.users where email like '%@t114.test'),
  'fixture: hay motivos, razonamientos, relatos, placas y correos centinela que las salidas no deben mostrar');
select doesnt_match(t.valor, v.patron, t.clave || ': ' || v.descripcion)
  from t114 t
 cross join (values
    ('[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}', 'sin uuid'),
    ('[A-Z]{3}[0-9]{2}[0-9A-Z]', 'sin placas'),
    ('@', 'sin correos'),
    ('(?i)centinela', 'sin descripcion, motivo ni razonamiento')
  ) as v(patron, descripcion)
 where t.clave in ('ec_real', 'ec_sim', 'ec_sin_ciudad', 'im_real', 'im_sim', 'im_sin_ciudad');

-- =============================================================================
-- 8. Salidas frente a su contrato en pg_jsonschema real
-- =============================================================================
-- SQ-09
select case when current_setting('qtpillo.harness', true) = 'true'
  then skip('pg_jsonschema no disponible en arnes; lo comprueba Supabase', 1)
  else ok(extensions.json_matches_schema('{"$schema":"https://json-schema.org/draft/2020-12/schema","$id":"https://qtpillo.quipux.com/schemas/metricas_evaluacion_continua.v1.json","title":"metricas_evaluacion_continua.v1","description":"Evaluación continua del motor frente a la decisión humana para la subpestaña Producción de /backoffice/metricas: salida de public.metricas_evaluacion_continua(p_origen, p_desde, p_hasta, p_ciudad_id), que solo ejecutan validador y administrador. Un solo origen por respuesta, nunca mezclado: el origen de un reporte es el origen_dato del análisis de su score vigente y los reportes sin score vigente se cuentan únicamente en universo.sin_origen. Cada bloque se refiere a los reportes del origen recibidos en el rango (y de la ciudad, si se filtra); días en America/Bogota sobre recibido_en; el rango [desde, hasta] incluye ambos extremos y tiene de 1 a 366 días. Solo conteos, percentiles, umbrales y códigos de catálogo: sin placas, identificadores de reportes, autores o validadores, coordenadas ni textos. La estadística (Wilson, AUC, simulador de umbrales) se calcula en la web a partir de estos conteos.","type":"object","additionalProperties":false,"required":["version","origen","desde","hasta","ciudad_id","generado_en","universo","triage","umbrales","clasificacion","guardrails","costo","etapas","total","senales","placa"],"properties":{"version":{"type":"integer","const":1},"origen":{"type":"string","enum":["real","simulado"]},"desde":{"type":"string","minLength":10,"maxLength":10,"pattern":"^[0-9]{4}-[0-9]{2}-[0-9]{2}$","format":"date"},"hasta":{"type":"string","minLength":10,"maxLength":10,"pattern":"^[0-9]{4}-[0-9]{2}-[0-9]{2}$","format":"date"},"ciudad_id":{"description":"Código DANE de la ciudad filtrada; null sin filtro.","anyOf":[{"type":"string","minLength":5,"maxLength":5,"pattern":"^[0-9]{5}$"},{"type":"null"}]},"generado_en":{"type":"string","minLength":1,"maxLength":40,"format":"date-time"},"universo":{"description":"reportes: reportes del origen en el rango; con_decision: cuántos de ellos tienen al menos una decisión humana, también los devueltos (una decisión no es necesariamente final); sin_origen: reportes del rango (y de la ciudad) sin score vigente, que no entran en ningún otro bloque y son los mismos para real y simulado.","type":"object","additionalProperties":false,"required":["reportes","con_decision","sin_origen"],"properties":{"reportes":{"type":"integer","minimum":0},"con_decision":{"type":"integer","minimum":0},"sin_origen":{"type":"integer","minimum":0}}},"triage":{"description":"Distribución del score vigente frente al resultado: una fila por combinación presente de score entero (floor del score, 100 como máximo), banda del score, resultado y motivo, con n reportes. resultado: aprobado, rechazado o devuelto por el estado del reporte; duplicado_humano si la última decisión fue marcar_duplicado y duplicado_ia si no; descartado_ia para el descarte automático; en_espera para en_revision; en_proceso para el resto. motivo es la categoria_motivo de la última decisión cuando el resultado es rechazado o devuelto, y null en cualquier otro resultado. Sin repetir la combinación; una combinación ausente vale 0.","type":"array","maxItems":6060,"items":{"type":"object","additionalProperties":false,"required":["score","banda","resultado","motivo","n"],"properties":{"score":{"type":"integer","minimum":0,"maximum":100},"banda":{"type":"string","enum":["descartar","revisar","aceptar"]},"resultado":{"type":"string","enum":["aprobado","rechazado","devuelto","duplicado_humano","duplicado_ia","descartado_ia","en_espera","en_proceso"]},"motivo":{"anyOf":[{"type":"string","enum":["evidencia_insuficiente","fraude_sospechado","no_es_infraccion","duplicado","datos_incompletos","fuera_de_jurisdiccion","otro"]},{"type":"null"}]},"n":{"type":"integer","minimum":1}},"if":{"properties":{"resultado":{"enum":["rechazado","devuelto"]}}},"then":{"properties":{"motivo":{"type":"string","enum":["evidencia_insuficiente","fraude_sospechado","no_es_infraccion","duplicado","datos_incompletos","fuera_de_jurisdiccion","otro"]}}},"else":{"properties":{"motivo":{"type":"null"}}}}},"umbrales":{"description":"Umbrales de los perfiles de ejecución con los que se calcularon los scores vigentes del universo: una fila por perfil y par de umbrales, con los reportes que puntuó y el instante de su último cálculo. La web toma como umbral vigente el de ultimo_calculo más reciente.","type":"array","maxItems":50,"items":{"type":"object","additionalProperties":false,"required":["perfil_clave","umbral_bajo","umbral_alto","reportes","ultimo_calculo"],"properties":{"perfil_clave":{"type":"string","minLength":17,"maxLength":40,"pattern":"^perfil-[0-9]{4}-[0-9]{2}-v[0-9]+$"},"umbral_bajo":{"type":"number","minimum":0,"maximum":100},"umbral_alto":{"type":"number","minimum":0,"maximum":100},"reportes":{"type":"integer","minimum":1},"ultimo_calculo":{"type":"string","minLength":1,"maxLength":40,"format":"date-time"}}}},"clasificacion":{"description":"Concordancia de la clasificación de IA con el código que confirma la persona. aprobaciones: reportes cuya última decisión es aprobar. pares: una fila por combinación de código propuesto por la clasificación que la decisión tuvo a la vista (null si no hubo o no proponía código), su fuente (null si la decisión no tuvo clasificación a la vista), código confirmado y en_candidatas (el código confirmado aparece en alguna clasificación no humana del análisis vigente), con n aprobaciones.","type":"object","additionalProperties":false,"required":["aprobaciones","pares"],"properties":{"aprobaciones":{"type":"integer","minimum":0},"pares":{"type":"array","maxItems":4096,"items":{"type":"object","additionalProperties":false,"required":["propuesto","fuente","confirmado","en_candidatas","n"],"properties":{"propuesto":{"anyOf":[{"type":"string","minLength":4,"maxLength":4,"pattern":"^[A-H][.][0-9]{2}$"},{"type":"null"}]},"fuente":{"anyOf":[{"type":"string","enum":["vlm","motor_reglas","neurocnt"]},{"type":"null"}]},"confirmado":{"type":"string","minLength":4,"maxLength":4,"pattern":"^[A-H][.][0-9]{2}$"},"en_candidatas":{"type":"boolean"},"n":{"type":"integer","minimum":1}},"if":{"properties":{"fuente":{"type":"null"}}},"then":{"properties":{"propuesto":{"type":"null"}}}}}}},"guardrails":{"description":"Alertas de los guardrails en las clasificaciones no humanas de los análisis vigentes, una fila por fuente presente: clasificaciones de esa fuente, cuántas tienen el esquema de salida válido y cuántas marcan cada alerta (texto en la imagen, inyección sospechada, salida truncada, código fuera del catálogo). No hay verdad de terreno: son tasas de alerta, no de acierto.","type":"array","maxItems":3,"items":{"type":"object","additionalProperties":false,"required":["fuente","clasificaciones","esquema_valido","texto_en_imagen","inyeccion_sospechosa","salida_truncada","fuera_de_catalogo"],"properties":{"fuente":{"type":"string","enum":["vlm","motor_reglas","neurocnt"]},"clasificaciones":{"type":"integer","minimum":0},"esquema_valido":{"type":"integer","minimum":0},"texto_en_imagen":{"type":"integer","minimum":0},"inyeccion_sospechosa":{"type":"integer","minimum":0},"salida_truncada":{"type":"integer","minimum":0},"fuera_de_catalogo":{"type":"integer","minimum":0}}}},"costo":{"description":"Consumo de modelos en todas las corridas de análisis de los reportes del origen (también las no vigentes); una corrida pendiente sin origen declarado cuenta como simulado. corridas: corridas contadas. componentes: una fila por componente presente con llamadas, cuántas registran costo, tokens de entrada y salida y costo_usd sumado (null cuando ninguna llamada registra costo).","type":"object","additionalProperties":false,"required":["corridas","componentes"],"properties":{"corridas":{"type":"integer","minimum":0},"componentes":{"type":"array","maxItems":3,"items":{"type":"object","additionalProperties":false,"required":["componente","llamadas","con_costo","tokens_entrada","tokens_salida","costo_usd"],"properties":{"componente":{"type":"string","enum":["clasificacion_vlm","neurocnt_extraccion","neurocnt_evaluacion"]},"llamadas":{"type":"integer","minimum":0},"con_costo":{"type":"integer","minimum":0},"tokens_entrada":{"type":"integer","minimum":0},"tokens_salida":{"type":"integer","minimum":0},"costo_usd":{"anyOf":[{"type":"number","minimum":0},{"type":"null"}]}}}}}},"etapas":{"description":"Etapas de los análisis vigentes, una fila por etapa presente: orden típico en la corrida (mediana de analisis_etapas.orden), corridas en que aparece, cuántas terminaron ok, omitidas o fallidas, p50_ms y p95_ms de duración de las ok (percentile_cont; null sin ninguna ok) y las omisiones por motivo.","type":"array","maxItems":17,"items":{"type":"object","additionalProperties":false,"required":["etapa","orden","corridas","ok","omitidas","fallidas","p50_ms","p95_ms","omisiones"],"properties":{"etapa":{"type":"string","enum":["integridad","exif_gps","contexto","duplicados","recaptura","ia_generada","splicing","redaccion","deteccion","ocr_placa","runt","motor_reglas","clasificacion_vlm","embeddings","miniatura","score","comparador_vehiculo"]},"orden":{"type":"integer","minimum":1,"maximum":32},"corridas":{"type":"integer","minimum":0},"ok":{"type":"integer","minimum":0},"omitidas":{"type":"integer","minimum":0},"fallidas":{"type":"integer","minimum":0},"p50_ms":{"anyOf":[{"type":"number","minimum":0},{"type":"null"}]},"p95_ms":{"anyOf":[{"type":"number","minimum":0},{"type":"null"}]},"omisiones":{"type":"array","maxItems":7,"items":{"type":"object","additionalProperties":false,"required":["motivo","n"],"properties":{"motivo":{"type":"string","enum":["sin_sospecha_previa","fuente_externa_no_disponible","dato_ausente","no_aplica","desactivada_por_configuracion","senal_bloqueante_no_calculable","recurso_no_accesible"]},"n":{"type":"integer","minimum":1}}}}}}},"total":{"description":"Duración total de los análisis vigentes completados: corridas medidas y sus percentiles 50 y 95 en milisegundos (null sin corridas).","type":"object","additionalProperties":false,"required":["corridas","p50_ms","p95_ms"],"properties":{"corridas":{"type":"integer","minimum":0},"p50_ms":{"anyOf":[{"type":"number","minimum":0},{"type":"null"}]},"p95_ms":{"anyOf":[{"type":"number","minimum":0},{"type":"null"}]}}},"senales":{"description":"Salud de las señales anti-fraude en los análisis vigentes, una fila por señal del catálogo presente: familia, clave y política; la política es la efectiva en el perfil del score vigente más reciente del universo (antifraude.politica_senal_perfil), no la del catálogo. mediciones (todas las filas de la señal; la diferencia con evaluadas + omitidas + fallidas son mediciones en sombra); vetos: una entrada por evidencia vetada por la señal en los scores vigentes, no reportes; puntaje_p50 de las evaluadas; aprobados y rechazados_fraude comparan el puntaje mínimo por reporte entre los reportes aprobados y los rechazados por fraude_sospechado.","type":"array","maxItems":64,"items":{"type":"object","additionalProperties":false,"required":["familia","clave","politica","mediciones","evaluadas","omitidas","fallidas","vetos","puntaje_p50","aprobados","rechazados_fraude"],"properties":{"familia":{"type":"string","enum":["metadatos","gps_hora","contexto","duplicado","recaptura","ia_generada","splicing","procedencia","hash_cliente","calidad","captura"]},"clave":{"type":"string","minLength":2,"maxLength":60,"pattern":"^[a-z][a-z0-9_]{1,59}$"},"politica":{"type":"string","enum":["bloqueante","degradante","informativa"]},"mediciones":{"type":"integer","minimum":0},"evaluadas":{"type":"integer","minimum":0},"omitidas":{"type":"integer","minimum":0},"fallidas":{"type":"integer","minimum":0},"vetos":{"type":"integer","minimum":0},"puntaje_p50":{"anyOf":[{"type":"number","minimum":0,"maximum":100},{"type":"null"}]},"aprobados":{"description":"Reportes del grupo con la señal evaluada y mediana de su puntaje mínimo por reporte (null sin reportes).","type":"object","additionalProperties":false,"required":["reportes","puntaje_p50"],"properties":{"reportes":{"type":"integer","minimum":0},"puntaje_p50":{"anyOf":[{"type":"number","minimum":0,"maximum":100},{"type":"null"}]}}},"rechazados_fraude":{"description":"Reportes del grupo con la señal evaluada y mediana de su puntaje mínimo por reporte (null sin reportes).","type":"object","additionalProperties":false,"required":["reportes","puntaje_p50"],"properties":{"reportes":{"type":"integer","minimum":0},"puntaje_p50":{"anyOf":[{"type":"number","minimum":0,"maximum":100},{"type":"null"}]}}}}}},"placa":{"description":"Lectura de placa del vehículo objetivo de cada reporte (conteos, nunca la placa). La lectura es la del reporte y puede provenir de una corrida anterior del mismo reporte, no necesariamente del análisis vigente. vehiculos_objetivo; intentadas (intento distinto de no_intentada), obtenidas, sin_resultado y en_curso por estado del intento; con_placa (lectura presente), legibles (hoy coincide con con_placa), consulta_fallida; confianza_p50 de la lectura (0 a 1, null sin lecturas con confianza) y con_confianza, las lecturas que la registran. La purga de un reporte anula su placa: con_placa baja con la retención mientras obtenidas se conserva.","type":"object","additionalProperties":false,"required":["vehiculos_objetivo","intentadas","obtenidas","sin_resultado","en_curso","con_placa","legibles","consulta_fallida","confianza_p50","con_confianza"],"properties":{"vehiculos_objetivo":{"type":"integer","minimum":0},"intentadas":{"type":"integer","minimum":0},"obtenidas":{"type":"integer","minimum":0},"sin_resultado":{"type":"integer","minimum":0},"en_curso":{"type":"integer","minimum":0},"con_placa":{"type":"integer","minimum":0},"legibles":{"type":"integer","minimum":0},"consulta_fallida":{"type":"integer","minimum":0},"confianza_p50":{"anyOf":[{"type":"number","minimum":0,"maximum":1},{"type":"null"}]},"con_confianza":{"type":"integer","minimum":0}}}},"$defs":{"dia":{"type":"string","minLength":10,"maxLength":10,"pattern":"^[0-9]{4}-[0-9]{2}-[0-9]{2}$","format":"date"},"conteo":{"type":"integer","minimum":0},"conteo_positivo":{"type":"integer","minimum":1},"ms":{"anyOf":[{"type":"number","minimum":0},{"type":"null"}]},"puntaje":{"anyOf":[{"type":"number","minimum":0,"maximum":100},{"type":"null"}]},"codigo":{"type":"string","minLength":4,"maxLength":4,"pattern":"^[A-H][.][0-9]{2}$"},"banda":{"type":"string","enum":["descartar","revisar","aceptar"]},"resultado":{"type":"string","enum":["aprobado","rechazado","devuelto","duplicado_humano","duplicado_ia","descartado_ia","en_espera","en_proceso"]},"categoria_motivo":{"type":"string","enum":["evidencia_insuficiente","fraude_sospechado","no_es_infraccion","duplicado","datos_incompletos","fuera_de_jurisdiccion","otro"]},"fuente":{"type":"string","enum":["vlm","motor_reglas","neurocnt"]},"grupo_decision":{"description":"Reportes del grupo con la señal evaluada y mediana de su puntaje mínimo por reporte (null sin reportes).","type":"object","additionalProperties":false,"required":["reportes","puntaje_p50"],"properties":{"reportes":{"type":"integer","minimum":0},"puntaje_p50":{"anyOf":[{"type":"number","minimum":0,"maximum":100},{"type":"null"}]}}}}}'::json, pg_temp.j(c)::json),
          c || ' cumple metricas_evaluacion_continua.v1') end
  from unnest(array['ec_real', 'ec_sim', 'ec_sin_ciudad', 'ec_dia05', 'ec_vacio']) as c;
select case when current_setting('qtpillo.harness', true) = 'true'
  then skip('pg_jsonschema no disponible en arnes; lo comprueba Supabase', 1)
  else ok(extensions.json_matches_schema('{"$schema":"https://json-schema.org/draft/2020-12/schema","$id":"https://qtpillo.quipux.com/schemas/metricas_impacto.v1.json","title":"metricas_impacto.v1","description":"Analítica de impacto del piloto para la vista Infracciones y ciudadanía de /backoffice/metricas: salida de public.metricas_impacto(p_origen, p_desde, p_hasta, p_ciudad_id), que solo ejecutan validador y administrador. Un solo origen por respuesta, nunca mezclado: el origen de un reporte es el origen_dato del análisis de su score vigente y los reportes sin score vigente se cuentan únicamente en universo.sin_origen. Cada bloque se refiere a los reportes del origen recibidos en el rango (y de la ciudad, si se filtra); días en America/Bogota sobre recibido_en; el rango [desde, hasta] incluye ambos extremos y tiene de 1 a 366 días. Conteos exactos, sin supresión por k, porque la vista es interna; aun así la respuesta no contiene placas, identificadores de reportes, autores o validadores, coordenadas ni textos: las personas y las placas aparecen solo como cantidades agregadas.","type":"object","additionalProperties":false,"required":["version","origen","desde","hasta","ciudad_id","generado_en","universo","flujo","infracciones","vehiculos","ciudadania","placas","decisiones"],"properties":{"version":{"type":"integer","const":1},"origen":{"type":"string","enum":["real","simulado"]},"desde":{"type":"string","minLength":10,"maxLength":10,"pattern":"^[0-9]{4}-[0-9]{2}-[0-9]{2}$","format":"date"},"hasta":{"type":"string","minLength":10,"maxLength":10,"pattern":"^[0-9]{4}-[0-9]{2}-[0-9]{2}$","format":"date"},"ciudad_id":{"description":"Código DANE de la ciudad filtrada; null sin filtro.","anyOf":[{"type":"string","minLength":5,"maxLength":5,"pattern":"^[0-9]{5}$"},{"type":"null"}]},"generado_en":{"type":"string","minLength":1,"maxLength":40,"format":"date-time"},"universo":{"description":"reportes: reportes del origen en el rango; decididos: cuántos de ellos tienen al menos una decisión humana, también los devueltos (una decisión no es necesariamente final); sin_origen: reportes del rango (y de la ciudad) sin score vigente, que no entran en ningún otro bloque y son los mismos para real y simulado.","type":"object","additionalProperties":false,"required":["reportes","decididos","sin_origen"],"properties":{"reportes":{"type":"integer","minimum":0},"decididos":{"type":"integer","minimum":0},"sin_origen":{"type":"integer","minimum":0}}},"flujo":{"description":"Recorrido recibidos → banda del score vigente → resultado: una fila por par presente de banda y resultado con n reportes (resultado con el mismo significado que en metricas_evaluacion_continua.v1). Sin repetir el par; un par ausente vale 0.","type":"array","maxItems":24,"items":{"type":"object","additionalProperties":false,"required":["banda","resultado","n"],"properties":{"banda":{"type":"string","enum":["descartar","revisar","aceptar"]},"resultado":{"type":"string","enum":["aprobado","rechazado","devuelto","duplicado_humano","duplicado_ia","descartado_ia","en_espera","en_proceso"]},"n":{"type":"integer","minimum":1}}}},"infracciones":{"description":"Infracciones por código oficial. La propuesta principal de un reporte es la clasificación no humana de su análisis vigente con código de mayor confianza; puede diferir de la clasificación que la persona tuvo a la vista al decidir (la de clasificacion.pares en metricas_evaluacion_continua.v1). sin_propuesta: reportes sin esa propuesta. codigos: una fila por código presente con los reportes que lo tienen como propuesta principal (propuestos) y, entre ellos, aprobados, rechazados y en_espera por su resultado; confirmados cuenta las aprobaciones cuyo código confirmado por la persona es ese código, tuvieran o no esa propuesta.","type":"object","additionalProperties":false,"required":["sin_propuesta","codigos"],"properties":{"sin_propuesta":{"type":"integer","minimum":0},"codigos":{"type":"array","maxItems":64,"items":{"type":"object","additionalProperties":false,"required":["codigo","propuestos","aprobados","rechazados","en_espera","confirmados"],"properties":{"codigo":{"type":"string","minLength":4,"maxLength":4,"pattern":"^[A-H][.][0-9]{2}$"},"propuestos":{"type":"integer","minimum":0},"aprobados":{"type":"integer","minimum":0},"rechazados":{"type":"integer","minimum":0},"en_espera":{"type":"integer","minimum":0},"confirmados":{"type":"integer","minimum":0}}}}}},"vehiculos":{"description":"Tipo de vehículo que declara la persona (no_declarado si no lo indicó) frente al tipo del vehículo objetivo detectado (no_detectado si no hay); el tipo detectado es el del reporte y puede provenir de una corrida anterior del mismo reporte: una fila por par presente con n reportes. Sin repetir el par; un par ausente vale 0.","type":"array","maxItems":64,"items":{"type":"object","additionalProperties":false,"required":["declarado","detectado","n"],"properties":{"declarado":{"type":"string","enum":["carro","moto","taxi","bus","camion","bicicleta","otro","no_declarado"]},"detectado":{"type":"string","enum":["carro","moto","taxi","bus","camion","bicicleta","otro","no_detectado"]},"n":{"type":"integer","minimum":1}}}},"ciudadania":{"description":"Participación ciudadana agregada, nunca por persona: autores distintos del universo; nuevos y recurrentes (con algún reporte recibido antes de desde, de cualquier origen y ciudad: el origen describe al motor, no a la persona); anonimas y registradas según el estado actual de la cuenta del autor; tramos por número de reportes del autor en el rango, siempre los cuatro en el orden 1, 2-3, 4-9, 10+, con sus autores, reportes, aprobados y rechazados; con_relato: reportes con descripción del ciudadano (baja con la retención, porque la purga anula el relato); con_tipo_declarado: reportes con tipo de vehículo declarado; avisos: reportes por versión del aviso legal aceptado.","type":"object","additionalProperties":false,"required":["autores","nuevos","recurrentes","anonimas","registradas","tramos","con_relato","con_tipo_declarado","avisos"],"properties":{"autores":{"type":"integer","minimum":0},"nuevos":{"type":"integer","minimum":0},"recurrentes":{"type":"integer","minimum":0},"anonimas":{"type":"integer","minimum":0},"registradas":{"type":"integer","minimum":0},"tramos":{"type":"array","minItems":4,"maxItems":4,"items":{"type":"object","additionalProperties":false,"required":["tramo","autores","reportes","aprobados","rechazados"],"properties":{"tramo":{"type":"string","enum":["1","2-3","4-9","10+"]},"autores":{"type":"integer","minimum":0},"reportes":{"type":"integer","minimum":0},"aprobados":{"type":"integer","minimum":0},"rechazados":{"type":"integer","minimum":0}}}},"con_relato":{"type":"integer","minimum":0},"con_tipo_declarado":{"type":"integer","minimum":0},"avisos":{"type":"array","maxItems":20,"items":{"type":"object","additionalProperties":false,"required":["version","reportes"],"properties":{"version":{"type":"string","minLength":10,"maxLength":20,"pattern":"^[0-9]{4}-[0-9]{2}-v[0-9]+$"},"reportes":{"type":"integer","minimum":1}}}}}},"placas":{"description":"Placas del vehículo objetivo como cantidades, nunca sus valores. La lectura es la del reporte y puede provenir de una corrida anterior del mismo reporte; la purga anula la placa, así que con_placa y distintas bajan con la retención. vehiculos_objetivo, con_placa (lectura presente) y distintas; reincidencia por número de reportes de la misma placa en el rango, siempre los tres tramos en el orden 1, 2, 3+ con las placas de cada uno; pares_autor_placa_repetidos: pares de autor y placa con dos o más reportes.","type":"object","additionalProperties":false,"required":["vehiculos_objetivo","con_placa","distintas","reincidencia","pares_autor_placa_repetidos"],"properties":{"vehiculos_objetivo":{"type":"integer","minimum":0},"con_placa":{"type":"integer","minimum":0},"distintas":{"type":"integer","minimum":0},"reincidencia":{"type":"array","minItems":3,"maxItems":3,"items":{"type":"object","additionalProperties":false,"required":["tramo","placas"],"properties":{"tramo":{"type":"string","enum":["1","2","3+"]},"placas":{"type":"integer","minimum":0}}}},"pares_autor_placa_repetidos":{"type":"integer","minimum":0}}},"decisiones":{"description":"Todas las decisiones humanas sobre los reportes del universo, una fila por combinación presente de acción, categoria_motivo (obligatoria al rechazar o devolver; null si la decisión no la lleva) y vía, con n decisiones. Sin validadores ni textos de motivo.","type":"array","maxItems":96,"items":{"type":"object","additionalProperties":false,"required":["accion","categoria_motivo","via","n"],"properties":{"accion":{"type":"string","enum":["aprobar","rechazar","devolver","marcar_duplicado"]},"categoria_motivo":{"anyOf":[{"type":"string","enum":["evidencia_insuficiente","fraude_sospechado","no_es_infraccion","duplicado","datos_incompletos","fuera_de_jurisdiccion","otro"]},{"type":"null"}]},"via":{"type":"string","enum":["backoffice","mcp","api"]},"n":{"type":"integer","minimum":1}},"if":{"properties":{"accion":{"enum":["rechazar","devolver"]}}},"then":{"properties":{"categoria_motivo":{"type":"string","enum":["evidencia_insuficiente","fraude_sospechado","no_es_infraccion","duplicado","datos_incompletos","fuera_de_jurisdiccion","otro"]}}}}}},"$defs":{"dia":{"type":"string","minLength":10,"maxLength":10,"pattern":"^[0-9]{4}-[0-9]{2}-[0-9]{2}$","format":"date"},"conteo":{"type":"integer","minimum":0},"conteo_positivo":{"type":"integer","minimum":1},"categoria_motivo":{"type":"string","enum":["evidencia_insuficiente","fraude_sospechado","no_es_infraccion","duplicado","datos_incompletos","fuera_de_jurisdiccion","otro"]}}}'::json, pg_temp.j(c)::json),
          c || ' cumple metricas_impacto.v1') end
  from unnest(array['im_real', 'im_sim', 'im_sin_ciudad', 'im_vacio', 'im_d0210']) as c;

select * from finish();
rollback;

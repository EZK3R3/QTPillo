-- =============================================================================
-- QTPillo · test 144 · exportacion del dataset de entrenamiento
-- Cubre RD-06, RD-07 y RD-09 (sdd/reto1-expediente-validador/spec; DA-67, DA-92, DA-93, DA-94)
-- · valida lote 144
-- Garantia: exportaciones_entrenamiento y casos_entrenamiento_exportados tienen RLS sin
-- politicas y ningun privilegio para los roles de cliente ni de conexion; las seis funciones
-- del exportador son SECURITY DEFINER, con search_path vacio, firmas con los nombres de
-- argumento que usa el worker y EXECUTE solo para qtpillo_worker, y dentro solo pasa el rol de
-- conexion qtpillo_worker (42501 exportacion_no_autorizada, incluso para el owner); las
-- auxiliares no las ejecuta nadie. Hay una sola exportacion abierta a la vez (P0001
-- exportacion_en_curso; la abierta hace mas de 6 horas se da por fallida).
-- casos_entrenamiento_pendientes devuelve solo reportes de origen real (DA-67), no purgados, de
-- una ciudad, con decision humana o retroalimentacion, sin retiro pendiente y con huella de
-- materia distinta de la exportada; nivel completo con aviso 2026-10-v4 o posterior, sin
-- exclusion y con redactada, y reducido en otro caso. La materia no lleva ningun uuid,
-- coordenadas, direccion, relato, comentarios ni motivo; la placa (leida y corregida) y las
-- redactadas solo en el nivel completo, nunca el original. La purga de un reporte exportado
-- pide su retiro total y la exclusion posterior de un caso exportado con fotos pide su retiro
-- de fotos; confirmado el de fotos, el caso vuelve a estar pendiente en el nivel reducido. El
-- cierre fija estado y totales y deja entrenamiento.exportacion en auditoria_log sin ids de casos.
-- En el arnes pg_jsonschema es un stub: la validacion de los casos contra caso_entrenamiento.v1
-- se omite con skip y corre en Supabase con la copia literal.
-- =============================================================================
begin;
select plan(132);

-- Preparacion exclusiva de pruebas: membresias para ejecutar como los roles de conexion y un
-- limite de ingesta holgado; se revierten con el ROLLBACK final.
grant qtpillo_worker, qtpillo_api to postgres;
update public.configuraciones set vigente_hasta = now()
 where clave = 'limites_ingesta' and vigente_hasta is null;
insert into public.configuraciones (clave, version, valor, descripcion)
select 'limites_ingesta', max(version) + 1,
       '{"version":1,"ventana_minutos":60,"max_por_autor":1000,"max_por_dispositivo":1000}',
       'limite de prueba 122'
  from public.configuraciones where clave = 'limites_ingesta';

-- 1 ciudadano autor · 2 validador
insert into auth.users (instance_id, id, aud, role, email, created_at, updated_at)
select '00000000-0000-0000-0000-000000000000', ('12200000-0000-4000-8000-00000000000' || n)::uuid,
       'authenticated', 'authenticated', 'u' || n || '@t122.test', now(), now()
  from generate_series(1, 2) as n
on conflict (id) do nothing;
update public.perfiles set rol = 'validador' where id = '12200000-0000-4000-8000-000000000002';

-- Una ciudad de prueba (codigo DANE que no existe) inactiva: la geocerca no la asigna.
insert into public.ciudades (codigo_dane, nombre, departamento, centro, activa)
values ('98122', 'Ciudad de prueba 122', 'Prueba',
        extensions.st_setsrid(extensions.st_makepoint(-75.58, 6.24), 4326)::extensions.geography, false)
on conflict (codigo_dane) do nothing;

create temp table t122 (clave text primary key, valor text);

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
-- u(n): la persona n · x(sufijo): un id de la prueba.
create function pg_temp.u(p_n integer) returns text
language sql immutable as $f$ select '12200000-0000-4000-8000-00000000000' || p_n $f$;
create function pg_temp.x(p_sufijo text) returns text
language sql immutable as $f$ select '12200000-0000-4000-8000-' || lpad(p_sufijo, 12, '0') $f$;
-- guardar(clave, texto) guarda una respuesta y la devuelve; j(clave) la lee como jsonb (null si
-- fue un error); id(clave) es el id de la retroalimentacion guardada.
create function pg_temp.guardar(p_clave text, p_valor text) returns text
language sql as $f$
  insert into t122 (clave, valor) values (p_clave, p_valor)
  on conflict (clave) do update set valor = excluded.valor
  returning valor;
$f$;
create function pg_temp.j(p_clave text) returns jsonb
language plpgsql as $f$
declare v text;
begin
  select t.valor into v from t122 t where t.clave = p_clave;
  return v::jsonb;
exception when others then
  return null;
end $f$;
create function pg_temp.id(p_clave text) returns text
language sql as $f$ select pg_temp.j(p_clave) ->> 'id' $f$;
create function pg_temp.v(p_clave text) returns text
language sql as $f$ select t.valor from t122 t where t.clave = p_clave $f$;
-- evidencia(reporte, tipo): la original o la redactada del reporte (la crea la primera vez).
create function pg_temp.evidencia(p_reporte text, p_tipo public.tipo_evidencia default 'original')
returns uuid language plpgsql as $f$
declare
  v_id  uuid;
  v_sha text;
  v_ori uuid;
begin
  select e.id into v_id from public.evidencias e
   where e.reporte_id = p_reporte::uuid and e.tipo = p_tipo and e.orden = 1;
  if v_id is not null then
    return v_id;
  end if;
  v_id  := gen_random_uuid();
  v_sha := encode(extensions.digest(v_id::text, 'sha256'), 'hex');
  if p_tipo = 'original' then
    insert into public.evidencias (id, reporte_id, tipo, orden, bucket, ruta_storage, mime,
                                   tamano_bytes, sha256_servidor, hash_cliente)
    select v_id, r.id, 'original', 1, 'evidencias-originales',
           r.autor_id::text || '/' || r.id::text || '/' || v_id::text || '.jpg',
           'image/jpeg', 500000, v_sha, v_sha
      from public.reportes r where r.id = p_reporte::uuid;
  else
    v_ori := pg_temp.evidencia(p_reporte);
    insert into public.evidencias (id, reporte_id, tipo, orden, bucket, ruta_storage, mime,
                                   tamano_bytes, sha256_servidor, derivada_de, modelo_id,
                                   regiones_redactadas, ancho_px, alto_px, integridad_verificada_en)
    select v_id, r.id, 'redactada', 1, 'evidencias-derivadas',
           r.autor_id::text || '/' || r.id::text || '/' || v_id::text || '_redactada.jpg',
           'image/jpeg', 500, v_sha, v_ori,
           (select m.id from public.modelos_ia m where m.clave = 'redaccion-egoblur-gen2'),
           '[{"tipo":"rostro","bbox":[0.05,0.05,0.2,0.25]}]'::jsonb, 100, 100, now()
      from public.reportes r where r.id = p_reporte::uuid;
  end if;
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
-- puntuar(reporte, puntaje, completar, real): corrida real (o simulada) tomada por el worker con seis senales
-- evaluadas con el mismo puntaje, score por evidencia y score oficial con el perfil vigente y
-- sus umbrales. Con completar, la corrida termina y la base lleva el reporte a en_revision o a
-- descartado segun la banda; sin completar, el reporte queda en_analisis.
create function pg_temp.puntuar(p_reporte text, p_puntaje numeric, p_completar boolean default true,
                                p_real boolean default true)
returns uuid language plpgsql as $f$
declare
  v_ana       uuid;
  v_perfil    uuid;
  v_bajo      numeric;
  v_alto      numeric;
  v_banda     public.decision_umbral;
  v_plagio    numeric := round((100 - p_puntaje) / 100, 4);
  v_evidencia uuid := pg_temp.evidencia(p_reporte);
begin
  insert into public.analisis (reporte_id, version) values (p_reporte::uuid, 1)
  returning id into v_ana;
  update public.analisis a
     set estado = 'en_proceso', worker_id = 'w-test-122',
         pipeline_version = (select c.valor ->> 'version' from antifraude.perfiles_ejecucion p
                               join public.configuraciones c on c.id = p.configuracion_pipeline_id
                              where p.id = a.perfil_ejecucion_id)
   where a.id = v_ana;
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
  v_banda := antifraude.banda_score(p_puntaje, v_bajo, v_alto);
  insert into antifraude.scores_evidencia
    (analisis_id, evidencia_id, score_bruto, score, decision_umbral, probabilidad_plagio,
     senales_evaluadas, confianza_media, vetos_aplicados)
  values (v_ana, v_evidencia, p_puntaje, p_puntaje, v_banda, v_plagio, 6, 0.930, '[]');
  insert into antifraude.scores
    (analisis_id, reporte_id, perfil_ejecucion_id, score_bruto, score, umbral_bajo, umbral_alto,
     decision_umbral, revision_sugerida, evidencia_determinante_id, probabilidad_plagio,
     vetos_aplicados, calculado_en, agregacion, score_card)
  values (v_ana, p_reporte::uuid, v_perfil, p_puntaje, p_puntaje, v_bajo, v_alto, v_banda, false,
          v_evidencia, v_plagio, '[]', now() - interval '1 hour',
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
  if p_completar then
    update public.analisis set estado = 'completado' where id = v_ana;
  end if;
  return v_ana;
end $f$;
-- vehiculo(id, reporte, objetivo, tipo, placa, color, marca): ficha del analisis con la lectura
-- del OCR.
create function pg_temp.vehiculo(p_id text, p_reporte text, p_objetivo boolean, p_tipo public.tipo_vehiculo,
                                 p_placa text default null, p_color text default null, p_marca text default null)
returns void language sql as $f$
  insert into public.vehiculos_reporte (id, reporte_id, evidencia_id, es_objetivo, bbox, tipo_vehiculo, placa,
                                        placa_confianza, placa_legible, intento_estado, modelo_ocr_id, color, marca)
  values (p_id::uuid, p_reporte::uuid, pg_temp.evidencia(p_reporte), p_objetivo, '[0.1,0.1,0.5,0.5]'::jsonb,
          p_tipo, p_placa, case when p_placa is not null then 0.91 end, p_placa is not null,
          case when p_placa is not null then 'obtenida' else 'sin_resultado' end,
          (select m.id from public.modelos_ia m where m.clave = 'ocr-plate-recognizer'), p_color, p_marca);
$f$;
-- clasificar(id, analisis, fuente, codigo, literal): propuesta de una corrida; la humana la firma
-- el validador 2.
create function pg_temp.clasificar(p_id text, p_ana uuid, p_fuente public.fuente_clasificacion,
                                   p_codigo text, p_literal text default null)
returns void language sql as $f$
  insert into public.clasificaciones (id, analisis_id, reporte_id, fuente, codigo_infraccion, literal, confianza,
                                      razonamiento, esquema_valido, modelo_id, prompt_version, guardrails, detalle,
                                      creado_por)
  select p_id::uuid, a.id, a.reporte_id, p_fuente, p_codigo, p_literal,
         case when p_fuente = 'humano' then 1 else 0.9 end,
         'Razonamiento centinela de la prueba 122', true,
         (select m.id from public.modelos_ia m
           where m.clave = case p_fuente when 'vlm' then 'vlm-innti-dev' when 'motor_reglas' then 'motor-reglas-pico-placa' end),
         case when p_fuente = 'vlm' then 'clasificacion.v1' end, '{}'::jsonb,
         case when p_fuente = 'motor_reglas' then '{"regla_verificada":false,"aplica":true}'::jsonb
              else '{}'::jsonb end,
         case when p_fuente = 'humano' then pg_temp.u(2)::uuid end
    from public.analisis a where a.id = p_ana;
$f$;
-- reporte(id, ciudad): reporte del ciudadano 1 con un relato centinela, insertado como postgres.
create function pg_temp.reporte(p_id text, p_ciudad text default '98122') returns void
language plpgsql as $f$
begin
  insert into public.reportes (id, autor_id, ubicacion, aviso_legal_id, consentimiento_hash, tipo_vehiculo_declarado,
                               descripcion_ciudadano)
  values (pg_temp.x(p_id)::uuid, pg_temp.u(1)::uuid,
          extensions.st_setsrid(extensions.st_makepoint(-75.5812, 6.2442), 4326)::extensions.geography,
          (select id from public.avisos_legales where vigente_hasta is null),
          (select sha256 from public.avisos_legales where vigente_hasta is null), 'carro',
          'Relato centinela de la prueba 122 con la placa ABC123');
  update public.reportes set ciudad_id = p_ciudad where id = pg_temp.x(p_id)::uuid;
end $f$;
-- caso(id, real, redactada, ciudad): reporte con score 80 (en revision), vehiculo objetivo 1<id> con
-- placa ABC123, propuesta VLM 2<id> C.02 a, contexto con barrio, comuna y direccion centinela y,
-- si se pide, su redactada.
create function pg_temp.caso(p_id text, p_real boolean default true, p_redactada boolean default true,
                             p_ciudad text default '98122')
returns void language plpgsql as $f$
declare
  v_ana uuid;
begin
  perform pg_temp.reporte(p_id, p_ciudad);
  v_ana := pg_temp.puntuar(pg_temp.x(p_id), 80, false, p_real);
  perform pg_temp.vehiculo(pg_temp.x('1' || p_id), pg_temp.x(p_id), true, 'carro', 'ABC123', 'Rojo', 'Renault');
  -- Lo observado por el VLM y la ficha registral del RUNT con su comparacion: solo lo observado
  -- entra en la materia.
  update public.vehiculos_reporte
     set color_obs = 'Blanco', marca_obs = 'Mazda', color_obs_conf = 0.8, marca_obs_conf = 0.7,
         runt_fuente = 'mock',
         runt_snapshot = '{"soat_vigente": true, "soat_vence": "2027-01-01", "rtm_vigente": false,
                           "rtm_vence": "2026-12-31", "clase": "AUTOMOVIL", "servicio": "PARTICULAR",
                           "consultado_en": "2026-10-01T00:00:00Z"}',
         comparacion_vehiculo = '{"color": {"observado": "Blanco", "registral": "Rojo", "resultado": "discrepa"},
                                  "marca": {"observado": "Mazda", "registral": "Renault", "resultado": "discrepa"},
                                  "fuente_ficha": "mock"}'
   where id = pg_temp.x('1' || p_id)::uuid;
  perform pg_temp.clasificar(pg_temp.x('2' || p_id), v_ana, 'vlm', 'C.02', 'a');
  insert into public.contexto_reporte (reporte_id, direccion_aproximada, barrio, comuna, posicion_sol, clima)
  values (pg_temp.x(p_id)::uuid, 'Calle centinela 10 # 20-30', 'Laureles', 'Comuna 11', 'dia', '{"weather_code": 3}');
  if p_redactada then
    perform pg_temp.evidencia(pg_temp.x(p_id), 'redactada');
  end if;
  update public.analisis set estado = 'completado' where id = v_ana;
end $f$;
-- decidir(id): el validador 2 aprueba C.02 a con un motivo centinela.
create function pg_temp.decidir(p_id text) returns void
language sql as $f$
  insert into public.decisiones (reporte_id, validador_id, accion, score_id, clasificacion_ia_id, codigo_confirmado,
                                 literal_confirmado, motivo, via)
  select r.id, pg_temp.u(2)::uuid, 'aprobar', r.score_vigente_id, pg_temp.x('2' || p_id)::uuid, 'C.02', 'a',
         'Motivo centinela de la prueba 122.', 'backoffice'
    from public.reportes r where r.id = pg_temp.x(p_id)::uuid;
$f$;
-- retro(id, campo, veredicto, valor, comentario): retroalimentacion del validador 2 sobre el
-- vehiculo objetivo del reporte, por la RPC.
create function pg_temp.retro(p_id text, p_campo text, p_veredicto text, p_valor jsonb default null,
                              p_comentario text default null)
returns text language sql as $f$
  select pg_temp.como('authenticated', pg_temp.u(2), format('select public.registrar_retroalimentacion(%L::jsonb)::text',
    jsonb_build_object('version', 1, 'reporte_id', pg_temp.x(p_id), 'campo', p_campo, 'objetivo_tipo', 'vehiculo',
                       'objetivo_id', pg_temp.x('1' || p_id), 'objetivo_clave', null, 'objetivo_evidencia_id', null,
                       'veredicto', p_veredicto, 'valor_corregido', p_valor, 'comentario', p_comentario,
                       'reemplaza_id', null)))
$f$;
-- w(sql): sql como el rol de conexion del worker, sin JWT.
create function pg_temp.w(p_sql text) returns text
language sql as $f$ select pg_temp.como('qtpillo_worker', null, p_sql) $f$;
-- pend(clave, limite): guarda casos_entrenamiento_pendientes del worker como un arreglo.
create function pg_temp.pend(p_clave text, p_limite integer default 100) returns text
language sql as $f$
  select pg_temp.guardar(p_clave, pg_temp.w(format(
    'select coalesce(jsonb_agg(to_jsonb(p) order by p.reporte_id), ''[]''::jsonb)::text
       from public.casos_entrenamiento_pendientes(p_limite => %s) p', p_limite)))
$f$;
-- caso_de(clave, id): el caso pendiente de ese reporte en una respuesta guardada (null si no esta).
create function pg_temp.caso_de(p_clave text, p_id text) returns jsonb
language sql as $f$
  select e from jsonb_array_elements(pg_temp.j(p_clave)) as e where e ->> 'reporte_id' = pg_temp.x(p_id)
$f$;
-- ids(clave): los reportes de la prueba presentes en una respuesta guardada, por id.
create function pg_temp.ids(p_clave text) returns text[]
language sql as $f$
  select coalesce(array_agg(right(e ->> 'reporte_id', 2) order by e ->> 'reporte_id'), '{}')
    from jsonb_array_elements(pg_temp.j(p_clave)) as e where e ->> 'reporte_id' like '12200000-%'
$f$;
-- registro(id, clave): el caso como lo registra el worker tras escribirlo en R2.
create function pg_temp.registro(p_clave text, p_id text) returns jsonb
language sql as $f$
  select jsonb_build_object('reporte_id', c ->> 'reporte_id', 'nivel', c ->> 'nivel',
                            'huella_caso', encode(extensions.digest('caso ' || (c ->> 'reporte_id'), 'sha256'), 'hex'),
                            'huella_materia', c ->> 'huella_materia',
                            'fotos_exportadas', jsonb_array_length(c -> 'redactadas'))
    from (select pg_temp.caso_de(p_clave, p_id) as c) s
$f$;
-- fila(id): el estado del caso exportado.
create function pg_temp.fila(p_id text) returns jsonb
language sql as $f$
  select jsonb_build_object('nivel', c.nivel, 'fotos', c.fotos_exportadas,
                            'retiro', c.retiro_solicitado_en is not null, 'retirado', c.retirado_en is not null,
                            'retiro_fotos', c.retiro_fotos_solicitado_en is not null,
                            'fotos_retiradas', c.fotos_retiradas_en is not null)
    from public.casos_entrenamiento_exportados c where c.reporte_id = pg_temp.x(p_id)::uuid
$f$;

-- =============================================================================
-- Fixtures (reportes del ciudadano 1 en la ciudad 98122, aviso vigente 2026-10-v4)
-- =============================================================================
-- c1 real con redactada, aprobado y con la placa corregida por el equipo (con comentario): completo
-- c2 como c1 pero con las fotos excluidas: reducido · c3 como c1 pero aceptado con el aviso v3: reducido
-- c4 sin redactada, aprobado: reducido · c8 con redactada, solo retroalimentacion (sin decision): completo
-- Fuera: c5 simulado aprobado · c6 sin decision ni retroalimentacion · c7 aprobado sin ciudad ·
-- c9 aprobado y purgado antes de exportarse
select pg_temp.caso(v.id, v.real, v.redactada, v.ciudad)
  from (values ('c1', true, true, '98122'), ('c2', true, true, '98122'), ('c3', true, true, '98122'),
               ('c4', true, false, '98122'), ('c5', false, true, '98122'), ('c6', true, true, '98122'),
               ('c7', true, true, null), ('c8', true, true, '98122'), ('c9', true, true, '98122')) as v(id, real, redactada, ciudad);
update public.reportes set entrenamiento_fotos_excluidas = true where id = pg_temp.x('c2')::uuid;
update public.reportes set aviso_legal_id = (select id from public.avisos_legales where version = '2026-09-v3'),
                           consentimiento_hash = (select sha256 from public.avisos_legales where version = '2026-09-v3')
 where id = pg_temp.x('c3')::uuid;
select pg_temp.decidir(v.id) from unnest(array['c1', 'c2', 'c3', 'c4', 'c5', 'c7', 'c9']) as v(id);
select pg_temp.guardar('retro_c1', pg_temp.retro('c1', 'placa', 'incorrecto', '{"placa": "ABC12D"}',
                                                 'Comentario centinela de la prueba 122.'));
select pg_temp.guardar('retro_c2', pg_temp.retro('c2', 'placa', 'incorrecto', '{"placa": "ABC12D"}'));
select pg_temp.guardar('retro_c8', pg_temp.retro('c8', 'tipo_vehiculo', 'correcto'));
update public.reportes set decision_final_en = now() - interval '400 days', estado_cambiado_en = now() - interval '400 days'
 where id = pg_temp.x('c9')::uuid;
select public.ejecutar_retencion(true);
select is((select array_agg(right(r.id::text, 2) || ':' || r.estado order by r.id) from public.reportes r
            where r.id::text like '12200000-%'),
          array['c1:aprobado', 'c2:aprobado', 'c3:aprobado', 'c4:aprobado', 'c5:aprobado', 'c6:en_revision',
                'c7:aprobado', 'c8:en_revision', 'c9:purgado'],
          'fixture: los nueve reportes en el estado de la prueba');
select is((select count(*)::int from t122 where clave like 'retro_%' and valor !~ '^\{'), 0,
          'fixture: las tres retroalimentaciones se registran');

-- =============================================================================
-- 1. Estructura y privilegios
-- =============================================================================
-- RD-07
select is(enum_range(null::public.nivel_entrenamiento)::text[], array['completo', 'reducido'],
          'nivel_entrenamiento: completo, reducido');
select is(enum_range(null::public.estado_exportacion_entrenamiento)::text[], array['abierta', 'completada', 'fallida'],
          'estado_exportacion_entrenamiento: abierta, completada, fallida');
select ok((select bool_and(c.relrowsecurity) from pg_class c
            where c.oid in ('public.exportaciones_entrenamiento'::regclass, 'public.casos_entrenamiento_exportados'::regclass)),
          'las dos tablas tienen RLS activa');
select is((select count(*)::int from pg_policies where schemaname = 'public'
            and tablename in ('exportaciones_entrenamiento', 'casos_entrenamiento_exportados')), 0,
          'y ninguna politica');
select is(
  (select coalesce(array_agg(t || ':' || r || ':' || p order by t, r, p), '{}')
     from unnest(array['public.exportaciones_entrenamiento', 'public.casos_entrenamiento_exportados']) as t
    cross join unnest(array['anon', 'authenticated', 'service_role', 'qtpillo_api', 'qtpillo_worker',
                            'qtpillo_simulador']) as r
    cross join unnest(array['SELECT', 'INSERT', 'UPDATE', 'DELETE', 'TRUNCATE', 'REFERENCES', 'TRIGGER']) as p
    where has_table_privilege(r, t, p)),
  '{}'::text[], 'ningun rol de cliente ni de conexion tiene privilegios sobre las dos tablas: ni el worker');
select is(
  (select array_agg(p.proname || '(' || pg_get_function_identity_arguments(p.oid) || '):' || p.prosecdef::text || ':'
                    || p.provolatile::text || ':' || (p.proconfig = array['search_path=""'])::text
                    order by p.proname collate "C")
     from pg_proc p join pg_namespace n on n.oid = p.pronamespace
    where n.nspname = 'public'
      and p.proname in ('abrir_exportacion_entrenamiento', 'casos_entrenamiento_pendientes', 'registrar_casos_exportados',
                        'retiros_entrenamiento_pendientes', 'confirmar_retiros_entrenamiento',
                        'cerrar_exportacion_entrenamiento', 'exportacion_guarda', 'caso_entrenamiento_nivel',
                        'caso_entrenamiento_materia', 'entrenamiento_retiro')),
  array['abrir_exportacion_entrenamiento(p_bucket text, p_prefijo text, p_contrato text, p_herramienta_version text):true:v:true',
        'caso_entrenamiento_materia(p_reporte_id uuid, p_nivel nivel_entrenamiento):false:s:true',
        'caso_entrenamiento_nivel(p_reporte_id uuid):false:s:true',
        'casos_entrenamiento_pendientes(p_limite integer):true:s:true',
        'cerrar_exportacion_entrenamiento(p_exportacion_id uuid, p_estado text, p_resumen jsonb):true:v:true',
        'confirmar_retiros_entrenamiento(p_exportacion_id uuid, p_retiros jsonb):true:v:true',
        'entrenamiento_retiro():true:v:true',
        'exportacion_guarda():true:s:true',
        'registrar_casos_exportados(p_exportacion_id uuid, p_casos jsonb):true:v:true',
        'retiros_entrenamiento_pendientes():true:s:true'],
  'una firma cada una, con los nombres de argumento que usa el worker y search_path vacio');
select is(pg_get_function_result('public.casos_entrenamiento_pendientes(integer)'::regprocedure),
          'TABLE(reporte_id uuid, nivel text, materia jsonb, redactadas jsonb, huella_materia text)',
          'casos_entrenamiento_pendientes devuelve reporte_id, nivel, materia, redactadas y huella_materia');
select is(
  (select coalesce(array_agg(r order by r), '{}')
     from unnest(array['anon', 'authenticated', 'service_role', 'qtpillo_api', 'qtpillo_worker',
                       'qtpillo_simulador']) as r
    where has_function_privilege(r, f, 'EXECUTE')),
  e, 'EXECUTE de ' || f)
  from (values ('public.abrir_exportacion_entrenamiento(text,text,text,text)', array['qtpillo_worker']),
               ('public.casos_entrenamiento_pendientes(integer)', array['qtpillo_worker']),
               ('public.registrar_casos_exportados(uuid,jsonb)', array['qtpillo_worker']),
               ('public.retiros_entrenamiento_pendientes()', array['qtpillo_worker']),
               ('public.confirmar_retiros_entrenamiento(uuid,jsonb)', array['qtpillo_worker']),
               ('public.cerrar_exportacion_entrenamiento(uuid,text,jsonb)', array['qtpillo_worker']),
               ('public.exportacion_guarda()', '{}'::text[]),
               ('public.caso_entrenamiento_nivel(uuid)', '{}'::text[]),
               ('public.caso_entrenamiento_materia(uuid,public.nivel_entrenamiento)', '{}'::text[]),
               ('public.entrenamiento_retiro()', '{}'::text[])) as v(f, e);
select trigger_is('public', 'reportes', 'trg_entrenamiento_retiro', 'public', 'entrenamiento_retiro',
                  'trg_entrenamiento_retiro ejecuta entrenamiento_retiro() sobre reportes');
select matches(pg_temp.como(v.rol, v.sub, 'select count(*)::text from public.casos_entrenamiento_pendientes(10)'),
               '^ERROR 42501', v.quien || ' no lista los casos por exportar')
  from (values ('authenticated', pg_temp.u(2), 'el validador'), ('authenticated', pg_temp.u(1), 'el ciudadano'),
               ('anon', null, 'anon'), ('qtpillo_api', null, 'qtpillo_api')) as v(rol, sub, quien);
select matches(pg_temp.como('postgres', null, 'select count(*)::text from public.casos_entrenamiento_pendientes(10)'),
               '^ERROR 42501: exportacion_no_autorizada:', 'la guarda es el rol de conexion: ni el owner exporta');

-- =============================================================================
-- 2. Una sola exportacion abierta
-- =============================================================================
-- RD-07
select matches(pg_temp.w(v.sql), v.error, v.descripcion)
  from (values
    ($$select public.abrir_exportacion_entrenamiento(p_bucket => 'qtpillo-dataset', p_prefijo => '',
         p_contrato => 'caso_entrenamiento.v2', p_herramienta_version => 'exportar_dataset_cli/1')::text$$,
     '^ERROR P0001: exportacion_contrato_invalido:', 'el contrato es caso_entrenamiento.v1'),
    ($$select public.abrir_exportacion_entrenamiento(p_bucket => 'Qtpillo_Dataset', p_prefijo => '',
         p_contrato => 'caso_entrenamiento.v1', p_herramienta_version => 'exportar_dataset_cli/1')::text$$,
     '^ERROR 22023: exportacion_parametros_invalidos:', 'un bucket sin forma valida'),
    ($$select public.abrir_exportacion_entrenamiento(p_bucket => 'qtpillo-dataset', p_prefijo => 'a//b',
         p_contrato => 'caso_entrenamiento.v1', p_herramienta_version => 'exportar_dataset_cli/1')::text$$,
     '^ERROR 22023: exportacion_parametros_invalidos:', 'un prefijo con //')
  ) as v(sql, error, descripcion);
select pg_temp.guardar('e0', pg_temp.w($$select public.abrir_exportacion_entrenamiento(p_bucket => 'qtpillo-dataset',
         p_prefijo => 'dataset', p_contrato => 'caso_entrenamiento.v1', p_herramienta_version => 'exportar_dataset_cli/1')::text$$));
select matches(pg_temp.v('e0'), '^[0-9a-f-]{36}$', 'el worker abre una exportacion');
select matches(pg_temp.w($$select public.abrir_exportacion_entrenamiento(p_bucket => 'qtpillo-dataset', p_prefijo => '',
         p_contrato => 'caso_entrenamiento.v1', p_herramienta_version => 'exportar_dataset_cli/1')::text$$),
               '^ERROR P0001: exportacion_en_curso:', 'con una abierta no se abre otra');
update public.exportaciones_entrenamiento set iniciada_en = clock_timestamp() - interval '7 hours'
 where id = pg_temp.v('e0')::uuid;
select pg_temp.guardar('e1', pg_temp.w($$select public.abrir_exportacion_entrenamiento(p_bucket => 'qtpillo-dataset',
         p_prefijo => 'dataset', p_contrato => 'caso_entrenamiento.v1', p_herramienta_version => 'exportar_dataset_cli/1')::text$$));
select is((select array_agg(estado::text order by iniciada_en) from public.exportaciones_entrenamiento
            where id in (pg_temp.v('e0')::uuid, pg_temp.v('e1')::uuid)),
          array['fallida', 'abierta'], 'la abierta hace mas de 6 horas se da por fallida y se abre la nueva');

-- =============================================================================
-- 3. Casos pendientes: universo, nivel y materia
-- =============================================================================
-- RD-06, RD-07
select pg_temp.pend('p1');
select is(pg_temp.ids('p1'), array['c1', 'c2', 'c3', 'c4', 'c8'],
          'solo reales, no purgados, con ciudad y con decision o retroalimentacion');
select is((select array_agg(right(e ->> 'reporte_id', 2) || ':' || (e ->> 'nivel') order by e ->> 'reporte_id')
             from jsonb_array_elements(pg_temp.j('p1')) as e where e ->> 'reporte_id' like '12200000-%'),
          array['c1:completo', 'c2:reducido', 'c3:reducido', 'c4:reducido', 'c8:completo'],
          'completo con v4, sin exclusion y con redactada; reducido por exclusion, por aviso v3 o sin redactada');
select is(pg_temp.caso_de('p1', 'c1') -> 'redactadas',
          (select jsonb_agg(jsonb_build_object('evidencia_id', e.id, 'orden', e.orden, 'ruta', e.ruta_storage,
                                               'sha256', e.sha256_servidor))
             from public.evidencias e where e.reporte_id = pg_temp.x('c1')::uuid and e.tipo = 'redactada'),
          'el completo trae sus redactadas para descargarlas: nunca el original');
select is((select array_agg(distinct e -> 'redactadas') from jsonb_array_elements(pg_temp.j('p1')) as e
            where e ->> 'nivel' = 'reducido' and e ->> 'reporte_id' like '12200000-%'),
          array['[]'::jsonb], 'el reducido no trae fotos');
select ok((select bool_and(e ->> 'huella_materia' ~ '^[0-9a-f]{64}$') from jsonb_array_elements(pg_temp.j('p1')) as e),
          'cada caso trae la huella de su materia');
select is(pg_temp.caso_de('p1', 'c1') -> 'materia' -> 'placa',
          '{"ocr": "ABC123", "ocr_confianza": 0.91, "ocr_legible": true, "corregida": {"placa": "ABC12D"}}'::jsonb,
          'el completo lleva la placa leida y la corregida por el equipo');
select is(pg_temp.caso_de('p1', 'c1') -> 'materia' -> 'territorio',
          '{"ciudad_id": "98122", "comuna": "Comuna 11", "barrio": "Laureles"}'::jsonb,
          'el territorio es ciudad, comuna y barrio, sin coordenadas ni direccion');
select is(pg_temp.caso_de('p1', 'c1') -> 'materia' -> 'decision',
          '{"accion": "aprobar", "codigo_confirmado": "C.02", "literal_confirmado": "a", "categoria_motivo": null}'::jsonb,
          'la decision va sin motivo ni quien la tomo');
select is(pg_temp.caso_de('p1', 'c1') -> 'materia' ->> 'aviso_version', '2026-10-v4', 'la materia declara el aviso aceptado');
select is(pg_temp.caso_de('p1', 'c2') -> 'materia' -> 'retroalimentacion' -> 0 -> 'valor_corregido', 'null'::jsonb,
          'en el reducido la placa corregida por el equipo tampoco viaja');
select ok(not (pg_temp.caso_de('p1', v.id) -> 'materia' ? 'placa'), v.id || ': el reducido no lleva el bloque placa')
  from unnest(array['c2', 'c3', 'c4']) as v(id);
select ok((e -> 'materia')::text !~ v.patron, right(e ->> 'reporte_id', 2) || ': ' || v.descripcion)
  from jsonb_array_elements(pg_temp.j('p1')) as e
 cross join (values
    ('[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}', 'la materia no lleva ningun uuid'),
    ('(?i)centinela', 'sin relato, comentario, motivo ni direccion'),
    ('-75\.58|6\.24', 'sin coordenadas')
  ) as v(patron, descripcion)
 where e ->> 'reporte_id' like '12200000-%';
select ok((e -> 'materia')::text !~ 'ABC1', right(e ->> 'reporte_id', 2) || ': el reducido no lleva ninguna placa')
  from jsonb_array_elements(pg_temp.j('p1')) as e
 where e ->> 'reporte_id' like '12200000-%' and e ->> 'nivel' = 'reducido';
select is((select jsonb_build_object('color', v -> 'color', 'marca', v -> 'marca')
             from jsonb_array_elements(pg_temp.caso_de('p1', 'c1') -> 'materia' -> 'vehiculos') as v
            where (v ->> 'es_objetivo')::boolean),
          '{"color": "blanco", "marca": "Mazda"}'::jsonb,
          'el completo lleva el color y la marca observados por el VLM');
select is((select jsonb_build_object('color', v -> 'color', 'marca', v -> 'marca')
             from jsonb_array_elements(pg_temp.caso_de('p1', 'c2') -> 'materia' -> 'vehiculos') as v
            where (v ->> 'es_objetivo')::boolean),
          '{"color": "blanco", "marca": null}'::jsonb,
          'el reducido conserva el color observado y deja la marca (texto semilibre) en null');
select is((select jsonb_object_agg(s ->> 'clave', s -> 'valor')
             from jsonb_array_elements(pg_temp.caso_de('p1', 'c1') -> 'materia' -> 'salidas' -> 'senales') as s
            where s ->> 'clave' in ('hash_coincide', 'gps_en_ciudad', 'moire_fft')),
          '{"hash_coincide": 1, "gps_en_ciudad": 1, "moire_fft": 0.20}'::jsonb,
          'las senales booleanas viajan como 1 o 0 y las numericas con su valor');
select ok((e -> 'materia')::text !~* v.patron, right(e ->> 'reporte_id', 2) || ' (' || (e ->> 'nivel') || '): ' || v.descripcion)
  from jsonb_array_elements(pg_temp.j('p1')) as e
 cross join (values
    ('(rojo|renault)', 'sin color ni marca de la ficha registral'),
    ('(soat|rtm_|automovil|particular|consultado_en|runt)', 'sin nada del RUNT'),
    ('(comparacion|registral|discrepa|fuente_ficha)', 'sin la comparacion registral')
  ) as v(patron, descripcion)
 where e ->> 'reporte_id' like '12200000-%';
select pg_temp.pend('p_lim', 2);
select is(jsonb_array_length(pg_temp.j('p_lim')), 2, 'p_limite acota la respuesta');
select pg_temp.pend('p_cero', 0);
select is(jsonb_array_length(pg_temp.j('p_cero')), 1, 'un limite menor que 1 vale 1');

-- =============================================================================
-- 4. Registro y comparacion por huella de materia
-- =============================================================================
-- RD-07
select matches(pg_temp.w(v.sql), v.error, v.descripcion)
  from (values
    (format('select public.registrar_casos_exportados(p_exportacion_id => %L, p_casos => %L)::text',
            pg_temp.v('e0'), jsonb_build_array(pg_temp.registro('p1', 'c1'))),
     '^ERROR P0001: exportacion_no_abierta:', 'no se registra en una exportacion cerrada'),
    (format('select public.registrar_casos_exportados(p_exportacion_id => %L, p_casos => %L)::text',
            pg_temp.v('e1'), pg_temp.registro('p1', 'c1')),
     '^ERROR 22023: exportacion_caso_invalido:', 'p_casos es una lista'),
    (format('select public.registrar_casos_exportados(p_exportacion_id => %L, p_casos => %L)::text',
            pg_temp.v('e1'), jsonb_build_array(pg_temp.registro('p1', 'c2') || '{"fotos_exportadas": 1}')),
     '^ERROR 22023: exportacion_caso_invalido:', 'un reducido no tiene fotos'),
    (format('select public.registrar_casos_exportados(p_exportacion_id => %L, p_casos => %L)::text',
            pg_temp.v('e1'), jsonb_build_array(pg_temp.registro('p1', 'c1') - 'huella_materia')),
     '^ERROR 22023: exportacion_caso_invalido:', 'cada caso lleva su huella de materia')
  ) as v(sql, error, descripcion);
select is(pg_temp.w(format('select public.registrar_casos_exportados(p_exportacion_id => %L, p_casos => %L)::text',
                           pg_temp.v('e1'), (select jsonb_agg(pg_temp.registro('p1', i))
                                               from unnest(array['c1', 'c2', 'c3', 'c4', 'c8']) as i))),
          '5', 'el worker registra los cinco casos escritos');
select is((select array_agg(right(c.reporte_id::text, 2) || ':' || c.nivel || ':' || c.fotos_exportadas order by c.reporte_id)
             from public.casos_entrenamiento_exportados c where c.reporte_id::text like '12200000-%'),
          array['c1:completo:1', 'c2:reducido:0', 'c3:reducido:0', 'c4:reducido:0', 'c8:completo:1'],
          'cada caso queda con su nivel y sus fotos');
select pg_temp.pend('p2');
select is(pg_temp.ids('p2'), '{}'::text[], 'con la misma huella de materia ya no estan pendientes');
select pg_temp.guardar('retro_c3', pg_temp.retro('c3', 'tipo_vehiculo', 'correcto'));
select pg_temp.pend('p3');
select is(pg_temp.ids('p3'), array['c3'], 'una retroalimentacion nueva cambia la materia: vuelve a estar pendiente');
select isnt(pg_temp.caso_de('p3', 'c3') ->> 'huella_materia', pg_temp.caso_de('p1', 'c3') ->> 'huella_materia',
            'con otra huella de materia');

-- =============================================================================
-- 4b. Carrera purga <-> primera exportacion
-- =============================================================================
-- RD-09 · un reporte purgado entre casos_entrenamiento_pendientes y registrar_casos_exportados
-- queda con su retiro total pedido y vuelve a los retiros pendientes.
select pg_temp.caso('ca');
select pg_temp.decidir('ca');
select pg_temp.caso('cb');
select pg_temp.decidir('cb');
select pg_temp.pend('p_carrera');
select ok('ca' = any (pg_temp.ids('p_carrera')) and 'cb' = any (pg_temp.ids('p_carrera'))
          and pg_temp.caso_de('p_carrera', 'cb') ->> 'nivel' = 'completo',
          'fixture: ca y cb (completo) estan pendientes de su primera exportacion');
select ok(pg_temp.como('authenticated', pg_temp.u(1),
            format('select public.excluir_reporte_entrenamiento(%L::uuid)::text', pg_temp.x('cb'))) !~ '^ERROR',
          'fixture: el autor excluye las fotos de cb mientras el worker lo escribe en R2');
update public.reportes set decision_final_en = now() - interval '400 days', estado_cambiado_en = now() - interval '400 days'
 where id = pg_temp.x('ca')::uuid;
select public.ejecutar_retencion(true);
select is((select estado::text from public.reportes where id = pg_temp.x('ca')::uuid), 'purgado',
          'fixture: ca se purga mientras el worker lo escribe en R2');
select is(pg_temp.w(format('select public.registrar_casos_exportados(p_exportacion_id => %L, p_casos => %L)::text',
                           pg_temp.v('e1'), jsonb_build_array(pg_temp.registro('p_carrera', 'ca'),
                                                              pg_temp.registro('p_carrera', 'cb')))),
          '2', 'el worker registra los dos casos que ya escribio');
select is(pg_temp.fila('ca') ->> 'retiro', 'true', 'el caso de un reporte purgado nace con su retiro total pedido');
select is(pg_temp.fila('cb') - array['nivel', 'retiro', 'retirado'],
          '{"fotos": 1, "retiro_fotos": true, "fotos_retiradas": false}'::jsonb,
          'el caso con fotos de un reporte excluido nace con su retiro de fotos pedido');
select is(pg_temp.w('select coalesce(string_agg(right(reporte_id::text, 2) || '':'' || tipo, '','' order by reporte_id), '''')
                       from public.retiros_entrenamiento_pendientes() where reporte_id::text like ''12200000-%'''),
          'ca:total,cb:fotos', 'y los dos vuelven a los retiros pendientes del worker');
select is(pg_temp.w(format('select public.confirmar_retiros_entrenamiento(p_exportacion_id => %L, p_retiros => %L)::text',
                           pg_temp.v('e1'), jsonb_build_array(jsonb_build_object('reporte_id', pg_temp.x('ca'), 'tipo', 'total'),
                                                              jsonb_build_object('reporte_id', pg_temp.x('cb'), 'tipo', 'fotos')))),
          '2', 'el worker confirma los dos retiros');

-- =============================================================================
-- 5. Retiros: exclusion posterior y purga
-- =============================================================================
-- RD-09, RD-05
select is(pg_temp.como('authenticated', pg_temp.u(1),
            format('select public.preferencia_entrenamiento(%L::uuid) ->> ''retiro_fotos''', pg_temp.x('c1'))),
          'no_aplica', 'antes de excluir no hay retiro');
select ok(pg_temp.como('authenticated', pg_temp.u(1),
            format('select public.excluir_reporte_entrenamiento(%L::uuid)::text', pg_temp.x('c1'))) !~ '^ERROR',
          'el autor excluye las fotos de un caso ya exportado completo');
select is(pg_temp.fila('c1') - array['nivel', 'fotos'],
          '{"retiro": false, "retirado": false, "retiro_fotos": true, "fotos_retiradas": false}'::jsonb,
          'la exclusion pide el retiro de las fotos exportadas');
select is(pg_temp.como('authenticated', pg_temp.u(1),
            format('select public.preferencia_entrenamiento(%L::uuid) ->> ''retiro_fotos''', pg_temp.x('c1'))),
          'pendiente', 'y la persona lo ve pendiente');
select ok(pg_temp.como('authenticated', pg_temp.u(1),
            format('select public.excluir_reporte_entrenamiento(%L::uuid)::text', pg_temp.x('c4'))) !~ '^ERROR',
          'fixture: el autor excluye c4, exportado reducido sin fotos');
select is(pg_temp.fila('c4') ->> 'retiro_fotos', 'false', 'sin fotos exportadas no hay retiro de fotos');
select pg_temp.pend('p4');
select is(pg_temp.ids('p4'), array['c3', 'cb'],
          'c1 espera su retiro de fotos; c4 ya era reducido: su materia no cambia y no se reescribe; cb, sin fotos, se reescribe reducido');
update public.reportes set decision_final_en = now() - interval '400 days', estado_cambiado_en = now() - interval '400 days'
 where id = pg_temp.x('c2')::uuid;
select public.ejecutar_retencion(true);
select is((select estado::text from public.reportes where id = pg_temp.x('c2')::uuid), 'purgado', 'fixture: c2 purgado');
select is(pg_temp.fila('c2') - array['nivel', 'fotos'],
          '{"retiro": true, "retirado": false, "retiro_fotos": false, "fotos_retiradas": false}'::jsonb,
          'la purga de un caso exportado pide su retiro total');
select is(pg_temp.w('select coalesce(jsonb_agg(jsonb_build_object(''id'', right(reporte_id::text, 2), ''tipo'', tipo) order by reporte_id), ''[]'')::text
                       from public.retiros_entrenamiento_pendientes() where reporte_id::text like ''12200000-%'''),
          '[{"id": "c1", "tipo": "fotos"}, {"id": "c2", "tipo": "total"}]',
          'el worker lista los dos retiros pendientes: fotos y total');
select pg_temp.pend('p5');
select is(pg_temp.ids('p5'), array['c3', 'cb'], 'un purgado no vuelve a estar pendiente');
select matches(pg_temp.w(format('select public.confirmar_retiros_entrenamiento(p_exportacion_id => %L, p_retiros => %L)::text',
                                pg_temp.v('e1'), '[{"reporte_id": "x", "tipo": "fotos"}]')),
               '^ERROR 22023: exportacion_retiro_invalido:', 'cada retiro lleva un reporte_id valido');
select is(pg_temp.w(format('select public.confirmar_retiros_entrenamiento(p_exportacion_id => %L, p_retiros => %L)::text',
                           pg_temp.v('e1'), jsonb_build_array(jsonb_build_object('reporte_id', pg_temp.x('c1'), 'tipo', 'fotos'),
                                                              jsonb_build_object('reporte_id', pg_temp.x('c2'), 'tipo', 'total')))),
          '2', 'el worker confirma los dos retiros');
select is(pg_temp.fila('c1'),
          '{"nivel": "reducido", "fotos": 0, "retiro": false, "retirado": false, "retiro_fotos": true, "fotos_retiradas": true}'::jsonb,
          'retiradas las fotos, el caso queda reducido y sin fotos');
select is(pg_temp.fila('c2') ->> 'retirado', 'true', 'el retiro total queda confirmado');
select is(pg_temp.como('authenticated', pg_temp.u(1),
            format('select public.preferencia_entrenamiento(%L::uuid) ->> ''retiro_fotos''', pg_temp.x('c1'))),
          'completado', 'y la persona lo ve completado');
select is(pg_temp.w('select count(*)::text from public.retiros_entrenamiento_pendientes() where reporte_id::text like ''12200000-%'''),
          '0', 'no quedan retiros pendientes');
select pg_temp.pend('p6');
select is(pg_temp.ids('p6'), array['c1', 'c3', 'cb'], 'el caso sin fotos vuelve a estar pendiente para reescribirse');
select is(pg_temp.caso_de('p6', 'c1') ->> 'nivel', 'reducido', 'en el nivel reducido');
select ok(not (pg_temp.caso_de('p6', 'c1') -> 'materia' ? 'placa') and pg_temp.caso_de('p6', 'c1') -> 'redactadas' = '[]'::jsonb
          and (pg_temp.caso_de('p6', 'c1') -> 'materia')::text !~ 'ABC1',
          'sin fotos ni placa');

-- =============================================================================
-- 6. Cierre
-- =============================================================================
-- RD-07
select matches(pg_temp.w(v.sql), v.error, v.descripcion)
  from (values
    (format('select public.cerrar_exportacion_entrenamiento(p_exportacion_id => %L, p_estado => ''abierta'', p_resumen => ''{}'')::text',
            pg_temp.v('e1')), '^ERROR P0001: exportacion_estado_invalido:', 'se cierra completada o fallida'),
    (format('select public.cerrar_exportacion_entrenamiento(p_exportacion_id => %L, p_estado => ''completada'', p_resumen => ''{"casos_subidos": -1}'')::text',
            pg_temp.v('e1')), '^ERROR 22023: exportacion_resumen_invalido:', 'los totales son enteros no negativos'),
    (format('select public.cerrar_exportacion_entrenamiento(p_exportacion_id => %L, p_estado => ''completada'', p_resumen => ''{"manifiesto_sha256": "xyz"}'')::text',
            pg_temp.v('e1')), '^ERROR 22023: exportacion_resumen_invalido:', 'el manifiesto es un sha256')
  ) as v(sql, error, descripcion);
select is(pg_temp.w(format('select public.cerrar_exportacion_entrenamiento(p_exportacion_id => %L, p_estado => ''completada'', p_resumen => %L)::text',
                           pg_temp.v('e1'), jsonb_build_object('estado', 'completada', 'casos_subidos', 5, 'casos_sin_cambios', 0,
                             'casos_con_error', 0, 'fotos_subidas', 2, 'fotos_borradas', 1, 'retiros_total', 1, 'retiros_fotos', 1,
                             'retiros', 2, 'manifiesto_sha256', repeat('ab', 32)))),
          '', 'el worker cierra la exportacion con su resumen');
select is((select jsonb_build_object('estado', estado, 'casos_subidos', casos_subidos, 'fotos_borradas', fotos_borradas,
                                     'retiros', retiros, 'manifiesto', manifiesto_sha256 = repeat('ab', 32),
                                     'terminada', terminada_en is not null)
             from public.exportaciones_entrenamiento where id = pg_temp.v('e1')::uuid),
          '{"estado": "completada", "casos_subidos": 5, "fotos_borradas": 1, "retiros": 2, "manifiesto": true, "terminada": true}'::jsonb,
          'la exportacion queda completada con sus totales y su manifiesto');
select is((select count(*)::int from public.auditoria_log
            where accion = 'entrenamiento.exportacion' and objeto_id = pg_temp.v('e1')::uuid
              and actor_tipo = 'ia' and resultado = 'ok' and reporte_id is null
              and detalle::text !~ '[0-9a-f]{8}-[0-9a-f]{4}-'), 1,
          'una fila entrenamiento.exportacion sin ids de casos');
select matches(pg_temp.w(format('select public.cerrar_exportacion_entrenamiento(p_exportacion_id => %L, p_estado => ''fallida'', p_resumen => ''{}'')::text',
                                pg_temp.v('e1'))), '^ERROR P0001: exportacion_no_abierta:', 'una exportacion se cierra una sola vez');
select matches(pg_temp.w($$select public.abrir_exportacion_entrenamiento(p_bucket => 'qtpillo-dataset', p_prefijo => 'dataset',
         p_contrato => 'caso_entrenamiento.v1', p_herramienta_version => 'exportar_dataset_cli/1')::text$$),
               '^[0-9a-f-]{36}$', 'cerrada la anterior se abre la siguiente');

-- =============================================================================
-- 7. Casos frente a su contrato en pg_jsonschema real
-- =============================================================================
-- RD-06
select case when current_setting('qtpillo.harness', true) = 'true'
  then skip('pg_jsonschema no disponible en arnes; lo comprueba Supabase', 1)
  else ok(extensions.json_matches_schema('{"$schema":"https://json-schema.org/draft/2020-12/schema","$id":"https://qtpillo.quipux.com/schemas/caso_entrenamiento.v1.json","title":"caso_entrenamiento.v1","description":"Un reporte real en el dataset de entrenamiento: objeto casos/v1/<seudonimo>.json del bucket privado de Cloudflare R2, escrito por python -m qtpillo_worker.exportar_dataset_cli con la materia que entrega public.casos_entrenamiento_pendientes() (lote 144, solo qtpillo_worker) más el seudónimo, el nivel y las fotos. seudonimo = HMAC-SHA256(QTPILLO_DATASET_SAL, reporte_id) en hexadecimal; la sal vive fuera de la base. Nivel completo cuando el aviso aceptado es 2026-10-v4 o posterior y las fotos no están excluidas: lleva las derivadas redactadas (fotos/v1/<seudonimo>/<orden>.jpg) y la placa del OCR y la corregida. Nivel reducido con aviso 2026-09-v3 o anterior, o con las fotos excluidas: sin fotos, sin placa, sin marca y sin texto libre (ni las claves fotos y placa, ni marca en los vehículos, ni placa o marca corregidas en la retroalimentación). En ningún nivel el original, coordenadas, la dirección, el relato, comentarios, el motivo de la decisión, rutas de Storage ni ids reales: los vehículos se nombran por su posición en la lista y el territorio es la ciudad, la comuna y el barrio.","type":"object","additionalProperties":false,"required":["schema_version","seudonimo","nivel","aviso_version","territorio","contexto","reporte","vehiculos","salidas","retroalimentacion","decision"],"properties":{"schema_version":{"const":"caso_entrenamiento.v1"},"seudonimo":{"type":"string","minLength":64,"maxLength":64,"pattern":"^[0-9a-f]{64}$"},"nivel":{"type":"string","enum":["completo","reducido"]},"aviso_version":{"description":"Versión del aviso de privacidad que aceptó el reporte (avisos_legales.version).","type":"string","minLength":1,"maxLength":40,"pattern":"^[0-9]{4}-[0-9]{2}-v[0-9]{1,3}$"},"territorio":{"description":"Dónde ocurrió, sin coordenadas ni dirección: código DANE de la ciudad, comuna y barrio de contexto_reporte (null si no se calcularon).","type":"object","additionalProperties":false,"required":["ciudad_id","comuna","barrio"],"properties":{"ciudad_id":{"type":"string","minLength":5,"maxLength":5,"pattern":"^[0-9]{5}$"},"comuna":{"anyOf":[{"type":"string","minLength":1,"maxLength":120,"pattern":"^[A-Za-z0-9À-ÖØ-öø-ÿ][A-Za-z0-9À-ÖØ-öø-ÿ .,''()/-]{0,119}$"},{"type":"null"}]},"barrio":{"anyOf":[{"type":"string","minLength":1,"maxLength":120,"pattern":"^[A-Za-z0-9À-ÖØ-öø-ÿ][A-Za-z0-9À-ÖØ-öø-ÿ .,''()/-]{0,119}$"},{"type":"null"}]}}},"contexto":{"description":"Condiciones de la escena calculadas por el sistema (contexto_reporte): posición del sol, día hábil o festivo, código de tiempo de Open-Meteo y tipo de vía de OSM. Sin hora exacta ni nombre de la vía.","type":"object","additionalProperties":false,"required":["posicion_sol","es_dia_habil","es_festivo","weather_code","tipo_via"],"properties":{"posicion_sol":{"anyOf":[{"type":"string","enum":["dia","crepusculo","noche"]},{"type":"null"}]},"es_dia_habil":{"anyOf":[{"type":"boolean"},{"type":"null"}]},"es_festivo":{"anyOf":[{"type":"boolean"},{"type":"null"}]},"weather_code":{"anyOf":[{"type":"integer","minimum":0,"maximum":99},{"type":"null"}]},"tipo_via":{"anyOf":[{"type":"string","minLength":1,"maxLength":40,"pattern":"^[a-z_]{1,40}$"},{"type":"null"}]}}},"reporte":{"description":"Lo que declaró el reporte, sin texto libre: tipo de vehículo declarado y procedencia de las fotos.","type":"object","additionalProperties":false,"required":["tipo_vehiculo_declarado","origen_captura"],"properties":{"tipo_vehiculo_declarado":{"anyOf":[{"type":"string","enum":["carro","moto","taxi","bus","camion","bicicleta","otro"]},{"type":"null"}]},"origen_captura":{"type":"string","enum":["live","galeria","desconocido"]}}},"fotos":{"description":"Solo en el nivel completo: las derivadas redactadas del reporte (nunca el original), una por evidencia con su orden.","type":"array","minItems":1,"maxItems":3,"items":{"type":"object","additionalProperties":false,"required":["orden","clave","sha256"],"properties":{"orden":{"type":"integer","minimum":1,"maximum":3},"clave":{"type":"string","minLength":79,"maxLength":79,"pattern":"^fotos/v1/[0-9a-f]{64}/[1-3][.]jpg$"},"sha256":{"type":"string","minLength":64,"maxLength":64,"pattern":"^[0-9a-f]{64}$"}}}},"placa":{"description":"Solo en el nivel completo: la placa del vehículo objetivo leída por el OCR y la corregida por el equipo (vigente; null sin corrección).","type":"object","additionalProperties":false,"required":["ocr","ocr_confianza","ocr_legible","corregida"],"properties":{"ocr":{"anyOf":[{"type":"string","minLength":6,"maxLength":6,"pattern":"^[A-Z]{3}[0-9]{2}[0-9A-Z]$"},{"type":"null"}]},"ocr_confianza":{"anyOf":[{"type":"number","minimum":0,"maximum":1},{"type":"null"}]},"ocr_legible":{"anyOf":[{"type":"boolean"},{"type":"null"}]},"corregida":{"anyOf":[{"type":"object","additionalProperties":false,"required":["placa"],"properties":{"placa":{"type":"string","minLength":6,"maxLength":6,"pattern":"^[A-Z]{3}[0-9]{2}[0-9A-Z]$"}}},{"type":"object","additionalProperties":false,"required":["ilegible"],"properties":{"ilegible":{"type":"boolean","const":true}}},{"type":"null"}]}}},"vehiculos":{"description":"Vehículos detectados con su caja; posicion (1..n) es el nombre del vehículo dentro del caso. color y marca son los observados por el VLM en la foto (vehiculos_reporte.color_obs y marca_obs); ningún dato registral (RUNT, comparación con la ficha) cabe en el caso.","type":"array","maxItems":20,"items":{"type":"object","additionalProperties":false,"required":["posicion","evidencia_orden","es_objetivo","tipo_vehiculo","bbox","color","marca"],"properties":{"posicion":{"type":"integer","minimum":1,"maximum":20},"evidencia_orden":{"type":"integer","minimum":1,"maximum":3},"es_objetivo":{"type":"boolean"},"tipo_vehiculo":{"anyOf":[{"type":"string","enum":["carro","moto","taxi","bus","camion","bicicleta","otro"]},{"type":"null"}]},"bbox":{"description":"[x, y, ancho, alto] normalizado en [0, 1] desde la esquina superior izquierda (detecciones.v1).","type":"array","minItems":4,"maxItems":4,"items":{"type":"number","minimum":0,"maximum":1}},"color":{"description":"Color observado por el VLM; null sin observación.","anyOf":[{"type":"string","enum":["blanco","negro","gris","plateado","rojo","azul","verde","amarillo","naranja","marron","beige","dorado","morado","otro"]},{"type":"null"}]},"marca":{"description":"Marca observada por el VLM; null sin observación.","anyOf":[{"type":"string","minLength":2,"maxLength":30,"pattern":"^[A-Za-z0-9À-ÖØ-öø-ÿ][A-Za-z0-9À-ÖØ-öø-ÿ .-]{1,29}$"},{"type":"null"}]}}}},"salidas":{"description":"Lo que propuso el sistema en el análisis del score vigente.","type":"object","additionalProperties":false,"required":["clasificaciones","score","senales","hechos"],"properties":{"clasificaciones":{"type":"array","maxItems":20,"items":{"type":"object","additionalProperties":false,"required":["fuente","codigo","literal","confianza","prompt_version"],"properties":{"fuente":{"type":"string","enum":["vlm","motor_reglas","neurocnt"]},"codigo":{"anyOf":[{"type":"string","minLength":4,"maxLength":4,"pattern":"^[A-H][.][0-9]{2}$"},{"type":"null"}]},"literal":{"anyOf":[{"type":"string","minLength":1,"maxLength":1,"pattern":"^[a-z]$"},{"type":"null"}]},"confianza":{"anyOf":[{"type":"number","minimum":0,"maximum":1},{"type":"null"}]},"prompt_version":{"anyOf":[{"type":"string","minLength":1,"maxLength":120,"pattern":"^[a-zA-Z0-9_.:-]{1,120}$"},{"type":"null"}]}}}},"score":{"anyOf":[{"type":"object","additionalProperties":false,"required":["score","banda","calibrado"],"properties":{"score":{"type":"number","minimum":0,"maximum":100},"banda":{"type":"string","enum":["descartar","revisar","aceptar"]},"calibrado":{"type":"boolean"}}},{"type":"null"}]},"senales":{"type":"array","maxItems":200,"items":{"type":"object","additionalProperties":false,"required":["evidencia_orden","clave","valor"],"properties":{"evidencia_orden":{"type":"integer","minimum":1,"maximum":3},"clave":{"type":"string","minLength":2,"maxLength":64,"pattern":"^[a-z][a-z0-9_]{1,63}$"},"valor":{"anyOf":[{"type":"number"},{"type":"null"}]}}}},"hechos":{"type":"array","maxItems":30,"items":{"type":"object","additionalProperties":false,"required":["clave","valor","indeterminado","confianza"],"properties":{"clave":{"type":"string","minLength":3,"maxLength":60,"pattern":"^[a-z][a-z_]*[.][a-z][a-z_]*$"},"valor":{"anyOf":[{"description":"Valor de un hecho o de un dato del contexto: texto de catálogo, número o booleano.","anyOf":[{"type":"string","minLength":1,"maxLength":60,"pattern":"^[a-z0-9_]+$"},{"type":"number"},{"type":"boolean"}]},{"type":"null"}]},"indeterminado":{"type":"boolean"},"confianza":{"type":"number","minimum":0,"maximum":1}}}}}},"retroalimentacion":{"description":"Retroalimentaciones vigentes del equipo sin identificar a la persona ni copiar comentarios; el objetivo se nombra por la clave del dato (señal, hecho o dato del reporte) cuando no basta el campo y la fuente.","type":"array","maxItems":200,"items":{"type":"object","additionalProperties":false,"required":["campo","fuente","clave","veredicto","valor_corregido"],"properties":{"campo":{"type":"string","enum":["placa","tipo_vehiculo","color","marca","vehiculo_objetivo","infraccion","hecho_visual","evaluacion_autenticidad","senal","contexto","otro"]},"fuente":{"type":"string","enum":["ocr","analisis","declarado","dispositivo","vlm","motor_reglas","neurocnt","neurocnt_percepcion","pixelguard","contexto","sistema"]},"clave":{"anyOf":[{"type":"string","minLength":2,"maxLength":64,"pattern":"^[a-z][a-z0-9_.]{1,63}$"},{"type":"null"}]},"veredicto":{"type":"string","enum":["correcto","incorrecto","parcial","no_evaluable"]},"valor_corregido":{"anyOf":[{"type":"object","additionalProperties":false,"required":["placa"],"properties":{"placa":{"type":"string","minLength":6,"maxLength":6,"pattern":"^[A-Z]{3}[0-9]{2}[0-9A-Z]$"}}},{"type":"object","additionalProperties":false,"required":["ilegible"],"properties":{"ilegible":{"type":"boolean","const":true}}},{"type":"object","additionalProperties":false,"required":["tipo"],"properties":{"tipo":{"type":"string","enum":["carro","moto","taxi","bus","camion","bicicleta","otro"]}}},{"type":"object","additionalProperties":false,"required":["color"],"properties":{"color":{"type":"string","enum":["blanco","negro","gris","plateado","rojo","azul","verde","amarillo","naranja","marron","beige","dorado","morado","otro"]}}},{"type":"object","additionalProperties":false,"required":["marca"],"properties":{"marca":{"type":"string","minLength":2,"maxLength":30,"pattern":"^[A-Za-z0-9À-ÖØ-öø-ÿ][A-Za-z0-9À-ÖØ-öø-ÿ .-]{1,29}$"}}},{"description":"El vehículo objetivo correcto, por su posicion en vehiculos.","type":"object","additionalProperties":false,"required":["vehiculo_posicion"],"properties":{"vehiculo_posicion":{"type":"integer","minimum":1,"maximum":20}}},{"type":"object","additionalProperties":false,"required":["ninguno"],"properties":{"ninguno":{"type":"boolean","const":true}}},{"type":"object","additionalProperties":false,"required":["codigo","literal"],"properties":{"codigo":{"type":"string","minLength":4,"maxLength":4,"pattern":"^[A-H][.][0-9]{2}$"},"literal":{"anyOf":[{"type":"string","minLength":1,"maxLength":1,"pattern":"^[a-z]$"},{"type":"null"}]}}},{"type":"object","additionalProperties":false,"required":["valor"],"properties":{"valor":{"description":"Valor de un hecho o de un dato del contexto: texto de catálogo, número o booleano.","anyOf":[{"type":"string","minLength":1,"maxLength":60,"pattern":"^[a-z0-9_]+$"},{"type":"number"},{"type":"boolean"}]}}},{"type":"object","additionalProperties":false,"required":["indeterminado"],"properties":{"indeterminado":{"type":"boolean","const":true}}},{"type":"object","additionalProperties":false,"required":["autenticidad"],"properties":{"autenticidad":{"type":"string","enum":["autentica","manipulada","no_determinable"]}}},{"type":"null"}]}}}},"decision":{"description":"Última decisión humana sin su motivo ni quién la tomó; null sin decisión.","anyOf":[{"type":"object","additionalProperties":false,"required":["accion","codigo_confirmado","literal_confirmado","categoria_motivo"],"properties":{"accion":{"type":"string","enum":["aprobar","rechazar","devolver","marcar_duplicado"]},"codigo_confirmado":{"anyOf":[{"type":"string","minLength":4,"maxLength":4,"pattern":"^[A-H][.][0-9]{2}$"},{"type":"null"}]},"literal_confirmado":{"anyOf":[{"type":"string","minLength":1,"maxLength":1,"pattern":"^[a-z]$"},{"type":"null"}]},"categoria_motivo":{"anyOf":[{"type":"string","enum":["evidencia_insuficiente","fraude_sospechado","no_es_infraccion","duplicado","datos_incompletos","fuera_de_jurisdiccion","otro"]},{"type":"null"}]}}},{"type":"null"}]}},"allOf":[{"$comment":"Completo: fotos y placa obligatorias. Reducido: sin las claves fotos ni placa, sin marca (texto que podría identificar) y sin placa ni marca corregidas en la retroalimentación.","if":{"required":["nivel"],"properties":{"nivel":{"const":"completo"}}},"then":{"required":["fotos","placa"]},"else":{"not":{"anyOf":[{"required":["fotos"]},{"required":["placa"]}]},"properties":{"retroalimentacion":{"items":{"properties":{"valor_corregido":{"not":{"anyOf":[{"type":"object","required":["placa"]},{"type":"object","required":["marca"]}]}}}}},"vehiculos":{"items":{"properties":{"marca":{"type":"null"}}}}}}}],"$defs":{"hex64":{"type":"string","minLength":64,"maxLength":64,"pattern":"^[0-9a-f]{64}$"},"confianza":{"type":"number","minimum":0,"maximum":1},"codigo":{"type":"string","minLength":4,"maxLength":4,"pattern":"^[A-H][.][0-9]{2}$"},"literal":{"anyOf":[{"type":"string","minLength":1,"maxLength":1,"pattern":"^[a-z]$"},{"type":"null"}]},"clave":{"type":"string","minLength":2,"maxLength":64,"pattern":"^[a-z][a-z0-9_]{1,63}$"},"version_catalogo":{"type":"string","minLength":1,"maxLength":120,"pattern":"^[a-zA-Z0-9_.:-]{1,120}$"},"tipo_vehiculo":{"type":"string","enum":["carro","moto","taxi","bus","camion","bicicleta","otro"]},"color":{"type":"string","enum":["blanco","negro","gris","plateado","rojo","azul","verde","amarillo","naranja","marron","beige","dorado","morado","otro"]},"marca":{"type":"string","minLength":2,"maxLength":30,"pattern":"^[A-Za-z0-9À-ÖØ-öø-ÿ][A-Za-z0-9À-ÖØ-öø-ÿ .-]{1,29}$"},"placa":{"type":"string","minLength":6,"maxLength":6,"pattern":"^[A-Z]{3}[0-9]{2}[0-9A-Z]$"},"valor_placa":{"type":"object","additionalProperties":false,"required":["placa"],"properties":{"placa":{"type":"string","minLength":6,"maxLength":6,"pattern":"^[A-Z]{3}[0-9]{2}[0-9A-Z]$"}}},"valor_ilegible":{"type":"object","additionalProperties":false,"required":["ilegible"],"properties":{"ilegible":{"type":"boolean","const":true}}},"valor_catalogo":{"description":"Valor de un hecho o de un dato del contexto: texto de catálogo, número o booleano.","anyOf":[{"type":"string","minLength":1,"maxLength":60,"pattern":"^[a-z0-9_]+$"},{"type":"number"},{"type":"boolean"}]},"nombre_territorial":{"type":"string","minLength":1,"maxLength":120,"pattern":"^[A-Za-z0-9À-ÖØ-öø-ÿ][A-Za-z0-9À-ÖØ-öø-ÿ .,''()/-]{0,119}$"}}}'::json,
            ((e -> 'materia') || jsonb_build_object('schema_version', 'caso_entrenamiento.v1', 'seudonimo', repeat('5', 64),
                                                     'nivel', e ->> 'nivel')
             || case when e ->> 'nivel' = 'completo'
                     then jsonb_build_object('fotos', (select jsonb_agg(jsonb_build_object('orden', (f ->> 'orden')::int,
                            'clave', 'fotos/v1/' || repeat('5', 64) || '/' || (f ->> 'orden') || '.jpg',
                            'sha256', f ->> 'sha256')) from jsonb_array_elements(e -> 'redactadas') as f))
                     else '{}'::jsonb end)::json),
          right(e ->> 'reporte_id', 2) || ' (' || (e ->> 'nivel') || ') cumple caso_entrenamiento.v1') end
  from jsonb_array_elements(pg_temp.j('p1')) as e
 where e ->> 'reporte_id' like '12200000-%';

select * from finish();
rollback;

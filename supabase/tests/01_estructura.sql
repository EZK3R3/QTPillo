-- =============================================================================
-- QTPillo · test 01 · estructura del esquema
-- Gate C17-E1 · valida los lotes 01-05
-- =============================================================================
begin;
-- no_plan(): el numero de asserciones es dinamico (varias vienen de un unnest),
-- y un plan fijo se rompe cada vez que se anade una tabla o una funcion.
select * from no_plan();

-- ── Extensiones ─────────────────────────────────────────────────────────────
select has_extension('extensions', 'pgcrypto',      'pgcrypto instalada');
select has_extension('extensions', 'postgis',       'postgis instalada');
select has_extension('extensions', 'vector',        'pgvector instalada');
select has_extension('extensions', 'pg_jsonschema', 'pg_jsonschema instalada');
select has_extension('pgmq',       'pgmq',          'pgmq instalada');

-- ── Las 32 tablas (v3) ──────────────────────────────────────────────────────
select has_table('public', t, 'tabla ' || t || ' existe')
  from unnest(array[
    'perfiles','avisos_legales','infracciones','infraccion_literales','parametros_anuales',
    'valores_comparendo','ciudades','reglas_pico_placa','dias_no_habiles','modelos_ia',
    'configuraciones','politicas_retencion','reportes','evidencias','sellos_tiempo',
    'analisis','analisis_etapas','senales_antifraude','scores','clasificaciones',
    'vehiculos_reporte','contexto_reporte','evidencia_embeddings','decisiones',
    'custodia_eventos','auditoria_log','claves_firma','dataset_muestras',
    'clientes_integracion','senales_catalogo','calibraciones','calibracion_senales']) as t;

-- ── Los 24 tipos enum ───────────────────────────────────────────────────────
select has_type('public', ty, 'enum ' || ty || ' existe')
  from unnest(array[
    'rol_usuario','estado_reporte','tipo_evidencia','estado_analisis','etapa_analisis',
    'estado_etapa','familia_senal','decision_umbral','fuente_clasificacion','tipo_modelo',
    'tipo_vehiculo','posicion_digito','categoria_infraccion','accion_decision',
    'categoria_motivo','via_decision','actor_tipo','accion_custodia','objetivo_sello',
    'proveedor_sello','estado_sello','accion_retencion','categoria_muestra',
    'resultado_auditoria']) as ty;

-- ── Valores de enum añadidos por la v3 (§15.6) ──────────────────────────────
select ok(
  'captura' = any (enum_range(null::public.familia_senal)::text[]),
  'familia_senal incluye captura (v3)');
select ok(
  'mapa_forense' = any (enum_range(null::public.tipo_evidencia)::text[]),
  'tipo_evidencia incluye mapa_forense (v3)');
select is(
  array_length(enum_range(null::public.familia_senal), 1), 11,
  'familia_senal tiene 11 valores');
select is(
  array_length(enum_range(null::public.etapa_analisis), 1), 16,
  'etapa_analisis tiene las 16 etapas');
select is(
  array_length(enum_range(null::public.accion_custodia), 1), 22,
  'accion_custodia tiene los 22 hechos encadenables');

-- ── El rol del worker: LOGIN y SIN bypassrls ────────────────────────────────
select has_role('qtpillo_worker', 'el rol qtpillo_worker existe');
select ok(
  (select not rolbypassrls from pg_roles where rolname = 'qtpillo_worker'),
  'qtpillo_worker NO tiene bypassrls: su acceso es por politicas explicitas (P7)');

-- ── Tipos de las columnas críticas ──────────────────────────────────────────
select is(
  (select format_type(a.atttypid, a.atttypmod) from pg_attribute a
    where a.attrelid = 'public.reportes'::regclass and a.attname = 'ubicacion'),
  'extensions.geography(Point,4326)',
  'reportes.ubicacion es geography(Point,4326)');
select col_type_is('public', 'reportes',  'recibido_en', 'timestamp with time zone',
  'reportes.recibido_en es timestamptz');
select col_type_is('public', 'evidencias','phash',      'bit(64)',
  'evidencias.phash es bit(64)');
select is(
  (select format_type(a.atttypid, a.atttypmod) from pg_attribute a
    where a.attrelid = 'public.evidencia_embeddings'::regclass and a.attname = 'embedding'),
  'extensions.vector(768)',
  'el embedding es vector(768): comparar vectores de dimensiones distintas no tiene sentido geometrico');

-- INC-03: purga_request_id es el msg_id que devuelve pg_net; un uuid o un integer
-- romperian la reconciliacion de la purga.
select has_column('public', 'evidencias', 'purga_request_id',
  'evidencias.purga_request_id existe (INC-03)');
select col_type_is('public', 'evidencias', 'purga_request_id', 'bigint',
  'evidencias.purga_request_id es bigint (INC-03)');

-- ── Columnas nuevas de la v3 (§15.5) ────────────────────────────────────────
select has_column('public', 'senales_antifraude', c, 'senales_antifraude.' || c || ' existe (v3)')
  from unnest(array['peso_nominal','umbral_aplicado','penalizacion','evidencia_salida_id']) as c;
select has_column('public', 'scores', c, 'scores.' || c || ' existe (v3)')
  from unnest(array['score_bruto','vetos_aplicados','senales_omitidas','configuracion_senales_id']) as c;
select has_column('public', 'analisis_etapas', 'motivo_omision',
  'analisis_etapas.motivo_omision existe (v3)');

-- INC-11: los nueve catálogos declaran creado_en not null timestamptz.
select col_not_null('public', cat, 'creado_en', cat || '.creado_en es not null (INC-11)')
  from unnest(array[
    'infracciones','infraccion_literales','parametros_anuales','valores_comparendo',
    'ciudades','reglas_pico_placa','dias_no_habiles','modelos_ia','politicas_retencion']) as cat;

-- ── Funciones ───────────────────────────────────────────────────────────────
select has_function('public', f, 'funcion ' || f || ' existe')
  from unnest(array[
    'app_rol','app_es_validador','app_es_anonimo','vault_secreto','set_actualizado_en',
    'abortar_mutacion','config_vigente','custodia_hash_canonico','custodia_payload_valido',
    'custodia_encadenar','custodia_inmutable','firmar_evento','verificar_cadena',
    'emitir_custodia','crear_reporte','registrar_acceso_evidencia','verificar_expediente',
    'reportes_antes_insert','reportes_transicion_estado','asignar_numero_expediente',
    'analisis_transicion_estado','decisiones_aplicar','encolar_analisis',
    'reintentar_analisis','cancelar_analisis','buscar_near_duplicates',
    'autenticar_cliente_integracion','ejecutar_retencion','reconciliar_retencion',
    'ping_actividad','senales_catalogo_coherente','senales_antifraude_coherente',
    'configuraciones_pesos_suman','configuraciones_pesos_catalogo','scores_coherente']) as f;

-- INC-01 (bloqueante): verificar_expediente DEBE ser VOLATILE. Postgres prohibe INSERT
-- en una funcion no volatil, y esta funcion tiene que registrar cada consulta en
-- auditoria_log. Declararla STABLE la haria fallar en el PRIMER llamado.
select is(
  (select provolatile from pg_proc p
    join pg_namespace n on n.oid = p.pronamespace
   where n.nspname = 'public' and p.proname = 'verificar_expediente'),
  'v'::"char",
  'verificar_expediente es VOLATILE (INC-01)');

select is(
  (select provolatile from pg_proc p
    join pg_namespace n on n.oid = p.pronamespace
   where n.nspname = 'public' and p.proname = 'verificar_cadena'),
  's'::"char",
  'verificar_cadena sigue siendo STABLE: solo lee');

-- ── Las 9 vistas (v3) ───────────────────────────────────────────────────────
select has_view('public', v, 'vista ' || v || ' existe')
  from unnest(array[
    'v_trazabilidad','v_metricas_fraude','v_metricas_clasificacion','v_metricas_ocr',
    'v_latencias_etapas','v_integridad_cadena','v_mis_reportes','v_metricas_guardrails',
    'v_calibracion_vigente']) as v;

-- Todas con security_invoker: heredan la RLS del consultante.
select ok(
  (select count(*) from pg_class c
    join pg_namespace n on n.oid = c.relnamespace
   where n.nspname = 'public' and c.relkind = 'v'
     and c.relname like 'v\_%'
     and not coalesce((c.reloptions::text like '%security_invoker=true%'), false)) = 0,
  'todas las vistas v_* declaran security_invoker = true');

-- ── GAPs verdes de §12.3: disponibles en PG17 ───────────────────────────────
select lives_ok(
  $$select bit_count(B'1010101010101010101010101010101010101010101010101010101010101010')$$,
  'bit_count sobre bit(64) disponible (PG >= 14)');

select * from finish();
rollback;

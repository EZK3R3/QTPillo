-- =============================================================================
-- QTPillo · test 01 · estructura del esquema canonico
-- Garantia: las migraciones dejan EXACTAMENTE el modelo de modelo-datos.md: 72 tablas en
-- public + 9 en antifraude, 45 enums, 10 vistas con security_invoker, las funciones
-- clave con la volatilidad correcta, los roles del worker, la API y el simulador sin
-- bypassrls y la cola viviendo en public.analisis (sin esquema de mensajeria), con su
-- consumidor declarado.
-- =============================================================================
begin;
select * from no_plan();

-- ── Extensiones y esquemas ──────────────────────────────────────────────────
select has_extension('extensions', 'pgcrypto', 'pgcrypto instalada en el esquema extensions');
-- PostGIS, pgvector y pg_jsonschema no existen en el arnes local: se comprueban solo
-- donde estan de verdad (supabase db reset).
select case when exists (select 1 from pg_extension where extname = e)
            then has_extension('extensions', e, 'extension ' || e || ' instalada en extensions')
            else skip(1, 'requiere ' || e || ' real (el arnes lo sustituye por un stub)') end
  from unnest(array['postgis', 'vector', 'pg_jsonschema']) as e;

select has_schema('antifraude', 'existe el esquema antifraude: como se mide el fraude vive aparte');
select has_schema('extensions', 'existe el esquema extensions');
select hasnt_schema('pgmq',
  'NO existe esquema de mensajeria: la cola del worker es la propia tabla public.analisis');

-- ── Las 81 tablas ───────────────────────────────────────────────────────────
select has_table('public', t, 'tabla public.' || t || ' existe')
  from unnest(array[
    'perfiles','avisos_legales','infracciones','infraccion_literales','parametros_anuales',
    'valores_comparendo','ciudades','reglas_pico_placa','dias_no_habiles','modelos_ia',
    'configuraciones','politicas_retencion','reportes','evidencias','reportes_clips','sellos_tiempo',
    'analisis','analisis_etapas','clasificaciones','vehiculos_reporte','contexto_reporte',
    'decisiones','custodia_eventos','auditoria_log','claves_firma','dataset_muestras',
    'clientes_integracion','neurocnt_ejecuciones','extracciones_visuales','extraccion_evidencias','hechos_catalogo','hechos_visuales','hechos_evidencias','fuentes_normativas','consultas_normativas','consulta_resultados','evaluaciones_normativas','evaluacion_hechos','evaluacion_consultas','clasificacion_hechos','clasificacion_soportes_normativos',
    'dataset_versiones','dataset_distribucion','dataset_proveedores_remotos',
    'dataset_transferencias','dataset_retiros','dataset_retiros_version',
    'dataset_proveedores_aceptacion','cache_ia_generada',
    'evaluaciones_corridas','evaluacion_resultados',
    'mcp_oauth_clientes','mcp_oauth_grants','mcp_oauth_codigos','mcp_oauth_tokens','mcp_confirmaciones_decision',
    'estadisticas_publicas_instantaneas','eventos_uso','territorios','fuentes_geograficas',
    'auditoria_rechazos_agregados','storage_purgas_huerfanos','avisos_salientes','avisos_intentos',
    'avisos_intervenciones_manuales','retroalimentaciones','exportaciones_entrenamiento',
    'casos_entrenamiento_exportados']) as t;

select has_table('antifraude', t, 'tabla antifraude.' || t || ' existe')
  from unnest(array[
    'senales_catalogo','perfiles_ejecucion','perfil_modelos','calibraciones',
    'calibracion_senales','senales_antifraude','scores_evidencia','scores',
    'evidencia_embeddings']) as t;

select is((select count(*)::int from pg_tables where schemaname = 'public'), 72,
  'public tiene exactamente 72 tablas (el lote 116 sumo avisos_salientes y avisos_intentos; el lote 118, avisos_intervenciones_manuales; el lote 120, reportes_clips; el lote 124, auditoria_rechazos_agregados y storage_purgas_huerfanos; el lote 127, clips_fotogramas; el lote 128, clips_videos_temporales; el lote 130, video_hechos y video_propuestas; el lote 140, retroalimentaciones; el lote 144, exportaciones_entrenamiento y casos_entrenamiento_exportados)');
select is((select count(*)::int from pg_tables where schemaname = 'antifraude'), 9,
  'antifraude tiene exactamente 9 tablas');

-- Ninguna tabla del modelo anterior sobrevive en public.
select hasnt_table('public', t, 'public.' || t || ' NO existe: vive en antifraude')
  from unnest(array['senales_antifraude','scores','scores_evidencia','senales_catalogo',
                    'calibraciones','calibracion_senales','evidencia_embeddings']) as t;

-- ── Los 45 enums ────────────────────────────────────────────────────────────
select has_type('public', ty, 'enum ' || ty || ' existe')
  from unnest(array[
    'rol_usuario','estado_reporte','tipo_evidencia','estado_analisis','etapa_analisis',
    'estado_etapa','familia_senal','decision_umbral','fuente_clasificacion','tipo_modelo',
    'tipo_vehiculo','posicion_digito','categoria_infraccion','accion_decision',
    'categoria_motivo','via_decision','actor_tipo','accion_custodia','objetivo_sello',
    'proveedor_sello','estado_sello','accion_retencion','categoria_muestra',
    'resultado_auditoria','origen_captura','origen_dato','politica_senal','estado_senal',
    'estado_perfil','estado_neurocnt_ejecucion','estado_extraccion_visual','estado_consulta_normativa','estado_evaluacion_normativa','tipo_valor_hecho','cardinalidad_hecho','tipo_fuente_normativa',
    'estado_version','consumidor_analisis','tipo_territorio',
    'campo_retroalimentacion','objetivo_retroalimentacion','veredicto_retroalimentacion',
    'fuente_sugerencia','nivel_entrenamiento','estado_exportacion_entrenamiento']) as ty;

select is(
  (select count(*)::int from pg_type t join pg_namespace n on n.oid = t.typnamespace
    where n.nspname = 'public' and t.typtype = 'e'), 45,
  'hay exactamente 45 enums, todos en public (un tipo compartido por dos esquemas vive en uno)');
select is(enum_range(null::public.consumidor_analisis)::text[], array['worker','simulador'],
  'consumidor_analisis: worker, simulador');

select is(array_length(enum_range(null::public.estado_reporte), 1), 10, 'estado_reporte: 10 estados');
select is(array_length(enum_range(null::public.estado_analisis), 1), 6,
  'estado_analisis: 6 estados, incluido incompleto');
select ok('incompleto' = any (enum_range(null::public.estado_analisis)::text[]),
  'estado_analisis incluye incompleto: pipeline entero sin poder decidir es un incidente distinto de reventar');
select is(array_length(enum_range(null::public.familia_senal), 1), 11, 'familia_senal: 11 familias');
select is(array_length(enum_range(null::public.etapa_analisis), 1), 17, 'etapa_analisis: 17 etapas, incluida comparador_vehiculo (lote 116)');
select is(array_length(enum_range(null::public.accion_custodia), 1), 23,
  'accion_custodia: los 23 hechos encadenables');
select is(enum_range(null::public.politica_senal)::text[], array['bloqueante','degradante','informativa'],
  'politica_senal: bloqueante, degradante, informativa');
select is(enum_range(null::public.estado_senal)::text[], array['evaluada','omitida','fallida','shadow'],
  'estado_senal: evaluada, omitida, fallida, shadow');
select is(enum_range(null::public.estado_perfil)::text[], array['borrador','vigente','retirado'],
  'estado_perfil: borrador, vigente, retirado');
select is(enum_range(null::public.origen_dato)::text[], array['real','simulado'],
  'origen_dato: real, simulado');

-- ── El rol del worker: LOGIN y SIN bypassrls ────────────────────────────────
select has_role('qtpillo_worker', 'el rol qtpillo_worker existe');
select ok((select not rolbypassrls from pg_roles where rolname = 'qtpillo_worker'),
  'qtpillo_worker NO tiene bypassrls: su acceso es por politicas explicitas');
select ok((select rolcanlogin from pg_roles where rolname = 'qtpillo_worker'),
  'qtpillo_worker puede hacer LOGIN: es el rol de servicio del worker');
select ok((select not rolsuper from pg_roles where rolname = 'qtpillo_worker'),
  'qtpillo_worker no es superusuario');

-- El rol de servicio de la API y del MCP: lectura del expediente sin usuario detras.
select has_role('qtpillo_api', 'el rol qtpillo_api existe');
select ok((select not rolbypassrls from pg_roles where rolname = 'qtpillo_api'),
  'qtpillo_api NO tiene bypassrls: solo ve lo que sus politicas _select_api dejan ver');
select ok((select rolcanlogin and not rolsuper from pg_roles where rolname = 'qtpillo_api'),
  'qtpillo_api puede hacer LOGIN y no es superusuario');

-- El rol del simulador: aislado del pipeline real.
select has_role('qtpillo_simulador', 'el rol qtpillo_simulador existe');
select ok((select not rolbypassrls and rolcanlogin and not rolsuper from pg_roles where rolname = 'qtpillo_simulador'),
  'qtpillo_simulador puede hacer LOGIN, NO tiene bypassrls y no es superusuario');

-- ── La cola es public.analisis ──────────────────────────────────────────────
select has_column('public', 'analisis', c, 'analisis.' || c || ' existe (cola en tabla)')
  from unnest(array['perfil_ejecucion_id','disponible_en','tomado_en','latido_en',
                    'worker_id','intento','max_intentos','prioridad','origen_dato',
                    'error_codigo','error_ultimo','duracion_ms','consumidor']) as c;
select hasnt_column('public', 'analisis', 'msg_id',
  'analisis NO tiene msg_id: no hay identificador de mensaje externo que reconciliar');
select col_type_is('public', 'analisis', 'perfil_ejecucion_id', 'uuid',
  'analisis.perfil_ejecucion_id es uuid');
select col_type_is('public', 'analisis', 'disponible_en', 'timestamp with time zone',
  'analisis.disponible_en es timestamptz: el backoff es una columna');
select col_not_null('public', 'analisis', 'origen_dato', 'analisis.origen_dato es not null');
select ok(exists (select 1 from pg_indexes where schemaname = 'public' and indexname = 'analisis_cola_idx'),
  'existe el indice de la cola (prioridad, disponible_en) where estado = pendiente');

-- ── Columnas del nucleo probatorio y del antifraude ─────────────────────────
select has_column('public', 'reportes', c, 'reportes.' || c || ' existe')
  from unnest(array['origen_captura','fingerprint_dispositivo','reporte_externo_id',
                    'score_vigente_id','clasificacion_vigente_id','decision_final_en',
                    'purgado_en','numero_expediente','latitud','longitud']) as c;
select has_column('public', 'evidencias', c, 'evidencias.' || c || ' existe')
  from unnest(array['hash_coincide','es_principal','purga_request_id','purgado_en',
                    'integridad_verificada_en','derivada_de','modelo_id']) as c;
select col_type_is('public', 'evidencias', 'purga_request_id', 'bigint',
  'evidencias.purga_request_id es bigint: el request_id que devuelve pg_net');
select col_type_is('public', 'evidencias', 'phash', 'bit(64)', 'evidencias.phash es bit(64)');
select col_type_is('public', 'reportes', 'recibido_en', 'timestamp with time zone',
  'reportes.recibido_en es timestamptz');

select has_column('antifraude', 'senales_antifraude', c, 'senales_antifraude.' || c || ' existe')
  from unnest(array['estado_evaluacion','motivo_omision','peso_nominal','peso','contribucion',
                    'penalizacion','umbral_aplicado','evidencia_salida_id','confianza']) as c;
select col_not_null('antifraude', 'senales_antifraude', 'evidencia_id',
  'senales_antifraude.evidencia_id es not null: SIEMPRE hay evidencia, las de ambito reporte se replican');
select has_column('antifraude', 'scores_evidencia', c, 'scores_evidencia.' || c || ' existe')
  from unnest(array['score_bruto','score','decision_umbral','probabilidad_plagio',
                    'vetos_aplicados','senales_evaluadas','senales_omitidas','confianza_media']) as c;
select has_column('antifraude', 'scores', c, 'scores.' || c || ' existe')
  from unnest(array['perfil_ejecucion_id','score_bruto','revision_sugerida',
                    'evidencia_determinante_id','probabilidad_plagio','probabilidad_fraude',
                    'agregacion','score_card','vetos_aplicados','senales_omitidas']) as c;
select hasnt_column('antifraude', 'scores', 'configuracion_pesos_id',
  'scores ya no cita configuraciones sueltas: cita el perfil de ejecucion');
select has_column('antifraude', 'senales_catalogo', 'politica', 'senales_catalogo.politica existe');
select has_column('antifraude', 'perfiles_ejecucion', c, 'perfiles_ejecucion.' || c || ' existe')
  from unnest(array['estado','configuracion_pipeline_id','configuracion_pesos_id',
                    'configuracion_umbrales_id','configuracion_bandas_id','calibracion_id',
                    'regla_agregacion','vigencia','aprobacion_origen']) as c;

-- Tipos que dependen de extensiones reales. format_type omite el esquema
-- cuando está en search_path; comprobar la identidad y los modificadores aparte.
select case when exists (select 1 from pg_extension where extname = 'postgis')
  then ok((select a.atttypid = to_regtype('extensions.geography')
                  and regexp_replace(format_type(a.atttypid, a.atttypmod), '^extensions\.', '') = 'geography(Point,4326)' from pg_attribute a
            where a.attrelid = 'public.reportes'::regclass and a.attname = 'ubicacion'),
          'reportes.ubicacion es geography(Point,4326)')
  else skip(1, 'requiere postgis real') end;
select case when exists (select 1 from pg_extension where extname = 'vector')
  then ok((select a.atttypid = to_regtype('extensions.vector')
                  and regexp_replace(format_type(a.atttypid, a.atttypmod), '^extensions\.', '') = 'vector(768)' from pg_attribute a
            where a.attrelid = 'antifraude.evidencia_embeddings'::regclass and a.attname = 'embedding'),
          'evidencia_embeddings.embedding es vector(768)')
  else skip(1, 'requiere pgvector real') end;

-- Las dos FK circulares hacia reportes.
select ok(exists (select 1 from pg_constraint
                   where conname = 'reportes_score_vigente_fk'
                     and confrelid = 'antifraude.scores'::regclass),
  'reportes.score_vigente_id referencia antifraude.scores');
select ok(exists (select 1 from pg_constraint
                   where conname = 'reportes_clasificacion_vigente_fk'
                     and confrelid = 'public.clasificaciones'::regclass),
  'reportes.clasificacion_vigente_id referencia clasificaciones');

-- Los catalogos declaran creado_en not null.
select col_not_null('public', cat, 'creado_en', cat || '.creado_en es not null')
  from unnest(array[
    'infracciones','infraccion_literales','parametros_anuales','valores_comparendo',
    'ciudades','reglas_pico_placa','dias_no_habiles','modelos_ia','politicas_retencion']) as cat;

-- ── Funciones ───────────────────────────────────────────────────────────────
select has_function('public', f, 'funcion public.' || f || ' existe')
  from unnest(array[
    'app_rol','app_es_validador','app_es_anonimo','vault_secreto','set_actualizado_en',
    'abortar_mutacion','config_vigente','limites_captura',
    'custodia_hash_canonico','custodia_payload_valido','custodia_encadenar',
    'custodia_inmutable','firmar_evento','verificar_cadena','emitir_custodia',
    'crear_reporte','registrar_acceso_evidencia','verificar_expediente',
    'reportes_antes_insert','reportes_transicion_estado','reportes_emitir_custodia',
    'asignar_numero_expediente','analisis_transicion_estado','analisis_emitir_custodia',
    'decisiones_aplicar','encolar_analisis','tomar_analisis','latir_analisis',
    'reintentar_analisis','marcar_analisis_incompleto','cancelar_analisis',
    'recuperar_analisis_colgados','autenticar_cliente_integracion','ejecutar_retencion',
    'reconciliar_retencion','ping_actividad','configuraciones_pesos_suman',
    'configuraciones_pesos_catalogo','configuraciones_umbrales_catalogo',
    'configuraciones_inmutable','evidencias_write_once','perfiles_rol_guardia',
    'app_es_administrador','mis_reportes','reportes_limite_ingesta',
    'registrar_evaluacion_corrida','retirar_evaluacion_corrida','evaluaciones_serie',
    'evaluaciones_ultima','mapa_calor_reportes','serie_reportes','crear_cliente_integracion',
    'rotar_cliente_integracion','cambiar_activo_cliente_integracion','publicar_configuracion',
    'registrar_clave_firma','reservar_analisis_simulacion','tomar_analisis_simulado',
    'latir_analisis_simulado','completar_analisis_simulado','reintentar_analisis_simulado',
    'marcar_analisis_incompleto_simulado','solicitar_sello_expediente',
    'registrar_decision_api','registrar_decision_canal','registrar_decision_mcp',
    'dataset_crear_version','dataset_retirar_version','preparar_benchmark_splicing',
    'reportes_asignar_numero','reportes_metadatos_inmutables','metricas_operacion','metricas_uso',
    'registrar_eventos_uso','estadisticas_publicas','calcular_estadisticas_publicas',
    'estadisticas_suprimir','estadisticas_proteger_periodo','estadisticas_proteger_meses',
    'estadisticas_cifra','retencion_eventos_uso','territorios_validar_jerarquia','supresion_k',
    'mapa_territorial_parametros','mapa_territorial_universo','mapa_territorial_celdas',
    'mapa_territorial_publicacion','territorios_geojson','mapa_territorial_reportes',
    'detalle_territorial_reportes','mapa_territorial_k','resumen_territorial_reportes',
    'purgar_rechazos_agregados','storage_cuota_originales_disponible',
    'purgar_huerfanos_storage','auditar_escritura_administracion','purgar_mcp_vencidos',
    'conteos_bandeja','analisis_exigir_posesion','liberar_analisis','storage_objeto_vigente',
    'url_codificar_segmento',
'distancia_edicion','retroalimentaciones_inmutable',
    'retroalimentacion_purgar_reporte','retroalimentacion_solicitud_valida','retroalimentacion_item',
    'registrar_retroalimentacion','retroalimentaciones_reporte','metricas_retroalimentacion',
    'casos_parecidos_firma','casos_parecidos','crear_aviso','registrar_intento','marcar_resultado',
    'reportes_exclusion_entrenamiento','preferencia_entrenamiento','excluir_reporte_entrenamiento',
    'exportacion_guarda','caso_entrenamiento_nivel','caso_entrenamiento_materia',
    'abrir_exportacion_entrenamiento','casos_entrenamiento_pendientes','registrar_casos_exportados',
    'retiros_entrenamiento_pendientes','confirmar_retiros_entrenamiento',
    'cerrar_exportacion_entrenamiento','entrenamiento_retiro','neurocnt_casos_referencia_vigente',
    'metricas_concordancia_evaluador','neurocnt_cerrar_llamadas_abiertas','recuperar_neurocnt_colgados']) as f;

select has_function('antifraude', f, 'funcion antifraude.' || f || ' existe')
  from unnest(array[
    'perfil_vigente','banda_score','buscar_near_duplicates','senales_catalogo_coherente',
    'senales_antifraude_coherente','scores_evidencia_coherente','scores_coherente',
    'scores_emitir_custodia','scores_fijar_vigente','perfiles_ejecucion_coherente',
    'perfiles_ejecucion_modelos','embeddings_dimension_valida','publicar_perfil',
    'perfil_por_id','crear_borrador_perfil','politica_senal_perfil','proyeccion_modelos_perfil',
    'reconciliar_senales_score','senal_referenciada_por_perfil_publicado',
    'senales_catalogo_publicada_inmutable']) as f;

select hasnt_function('public', 'encolar_reporte', 'no queda ninguna funcion de encolado externo');
select is(
  (select count(*)::int from pg_proc p join pg_namespace n on n.oid = p.pronamespace
    where n.nspname in ('public','antifraude')), 310,
  'hay exactamente 310 funciones entre public y antifraude: el lote 82 sumo publicar_fuente_normativa, el 83 fuentes_normativas_habilitadas, el 86 registrar_decision_canal y registrar_decision_mcp, el 88 preparar_benchmark_splicing, el 92 tomar_neurocnt_de, el 95 las quince puertas OAuth y de confirmacion, el 96 reportes_asignar_numero, reportes_metadatos_inmutables y metadatos_captura_anonimizados, el 98 es_error_analisis_recurrente, el 99 metricas_operacion, metricas_uso, registrar_eventos_uso, estadisticas_publicas, calcular_estadisticas_publicas, estadisticas_suprimir, estadisticas_proteger_periodo, estadisticas_proteger_meses, estadisticas_cifra y retencion_eventos_uso, el 102 declarar_origen_analisis y analisis_origen_inmutable, el 108 antifraude.recaptura_confirmada, y el 111 territorios_validar_jerarquia, supresion_k, las internas mapa_territorial_parametros, mapa_territorial_universo, mapa_territorial_celdas y mapa_territorial_publicacion, y las RPC territorios_geojson, mapa_territorial_reportes y detalle_territorial_reportes, el 113 antifraude.reconciliar_senales_score, el 114 metricas_guardas, metricas_universo, metricas_evaluacion_continua y metricas_impacto, el 116 crear_aviso, registrar_intento y marcar_resultado, el 118 causa_visible_desde, registrar_intervencion_manual, registrar_evento_masivo, historial_aviso y estadisticas_avisos, el 121/123 crear_reporte_clip, constancia_clip y registrar_constancia_clip, el 124 purgar_rechazos_agregados, storage_cuota_originales_disponible, storage_objeto_vigente, url_codificar_segmento, purgar_huerfanos_storage, auditar_escritura_administracion, purgar_mcp_vencidos, conteos_bandeja, antifraude.senal_referenciada_por_perfil_publicado y antifraude.senales_catalogo_publicada_inmutable, el 124 (clips) registrar_acceso_fotograma_clip, solicitar_video_temporal y url_video_temporal, el 125 analisis_exigir_posesion y liberar_analisis, el 126 registrar_decision_mcp_confirmada, el 129 (worker clips despacho) reclamar_clip, renovar_clip, marcar_estado_clip, cerrar_clip, liberar_clip, recuperar_clips_colgados, registrar_fotograma_clip, borrar_fotograma_clip, auditar_clip, reclamar_video_temporal, renovar_video_temporal, liberar_video_temporal, cerrar_video_temporal y purgar_videos_vencidos_obs, el 130 (motor propuesta video) registrar_hechos_video, registrar_propuestas_video, leer_hechos_video y leer_propuestas_video, el 132 reclamar_avisos, reclamar_aviso, aviso_exigir_reclamo, liberar_reclamo_aviso, aviso_purgado, avisos_salientes_actualizado, avisos_append_only y storage_cuota_clips_disponible, el 140 distancia_edicion, retroalimentaciones_inmutable, retroalimentacion_purgar_reporte, retroalimentacion_solicitud_valida, retroalimentacion_item, registrar_retroalimentacion y retroalimentaciones_reporte, el 141 metricas_retroalimentacion, el 142 casos_parecidos_firma y casos_parecidos, el 143 reportes_exclusion_entrenamiento, preferencia_entrenamiento y excluir_reporte_entrenamiento, el 144 exportacion_guarda, caso_entrenamiento_nivel, caso_entrenamiento_materia, entrenamiento_retiro y las seis del exportador, el 145 neurocnt_casos_referencia_vigente y metricas_concordancia_evaluador, el 147 neurocnt_cerrar_llamadas_abiertas y recuperar_neurocnt_colgados, y el 151 mapa_territorial_k y resumen_territorial_reportes');

-- E14 · lote 45: decisiones append-only con la unica excepcion de la retencion del motivo.
select has_function('public', f, 'funcion public.' || f || ' existe')
  from unnest(array['decisiones_append_only','decisiones_motivo_obligatorio']) as f;
select has_trigger('public', 'decisiones', t, 'trigger ' || t || ' existe sobre public.decisiones')
  from unnest(array['trg_decisiones_append_only','trg_decisiones_motivo_obligatorio',
                    'trg_decisiones_sin_truncate']) as t;
select trigger_is('public', 'decisiones', 'trg_decisiones_append_only', 'public', 'decisiones_append_only',
  'trg_decisiones_append_only ejecuta public.decisiones_append_only()');
select trigger_is('public', 'decisiones', 'trg_decisiones_motivo_obligatorio', 'public', 'decisiones_motivo_obligatorio',
  'trg_decisiones_motivo_obligatorio ejecuta public.decisiones_motivo_obligatorio()');
select trigger_is('public', 'decisiones', 'trg_decisiones_sin_truncate', 'public', 'abortar_mutacion',
  'trg_decisiones_sin_truncate ejecuta public.abortar_mutacion()');
select col_is_null('public', 'decisiones', 'motivo',
  'decisiones.motivo admite null: solo el valor que deja la retencion; el INSERT lo exige por trigger');
select has_function('public', 'evidencias_emitir_verificada', 'funcion evidencias_emitir_verificada existe');

-- crear_reporte tiene 16 parametros: las entradas del detector, los metadatos de captura y la exclusion de las fotos del entrenamiento son parte de la firma.
select is(
  (select p.pronargs::int from pg_proc p join pg_namespace n on n.oid = p.pronamespace
    where n.nspname = 'public' and p.proname = 'crear_reporte'), 16,
  'crear_reporte recibe 16 parametros (incluye p_origen_captura, p_fingerprint_dispositivo, p_reporte_externo_id, p_metadatos_captura y p_excluir_fotos_entrenamiento)');
select is(
  (select count(*)::int from pg_proc p join pg_namespace n on n.oid = p.pronamespace
    where n.nspname = 'public' and p.proname = 'crear_reporte'), 1,
  'crear_reporte tiene UNA sola sobrecarga: dos volverian ambigua la llamada con defaults');

-- verificar_expediente DEBE ser VOLATILE: inserta en auditoria_log en cada consulta.
select is(
  (select provolatile from pg_proc p join pg_namespace n on n.oid = p.pronamespace
    where n.nspname = 'public' and p.proname = 'verificar_expediente'), 'v'::"char",
  'verificar_expediente es VOLATILE (registra cada consulta)');
select is(
  (select provolatile from pg_proc p join pg_namespace n on n.oid = p.pronamespace
    where n.nspname = 'public' and p.proname = 'verificar_cadena'), 's'::"char",
  'verificar_cadena es STABLE: solo lee');
select is(
  (select provolatile from pg_proc p join pg_namespace n on n.oid = p.pronamespace
    where n.nspname = 'antifraude' and p.proname = 'banda_score'), 'i'::"char",
  'banda_score es IMMUTABLE: la misma frontera para triggers y worker');
select ok(
  (select prosecdef from pg_proc p join pg_namespace n on n.oid = p.pronamespace
    where n.nspname = 'public' and p.proname = 'crear_reporte') = true,
  'crear_reporte es SECURITY DEFINER: es la unica puerta de ingesta; authenticated no tiene INSERT sobre reportes, evidencias ni analisis');

-- ── Las 10 vistas ───────────────────────────────────────────────────────────
select has_view('public', v, 'vista public.' || v || ' existe')
  from unnest(array[
    'v_trazabilidad','v_metricas_fraude','v_metricas_clasificacion','v_metricas_ocr',
    'v_latencias_etapas','v_integridad_cadena','v_mis_reportes','v_metricas_guardrails',
    'v_cobertura_metricas']) as v;
select has_view('antifraude', 'v_calibracion_vigente', 'vista antifraude.v_calibracion_vigente existe');
select is((select count(*)::int from pg_views where schemaname in ('public','antifraude')), 10,
  'hay exactamente 10 vistas entre public y antifraude');

select is(
  (select count(*)::int from pg_class c join pg_namespace n on n.oid = c.relnamespace
    where n.nspname in ('public','antifraude') and c.relkind = 'v'
      and not coalesce((c.reloptions::text like '%security_invoker=true%'), false)), 0,
  'todas las vistas declaran security_invoker = true: heredan la RLS del consultante');

-- ── Secuencia y disponibilidad de PG17 ──────────────────────────────────────
select has_sequence('public', 'numero_expediente_seq', 'existe la secuencia del numero de expediente');
select lives_ok(
  $$select bit_count(B'1010101010101010101010101010101010101010101010101010101010101010')$$,
  'bit_count sobre bit(64) disponible');

select * from finish();
rollback;

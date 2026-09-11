-- =============================================================================
-- QTPillo · lote 02 · los 29 enums del modelo
-- Fuente: docs/arquitectura/modelo-datos.md
-- Depende de: 20260908000100_01_extensiones.sql
-- Idempotente: sí (bloques do $$ con comprobación de pg_type)
-- =============================================================================
-- Va ANTES del lote de roles y helpers porque app_rol() RETURNS rol_usuario y
-- necesita el tipo ya creado.
--
-- Los enums son ADITIVOS: un valor nuevo se añade al final con
-- `alter type ... add value if not exists`, nunca se reordena ni se elimina.
-- Nunca se ordena por el enum: para ordenar una corrida se usa analisis_etapas.orden.
-- Todos los enums viven en `public`, también los que solo usa el esquema antifraude:
-- un tipo compartido por dos esquemas tiene que vivir en uno solo.
-- =============================================================================

do $$
declare
  t record;
begin
  for t in
    select * from (values
      ('rol_usuario',          array['ciudadano','validador','administrador']),
      ('estado_reporte',       array['recibido','en_analisis','error_analisis','descartado',
                                     'en_revision','aprobado','rechazado','devuelto',
                                     'duplicado','purgado']),
      ('tipo_evidencia',       array['original','redactada','miniatura','mapa_forense']),
      ('estado_analisis',      array['pendiente','en_proceso','completado','incompleto',
                                     'fallido','cancelado']),
      -- declarados en el orden de ejecución del pipeline
      ('etapa_analisis',       array['integridad','exif_gps','contexto','duplicados','recaptura',
                                     'ia_generada','splicing','redaccion','deteccion','ocr_placa',
                                     'runt','motor_reglas','clasificacion_vlm','embeddings',
                                     'miniatura','score']),
      ('estado_etapa',         array['pendiente','ok','fallido','omitida']),
      ('familia_senal',        array['metadatos','gps_hora','contexto','duplicado','recaptura',
                                     'ia_generada','splicing','procedencia','hash_cliente',
                                     'calidad','captura']),
      ('decision_umbral',      array['descartar','revisar','aceptar']),
      ('fuente_clasificacion', array['vlm','motor_reglas','humano']),
      ('tipo_modelo',          array['vlm','redaccion','ocr','detector_ia','recaptura','embedding',
                                     'hash_perceptual','splicing','deteccion_objetos','motor_reglas']),
      ('tipo_vehiculo',        array['carro','moto','taxi','bus','camion','bicicleta','otro']),
      ('posicion_digito',      array['ultimo','primero']),
      ('categoria_infraccion', array['A','B','C','D','E','F']),
      ('accion_decision',      array['aprobar','rechazar','devolver','marcar_duplicado']),
      ('categoria_motivo',     array['evidencia_insuficiente','fraude_sospechado','no_es_infraccion',
                                     'duplicado','datos_incompletos','fuera_de_jurisdiccion','otro']),
      ('via_decision',         array['backoffice','mcp','api']),
      ('actor_tipo',           array['ciudadano','validador','administrador','sistema','ia',
                                     'integracion','anonimo']),
      -- los 22 hechos encadenables
      ('accion_custodia',      array['reporte_creado','evidencia_recibida','evidencia_verificada',
                                     'analisis_encolado','analisis_iniciado','analisis_completado',
                                     'analisis_fallido','analisis_reintentado',
                                     'evidencia_derivada_creada','score_calculado',
                                     'clasificacion_generada','expediente_asignado',
                                     'estado_cambiado','decision_registrada','evidencia_accedida',
                                     'sello_solicitado','sello_confirmado','duplicado_marcado',
                                     'retencion_solicitada','retencion_evidencia_borrada',
                                     'retencion_datos_anonimizados','reporte_purgado']),
      ('objetivo_sello',       array['evidencia','expediente']),
      ('proveedor_sello',      array['opentimestamps','rfc3161']),
      ('estado_sello',         array['pendiente','confirmado','fallido']),
      ('accion_retencion',     array['borrar_objeto','anonimizar','purgar_reporte','borrar_filas']),
      ('categoria_muestra',    array['autentica','recaptura','editada','ia_generada','duplicada',
                                     'adversarial']),
      ('resultado_auditoria',  array['ok','error','denegado']),
      -- procedencia declarada de la imagen y procedencia de los datos de una corrida
      ('origen_captura',       array['live','galeria','desconocido']),
      ('origen_dato',          array['real','simulado']),
      -- política de cada señal frente al score, estado de cada medición y ciclo del perfil
      ('politica_senal',       array['bloqueante','degradante','informativa']),
      ('estado_senal',         array['evaluada','omitida','fallida']),
      ('estado_perfil',        array['borrador','vigente','retirado'])
    ) as v(nombre, valores)
  loop
    if not exists (
      select 1 from pg_catalog.pg_type ty
      join pg_catalog.pg_namespace ns on ns.oid = ty.typnamespace
      where ty.typname = t.nombre and ns.nspname = 'public'
    ) then
      execute format(
        'create type public.%I as enum (%s)',
        t.nombre,
        (select string_agg(quote_literal(x), ', ') from unnest(t.valores) as x)
      );
    else
      -- Enums aditivos: si el tipo ya existe, se añaden los valores que falten.
      declare
        v text;
      begin
        foreach v in array t.valores loop
          execute format('alter type public.%I add value if not exists %L', t.nombre, v);
        end loop;
      end;
    end if;
  end loop;
end
$$;

comment on type public.estado_reporte is
  'QTPillo: máquina de estados del reporte. aprobado/rechazado/devuelto SOLO son '
  'alcanzables desde el trigger decisiones_aplicar: la IA nunca sanciona.';

comment on type public.estado_analisis is
  'QTPillo: ciclo de una corrida del motor. `incompleto` = la corrida terminó pero una '
  'señal BLOQUEANTE no pudo calcularse; no se emite score, se reintenta con backoff y, '
  'agotados los intentos, el reporte pasa a error_analisis. Se distingue de `fallido` '
  '(excepción del worker) porque un pipeline que corre entero y no puede decidir es un '
  'incidente distinto de uno que revienta.';

comment on type public.familia_senal is
  'QTPillo: las 11 familias del ensemble anti-fraude. Es el primer nivel de la '
  'ponderación de dos niveles de configuraciones(pesos_senales).';

comment on type public.etapa_analisis is
  'QTPillo: las 16 etapas del pipeline en orden de ejecución. NUNCA se ordena por el '
  'enum: el orden de una corrida lo fija analisis_etapas.orden.';

comment on type public.origen_captura is
  'QTPillo: procedencia DECLARADA de la imagen. Es una etiqueta del cliente, no una '
  'prueba criptográfica: por eso alimenta una señal con peso, y no una restricción. '
  'La PWA solo produce `live` porque no ofrece galería; `galeria` y `desconocido` '
  'solo pueden llegar por una vía de integración, y entonces conviene saberlo.';

comment on type public.origen_dato is
  'QTPillo: si una corrida o una consulta externa usó fuentes y modelos reales o mocks. '
  'Las vistas de métricas filtran a `real`: un número que se entrega como resultado del '
  'reto no puede incluir corridas simuladas en silencio.';

comment on type public.politica_senal is
  'QTPillo: qué puede hacer una señal con el score. `bloqueante` = puede vetar y llevar '
  'el score por debajo de umbral_bajo (descartar). `degradante` = baja el score y como '
  'mucho fuerza revisión (su veto tiene tope_score >= umbral_bajo). `informativa` = se '
  'mide y se muestra al validador, pesa 0 y nunca veta.';

comment on type public.estado_senal is
  'QTPillo: qué pasó con UNA medición. `evaluada` aporta puntaje y peso; `omitida` fue '
  'una decisión (compuerta cerrada, dato ausente, señal inactiva); `fallida` fue un '
  'incidente (modelo o recurso no disponible). Las dos últimas pesan 0 y llevan motivo.';

comment on type public.estado_perfil is
  'QTPillo: ciclo de un perfil de ejecución. borrador -> vigente | retirado; '
  'vigente -> retirado; retirado es terminal. Un perfil que ya corrió nunca se edita: '
  'se retira y se publica otro.';

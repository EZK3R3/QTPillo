-- =============================================================================
-- QTPillo · lote 02 · los 24 enums del modelo
-- Fuente: docs/arquitectura/modelo-datos.md §4.1
-- Depende de: 20260904000100_extensiones.sql
-- Idempotente: sí (bloques do $$ con comprobación de pg_type)
-- =============================================================================
-- ORDEN (INC-50, detectado al escribir el SQL): este archivo lleva el timestamp
-- 000150 y NO 000300 como decía el plan de §9.2, porque el lote 01
-- (20260904000200_roles_y_helpers.sql) declara app_rol() RETURNS rol_usuario y
-- por tanto necesita el tipo ya creado. El lote lógico sigue siendo el 02.
--
-- Los enums son ADITIVOS: un valor nuevo se añade al final con
-- `alter type ... add value if not exists`, nunca se reordena ni se elimina.
-- Nunca se ordena por el enum: para ordenar una corrida se usa analisis_etapas.orden.
-- =============================================================================

do $$
declare
  t record;
begin
  for t in
    select * from (values
      -- 4.1.1
      ('rol_usuario',          array['ciudadano','validador','administrador']),
      -- 4.1.2
      ('estado_reporte',       array['recibido','en_analisis','error_analisis','descartado',
                                     'en_revision','aprobado','rechazado','devuelto',
                                     'duplicado','purgado']),
      -- 4.1.3  (+ mapa_forense por la v3, §15.6)
      ('tipo_evidencia',       array['original','redactada','miniatura','mapa_forense']),
      -- 4.1.4
      ('estado_analisis',      array['pendiente','en_proceso','completado','fallido','cancelado']),
      -- 4.1.5  declarados en el orden de ejecución de §4.3
      ('etapa_analisis',       array['integridad','exif_gps','contexto','duplicados','recaptura',
                                     'ia_generada','splicing','redaccion','deteccion','ocr_placa',
                                     'runt','motor_reglas','clasificacion_vlm','embeddings',
                                     'miniatura','score']),
      -- 4.1.6
      ('estado_etapa',         array['pendiente','ok','fallido','omitida']),
      -- 4.1.7  (+ captura por la v3, §15.6)
      ('familia_senal',        array['metadatos','gps_hora','contexto','duplicado','recaptura',
                                     'ia_generada','splicing','procedencia','hash_cliente',
                                     'calidad','captura']),
      -- 4.1.8
      ('decision_umbral',      array['descartar','revisar','aceptar']),
      -- 4.1.9
      ('fuente_clasificacion', array['vlm','motor_reglas','humano']),
      -- 4.1.10
      ('tipo_modelo',          array['vlm','redaccion','ocr','detector_ia','recaptura','embedding',
                                     'hash_perceptual','splicing','deteccion_objetos','motor_reglas']),
      -- 4.1.11
      ('tipo_vehiculo',        array['carro','moto','taxi','bus','camion','bicicleta','otro']),
      -- 4.1.12
      ('posicion_digito',      array['ultimo','primero']),
      -- 4.1.13
      ('categoria_infraccion', array['A','B','C','D','E','F']),
      -- 4.1.14
      ('accion_decision',      array['aprobar','rechazar','devolver','marcar_duplicado']),
      -- 4.1.15
      ('categoria_motivo',     array['evidencia_insuficiente','fraude_sospechado','no_es_infraccion',
                                     'duplicado','datos_incompletos','fuera_de_jurisdiccion','otro']),
      -- 4.1.16
      ('via_decision',         array['backoffice','mcp','api']),
      -- 4.1.17
      ('actor_tipo',           array['ciudadano','validador','administrador','sistema','ia',
                                     'integracion','anonimo']),
      -- 4.1.18  los 22 hechos encadenables
      ('accion_custodia',      array['reporte_creado','evidencia_recibida','evidencia_verificada',
                                     'analisis_encolado','analisis_iniciado','analisis_completado',
                                     'analisis_fallido','analisis_reintentado',
                                     'evidencia_derivada_creada','score_calculado',
                                     'clasificacion_generada','expediente_asignado',
                                     'estado_cambiado','decision_registrada','evidencia_accedida',
                                     'sello_solicitado','sello_confirmado','duplicado_marcado',
                                     'retencion_solicitada','retencion_evidencia_borrada',
                                     'retencion_datos_anonimizados','reporte_purgado']),
      -- 4.1.19
      ('objetivo_sello',       array['evidencia','expediente']),
      -- 4.1.20
      ('proveedor_sello',      array['opentimestamps','rfc3161']),
      -- 4.1.21
      ('estado_sello',         array['pendiente','confirmado','fallido']),
      -- 4.1.22
      ('accion_retencion',     array['borrar_objeto','anonimizar','purgar_reporte','borrar_filas']),
      -- 4.1.23
      ('categoria_muestra',    array['autentica','recaptura','editada','ia_generada','duplicada',
                                     'adversarial']),
      -- 4.1.24
      ('resultado_auditoria',  array['ok','error','denegado'])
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
  'QTPillo §4.2: máquina de estados del reporte. aprobado/rechazado/devuelto SOLO son '
  'alcanzables desde el trigger decisiones_aplicar (L22: la IA nunca sanciona).';

comment on type public.familia_senal is
  'QTPillo §4.1.7 + §15.6: 11 familias del ensemble anti-fraude. Es el primer nivel de '
  'la ponderación de dos niveles de configuraciones(pesos_senales).';

comment on type public.etapa_analisis is
  'QTPillo §4.1.5: 16 etapas del pipeline en orden de ejecución. NUNCA se ordena por el '
  'enum: el orden de una corrida lo fija analisis_etapas.orden.';

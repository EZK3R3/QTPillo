-- =============================================================================
-- QTPillo · lote 23 · datos: modelos de IA y configuración de operación
-- Fuente: docs/arquitectura/modelo-datos.md · docs/arquitectura/sistema-antifraude.md
-- Depende de: 20260908000400_04_catalogos.sql, 20260908000700_07_antifraude_catalogo.sql
--             (triggers de pesos y umbrales) y lote 22 (antifraude.senales_catalogo)
-- Idempotente: sí
-- =============================================================================

-- -----------------------------------------------------------------------------
-- modelos_ia — 11 filas
-- -----------------------------------------------------------------------------
-- El CHECK licencia <> 'AGPL-3.0' convierte una restricción CONTRACTUAL del reto en un
-- aserto ejecutable. Ultralytics (AGPL) queda excluido por construcción.
insert into public.modelos_ia
  (clave, nombre, proveedor, tipo, version, prompt_version, dimension_embedding,
   licencia, parametros)
values
  ('vlm-claude-haiku-4-5', 'claude-haiku-4-5', 'Anthropic', 'vlm',
   'claude-haiku-4-5', 'v1', null, 'propietaria (API)',
   '{"temperature":0,"max_tokens":1024,"dispositivo":"api",
     "coste_usd_por_mtok_entrada":1,"coste_usd_por_mtok_salida":5}'::jsonb),

  ('redaccion-egoblur-gen2', 'EgoBlur Gen2', 'Meta', 'redaccion',
   'gen2', null, null, 'Apache-2.0',
   '{"dispositivo":"cpu","proposito":"difuminado de rostros y placas de terceros"}'::jsonb),

  ('ocr-fast-alpr', 'fast-alpr (open-image-models + fast-plate-ocr cct-xs-v2-global)',
   'ankandrew', 'ocr', '[VERSION-PIP-A-FIJAR-EN-APPLY]', null, null, 'MIT',
   '{"dispositivo":"cpu"}'::jsonb),

  ('detector-ia-siglip-dinov2', 'Bombek1/ai-image-detector-siglip-dinov2',
   'Hugging Face · Bombek1', 'detector_ia', '[REVISION-HF-A-FIJAR-EN-APPLY]', null, null,
   'MIT',
   '{"parametros_m":740,"tamano_mb":2800,"resolucion_entrada":392,"dispositivo":"cpu",
     "latencia_estimada_ms":6000,"auc_publicada":0.9997,"cross_dataset":0.9715,
     "licencia_fuente":"ficha Hugging Face, fetch 2026-09-02; CONFIRMAR en el apply"}'::jsonb),

  ('recaptura-fft-gb', 'Real-Photo-Vs-Recapture-Photo (76 features FFT + Gradient Boosting)',
   'Trishgupta44', 'recaptura', '[COMMIT-A-FIJAR-EN-APPLY]', null, null,
   '[LICENCIA-SEGUN-REPO-A-CONFIRMAR]',
   '{"features":76,"dispositivo":"cpu","latencia_estimada_ms":500,
     "arranque_frio_ms":3000,"cv_agrupada":0.947}'::jsonb),

  ('splicing-trufor', 'TruFor (RGB + Noiseprint++)', 'GRIP-UNINA', 'splicing',
   '[COMMIT-A-FIJAR-EN-APPLY]', null, null, '[LICENCIA-SEGUN-REPO-A-CONFIRMAR]',
   '{"dispositivo":"cpu","produce_mapa_calor":true,"referencia":"CVPR 2023",
     "nota":"señal secundaria: solo corre si la compuerta del pipeline se abre"}'::jsonb),

  ('splicing-catnet', 'CAT-Net v2 (RGB + DCT)', 'mjkwon2021', 'splicing',
   '[COMMIT-A-FIJAR-EN-APPLY]', null, null, 'CC-BY-4.0',
   '{"dispositivo":"cpu","referencia":"IJCV 2022","requiere":"pytorch==1.1.0",
     "nota":"señal secundaria: solo corre si la compuerta del pipeline se abre"}'::jsonb),

  ('embedding-dinov2-base', 'facebook/dinov2-base', 'Meta', 'embedding',
   '[REVISION-HF-A-FIJAR-EN-APPLY]', null, 768, 'Apache-2.0',
   '{"dispositivo":"cpu","indice":"hnsw","m":16,"ef_construction":64}'::jsonb),

  ('hash-phash-imagehash', 'imagehash pHash', 'JohannesBuchner', 'hash_perceptual',
   '[VERSION-PIP-A-FIJAR-EN-APPLY]', null, null, 'BSD-2-Clause',
   '{"bits":64,"dispositivo":"cpu"}'::jsonb),

  -- La etapa `deteccion` necesita un modelo_id que estampar en cada corrida, por eso se
  -- siembra la fila aunque el modelo concreto se fije en el apply.
  ('deteccion-objetos', '[RF-DETR o D-FINE, A FIJAR EN APPLY]', '[A-FIJAR]',
   'deteccion_objetos', '[A-FIJAR-EN-APPLY]', null, null, '[LICENCIA-PERMISIVA-A-CONFIRMAR]',
   '{"dispositivo":"cpu","nota":"alternativa permisiva a Ultralytics, que es AGPL y está vetado"}'::jsonb),

  ('motor-reglas-pico-placa', 'Motor determinístico de pico y placa', 'QTPillo',
   'motor_reglas', 'v1', null, null, 'propia',
   '{"dispositivo":"sql","nota":"no es un modelo de IA; se registra aqui para que la clasificacion fuente=motor_reglas tenga modelo_id y sea igual de trazable"}'::jsonb)

on conflict (clave) do update
  set nombre              = excluded.nombre,
      proveedor           = excluded.proveedor,
      tipo                = excluded.tipo,
      version             = excluded.version,
      prompt_version      = excluded.prompt_version,
      dimension_embedding = excluded.dimension_embedding,
      licencia            = excluded.licencia,
      parametros          = excluded.parametros;

-- -----------------------------------------------------------------------------
-- configuraciones — 5 claves, versión 1
-- -----------------------------------------------------------------------------
-- Orden deliberado: umbrales_score va PRIMERO porque el trigger
-- configuraciones_umbrales_catalogo compara los topes de veto de umbrales_senales contra
-- el umbral_bajo vigente; si no existe todavía, esa comprobación se omite.

-- 1) umbrales_score: las tres bandas.
insert into public.configuraciones (clave, version, valor, descripcion)
values ('umbrales_score', 1,
  '{"umbral_bajo":40,"umbral_alto":70}'::jsonb,
  'Bandas de decisión. Por debajo de 40 se descarta sin intervención humana; entre 40 y 70 '
  'revisión reforzada; por encima de 70 la IA considera la evidencia auténtica — que NO es '
  'lo mismo que aprobada: igualmente va a revisión humana (L22). [DEFAULT]')
on conflict (clave, version) do nothing;

-- 2) pesos_senales: DOS NIVELES. Familias suman 1,00; cada bloque de señales suma 1,00.
--    Los custodian configuraciones_pesos_suman() y configuraciones_pesos_catalogo()
--    (este último rechaza además cualquier peso efectivo > 0 en una señal informativa).
insert into public.configuraciones (clave, version, valor, descripcion)
values ('pesos_senales', 1,
  '{
     "version": 2,
     "familias": {
       "ia_generada":  { "peso": 0.22, "senales": { "ia_generada_prob": 1.00 } },
       "recaptura":    { "peso": 0.18, "senales": { "moire_fft": 1.00 } },
       "splicing":     { "peso": 0.13, "senales": { "trufor_prob": 0.50, "splicing_prob": 0.50 } },
       "duplicado":    { "peso": 0.13, "senales": { "embedding_near_dup": 0.60, "phash_dup": 0.40 } },
       "gps_hora":     { "peso": 0.11, "senales": { "gps_en_ciudad": 0.35, "hora_vs_sol": 0.35, "exif_gps_desvio": 0.30 } },
       "contexto":     { "peso": 0.07, "senales": { "clima_coherente": 0.50, "osm_coherente": 0.50 } },
       "hash_cliente": { "peso": 0.06, "senales": { "hash_coincide": 1.00 } },
       "captura":      { "peso": 0.05, "senales": { "captura_en_vivo": 0.60, "precision_gps": 0.40 } },
       "metadatos":    { "peso": 0.03, "senales": { "exif_consistente": 1.00 } },
       "procedencia":  { "peso": 0.02, "senales": { "c2pa_valida": 1.00 } },
       "calidad":      { "peso": 0.00, "senales": { "calidad_imagen": 1.00 } }
     }
   }'::jsonb,
  'Ponderación de dos niveles derivada de los 7 frentes de la investigación. La familia '
  'calidad pesa 0,00 a propósito: sus señales son informativas, se evalúan y se muestran al '
  'validador, pero NO mueven el score. Todos los pesos son [Inferencia] hasta la '
  'calibración. [DEFAULT]')
on conflict (clave, version) do nothing;

-- 3) umbrales_senales v1: normalización, umbral operativo y veto por señal.
insert into public.configuraciones (clave, version, valor, descripcion)
values ('umbrales_senales', 1,
  '{
     "version": 1,
     "calibracion_id": null,
     "senales": {
       "ia_generada_prob":   {"normalizacion":"rampa","params":{"v_bueno":0.25,"v_malo":0.85},
                              "umbral":0.65,"veto":{"valor":0.90,"operador":"gte","tope_score":39}},
       "moire_fft":          {"normalizacion":"rampa","params":{"v_bueno":0.20,"v_malo":0.80},
                              "umbral":0.55,"veto":{"valor":0.90,"operador":"gte","tope_score":39}},
       "trufor_prob":        {"normalizacion":"rampa","params":{"v_bueno":0.25,"v_malo":0.85},
                              "umbral":0.60,"veto":{"valor":0.92,"operador":"gte","tope_score":39}},
       "splicing_prob":      {"normalizacion":"rampa","params":{"v_bueno":0.25,"v_malo":0.85},
                              "umbral":0.60,"veto":null},
       "embedding_near_dup": {"normalizacion":"rampa","params":{"v_bueno":0.80,"v_malo":0.96},
                              "umbral":0.92,"veto":{"valor":0.95,"operador":"gte","tope_score":39}},
       "phash_dup":          {"normalizacion":"rampa","params":{"v_bueno":16,"v_malo":2},
                              "umbral":6,"veto":{"valor":2,"operador":"lte","tope_score":39}},
       "gps_en_ciudad":      {"normalizacion":"escalon","params":{"p_verdadero":100,"p_falso":0,"p_nulo":50},
                              "umbral":null,"veto":{"valor":0,"operador":"lte","tope_score":69}},
       "hora_vs_sol":        {"normalizacion":"rampa","params":{"v_bueno":5,"v_malo":25},
                              "umbral":15,"veto":{"valor":25,"operador":"gte","tope_score":69}},
       "exif_gps_desvio":    {"normalizacion":"rampa","params":{"v_bueno":50,"v_malo":2000},
                              "umbral":200,"veto":{"valor":2000,"operador":"gte","tope_score":69}},
       "clima_coherente":    {"normalizacion":"escalon","params":{"p_verdadero":100,"p_falso":25,"p_nulo":85},
                              "umbral":null,"veto":null},
       "osm_coherente":      {"normalizacion":"escalon","params":{"p_verdadero":100,"p_falso":40,"p_nulo":85},
                              "umbral":null,"veto":null},
       "hash_coincide":      {"normalizacion":"escalon","params":{"p_verdadero":100,"p_falso":0,"p_nulo":40},
                              "umbral":null,"veto":{"valor":0,"operador":"lte","tope_score":39}},
       "captura_en_vivo":    {"normalizacion":"escalon","params":{"p_verdadero":100,"p_falso":10,"p_nulo":40},
                              "umbral":null,"veto":null},
       "precision_gps":      {"normalizacion":"rampa","params":{"v_bueno":10,"v_malo":200},
                              "umbral":50,"veto":null},
       "exif_consistente":   {"normalizacion":"escalon","params":{"p_verdadero":100,"p_falso":30,"p_nulo":70},
                              "umbral":null,"veto":null},
       "c2pa_valida":        {"normalizacion":"escalon","params":{"p_verdadero":100,"p_falso":20,"p_nulo":85},
                              "umbral":null,"veto":null},
       "calidad_imagen":     {"normalizacion":"rampa","params":{"v_bueno":0.70,"v_malo":0.25},
                              "umbral":0.40,"veto":null}
     }
   }'::jsonb,
  'Umbrales de ARRANQUE, todos [Inferencia]. calibracion_id es null porque aún no hay '
  'ninguna corrida de calibración: a partir de la primera, publicar umbrales SIN '
  'calibracion_id es una decisión que hay que justificar. Los topes de veto (39 y 69) están '
  'por debajo de las bandas 40/70 para que un empate nunca invierta la semántica. Los vetos '
  'con tope 39 son todos de señales bloqueantes (descartan); los de tope 69 son de señales '
  'degradantes (fuerzan revisión, nunca descartan). [DEFAULT]')
on conflict (clave, version) do nothing;

-- 4) limites_captura: contrato único entre la PWA y el bucket de originales.
insert into public.configuraciones (clave, version, valor, descripcion)
values ('limites_captura', 1,
  '{"max_bytes":1572864,"max_px_lado":2048,"max_fotos":3,
    "mime":["image/jpeg","image/webp","image/png","image/heic"]}'::jsonb,
  'La PWA reduce ANTES de subir. El original es exactamente el archivo subido y su sha256 '
  'cubre esos bytes, no una versión recomprimida por el servidor. Coincide con el '
  'file_size_limit y los MIME del bucket evidencias-originales.')
on conflict (clave, version) do nothing;

-- 5) pipeline: orden de etapas, umbrales de duplicado, compuertas y piso de señales.
insert into public.configuraciones (clave, version, valor, descripcion)
values ('pipeline', 1,
  '{
     "version": "v1",
     "etapas": ["integridad","exif_gps","contexto","duplicados","recaptura","ia_generada",
                "splicing","redaccion","deteccion","ocr_placa","runt","motor_reglas",
                "clasificacion_vlm","embeddings","miniatura","score"],
     "near_dup_umbral": 0.92,
     "phash_hamming_max": 6,
     "compuertas": {
       "splicing": {"cualquiera":[
         {"clave":"ia_generada_prob","operador":"gte","valor":0.40},
         {"clave":"moire_fft","operador":"gte","valor":0.40},
         {"clave":"embedding_near_dup","operador":"gte","valor":0.85}]}
     },
     "minimo_senales": 6,
     "familias_obligatorias": ["ia_generada","recaptura","hash_cliente"]
   }'::jsonb,
  'Orden fijo de las 16 etapas. La compuerta de splicing evita correr los dos modelos más '
  'caros en todas las fotos. minimo_senales y familias_obligatorias son el PISO DE SEÑALES: '
  'por debajo de eso el análisis falla con senales_insuficientes en vez de emitir un score '
  'que parecería normal y no lo sería.')
on conflict (clave, version) do nothing;

-- -----------------------------------------------------------------------------
-- claves_firma: SIN seed
-- -----------------------------------------------------------------------------
-- La pareja Ed25519 se genera en la fase P5 y solo la clave PÚBLICA se inserta por SQL
-- operativo. La privada nunca toca una migración ni el repositorio: una migración es
-- texto versionado y compartido.

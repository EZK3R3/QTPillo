-- =============================================================================
-- QTPillo · lote 22 · datos: catálogo de las 17 señales del ensemble anti-fraude
-- Fuente: docs/arquitectura/sistema-antifraude.md · docs/arquitectura/modelo-datos.md
-- Depende de: 20260908000700_07_antifraude_catalogo.sql
-- Idempotente: sí
-- =============================================================================
-- VA ANTES del lote 23: los triggers configuraciones_pesos_catalogo y
-- configuraciones_umbrales_catalogo exigen que toda clave del JSON de pesos y de
-- umbrales exista y esté activa en este catálogo, y comprueban la política de cada
-- señal contra su peso y su veto.
--
-- Los params_default son valores de ARRANQUE, marcados [Inferencia] en el documento del
-- sistema anti-fraude. Dejan de serlo cuando la primera corrida de `calibraciones`
-- publique una versión de configuraciones('umbrales_senales'). Hasta entonces,
-- v_calibracion_vigente.sin_calibrar = true para las 17.
--
-- Política de cada señal (columna politica):
--   bloqueante  = puede vetar y llevar el score por debajo de umbral_bajo (descartar).
--   degradante  = baja el score y como mucho fuerza revisión (veto con tope_score
--                 >= umbral_bajo); nunca descarta por sí sola.
--   informativa = se mide y se muestra al validador, pesa 0 y nunca veta.
-- Son bloqueantes las señales cuya evidencia, por sí sola, prueba que la imagen no es
-- una captura real de la escena (sintética, recapturada, montada, reciclada o alterada
-- en tránsito). Las de coherencia y procedencia son degradantes porque una sola
-- incoherencia admite explicaciones inocentes (GPS impreciso, EXIF borrado por la app).
-- =============================================================================

insert into antifraude.senales_catalogo (
  clave, familia, etapa, ambito, tipo_valor, unidad, direccion, normalizacion,
  params_default, requiere_modelo, condicional, condicion, politica,
  descripcion, explicacion_plantilla, orden_score_card, fuente)
values

-- ── Frente 1: IA-generada ────────────────────────────────────────────────────
('ia_generada_prob','ia_generada','ia_generada','evidencia','continuo','probabilidad',
 'mayor_es_peor','rampa','{"v_bueno":0.25,"v_malo":0.85}'::jsonb, true, false, null, 'bloqueante',
 'Probabilidad de que la imagen haya sido generada por un modelo de IA en lugar de capturada por una cámara. Binario real vs. sintética: no atribuye generador.',
 'La imagen presenta indicios de haber sido generada por IA (P={valor} sobre un umbral de {umbral}).',
 10, 'Bombek1/ai-image-detector-siglip-dinov2 (SigLIP2 + DINOv2)'),

-- ── Frente 3: recaptura de pantalla ──────────────────────────────────────────
('moire_fft','recaptura','recaptura','evidencia','continuo','probabilidad',
 'mayor_es_peor','rampa','{"v_bueno":0.20,"v_malo":0.80}'::jsonb, true, false, null, 'bloqueante',
 'Probabilidad de que la foto sea una recaptura de una pantalla, medida por los patrones periódicos que dejan el moiré, la rejilla de píxeles y el banding.',
 'La imagen presenta patrón de muaré compatible con una foto de pantalla ({valor} sobre un umbral de {umbral}).',
 20, 'Trishgupta44/Real-Photo-Vs-Recapture-Photo (76 features FFT + Gradient Boosting)'),

-- ── Frente 2: forense (condicionales) ────────────────────────────────────────
('trufor_prob','splicing','splicing','evidencia','continuo','probabilidad',
 'mayor_es_peor','rampa','{"v_bueno":0.25,"v_malo":0.85}'::jsonb, true, true,
 '{"cualquiera":[{"clave":"ia_generada_prob","operador":"gte","valor":0.40},
                 {"clave":"moire_fft","operador":"gte","valor":0.40},
                 {"clave":"embedding_near_dup","operador":"gte","valor":0.85}]}'::jsonb, 'bloqueante',
 'Probabilidad de manipulación local detectada por la huella de ruido del sensor (Noiseprint++). Produce además un mapa de calor a nivel de píxel.',
 'El análisis forense de ruido señala una zona posiblemente manipulada ({valor} sobre un umbral de {umbral}).',
 30, 'grip-unina/TruFor (CVPR 2023)'),

('splicing_prob','splicing','splicing','evidencia','continuo','probabilidad',
 'mayor_es_peor','rampa','{"v_bueno":0.25,"v_malo":0.85}'::jsonb, true, true,
 '{"cualquiera":[{"clave":"ia_generada_prob","operador":"gte","valor":0.40},
                 {"clave":"moire_fft","operador":"gte","valor":0.40},
                 {"clave":"embedding_near_dup","operador":"gte","valor":0.85}]}'::jsonb, 'degradante',
 'Probabilidad de manipulación local detectada por los artefactos de doble compresión JPEG (DCT). Es ciega al ruido del sensor, así que complementa a TruFor.',
 'El análisis de compresión JPEG señala un posible montaje ({valor} sobre un umbral de {umbral}).',
 31, 'mjkwon2021/CAT-Net v2 (IJCV 2022)'),

-- ── Frente 4: duplicados ─────────────────────────────────────────────────────
('embedding_near_dup','duplicado','duplicados','evidencia','continuo','similitud_coseno',
 'mayor_es_peor','rampa','{"v_bueno":0.80,"v_malo":0.96}'::jsonb, true, false, null, 'bloqueante',
 'Máxima similitud coseno entre el vector de esta imagen y el de las evidencias ya registradas de otros reportes. Atrapa el reciclaje con recorte o recompresión, donde el pHash falla.',
 'La imagen se parece a una evidencia ya reportada (similitud {valor} sobre un umbral de {umbral}).',
 40, 'facebook/dinov2-base + pgvector (HNSW, coseno)'),

('phash_dup','duplicado','duplicados','evidencia','continuo','distancia_hamming',
 'menor_es_peor','rampa','{"v_bueno":16,"v_malo":2}'::jsonb, true, false, null, 'bloqueante',
 'Distancia de Hamming, sobre 64 bits, al hash perceptual más cercano entre las evidencias ya registradas. Menos distancia significa más parecido y por tanto más sospecha.',
 'El hash perceptual difiere en solo {valor} bits de una evidencia ya reportada (umbral {umbral}).',
 41, 'imagehash pHash'),

-- ── Frente 6: coherencia ─────────────────────────────────────────────────────
('gps_en_ciudad','gps_hora','exif_gps','reporte','booleano',null,
 'verdadero_es_bueno','escalon','{"p_verdadero":100,"p_falso":0,"p_nulo":50}'::jsonb, false, false, null, 'degradante',
 'Si las coordenadas del reporte caen dentro del polígono de alguna ciudad activa del piloto.',
 'La ubicación del reporte {valor} dentro de la jurisdicción cubierta por el piloto.',
 50, 'PostGIS ST_Contains sobre ciudades.limite'),

('hora_vs_sol','gps_hora','contexto','reporte','continuo','grados',
 'mayor_es_peor','rampa','{"v_bueno":5,"v_malo":25}'::jsonb, false, false, null, 'degradante',
 'Desviación en grados entre la elevación solar calculada para el lugar y la hora del reporte, y la elevación que sugiere la luminosidad real de la imagen.',
 'La luz de la escena no coincide con la posición del sol para esa hora y lugar (desviación de {valor} grados, umbral {umbral}).',
 51, 'astral / pysolar'),

('exif_gps_desvio','gps_hora','exif_gps','evidencia','continuo','metros',
 'mayor_es_peor','rampa','{"v_bueno":50,"v_malo":2000}'::jsonb, false, false, null, 'degradante',
 'Distancia en metros entre el GPS incrustado en el EXIF de la foto y el GPS que reportó el navegador. Dos fuentes independientes del mismo dato: si difieren mucho, una fue manipulada.',
 'El GPS del archivo difiere {valor} m del GPS del dispositivo (umbral {umbral} m).',
 52, 'EXIF vs. Geolocation API'),

('clima_coherente','contexto','contexto','reporte','booleano',null,
 'verdadero_es_bueno','escalon','{"p_verdadero":100,"p_falso":25,"p_nulo":85}'::jsonb, false, false, null, 'degradante',
 'Si las condiciones visibles en la imagen son compatibles con el clima histórico registrado para ese punto y esa hora. Una calzada seca durante un aguacero es incoherente.',
 'Las condiciones visibles en la imagen {valor} con el clima registrado para ese momento y lugar.',
 60, 'Open-Meteo histórico'),

('osm_coherente','contexto','contexto','reporte','booleano',null,
 'verdadero_es_bueno','escalon','{"p_verdadero":100,"p_falso":40,"p_nulo":85}'::jsonb, false, false, null, 'degradante',
 'Si los elementos de la vía que muestra la imagen coinciden con lo que OpenStreetMap registra en ese punto: ciclorruta, carril de bus, prohibición de estacionar, tipo de vía.',
 'La escena {valor} con lo que el mapa registra para esa vía.',
 61, 'Overpass API sobre OpenStreetMap'),

-- ── Frente 7: captura confiable ──────────────────────────────────────────────
('hash_coincide','hash_cliente','integridad','evidencia','booleano',null,
 'verdadero_es_bueno','escalon','{"p_verdadero":100,"p_falso":0,"p_nulo":40}'::jsonb, false, false, null, 'bloqueante',
 'Si el SHA-256 que calculó la aplicación en el dispositivo coincide con el que calculó el servidor sobre el archivo recibido. Si no coincide, el archivo se alteró en tránsito.',
 'La huella calculada en el dispositivo {valor} con la del archivo recibido por el servidor.',
 70, 'WebCrypto en el cliente vs. SHA-256 del servidor'),

('captura_en_vivo','captura','integridad','reporte','booleano',null,
 'verdadero_es_bueno','escalon','{"p_verdadero":100,"p_falso":10,"p_nulo":40}'::jsonb, false, false, null, 'degradante',
 'Si el reporte declara haber nacido de la cámara en vivo, con geolocalización activa y una versión de cliente reconocida. Es el piso de confianza del sistema.',
 'La evidencia {valor} haber sido capturada en vivo con la cámara y la ubicación activas.',
 71, 'getUserMedia + Geolocation API + cliente_version'),

('precision_gps','captura','integridad','reporte','continuo','metros',
 'mayor_es_peor','rampa','{"v_bueno":10,"v_malo":200}'::jsonb, false, false, null, 'degradante',
 'Precisión en metros que declara el navegador para la ubicación. 10 m es GPS fino; 200 m es triangulación por antena y sitúa el hecho con mucha holgura.',
 'La ubicación tiene una precisión declarada de {valor} m (se considera fina por debajo de {umbral} m).',
 72, 'Geolocation API accuracy'),

-- ── Frente 5: procedencia ────────────────────────────────────────────────────
('exif_consistente','metadatos','exif_gps','evidencia','booleano',null,
 'verdadero_es_bueno','escalon','{"p_verdadero":100,"p_falso":30,"p_nulo":70}'::jsonb, false, false, null, 'degradante',
 'Si los metadatos EXIF que sobrevivieron al saneamiento son internamente coherentes: marca, modelo, fecha de captura y software de edición. Ausente es normal: muchas apps lo borran.',
 'Los metadatos del archivo {valor} entre sí.',
 80, 'EXIF saneado a lista blanca'),

('c2pa_valida','procedencia','integridad','evidencia','booleano',null,
 'verdadero_es_bueno','escalon','{"p_verdadero":100,"p_falso":20,"p_nulo":85}'::jsonb, false, false, null, 'degradante',
 'Si el archivo trae una firma C2PA del dispositivo y esa firma valida. La normalización es asimétrica a propósito: si falta casi no resta, porque la mayoría de dispositivos aún no firma; si existe y es inválida, resta mucho, porque prueba edición posterior al disparo.',
 'La firma de procedencia del dispositivo {valor}.',
 81, 'C2PA spec 2.4 (c2pa-python)'),

-- ── Informativa: no puntúa ───────────────────────────────────────────────────
('calidad_imagen','calidad','deteccion','evidencia','continuo','indice_0_1',
 'menor_es_peor','rampa','{"v_bueno":0.70,"v_malo":0.25}'::jsonb, false, false, null, 'informativa',
 'Índice de aptitud probatoria de la imagen combinando nitidez, resolución efectiva y exposición. Es independiente del fraude: una foto puede ser auténtica y aun así no servir como prueba.',
 'La calidad de la imagen es de {valor} sobre 1 (se considera suficiente por encima de {umbral}).',
 90, 'propia')

on conflict (clave) do update
  set familia               = excluded.familia,
      etapa                 = excluded.etapa,
      ambito                = excluded.ambito,
      tipo_valor            = excluded.tipo_valor,
      unidad                = excluded.unidad,
      direccion             = excluded.direccion,
      normalizacion         = excluded.normalizacion,
      params_default        = excluded.params_default,
      requiere_modelo       = excluded.requiere_modelo,
      condicional           = excluded.condicional,
      condicion             = excluded.condicion,
      politica              = excluded.politica,
      descripcion           = excluded.descripcion,
      explicacion_plantilla = excluded.explicacion_plantilla,
      orden_score_card      = excluded.orden_score_card,
      fuente                = excluded.fuente;

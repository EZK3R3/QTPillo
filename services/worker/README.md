# services/worker — el proceso que ejecuta y persiste el análisis

**Estado**: frontera de inspección determinística implementada; el worker coordina el adaptador y entrega hechos al motor. Gestor `uv`. Dueño: `QTPILLO-PIPELINE-EXPERT`.

## Propósito

El esqueleto está en `src/qtpillo_worker/`: composición, orquestación de análisis/NeuroCNT/redacción y adaptadores de persistencia, Storage, inferencia y fuentes. `tests/` reserva su aceptación. Son módulos con docstrings, sin consumidor, conexiones ni proceso de arranque; `package = false` se conserva. Véase el [mapa de componentes](../../docs/arquitectura/estructura-componentes.md).

La frontera `adaptadores/fuentes/integridad.py` inspecciona bytes entregados
por una dependencia inyectada usando reglas locales para formato, tamaño y
dimensiones. Devuelve hechos serializables y conserva `real`/`simulado`; no
abre Storage, red ni procesos. El mismo inspector se usa para desarrollo y
producción. Los originales ausentes o ilegibles no producen un resultado válido.

La persistencia final, OCR, Plate Recognizer, otros workers, proveedores,
runtime especializado y métricas productivas quedan fuera de este CA.

Es el **adaptador entre la cola, los motores y la base**. Toma un análisis pendiente, descarga las evidencias, llama a `packages/pixelguard` y a `packages/clasificador`, y **persiste** todo lo que producen en las tablas del pipeline. Es el único módulo que escribe en el esquema `antifraude`. Corre en CPU (ONNX Runtime); los pesos de los modelos viven fuera de git (`MODELOS_DIR`).

## Ciclo de una corrida

| # | llamada | efecto |
|---|---|---|
| 1 | `select * from public.tomar_analisis(:worker_id)` | Toma UNA fila `pendiente` con `for update skip locked`; la pasa a `en_proceso`; devuelve `analisis_id`, `reporte_id`, `version`, `intento`, `perfil_ejecucion_id` |
| 2 | `select * from antifraude.perfil_por_id(perfil_ejecucion_id)` | Pipeline, pesos, umbrales, bandas, regla de agregación y modelos por etapa. Se lee una vez por corrida (el perfil de la fila manda si difiere) |
| 3 | `registrar_acceso_evidencia(id, 'analisis')` y Storage con `service_role` | Registra el acceso y luego descarga los originales |
| 4 | `public.latir_analisis(:analisis_id)` | Cada pocos segundos mientras corre; sin latido 10 min, la base reencola |
| 5 | `antifraude.buscar_near_duplicates(...)` | Vecinos para las señales de duplicado |
| 6 | PixelGuard | Devuelve `resultado_antifraude.v1` |
| 7 | Persistir por etapa | `analisis_etapas` (abrir/cerrar cada etapa con `orden`, `iniciado_en`, `finalizado_en`, `motivo_omision`, `senales_omitidas`), `contexto_reporte`, evidencias derivadas (`redactada`, `miniatura`, `mapa_forense`) en el bucket de derivadas, `antifraude.evidencia_embeddings`, `antifraude.senales_antifraude` (una fila por evidencia y señal), `antifraude.scores_evidencia`, y por último `antifraude.scores` (con `score_card.v3`) |
| 8 | Clasificador | [NeuroCNT](../../docs/arquitectura/neurocnt.md): hechos sobre imágenes redactadas, consultas institucionales y candidatas sustentadas (`fuente = neurocnt`) |
| 9 | `public.completar_analisis(:analisis_id)` | El cierre exige score y subtrabajos NeuroCNT registrados terminados satisfactoriamente; el reporte avanza según la banda |
| error | `public.reintentar_analisis(id, codigo, mensaje)` | Crash o error: backoff en la base |
| bloqueante no calculable | `public.marcar_analisis_incompleto(id, codigo, mensaje)` | Estado `incompleto` distinguible; mismo backoff |

Sellos de tiempo: el worker consulta `sellos_tiempo` en estado `pendiente` y los confirma contra OpenTimestamps (no hay cola aparte).

## Identidad

Conexión Postgres directa como `qtpillo_worker` (sin `BYPASSRLS`; políticas explícitas). `service_role` **solo** para leer originales y escribir derivadas en Storage, y para el borrado por retención si `pg_net` no estuviera disponible. Nunca `service_role` contra tablas.

## Lo que el worker no hace

- Insertar en `decisiones` ni llevar un reporte a `aprobado`/`rechazado`.
- Calcular hashes de custodia (los pone el trigger) ni escribir `custodia_eventos` fuera de `emitir_custodia()`.
- Tener umbrales, pesos u orden de etapas en el código.
- Escribir `evidencias.purga_request_id` o `purgado_en` (solo la retención).
- Saltarse un trigger: si la base rechaza una fila, el resultado está mal, no el trigger.

## Marca de procedencia del dato

`analisis.origen_dato` y `contexto_reporte.origen_dato` nacen `simulado`. El worker los pone en `real` **solo** cuando todos los modelos y fuentes externas respondieron de verdad. Las vistas de métricas solo cuentan corridas reales.

## Persistencia de NeuroCNT

Registrar el subtrabajo con `registrar_neurocnt`, adquirirlo con `tomar_neurocnt`, mantener `latido_neurocnt` y cerrar por `finalizar_neurocnt`. En cada transacción de escritura fijar `SET LOCAL qtpillo.neurocnt_token` al token devuelto; una posesión vencida no autoriza resultados nuevos.

Abrir una llamada con su manifiesto exacto antes de contactar al proveedor. Guardar respuesta normalizada, hijos y cierre juntos. No sostener locks durante red. Al reintentar, conservar fases cerradas válidas y resolver llamadas interrumpidas antes de crear otras. La idempotencia del proveedor debe usarse cuando exista: una caída después de responder puede causar un cobro repetido aunque la base evite duplicar el subtrabajo.

El adaptador institucional valida dominio, ruta, DNS, redirecciones, tamaño y tipo de contenido. No envía evidencia a la búsqueda. La ausencia de fuentes verificadas obliga a abstención o resultado incompleto explícito; nunca habilitar fuentes ficticias para desbloquear el flujo.

## NeuralMask OCR Plate Recognizer Cloud (síncrono)

Integración síncrona opt-in sobre derivada/crop disponibles (CA-neuralmask-integracion-plate-recognizer).

**Entradas**: derivada protegida + bbox objetivo 0..1. El crop se extrae
siempre desde la derivada (`extraer_crop_desde_derivada`); vive como RGB
crudo en `RecorteEfimero(rgb_crop,w,h)` (wipe+unlink, cero residuos
`nm_zona_*`). El JPEG (`codificar_crop_jpeg`, quality 92) se genera SOLO
post-lectura efímera y va al Cloud; nunca entra al efímero.

**Config**: `NEURALMASK_PLATE_RECOGNIZER_URL` (https + host) y
`NEURALMASK_PLATE_RECOGNIZER_TOKEN` (solo header `Authorization: Token`,
nunca logs). Vacíos/inválidos → `SALIDA_INVALIDA` permanente etapa
`configuracion`, sin request. Defaults: `timeout 10000ms`, `confianza
0.80`, `margen 0.50-v1`, `MAX_REINTENTOS=3`. Solo temporales reintentan
(`60/120/240`). `Pillow==11.3.0` verificada, sin cambio.

**Consumidor**: prod usa `consumidor_ocr_cloud_default(cola_send,ids,
read_ct,umbral,timeout)` → dict para `procesar_imagen`/`procesar_lote`
(`ocr_consumidor`/`ocr_por_id`). `None` = cero Cloud. Permanente archiva
sin cola; temporal exige cola al reintentar. Sin nueva etapa (7 fijas).

| Clase | Casos | Acción |
|---|---|---|
| Temporal (reintentar) | `429/500/502/503/504`, timeouts/`URLError`, respuesta vacía | `fallida/reintentar` delay `60/120/240`; agotado (`read_ct>=3`) archiva |
| Permanente (archivar inmediato) | `400/401/403/404/422`/otro código, JSON-no-dict, config, codificación, múltiple, baja | `agotada/archivar` + destino, sin `delay`/`msg_id`/cola, aun con `read_ct=0` |

**Diagnóstico** (sin sensibles): `{codigo,etapa,ref,timeout_ms,intento,
http_status}` en `ocr_entrega` + `log_neuralmask`. Etapas:
`configuracion|codificacion_crop|transporte_cloud|interpretacion_respuesta`.
Ejemplo sanitizado:
`{"estado":"agotada","accion":"archivar","codigo":"SALIDA_INVALIDA",
"etapa":"transporte_cloud","timeout_ms":10000,"intento":0,"http_status":401}`.

**Smoke live** (fuera de CI): `NEURALMASK_SMOKE_LIVE=1` + URL/TOKEN +
`--imagen` opcional (`required=False`, ausente → JSON
`omitido/SMOKE_NO_HABILITADO` exit `3`, nunca `2`). Éxito → exit `0`
homologado (`texto_len`, sin placa/secreto); fallo → exit `3`.
Script: `services/worker/scripts/smoke_plate_recognizer_live.py`.

**Aceptación**: 14 criterios del CA cubiertos en
`test_neuralmask_contrato.py::TestOcrCloudIntegracion` (T5, sin red):
boundary RGB, multipart `crop.jpg`/`image/jpeg`/`upload`, config
permanente, mapeo 401-vs-429/timeout/vacía, diagnóstico e higiene.

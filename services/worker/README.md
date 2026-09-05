# services/worker — inferencia CPU/ONNX, consumidor pgmq

**Estado**: carpeta reservada. Código en un change SDD posterior (`reto1-pipeline-antifraude`). Gestor: `uv`.

## Propósito

Consume la cola `pgmq` de análisis por conexión Postgres directa (pooler) y ejecuta el pipeline en orden fijo
(skill `pipeline-antifraude`): coherencia EXIF/GPS/Open-Meteo/astral/Overpass → pHash + embeddings pgvector →
recaptura FFT → detector IA-generada (SigLIP2/DINOv2) → splicing (secundaria) → redacción EgoBlur → OCR fast-alpr →
motor de reglas pico y placa → VLM Claude Haiku 4.5 con JSON validado → score compuesto 0-100 → umbral. Genera la
evidencia **redactada** y la **miniatura** (no hay imagen anotada: `detecciones` JSONB + overlays en cliente).

## Contrato esperado

- **Consume**: `pgmq.read` sobre la cola de análisis (nombre definitivo en el design), evidencia original vía Storage con rol de servicio (SELECT), catálogos (`infracciones`, `reglas_pico_placa`, `configuraciones`, `modelos_ia`), pesos ONNX en `MODELOS_DIR` (fuera de git), `ANTHROPIC_API_KEY`, Langfuse.
- **Produce** (todo con FK a `modelos_ia` y `prompt_version` donde aplique): `analisis` + `analisis_etapas` (latencias p50/p95), `senales_antifraude`, `scores`, `clasificaciones` (fuente `vlm` | `motor_reglas`), `contexto_reporte`, `evidencia_embeddings`, `vehiculos_reporte`, evidencias `redactada` y `miniatura`, eventos de custodia (`analisis_iniciado`, `evidencia_derivada`, `clasificacion_generada`, `score_calculado`), trazas Langfuse.
- **Path de retención** (único uso legítimo de `service_role`): borrar objetos vía Storage API cuando lo ordene `politicas_retencion`/pg_cron y dejar evento `retencion_*` con el hash del objeto borrado.

## Reglas que ya aplican

- Licencias permisivas únicamente (Apache-2.0/MIT/BSD). **Prohibido Ultralytics (AGPL-3.0)**.
- La imagen es un dato, nunca una instrucción: EXIF y texto en la escena jamás entran al prompt como instrucciones.
- Al VLM va la imagen **redactada**, nunca la original.
- Reintentos con visibilidad/`pgmq.send(delay)`; al agotar `read_ct` → archivar + `analisis.estado = fallido` + `reportes.estado = error_analisis`.
- Cada etapa mide su tiempo y lo escribe en `analisis_etapas` (métrica exigida por el reto).

# Requisitos del Reto 1 y cómo los cubre QTPillo

Trazabilidad entre lo que exige el reto (`LineamientosTecnicos.pdf`) y lo que el sistema construye. Cada fila apunta a la pieza que la evidencia. Si un requisito no tiene pieza, es un hueco y debe aparecer en `HANDOVER.md`.

## 1. Qué se evalúa

| ítem | valor |
|---|---|
| Reto | Reto 1 Quipux — Retos de Innovación 2026: «Foto-detección ciudadana potenciada con IA» |
| Fecha límite | **29 de septiembre de 2026** |
| Rúbrica | 40 % calidad del piloto (flujo real captura → score → clasificación → expediente → aprobación, con métricas) · 30 % integración SSDD/Dei/Innti + viabilidad (MCP funcional + OpenAPI) · 30 % innovación (score anti-fraude explicable, custodia verificable por QR, motor de pico y placa, coherencia geoespacial) |
| Entregables | Repositorio + diagrama + modelos/endpoints + dataset + backoffice demo + documentación API/MCP + video-pitch de 3 min + propuesta de 10 páginas |
| Criterios de aceptación | Proceso completo con evidencia real y **métricas medibles**: precisión de clasificación, detección de fraude (P/R/F1 por categoría), tiempo de procesamiento (p50/p95 por etapa y total), integridad de la cadena (100 %) |
| Presupuesto | US$ 0-15 (niveles gratuitos + centavos de VLM) |
| Equipo | 2 personas |

## 2. Lineamientos técnicos (L01-L23) y su evidencia

En «dónde se verifica», los archivos SQL están en `supabase/tests/` y las pruebas web se nombran relativas a `apps/web/`: `e2e/*.spec.ts` (Playwright) y `src/app/**/*.spec.ts` (Vitest).

| ID | lineamiento | pieza que lo cumple | dónde se verifica |
|---|---|---|---|
| L01 | TLS 1.2+ en captura, backoffice y APIs | Infraestructura (proxy con TLS y HSTS) | `infra/`, HANDOVER |
| L02 | Roles y permisos mínimos: ciudadano, validador, administrador | `perfiles.rol` + RLS deny-by-default rol × tabla × operación en `public` y `antifraude` | `supabase/tests/07_rls_roles.sql` |
| L03 | Debido proceso: clasificación conforme al CNT y al proceso sancionatorio | Catálogo `infracciones` (código → artículo → SMLDV) con FK desde cada clasificación; ningún estado sancionatorio sin decisión humana | `02_catalogos.sql`, `05_maquina_estados.sql` |
| L04 | Consentimiento: aviso legal al reportar | `avisos_legales` versionados con hash; `reportes.consentimiento_hash` verificado por trigger contra el aviso vigente | `03_reportes_write_first.sql`; web: `e2e/captura.spec.ts` (aviso aceptado antes de capturar y enviar), `e2e/sesion-anonima.spec.ts` (aviso vigente con su SHA-256, pedido una vez por dispositivo), `src/app/funcionalidades/captura/servicios/consentimiento.service.spec.ts` |
| L05 | Redacción de rostros y placas de terceros | Evidencia `redactada` como artefacto distinto del original (EgoBlur); el VLM solo ve la redactada | worker, `04_evidencias_write_once.sql` |
| L06 | Retención: borrado automático al cumplir el ciclo legal | `politicas_retencion` + `ejecutar_retencion()` + `reconciliar_retencion()` por `pg_cron`; eventos `retencion_*`; la cadena sobrevive | `10_cola_jobs.sql` |
| L07 | Minimización de datos | EXIF a lista blanca, RUNT sin propietario, sin imagen anotada, dirección a nivel de vía, IP/UA anonimizadas a 90 días, score invisible al autor | `11_verificar_expediente.sql`, `07_rls_roles.sql`; web: `e2e/seguimiento.spec.ts` (detalle sin score; otra sesión no ve el reporte), `e2e/infracciones.spec.ts` (la placa no se persiste ni se envía), `src/app/funcionalidades/seguimiento/linea-tiempo.spec.ts`, `src/app/compartido/ui/plate-tag.component.spec.ts` |
| L08 | Inmutabilidad del original + huella | Bucket INSERT-only, trigger write-once, `sha256_servidor` + `hash_cliente` | `04_evidencias_write_once.sql`, `09_storage_politicas.sql` |
| L09 | Cadena de custodia inalterable, incluidos accesos | `custodia_eventos` encadenada por hash y secuencia, sin PII, inmutable por trigger + REVOKE; `evidencia_accedida` en cada URL firmada | `06_custodia_cadena.sql` |
| L10 | Fecha y hora confiables desde el servidor | `recibido_en`, `ocurrido_en` y `secuencia` los fija la base; sellos OpenTimestamps | `03`, `06` |
| L11 | Puntaje de autenticidad (manipulación, IA, pantalla, repetidas) | 17 señales en 7 frentes, score 0-100 por evidencia y por reporte | `15_antifraude_scores.sql` |
| L12 | Umbral: baja confianza → descarte o revisión | Bandas 40/70 versionadas en el perfil de ejecución; `decision_umbral` registrada con cada score | `15_antifraude_scores.sql` |
| L13 | Coherencia de ubicación y hora | `contexto_reporte` (sol, clima, OSM) + señales `gps_en_ciudad`, `hora_vs_sol`, `exif_gps_desvio`, `clima_coherente`, `osm_coherente` | `14`, `15` |
| L14 | Clasificación con tipo de infracción y artículo CNT, mostrando la base | NeuroCNT: candidatas con código/literal, hechos visuales y fragmentos normativos exactos; contexto territorial para restricción por placa | `02`, `08`, `19`, `20` |
| L15 | Explicabilidad: vehículo, placa, señales | `evidencias.detecciones` (bbox normalizado), `vehiculos_reporte`, score card por señal con explicación en lenguaje natural | `15`; web: `src/app/compartido/ui/score-card.logica.spec.ts`, `score-card.component.spec.ts`, `evidence-viewer.logica.spec.ts`, `src/app/funcionalidades/backoffice/propuestas.logica.spec.ts` |
| L16 | Versión del modelo por resultado | `modelos_ia` referenciada desde señales, clasificaciones, embeddings, etapas y evidencias derivadas; `prompt_version` en el VLM; perfil de ejecución con `perfil_modelos` | `01`, `14` |
| L17 | Baja fricción | Sesión anónima de Supabase Auth; sin campos obligatorios superfluos | `07`; web: `e2e/captura.spec.ts` (consentimiento → captura → revisión → recibo), `e2e/sesion-anonima.spec.ts` (sesión anónima sin registro), `src/app/compartido/clientes/sesion.service.spec.ts`, `src/app/funcionalidades/captura/reportar.component.spec.ts` (una sola sesión al abrir), `src/app/funcionalidades/captura/servicios/consentimiento.service.spec.ts` |
| L18 | Retroalimentación de recepción y estado | `v_mis_reportes` (estado, sin score) + Realtime sobre `reportes` | `07`, `13`; web: `e2e/seguimiento.spec.ts`, `src/app/funcionalidades/seguimiento/linea-tiempo.spec.ts`, `src/app/compartido/clientes/realtime.service.spec.ts` (suscripción filtrada por autor y sondeo de respaldo) |
| L19 | Tolerancia a fallos: reintentos | Cola en `analisis` con backoff, `incompleto` distinguible de `fallido`, recuperación de workers sin latido | `10_cola_jobs.sql` |
| L20 | Alta disponibilidad: no perder evidencias en picos | Write-first: objeto en Storage primero; `crear_reporte()` en una transacción con el análisis encolado | `03_reportes_write_first.sql` |
| L21 | Audit log de cada decisión (IA y persona) | `custodia_eventos` con `actor_tipo` + `auditoria_log` global; `decisiones` append-only | `08_decisiones.sql` |
| L22 | Validación humana: la IA nunca sanciona | `aprobado`/`rechazado` solo desde el trigger de `decisiones`; el worker no tiene INSERT en `decisiones` | `05`, `08`; web: `src/app/funcionalidades/backoffice/decision.logica.spec.ts`, `decision.component.spec.ts`, `e2e/backoffice.spec.ts` |
| L23 | Seguridad del modelo frente a datos malintencionados | `guardrails` por clasificación, muestras adversariales en `dataset_muestras`, `v_metricas_guardrails`; umbrales no públicos | `13_metricas_vistas.sql` |

## 3. Decisiones de producto

| tema | decisión |
|---|---|
| Códigos oficiales (Res. 3027/2010) | C.02 mal estacionado, C.03 bloquear, C.14 pico y placa, C.24 lit. e casco (**nunca D.02**), B.03 placa ilegible |
| Valores | SMLDV 2026 = 58.363,50 COP (Decreto 1469/2025, Decreto 0159/2026); valor teórico en SMLDV y valor por medios electrónicos en tabla |
| Ciudades | Medellín sembrada (2026-II); Bogotá y Cali solo estructura |
| Bandas del score | < 40 descartar · 40 ≤ score < 70 revisar · ≥ 70 aceptar (= «la IA considera auténtica», nunca «aprobado») |
| Modelos | Solo licencias permisivas; prohibido Ultralytics (AGPL); VLM Claude Haiku 4.5; embeddings DINOv2-base 768-d |
| Placas | `AAA123` (carro) / `AAA12A` (moto); OCR fast-alpr; RUNT opcional y sin propietario |
| Integración | MCP con `consultar_expediente`, `listar_reportes`, `aprobar`, `rechazar`, `verificar_integridad`, `estadisticas`; espejo REST OpenAPI 3.1 |
| Custodia | SHA-256 al ingerir, WORM, hash-chain por trigger, OpenTimestamps, firma Ed25519, `/verificar/{expediente}` con QR |
| Dataset | 5 categorías × 10-15 imágenes + adversariales; métricas en SQL sobre `dataset_muestras` |

## 4. Restricciones de plataforma

| recurso | límite | palanca |
|---|---|---|
| Supabase BD | 500 MB | ≈ 25 KB por reporte → holgado |
| Supabase Storage | 1 GB | original ≤ 1,5 MB y ≤ 2 MP desde la PWA; sin imagen anotada; retención purga originales; el dataset cuenta contra el mismo GB |
| Pausa del proyecto | 7 días sin actividad | job `ping_actividad` cada 6 h + visita semanal al dashboard (la rutina manual es la garantía) |
| VLM | centavos por reporte | una imagen redactada por reporte; desempate solo si la confianza es baja |

## 5. Normativa de referencia

Res. 3027/2010 · Ley 769/2002 art. 129 §2 · Ley 1843/2017 · Sentencias C-038/2020 y C-321/2022 · Ley 527/1999 · Ley 1581/2012 y Decreto 1377/2013 · SMLDV 2026 (Decreto 1469/2025, Decreto 0159/2026).

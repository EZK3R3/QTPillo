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

### 2.1 Front y backoffice

Escenarios de aceptación de `apps/web` que concretan los lineamientos anteriores para el tablero de métricas, el mapa de calor, la administración, la cuenta ciudadana, el CAPTCHA, la cola offline y la integración con la API de custodia. Los identificadores E1–E11 son los que citan los specs y los README de la web; la normativa está en [`arquitectura/web.md`](arquitectura/web.md) y los resultados de cada corrida en `HANDOVER.md`. Rutas relativas a `apps/web/`.

| ID | qué se exige | lineamientos y decisiones | pieza que lo cumple | dónde se verifica |
|---|---|---|---|---|
| E1 | Métricas del reto por origen explícito, cada % con su `n`, `simulado` etiquetado y nunca mezclado con `real`, metas de `metas_reto`, estado vacío sin ceros | L11, L12, L23; DA-09, DA-11, DA-12 | `/backoffice/metricas`: `metricas.component.ts`, `metricas.service.ts`, `metricas.logica.ts` | `src/app/funcionalidades/backoffice/metricas/metricas.logica.spec.ts`, `metricas.service.spec.ts`, `metricas.component.spec.ts`; `e2e/metricas.spec.ts` |
| E2 | Corridas de evaluación: validación de `evaluacion_corrida.v1` y de coherencia en el navegador, una sola RPC idempotente, retiro con motivo, solo administrador | L21; DA-10, DA-29 | `ingreso-corrida.component.ts`, `ingreso-corrida.logica.ts`, `compartido/contratos/validador-esquema.ts` | `ingreso-corrida.logica.spec.ts`, `ingreso-corrida.component.spec.ts`, `src/app/compartido/contratos/validador-esquema.spec.ts`; `e2e/metricas.spec.ts` |
| E3 | Mapa de calor y series solo para validador y administrador: celdas agregadas como GeoJSON objeto, `k_minimo` visible y aviso de supresión, filtros inválidos bloqueados, fallo cerrado ante una forma inesperada, sin teselas ni puntos | L07, L13; DA-13 a DA-15 | `/backoffice/mapa`: `mapa-calor.component.ts`, `mapa-calor.logica.ts`, `serie-reportes.logica.ts`, `servicios/mapa.service.ts` | `src/app/funcionalidades/backoffice/mapa/*.spec.ts`; `e2e/mapa.spec.ts` |
| E4 | Clientes de integración: api key mostrada una sola vez y nunca persistida; rotar y activar con confirmación | L02, L21; DA-17 | `admin-clientes.component.ts`, `clave-emitida.component.ts`, `clientes.logica.ts` | `src/app/funcionalidades/backoffice/admin/admin-clientes.component.spec.ts`, `clientes.logica.spec.ts`; `e2e/admin.spec.ts` |
| E5 | Perfiles de ejecución publicados con una sola llamada atómica; las ocho configuraciones validadas con su esquema y con diff antes de publicar | L12, L16; DA-17 | `admin-perfiles.component.ts`, `admin-configuraciones.component.ts`, `configuraciones.logica.ts`, `servicios/admin.service.ts` | `admin-perfiles.component.spec.ts`, `admin-configuraciones.component.spec.ts`, `configuraciones.logica.spec.ts`, `src/app/funcionalidades/backoffice/servicios/admin.service.spec.ts`; `e2e/admin.spec.ts` |
| E6 | Claves de firma solo públicas (una privada se rechaza sin enviarse); reserva para simulación con aviso; auditoría sin `ip`, `user_agent`, `actor_id` ni `detalle` | L07, L09, L21 | `admin-claves.component.ts`, `claves-firma.logica.ts`, `admin-simulacion.component.ts`, `admin-auditoria.component.ts`, `auditoria.logica.ts` | `claves-firma.logica.spec.ts`, `auditoria.logica.spec.ts`, `admin-claves`, `admin-simulacion` y `admin-auditoria.component.spec.ts`; `e2e/admin.spec.ts` |
| E7 | Cuenta ciudadana opcional: vincular correo conserva el `uid`; entrar con enlace o código de 6 dígitos en flujo implícito; aviso de envíos pendientes; mensajes que no revelan si la cuenta existe | L07, L17, L18; DA-18 | `/mi-cuenta`: `mi-cuenta.component.ts`, `form-codigo.component.ts`, `cuenta.logica.ts`; `vincular-correo.component.ts`; `SesionService` | `src/app/funcionalidades/cuenta/*.spec.ts`, `src/app/funcionalidades/seguimiento/vincular-correo.component.spec.ts`, `src/app/compartido/clientes/sesion.service.spec.ts`; `e2e/cuenta.spec.ts` (Auth interceptado) |
| E8 | CAPTCHA: sin clave no se carga script ni widget; con clave, sesión anónima, contraseña, OTP y código envían `captchaToken`; clave y CSP que no van juntas detienen la guarda de entorno | L20; DA-08, DA-19 | `compartido/captcha/*` (puerto, adaptadores nulo y Turnstile, `qx-captcha`); `scripts/generar-environment.mjs` | `src/app/compartido/captcha/*.spec.ts`; `scripts/scripts.test.mjs`. Con Turnstile real: pendiente de activar la clave en el proyecto |
| E9 | Mapa forense y redactadas bajo demanda; purga de la cola al arrancar sin crear sesión; catálogo público sin conexión; tokens de marca alineados; límite de ingesta sin bucle; cobertura por capas que solo sube | L07, L09, L20; DA-08, DA-31, DA-32 | `evidence-viewer.component.ts`, `purga-arranque.service.ts`, `cola-offline.service.ts`, `ngsw-config.json`, `scripts/comparar-tokens.mjs`, `scripts/verificar-ngsw.mjs`, `scripts/umbral-cobertura.mjs` | `evidence-viewer.component.spec.ts`, `purga-arranque.service.spec.ts`, `cola-offline.*.spec.ts`, `src/app/funcionalidades/captura/ingesta/*.spec.ts`; `scripts/verificar-ngsw.test.mjs`, `tokens.test.mjs`, `umbral-cobertura.test.mjs`; `e2e/produccion.spec.ts` |
| E10 | API de custodia desde la web: original solo para el administrador con motivo y `blob:` revocado; decisiones con firma y sello; ingesta con nombre estable, recibos persistidos y reintentos acotados; tipos generados; `src/index.html` sin `http://` | L08 a L10, L21, L22; DA-06, DA-20 a DA-22, DA-26, DA-30 | `compartido/clientes/api-custodia.*`, `servicios/evidencia-original.service.ts`, `backoffice/decision/*`, `captura/ingesta/ingesta-api.*`, `servicios/almacen-cola.ts` | `api-custodia.logica.spec.ts`, `api-custodia.cliente.spec.ts`, `evidencia-original.service.spec.ts`, `decision-api.adapter.spec.ts`, `decision-insert.adapter.spec.ts`, `ingesta-api.adapter.spec.ts`, `ingesta-api.logica.spec.ts`; `e2e/api-local.spec.ts` (API real en `:8000`) |
| E11 | Verificación con datos reales: tipos regenerados compilan; el ciudadano lee solo su vista, su cadena y su redactada; una decisión llega por Realtime a la sesión del autor; decisión de extremo a extremo sobre un expediente `en_revision`; gate de producción | L18, L22 | `tsconfig.spec.json`, `seguimiento/*`, `RealtimeService`, `decision.component.ts` | `tsc -p tsconfig.spec.json`; `e2e/seguimiento.spec.ts`, `e2e/realtime.spec.ts` y `e2e/decision-real.spec.ts` (requieren expedientes designados con `QX_E2E_REPORTE_EN_REVISION`), `e2e/produccion.spec.ts` |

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

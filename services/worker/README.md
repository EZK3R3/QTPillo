# services/worker — el proceso que ejecuta y persiste el análisis

**Estado**: worker PixelGuard productivo con configuración validada, RPCs, Storage auditado, runtime recuperable y tests deterministas. Gestor `uv`.

## Propósito

El runtime está en `src/qtpillo_worker/`: composición, orquestación PixelGuard, adaptadores RPC/Postgres y Storage, y proceso de arranque. `package = false` se conserva.

La frontera `adaptadores/fuentes/integridad.py` inspecciona bytes entregados
por una dependencia inyectada usando reglas locales para formato, tamaño y
dimensiones. Devuelve hechos serializables y conserva `real`/`simulado`; no
abre Storage, red ni procesos. El mismo inspector se usa para desarrollo y
producción. Los originales ausentes o ilegibles no producen un resultado válido.

NeuroCNT/clasificador, OCR, Plate Recognizer, NeuralMask, otros workers y
proveedores quedan fuera de este CA y no son dependencias del runtime PixelGuard.

Es el **adaptador entre la cola, PixelGuard, Storage y la base**. Toma un análisis pendiente, descarga las evidencias auditadas, llama a `packages/pixelguard` y persiste únicamente su resultado contractual.

## Operación productiva

Variables requeridas: `QTPILLO_WORKER_ID`, `QTPILLO_DATABASE_URL` y
`SUPABASE_URL`; `SUPABASE_SERVICE_ROLE_KEY` es obligatoria en producción y se
usa solo en Storage. `WORKER_CONCURRENCY` vale `1` por defecto (máximo `8`),
`WORKER_POLL_INTERVAL_S` vale `5`, `WORKER_HEARTBEAT_INTERVAL_S` vale `30` y
`WORKER_MAX_RUN_SECONDS` vale `540`. No se imprimen secretos al cargar la
configuración.

Arranque: `uv run --directory services/worker python -m qtpillo_worker`.
Readiness es falso hasta que las dependencias estén disponibles; una cola
vacía es saludable. SIGTERM/SIGINT detiene nuevas adquisiciones y deja la
corrida activa recuperable por `recuperar_analisis_colgados`.

Los errores temporales se delegan a `reintentar_analisis` (backoff 60/120/240,
máximo tres intentos). Un original inválido usa
`marcar_analisis_incompleto`; nunca se persiste un score parcial.

Para rollback, detener el proceso, conservar la base y Storage, corregir la
versión/configuración y arrancar nuevamente. Las fases confirmadas son
reutilizables; no se deben cambiar estados directamente desde Python.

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
| 8 | `public.completar_analisis(:analisis_id)` | El cierre ocurre solo después del score PixelGuard y las fases confirmadas |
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

## Fronteras excluidas

Este worker no registra ni espera subtrabajos NeuroCNT, clasificador, OCR,
Plate Recognizer o NeuralMask. Esos resultados pertenecen a otros workers/CAs.

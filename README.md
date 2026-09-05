# QTPillo — Foto-detección ciudadana potenciada con IA

Piloto para el **Reto 1 de Quipux (Retos de Innovación 2026)**: el ciudadano captura en vivo una infracción de tránsito desde una PWA;
el sistema la guarda con huella y cadena de custodia verificable, calcula un **score de autenticidad explicable**, clasifica la conducta con el
**código oficial del Manual de Infracciones (Res. 3027/2010)** y la deja lista para **validación humana obligatoria**; un **servidor MCP + OpenAPI 3.1**
la integra con Innti/SSDD/Dei. Entrega: **29 de septiembre de 2026**. Rúbrica: 40 % piloto · 30 % integración · 30 % innovación.

## Estado (2026-09-04)

El repositorio contiene el **modelo de datos completo, listo para instalar** en un proyecto Supabase (PostgreSQL 17), y la documentación
desde la que se construye el resto del sistema. Todavía **no hay código** de PWA, API, worker ni MCP: solo sus contratos y carpetas.

| Pieza | Estado |
|---|---|
| `supabase/migrations/` | **25 migraciones** (esquema, catálogos normativos, anti-fraude calibrado, custodia, RLS, Storage, colas, jobs, datos). Se aplican en orden sin errores e idempotentes en tres pasadas sobre un arnés PostgreSQL 17 local. **Pendiente la pasada real con `supabase db reset`** (requiere Docker). |
| `supabase/tests/` | **15 pruebas pgTAP**, una por lote, pendientes de ejecutar con `supabase test db`. |
| `supabase/seed.sql` | Datos de demostración (3 usuarios, 1 reporte); idempotente. Solo local. |
| `packages/contracts/schemas/` | **16 esquemas JSON** que respaldan los `CHECK` de la base (`pg_jsonschema`) y los payloads compartidos. |
| Inventario | 32 tablas · 10 vistas · 26 enums · 17 señales anti-fraude · 11 modelos · 5 claves de configuración. |
| Supabase remoto | Sin linkear: falta el `project_ref` del proyecto del reto. |

Lo que el arnés local **no** verificó (PostGIS, pgvector, `pg_jsonschema`, `pgmq`, `pg_cron`, `pg_net`, pgTAP) está enumerado en
[`docs/INSTALACION-MODELO-DATOS.md`](docs/INSTALACION-MODELO-DATOS.md) §6, junto con el orden exacto para hacerlo.

## Por dónde empezar

| Si quieres… | Lee |
|---|---|
| Saber qué hay, qué falta, quién hace qué y cómo retomar | [`docs/HANDOVER.md`](docs/HANDOVER.md) (documento vivo; bitácora al final) |
| Instalar el modelo de datos, local o remoto, paso a paso | [`docs/INSTALACION-MODELO-DATOS.md`](docs/INSTALACION-MODELO-DATOS.md) |
| Entender cada tabla, columna, política y decisión de diseño | [`docs/arquitectura/modelo-datos.md`](docs/arquitectura/modelo-datos.md) (documento maestro, v3d; §15 es el delta anti-fraude) |
| Construir la detección: frentes, 17 señales, pesos, vetos, calibración | [`docs/arquitectura/sistema-antifraude.md`](docs/arquitectura/sistema-antifraude.md) |
| Saber qué escribe el detector en la base, en qué orden y qué tiene prohibido | [`docs/arquitectura/contrato-motor-antifraude.md`](docs/arquitectura/contrato-motor-antifraude.md) |
| Diseñar pantallas con la marca Quipux (tokens, contraste, componentes) | [`docs/arquitectura/diseno-marca.md`](docs/arquitectura/diseno-marca.md) · fuente: [`docs/Guia_Marca_Quipux.md`](docs/Guia_Marca_Quipux.md) |
| Conocer el alcance del reto y el plan | [`RoadmapReto1.md`](RoadmapReto1.md) · `LineamientosTecnicos.pdf` |
| Ver los artefactos del ciclo de especificación (explore, spec, tareas) | `docs/sdd/reto1-modelo-datos/` |

## Flujo (roadmap §5)

```
[PWA captura en vivo] --(TLS 1.2+)--> [FastAPI /v1/reportes]
   |  EXIF/GPS + hash cliente (WebCrypto) + consentimiento (Ley 1581/2012)
   v
[WRITE-FIRST: original -> bucket write-once (INSERT-only) + SHA-256 + OpenTimestamps]  (una sola transacción + pgmq.send)
   v
[Cola durable pgmq] --> [Worker de inferencia CPU/ONNX]
   1) EXIF/GPS + coherencia (Open-Meteo, sol/astral, Overpass OSM)
   2) pHash + DINOv2/pgvector (duplicados y near-duplicates)
   3) Recaptura de pantalla (FFT/moiré)
   4) Detector IA-generada (SigLIP2/DINOv2)          -> señal
   5) Splicing (TruFor/CAT-Net), condicional          -> señal + mapa forense
   6) EgoBlur: blur de rostros/placas de terceros
   7) OCR placa objetivo (fast-alpr) -> RUNT opcional
   8) Motor de reglas pico y placa (C.14) + VLM (Claude Haiku 4.5) -> JSON {codigo Res.3027, evidencia, confianza}
   v
[SCORE compuesto explicable 0-100: 17 señales, pesos de dos niveles, vetos, calibración]
   v
[Expediente + hash-chain append-only + audit log + Langfuse (model_id, prompt_version)]
   v
[Backoffice: validación humana obligatoria -> aprobar/rechazar]
   v
[Servidor MCP + OpenAPI 3.1 para Innti]   [/verificar público con QR]
```

## Estructura del monorepo

| Carpeta | Qué contiene |
|---|---|
| `apps/web/` | PWA de captura + backoffice de validación + vista pública de verificación (una app, route groups). Solo contrato por ahora. |
| `services/api/` | FastAPI: ingesta write-first, custodia, decisiones, verificación pública, espejo REST de integración. Solo contrato. |
| `services/worker/` | Consumidor pgmq: pipeline anti-fraude, redacción, OCR, VLM, score (ONNX en CPU). Solo contrato. |
| `services/mcp/` | Servidor MCP (FastMCP) para Innti: consultar/listar/aprobar/rechazar/verificar/estadísticas. Solo contrato. |
| `packages/contracts/` | JSON Schema (16, ya escritos) + OpenAPI 3.1 + tipos generados (TS y Pydantic): fuente de verdad de los contratos. |
| `supabase/` | `config.toml` (PG17), `migrations/` (25 archivos, historial versionado), `seed.sql` (solo demo), `tests/` (15 pgTAP). |
| `docs/` | `HANDOVER.md`, `INSTALACION-MODELO-DATOS.md`, `arquitectura/` (4 documentos normativos), `Guia_Marca_Quipux.md`, `sdd/` (artefactos del ciclo), `diagramas/`. |
| `datasets/` | Manifiestos y ground truth (CSV); los binarios quedan fuera de git. |
| `infra/` | docker-compose, Dockerfile por servicio, CI y despliegue (pendiente). |

## Cómo correr (local)

```bash
pnpm install                      # workspace JS
supabase start                    # Supabase local (Docker): Postgres 17, Auth, Storage, Realtime
pnpm db:reset                     # aplica las 25 migraciones + seed demo desde cero
pnpm db:test                      # pruebas pgTAP (supabase test db)
pnpm db:types                     # tipos TS de la BD -> packages/contracts/generated/database.types.ts
uv sync                           # workspace Python (services/*), cuando exista código
```

El detalle, las comprobaciones esperadas tras cada paso y la solución a los fallos conocidos están en
[`docs/INSTALACION-MODELO-DATOS.md`](docs/INSTALACION-MODELO-DATOS.md).

## Reglas del repositorio

1. **Nunca se edita una migración ya aplicada**; los cambios van en migraciones correctivas nuevas (`pnpm db:new <NN>_<tema>`).
2. **`supabase db push` lo ejecuta una sola persona**, con el proyecto linkeado y tras `pnpm db:push:dry`. Nada de DDL/DML por el SQL Editor del dashboard.
3. Los catálogos normativos (infracciones, señales, modelos, configuraciones) son **migraciones de datos idempotentes**; `seed.sql` es solo demostración.
4. Secretos únicamente en el Vault de Supabase y en `.env` local (`.env.example` es la plantilla). `service_role` solo en la ruta de retención del worker.
5. Los esquemas de `packages/contracts/schemas/` son los mismos que valida la base: cambiar uno exige migración correctiva.
6. Convenciones SQL: snake_case en español sin tildes, `uuid` con `gen_random_uuid()`, `timestamptz`, enums nativos, RLS en toda tabla, funciones con `set search_path = ''`.

## Licencias de modelos y componentes

Solo componentes con licencia permisiva: EgoBlur Gen2 (Apache-2.0), RF-DETR / D-FINE (Apache-2.0), fast-alpr + fast-plate-ocr (MIT),
detectores de IA-generada con licencia Apache-2.0 verificada, `python-opentimestamps` (LGPL3, enlazado dinámico), Open-Meteo / Overpass / Nominatim
(datos abiertos; atribución). **No se usa Ultralytics YOLO (AGPL-3.0)** ni APIs comerciales de detección; la base lo impide con un `CHECK` sobre la
licencia del modelo. Datasets públicos reutilizados: CC BY 4.0 (Roboflow Universe) con atribución en `datasets/manifiestos/`.

## Normativa de referencia

Res. 3027/2010 (códigos C.02, C.03, C.14, C.24 lit. e, B.03) · Ley 769/2002 art. 129 §2 · Ley 1843/2017 · Sentencias C-038/2020 y C-321/2022 ·
Ley 527/1999 · Ley 1581/2012 · SMLDV 2026 (Decreto 1469/2025, Decreto 0159/2026).

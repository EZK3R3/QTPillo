# QTPillo — Foto-detección ciudadana potenciada con IA

Piloto para el **Reto 1 de Quipux (Retos de Innovación 2026)**: el ciudadano captura en vivo una infracción de tránsito desde una PWA; el sistema la guarda con huella y cadena de custodia verificable, calcula un **score de autenticidad explicable**, clasifica la conducta con el **código oficial del Manual de Infracciones (Res. 3027/2010)** y la deja lista para **validación humana obligatoria**; un **servidor MCP + OpenAPI 3.1** la integra con Innti/SSDD/Dei. Entrega: **29 de septiembre de 2026**. Rúbrica: 40 % piloto · 30 % integración · 30 % innovación.

## Por dónde empezar

| si quieres… | lee |
|---|---|
| Iniciar una tarea con agentes, conocer reglas y gates | [`docs/desarrollo.md`](docs/desarrollo.md) |
| Ubicar los archivos y carpetas donde implementar cada componente | [`docs/arquitectura/estructura-componentes.md`](docs/arquitectura/estructura-componentes.md) |
| Entender qué exige el reto y cómo se cubre cada lineamiento | [`docs/requisitos.md`](docs/requisitos.md) |
| Saber cómo está organizado el sistema, qué hace cada módulo, qué escribe y qué tiene prohibido | [`docs/arquitectura/arquitectura.md`](docs/arquitectura/arquitectura.md) |
| Entender cada tabla, columna, trigger, política y decisión del modelo de datos | [`docs/arquitectura/modelo-datos.md`](docs/arquitectura/modelo-datos.md) |
| Construir la detección: 7 frentes, 17 señales, score, vetos, agregación, calibración | [`docs/arquitectura/sistema-antifraude.md`](docs/arquitectura/sistema-antifraude.md) |
| Instalar el modelo de datos (Docker, arnés sin Docker o remoto) | [`docs/instalacion.md`](docs/instalacion.md) |
| Diseñar pantallas con la marca Quipux | [`docs/arquitectura/diseno-marca.md`](docs/arquitectura/diseno-marca.md) |
| Saber en qué estado está el proyecto, quién hace qué y cómo retomar | [`docs/HANDOVER.md`](docs/HANDOVER.md) |
| Ver la forma de cada dato que cruza una frontera entre módulos | [`packages/contracts/README.md`](packages/contracts/README.md) |

## Estado

El repositorio contiene el **modelo de datos canónico** (31 migraciones, 22 pruebas pgTAP, 28 contratos JSON) y la **arquitectura de módulos** con el contrato de cada uno. Todavía no hay código de aplicación: cada módulo tiene su carpeta, su `pyproject.toml`/README de contrato y su agente dueño; el orden de construcción está en `arquitectura.md` §10.

| pieza | estado |
|---|---|
| `supabase/migrations/` | 31 migraciones: esquemas `public` (expediente, custodia, catálogos, cola) y `antifraude` (motor). Aplicadas al proyecto real de desarrollo; el lote 31 cierra permisos heredados de funciones. Evidencia en `docs/VERIFICACION-SUPABASE-2026-09-10.md` |
| `supabase/tests/` | 22 pruebas pgTAP (una por tema): regresiones de dominio, permisos y contratos; resultados actuales en `docs/HANDOVER.md`; gate real con `supabase test db` |
| `packages/contracts/schemas/` | 28 esquemas JSON compartidos por PWA, API, worker, MCP y Postgres |
| Inventario | 49 tablas · 36 enums · 10 vistas · 189 políticas RLS · 4 jobs · 17 señales · 11 modelos · 1 perfil de ejecución |
| Supabase remoto | Sin linkear: falta el `project_ref` del proyecto del reto |

La especificación de [NeuroCNT](docs/arquitectura/neurocnt.md) concentra los contratos y decisiones para implementar la nueva clasificación. Las fuentes normativas se habilitan tras verificación; no hay fuentes ficticias activas.

## Flujo

```
[PWA captura en vivo] --> originales a Storage (bucket INSERT-only, JWT del usuario)
   |  reporte_id generado en el cliente · SHA-256 WebCrypto · consentimiento (Ley 1581/2012)
   v
[API POST /v1/reportes] -> crear_reporte(): UNA transacción = reportes + evidencias + analisis pendiente + custodia
   v
[Cola = tabla analisis, SKIP LOCKED] --> [Worker]
   |  perfil_por_id(perfil_ejecucion_id) (pipeline, pesos, umbrales, bandas, agregación, modelos)
   |  PixelGuard (packages/pixelguard): 17 señales x evidencia, score por foto, vetos, agregación «mínimo con consenso»
   |  NeuroCNT (packages/clasificador): imágenes redactadas → hechos → fuentes normativas → candidatas sustentadas
   v
[antifraude.senales_antifraude / scores_evidencia / scores] -- triggers verifican coherencia; la base mueve el reporte
   v
[Backoffice: validación humana obligatoria -> aprobar / rechazar / devolver / duplicado]
   v
[Servidor MCP + OpenAPI 3.1 para Innti]      [/verificar/{expediente} público con QR]
```

## Estructura del monorepo

| carpeta | qué contiene | dueño |
|---|---|---|
| `apps/web/` | PWA de captura + backoffice + verificación pública | `QTPILLO-WEB-EXPERT` |
| `services/api/` | FastAPI: ingesta write-first, custodia, decisiones, verificación, espejo REST | `QTPILLO-API-EXPERT` |
| `services/worker/` | Toma la cola, orquesta PixelGuard y el clasificador, persiste en `antifraude` | `QTPILLO-PIPELINE-EXPERT` |
| `services/mcp/` | Servidor MCP (FastMCP) para Innti | `QTPILLO-INTEGRACION-EXPERT` |
| `packages/pixelguard/` | Motor anti-fraude puro (sin base de datos) | `QTPILLO-PIPELINE-EXPERT` |
| `packages/clasificador/` | NeuroCNT: hechos y candidatas CNT sustentadas (sin base de datos) | `QTPILLO-PIPELINE-EXPERT` |
| `packages/dominio/` | Casos de uso compartidos por API y MCP | `QTPILLO-API-EXPERT` |
| `packages/contracts/` | JSON Schema + OpenAPI + tipos generados | `QTPILLO-API-EXPERT` |
| `supabase/` | `config.toml`, 31 migraciones, `seed.sql` (demo), 22 pruebas pgTAP | `QTPILLO-SUPABASE-EXPERT` |
| `infra/pg-harness/` | Arnés para migraciones y pruebas sobre PostgreSQL 17 sin Docker | — |
| `datasets/` | Manifiestos y verdad de referencia (binarios fuera de git) | — |
| `docs/` | Requisitos, arquitectura, modelo de datos, anti-fraude, marca, instalación, HANDOVER | — |

## Cómo correr

```bash
pnpm install                                # workspace JS
supabase start && pnpm db:reset             # Supabase local (Docker): 31 migraciones + seed
pnpm db:test                                # pgTAP
pnpm db:types                               # tipos TS (public + antifraude)
PGPASSWORD=<pwd> pnpm db:harness:test       # sin Docker: arnés sobre el PostgreSQL 17 local
python -m uv sync --frozen --all-packages --all-extras  # workspace Python reproducible
pnpm verify                                 # documentación, contratos y regresiones del gate
```

## Reglas del repositorio

1. **Nunca se edita una migración ya aplicada**; los cambios van en migraciones correctivas nuevas.
2. **`supabase db push` lo ejecuta una sola persona**, con el proyecto linkeado y tras `pnpm db:push:dry`. Nada de DDL/DML por el SQL Editor.
3. Los catálogos normativos y el perfil de ejecución son **migraciones de datos idempotentes**; `seed.sql` es solo demostración.
4. Secretos únicamente en el Vault de Supabase y en `.env` local; `service_role` solo en el worker para Storage y retención.
5. Los esquemas de `packages/contracts/schemas/` son los mismos que valida la base: cambiar uno exige migración correctiva.
6. **Nada cableado**: pesos, umbrales, orden de etapas y modelos vienen de `antifraude.perfil_por_id(perfil_ejecucion_id)`.
7. **Los documentos normativos describen el estado vigente**; la bitácora de sesiones vive únicamente en HANDOVER. Las versiones de payloads son contratos de compatibilidad.
8. Convenciones SQL: snake_case en español sin tildes, `uuid` con `gen_random_uuid()`, `timestamptz`, enums nativos, RLS en toda tabla, funciones con `set search_path = ''`.

## Licencias de modelos y componentes

Solo componentes con licencia permisiva: EgoBlur Gen2 (Apache-2.0), RF-DETR / D-FINE (Apache-2.0), fast-alpr + fast-plate-ocr (MIT), detectores de IA-generada con licencia verificada, `python-opentimestamps` (LGPL3, enlazado dinámico), Open-Meteo / Overpass / Nominatim (datos abiertos; atribución). **No se usa Ultralytics YOLO (AGPL-3.0)** ni APIs comerciales de detección; la base lo impide con un `CHECK` sobre la licencia del modelo. Datasets públicos reutilizados: CC BY 4.0 (Roboflow Universe) con atribución en `datasets/manifiestos/`.

## Normativa de referencia

Res. 3027/2010 (códigos C.02, C.03, C.14, C.24 lit. e, B.03) · Ley 769/2002 art. 129 §2 · Ley 1843/2017 · Sentencias C-038/2020 y C-321/2022 · Ley 527/1999 · Ley 1581/2012 · SMLDV 2026 (Decreto 1469/2025, Decreto 0159/2026).

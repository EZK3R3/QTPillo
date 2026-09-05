# packages/contracts — contratos compartidos (OpenAPI 3.1 + JSON Schema + tipos generados)

**Estado**: `schemas/` tiene los **16 esquemas JSON** que respaldan los CHECK `pg_jsonschema` del modelo de datos (son *los mismos archivos*: si un esquema cambia, falla la base y no solo la aplicación). `openapi/`, `examples/` y `generated/` llegan con los changes de API/worker/MCP (skill `contratos-openapi-jsonschema`).

```
packages/contracts/
  openapi/        qtpillo-api.yaml (exportado por FastAPI y comparado en CI); qtpillo-integracion.yaml (espejo REST del MCP)
  schemas/        JSON Schema (draft 2020-12), 16 archivos: pesos_senales.v2, umbrales_senales.v1, umbrales_score.v1,
                  pipeline.v1, limites_captura.v1, score_card.v2, senal_detalle.v1, senal_condicion.v1, calibracion_curva.v1,
                  modelo_parametros.v1, detecciones.v1, vlm_salida.v1, motor_reglas.v1, runt_snapshot.v1, exif_saneado.v1,
                  custodia_payload.v1. Fuente de verdad de los payloads compartidos; el detalle de cada uno en
                  docs/arquitectura/sistema-antifraude.md §9 y modelo-datos.md §11.8 / §15.9.
  examples/       ejemplos válidos e inválidos por esquema (se validan en CI; sirven de mocks para SSDD/Dei)
  generated/      database.types.ts (pnpm db:types), ts/ (json-schema-to-typescript), py/ (datamodel-code-generator → Pydantic v2)
  CHANGELOG.md    cambios de contrato con versión semántica
```

Reglas: contract-first (el esquema cambia antes que el código); cambios *breaking* = versión mayor y esquema nuevo;
el mismo JSON Schema se usa en Postgres vía `pg_jsonschema` para validar los JSONB (`clasificaciones.detalle`,
`evidencias.detecciones`); API y MCP importan los mismos modelos Pydantic. Cuando este paquete tenga `pyproject.toml`,
añadirlo a `[tool.uv.workspace] members` en la raíz.

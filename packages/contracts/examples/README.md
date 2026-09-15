# Ejemplos contractuales

Payloads sintéticos por esquema, con el envoltorio `{ "$schema", "description", "value" }`: `<esquema>.valido.json` debe ser aceptado por `schemas/<esquema>.json` y `<esquema>.invalido.json` debe ser rechazado por al menos dos motivos, enumerados en su `description`. `test_contracts.py` (parte de `pnpm verify`) los valida a todos; sirven de fixtures para QA y de mocks para SSDD/Dei. Ningún ejemplo contiene datos personales.

| Esquema | Válido | Inválido |
|---|---|---|
| `regiones_redactadas.v1` | `regiones_redactadas.v1.valid.json` | `regiones_redactadas.v1.invalid.json` |
| `ingesta_reporte.v1` | `ingesta_reporte.v1.valido.json` | `ingesta_reporte.v1.invalido.json` |

# packages/contracts — CHANGELOG

Historial de cambios de contrato con versión semántica (contract-first:
el esquema cambia antes que el código; breaking = versión mayor + archivo nuevo).

## [Unreleased]

### Added

- `schemas/regiones_redactadas.v1.json` (nuevo, CA-neuralmask-contrato-persistencia-y-privacidad):
  `regiones_redactadas = [{tipo: rostro|placa, bbox: [x,y,w,h] 0..1}]`, max 64,
  `additionalProperties: false`, sin contenido oculto. Mismo JSON en PG
  (`pg_jsonschema`, constraint `evidencias_regiones_esquema` en
  `20260909000100_neuralmask_contrato_persistencia.sql`) y en app.
  Examples: `examples/regiones_redactadas.v1.valid.json` (2 rostros + 1 placa)
  y `examples/regiones_redactadas.v1.invalid.json` (tipo `cabeza`, bbox fuera
  de rango, clave `contenido` prohibida).

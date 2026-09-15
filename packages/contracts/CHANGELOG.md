# packages/contracts — CHANGELOG

Historial de cambios de contrato con versión semántica (contract-first:
el esquema cambia antes que el código; breaking = versión mayor + archivo nuevo).

## [Unreleased]

### Added

- `schemas/ingesta_reporte.v1.json` (nuevo, CA-reto1-web-pwa): frontera PWA → ingesta
  write-first. Claves uno a uno con los argumentos `p_*` de `public.crear_reporte()`
  (`reporte_id`, `ubicacion {lat,lon}`, `precision_gps_m`, `capturado_en`, `tap {x,y}`,
  `tipo_vehiculo`, `descripcion` ≤ 500, `aviso_legal_id`, `consentimiento_hash` hex64,
  `cliente_version` ≤ 40, `origen_captura`, `fingerprint_dispositivo` hex 16..64,
  `reporte_externo_id` 1..80, `evidencias[1..3]` con `ruta_storage`, `mime`, `tamano_bytes`,
  `ancho_px`, `alto_px`, `hash_cliente`, `orden`); excluye `sha256_servidor`. Sin CHECK SQL
  (no respalda columna): lo validan el tipo TS generado y el Pydantic de la API.
  Examples: `examples/ingesta_reporte.v1.valido.json` (live, 2 originales) y
  `examples/ingesta_reporte.v1.invalido.json` (lat 95, hash corto, `origen_captura`
  fuera del enum, clave `placa` prohibida, evidencia con mime/tamaño/ruta/orden inválidos).
- `scripts/generar_ts.mjs` + script raíz `pnpm contracts:ts` (json-schema-to-typescript 16.0.0,
  MIT): genera `generated/ts/<esquema>.ts` de forma determinista; publica `IngestaReporteV1`.
- `test_contracts.py` valida cada `examples/*.{valido,valid}.json` y exige ≥ 2 errores en
  cada `examples/*.{invalido,invalid}.json` (cubre también `regiones_redactadas.v1`).

- `schemas/regiones_redactadas.v1.json` (nuevo, CA-neuralmask-contrato-persistencia-y-privacidad):
  `regiones_redactadas = [{tipo: rostro|placa, bbox: [x,y,w,h] 0..1}]`, max 64,
  `additionalProperties: false`, sin contenido oculto. Mismo JSON en PG
  (`pg_jsonschema`, constraint `evidencias_regiones_esquema` en
  `20260909000100_neuralmask_contrato_persistencia.sql`) y en app.
  Examples: `examples/regiones_redactadas.v1.valid.json` (2 rostros + 1 placa)
  y `examples/regiones_redactadas.v1.invalid.json` (tipo `cabeza`, bbox fuera
  de rango, clave `contenido` prohibida).

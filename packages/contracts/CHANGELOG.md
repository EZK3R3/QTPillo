# packages/contracts — CHANGELOG

Historial de cambios de contrato con versión semántica (contract-first:
el esquema cambia antes que el código; breaking = versión mayor + archivo nuevo).

## [Unreleased]

### Added

- `schemas/evaluacion_corrida.v1.json` (CA-reto1-backoffice-base, DA-09): corrida de evaluación
  de las métricas del reto con procedencia (`perfil_ejecucion_id`, `prompt_version`,
  `dataset {version, hash, particion, semilla}`, `origen_dato`, `herramienta {nombre, version, commit}`,
  `mvp`, `estado`) y `resultados` por familia (`fraude` ≤ 5 por categoría con vp/fp/fn/vn y P/R/F1,
  `clasificacion` ≤ 64 por código, `ocr`, `latencias` ≤ 17 por etapa o total, `integridad`,
  `guardrails`, `cobertura`); métricas 0..1 o null si no son calculables; conteos 0..1e8 y latencias
  0..86 400 000 ms. CHECK `evaluaciones_corridas_payload_esquema` (migración 44).
- `schemas/limites_ingesta.v1.json` (DA-08): `{version 1, ventana_minutos 1..1440, max_por_autor 1..1000,
  max_por_dispositivo 1..1000}`. CHECK `config_limites_ingesta_esquema`.
- `schemas/mapa_calor.v1.json` (DA-13): `{version 1, k_minimo 1..100}`; la base aplica `greatest(5, k_minimo)`.
  CHECK `config_mapa_calor_esquema`.
- `schemas/metas_reto.v1.json` (DA-11): `{version 1, metas[1..64]}` con `familia`, `metrica` (de su familia),
  `dimension_tipo`, `dimension_valor` 1..40, `objetivo` ≥ 0 (≤ 1 salvo `p50_ms`/`p95_ms`), `sentido`, `fuente`
  ≤ 200 o null. La combinación familia·métrica·dimensión única la comprueba
  `backoffice_contracts.metas_duplicadas`. CHECK `config_metas_reto_esquema`.
- `backoffice_contracts.py`: genera `supabase/migrations/20260915000900_44_contratos_backoffice.sql` y
  `supabase/tests/32_contratos_backoffice.sql` (paridad exacta, rechazo de `null`, aceptación del ejemplo
  válido y rechazo del inválido en pg_jsonschema real); `incoherencias_evaluacion` fija la aritmética que
  valida `registrar_evaluacion_corrida()` (tolerancia 0,0005). `test_backoffice_contracts.py` en `pnpm verify`.
- Ejemplos `.valido`/`.invalido` de `evaluacion_corrida.v1`, `limites_ingesta.v1`, `mapa_calor.v1`,
  `metas_reto.v1` y `detecciones.v1`.
- `supabase/migrations/20260915000900_44_contratos_backoffice.sql` y `supabase/tests/32_contratos_backoffice.sql`
  generados con `backoffice_contracts.py --write`; `test_migracion_44_y_prueba_32_generadas_sin_deriva` vigila la deriva.
- Tipos TS publicados en `generated/ts/`: `DeteccionesV1`, `EvaluacionCorridaV1`, `LimitesIngestaV1`, `MapaCalorV1`
  y `MetasRetoV1` (`PUBLICADOS` de `scripts/generar_ts.mjs`).
- `congelados/lote26/detecciones.v1.json`: copia byte a byte (sha256 `b5c1779c…`) del esquema con el que
  se generó la migración 26; `check_contracts.CONGELADOS` la usa para reproducir esa migración.

### Changed

- `schemas/detecciones.v1.json` (DA-33, DA-37; aclaración compatible, misma versión): `bbox = [x, y, ancho, alto]`
  desde la esquina superior izquierda, normalizado en [0, 1], con `items` de un solo esquema (`number` 0..1) y
  `minItems`/`maxItems` 4. Acepta exactamente el mismo conjunto que la forma con `prefixItems` + `items: false`
  que instaló la migración 44 (lo prueba `test_pg_jsonschema_contracts.py` con validadores 2020-12 y draft-7).
  Su CHECK lo reemplaza la migración 46; la copia con la que se generó la 44 queda en `congelados/lote44/`.
- `schemas/neurocnt_hechos_visuales.v1.json` (DA-37; aclaración compatible, misma versión): `soportes[].bbox`
  con `items` de un solo esquema (`number` 0..1) y `minItems`/`maxItems` 4. `ancho > 0` y `alto > 0`, que un
  único `items` no expresa, los aplica el CHECK SQL `neurocnt_visual_salida_bbox_positiva` (jsonpath) de la
  migración 46, así que el conjunto que acepta la base no cambia. La copia de la migración 29 queda en
  `congelados/lote29/`.
- `pg_jsonschema_contracts.py` (nuevo): genera `supabase/migrations/20260915001100_46_contratos_compatibles_pg_jsonschema.sql`
  (los dos CHECK de esquema y el CHECK posicional, idempotentes) y `supabase/tests/33_contratos_compatibles_pg_jsonschema.sql`
  (paridad exacta, rechazo de `null`, ejemplo válido e inválido en pg_jsonschema real y casos jsonpath que corren también
  en el arnés). `bbox_sin_area` es el espejo Python del jsonpath y lo aplica `--validate-export`.
- `check_contracts.py`: lint `incompatibilidades_pg_jsonschema` (DA-37). `--check` falla si el esquema vigente de
  un CHECK usa `prefixItems`, `items` booleano o en array, `additionalItems`, `unevaluatedItems`,
  `unevaluatedProperties`, `dependentRequired`, `dependentSchemas`, `minContains`, `maxContains`, `$ref` sin
  inlinar, `$anchor`, `$dynamicRef`, `$dynamicAnchor`, `$recursiveRef` o `$recursiveAnchor`; admite `const`,
  `if`/`then`/`else` y un `$defs` sin referencias. `mapped_schema` recibe el mapa de copias congeladas de cada generador.
- `neurocnt_contracts.py` y `backoffice_contracts.py`: `CONGELADOS` propios (lotes 29 y 44). Las migraciones 29 y 44
  se reproducen byte a byte y las pruebas 20 y 32 omiten la restricción que reemplaza la migración 46.
- `scripts/generar_ts.mjs`: compila el esquema tal cual, sin normalizar `prefixItems`; ningún esquema publicado lo
  usa y `DeteccionesV1.bbox` sigue siendo `number[]`.
- Ejemplos `neurocnt_hechos_visuales.v1.valido.json` y `neurocnt_hechos_visuales.v1.invalido.json`.
- `check_contracts.py`: la prueba 18 omite `evidencias_detecciones_esquema` (la cubre la 32) y `--write`
  solo regenera la prueba 18; la migración 26 no cambia. Las vinculaciones de backoffice entran en
  `--export-query`/`--validate-export` cuando existen la migración 44 y la prueba 32.
- Ejemplos con sufijos solo en español: `regiones_redactadas.v1.valid|invalid.json` →
  `regiones_redactadas.v1.valido|invalido.json`; `test_contracts.py` exige pares `.valido`/`.invalido`.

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

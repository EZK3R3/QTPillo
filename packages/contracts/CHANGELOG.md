# packages/contracts — CHANGELOG

Historial de cambios de contrato con versión semántica (contract-first:
el esquema cambia antes que el código; breaking = versión mayor + archivo nuevo).

## [Unreleased]

### Added

- `resumen_territorial.v1` (lote 151, DA-97): lectura estratégica del alcance del mapa territorial, salida de `resumen_territorial_reportes()` con pareja de ejemplos (`.valido` con el mismo corte que `mapa_territorial.v1.valido`; `.invalido` por cuatro motivos), coherencia y cruce con el agregado en `mapa_territorial_contracts.py`, tipo TS publicado y modelo Pydantic (`PUBLICADOS_PY`, 37).

### Changed

- `mapa_territorial.v1` y `detalle_territorial.v1`: `k_minimo` pasa a admitir 1..100; las funciones aplican k = 1, cifras exactas (DA-97). Ampliación compatible de v1: la forma `{n, suprimido}` y las reglas de supresión para cualquier k no cambian.

- `ficha_integrada.v1` (DA-96): ficha RUNT y SIMIT del vehículo objetivo para el personal, salida de
  `GET /v1/reportes/{reporte_id}/ficha-integrada` (`obtenerFichaIntegrada`). Modelo Pydantic publicado (`PUBLICADOS_PY`)
  42) y operación en `openapi/qtpillo-api.yaml`; la placa se define en `$defs/placa_ficha` para que su componente
  (`PlacaFicha`) no choque con el `Placa` de `expediente_integracion.v1`, que `qtpillo-integracion.yaml` conserva.
- `ingesta_clip.v1`: campo opcional `excluir_fotos_entrenamiento` (booleano; ausente = fotos y fotogramas incluidos), ampliacion compatible de v1 con el precedente de `ingesta_reporte.v1`; la API lo pasa a `crear_reporte_clip()` como `p_excluir_fotos_entrenamiento` solo cuando es true (DA-94, lote 143). Pydantic, TS y `qtpillo-api.yaml` regenerados.
- Diez contratos del change `reto1-expediente-validador` (DA-89 a DA-95), con pareja de ejemplos `.valido`/`.invalido`
  (el inválido falla por dos motivos o más), lint `pg_jsonschema` limpio y semánticas 2020-12 y draft-7 iguales. Tipos TS
  publicados (`PUBLICADOS`, 45) y modelos Pydantic (`PUBLICADOS_PY`, 36). Las ramas de `allOf` llevan `$comment`, no
  `description`, para que el tipo TS no se abra con un índice `[k: string]`:
  - `retroalimentacion_solicitud.v1` (lote 140, copia literal en `registrar_retroalimentacion`), con la matriz campo ×
    objetivo × veredicto × valor de la spec en `allOf` de `if`/`then`; no admite lo que copia el servidor.
  - `retroalimentacion_expediente.v1` (lectura del equipo sin identificar a la persona, única con la placa corregida) y
    `metricas_retroalimentacion.v1` (lote 141, campo × fuente con los pares de la spec, cobertura, descartes y acuerdo).
  - `casos_parecidos.v1` (lote 142): niveles 1 a 3 con la firma recortada, `k ≥ 5`, supresión sin cifras.
  - `neurocnt_solicitud_evaluacion_normativa.v3` (v2 + `casos_referencia`, dato no confiable con `$ref` a
    `casos_parecidos.v1`), `neurocnt_casos_referencia.v1` (interruptor `{schema_version, habilitado, max_casos}`) y
    `metricas_concordancia_evaluador.v1` (concordancia por `prompt_version`), del lote 145.
  - `caso_entrenamiento.v1` y `manifiesto_entrenamiento.v1` (lote 144, objetos de R2): nivel completo con
    `fotos/v1/<seudonimo>/<orden>.jpg` y `placa`; nivel reducido sin esas claves ni una placa corregida.
  - `preferencia_entrenamiento.v1` (lote 143): la exclusión de las fotos vista por el autor.
  Pruebas: `test_retroalimentacion_esquemas.py`, `test_casos_parecidos_esquema.py`, `test_neurocnt_v3_esquemas.py` y
  `test_entrenamiento_esquemas.py`. `literales_expediente_contracts.py --check` (con `test_literales_expediente_esquemas.py`)
  exige que las copias literales de las migraciones y pgTAP 140–145 sean el esquema expandido vigente.
- `openapi/qtpillo-api.yaml`: `recibirClip` declara 429 `limite_clips` (clips por sesión o por dirección, con
  `Retry-After`; cupo propio, distinto del de originales) y 503 `autenticacion_no_disponible` (change
  `reto1-seguridad-escalabilidad`); ningún JSON Schema cambia.
- Avisos salientes en `openapi/qtpillo-api.yaml` y `openapi/qtpillo-integracion.yaml` (change
  `reto1-seguridad-escalabilidad`); ningún JSON Schema cambia. Las ocho operaciones de avisos declaran 429
  `limite_llamadas` con `Retry-After` (rechazos de api key por dirección y, al enviar o reintentar, envíos manuales
  por validador); `enviarAvisoSaliente` y `reintentarAvisoSaliente` declaran 409 `reporte_purgado` (el aviso de un
  reporte purgado no se reenvía) y 409 `aviso_ocupado` (otro proceso tiene reclamado el aviso, o ya se envió o se purgó; en el envío
  masivo ese aviso sale con `motivo: aviso_ocupado` sin enviarse) y 503 `destino_ocupado` con `Retry-After` (el cupo de
  entregas salientes del proceso estaba lleno y nada salió; no se registra intervención, y en el masivo el aviso sale con
  `motivo: destino_ocupado`); el 403 nombra `scope_insuficiente` (consultar exige `expedientes:leer`; enviar,
  reintentar y el masivo, `expedientes:decidir`) y el cuerpo del envío masivo limita `aviso_ids` a 50
  (`maxItems`). Toda respuesta de estas rutas, también las de error, lleva `Cache-Control: no-store`.
- Códigos y cabeceras de la API (change `reto1-seguridad-escalabilidad`); `problema.v1` no cambia (su `code` es
  abierto) y ningún JSON Schema cambia. `openapi/qtpillo-api.yaml` declara 429 `limite_originales` en
  `recibirOriginal`, 429 `limite_verificacion` en `verificarExpediente`, 409 `evidencia_no_subida` en `crearReporte` y
  503 `autenticacion_no_disponible` (JWKS del proyecto sin respuesta, con `Retry-After`) en las cuatro rutas con JWT
  obligatorio; `openapi/qtpillo-integracion.yaml` declara 429 `limite_llamadas` con `Retry-After` en todas sus
  operaciones con api key, también las de avisos salientes (la dirección acumuló credenciales rechazadas; se responde
  antes de autenticar). Las descripciones de los dos documentos nombran las cabeceras que lleva toda respuesta:
  `Strict-Transport-Security`,
  `X-Content-Type-Options: nosniff`, `Referrer-Policy: no-referrer`, `X-Frame-Options: DENY` y
  `Content-Security-Policy: default-src 'none'; frame-ancestors 'none'`.
- `oauth_transaccion.v1` (change `reto1-seguridad-escalabilidad`, DA-85): respuesta de `GET
  /oauth/transaccion/{transaccion}` del servidor MCP, la que la web muestra en `/autorizar-mcp` antes de conectar una
  cuenta con OpenCode. Objeto cerrado `{valido, expira_en, cliente_nombre, redirect_host, redirect_loopback}`:
  `cliente_nombre` es el nombre declarado por el cliente OAuth (no verificado; patrón del registro, ≤ 120, o `null`) y
  `redirect_host` el host de retorno sin esquema, puerto ni ruta (o `null` si la redirección ya no se admite). Sin
  `client_id`, `state`, challenge, URL completa ni datos de la persona. Pareja de ejemplos `.valido`/`.invalido`,
  modelo Pydantic (`PUBLICADOS_PY`, 32 modelos con `aviso_decision.v1`; el MCP valida su salida con él) y tipo TS
  publicado (`PUBLICADOS`, 40).
- `schemas/aviso_decision.v1.json` (change `CA-webhook-saliente-ssdd`): aviso saliente de una decisión humana final
  (`aprobado`/`rechazado`/`duplicado`) hacia el destino configurable. Cinco bloques cerrados y siempre presentes
  (`sobre`, `recomendacion`, `decision`, `vehiculo`, `integridad`), cada uno `additionalProperties: false`; los
  opcionales sin valor se omiten (nunca `null`). `sobre.aviso_id` es el identificador estable durante los tres
  intentos; `integridad` referencia el evento de custodia sin confundirse con la firma detached del aviso. Excluye
  `motivo` libre, `validador`, `propietario`, imágenes, ubicación exacta y `runt_snapshot`. Pareja de ejemplos
  `.valido`/`.invalido`, modelo Pydantic (`PUBLICADOS_PY`, 32 modelos con `oauth_transaccion.v1`) y tipo TS
  (`PUBLICADOS`, 40). El CHECK de `public.avisos_salientes.cuerpo` es copia literal inlinada de este esquema (sin
  `$ref`).
- Dos salidas de métricas (change `reto1-metricas-evaluacion-impacto`), de las funciones de validador y administrador,
  con un solo origen por respuesta (DA-67), pareja de ejemplos `.valido`/`.invalido` que describen el mismo caso del
  piloto, modelo Pydantic (`PUBLICADOS_PY`, 28 modelos) y tipo TS publicado (`PUBLICADOS`, 36). Solo conteos,
  percentiles, umbrales y códigos de catálogo: toda cadena es un enum, un patrón o una fecha; sin placas,
  identificadores, coordenadas ni textos. `metricas_contracts.py` los añade a sus salidas (lint `pg_jsonschema`,
  ejemplos en 2020-12 y draft-7, `--literal` para la comparación en pgTAP):
  - `metricas_evaluacion_continua.v1`: salida de `metricas_evaluacion_continua()` con `universo`, `triage[≤ 6060]` en
    bins enteros de score × banda × resultado × motivo (`categoria_motivo` obligatoria con `rechazado`/`devuelto` y null
    en otro resultado), `umbrales[≤ 50]` por perfil, `clasificacion` (pares propuesto × confirmado con fuente y
    `en_candidatas`), `guardrails[≤ 3]`, `costo`, `etapas[≤ 16]` con p50/p95 y omisiones por motivo, `total`,
    `senales[≤ 64]` y `placa`.
  - `metricas_impacto.v1`: salida de `metricas_impacto()` con conteos exactos sin supresión por k: `universo`,
    `flujo[≤ 24]`, `infracciones`, `vehiculos[≤ 64]` declarado × detectado, `ciudadania` (con los cuatro tramos por
    reportes del autor y los avisos por versión), `placas` (con los tres tramos de reincidencia) y `decisiones[≤ 96]`
    acción × motivo × vía.
- Dos contratos de la voz de QTPillo (change `reto1-accesibilidad-voz`, DA-74), con pareja de ejemplos
  `.valido`/`.invalido`, modelo Pydantic (`PUBLICADOS_PY`, 30 modelos) y tipo TS publicado (`PUBLICADOS`, 38):
  - `voz_solicitud.v1`: cuerpo de `POST /v1/voz/audio`; objeto cerrado `{version: 1, texto, velocidad}` con `texto`
    de 1 a 300 caracteres con alguno que no sea espacio y `velocidad` `0.75 | 1 | 1.25`.
  - `voz_estado.v1`: respuesta de `GET /v1/voz`; `{version: 1, disponible, voz, idioma, max_caracteres,
    velocidades}` sin rutas ni datos de quien pregunta.
  - `problema.v1` no cambia (su `code` es abierto): la API añade `limite_voz` (429), `voz_ocupada` y
    `voz_no_disponible` (503); el 422 de un texto que, ya normalizado, supera el tope lleva el mensaje estable
    `lectura_demasiado_larga`. `openapi/qtpillo-api.yaml` suma `GET /v1/voz` (`estadoVoz`) y `POST /v1/voz/audio`
    (`sintetizarVoz`, 200 `audio/wav`) y conserva el `enum` numérico de `velocidad` y de `velocidades` (el exportador
    lo restituye desde el esquema canónico); `qtpillo-integracion.yaml` no cambia.
- Tres contratos del asistente conversacional (change `reto1-asistente-innti`), con pareja de ejemplos
  `.valido`/`.invalido`:
  - `asistente_consulta.v1`: cuerpo de `POST /v1/asistente/respuestas`; `mensajes[1..24]` con `oneOf` de tres objetos
    cerrados por `rol` (`usuario` 1..1000, `asistente` 0..2500 con `llamadas[0..4]`, `herramienta` con `llamada_id`,
    `nombre` y `resultado` de hasta 40 propiedades) y `contexto {superficie, ruta, herramientas[0..4]}`; la ruta sin
    consulta ni fragmento y las cuatro herramientas del dispositivo en enum cerrado. Modelo Pydantic y tipo TS
    publicados.
  - `asistente_evento.v1`: JSON de cada línea `data:` del `text/event-stream`; objeto raíz con `tipo` (`texto`,
    `herramientas`, `fin`, `error`) y `allOf` de `if`/`then` que exige los campos de cada tipo y prohíbe los ajenos
    (la raíz queda `ContratoValidado`: un `oneOf` en la raíz generaría un `RootModel`). `fin` lleva `motivo`,
    `enlaces[0..4]` internos, `sugerencias[0..3]`, `fuentes[0..3]` y `motor {modelo, degradado, audiencia,
    prompt_version}`. Modelo Pydantic y tipo TS publicados (`PUBLICADOS_PY`, 23 modelos; `PUBLICADOS`, 31).
  - `asistente_conocimiento.v1`: forma del conocimiento curado del dominio (`version`, `rutas` del mapa con audiencia y
    superficies, `fichas` con palabras clave, contenido Markdown ≤ 1600, enlaces del mapa, preguntas y 1..4 fuentes
    del repo). Solo lo valida pytest; no se publica a Pydantic ni a TypeScript.
- Tres contratos del mapa territorial del backoffice (change `reto1-mapa-territorial`, DA-12, DA-67, DA-73), salidas de las
  funciones de validador y administrador, con pareja de ejemplos `.valido`/`.invalido` que describen el mismo caso y se
  cruzan, modelo Pydantic (`PUBLICADOS_PY`, 26 modelos) y tipo TS publicado (`PUBLICADOS`, 34). Ninguna cifra suprimida
  se despeja con sumas y restas entre las tres funciones: partición raíz (municipios y fuera del área mapeada) con solo
  supresión primaria y sus totales ocultos si suprime algo; demás particiones con complementaria en orden fijo, nunca por
  valor (hermanos por id, categorías del contrato, orígenes `real`, `simulado`, `sin_origen`; DA-66), hasta que las
  suprimidas sumen al menos 2k (o todas, ceros incluidos); territorios bajo un ancestro suprimido, suprimidos:
  - `territorios_geojson.v1`: FeatureCollection GeoJSON de `territorios_geojson()` con `version`, `meta` (ciudad, nivel,
    padre, licencia del conjunto y todas las fuentes con su atribución) y `features[≤ 400]` con `MultiPolygon` y
    `properties {id, nombre, tipo, nivel, padre_id, area_km2, cp, tiene_hijos}`; tipo, id y padre según el nivel.
  - `mapa_territorial.v1`: agregado de `mapa_territorial_reportes()` con la cifra `{n, suprimido}` (`oneOf`: `n` ≥ 0
    publicada o `n` null suprimida), `meta.origenes[1..3]` sin repetir de `real`, `simulado` y `sin_origen`,
    `meta.por_origen` con las tres claves (null si el origen no está seleccionado), periodo anterior, reparto
    dentro/fuera del área mapeada, alcance, eco de filtros y una fila por territorio con cifras y derivadas.
  - `detalle_territorial.v1`: `detalle_territorial_reportes()` con `oneOf` en la raíz: detalle suprimido (solo
    `version`, `territorio`, `suprimido: true` y `meta`) o publicado con `n`, `por_origen` y las particiones por
    código, estado (sin `purgado`), tipo de vehículo (con `no_declarado`), día × franja, semana ISO y las de la ciudad.
- `mapa_territorial_contracts.py` (`--check`, `--validar`, `--cruzar`, `--literal`): lint `pg_jsonschema`, ejemplos en
  semánticas 2020-12 y draft-7, coherencia que el esquema no expresa (orden, jerarquía, partición raíz, supresión
  complementaria en orden fijo hasta 2k, supresión heredada de los ancestros, `por_origen`, periodo anterior y
  derivadas), cruce entre geometrías, agregado y detalles, cruce entre agregados de distintos niveles (ningún
  territorio publicado bajo un ancestro suprimido) y `supresion_k()`, espejo en Python de `public.supresion_k`;
  `check_contracts.py --check` lo ejecuta. Pruebas en `test_mapa_territorial_contracts.py`.
- `design/quipux-tokens.json`: `color.mapa` con los 20 colores del mapa territorial (diseno-marca §3.4; change
  `reto1-mapa-territorial`, DA-73): rampa de calor `sec` 1..6, divergente `div` (`neg_3`..`neg_1`, `cero`,
  `pos_1`..`pos_3`), `suprimido` (`fill`, `trama`), `sin_datos`, `cero` («Sin reportes»), `borde` (`default`, `seleccion`) y `resalte`; y
  `color.contraste_alto.<tema>.mapa` con los cuatro que el alto contraste redefine (`suprimido.trama`, `borde.default`,
  `borde.seleccion`, `resalte`; las rampas se heredan del tema). `apps/web/scripts/comparar-tokens.mjs` los compara con
  `tokens.css` y `auditar-contraste.mjs` mide el anillo doble, la trama y las rampas en los cuatro temas.
- `design/quipux-tokens.json`: `color.contraste_alto.claro` y `color.contraste_alto.oscuro` (24 colores cada uno) con el
  juego de alto contraste de `apps/web/src/styles/tokens.css` (`data-contraste="alto"`: texto ≥ 7:1 y componentes
  ≥ 3:1, DA-69); `apps/web/scripts/comparar-tokens.mjs` los compara en los dos sentidos.
- Cuatro contratos de métricas y medición (change `reto1-metricas-base`, DA-12, DA-37, DA-65 a DA-67), con pareja de
  ejemplos `.valido`/`.invalido`, modelo Pydantic (`PUBLICADOS_PY`, 21 modelos), tipo TS publicado (`PUBLICADOS`, 29) y
  `test_metricas_contracts.py` (semánticas 2020-12 y draft-7):
  - `metricas_operacion.v1`: salida de `metricas_operacion()` con un solo `origen` y `sin_origen` aparte; volumen diario
    por estado, embudo, tiempos p50/p95 con `n`, cola del consumidor del origen, bandas × acción, concordancia de código
    IA–persona, mapa 7 × 24, plataformas × `origen_captura`, integridad, sellos y firmas.
  - `estadisticas_publicas.v1`: instantánea pública con `k` ≥ 5 (múltiplo de 5) y cada cifra como `{n, suprimido}`
    (`oneOf`: `n` ≥ 5 publicada, redondeada al múltiplo de 5 más cercano, o `n` null suprimida; la supresión
    complementaria se aplica sobre el reparto real de recibidos, con un resto que no se publica), `totales`,
    `ultimos_30_dias`, mediana de horas a la decisión, integridad, `por_codigo` (C.02, C.03, C.14, C.24, B.03,
    `otros`) y `por_mes`; sin score, banda, umbral, motivo, geografía, hora ni identificadores. Respalda el CHECK
    `estadisticas_publicas_instantaneas_datos_esquema`.
  - `eventos_uso.v1`: lote de medición opt-in (1..50 eventos), `oneOf` de seis objetos cerrados por `tipo` con rutas de
    lista cerrada; sin `$ref`, es el literal de `json_matches_schema` en `registrar_eventos_uso()`.
  - `metricas_uso.v1`: salida de `metricas_uso()` con visitas, vistas, embudo de captura, Web Vitals p75, errores,
    accesibilidad y verificación, con las listas cerradas de `eventos_uso.v1`.
- `metricas_contracts.py` (`--check`, `--literal`): lint `pg_jsonschema` de los cuatro contratos y, cuando existe la
  migración `*_metricas_y_medicion.sql`, copia exacta del CHECK y del literal del lote y comparación en su prueba;
  `check_contracts.py --check` lo ejecuta y suma el CHECK al export del arnés.

- `metadatos_captura.v1` (change `reto1-expediente-captura-demo`, D-C1): metadatos de la captura con `version` 1, `via`
  (`camara` | `galeria`), `dispositivo` por UA Client Hints (plataforma y móvil de baja entropía; `modelo` de alta
  entropía, que identifica el teléfono del autor y la retención quita al purgar junto con `exif_escrito.make`/`model`),
  `camara` (`track.getSettings()`), `archivo` (MIME de origen,
  EXIF presente, convertido; nunca el nombre), `exif_escrito` (espejo de lo escrito en el JPEG, `gps` booleano y sin
  coordenadas), procedencia por dato (`campos`: `camara`, `exif_archivo`, `gps_dispositivo`, `generado`, `manual`),
  `campos_completados`, `escenario_demo` y `objetivo` (bbox con la forma de `detecciones.v1`, detector
  `efficientdet-lite0`, selección `detector` | `tap`). Coherencia `via`/`camara`/`archivo` con `if`/`then`/`else`.
  Sin `$ref` ni palabras clave fuera de draft-7: el CHECK de la base es copia literal del archivo. Pareja de ejemplos,
  modelo Pydantic (`PUBLICADOS_PY`, 17 modelos), tipo TS publicado y `test_metadatos_captura_contracts.py`
  (semánticas 2020-12 y draft-7).

- `escenario_integracion.v1` y diez escenarios en `examples/escenarios/` (change `reto1-consola-integracion`): lo que un sistema externo hace contra el MCP y el espejo REST, con el resultado esperado por transporte (código del catálogo o contrato de salida y campos, estado HTTP, acción de auditoría y evento de custodia), variables `${expediente}`, `${expediente_inexistente}` y `${codigo_expediente}`, credencial y validador por nombre (nunca claves ni JWT) y repetición en paralelo. Fuente única del simulador externo y de la consola; `test_escenarios_integracion.py` los valida en `pnpm verify`.
- `integracion_demo.v1` (modo demo de la consola, DA-53): `version`, `activo`, `cliente_demo?`, `expediente_demo?` y `ocultar` ⊆ {`rotar_clave`, `desactivar_cliente`, `rechazar`, `playground_libre`}; compatible con pg_jsonschema para el CHECK del lote 87. Los dos con pareja `.valido`/`.invalido`, modelo Pydantic (`PUBLICADOS_PY`, 16 modelos) y tipo TS publicado.
- Espejo REST de integración en `openapi/qtpillo-api.yaml` (once rutas `/v1`): `GET /v1/integracion/expedientes/{numero}`,
  `GET /v1/integracion/reportes`, `POST /v1/integracion/expedientes/{numero}/decisiones` (cabeceras `Qtpillo-Validador`
  y `Qtpillo-Validador-Ref`; 201, o 200 con `repetida`) y `GET /v1/integracion/estadisticas`, con los errores del
  catálogo de integración y `Cache-Control: no-store`. Nuevo `openapi/qtpillo-integracion.yaml`
  (`exportar_openapi.py --integracion`): subconjunto `/v1/integracion/*` + `/v1/salud` con los ejemplos `.valido` como
  `example` de cada 2xx para el mock Prism.
- Cuatro contratos de integración (change `reto1-mcp-dominio`), con pareja de ejemplos `.valido`/`.invalido`,
  modelo Pydantic (`PUBLICADOS_PY`, 14 modelos) y tipo TS publicado: `expediente_integracion.v1` (expediente
  minimizado: placa `ABC***` y `ubicacion` null salvo `datos_personales:leer`, instantes al minuto UTC),
  `listado_reportes.v1` (página por cursor `<recibido_en>|<uuid>`, ≤ 100), `estadisticas_integracion.v1`
  (un solo `origen`; `metricas` null con `simulado`) y `decision_integracion.v1` (sin firma ni sello; `repetida`).
  Todos con `additionalProperties: false` y sin datos personales fuera del scope.
- CA7 recaptura shadow: `recaptura_contracts.py` genera la migración forward 65 y
  pgTAP 44 desde `senal_detalle.v1`; el contrato vigente conserva v1 y rechaza
  `modelo_id`, `modelo_clave` y `estado_evaluacion` dentro de `detalle`.
  La misma migración sincroniza `scores_card_esquema` con `score_card.v3` para
  aceptar una tarjeta que contiene señales `shadow`; ambos CHECK son inseparables.
- Tipos TypeScript publicados para `senal_detalle.v1`, `resultado_antifraude.v1`,
  `score_card.v3`, `pipeline.v1` y `benchmark_reporte.v1`; la lista canónica pasa a
  18 outputs y separa UUID de clave de catálogo.

- `contexto_reporte.v1`: contrato cerrado para contexto geotemporal minimizado
  (solar, calendario, Open-Meteo y Overpass), con procedencia por fuente y
  `mapillary: null`; publicado en Pydantic y fijado por las RPCs CA6.
- `openapi/qtpillo-api.yaml` exportado desde la API (`scripts/exportar_openapi.py --write`, `--check` en `pnpm verify`):
  siete rutas `/v1` con todos los errores `application/problem+json` (`problema.v1`) y los códigos declarados iguales a los
  implementados, incluidos `413 original_demasiado_grande` (originales) y `413 cuerpo_demasiado_grande` (JSON > 64 KiB).
- `generated/py/qtpillo_contratos`: modelos Pydantic de los nueve esquemas raíz con `ContratoValidado` (valida el JSON
  Schema embebido; errores sin valores) generados por `scripts/generar_py.py` (`--check` en `pnpm verify`).
- Siete esquemas de la API HTTP (CA-reto1-backoffice-base, change `reto1-api-custodia-conector`), con pareja de
  ejemplos `.valido`/`.invalido` y tipo TS publicado (`PUBLICADOS` de `scripts/generar_ts.mjs`):
  - `schemas/problema.v1.json`: error RFC 9457 (`type` URI bajo `https://qtpillo.quipux.com/problemas/<code>`,
    `title`, `status` 400..599, `code` estable, `detail`, `instance`, `errores[≤ 20]` con `{ruta, mensaje}`).
  - `schemas/recibo_original.v1.json`: constancia de los bytes originales (`ruta_storage`, `sha256_servidor`,
    `tamano_bytes`, `mime`, `recibo` `v1.<carga>.<hmac>`, `expira_en`).
  - `schemas/reporte_creado.v1.json`: `reporte_id`, `estado`, `recibido_en` asignados por la base.
  - `schemas/url_evidencia.v1.json`: `evidencia_id`, `original`, `url`, `ttl_segundos` 60 | 300, `expira_en`.
  - `schemas/decision_solicitud.v1.json`: `accion`, `motivo` 10..2000 y el dato exigido por cada acción con
    `if`/`then` (`codigo_confirmado`, `categoria_motivo`, `reporte_duplicado_de`), más `literal_confirmado`,
    `clasificacion_ia_id` y `score_id` opcionales.
  - `schemas/decision_registrada.v1.json`: decisión confirmada con `custodia {evento_id, secuencia, hash}`,
    `firma {estado, motivo, clave_firma_id, huella}` y `sello {estado, sello_id, proveedor, enviado_a_calendario}`.
  - `schemas/verificacion_expediente.v1.json`: proyección pública del expediente (`numero_expediente`, `estado`,
    `ciudad`, instantes al minuto, `codigo_infraccion`, `articulo_cnt`, `evidencias[]`, `cadena` con
    `eventos_detalle[]`, `sellos[]`, `firma`, `verificado_en`), sin payload de custodia ni identidad personal.
  Consumidores: API (cuerpos y respuestas), MCP (`aprobar`, `rechazar`, `verificar_integridad`), PWA y backoffice
  (tipos TS). Ninguno respalda un CHECK de la base. `test_api_contracts.py` los prueba con jsonschema.
- `generated/py/qtpillo_contratos` (paquete uv `qtpillo-contratos`, miembro del workspace): modelos Pydantic v2 de
  los nueve contratos publicados (los siete de la API, `ingesta_reporte.v1` y `evaluacion_corrida.v1`), generados
  por `scripts/generar_py.py` con `datamodel-code-generator` (`--extra-fields forbid`, enums como `Literal`,
  formatos como `str`). Cada modelo raíz hereda `qtpillo_contratos.base.ContratoValidado`, también generada, que
  valida el dato crudo contra el JSON Schema embebido en `_esquemas.py` (`Draft202012Validator` +
  `FormatChecker`, `jsonschema[format-nongpl]`), de modo que `if`/`then`, `anyOf` con `null`, los formatos `uuid`,
  `date-time`, `date` y `uri` y `additionalProperties` rigen también en Python. El `ValidationError` lleva solo
  ruta y palabra clave (máximo cinco errores), nunca el valor rechazado; `hide_input_in_errors=True`.
  `generar_py.py --check` (en `pnpm verify`), `test_modelos_py.py` y `test_generar_py.py`.
- Dependencias del workspace (`uv.lock`): `packages/dominio` depende de `pydantic` y `qtpillo-contratos`;
  `services/api` declara `fastapi 0.141.1`, `uvicorn 0.53.0`, `python-multipart 0.0.32`, `httpx 0.28.1`,
  `pyjwt[crypto] 2.14.0`, `cryptography 50.0.1`, `psycopg[binary] 3.3.5`, `pyyaml 6.0.3`, `qtpillo-contratos` y
  `qtpillo-dominio`; `services/simulador` añade `qtpillo-contratos`.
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

### Fixed

- `schemas/evaluacion_corrida.v1.json` (CA10): `volumen_bytes` de los resultados de
  `ia_generada_shadow` y `splicing_shadow` usa `$defs/bytes` (`integer`, `minimum` 0,
  sin `maximum`): una suma de bytes no es un conteo y no hereda el cap de 1e8 de
  `conteo`, igual que `benchmark_reporte.v1`. La migración forward 85 reemplaza el
  CHECK `evaluaciones_corridas_payload_esquema` con el literal corregido y corrige
  `fijar_cache_ia_generada` (referencia ambigua de `id` frente a su parámetro OUT), que
  dejaba la caché v2 sin escribir. pgTAP 63 cubre ambos; la huella md5 del pgTAP 52 se
  actualiza; los tipos Py/TS publicados pasan a `Bytes`/`volumen_bytes`.

### Changed

- `ingesta_reporte.v1` gana la propiedad opcional `excluir_fotos_entrenamiento` (booleano; ausente equivale a false),
  ampliación compatible como `metadatos_captura`: todo payload válido antes sigue siéndolo. Llega a `crear_reporte()`
  como `p_excluir_fotos_entrenamiento`; `POST /v1/reportes` la envía solo cuando es true. Regenerados el tipo TS, el
  modelo Pydantic y `openapi/qtpillo-api.yaml` (`qtpillo-integracion.yaml` no cambia).
- `ingesta_reporte.v1`: propiedad opcional `metadatos_captura`, copia literal de `metadatos_captura.v1` sin `$schema` ni
  `$id` (el generador Pydantic no admite `$ref` a otro archivo). Ampliación compatible: no entra en `required` y todo
  payload válido antes lo sigue siendo.
- `reporte_creado.v1`: propiedad opcional `numero_expediente` (`^QTP-[0-9]{4}-[0-9]{6}$`), asignada por la base.
  Ampliación compatible; el ejemplo válido la incluye.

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

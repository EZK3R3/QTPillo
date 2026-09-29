# packages/contracts — contratos compartidos (JSON Schema + OpenAPI 3.1 + tipos generados)

## Qué es y qué no es

`packages/contracts` **no es el modelo de datos**: las tablas, columnas, triggers y políticas viven en `supabase/migrations/`
y se explican en `docs/arquitectura/modelo-datos.md`. Este paquete define la **forma** de los datos que cruzan una frontera
entre módulos: la PWA envía un reporte a la API, la API guarda un JSONB en la base, el módulo anti-fraude (PixelGuard,
`packages/pixelguard`) devuelve su resultado al worker, el worker lo persiste, y el servidor MCP se lo entrega a Innti.
Cada payload que cruza una de esas fronteras tiene **un solo archivo** JSON Schema aquí; de ese archivo se generan los tipos
TypeScript (PWA/backoffice) y los modelos Pydantic (API, worker, MCP), y Postgres lo usa tal cual en un `CHECK` con
`pg_jsonschema` para rechazar el JSONB que no cumpla. Por eso cambiar un esquema cambia a la vez la base y el código:
no hay dos definiciones que puedan desalinearse, y un dato personal que el esquema no admite no puede colarse por ningún lado.

**Estado**: `schemas/` tiene **61 esquemas JSON** (draft 2020-12). El inventario vigente es el contenido de ese
directorio; incluye contratos base, NeuroCNT, backoffice, frontera/dataset, API HTTP y asistente. `openapi/` contiene `qtpillo-api.yaml`,
exportado desde la API con `scripts/exportar_openapi.py --write` y comparado en `pnpm verify` (`--check`). `examples/`
valida en CI los ejemplos que existen, `generated/ts/` se regenera con `pnpm contracts:ts` y `generated/py/` con
`scripts/generar_py.py --write`.
El [mapa de componentes](../../docs/arquitectura/estructura-componentes.md) distingue lo existente de lo pendiente.

```
packages/contracts/
  schemas/        61 archivos JSON Schema. Fuente de verdad de los payloads compartidos.
  congelados/     copias byte a byte de esquemas con los que se generó una migración aplicada cuyo CHECK reemplaza otra
                  (lote26/detecciones.v1.json, lote29/neurocnt_hechos_visuales.v1.json, lote44/detecciones.v1.json);
                  los generadores las usan para reproducir las migraciones 26, 29 y 44
  openapi/        qtpillo-api.yaml (exportado por FastAPI y comparado en CI) y qtpillo-integracion.yaml (subconjunto para
                  integradores: /v1/integracion/* y /v1/salud, fuente del mock Prism)
  examples/       ejemplos .valido/.invalido por esquema (test_contracts.py los valida; sirven de fixtures y mocks)
    escenarios/   diez escenarios de integración (escenario_integracion.v1), fuente única del simulador externo y
                  de la consola del backoffice (test_escenarios_integracion.py)
  scripts/        generar_ts.mjs (pnpm contracts:ts): JSON Schema → generated/ts/<esquema>.ts con json-schema-to-typescript
                  generar_py.py (--write | --check): JSON Schema → generated/py/qtpillo_contratos con datamodel-code-generator
                  exportar_openapi.py (--write | --check): aplicación FastAPI → openapi/qtpillo-api.yaml
  generated/      database.types.ts (pnpm db:types), ts/ (pnpm contracts:ts), py/ (paquete uv `qtpillo-contratos`, Pydantic v2)
  CHANGELOG.md    historial de contratos con versión semántica
```

## Esquemas

| Esquema | Qué valida | Dónde se aplica |
|---|---|---|
| `pipeline.v1` | Orden de las 16 etapas, umbrales de duplicado, compuertas condicionales y piso de señales (`minimo_senales`, `familias_obligatorias`) | `public.configuraciones.valor` (clave `pipeline`); referenciado por `antifraude.perfiles_ejecucion.configuracion_pipeline_id` |
| `pesos_senales.v2` | Ponderación de dos niveles (familia → señal) del ensemble; los pesos de cada nivel suman 1,00 | `public.configuraciones.valor` (clave `pesos_senales`); `perfiles_ejecucion.configuracion_pesos_id` |
| `umbrales_senales.v1` | Función de normalización, parámetros, umbral operativo y regla de veto de cada señal | `public.configuraciones.valor` (clave `umbrales_senales`); `perfiles_ejecucion.configuracion_umbrales_id` |
| `umbrales_score.v1` | Las dos fronteras de banda (`umbral_bajo`, `umbral_alto`) que separan descartar / revisar / aceptar | `public.configuraciones.valor` (clave `umbrales_score`); `perfiles_ejecucion.configuracion_bandas_id` |
| `agregacion_multiimagen.v1` | Regla que convierte los scores por evidencia en el score del reporte: método `minimo_con_consenso`, `divergencia_max_puntos`, `confianza_minima_veto` | `antifraude.perfiles_ejecucion.regla_agregacion`; la lee `scores_coherente()` para exigir `revision_sugerida` |
| `limites_captura.v1` | Tamaño, lado máximo, número de fotos y MIME que la PWA acepta antes de subir | `public.configuraciones.valor` (clave `limites_captura`); la PWA lo lee vía `limites_captura()` (única puerta pública a `configuraciones`) |
| `senal_condicion.v1` | Compuerta de activación de una señal condicional (cláusulas `cualquiera` / `todas`) | `antifraude.senales_catalogo.condicion` y cada entrada de `pipeline.compuertas` |
| `senal_detalle.v1` | Contexto reproducible de una medición; lista blanca sin datos personales, máximo 4 KB. Recaptura v7 usa `modo=shadow` sin `modelo_id`, `modelo_clave` ni `estado_evaluacion` redundantes | `antifraude.senales_antifraude.detalle`; CHECK vigente reemplazado forward-only por migración 65, sincronizado inseparablemente con `scores_card_esquema` de `score_card.v3` |
| `score_card.v3` | Snapshot congelado y explicable del score de un reporte: perfil, `calibrado`, un bloque por evidencia (señales con `estado_evaluacion` y `confianza`, vetos, omitidas), `agregacion` y vetos del reporte con `evidencia_id` | `antifraude.scores.score_card`; lo consumen API, backoffice y MCP sin rehacer el join |
| `resultado_antifraude.v1` | **Salida del módulo anti-fraude**: evidencias con sus señales y score, agregación, score del reporte, etapas con métricas, embeddings (768) y artefactos derivados (redactada, miniatura, mapa forense) | Frontera PixelGuard → worker. No lo valida Postgres: lo validan el módulo al emitirlo y el worker (Pydantic) al recibirlo, y de él salen las filas de `senales_antifraude`, `scores_evidencia`, `scores`, `analisis_etapas`, `evidencia_embeddings` y `evidencias` derivadas |
| `contexto_reporte.v1` | Contexto geotemporal minimizado: sol local, calendario, Open-Meteo, Overpass actual y procedencia por fuente. `mapillary` es siempre null y las señales de coherencia esperan un CA futuro de observaciones visuales. | `public.contexto_reporte`, fijado únicamente por `public.persistir_contexto_geotemporal_reporte()` |
| `calibracion_curva.v1` | Curvas ROC y PR resumidas (máximo 50 puntos cada una) | `antifraude.calibracion_senales.curva` |
| `modelo_parametros.v1` | Hiperparámetros de invocación y ficha de recursos de un modelo | `public.modelos_ia.parametros` |
| `detecciones.v1` | Cajas y clases del detector de objetos; `bbox = [x, y, ancho, alto]` desde la esquina superior izquierda, normalizado en [0, 1] (`items` de un solo esquema con `minItems`/`maxItems` 4); los overlays se dibujan en el cliente | `public.evidencias.detecciones` (CHECK `evidencias_detecciones_esquema`, migración 46) |
| `exif_saneado.v1` | Lista blanca de 8 etiquetas EXIF; el resto se descarta al analizar (el original no se toca) | `public.evidencias.exif_saneado` |
| `vlm_salida.v1` | Salida cruda del modelo visión-lenguaje; el código y el literal se cotejan además contra `infracciones` e `infraccion_literales` | `public.clasificaciones.respuesta_cruda` |
| `motor_reglas.v1` | Resultado del motor determinístico de pico y placa, con `regla_verificada` obligatoria | `public.clasificaciones.detalle` (fuente `motor_reglas`) |
| `runt_snapshot.v1` | Lista blanca del estado del vehículo; la clave `propietario` es imposible de escribir | `public.vehiculos_reporte.runt_snapshot` |
| `custodia_payload.v1` | Las tres reglas del payload de custodia (sin claves de datos personales, sin decimales, textos ≤ 200); documento legible: la validación real la hace `custodia_payload_valido()` | `public.custodia_eventos.payload` |
| `ingesta_reporte.v1` | **Entrada de la ingesta write-first**: `reporte_id` (uuid generado por la PWA), `ubicacion {lat, lon}`, `precision_gps_m`, `capturado_en`, `tap {x, y}` 0..1, `tipo_vehiculo`, `descripcion` ≤ 500, `aviso_legal_id`, `consentimiento_hash` hex64, `cliente_version` ≤ 40, `origen_captura`, `fingerprint_dispositivo` hex 16..64, `reporte_externo_id` 1..80, `metadatos_captura` opcional (copia literal de `metadatos_captura.v1`) y `evidencias[1..3]` (`ruta_storage` `<uid>/<reporte_id>/<uuid>.<ext>`, `mime` de los 4 admitidos, `tamano_bytes` ≤ 1572864, `ancho_px`/`alto_px` ≤ 2048, `hash_cliente` hex64, `orden` 1..3). Excluye `sha256_servidor`: lo pone el servidor | Frontera PWA → `crear_reporte()` (adaptador `rpc`, que copia `hash_cliente` a `sha256_servidor`) y PWA → `POST /v1/reportes` (adaptador `api`). No respalda ninguna columna ni CHECK: lo validan el tipo TS generado (`generated/ts/ingesta_reporte.v1.ts`, `IngestaReporteV1`) en la PWA y el Pydantic generado en la API. Ejemplos `examples/ingesta_reporte.v1.{valido,invalido}.json` |
| `metadatos_captura.v1` | **Metadatos de la captura** declarados por la PWA: `version` 1, `via` (`camara` \| `galeria`), `dispositivo {plataforma, modelo, movil}` por UA Client Hints (nunca el User-Agent completo), `camara` (`track.getSettings()`: `ancho_px`/`alto_px` 1..8192, `fps`, `facing_mode`, `zoom`, `torch`), `archivo {mime_origen, exif_presente, convertido}` (nunca el nombre), `exif_escrito` (espejo de lo escrito en el JPEG: `make`, `model`, `datetime_original` EXIF, `orientation` 1..8, `software`, `gps` booleano, **sin coordenadas**), procedencia por dato en `campos` (`camara`, `exif_archivo`, `gps_dispositivo`, `generado`, `manual`), `campos_completados[≤ 5]`, `escenario_demo` y `objetivo {bbox, clase, confianza, detector efficientdet-lite0, seleccion}` con `bbox` como en `detecciones.v1`. `via` camara exige `camara` y excluye `archivo`; galeria al revés (`if`/`then`/`else`) | Propiedad `metadatos_captura` de `ingesta_reporte.v1` (copia literal; `test_metadatos_captura_contracts.py` exige la igualdad) y columna JSONB del reporte con CHECK copia literal del archivo (compatible con pg_jsonschema, sin `$ref`). Modelo Pydantic `MetadatosCapturaV1` y tipo TS `generated/ts/metadatos_captura.v1.ts` |
| `evaluacion_corrida.v1` | **Corrida de evaluación de las métricas del reto** con procedencia (`perfil_ejecucion_id`, `prompt_version`, `dataset {version, hash, particion, semilla}`, `origen_dato`, `herramienta {nombre, version, commit}`, `mvp`, `estado`) y `resultados` por familia, más `recaptura_shadow` opcional con curva 0,10..0,90, cobertura, latencias, segmentos y oficialidad. Nunca contiene IDs, rutas, imágenes ni features | Argumento de `public.registrar_evaluacion_corrida(jsonb)` y `public.evaluaciones_corridas.payload` (CHECK `evaluaciones_corridas_payload_esquema`). La RPC idempotente valida aritmética, cobertura, latencias, segmentos, dataset activo/listo/hash, licencia y revisión |
| `limites_ingesta.v1` | Máximo de reportes por autor (`max_por_autor` 1..1000) y por huella de dispositivo (`max_por_dispositivo` 1..1000) en `ventana_minutos` 1..1440 | `public.configuraciones.valor` (clave `limites_ingesta`, CHECK `config_limites_ingesta_esquema`); lo lee el trigger `reportes_limite_ingesta()` |
| `mapa_calor.v1` | `k_minimo` 1..100: mínimo de reportes por celda publicada. La base aplica `greatest(5, k_minimo)` | `public.configuraciones.valor` (clave `mapa_calor`, CHECK `config_mapa_calor_esquema`); lo lee `mapa_calor_reportes()` |
| `metas_reto.v1` | Metas del tablero: `familia`, `metrica` de esa familia, `dimension_tipo`, `dimension_valor`, `objetivo` ≥ 0 (≤ 1 en tasas), `sentido` y `fuente`. La combinación familia·métrica·dimensión no se repite (`backoffice_contracts.metas_duplicadas`) | `public.configuraciones.valor` (clave `metas_reto`, CHECK `config_metas_reto_esquema`); se publica con `publicar_configuracion()` |
| `problema.v1` | **Error HTTP** (RFC 9457): `type` URI bajo `https://qtpillo.quipux.com/problemas/<code>`, `title` ≤ 120, `status` 400..599, `code` estable `[a-z][a-z0-9_]{2,60}`, `detail` ≤ 300, `instance` ≤ 200 y `errores[≤ 20]` con `{ruta, mensaje}` ≤ 200 cada uno. Sin datos personales ni detalles internos | Cuerpo `application/problem+json` de toda respuesta de error de la API; los `errores` de validación llevan ruta y palabra clave, nunca el valor rechazado |
| `recibo_original.v1` | **Constancia de los bytes originales** recibidos por la API: `ruta_storage` `<uid>/<reporte_id>/<uuid>.<ext>`, `sha256_servidor` hex64, `tamano_bytes` ≤ 1572864, `mime` de los 4 admitidos, `recibo` (`v1.<carga>.<hmac>`) y `expira_en` (date-time; HMAC vigente siete días) | Respuesta de la subida del original a la API y entrada de `POST /v1/reportes` (un recibo por evidencia) |
| `reporte_creado.v1` | Estado de recepción asignado por la base: `reporte_id` (uuid), `estado` (enum del expediente), `recibido_en` (date-time) y `numero_expediente` opcional (`QTP-AAAA-NNNNNN`) | Respuesta de `POST /v1/reportes` y de `crear_reporte()`; todos los valores los pone la base, la API solo los proyecta |
| `url_evidencia.v1` | **URL temporal** de una evidencia: `evidencia_id` (uuid), `original` (booleano), `url` (uri ≤ 2048), `ttl_segundos` 60 o 300 y `expira_en` (date-time) | Respuesta de `GET /v1/evidencias/{id}/url`, emitida después de `registrar_acceso_evidencia()`; nunca una ruta del bucket sin firmar |
| `decision_solicitud.v1` | **Decisión humana**: `accion` (aprobar, rechazar, devolver, marcar_duplicado), `motivo` 10..2000 y el dato que cada acción exige no nulo (`if`/`then`): `codigo_confirmado` `^[A-H][.][0-9]{2}$` al aprobar (más `literal_confirmado` opcional), `categoria_motivo` al rechazar o devolver, `reporte_duplicado_de` (uuid) al marcar duplicado; `clasificacion_ia_id` y `score_id` opcionales. La identidad validadora procede del JWT, nunca del cuerpo | Cuerpo de `POST /v1/reportes/{id}/decisiones` y de las tools `aprobar`/`rechazar` del MCP; lo aplica `registrar_decision_api()` |
| `decision_registrada.v1` | **Decisión confirmada** con estado independiente de firma y sello: `decision_id`, `reporte_id`, `accion`, `estado_reporte`, `creado_en`, `custodia {evento_id, secuencia, hash}`, `firma {estado firmada|pendiente, motivo, clave_firma_id, huella}` y `sello {estado pendiente|no_solicitado, sello_id, proveedor, enviado_a_calendario}` | Respuesta de `POST /v1/reportes/{id}/decisiones` (idempotente: la misma decisión devuelve la misma respuesta) y de las tools de decisión del MCP |
| `verificacion_expediente.v1` | **Proyección pública exacta del expediente**, sin payload de custodia ni identidad personal: `numero_expediente` `QTP-AAAA-NNNNNN`, `estado`, `ciudad`, instantes redondeados al minuto (`recibido_en`, `ocurrido_en`), `codigo_infraccion`, `articulo_cnt`, `evidencias[]` (tipo, orden, sha256, tamaño, `hash_cliente_coincide`, `purgada`), `cadena` (`integra`, `eventos`, `hash_genesis`, `hash_cabeza`, `eventos_detalle[]` con secuencia, acción, tipo de actor, instante y hash), `sellos[]` (proveedor, estado, `hash_sellado`, `confirmado_en`), `firma` (`clave_firma_id`, `huella`, `eventos_firmados`) y `verificado_en` | Respuesta de `GET /v1/verificar/{expediente}` y de la tool `verificar_integridad`; espejo del JSON que devuelve `public.verificar_expediente()` como `anon` |
| `expediente_integracion.v1` | **Expediente para un cliente de integración**: `numero_expediente`, `estado`, `ciudad`, `recibido_en` y `capturado_en` al minuto UTC, `analisis {version, estado, origen_dato}`, `clasificacion {fuente, codigo, literal, confianza}` vigente, `score {score, decision_umbral, umbral_bajo, umbral_alto, revision_sugerida, calculado_en}`, `vehiculo {tipo, placa, placa_legible}` con la placa enmascarada `ABC***` salvo `datos_personales:leer`, `ubicacion {lat, lon}` solo con ese scope, `decision {accion, codigo_confirmado, categoria_motivo, via, creado_en}` sin motivo ni validador, `evidencias[]` (id, tipo, orden, sha256, purgada), `cadena {integra, eventos, hash_cabeza}` y `consultado_en` | Salida de `consultar_expediente` en `packages/dominio` (tool MCP `consultar_expediente` y `GET /v1/integracion/expedientes/{numero}`); `additionalProperties: false` es la barrera contra un campo con datos personales |
| `listado_reportes.v1` | **Página de reportes con expediente**: `items[≤ 100]` con `numero_expediente`, `estado`, `ciudad`, `recibido_en` al minuto, `codigo_infraccion`, `score` y `decision_umbral`; `limite` 1..100 y `siguiente_cursor` opaco (`<recibido_en ISO>\|<uuid>`) o null | Salida de `listar_reportes` (tool MCP y `GET /v1/integracion/reportes`); orden `recibido_en desc, id desc`, sin placa ni ubicación |
| `estadisticas_integracion.v1` | **Métricas del reto** con un solo `origen` (`real` o `simulado`, nunca mezclado): `cobertura` (`v_cobertura_metricas`), `metricas {fraude[], clasificacion[], ocr, latencias[], integridad {reportes, integros, pct_integros}, guardrails}` con los identificadores de §14.8 del modelo de datos, null con origen simulado, y `conteos {por_estado[], por_codigo[]}` | Salida de `estadisticas` (tool MCP y `GET /v1/integracion/estadisticas`) |
| `decision_integracion.v1` | **Decisión registrada por integración** con el JWT de un validador humano: `decision_id`, `reporte_id`, `numero_expediente`, `accion` (`aprobar` \| `rechazar`), `estado_reporte`, `creado_en`, `custodia {evento_id, secuencia, hash}` y `repetida`; sin firma ni sello (se comprueban con `verificar_integridad`) | Salida de `decidir_integracion` (tools MCP `aprobar`/`rechazar` y `POST /v1/integracion/expedientes/{numero}/decisiones`); la entrada es `decision_solicitud.v1` |
| `metricas_operacion.v1` | **Métricas de operación del piloto** con un solo `origen` (`real` \| `simulado`; el de su score vigente, DA-12): `desde`/`hasta` (1 a 366 días de Bogotá), `ciudad_id` DANE o null, `volumen[]` (un día por elemento, con `por_estado` de los diez estados), `embudo`, `tiempos` (`captura_recepcion`, `recepcion_analisis`, `recepcion_decision` con `{p50_s, p95_s, n}`), `cola {consumidor, pendientes, en_proceso, mas_antigua_s}`, `bandas_decision[]` (banda × acción), `concordancia {n, coincide, corregido, sin_propuesta}`, `mapa_horario[≤ 168]` (día ISO × hora), `plataformas[]` (plataforma × `origen_captura`), `integridad`, `custodia {sellos, firmas}` y `sin_origen {reportes}`; sin identificadores | Salida de `public.metricas_operacion(p_origen, p_desde, p_hasta, p_ciudad_id)` (validador y administrador); pestaña Operación de `/backoffice/metricas`, que la valida con `validador-esquema` |
| `estadisticas_publicas.v1` | **Instantánea pública** de `/transparencia` y la portada: `k` (≥ 5), `totales` y `ultimos_30_dias` (`recibidos`, `en_proceso`, `decididos_por_persona`, `aprobados`, `rechazados`, `no_verificables`), `mediana_horas_decision_90d`, `integridad {expedientes, integros}`, `por_codigo[≤ 6]` (C.02, C.03, C.14, C.24, B.03, `otros`) y `por_mes[≤ 6]`. Cada cifra es `{n, suprimido}` con `oneOf`: `n` ≥ 5 con `suprimido: false`, o `n: null` con `suprimido: true` (k-anonimato y supresión complementaria sobre el reparto real de recibidos, con un resto que no se publica); toda `n` publicada va redondeada al múltiplo de 5 más cercano y `k` es múltiplo de 5. Solo reportes de origen `real` (el del análisis de su score vigente, DA-67; sin score vigente no se publican); sin score, banda, umbral, motivo, geografía, hora ni identificadores | `public.estadisticas_publicas_instantaneas.datos` (CHECK `estadisticas_publicas_instantaneas_datos_esquema`, copia literal expandida); la escribe `calcular_estadisticas_publicas()` (pg_cron horario) y la lee `estadisticas_publicas()` (`anon`, `authenticated`) |
| `eventos_uso.v1` | **Lote de medición de uso** opt-in (DA-65): `visita_id` (UUID v4 por carga), `cliente_version` `qtpillo-pwa/…`, `contexto {superficie, plataforma, modo, pantalla}` y `eventos[1..50]`, `oneOf` de seis objetos cerrados por `tipo`: `vista`, `captura` (+`paso`), `error` (+`codigo` de la UI), `vital` (+`metrica` LCP/INP/CLS/FCP/TTFB y `valor` 0..600 000), `accesibilidad` (+`preferencia`) y `verificacion` (+`resultado`), todos con `ruta` (21 patrones de lista cerrada) y `ms_desde_carga` 0..86 400 000. Sin `$ref`: el archivo es el literal. Sin IP, User-Agent, identificadores ni texto libre | Argumento de `public.registrar_eventos_uso(p_lote jsonb)` (solo `anon`, clave anon sin JWT), que lo valida con `json_matches_schema` y repite la coherencia por tipo en plpgsql; tipo TS `EventoUso` para el puerto de medición de la web |
| `metricas_uso.v1` | **Métricas de uso** de la interfaz ciudadana: `visitas {total, por_dia[], por_plataforma, por_modo, por_pantalla}` (una visita es una carga), `vistas[]` por ruta, `embudo_captura[]` por paso, `vitales[]` (p75 por métrica y ruta, con `n`), `errores[≤ 100]` por código, `accesibilidad[]` por preferencia y `verificacion[]` por resultado; listas cerradas de `eventos_uso.v1` | Salida de `public.metricas_uso(p_desde, p_hasta)` (validador y administrador); pestaña Uso de la app de `/backoffice/metricas` |
| `asistente_consulta.v1` | **Consulta al asistente**: `mensajes[1..24]` (`oneOf` cerrado por `rol`: `usuario` 1..1000 caracteres, `asistente` 0..2500 con `llamadas[0..4]`, `herramienta` con `llamada_id`, `nombre` y `resultado` de hasta 40 propiedades) y `contexto {superficie, ruta, herramientas[0..4]}` (ruta sin consulta ni fragmento; herramientas del dispositivo en enum cerrado). Placas como `[PLACA_n]`; correos, teléfonos y documentos ocultos por la web y de nuevo por el dominio. El dominio valida lo que el esquema no expresa (último mensaje, `llamada_id` ↔ llamada previa, rondas, argumentos por herramienta, resultado ≤ 4 KiB) | Cuerpo de `POST /v1/asistente/respuestas` (Pydantic `AsistenteConsultaV1` en la API; tipo TS en el cliente del asistente de la web) |
| `asistente_evento.v1` | **Evento del asistente en streaming**: objeto con `tipo` (`texto`, `herramientas`, `fin`, `error`) y `allOf` de `if`/`then` que exige y prohíbe campos por tipo; `fin` con `motivo`, `enlaces[0..4]` internos con etiqueta del mapa, `sugerencias[0..3]`, `fuentes[0..3]` y `motor {modelo, degradado, audiencia, prompt_version}`; `error` con `code` y `detail` opcional. Sin datos personales, score, señales, pesos ni umbrales | JSON de cada línea `data:` del `text/event-stream` de `POST /v1/asistente/respuestas` (Pydantic `AsistenteEventoV1` en el dominio; tipo TS en la web) |
| `asistente_conocimiento.v1` | **Conocimiento curado del asistente**: `version` (fecha), `rutas` (camino, etiqueta, descripción, audiencia `publico`/`personal`, superficies) y `fichas` (id, título, audiencia, 3..20 palabras clave, contenido Markdown ≤ 1600, enlaces del mapa, 1..3 preguntas, 1..4 fuentes del repo) | `packages/dominio/src/qtpillo_dominio/asistente/conocimiento.json`; solo lo valida pytest (no se publica a Pydantic ni a TypeScript) |

## Reglas

- **Contract-first**: el esquema cambia antes que el código. Un payload nuevo sin esquema aquí es un *blocker*, no un tipo ad hoc.
- **Breaking = versión nueva** (`<nombre>.v<N+1>.json`); el nombre del archivo, `title` y `$id` van siempre a la par. Una aclaración que acepta exactamente el mismo conjunto conserva archivo y versión, se prueba y se registra en el CHANGELOG.
- Los payloads operativos declaran sus campos, rangos y enums. `modelo_parametros.v1` permite parámetros adicionales como contrato de metadatos de modelos; no debe usarse para datos de usuarios. La lista de propiedades no constituye por sí sola una garantía semántica contra datos personales en textos libres.
- **Sin datos personales**: ningún esquema admite placa, correo, nombre, documento ni IP. Lo que la base no puede validar
  (sumas exactas, existencia de claves en el catálogo, aritmética del score) lo hacen los triggers, no el JSON.
- Los `CHECK` inline en SQL son copia literal del JSON de este paquete; `$ref` entre archivos (`pipeline.v1` → `senal_condicion.v1`,
  `resultado_antifraude.v1` → `senal_detalle.v1`) se resuelven inlinando el esquema referido cuando se copia al SQL.
- Un esquema que se copia a un `CHECK` usa solo lo que aplica `pg_jsonschema` en Supabase, que evalúa con semántica draft-7 (DA-37): las tuplas de longitud fija se expresan con `items` de un solo esquema más `minItems` y `maxItems`, sin `prefixItems` ni `items` booleano. `check_contracts.py --check` rechaza esas palabras clave (`incompatibilidades_pg_jsonschema`) y la validación posicional que el esquema no expresa la hace SQL.
- Una migración aplicada no se regenera: si otra migración reemplaza uno de sus CHECK, el esquema con el que se generó queda en `congelados/`.
- La implementación v7 de recaptura es forward-only (migraciones 62–65). Las menciones
  a `recaptura-fft-gb` en documentación, seeds o schemas históricos son historia y
  no representan el perfil vigente: producción usa solo `recaptura-qtpillo-fft-v1`
  en `shadow`; CA10 conserva la decisión de activación.
- API y MCP importan los mismos modelos Pydantic generados; la PWA y el backoffice los mismos tipos TS.
- En recaptura, `modelo_id` es el UUID de `modelos_ia`, `modelo_clave` es `recaptura-qtpillo-fft-v1` para lookup/benchmark y `productor_id` es `recaptura_pantalla_shadow`; la clave nunca se persiste como UUID.
- Los esquemas que la API expone por HTTP (los 7 de la tabla, `ingesta_reporte.v1` y los dos del asistente) no respaldan ningún CHECK de
  la base, pero tampoco usan `prefixItems` ni `items` booleano, así que el lint de `check_contracts.py` los acepta
  y podrían copiarse a SQL sin cambios.

## Modelos Pydantic: `generated/py/qtpillo_contratos`

`scripts/generar_py.py --write` genera el paquete uv `qtpillo-contratos` (miembro del workspace; `pydantic>=2.13.5,<3` y
`jsonschema[format-nongpl]>=4.26,<5`, ambas MIT y sin dependencias GPL) con `datamodel-code-generator`; `--check` falla
ante cualquier deriva, incluida una edición manual. Se publican veintitrés contratos (`PUBLICADOS_PY`): los 7 de la API,
`ingesta_reporte.v1`, `evaluacion_corrida.v1`, `contexto_reporte.v1` y los 4 de integración (`expediente_integracion.v1`,
`listado_reportes.v1`, `estadisticas_integracion.v1`, `decision_integracion.v1`), `escenario_integracion.v1`,
`integracion_demo.v1`, `metadatos_captura.v1` y los 4 de métricas y medición (`metricas_operacion.v1`,
`estadisticas_publicas.v1`, `eventos_uso.v1`, `metricas_uso.v1`) y los 2 del asistente (`asistente_consulta.v1`,
`asistente_evento.v1`). Cada uno es un módulo `<nombre>_v1.py` con su clase raíz
(`ProblemaV1`, `ReciboOriginalV1`, `ReporteCreadoV1`, `UrlEvidenciaV1`, `DecisionSolicitudV1`, `DecisionRegistradaV1`,
`VerificacionExpedienteV1`, `IngestaReporteV1`, `EvaluacionCorridaV1`), reexportada desde `qtpillo_contratos`.

**Validación canónica.** Los tipos Pydantic no expresan todo el JSON Schema (`if`/`then`, `anyOf` con `null`, los
formatos `uuid`, `date-time`, `date` y `uri`, que se generan como `str`). Por eso cada modelo raíz hereda de
`qtpillo_contratos.base.ContratoValidado`, también generada, cuyo `model_validator(mode='before')` valida el dato
crudo contra el JSON Schema literal embebido en `_esquemas.py` (`ESQUEMAS['qtpillo_contratos.<modulo>.<Clase>']`,
`Draft202012Validator` + `FormatChecker`) antes de la validación de campos. Los modelos anidados y los `RootModel`
quedan exentos porque su clave no está en `ESQUEMAS`; los modelos anidados ya construidos se serializan
(`exclude_unset`) antes de validar, así que `ProblemaV1(errores=[Errore(...)])` es válido.

Un dato que incumple el contrato produce un `pydantic.ValidationError` cuyo mensaje lleva solo la ruta y la
palabra clave de cada error, como máximo cinco (`$/codigo_confirmado: no cumple 'type'; $: no cumple 'required'`;
`$/evidencias/0/mime: no cumple 'enum'`), nunca el valor rechazado; `hide_input_in_errors=True` en la base evita
además que Pydantic repita el dato en el texto del error. La API convierte ese mensaje en `problema.v1.errores`.

```python
from qtpillo_contratos import DecisionSolicitudV1, ProblemaV1
decision = DecisionSolicitudV1.model_validate(cuerpo)           # dict ya decodificado o model_validate_json(bytes)
problema = ProblemaV1(type='https://qtpillo.quipux.com/problemas/validacion', title='Cuerpo inválido',
                      status=422, code='validacion', errores=[{'ruta': '$/motivo', 'mensaje': "no cumple 'minLength'"}])
```

`test_modelos_py.py` prueba que cada modelo acepta su ejemplo válido, rechaza campos ajenos, aplica las condiciones
de `decision_solicitud.v1` y los formatos, y que el mensaje no contiene el dato rechazado; `test_generar_py.py`
comprueba que el generador reproduce el paquete y detecta ediciones manuales (unos dos minutos: no forma parte de
`pnpm verify`, corre con `pytest packages/contracts`).

## Ingesta: de `ingesta_reporte.v1` a `crear_reporte()`

Cada clave del payload es el argumento `p_<clave>` de `public.crear_reporte(...)` con el mismo nombre
(`reporte_id` → `p_reporte_id`, `ubicacion` → `p_ubicacion`, …, `evidencias` → `p_evidencias`). Las claves ausentes
se omiten y la función aplica sus `default` (`origen_captura` es obligatorio en el contrato). En cada elemento de
`evidencias` el adaptador `rpc` añade `sha256_servidor = hash_cliente` (la base marca `hash_coincide`); el adaptador
`api` envía el payload intacto y `POST /v1/reportes` recalcula `sha256_servidor` sobre el objeto ya subido.
`ruta_storage` debe empezar por `auth.uid()/<reporte_id>/`; la función lo comprueba y el bucket lo exige por RLS.

## Verificación reproducible

```bash
python -m uv run python packages/contracts/check_contracts.py --check    # incluye el lint pg_jsonschema y los demás generadores
python -m uv run python packages/contracts/backoffice_contracts.py --check
python -m uv run python packages/contracts/pg_jsonschema_contracts.py --check
python -m uv run python packages/contracts/metricas_contracts.py --check   # lote de métricas y medición (--literal: SQL a copiar)
python -m uv run python packages/contracts/scripts/generar_py.py --check  # generated/py sin deriva (--write regenera)
python -m uv run pytest packages/contracts -q   # los 7 archivos de prueba; pnpm verify omite test_generar_py.py
pnpm contracts:ts        # regenera generated/ts/ desde schemas/ (determinista: dos ejecuciones, mismo archivo)
```

`recaptura_contracts.py --write` genera la migración 65 y pgTAP 44 desde `schemas/senal_detalle.v1.json`; ambos CHECK (`senales_detalle_esquema` y `scores_card_esquema`) se actualizan juntos para conservar el estado `shadow` del score card. `--check` detecta deriva y mantiene 09/26/62–64 como snapshots protegidos. `test_contracts.py` exige que cada ejemplo use los sufijos `.valido`/`.invalido` en pareja, valida todo
`examples/<esquema>.valido.json` contra su esquema y exige que cada `examples/<esquema>.invalido.json` falle por al
menos dos motivos (documentados en su `description`).

El mapeo explícito en `check_contracts.py` reproduce los 21 CHECK completos (columnas y fragmentos) de la migración 26; `CONGELADOS` fija el esquema con el que se generó `evidencias_detecciones_esquema`, que reemplaza la migración 44. Su prueba pgTAP 18 cubre los otros 20. `--check` falla ante divergencias y ante el lint de `pg_jsonschema`; `--write` solo regenera la prueba 18. `--export-query` y `--validate-export` verifican los JSON persistidos por las pruebas del arnés, con el esquema vigente de cada restricción y las reglas posicionales que la acompañan en SQL. El payload de custodia mantiene su validador SQL específico y `resultado_antifraude.v1` se valida en la frontera del motor.

NeuroCNT añade diez schemas versionados y siete vinculaciones SQL generadas por `neurocnt_contracts.py`. La migración 26 conserva los contratos históricos; la 29 instala los nuevos. Entradas y salidas purgadas admiten SQL NULL únicamente bajo el protocolo privilegiado de retención. Ver [especificación NeuroCNT](../../docs/arquitectura/neurocnt.md).

`backoffice_contracts.py` genera las cinco vinculaciones de la migración 44 (`evaluacion_corrida.v1`, `limites_ingesta.v1`, `mapa_calor.v1`, `metas_reto.v1` y `detecciones.v1`) y su prueba 32: paridad exacta, rechazo de `null`, aceptación del ejemplo válido y rechazo del inválido en pg_jsonschema real, con `skip` en el arnés. `check_contracts.py --check` compara esos generados y los suma a `--export-query`/`--validate-export` cuando existen, porque sus tablas nacen en las migraciones 37 a 39.

`pg_jsonschema_contracts.py` genera la migración 46 y su prueba 33: reemplaza los CHECK de `detecciones.v1` y `neurocnt_hechos_visuales.v1` por literales que `pg_jsonschema` aplica (DA-37) y añade `neurocnt_visual_salida_bbox_positiva`, el jsonpath que exige `ancho > 0` y `alto > 0` en la bbox de NeuroCNT porque un único `items` no expresa esa diferencia entre posiciones; así el conjunto que acepta la base no cambia. `bbox_sin_area()` es su espejo en Python. Las copias de los esquemas con los que se generaron las migraciones 29 y 44 quedan en `congelados/lote29/` y `congelados/lote44/`, y las pruebas 20 y 32 omiten la restricción reemplazada. `test_pg_jsonschema_contracts.py` prueba el lint, la equivalencia del conjunto aceptado (validadores 2020-12 y draft-7) y la convención pgTAP de los cuatro archivos generados.

`metricas_contracts.py` vigila la parte contractual del lote de métricas y medición, cuya migración (`*_metricas_y_medicion.sql`) y prueba se escriben a mano: los cuatro contratos del lote pasan el lint de `pg_jsonschema` y sus ejemplos se aceptan o rechazan igual con semántica 2020-12 y draft-7; cuando la migración existe, el CHECK `estadisticas_publicas_instantaneas_datos_esquema` y el `json_matches_schema(…, p_lote::json)` de `registrar_eventos_uso` deben ser copia exacta del esquema expandido, y la prueba del lote, cuando existe, debe comparar el CHECK con `pg_constraint` usando el mismo literal. `--literal` imprime las líneas SQL que se copian (y, con un nombre de contrato, su literal, para comparar en pgTAP la salida de `metricas_operacion()` y `metricas_uso()`). `check_contracts.py --check` lo ejecuta y suma el CHECK al export del arnés cuando la migración existe; `test_metricas_contracts.py` prueba cada violación, las listas cerradas compartidas entre `eventos_uso.v1` y `metricas_uso.v1`, la compuerta de deriva con una migración simulada y los modelos Pydantic.

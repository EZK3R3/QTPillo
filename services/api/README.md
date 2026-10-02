# services/api — API de custodia de QTPillo (FastAPI)

Transporte HTTP de los casos de uso de [`packages/dominio`](../../packages/dominio/README.md): recepción de originales con recibo, ingesta write-first, URLs firmadas tras registrar el acceso, decisiones humanas firmadas y selladas, verificación pública, espejo REST de integración, asistente y voz de QTPillo. Contrato exportado en [`packages/contracts/openapi/qtpillo-api.yaml`](../../packages/contracts/openapi/qtpillo-api.yaml). Dueño: `QTPILLO-API-EXPERT`. Gestor `uv` (`package = false`; el código se importa desde `src`).

## Arranque local

```bash
python -m uv run --frozen uvicorn --app-dir services/api/src qtpillo_api.composicion:crear_app_desde_entorno --factory --host 127.0.0.1 --port 8000
curl http://127.0.0.1:8000/v1/salud
```

Variables (plantilla en [`.env.example`](../../.env.example); se cargan en el entorno sin imprimirlas):

| variable | obligatoria | uso |
|---|---|---|
| `SUPABASE_URL`, `SUPABASE_ANON_KEY` | sí | PostgREST y Storage con el JWT del usuario (`apikey` anon); JWKS en `/auth/v1/.well-known/jwks.json` |
| `SUPABASE_SERVICE_ROLE_KEY` | sí | **solo** `FirmadorUrlsStorage` (`POST /storage/v1/object/sign/…`), después de `registrar_acceso_evidencia()` |
| `SUPABASE_API_DB_URL` | sí | psycopg 3 como `qtpillo_api` (pooler de sesión de Supabase), con pool acotado, `prepare_threshold=None` y `statement_timeout` por transacción (ver «Protección y escalabilidad») |
| `QTPILLO_API_RECIBO_CLAVE` | sí | HMAC-SHA256 de los recibos de originales; base64 de ≥ 32 bytes |
| `QTPILLO_FIRMA_PRIVADA_PATH` | no | PEM PKCS#8 Ed25519 fuera del repositorio; sin ella `firma.estado = pendiente` |
| `OTS_CALENDARS` | no | calendarios OpenTimestamps; vacío = `sello.estado = no_solicitado` y sin red |
| `QTPILLO_API_CORS_ORIGENES` | no | defecto `http://localhost:4200`; `*` rechazado |
| `QTPILLO_API_HOST`, `QTPILLO_API_PORT`, `QTPILLO_API_LOG_LEVEL` | no | `127.0.0.1`, `8000`, `INFO` |
| `QTPILLO_SUPABASE_REFS_PERMITIDOS` | no | defecto `tbfavkyhghnxzjtbtedt`; `SUPABASE_URL` y `SUPABASE_API_DB_URL` deben apuntar a un ref de la lista o a loopback |
| `QTPILLO_JWT_ALGORITMOS` | no | defecto `ES256`; solo asimétricos (no existe secreto compartido) |
| `QTPILLO_ASISTENTE_HABILITADO` | no | `1` activa el motor Innti del asistente; defecto `0`: responde la guía sin IA |
| `INNTI_DEV_API_KEY` | con el asistente habilitado | clave del gateway de Innti; solo viaja a `litellm.quipux.com` por HTTPS; `repr=False` |
| `QTPILLO_ASISTENTE_BASE_URL`, `QTPILLO_ASISTENTE_MODELO`, `QTPILLO_ASISTENTE_RAZONAMIENTO` | no | `https://litellm.quipux.com/v1` (loopback solo con Supabase local), `innti-dev`, `minimal` |
| `QTPILLO_ASISTENTE_MENSAJES_POR_VENTANA`, `QTPILLO_ASISTENTE_VENTANA_MINUTOS`, `QTPILLO_ASISTENTE_CONCURRENCIA`, `QTPILLO_ASISTENTE_GLOBAL_POR_MINUTO` | no | `20`, `10`, `6`, `60` |
| `QTPILLO_ASISTENTE_DIARIO` | no | `1500` respuestas con IA por día de Bogotá; agotado, la guía sin IA hasta la medianoche |
| `QTPILLO_VOZ_HABILITADA` | no | defecto `1`; `0` apaga la voz (`GET /v1/voz` → `disponible: false`) |
| `QTPILLO_VOZ_MODELO` | no | defecto `/app/modelos/voz/es_ES-carlfm-x_low.onnx` (el de la imagen); archivo `.onnx` cuyo nombre es el de la voz, con `<modelo>.json` al lado. Si no existe, la API arranca igual sin voz |
| `QTPILLO_VOZ_HILOS`, `QTPILLO_VOZ_CONCURRENCIA` | no | `2` hilos de ONNX Runtime por síntesis (1..2) y `1` síntesis a la vez (1..2); su producto no pasa de 2 núcleos |
| `QTPILLO_VOZ_EN_ESPERA`, `QTPILLO_VOZ_EN_CURSO_POR_IDENTIDAD`, `QTPILLO_VOZ_ESPERA_SEGUNDOS` | no | `4` lecturas esperando (0..16), `2` en curso por identidad (1..4), `8` segundos como mucho para empezar (1..30) |
| `QTPILLO_VOZ_MAX_CARACTERES`, `QTPILLO_VOZ_MAX_NORMALIZADOS`, `QTPILLO_VOZ_MAX_FRASES` | no | `300` caracteres recibidos (como mucho 300); lo preparado, `600` caracteres normalizados (50..600, no menos que los recibidos) y `6` frases (1..8) |
| `QTPILLO_VOZ_CARACTERES_POR_VENTANA`, `QTPILLO_VOZ_VENTANA_SEGUNDOS`, `QTPILLO_VOZ_CARACTERES_POR_MINUTO` | no | `15000` caracteres leídos por identidad en `600` s y `6000` por minuto en el proceso (mínimo 1000) |

| `QTPILLO_DB_POOL_MINIMO`, `QTPILLO_DB_POOL_MAXIMO`, `QTPILLO_DB_POOL_EN_ESPERA`, `QTPILLO_DB_POOL_ESPERA_SEGUNDOS` | no | `1` (0..20) y `5` (1..50) conexiones; `20` llamadas esperando como mucho (0..1000) y `5` s de espera por una conexión (1..60); pasado eso, 502 `base_datos_no_disponible` al instante |
| `QTPILLO_DB_CONNECT_TIMEOUT_SEGUNDOS`, `QTPILLO_DB_STATEMENT_TIMEOUT_MS` | no | `5` s para abrir una conexión (1..60) y `10000` ms por sentencia (100..120000), fijado con `SET LOCAL` en cada transacción |
| `QTPILLO_API_ORIGINALES_POR_HORA`, `QTPILLO_API_ORIGINALES_POR_HORA_IP`, `QTPILLO_API_ORIGINALES_GLOBAL_POR_MINUTO` | no | `30` originales por sesión y `120` por dirección en una hora, `300` por minuto en el proceso (429 `limite_originales`) |
| `QTPILLO_API_CLIPS_POR_HORA`, `QTPILLO_API_CLIPS_POR_HORA_IP`, `QTPILLO_API_CLIPS_GLOBAL_POR_MINUTO` | no | `6` clips por sesión y `20` por dirección en una hora, `20` por minuto en el proceso (429 `limite_clips`; cupo propio, no comparte con los originales) |
| `QTPILLO_API_VERIFICACION_POR_MINUTO`, `QTPILLO_API_VERIFICACION_GLOBAL_POR_MINUTO`, `QTPILLO_API_VERIFICACION_CACHE_SEGUNDOS` | no | `30` verificaciones por dirección y `600` en el proceso por minuto (429 `limite_verificacion`); caché de `30` s por número (0..300; 0 la apaga) |
| `QTPILLO_API_RECHAZOS_POR_VENTANA`, `QTPILLO_API_RECHAZOS_VENTANA_SEGUNDOS`, `QTPILLO_API_RECHAZOS_AUDITADOS_POR_MINUTO` | no | `20` credenciales rechazadas por dirección en `60` s antes del 429 `limite_llamadas` de integración; `600` filas con dirección por minuto, al momento o del volcado (el exceso, en una fila agregada sin dirección) |
| `QTPILLO_API_AVISOS_MANUALES_POR_VENTANA`, `QTPILLO_API_AVISOS_MANUALES_VENTANA_SEGUNDOS`, `QTPILLO_API_AVISOS_MANUALES_GLOBAL_POR_MINUTO` | no | `200` avisos enviados a mano por validador en `600` s y `300` por minuto en el proceso (429 `limite_llamadas`) |
| `QTPILLO_REGISTROS_PROVEEDOR` | no | proveedor de la ficha integrada (RUNT y SIMIT, DA-96); defecto y único valor hoy `simulado` (`RegistrosSimulados`, sin red); otro valor aborta el arranque |
| `QTPILLO_REGISTROS_SEMILLA` | no | `3027` (0..2147483647): semilla del proveedor simulado; la misma placa y semilla dan la misma ficha |
| `FORWARDED_ALLOW_IPS` | no | variable de uvicorn: pares TCP de los que se acepta `X-Forwarded-*`. La imagen trae `10.0.1.0/24` (red `dokploy-network` de Traefik); en local, el defecto de uvicorn (`127.0.0.1,::1`) |

La configuración falla al arrancar si falta una obligatoria o si una guarda no se cumple; su `repr` nunca muestra secretos.

## Rutas (`/v1`)

| método y ruta | identidad | éxito | errores (`application/problem+json`, `problema.v1`) |
|---|---|---|---|
| `GET /salud` | pública | 200 `{estado, version}` | — |
| `POST /reportes/{reporte_id}/originales` (multipart `archivo`, `nombre` opcional `<uuid>.<jpg\|png\|webp\|heic>`) | JWT (anónimo admitido) | 201 `recibo_original.v1` nuevo · 200 mismo contenido | 400 `contrato_invalido` · 401 `token_invalido` · 403 `ruta_ajena` · 409 `original_ya_subido` · 413 `original_demasiado_grande` · 415 `mime_no_permitido` · 422 (multipart) · 429 `limite_originales` + `Retry-After` · 502 `storage_no_disponible\|auditoria_no_disponible` · 503 `autenticacion_no_disponible` + `Retry-After` |
| `POST /reportes` (`ingesta_reporte.v1` + cabecera `Qtpillo-Recibos: r1,r2,r3`; `excluir_fotos_entrenamiento: true` llega como `p_excluir_fotos_entrenamiento`, DA-94; con `ingesta_clip.v1` + `Qtpillo-Recibo-Clip` el mismo campo opcional llega a `crear_reporte_clip()`, solo cuando es true) | JWT | 201 `reporte_creado.v1` con `numero_expediente` (lo asigna la base al crear) | 401 · 409 `reporte_ya_recibido\|evidencia_no_subida` · 413 `cuerpo_demasiado_grande` · 422 `contrato_invalido\|recibo_original_invalido\|evidencias_invalidas\|ruta_storage_invalida\|metadatos_incoherentes\|consentimiento_invalido\|aviso_legal_no_vigente` · 429 `limite_ingesta` + `Retry-After` · 502 · 503 |
| `GET /evidencias/{evidencia_id}/url?motivo=` | JWT | 200 `url_evidencia.v1` | 401 · 403 `acceso_denegado` · 404 `evidencia_no_encontrada` · 422 `motivo_invalido` · 502 · 503 |
| `POST /reportes/{reporte_id}/decisiones` (`decision_solicitud.v1`) | JWT validador o administrador | 201 `decision_registrada.v1` | 401 `token_invalido\|decision_sin_identidad` · 403 `decision_no_autorizada\|decision_autoevaluacion` · 404 `reporte_no_encontrado` · 409 `decision_estado_invalido\|score_desactualizado` · 413 `cuerpo_demasiado_grande` · 422 `contrato_invalido\|decision_solicitud_invalida` · 502 · 503 |
| `GET /reportes/{reporte_id}/ficha-integrada` | JWT validador o administrador (rol de `perfiles` leído con el JWT) | 200 `ficha_integrada.v1`, `Cache-Control: no-store` (`estado: sin_placa` sin consultar fuentes si el objetivo no tiene placa legible) | 401 `token_invalido` · 403 `no_autorizado` (ciudadanía y sesiones anónimas) · 404 `reporte_no_encontrado` · 422 · 502 `base_datos_no_disponible\|respuesta_invalida` · 503 (ver «Ficha integrada») |
| `GET /verificar/{numero_expediente}` (`^QTP-[0-9]{4}-[0-9]{6}$`) | pública | 200 `verificacion_expediente.v1` | 404 `expediente_no_encontrado` · 422 · 429 `limite_verificacion` + `Retry-After` · 500 `contrato_salida_invalido` · 502 |
| `GET /integracion/expedientes/{numero_expediente}/integridad` | `Authorization: Bearer qtp_<64 hex>` con scope `integridad:verificar` | 200 `verificacion_expediente.v1` | 401 `api_key_invalida` · 403 `scope_insuficiente` · 404 `expediente_inexistente` · 422 · 500 `contrato_salida_invalido` · 502 |
| `GET /integracion/expedientes/{numero_expediente}` | api key con `expedientes:leer` | 200 `expediente_integracion.v1` | ver «Espejo REST de integración» |
| `GET /integracion/reportes?estado&ciudad&desde&hasta&codigo_infraccion&limite&cursor` | api key con `expedientes:leer` | 200 `listado_reportes.v1` | ver «Espejo REST de integración» |
| `POST /integracion/expedientes/{numero_expediente}/decisiones` (`decision_solicitud.v1`, `accion` aprobar o rechazar) | api key con `expedientes:decidir` + `Qtpillo-Validador: Bearer <jwt>` | 201 `decision_integracion.v1` · 200 si `repetida` | ver «Espejo REST de integración» |
| `GET /integracion/estadisticas?origen=real\|simulado` | api key con `estadisticas:leer` | 200 `estadisticas_integracion.v1` | ver «Espejo REST de integración» |
| `POST /asistente/respuestas` (`asistente_consulta.v1`) | pública; `Authorization: Bearer <jwt>` opcional del personal | 200 `text/event-stream` con `asistente_evento.v1` por línea | 413 `cuerpo_demasiado_grande` · 422 `contrato_invalido` · 429 `limite_asistente` + `Retry-After` · 503 `asistente_ocupado` + `Retry-After` (ver «Asistente») |
| `GET /voz` | pública | 200 `voz_estado.v1`, `Cache-Control: no-store` | — |
| `POST /voz/audio` (`voz_solicitud.v1`) | pública; `Authorization: Bearer <jwt>` opcional (identidad del límite) | 200 `audio/wav` PCM16 mono, `Cache-Control: no-store` | 413 `cuerpo_demasiado_grande` · 422 `contrato_invalido` (también `lectura_demasiado_larga`) · 429 `limite_voz` + `Retry-After` · 503 `voz_no_disponible` · 503 `voz_ocupada` + `Retry-After` (ver «Voz») |

CORS: solo los orígenes configurados; `GET, POST, OPTIONS`; cabeceras `Authorization, Content-Type, Accept, Qtpillo-Recibos, Qtpillo-Validador, Qtpillo-Validador-Ref`; expone `Retry-After`; sin credenciales; `max_age` 600. Toda respuesta (también errores, preflight, 413 del tope, el stream del asistente y el WAV de la voz) lleva `Strict-Transport-Security: max-age=63072000; includeSubDomains`, `X-Content-Type-Options: nosniff`, `Referrer-Policy: no-referrer`, `X-Frame-Options: DENY` y `Content-Security-Policy: default-src 'none'; frame-ancestors 'none'` (`seguridad/cabeceras.py`). Rutas desconocidas y métodos no permitidos también responden `problema.v1`; ningún error incluye trazas, SQL ni el valor rechazado (`errores[{ruta, mensaje}]`).

## Espejo REST de integración (SSDD, Dei)

`/v1/integracion/*` expone por HTTP los mismos casos de uso que las herramientas MCP de Innti (`packages/dominio/casos_uso/integracion.py`); el contrato que recibe el integrador es [`packages/contracts/openapi/qtpillo-integracion.yaml`](../../packages/contracts/openapi/qtpillo-integracion.yaml) (subconjunto de `qtpillo-api.yaml` con `/v1/salud`).

- **Credencial**: `Authorization: Bearer qtp_<64 hex>` (api key de `clientes_integracion`, comparada solo en `autenticar_cliente_integracion()`). Cada operación exige su scope; sin `datos_personales:leer` la placa sale `ABC***` y `ubicacion` es null.
- **Decidir** exige dos identidades (DA-42, DA-51): la api key con `expedientes:decidir` y `Qtpillo-Validador: Bearer <access_token>` de un validador humano de QTPillo (rol validador o administrador, que comprueba la base), verificado con el JWKS del proyecto y nunca persistido ni registrado. `Qtpillo-Validador-Ref` (opcional, `^[A-Za-z0-9._:-]{1,80}$`) es la referencia del operador en el sistema integrador y solo viaja a la auditoría. Solo `accion` `aprobar` o `rechazar`; la misma persona repitiendo la misma decisión recibe 200 con `repetida = true`, sin evento ni firma nuevos.
- **Listado**: `estado` se repite para varios valores (`?estado=en_revision&estado=aprobado`); `desde`/`hasta` en ISO 8601 con zona; `limite` 1..100 (defecto 20); `siguiente_cursor` se reenvía tal cual en `cursor`.
- **Estadísticas**: `origen=real` (defecto) o `simulado`; nunca se mezclan y con `simulado` `metricas` es null.
- **Respuestas**: todas, también las de error, llevan `Cache-Control: no-store`. Los errores son `problema.v1` con un `code` del catálogo cerrado:

| estado HTTP | `code` |
|---|---|
| 401 (+ `WWW-Authenticate: Bearer`) | `api_key_invalida` |
| 403 | `scope_insuficiente` · `validador_invalido` · `decision_autoevaluacion` |
| 404 | `expediente_inexistente` |
| 409 | `decision_estado_invalido` |
| 413 | `cuerpo_demasiado_grande` (tope común de 64 KiB, antes de autenticar) |
| 422 | `contrato_invalido` |
| 429 (+ `Retry-After`) | `limite_llamadas`: la dirección acumuló 20 credenciales rechazadas en 60 s; se responde antes de autenticar (el límite por cliente autenticado lo aplica el servidor MCP) |
| 500 | `error_interno` (excepción no prevista en la API) |
| 502 | `error_interno` (base no disponible o salida fuera de contrato) |

La ruta de integridad conserva además `500 contrato_salida_invalido` y los `502` de la verificación pública.

Cada invocación de un cliente autenticado deja una fila en `auditoria_log` (`integracion.expediente_consultado`, `integracion.reportes_listados`, `integracion.decision_registrada`, `integracion.integridad_consultada`, `integracion.estadisticas_consultadas`), también cuando FastAPI rechaza la entrada antes del caso de uso (`rutas/integracion.py::RutaIntegracion`). Los rechazos sin cliente (api key ausente, mal formada o desconocida, o un JSON roto antes de autenticar) no amplifican: ver «Protección y escalabilidad».

```bash
KEY=qtp_…   # api key entregada al integrador
curl -s -H "Authorization: Bearer $KEY" http://127.0.0.1:8000/v1/integracion/expedientes/QTP-2026-000123
curl -s -H "Authorization: Bearer $KEY" "http://127.0.0.1:8000/v1/integracion/reportes?estado=en_revision&limite=20"
curl -s -X POST -H "Authorization: Bearer $KEY" -H "Qtpillo-Validador: Bearer $JWT_VALIDADOR" \
  -H "Qtpillo-Validador-Ref: ssdd-op-7" -H "Content-Type: application/json" \
  -d '{"accion":"aprobar","motivo":"Evidencia clara y suficiente","codigo_confirmado":"C.02"}' \
  http://127.0.0.1:8000/v1/integracion/expedientes/QTP-2026-000123/decisiones
```

Sin QTPillo desplegado, SSDD/Dei desarrollan contra el mock Prism descrito en [`packages/contracts/openapi/README.md`](../../packages/contracts/openapi/README.md).

## Ficha integrada

`rutas/ficha.py` → `qtpillo_dominio.casos_uso.ficha_integrada.consultar_ficha_integrada` (DA-96, contrato
[`ficha_integrada.v1`](../../packages/contracts/schemas/ficha_integrada.v1.json)). El rol se lee de `perfiles` con el JWT
(`RepositorioPostgrest.rol_perfil`, que no confunde una base caída con un 403) **antes** de leer el expediente: la RLS
deja al autor ver el vehículo de su propio reporte, así que no basta. Luego `expediente_ficha` lee con el mismo JWT
`reportes` (ciudad y tipo declarado), la fila `es_objetivo` de `vehiculos_reporte` (placa, lo observado y lo
registral persistido) y el nombre de la ciudad. La placa nunca llega del cliente. El proveedor es el puerto
`ProveedorRegistros`; hoy `qtpillo_adaptadores.registros_simulados.RegistrosSimulados` (`QTPILLO_REGISTROS_PROVEEDOR`).
Cada desenlace deja una fila `consultar_ficha_integrada` en `auditoria_log` (`objeto_tipo = reporte`; `reporte_id`
solo cuando el reporte se leyó) con `detalle = {proveedor, estado, fuentes: {sistema: estado}}`: nunca la placa ni un
dato de la ficha. La ficha no se guarda.

```bash
curl -s -H "Authorization: Bearer $JWT_VALIDADOR" http://127.0.0.1:8000/v1/reportes/<reporte_id>/ficha-integrada
```

## Asistente

`POST /v1/asistente/respuestas` responde con el conocimiento curado de [`packages/dominio`](../../packages/dominio/README.md) (`qtpillo_dominio.asistente`) y con herramientas que la web ejecuta en el dispositivo; el servidor no guarda conversaciones. Sin `QTPILLO_ASISTENTE_HABILITADO=1` e `INNTI_DEV_API_KEY` responde la guía sin IA (`fin.motivo = degradado`), también si el motor falla antes del primer texto.

Orden de la ruta, todo antes de abrir el stream: límite (identidad `sub` del JWT válido o última entrada de `X-Forwarded-For`) → audiencia (`personal` solo con JWT de validador o administrador según `perfiles.rol`, leído con el propio JWT y guardado cinco minutos; cualquier otro caso, `publico`, nunca 401) → reglas del turno (422 con la ruta del mensaje, p. ej. `$/mensajes/3/llamada_id`) → cupo de transmisión (503) → stream.

Stream (`text/event-stream; charset=utf-8`, `Cache-Control: no-store`, `X-Accel-Buffering: no`): cada evento es `data: <json>` más una línea vacía y el JSON cumple `asistente_evento.v1`:

| `tipo` | campos | qué hace la web |
|---|---|---|
| `texto` | `texto` (1..2000, Markdown sin emojis ni enlaces externos) | lo agrega a la respuesta en curso |
| `herramientas` | `llamadas[1..4]` `{id, nombre, argumentos}` | las ejecuta y reenvía el historial con un mensaje `herramienta` por llamada |
| `fin` | `motivo` (`completo`, `herramientas`, `degradado`, `limite_herramientas`), `enlaces`, `sugerencias`, `fuentes`, `motor` | cierra la respuesta |
| `error` | `code` (`motor_interrumpido`, `error_interno`), `detail` opcional | conserva lo recibido y ofrece reintentar |

Cada respuesta termina con exactamente un `fin` o un `error`. El texto acumulado se corta en 2500 caracteres (el máximo de un mensaje `asistente` del historial). Máximo tres rondas de herramientas por pregunta: con los resultados de la tercera, el modelo responde sin herramientas (`limite_herramientas`); una cuarta es 422.

Límites en memoria del proceso: 20 mensajes por identidad en 10 minutos (una IPv6 cuenta por su /64) y 60 por minuto en total (429 con `Retry-After` en segundos), 6 transmisiones simultáneas (503) y 1 500 respuestas con IA por día de Bogotá (después, la guía sin IA hasta la medianoche, con `causa=cupo_diario_agotado`). Cada cupo se libera al terminar el stream y vence a los 60 s si una desconexión lo dejó abierto; las identidades sin mensajes en la ventana y los roles vencidos se podan cada minuto. El tope de 64 KiB del cuerpo aplica igual (413); un resultado de herramienta con más de 10 niveles de anidamiento es 422.

Cada petición deja una línea `asistente_respuesta` con audiencia, motivo, degradado y su causa, la causa del motor (`primer_byte_agotado`, `lectura_agotada`, `marcado_herramienta`, `estado_http`…), si se retiró marcado de herramientas del texto, error, rondas, llamadas al motor, herramientas pedidas, inválidas y emitidas, ocultaciones, caracteres, tokens, primer texto y duración en ms, cancelación, modelo, `prompt_version` y versión del conocimiento; nunca mensajes, respuestas, resultados, JWT ni claves. El adaptador `MotorInnti` deja además una línea `innti_transmision` por llamada al gateway (traza, estado HTTP, intentos y causas de los reintentos, causa final, tokens en caché, costo, si hubo marcado).

Plazos del motor: conexión 5 s, primer byte 10 s desde el envío, 20 s sin datos después y 45 s en total; al terminar bien, espera hasta 0,5 s el final del cuerpo para reutilizar la conexión (keep-alive) y solo apaga el socket ante plazo, cancelación o error; un reintento mientras no se haya entregado ningún fragmento (primer byte agotado, silencio o corte sin texto, 408/425/429/5xx, error dentro del stream, marcado de herramienta ilegible o fin por `length` sin texto, que se repite con `max_tokens` 2000) y después la guía sin IA. Si el modelo escribe la llamada a una herramienta como texto (marcado de MiniMax: `<tool_call>`, `<invoke>`, `<parameter>`, `[tool_call]`, `]<]minimax[>[`), el adaptador la convierte en llamada y el dominio retira cualquier resto; las marcas `[PLACA_n]` se leen «tu placa». Una `fecha` de pico y placa fuera de [hoy − 7, hoy + 60] días se quita de la llamada.

```bash
# Guía sin IA (sin clave):
source scripts/entorno.sh api && python -m uv run --frozen uvicorn --app-dir services/api/src qtpillo_api.composicion:crear_app_desde_entorno --factory --host 127.0.0.1 --port 8000
curl -N -H "Content-Type: application/json" -d '{"mensajes":[{"rol":"usuario","texto":"¿Cómo reporto?"}],"contexto":{"superficie":"portal","ruta":"/","herramientas":[]}}' http://127.0.0.1:8000/v1/asistente/respuestas
# Con Innti: QTPILLO_ASISTENTE_HABILITADO=1 en .env.api.local; el perfil api toma INNTI_DEV_API_KEY de .env.remota.local.
```

## Voz

`GET /v1/voz` y `POST /v1/voz/audio` leen en voz alta, con una voz propia sintetizada en el servidor, lo que la web pide (DA-74): las voces del dispositivo no son fiables (Chrome en Android lista idiomas sin voz instalada y lee en inglés; iOS esconde idiomas). La voz es Piper `es_ES-carlfm-x_low` (VITS exportado a ONNX, 16 000 Hz, un hablante, fonemas espeak `es`) sobre ONNX Runtime en CPU: pesos MIT de `rhasspy/piper-voices`, entrenada desde cero con un dataset de dominio público y sin ajuste desde otra voz, así que no hereda licencias de solo investigación. El paquete `qtpillo_api.voz` convierte el texto en ids del modelo sin espeak-ng ni phonemizer: `normalizacion` (números, fechas, placas, siglas y léxico del producto en palabras) → `fonetica` (fonemas estilo espeak) → `piper.preparar` (frases e ids); `motor.MotorVoz` infiere frase a frase y arma el WAV, y `cola.ColaVoz` decide quién sintetiza y cuándo.

- **Estado** (`GET /v1/voz` → `voz_estado.v1`): `{version, disponible, voz, idioma, max_caracteres, velocidades}` (`es_ES-carlfm-x_low`, `es-ES`), sin credencial y con `Cache-Control: no-store`. `disponible` es `false` mientras el modelo carga (en un hilo, de 10 a 20 s al arrancar; la API atiende desde el primer segundo), sin modelo en disco, si la carga falló o con `QTPILLO_VOZ_HABILITADA=0`. Entonces la web usa la voz del dispositivo.
- **Audio** (`POST /v1/voz/audio`, `voz_solicitud.v1` = `{version: 1, texto, velocidad}`): `texto` de 1 a 300 caracteres con alguno que no sea espacio y `velocidad` `0.75`, `1` o `1.25`. La web pide una frase a la vez y recibe `audio/wav` (RIFF PCM de 16 bits, mono, 16 000 Hz) con `Content-Length` y `Cache-Control: no-store`. Orden: contrato (422 `contrato_invalido`) → disponible (503 `voz_no_disponible`, sin `Retry-After`) → presupuesto de la identidad y del proceso (429 `limite_voz` + `Retry-After`) → lugar en la cola (503 `voz_ocupada` + `Retry-After: 2` al instante) → cliente aún conectado (si no, no se sintetiza) → en el ejecutor de la voz: preparación con su tope (422 con `errores[{ruta: "$/texto"}]`) → cobro del costo real (429) → síntesis → WAV.
- **Tope de lo que se lee**: la normalización puede multiplicar el texto («1 %» se lee «uno por ciento», un número largo se lee dígito a dígito), así que lo preparado no pasa de `QTPILLO_VOZ_MAX_NORMALIZADOS` (600) caracteres ni de `QTPILLO_VOZ_MAX_FRASES` (6) frases: si los supera, 422 `contrato_invalido` con el mensaje estable `lectura_demasiado_larga`, antes de inferir nada. Lo que se prepara se lee completo: ni la normalización ni el motor recortan, así que una lectura se oye entera o es un 422 (`test_voz_lectura_completa.py` lo comprueba con la configuración real de la voz y frases cargadas de cifras). Si la preparación falla con cualquier excepción, también es 422 (`sin_texto_pronunciable`) y el log solo lleva el tipo. Con 600 caracteres salen unos 35 s de audio; la web debe partir los textos largos o con muchas cifras en trozos más cortos.
- **Cola y núcleos**: la ruta es `async` y la síntesis corre en un ejecutor propio (`ColaVoz`, `QTPILLO_VOZ_CONCURRENCIA` hilos), nunca en el threadpool de anyio que atienden salud, ingesta y verificación: con lecturas esperando, `GET /v1/salud` sigue respondiendo en milisegundos. Como mucho `concurrencia + QTPILLO_VOZ_EN_ESPERA` lecturas en el proceso (5 por defecto) y `QTPILLO_VOZ_EN_CURSO_POR_IDENTIDAD` (2) por identidad; un temporizador cancela sin sintetizar la lectura que no empieza en `QTPILLO_VOZ_ESPERA_SEGUNDOS` (8) y responde 503 en ese instante, no cuando termina la que va delante; también se cancela la de un cliente que se desconectó mientras esperaba. El `lifespan` de la aplicación abre el ejecutor al arrancar y lo cierra al apagar. Cada síntesis usa `QTPILLO_VOZ_HILOS` hilos de ONNX Runtime (`inter_op` 1) y la configuración no admite más de 2 núcleos en total (defecto 2 hilos × 1 síntesis): el VPS tiene 4 vCPU compartidos con el worker.
- **Síntesis**: cada frase se infiere con `scales = [noise_scale, length_scale / velocidad, noise_w]` de `<modelo>.json`; las frases se unen con 120 ms de silencio y el pico se escala a 0,95 de la escala completa (un audio casi mudo no se amplifica más de 95 veces). Después del escalado, cada WAV lleva 100 ms de silencio al inicio (una salida Bluetooth o un Android que despierta el audio no se come la primera sílaba) y 250 ms al final (la pausa entre frases, porque la web encadena una respuesta tras otra); `duracion_audio_ms` los incluye. En el portátil de desarrollo, de extremo a extremo (normalización y fonemas incluidos), con 2 hilos una frase de 70 caracteres (5 a 9 s de audio) responde en 1,2 a 2 s (RTF 0,20 a 0,23) y una lectura en el tope (550 caracteres normalizados, 31 s de audio) en 7 s; con 1 hilo, RTF 0,29 a 0,41. La memoria sube unos 95 MB al cargar y unos 200 MB tras varias lecturas largas (la arena de ONNX Runtime conserva lo que usó).
- **Límites por costo** en memoria del proceso (`LimitadorVoz`, la misma base que el asistente): cada lectura cuesta sus caracteres normalizados más 20; 15 000 por identidad en 10 minutos (unos 16 minutos de audio) y 6 000 por minuto en el proceso. Antes de hacer cola se comprueba que a la identidad le quede presupuesto; el costo real se cobra al preparar, antes de sintetizar. La identidad es `sub:<uuid>` con un JWT válido y no anónimo, o la última entrada de `X-Forwarded-For` (una IPv6 cuenta por su /64). El JWT es opcional: sin él, o con uno inválido, la ruta responde igual y nunca da 401. Las identidades se podan cada minuto.
- **Privacidad**: el texto vive solo en la pila de la petición. No se guarda texto ni audio, no hay caché y ningún error repite el valor. Cada petición deja una línea `voz_audio` con `caracteres`, `normalizados`, `velocidad`, `frases`, `duracion_audio_ms`, `sintesis_ms`, `espera_ms`, `total_ms`, `resultado` y `causa`; nunca el texto, la IP ni el JWT. El log de acceso de uvicorn (el de la plataforma) sí registra la dirección de cada petición, como en el resto de la API: la línea `voz_audio` no la repite.
- **Modelo**: [`voz.manifiesto.json`](voz.manifiesto.json) fija la URL (revisión `c10ece1a…` de `rhasspy/piper-voices`), el SHA-256, el tamaño, la licencia con su fuente y el linaje de `es_ES-carlfm-x_low.onnx` (28 130 791 bytes) y `es_ES-carlfm-x_low.onnx.json`. [`herramientas/descargar_voz.py`](herramientas/descargar_voz.py) (solo biblioteca estándar) los baja a `services/api/modelos/voz/` (ignorado por Git): descarga a `.tmp` leyendo como mucho los bytes del manifiesto más uno, verifica tamaño y SHA-256 y renombra; es idempotente y con `--obligatoria` (o `QTPILLO_VOZ_OBLIGATORIA=1`) sale con 1 si no quedan verificados. La imagen de la API los descarga a `/app/modelos/voz` en una capa propia.

```bash
python services/api/herramientas/descargar_voz.py         # una vez: 28 MB a services/api/modelos/voz/
# en .env.api.local: QTPILLO_VOZ_MODELO=services/api/modelos/voz/es_ES-carlfm-x_low.onnx
curl -s http://127.0.0.1:8000/v1/voz
curl -s -o frase.wav -H "Content-Type: application/json" \
  -d '{"version":1,"texto":"Tu reporte quedó recibido.","velocidad":1}' http://127.0.0.1:8000/v1/voz/audio
```

## Topes del cuerpo

El middleware `seguridad/cuerpo.py::LimiteCuerpo` (ASGI puro, por dentro de CORS) rechaza con 413 `problema.v1` todo cuerpo que supere el tope de su ruta **antes de leerlo**; Starlette parsearía el multipart completo (temporales en disco) y FastAPI leería todo el JSON antes de que la ruta viera un byte.

| petición | tope | `code` | `detail` |
|---|---|---|---|
| `POST /v1/reportes/{id}/originales` | 1 589 248 bytes = 1 572 864 del original + 16 384 de margen multipart | `original_demasiado_grande` | «El original admite como maximo 1572864 bytes.» |
| cualquier otra (JSON, o un GET con cuerpo) | 65 536 bytes | `cuerpo_demasiado_grande` | «La solicitud admite como maximo 65536 bytes.» |

- Con `Content-Length` por encima del tope responde sin invocar la aplicación: ni autenticación ni dominio ni Storage. Por eso un cuerpo de 3 MiB sin token recibe **413 y no 401**: la comprobación es más barata que resolver el JWKS y el tope es público en el contrato, así que no revela nada.
- Sin `Content-Length` (`Transfer-Encoding: chunked`) envuelve `receive` y corta el stream en el mismo tope; la excepción (`ProblemaHttp`, que hereda de la `HTTPException` de Starlette) atraviesa el parseo del cuerpo y el manejador responde el mismo 413. Starlette cierra los temporales del multipart al abortar.
- Los 413 del tope llevan `Connection: close`, con lo que uvicorn cierra el socket en vez de drenar el resto del cuerpo; los del dominio no la llevan (ya leyeron el cuerpo).
- `archivo.read(1572864 + 1)` en la ruta de originales sigue como segunda barrera: un original de 1 572 865 bytes cabe en el tope del multipart y lo rechaza el dominio con el mismo `code`.
- Un `Content-Length` mal formado se ignora (uvicorn ya rechaza los inválidos) y manda el tope sobre el stream.

## Identidades

- **JWT de Supabase Auth**: verificado con el JWKS del proyecto (`ES256`, `aud = authenticated`, `iss = {SUPABASE_URL}/auth/v1`, `exp` con 30 s de margen, `role = authenticated`). Antes de resolver la clave, `seguridad/jwt.py::extraer_bearer` exige esquema `Bearer`, como máximo 4096 bytes y exactamente tres segmentos; lo que no cumpla es 401 `token_invalido` sin consultar el JWKS. El token se reenvía tal cual a PostgREST y Storage (la RLS decide). A la conexión `qtpillo_api` solo llegan los claims mínimos verificados (`sub`, `role`, `aud`, `exp`, `is_anonymous`) mediante `set_config('request.jwt.claims', …, true)` dentro de la transacción de `registrar_decision_api`.
- **Api key** `qtp_<64 hex>`: forma validada en la API; comparación únicamente en `autenticar_cliente_integracion()`; cada llamada se audita con la acción de su ruta, y las rechazadas, agregadas por dirección (`seguridad/rechazos.py`).
- **JWKS caído**: si el JWKS del proyecto no responde, la credencial no es inválida: 503 `autenticacion_no_disponible` con `Retry-After: 30` (en `/v1/integracion/*`, el validador recibe `502 error_interno`, el código de dependencia del catálogo cerrado). Un token cuyo JSON agota la recursión es 401 `token_invalido`.
- **Validador por integración** (`Qtpillo-Validador`): el mismo `VerificadorJwt`; un JWT ausente o inválido no es 401 sino 403 `validador_invalido`, porque el llamante (la api key) sí está autenticado.
- **`service_role`**: existe solo en `adaptadores/storage.py::FirmadorUrlsStorage` y solo para `/storage/v1/object/sign/<bucket>/<ruta>`; nunca en SQL, PostgREST ni subidas.

## Protección y escalabilidad

- **Event loop libre.** Solo son `async` la subida de originales (lee el multipart), la voz y el envoltorio de `/v1/integracion/*`; lo que bloquea (Storage con httpx síncrono, psycopg) corre en el threadpool con `run_in_threadpool`, así que `GET /v1/salud` responde mientras una subida espera a Storage (`tests/test_proteccion_api.py` lo comprueba con un Storage que tarda 1,5 s: salud responde antes de que la subida termine).
- **Pool de la base.** `RepositorioPostgres.con_pool` (`psycopg_pool.ConnectionPool`): 1..5 conexiones al pooler de sesión de Supabase (puerto 5432: cada conexión del pool ocupa una del servidor), `connect_timeout` 5 s (psycopg esperaría 130 s), conexión comprobada al entregarla, 5 s de espera por una libre y como mucho 20 esperando; `statement_timeout` de 10 s con `set_config('statement_timeout', …, true)` dentro de cada transacción, porque el pooler ignora `options`/`PGOPTIONS` y el rol tiene 120 s. El `lifespan` abre el pool sin esperar y lo cierra al apagar; `GET /v1/salud` no depende de la base.
- **Dirección del cliente** (`seguridad/red.py`): la última entrada de `X-Forwarded-For` (la que agrega Traefik) o el par TCP, para los límites (`ip_de`, una IPv6 por su /64) y para `auditoria_log.ip` (`ip_cliente`, null si no es una IP). uvicorn arranca con `--proxy-headers` y `FORWARDED_ALLOW_IPS=10.0.1.0/24`, nunca `*` (con `*` tomaría la primera entrada, que inventa el cliente).
- **Rechazos de api key** (`seguridad/rechazos.py` sobre `qtpillo_adaptadores.rechazos.RegistroRechazos`): antes de autenticar, una dirección con 20 rechazos en su ventana de 60 s recibe 429 `limite_llamadas` con `Retry-After`, sin conexión ni fila. De los rechazos, solo el primero de cada (dirección, `code`) por ventana deja fila; los demás se cuentan y viajan en `detalle.rechazos_agregados` de la siguiente fila de esa clave o en la que el hilo de poda escribe cada minuto (y el `lifespan` al apagar) para lo que nadie recogió. Memoria acotada (LRU de 10 000). Las filas con dirección, al momento o del volcado, comparten un presupuesto de 600 por minuto; agotado, la cuenta pasa a una fila agregada sin dirección por (código, acción).
- **Originales**: 30 por sesión (también anónima) y 120 por dirección por hora, 300 por minuto en el proceso (429 `limite_originales`), contados antes de leer el archivo; la cuota de `crear_reporte()` llega después y no protege Storage.
- **Clips de vídeo** (`POST /v1/reportes/{id}/clip`, hasta 32 MiB): la subida a Storage corre en el threadpool y cuenta en `LimitadorClips` por sesión y por dirección antes de leer el archivo (429 `limite_clips`), con un cupo propio: un clip pesa veinte veces una foto.
- **Verificación pública**: 30 consultas por dirección por minuto y 600 en el proceso (429 `limite_verificacion`); caché de 30 s (1000 entradas) del resultado ya validado contra `verificacion_expediente.v1`, nunca de un error. La respuesta sigue con `Cache-Control: no-store`.
- **Avisos salientes** (`rutas/avisos.py`, con `RutaIntegracion`): `no-store` en toda respuesta, scope `expedientes:leer` para consultar y `expedientes:decidir` para enviar, reintentar y el envío masivo, una fila de `auditoria_log` por llamada (`integracion.avisos_*`, `integracion.aviso_*`), lote de como mucho 50 avisos, 200 envíos manuales por validador en 10 minutos y 300 por minuto en el proceso (`LimitadorAvisos`, 429 `limite_llamadas`) y 409 `reporte_purgado` para el aviso de un reporte purgado. Enviar, reintentar y el masivo reclaman el aviso en modo manual (`reclamar(aviso_id, manual=True)`, también un `no_enviado`) antes de entregarlo, y la intervención lleva ese reclamo, que la base valida y libera (reclamo → entrega → intervención): sin reclamo, 409 `aviso_ocupado` (en el masivo, `motivo: aviso_ocupado`). Con el cupo de entregas salientes lleno (`destino_ocupado`, nada salió) no se registra intervención ni intento: 503 `destino_ocupado` con `Retry-After` en la vía manual y, en el envío en línea tras decidir, el aviso queda pendiente para el worker; en los dos casos el reclamo se suelta al momento (`liberar`).
- **Errores nuevos de `crear_reporte()`**: `evidencia_no_subida` (la evidencia citada no está en Storage) es 409; una coordenada, precisión o fecha fuera de rango llega con SQLSTATE `22023` y es 422 `contrato_invalido`.

## Decisión, firma y sello

1. `registrar_decision_api(reporte_id, solicitud)` como `qtpillo_api` con los claims en la misma transacción; es la única llamada cuyo error llega al cliente (mapa SQLSTATE + prefijo en `adaptadores/traduccion.py`).
2. Firma Ed25519 del hash del evento `decision_registrada` con la clave de `QTPILLO_FIRMA_PRIVADA_PATH` y `firmar_evento()`; la fila vigente de `claves_firma` se localiza por la huella (sha256 de la clave pública). Sin clave → `pendiente/clave_no_configurada`; sin fila → `pendiente/clave_no_registrada`; `custodia_inmutable` con el evento ya firmado → `firmada`.
3. Sello: con `OTS_CALENDARS`, `POST <calendario>/digest` fuera de transacción y `solicitar_sello_expediente()` deja la fila `pendiente` (la confirma el worker). Fallos → `no_solicitado`.
4. Auditoría `api.decision_firmada | api.firma_pendiente` (`reporte_id`, `objeto_tipo = decision`, `objeto_id` = la decisión, `detalle.evento_id`) y `api.sello_solicitado` (`reporte_id`, `objeto_tipo = sello`, `objeto_id` = el sello); nunca la firma ni el motivo. Los fallos de 2–4 nunca deshacen la decisión.

Clave de firma (fuera del repositorio; nunca imprime la privada):

```bash
python -m uv run --frozen python services/api/src/qtpillo_api/herramientas/claves.py generar --salida <ruta fuera del repo>/firma.pem
python -m uv run --frozen python services/api/src/qtpillo_api/herramientas/claves.py publica --privada <ruta>/firma.pem
QTPILLO_ADMIN_EMAIL=… QTPILLO_ADMIN_PASSWORD=… python -m uv run --frozen python services/api/src/qtpillo_api/herramientas/claves.py registrar --privada <ruta>/firma.pem --nombre api-2026
```

## Estructura

```
src/qtpillo_api/
  configuracion.py      Configuracion.desde_entorno() con guardas; repr sin secretos
  composicion.py        crear_app(config, adaptadores) · crear_app_desde_entorno() · crear_app_para_documentacion()
  dependencias.py       Adaptadores (puertos inyectados), UsuarioActual, ClienteActual, ValidadorOpcional, ServicioPeticion
  documentacion.py      OpenAPI 3.1 ajustado (errores application/problem+json, security por operación)
  seguridad/            jwt.py (JWKS, ES256, aud, iss, extraer_bearer) · api_key.py · cuerpo.py (LimiteCuerpo: 413 antes de leer el cuerpo)
                        · limites.py (LimitadorVentana, LimitadorAsistente, LimitadorVoz, LimitadorOriginales, LimitadorVerificacion)
                        · red.py (ip_de, ip_cliente) · rechazos.py (429 limite_llamadas y auditoría agregada) · cache.py (CacheCorta)
                        · cabeceras.py (CabecerasSeguridad)
  voz/                  normalizacion.py · fonetica.py · piper.py (preparar) · motor.py (MotorVoz: tope, ONNX Runtime, WAV) · cola.py (ColaVoz)
  adaptadores/          postgrest.py · storage.py · postgres.py · recibos.py · firma.py · sellos.py · auditoria.py · traduccion.py · reloj.py · huella.py
  rutas/                errores.py (problema.v1) · salud · reportes · evidencias · ficha · verificacion · integracion · asistente · voz
  herramientas/claves.py
herramientas/descargar_voz.py  descarga verificada de la voz (voz.manifiesto.json), sin dependencias
src/evidencias/acceso.py  lógica pura de acceso a evidencias que importan las pruebas del worker (no se mueve)
tests/                    TestClient con dobles de todos los puertos, httpx.MockTransport y conexión psycopg falsa
```

## Gates

```bash
python -m uv run --frozen python -m pytest services/api -q -m "not integracion" --import-mode=importlib
python -m uv run --frozen python packages/contracts/scripts/exportar_openapi.py --check
python -m uv run --frozen python packages/contracts/scripts/exportar_openapi.py --integracion --check
npx @redocly/cli lint packages/contracts/openapi/qtpillo-api.yaml packages/contracts/openapi/qtpillo-integracion.yaml
pnpm verify
QTPILLO_API_TEST_INTEGRACION=1 python -m uv run --frozen python -m pytest services/api/tests/test_integracion_remota.py -q   # con la API en :8000 y credenciales e2e
```

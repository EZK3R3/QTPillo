# services/api — API de custodia de QTPillo (FastAPI)

Transporte HTTP de los casos de uso de [`packages/dominio`](../../packages/dominio/README.md): recepción de originales con recibo, ingesta write-first, URLs firmadas tras registrar el acceso, decisiones humanas firmadas y selladas, verificación pública y espejo REST de integración. Contrato exportado en [`packages/contracts/openapi/qtpillo-api.yaml`](../../packages/contracts/openapi/qtpillo-api.yaml). Dueño: `QTPILLO-API-EXPERT`. Gestor `uv` (`package = false`; el código se importa desde `src`).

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
| `SUPABASE_API_DB_URL` | sí | psycopg 3 como `qtpillo_api`, conexión por petición, `prepare_threshold=None` |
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

La configuración falla al arrancar si falta una obligatoria o si una guarda no se cumple; su `repr` nunca muestra secretos.

## Rutas (`/v1`)

| método y ruta | identidad | éxito | errores (`application/problem+json`, `problema.v1`) |
|---|---|---|---|
| `GET /salud` | pública | 200 `{estado, version}` | — |
| `POST /reportes/{reporte_id}/originales` (multipart `archivo`, `nombre` opcional `<uuid>.<jpg\|png\|webp\|heic>`) | JWT (anónimo admitido) | 201 `recibo_original.v1` nuevo · 200 mismo contenido | 400 `contrato_invalido` · 401 `token_invalido` · 403 `ruta_ajena` · 409 `original_ya_subido` · 413 `original_demasiado_grande` · 415 `mime_no_permitido` · 422 (multipart) · 502 `storage_no_disponible\|auditoria_no_disponible` |
| `POST /reportes` (`ingesta_reporte.v1` + cabecera `Qtpillo-Recibos: r1,r2,r3`) | JWT | 201 `reporte_creado.v1` con `numero_expediente` (lo asigna la base al crear) | 401 · 409 `reporte_ya_recibido` · 413 `cuerpo_demasiado_grande` · 422 `contrato_invalido\|recibo_original_invalido\|evidencias_invalidas\|ruta_storage_invalida\|metadatos_incoherentes\|consentimiento_invalido\|aviso_legal_no_vigente` · 429 `limite_ingesta` + `Retry-After` · 502 |
| `GET /evidencias/{evidencia_id}/url?motivo=` | JWT | 200 `url_evidencia.v1` | 401 · 403 `acceso_denegado` · 404 `evidencia_no_encontrada` · 422 `motivo_invalido` · 502 |
| `POST /reportes/{reporte_id}/decisiones` (`decision_solicitud.v1`) | JWT validador o administrador | 201 `decision_registrada.v1` | 401 `token_invalido\|decision_sin_identidad` · 403 `decision_no_autorizada\|decision_autoevaluacion` · 404 `reporte_no_encontrado` · 409 `decision_estado_invalido\|score_desactualizado` · 413 `cuerpo_demasiado_grande` · 422 `contrato_invalido\|decision_solicitud_invalida` · 502 |
| `GET /verificar/{numero_expediente}` (`^QTP-[0-9]{4}-[0-9]{6}$`) | pública | 200 `verificacion_expediente.v1` | 404 `expediente_no_encontrado` · 422 · 500 `contrato_salida_invalido` · 502 |
| `GET /integracion/expedientes/{numero_expediente}/integridad` | `Authorization: Bearer qtp_<64 hex>` con scope `integridad:verificar` | 200 `verificacion_expediente.v1` | 401 `api_key_invalida` · 403 `scope_insuficiente` · 404 `expediente_inexistente` · 422 · 500 `contrato_salida_invalido` · 502 |
| `GET /integracion/expedientes/{numero_expediente}` | api key con `expedientes:leer` | 200 `expediente_integracion.v1` | ver «Espejo REST de integración» |
| `GET /integracion/reportes?estado&ciudad&desde&hasta&codigo_infraccion&limite&cursor` | api key con `expedientes:leer` | 200 `listado_reportes.v1` | ver «Espejo REST de integración» |
| `POST /integracion/expedientes/{numero_expediente}/decisiones` (`decision_solicitud.v1`, `accion` aprobar o rechazar) | api key con `expedientes:decidir` + `Qtpillo-Validador: Bearer <jwt>` | 201 `decision_integracion.v1` · 200 si `repetida` | ver «Espejo REST de integración» |
| `GET /integracion/estadisticas?origen=real\|simulado` | api key con `estadisticas:leer` | 200 `estadisticas_integracion.v1` | ver «Espejo REST de integración» |
| `POST /asistente/respuestas` (`asistente_consulta.v1`) | pública; `Authorization: Bearer <jwt>` opcional del personal | 200 `text/event-stream` con `asistente_evento.v1` por línea | 413 `cuerpo_demasiado_grande` · 422 `contrato_invalido` · 429 `limite_asistente` + `Retry-After` · 503 `asistente_ocupado` + `Retry-After` (ver «Asistente») |

CORS: solo los orígenes configurados; `GET, POST, OPTIONS`; cabeceras `Authorization, Content-Type, Accept, Qtpillo-Recibos, Qtpillo-Validador, Qtpillo-Validador-Ref`; expone `Retry-After`; sin credenciales; `max_age` 600. Rutas desconocidas y métodos no permitidos también responden `problema.v1`; ningún error incluye trazas, SQL ni el valor rechazado (`errores[{ruta, mensaje}]`).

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
| 429 | `limite_llamadas` (reservado; el límite por cliente lo aplica el servidor MCP) |
| 500 | `error_interno` (excepción no prevista en la API) |
| 502 | `error_interno` (base no disponible o salida fuera de contrato) |

La ruta de integridad conserva además `500 contrato_salida_invalido` y los `502` de la verificación pública.

Cada invocación deja una fila en `auditoria_log` (`integracion.expediente_consultado`, `integracion.reportes_listados`, `integracion.decision_registrada`, `integracion.integridad_consultada`, `integracion.estadisticas_consultadas`), también cuando la api key falla o FastAPI rechaza la entrada antes del caso de uso (`rutas/integracion.py::RutaIntegracion`).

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
- **Api key** `qtp_<64 hex>`: forma validada en la API; comparación únicamente en `autenticar_cliente_integracion()`; cada llamada se audita con la acción de su ruta, también las rechazadas.
- **Validador por integración** (`Qtpillo-Validador`): el mismo `VerificadorJwt`; un JWT ausente o inválido no es 401 sino 403 `validador_invalido`, porque el llamante (la api key) sí está autenticado.
- **`service_role`**: existe solo en `adaptadores/storage.py::FirmadorUrlsStorage` y solo para `/storage/v1/object/sign/<bucket>/<ruta>`; nunca en SQL, PostgREST ni subidas.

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
  adaptadores/          postgrest.py · storage.py · postgres.py · recibos.py · firma.py · sellos.py · auditoria.py · traduccion.py · reloj.py · huella.py
  rutas/                errores.py (problema.v1) · salud · reportes · evidencias · verificacion · integracion
  herramientas/claves.py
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

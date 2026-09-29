# packages/adaptadores — adaptadores compartidos por la API y el MCP

Paquete `qtpillo_adaptadores` (gestor `uv`, Python 3.13, miembro del workspace). Dueño: `QTPILLO-API-EXPERT`.
Implementa los puertos de `qtpillo_dominio.puertos` que necesitan **los dos** transportes (`services/api` y
`services/mcp`), para que ninguno duplique SQL ni importe al otro (DA-49). No importa `qtpillo_api` ni `qtpillo_mcp`
(lo vigilan `tests/test_postgres.py` por AST y `scripts/verificar_base.py`) y ninguno usa la clave de servicio.

| módulo | contenido |
|---|---|
| `postgres.py` | `RepositorioPostgres(dsn, *, conectar=psycopg.connect)`: conexión `qtpillo_api` por llamada (`autocommit=False`, `prepare_threshold=None` para el pooler), nombres calificados y parámetros por marcador. Claims del validador (`set_config('request.jwt.claims', …, true)`) solo en `registrar_decision` y `registrar_decision_mcp`, en la misma transacción que la función. Integración: `expediente_integracion`, `listar_reportes`, `estadisticas` (7 vistas de §14.8 del modelo de datos + conteos por origen), `reporte_id_por_numero`. `auditoria_log.resultado` es el enum `ok | error | denegado`: un code del dominio se guarda como `denegado`/`error` con `detalle.codigo` (`resultado_para_base`) |
| `traduccion.py` | `traducir(sqlstate, mensaje, detalle, lista)`: prefijo `^[a-z_]{3,60}:` en lista blanca, si no SQLSTATE (`42501` → `acceso_denegado`, `23505` → conflicto, `22P02/22023/23502/23503/23514` → `contrato_invalido`, resto → `base_datos_no_disponible`); listas `LISTA_CREAR_REPORTE`, `LISTA_ACCESO_EVIDENCIA`, `LISTA_DECISION`, `LISTA_FIRMA`, `LISTA_SELLO`, `LISTA_VACIA` |
| `jwt.py` | `VerificadorJwt` (JWKS ES256, `aud`, `iss`, `exp`, claims mínimos), `JwksEstatico`, `extraer_bearer`, `token_invalido`, `PATRON_BEARER` |
| `firma.py` | `FirmadorEd25519` (PEM PKCS#8 de `QTPILLO_FIRMA_PRIVADA_PATH`; `huella` = sha256 de la clave pública cruda) |
| `sellos.py` | `CalendarioOts` (HTTP mínimo a `OTS_CALENDARS`, timeout 5 s) |
| `reloj.py`, `huella.py` | `RelojSistema` (UTC), `HuellaSha256` |
| `configuracion.py` | `ErrorConfiguracion` y las guardas `validar_refs`, `validar_url_supabase`, `validar_db_url`, `validar_origenes_cors(texto, *, variable, por_defecto)`, `validar_calendarios`, `validar_algoritmos`, `decodificar_clave_recibo`; `HOSTS_APROBADOS_INNTI = {litellm.quipux.com}`, `destino_innti_aprobado` y `validar_url_innti` (HTTPS a un host de la lista, sin credenciales, consulta, fragmento ni puerto; loopback solo si el llamador lo permite); cada servicio compone su propia `Configuracion` |
| `innti.py` | `MotorInnti(ConfiguracionInnti, *, cliente, observador)`: el `MotorConversacional` del asistente sobre el gateway OpenAI-compatible de Innti. `POST {base_url}/chat/completions` con `stream: true`, mensajes y herramientas en formato OpenAI (los dos mensajes de sistema separados, para la caché de prefijo del gateway), `temperature` 0,2, `max_tokens` 900 y `reasoning_effort` configurable. Comprueba el destino antes de cada envío, sin redirecciones; tiempos de 5 s de conexión, 20 s sin datos y 45 s en total; tope de 512 KiB; un reintento solo antes del primer byte (408, 425, 429, 5xx, errores de conexión); parser SSE con `tool_calls` acumulados por `index`. Errores `ErrorDominio` de tipo `dependencia` (`motor_no_disponible`, `motor_rechazo`, `motor_interrumpido`) sin cuerpo, URL ni clave; `repr` sin clave; una línea `innti_transmision` por llamada, solo con métricas |

## Fronteras

| quién | regla |
|---|---|
| dependencias permitidas | `qtpillo-dominio` (puertos, errores, modelos), `qtpillo-contratos`, `psycopg[binary]`, `pyjwt[crypto]`, `cryptography`, `httpx`; nada de `fastapi`, `starlette`, `uvicorn` ni FastMCP |
| lo importan | `services/api` y `services/mcp`; nunca `packages/dominio` (que no conoce infraestructura) ni los paquetes puros |
| prohibido | importar `qtpillo_api`, `qtpillo_mcp`, `qtpillo_worker` o `qtpillo_simulador`; `service_role`; claims del validador fuera de la transacción de `registrar_decision_api()`/`registrar_decision_mcp()`; enviar `INNTI_DEV_API_KEY` fuera de `HOSTS_APROBADOS_INNTI`; lógica de negocio (vive en el dominio, también la del asistente) |
| se queda en cada servicio | lo propio de su transporte: en `services/api`, PostgREST y Storage con el JWT del usuario (`FirmadorUrlsStorage`, único uso de `service_role`), recibos HMAC y auditoría con contexto HTTP; en `services/mcp`, los adaptadores de FastMCP. Cada servicio compone su propia `Configuracion` con las guardas de `configuracion.py` |

Un adaptador entra aquí cuando lo necesitan dos consumidores que no pueden importarse entre sí: los dos transportes o,
en el caso de `MotorInnti`, la API y la evaluación en vivo del asistente (`evaluacion/asistente`); si solo lo usa uno,
vive en ese servicio. El worker tiene su propio cliente del gateway y su propia allowlist: ni lo importa ni es importado.

## Reexports en `qtpillo_api`

`qtpillo_api.adaptadores.{postgres,traduccion,firma,sellos,reloj,huella}` y `qtpillo_api.seguridad.jwt` son módulos de una
línea que reexportan los de este paquete para los imports de `services/api/tests` (`conftest.py`, `dobles_api.py`,
`test_adaptadores.py`, `test_seguridad.py`). No contienen código propio y el código de `src` no los importa: la
composición de la API y todo módulo nuevo importan `qtpillo_adaptadores`. Se retiran
cuando ningún import del repositorio los use (`grep -RIn "qtpillo_api.adaptadores.\(postgres\|traduccion\|firma\|sellos\|reloj\|huella\)\|qtpillo_api.seguridad.jwt" services packages`
vacío), en un cambio que mueva esos imports y pase `pnpm verify`; `services/mcp` nunca los usa.

## Pruebas

```bash
python -m uv run --frozen python -m pytest --import-mode=importlib -m "not integracion" packages/adaptadores/tests -q
```

Sin red ni base: conexión psycopg falsa con `fetchone`/`fetchall`; `MotorInnti` con `httpx.MockTransport`
(`test_innti_adaptadores.py`: texto en streaming, herramientas en varios fragmentos, reintentos, cortes, host no aprobado,
tope de bytes y `repr` sin clave). `firma`, `sellos`, `jwt` y `configuracion` se prueban
además por `services/api/tests` (`test_adaptadores.py`, `test_seguridad.py`, `test_configuracion_api.py`).

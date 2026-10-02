# services/mcp — servidor MCP de QTPillo para Innti, SSDD y Dei

Servidor [FastMCP](https://gofastmcp.com) **3.2.4** (SDK `mcp` 1.30.0, fijados en `uv.lock`) con seis herramientas que son fachada de los casos de uso de integración de `packages/dominio` sobre `packages/adaptadores`. Ninguna regla de negocio ni SQL vive aquí. Dueño: `QTPILLO-INTEGRACION-EXPERT`. Decisiones: [DA-42, DA-44, DA-49, DA-51 y DA-52](../../docs/arquitectura/decisiones.md). El mismo catálogo se sirve por REST en `/v1/integracion/*` ([`qtpillo-integracion.yaml`](../../packages/contracts/openapi/qtpillo-integracion.yaml)) para quien no hable MCP.

## Herramientas (contrato 5↔6)

| tool | argumentos | scope | salida | errores posibles |
|---|---|---|---|---|
| `consultar_expediente` | `numero_expediente: str` (`^QTP-[0-9]{4}-[0-9]{6}$`) | `expedientes:leer` (`datos_personales:leer` desenmascara placa y ubicación) | `expediente_integracion.v1` | `api_key_invalida`, `scope_insuficiente`, `expediente_inexistente`, `contrato_invalido`, `limite_llamadas`, `error_interno` |
| `listar_reportes` | `estado: list[EstadoReporte] \| None` (1..10), `ciudad: str \| None` (≤ 80), `desde: datetime \| None`, `hasta: datetime \| None` (ISO 8601 con zona), `codigo_infraccion: str \| None` (`^[A-H][.][0-9]{2}$`), `limite: int = 20` (1..100), `cursor: str \| None` (≤ 120) | `expedientes:leer` | `listado_reportes.v1` | `api_key_invalida`, `scope_insuficiente`, `contrato_invalido`, `limite_llamadas`, `error_interno` |
| `aprobar` | `numero_expediente: str`, `motivo: str` (10..2000), `codigo_confirmado: str` (`^[A-H][.][0-9]{2}$`), `literal_confirmado: str \| None` (`^[a-z]$`), `validador_jwt: str` (≤ 4096), `validador_ref: str \| None` (`^[A-Za-z0-9._:-]{1,80}$`) | `expedientes:decidir` + JWT de validador | `decision_integracion.v1` | los de lectura + `validador_invalido`, `decision_autoevaluacion`, `decision_estado_invalido` |
| `rechazar` | `numero_expediente: str`, `motivo: str`, `categoria_motivo: CategoriaMotivo`, `validador_jwt: str`, `validador_ref: str \| None` | `expedientes:decidir` + JWT de validador | `decision_integracion.v1` | ídem |
| `verificar_integridad` | `numero_expediente: str` | `integridad:verificar` | `verificacion_expediente.v1` | `api_key_invalida`, `scope_insuficiente`, `expediente_inexistente`, `contrato_invalido`, `limite_llamadas`, `error_interno` |
| `estadisticas` | `origen: 'real' \| 'simulado' = 'real'` | `estadisticas:leer` | `estadisticas_integracion.v1` | `api_key_invalida`, `scope_insuficiente`, `contrato_invalido`, `limite_llamadas`, `error_interno` |

- `EstadoReporte`: `recibido`, `en_analisis`, `error_analisis`, `descartado`, `en_revision`, `aprobado`, `rechazado`, `devuelto`, `duplicado`, `purgado`. `CategoriaMotivo`: `evidencia_insuficiente`, `fraude_sospechado`, `no_es_infraccion`, `duplicado`, `datos_incompletos`, `fuera_de_jurisdiccion`, `otro`.
- `outputSchema` de cada tool es el JSON Schema literal de `packages/contracts/schemas/` (todos con `additionalProperties: false`); `structuredContent` lo cumple siempre.
- Anotaciones MCP: las cuatro lecturas `readOnlyHint: true`; `aprobar` y `rechazar` `destructiveHint: true`, `idempotentHint: true`.
- Recurso `qtpillo://integracion/guia` (Markdown, sin datos): tools, scopes y significado de cada código.

**Un agente no decide.** `aprobar` y `rechazar` exigen, además de la api key con `expedientes:decidir`, `validador_jwt`: el access token de Supabase Auth de una persona de QTPillo con rol validador o administrador, distinta del autor del reporte. El servidor lo verifica con el JWKS del proyecto (ES256, `aud`, `iss`, `exp`), lo fija como claims solo dentro de la transacción de `registrar_decision_mcp()` (`via = 'mcp'`, cliente autenticado) y nunca lo persiste, audita ni registra en logs. Ausente, vacío, inválido o sin rol → `validador_invalido`. `validador_ref` es la referencia del operador en el sistema integrador y solo llega a la auditoría. Repetir la misma decisión de la misma persona devuelve `repetida: true` sin fila, evento ni firma nuevos.

**Nunca datos personales sin scope.** Sin `datos_personales:leer` (no se concede por defecto) la placa sale como `ABC***` y `ubicacion` es `null`; autor, motivo, validador y URLs de evidencias no salen nunca. Todo texto de los argumentos es dato: se valida con límites y enums y jamás se interpola en SQL ni en prompts.

## Errores

Un error llega como resultado de tool con `isError: true` y un único bloque de texto cuyo contenido es el código; `fastmcp.Client` lo levanta como `ToolError("<código>")`. No hay trazas, SQL ni valores de entrada.

| código | significado |
|---|---|
| `api_key_invalida` | api key ausente, sin la forma `qtp_<64 hex>`, desconocida, desactivada o vencida (en HTTP: 401) |
| `scope_insuficiente` | el cliente no tiene el scope de la tool |
| `expediente_inexistente` | no hay expediente con ese número |
| `decision_estado_invalido` | el expediente no admite la decisión en su estado o su score cambió |
| `limite_llamadas` | el cliente superó su ráfaga (`QTPILLO_MCP_RPS` / `QTPILLO_MCP_BURST`) |
| `validador_invalido` | falta el JWT del validador, es inválido o la persona no tiene rol de validación |
| `contrato_invalido` | argumentos fuera del esquema (patrón, longitud, enum, fecha sin zona, cursor ajeno) |
| `decision_autoevaluacion` | la persona validadora es la autora del reporte |
| `error_interno` | fallo interno o de una dependencia |

## Identidad y auditoría

- **Api key.** Se emite en el backoffice, **Administración → Clientes de integración** (`/backoffice/admin/clientes`, rol administrador), eligiendo los scopes; la clave `qtp_<64 hex>` se muestra una sola vez y la base guarda solo su SHA-256 y el prefijo. Rotar o desactivar desde la misma pantalla. El servidor la resuelve con `autenticar_cliente_integracion()`: nunca la compara ni la guarda.
- **HTTP:** `Authorization: Bearer qtp_…` en cada petición. **stdio:** `QTPILLO_MCP_API_KEY`; el proceso se autentica una vez al arrancar y termina (código 3) si la clave no autentica.
- **Auditoría (DA-52):** exactamente una fila de `auditoria_log` por llamada a una tool, también en denegaciones, errores de forma, límite y excepciones: `accion = 'mcp.<tool>'`, `actor_tipo = 'integracion'`, `cliente_integracion_id`, `duracion_ms`, `resultado` (`ok`, `denegado` o `error`, con el código en `detalle.codigo`) y `detalle` con `numero_expediente`, `transporte` y, al decidir, `accion`, `hash_motivo` (sha256), `validador_ref` y `actor_id` = uid del validador. Ningún desenlace atendido queda fuera: pedir una tool que no existe deja `mcp.desconocida` (el nombre solo entra en `detalle.herramienta` si es un identificador de hasta 40 caracteres, porque lo elige el cliente) y leer `qtpillo://integracion/guia` deja `mcp.recurso`; `tools/list` no deja fila. Una petición HTTP sin api key (o bearer OAuth) válida y un `/oauth/token` con un código o un refresh que no sirven son rechazos de credencial: el primero de cada (dirección, código) por ventana deja `mcp.autenticacion` (`api_key_invalida`/`token_invalido`) o `mcp.oauth_token`, los siguientes se cuentan y viajan como `detalle.rechazos_agregados` en la siguiente fila de esa clave, y lo pendiente se vuelca cada minuto y al apagar en una fila por clave (`qtpillo_adaptadores.rechazos.RegistroRechazos`, la misma regla que el espejo REST). Una dirección que agota sus rechazos recibe `429 limite_llamadas` con `Retry-After` antes de autenticar (con cualquier método salvo `OPTIONS`), sin tocar la base. Aprobar una conexión de OpenCode deja `mcp.oauth_autorizado` con la persona (`actor_id`), el `oauth_client_id`, el nombre declarado del cliente y el host de retorno; nunca el código, la transacción ni un token. `verificar_integridad` deja además la fila `verify.publico` de `verificar_expediente()`.
- **Origen de red.** Sobre HTTP la fila lleva, en sus columnas propias, la IP del cliente y el `user-agent` recortado a 200 caracteres. La IP es la del par TCP salvo cuando ese par es un proxy de `FORWARDED_ALLOW_IPS` (Traefik): entonces uvicorn toma la de `X-Forwarded-For`; de cualquier otro origen esa cabecera se ignora porque el cliente la controla. Es la misma IP del límite por IP, igual que el espejo REST. Ninguna otra cabecera se registra, nada de esto entra en `detalle` y la retención anula ambas columnas a los 90 días. En stdio no hay origen de red y quedan nulas.
- **Límite:** cubeta de tokens por cliente sobre `tools/call` (listar tools no consume); otro cliente no se ve afectado.

## Configuración

| variable | uso |
|---|---|
| `SUPABASE_URL` | proyecto permitido o loopback; de ella salen JWKS y emisor del JWT del validador |
| `SUPABASE_API_DB_URL` | conexión `qtpillo_api` (pooler `qtpillo_api.<ref>` o loopback), servida por un pool acotado (`QTPILLO_DB_*`) |
| `QTPILLO_DB_POOL_MINIMO`, `QTPILLO_DB_POOL_MAXIMO`, `QTPILLO_DB_POOL_EN_ESPERA`, `QTPILLO_DB_POOL_ESPERA_SEGUNDOS` | pool `qtpillo_api` compartido con la API (defectos 1, 5, 20 y 5): el `lifespan` lo abre sin esperar conexiones y lo cierra al apagar; con el pool agotado o la espera vencida, `base_datos_no_disponible` al instante |
| `QTPILLO_DB_CONNECT_TIMEOUT_SEGUNDOS`, `QTPILLO_DB_STATEMENT_TIMEOUT_MS` | 5 s para abrir una conexión y 10 000 ms por sentencia, fijados dentro de cada transacción (`set_config` local: el pooler ignora `options`) |
| `QTPILLO_MCP_RECHAZOS_POR_VENTANA`, `QTPILLO_MCP_RECHAZOS_VENTANA_SEGUNDOS`, `QTPILLO_MCP_RECHAZOS_AUDITADOS_POR_MINUTO` | 20 (1..10000), 60 (10..3600) y 600 (1..100000): rechazos de credencial por dirección antes del 429 y filas de rechazo por minuto en el proceso |
| `QTPILLO_MCP_OAUTH_ANONIMAS_POR_MINUTO` | 30 (1..10000): `POST /oauth/register` y `GET /oauth/authorize` por dirección y minuto, cada ruta con su cupo; pasado el tope, 429 `limite_llamadas` sin tocar la base |
| `QTPILLO_SUPABASE_REFS_PERMITIDOS`, `QTPILLO_JWT_ALGORITMOS`, `QTPILLO_FIRMA_PRIVADA_PATH`, `OTS_CALENDARS` | como en la API; sin clave de firma las decisiones quedan con firma pendiente |
| `QTPILLO_MCP_TRANSPORTE` | `stdio` (defecto) o `http` |
| `QTPILLO_MCP_API_KEY` | solo stdio |
| `QTPILLO_MCP_HOST`, `QTPILLO_MCP_PORT`, `QTPILLO_MCP_PATH` | solo http; defectos `127.0.0.1`, `8100`, `/mcp` |
| `QTPILLO_MCP_RPS`, `QTPILLO_MCP_BURST` | defectos `5` y `10` |
| `QTPILLO_MCP_ORIGENES_PERMITIDOS` | orígenes CORS del backoffice (coma); `https://` salvo loopback; `*` rechazado; vacía = sin CORS |
| `QTPILLO_MCP_PUBLIC_URL` | URL base HTTPS del canal OpenCode (issuer OAuth y metadata); sin query ni fragment; loopback solo en desarrollo. Vacía = canal OpenCode deshabilitado |
| `QTPILLO_MCP_BACKOFFICE_URL` | origen HTTPS del backoffice al que redirige el navegador para `/autorizar-mcp` y `/confirmar-decision`; solo origen |
| `QTPILLO_MCP_OAUTH_ACCESS_TTL_SEGUNDOS` | 300 (60..900): vencimiento del access token opaco |
| `QTPILLO_MCP_OAUTH_REFRESH_TTL_SEGUNDOS` | 28800 (900..86400): vencimiento absoluto de la sesión/refresh |
| `QTPILLO_MCP_OAUTH_CODIGO_TTL_SEGUNDOS` | 120 (30..300): vida de la transacción y del código de autorización |
| `QTPILLO_MCP_CONFIRMACION_TTL_SEGUNDOS` | 600 (60..1800): ventana para confirmar una decisión |
| `QTPILLO_MCP_OAUTH_REDIRECTS_PERMITIDOS` | orígenes `https://` exactos (coma, sin ruta) a los que el registro dinámico de OAuth admite redirigir, además de loopback (`http://127.0.0.1:*`, `http://localhost:*`, `http://[::1]:*`, lo que usa OpenCode). Vacía = solo loopback |
| `QTPILLO_MCP_HOSTS_PERMITIDOS` | valores de `Host` admitidos en `/mcp` y `/mcp/opencode` (protección contra DNS rebinding; `host:*` = cualquier puerto). Vacía = el host de `QTPILLO_MCP_PUBLIC_URL` más loopback. Un despliegue HTTP sin `QTPILLO_MCP_PUBLIC_URL` y fuera de loopback debe definirla |
| `QTPILLO_MCP_MAX_CUERPO_BYTES` | 65536 (1024..1048576): cuerpo máximo de una petición MCP (413); las rutas OAuth tienen un tope fijo de 8 KiB |
| `FORWARDED_ALLOW_IPS` | proxies (IPs o redes CIDR, coma) de los que se acepta `X-Forwarded-For`; defecto `10.0.1.0/24`, la red overlay `dokploy-network` de Traefik; `*` rechazado |
| `QTPILLO_MCP_LOG_LEVEL` | `DEBUG`, `INFO` (defecto), `WARNING`, `ERROR` |

Una variable ausente o fuera de guarda aborta el arranque (código 2) nombrando la variable, nunca su valor; el `repr` de la configuración no lleva secretos. La clave de servicio de Supabase no existe en este proceso.

## Conexión

### stdio local (Innti en la misma máquina, Claude Desktop, Inspector)

```json
{
  "mcpServers": {
    "qtpillo": {
      "command": "<repo>/.venv/Scripts/python.exe",
      "args": ["-m", "qtpillo_mcp"],
      "env": {
        "QTPILLO_MCP_TRANSPORTE": "stdio",
        "QTPILLO_MCP_API_KEY": "<api key qtp_…>",
        "SUPABASE_URL": "https://<ref>.supabase.co",
        "SUPABASE_API_DB_URL": "<cadena del pooler como qtpillo_api>"
      }
    }
  }
}
```

En Linux/macOS el intérprete es `<repo>/.venv/bin/python`. Los logs van por stderr; stdout es el protocolo.

### HTTP streamable (Innti remoto, consola del backoffice)

```bash
QTPILLO_MCP_TRANSPORTE=http python -m uv run --frozen python -m qtpillo_mcp
curl http://127.0.0.1:8100/salud     # {"estado":"ok"}  (sin versiones: no se publica la huella del software)
```

Publicarlo solo detrás de un proxy con TLS 1.2+ (el servidor escucha en claro y solo confía en `X-Forwarded-*` de los proxies de `FORWARDED_ALLOW_IPS`). Toda respuesta lleva `Strict-Transport-Security: max-age=63072000; includeSubDomains`, `X-Content-Type-Options: nosniff`, `Referrer-Policy: no-referrer` y `X-Frame-Options: DENY`. En `/mcp` y `/mcp/opencode`, un `Host` fuera de `QTPILLO_MCP_HOSTS_PERMITIDOS` responde `421` y un `Origin` presente fuera de `QTPILLO_MCP_ORIGENES_PERMITIDOS` `403` (DNS rebinding), y un cuerpo mayor que `QTPILLO_MCP_MAX_CUERPO_BYTES` `413`, todo antes de autenticar. El transporte es sin estado (`stateless_http`): no hace falta `initialize` ni `Mcp-Session-Id`; cada `POST` autentica y se audita solo.

```http
POST /mcp HTTP/1.1
Authorization: Bearer qtp_<64 hex>
Content-Type: application/json
Accept: application/json, text/event-stream

{"jsonrpc":"2.0","id":1,"method":"tools/call","params":{"name":"consultar_expediente","arguments":{"numero_expediente":"QTP-2026-000123"}}}
```

La respuesta es `200 text/event-stream` con un evento `event: message` y `data: {"jsonrpc":"2.0","id":1,"result":{"content":[…],"structuredContent":{…},"isError":false}}`; un error de tool llega igual con `isError: true` y `content[0].text` = código. Sin api key válida: `401 application/json` `{"error":"invalid_token","error_description":"api_key_invalida","code":"api_key_invalida"}`. CORS (en la raíz: MCP, rutas OAuth y `/salud`) solo para `QTPILLO_MCP_ORIGENES_PERMITIDOS`: métodos `GET, POST, OPTIONS, DELETE`; cabeceras `Authorization, Content-Type, Accept, Mcp-Protocol-Version, Mcp-Session-Id`; expone `Mcp-Session-Id`; sin credenciales.

Para Innti basta registrar la URL `https://<host>/mcp` con la cabecera `Authorization: Bearer qtp_…`; las descripciones de las tools ya indican scope, límites, ejemplo de argumentos y errores. SSDD y Dei sin MCP usan el espejo REST o su mock: `npx @stoplight/prism-cli@5 mock -p 4010 packages/contracts/openapi/qtpillo-integracion.yaml`.

### OpenCode remoto (OAuth 2.1)

OpenCode se conecta al recurso `/mcp/opencode` con OAuth: la persona aprueba en el navegador y **nunca pega un JWT**.
El cliente de integración (la api key existente, con sus scopes) viaja en su propia cabecera. Para habilitarlo, el
servidor necesita `QTPILLO_MCP_PUBLIC_URL` y `QTPILLO_MCP_BACKOFFICE_URL`; sin ellas solo existe el canal legado.

Configuración de OpenCode (`QTPILLO_API_KEY` es la clave de cliente existente, fuera del repositorio):

```json
{"mcp":{"qtpillo":{"type":"remote","url":"https://<mcp>/mcp/opencode","headers":{"X-Qtpillo-Integracion-Key":"{env:QTPILLO_API_KEY}"}}}}
```

```bash
opencode mcp auth qtpillo      # abre el navegador: registro dinámico + PKCE S256
opencode mcp list              # estado de la conexión
opencode mcp logout qtpillo    # revoca el grant
```

`POST /mcp/opencode` sin bearer válido responde `401` con `WWW-Authenticate: Bearer resource_metadata="<público>/.well-known/oauth-protected-resource/mcp/opencode"` y `Cache-Control: no-store`, que es lo que activa el flujo.
Los endpoints son `/.well-known/oauth-protected-resource/mcp/opencode`, `/.well-known/oauth-authorization-server`,
`/oauth/register`, `/oauth/authorize`, `/oauth/token` y `/oauth/revoke`. Los access duran 5 min y el refresh rota sin
extender la sesión (8 h). Ningún token se guarda en claro: solo SHA-256.

- **Redirecciones.** El registro dinámico solo admite `redirect_uris` de loopback (`http://127.0.0.1:*`,
  `http://localhost:*`, `http://[::1]:*`) o de un origen de `QTPILLO_MCP_OAUTH_REDIRECTS_PERMITIDOS`; cualquier otra es
  `400 invalid_redirect_uri`. La regla se vuelve a aplicar al autorizar, al mostrar la transacción y al aprobar, así
  que un cliente registrado con otra redirección no la usa y nunca se redirige a ella (ni con un error).
- **Consentimiento informado.** `GET /oauth/transaccion/{transaccion}` (JWT de Supabase) devuelve
  `oauth_transaccion.v1`: `{valido, expira_en, cliente_nombre, redirect_host, redirect_loopback}`. `cliente_nombre` es
  el nombre que el cliente declaró (no verificado; saneado o `null`) y `redirect_host` el host al que vuelve el código.
- **Refresh y revocación.** El refresh solo rota para el `client_id` que lo obtuvo; presentar un refresh ya rotado
  revoca el grant completo y sus access (detección de reutilización), salvo el inmediatamente previo del mismo
  cliente en los 30 s que siguen a su rotación: dos refresh casi simultáneos reciben `invalid_grant` y el grant sigue. `/oauth/revoke` acepta el refresh o un access.
- **Cuerpos y fallos.** Las rutas OAuth leen como mucho 8 KiB (`413`, por `Content-Length` o por lo leído); `/oauth/token`
  y `/oauth/revoke` exigen `application/x-www-form-urlencoded`. Si cae la base o el JWKS responden `503
  temporarily_unavailable` con `code` (`base_datos_no_disponible`, `autenticacion_no_disponible`), nunca `401`.

Las tools `aprobar`/`rechazar` de este canal **no llevan `validador_jwt`**: la identidad es la sesión OAuth. La primera
llamada devuelve `confirmacion_requerida`; la persona abre `/confirmar-decision`, confirma el expediente y la acción, y
el agente reintenta la misma llamada dentro de la vigencia de la confirmación. Cancelar devuelve
`confirmacion_rechazada`. La confirmación se consume en la misma transacción que registra la decisión
(`registrar_decision_mcp_confirmada()`, lote 126): si la decisión falla sigue confirmada hasta vencer, y una aplicada
solo cubre la repetición idempotente de esa misma decisión (cualquier otra escritura vuelve a pedir confirmación). El
rol `validador`/`administrador` se sigue exigiendo en cada decisión.

### Probar con el Inspector

```bash
npx @modelcontextprotocol/inspector <repo>/.venv/Scripts/python.exe -m qtpillo_mcp                  # interfaz web
npx @modelcontextprotocol/inspector --cli <repo>/.venv/Scripts/python.exe -m qtpillo_mcp --method tools/list
npx @modelcontextprotocol/inspector --cli <repo>/.venv/Scripts/python.exe -m qtpillo_mcp --method tools/call \
  --tool-name verificar_integridad --tool-arg numero_expediente=QTP-2026-000123
```

con las variables de stdio en el entorno. En HTTP, el Inspector se conecta a `http://127.0.0.1:8100/mcp` con transporte *Streamable HTTP* y la cabecera `Authorization`.

### Demo en vivo

1. Administración → Clientes de integración: crear `innti-demo` con `expedientes:leer`, `integridad:verificar` y `estadisticas:leer` (y `expedientes:decidir` si la demo decide); copiar la clave.
2. Arrancar en HTTP; `GET /salud`.
3. `listar_reportes {"estado": ["en_revision"]}` → `consultar_expediente` de uno (placa enmascarada) → `verificar_integridad` (cadena íntegra).
4. `aprobar` sin `validador_jwt` → `validador_invalido`; con el access token de un validador de la sesión del backoffice → `decision_integracion.v1`; repetirla → `repetida: true`.
5. En `auditoria_log`, una fila `mcp.<tool>` por llamada, sin motivo ni JWT.

## Estructura y pruebas

`src/qtpillo_mcp/`: `configuracion.py`, `composicion.py` (servidor, app HTTP, adaptadores), `asgi.py` (cabeceras de seguridad, Host permitido, tope de cuerpo), `oauth.py` (broker OAuth de OpenCode), `autenticacion.py`, `errores.py`, `herramientas/` (una por módulo más `guia.py`), `middleware/` (`auditoria.py`, `limites.py`, `scopes.py`), `__main__.py`. Importa `qtpillo_dominio`, `qtpillo_adaptadores` y `qtpillo_contratos`; nunca otro servicio (`scripts/verificar_base.py`).

```bash
python -m uv run --frozen python -m pytest --import-mode=importlib -m "not integracion" services/mcp/tests -q
```

Sin red ni base: `fastmcp.Client` en memoria contra el servidor compuesto con los dobles de `packages/dominio/tests/dobles_dominio.py`, y `httpx.ASGITransport` sobre la app HTTP para `/salud`, CORS, cabeceras, Host, cuerpos acotados, OAuth y 401. Dentro de `pnpm verify`.

## Límites

- Webhooks salientes: fuera (un change propio).
- Canal de integración: solo `aprobar` y `rechazar`; `devolver` y `duplicado` no.
- Sesiones con estado, notificaciones del servidor y flujo `GET` SSE: no (transporte sin estado).
- La protección de host/origen del SDK MCP se aplica en la raíz (`HostsPermitidos`), porque FastMCP 3.2 crea el gestor de sesiones sin `security_settings`.

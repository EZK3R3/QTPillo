# Integración con Innti, SSDD y Dei

Cómo un sistema externo consulta expedientes de QTPillo, verifica su cadena de custodia, lee las métricas del piloto
y registra decisiones en nombre de un validador humano. Dos transportes sobre los mismos casos de uso de
`packages/dominio` (`casos_uso/integracion.py`): el servidor MCP (`services/mcp`, para agentes como Innti) y el espejo
REST `/v1/integracion/*` de la API (`services/api`, para SSDD y Dei). Los dos emiten el mismo catálogo cerrado de
errores y dejan una fila de auditoría por llamada. Decisiones de diseño: [decisiones.md](decisiones.md) §10
(DA-42 a DA-44, DA-49 a DA-53). Contratos: `packages/contracts` ([README](../../packages/contracts/README.md)).

QTPillo responde y, desde el CA `CA-webhook-saliente-ssdd`, también **avisa**: tras una decisión humana final
(`aprobado`/`rechazado`/`duplicado`) entrega al destino configurado un aviso firmado (§12). El resto de la integración
sigue siendo de consulta: el sistema externo consulta cuando lo necesita ([arquitectura.md](arquitectura.md) §11).

Innti aparece en dos papeles distintos. Aquí es **cliente** de QTPillo: consulta y decide por el MCP con su api key y
sus scopes. En el asistente conversacional es el **motor**: la API le envía texto minimizado por el gateway de Quipux
para responder dudas de la ciudadanía y del personal, sin api key de integración, sin expedientes ni datos personales
([asistente.md](asistente.md), DA-72).

## 1. Identidades

| identidad | quién es | cómo se presenta | qué verifica QTPillo |
|---|---|---|---|
| Cliente de integración | el sistema externo (Innti, SSDD, Dei, el simulador) | api key `qtp_<64 hex>`: `Authorization: Bearer` en HTTP (MCP y REST) o `QTPILLO_MCP_API_KEY` en stdio | `autenticar_cliente_integracion()` resuelve el SHA-256 de la clave contra `clientes_integracion` (activo, no vencido) y devuelve id, nombre y scopes; nunca el hash |
| Validador humano | una persona de QTPillo con rol `validador` o `administrador`, distinta del autor del reporte | su JWT de Supabase Auth: argumento `validador_jwt` (MCP) o cabecera `Qtpillo-Validador: Bearer <jwt>` (REST) | firma con el JWKS del proyecto (`ES256`), `aud`, `iss`, `exp`; la base fija `validador_id = auth.uid()` y el trigger de decisiones exige el rol y que no sea el autor |
| Referencia del operador | la etiqueta del operador en el sistema externo | `validador_ref` (MCP) o `Qtpillo-Validador-Ref` (REST), `^[A-Za-z0-9._:-]{1,80}$` | nada: solo llega a la auditoría y nunca sustituye al JWT |

La clave se emite en **Administración → Clientes de integración** (`/backoffice/admin/clientes`), se muestra una sola
vez y la base guarda su SHA-256 y el prefijo; rotar es emitir otra y desactivar la anterior, o fijar `expira_en`. El
servicio habla con la base como `qtpillo_api`; ninguna ruta de integración usa `service_role`. El JWT del validador se
verifica y se usa solo dentro de la transacción de la decisión: no se persiste, no se registra y no se devuelve.

Un agente no decide. Una api key sin el JWT de una persona con rol de validación no aprueba ni rechaza nada.

## 2. Scopes

| scope | habilita |
|---|---|
| `expedientes:leer` | `consultar_expediente`, `listar_reportes` |
| `expedientes:decidir` | `aprobar`, `rechazar` (además del JWT del validador) |
| `integridad:verificar` | `verificar_integridad` |
| `estadisticas:leer` | `estadisticas` |
| `datos_personales:leer` | en `consultar_expediente`, placa completa y ubicación; sin él la placa sale `ABC***` y `ubicacion = null` |

Un cliente sin el scope ve la herramienta en `tools/list` y recibe `scope_insuficiente` al llamarla. Nunca salen el
autor, su correo, el motivo de una decisión, la persona validadora ni URLs de evidencias, con ningún scope.

## 3. Herramientas MCP

| tool | argumentos | scope | salida |
|---|---|---|---|
| `consultar_expediente` | `numero_expediente` (`^QTP-[0-9]{4}-[0-9]{6}$`) | `expedientes:leer` | `expediente_integracion.v1` |
| `listar_reportes` | `estado?` (1..10 estados), `ciudad?` (≤ 80), `desde?`, `hasta?` (ISO 8601 con zona), `codigo_infraccion?` (`^[A-H][.][0-9]{2}$`), `limite` (1..100, defecto 20), `cursor?` (≤ 120) | `expedientes:leer` | `listado_reportes.v1` |
| `aprobar` | `numero_expediente`, `motivo` (10..2000), `codigo_confirmado`, `literal_confirmado?` (`^[a-z]$`), `validador_jwt` (≤ 4096), `validador_ref?` | `expedientes:decidir` + JWT | `decision_integracion.v1` |
| `rechazar` | `numero_expediente`, `motivo`, `categoria_motivo`, `validador_jwt`, `validador_ref?` | `expedientes:decidir` + JWT | `decision_integracion.v1` |
| `verificar_integridad` | `numero_expediente` | `integridad:verificar` | `verificacion_expediente.v1` |
| `estadisticas` | `origen` (`real` \| `simulado`, defecto `real`) | `estadisticas:leer` | `estadisticas_integracion.v1` |

El `outputSchema` de cada herramienta es el JSON Schema literal de `packages/contracts`. `aprobar` y `rechazar` son
idempotentes: la misma persona repitiendo la misma decisión por el mismo cliente recibe la decisión existente con
`repetida = true`, sin decisión, evento de custodia ni firma nuevos. La decisión nueva deja el evento
`decision_registrada` encadenado en la custodia del reporte; `decision_integracion.v1.custodia` trae su id, secuencia
y hash. Todo texto de los argumentos es dato: se valida por esquema y nunca se interpreta como instrucción ni se
interpola en SQL. El recurso `qtpillo://integracion/guia` repite scopes, errores y ejemplos para agentes.

Transporte HTTP: `POST /mcp` JSON-RPC sin estado (no hace falta `initialize` ni `Mcp-Session-Id`), `Accept:
application/json, text/event-stream`; la respuesta es `200 text/event-stream` con un `event: message` cuyo `data` lleva
`result.structuredContent` (salida del contrato) e `isError`. Un error de herramienta llega con `isError = true` y
`content[0].text` = código del catálogo. Sin api key válida: `401 application/json`
`{"error": "invalid_token", "error_description": "api_key_invalida", "code": "api_key_invalida"}`. `GET /salud` sin
autenticación: solo `{"estado": "ok"}` (ninguna versión de software). Antes de autenticar, en `/mcp` y `/mcp/opencode`:
un `Host` fuera de `QTPILLO_MCP_HOSTS_PERMITIDOS` es `421` y un `Origin` presente fuera de la lista CORS `403`
(protección contra DNS rebinding del SDK MCP), y un cuerpo mayor que `QTPILLO_MCP_MAX_CUERPO_BYTES` (64 KiB) `413`.
Toda respuesta del servidor lleva HSTS (`max-age=63072000; includeSubDomains`), `X-Content-Type-Options: nosniff`,
`Referrer-Policy: no-referrer` y `X-Frame-Options: DENY`.

## 4. Espejo REST

| operación | ruta | scope | éxito |
|---|---|---|---|
| consultar | `GET /v1/integracion/expedientes/{numero}` | `expedientes:leer` | 200 `expediente_integracion.v1` |
| listar | `GET /v1/integracion/reportes?estado=…&estado=…&ciudad&desde&hasta&codigo_infraccion&limite&cursor` | `expedientes:leer` | 200 `listado_reportes.v1` |
| decidir | `POST /v1/integracion/expedientes/{numero}/decisiones` con `decision_solicitud.v1` (`accion` `aprobar` \| `rechazar`) y `Qtpillo-Validador` | `expedientes:decidir` | 201 `decision_integracion.v1`; 200 si `repetida` |
| verificar | `GET /v1/integracion/expedientes/{numero}/integridad` | `integridad:verificar` | 200 `verificacion_expediente.v1` |
| estadísticas | `GET /v1/integracion/estadisticas?origen=real\|simulado` | `estadisticas:leer` | 200 `estadisticas_integracion.v1` |

Toda respuesta lleva `Cache-Control: no-store`; los errores son `application/problem+json` con `problema.v1`, cuyo
`code` es el del catálogo. Contrato: `packages/contracts/openapi/qtpillo-integracion.yaml` (subconjunto exportado de la
API con `exportar_openapi.py --integracion`, comparado en `pnpm verify`). El espejo REST no limita la frecuencia de
un cliente autenticado; el límite por cliente es del servidor MCP. Sí frena a quien no se autentica: una dirección que
acumula credenciales rechazadas (sin api key, mal formada o desconocida; por defecto 20 en 60 s,
`QTPILLO_API_RECHAZOS_POR_VENTANA` y `QTPILLO_API_RECHAZOS_VENTANA_SEGUNDOS`) recibe `429 limite_llamadas` con
`Retry-After` antes de autenticar, sin abrir conexión ni escribir en `auditoria_log`. Toda respuesta lleva además las
cabeceras de seguridad de la API (`Strict-Transport-Security`, `X-Content-Type-Options: nosniff`,
`Referrer-Policy: no-referrer`, `X-Frame-Options: DENY`, `Content-Security-Policy: default-src 'none'; frame-ancestors 'none'`).

## 5. Errores

| código | significado | HTTP (REST) |
|---|---|---|
| `api_key_invalida` | api key ausente, sin la forma `qtp_<64 hex>`, desconocida, desactivada o vencida | 401 (también en MCP HTTP) |
| `scope_insuficiente` | el cliente no tiene el scope de la operación | 403 |
| `validador_invalido` | falta el JWT del validador, es inválido, anónimo o sin rol de validación | 403 |
| `decision_autoevaluacion` | la persona validadora es la autora del reporte | 403 |
| `expediente_inexistente` | no hay un expediente con ese número | 404 |
| `decision_estado_invalido` | el expediente no admite esa decisión en su estado, o su score cambió | 409 |
| `contrato_invalido` | argumentos o cuerpo fuera del esquema | 422 |
| `limite_llamadas` | el cliente superó su ráfaga en el MCP (`QTPILLO_MCP_RPS`, `QTPILLO_MCP_BURST`); en REST, la dirección acumuló credenciales rechazadas | 429 + `Retry-After` |
| `error_interno` | fallo interno o de una dependencia, sin detalle | 500 / 502 |

Ningún error lleva trazas, SQL ni el valor rechazado.

## 6. Auditoría

Cada llamada de un cliente autenticado deja exactamente una fila en `auditoria_log`, también las denegadas, las de
argumentos fuera de forma, las limitadas y las que fallan (los rechazos de credenciales, sin cliente, se agregan: ver
abajo): `actor_tipo = 'integracion'`, `cliente_integracion_id`, `duracion_ms`, `resultado`
(`ok` o el código) y `detalle` con `numero_expediente`, `transporte` y, al decidir, `accion`, `hash_motivo` (SHA-256
del motivo), `validador_ref`, `repetida` y el estado de firma y sello. En las decisiones `actor_id` es el uid del
validador; en las lecturas es nulo. El JWT, la api key y el motivo en claro no se auditan ni se registran en logs.

| transporte | acción |
|---|---|
| MCP | `mcp.<tool>` (`mcp.consultar_expediente`, `mcp.listar_reportes`, `mcp.aprobar`, `mcp.rechazar`, `mcp.verificar_integridad`, `mcp.estadisticas`); `mcp.desconocida` cuando el nombre pedido no es ninguna de las seis; `mcp.recurso` al leer `qtpillo://integracion/guia`; `mcp.autenticacion` para la petición HTTP sin api key o bearer válidos y `mcp.oauth_token` para un canje o una rotación OAuth que no sirven (rechazos agregados: ver abajo); `mcp.oauth_autorizado` al aprobar una conexión de OpenCode |
| REST | `integracion.expediente_consultado`, `integracion.reportes_listados`, `integracion.decision_registrada`, `integracion.integridad_consultada`, `integracion.estadisticas_consultadas`, también cuando la api key falla (esos rechazos, agregados por dirección: ver abajo) |

**Rechazos de credenciales (REST y MCP).** Un cliente autenticado deja una fila por llamada. Los rechazos sin cliente
(en REST, api key ausente, mal formada o desconocida, o un cuerpo que FastAPI rechaza antes de autenticar; en el MCP,
el 401 de `/mcp` y `/mcp/opencode` y el `invalid_grant`/`invalid_request` de `/oauth/token`) pasan por
`qtpillo_adaptadores.rechazos.RegistroRechazos`, en memoria del proceso: se audita el primero de cada (dirección,
código) por ventana y los siguientes se cuentan y viajan como `detalle.rechazos_agregados = n` en la siguiente fila de
esa clave; lo que ninguna fila nueva recoge (la dirección deja de insistir, la clave sale del LRU de 10 000 o el
proceso se apaga) se escribe cada minuto en una sola fila por clave, con `resultado` = el código (también
`limite_llamadas` para los intentos bloqueados). Las filas con dirección, al momento o del volcado, comparten un
presupuesto de `QTPILLO_API_RECHAZOS_AUDITADOS_POR_MINUTO` (600) por minuto en todo el proceso; con el presupuesto
agotado, la cuenta pasa a un acumulado sin dirección que se escribe en una sola fila por (código, acción). La cuenta no
se pierde y cien peticiones sin credencial dejan como mucho tres filas append-only de 365 días. Una dirección que agota sus rechazos
en la ventana recibe `429 limite_llamadas` con `Retry-After` antes de autenticar, sin conexión ni fila. En el MCP el
registro es propio del proceso MCP y sus topes son `QTPILLO_MCP_RECHAZOS_POR_VENTANA` (20),
`QTPILLO_MCP_RECHAZOS_VENTANA_SEGUNDOS` (60) y `QTPILLO_MCP_RECHAZOS_AUDITADOS_POR_MINUTO` (600); la dirección del freno
es la de la auditoría (una IPv6 cuenta por su /64).

El nombre de la herramienta lo elige el cliente, así que nunca entra en `accion` (la base solo admite
`^[a-z_.]{3,60}$`): la acción es fija y el nombre solo aparece en `detalle.herramienta` cuando es un identificador
de hasta 40 caracteres. Enumerar herramientas (`tools/list`) no es actividad sobre un expediente y no deja fila.

El espejo REST y el MCP sobre HTTP streamable registran además el origen de red en las columnas `ip` y `user_agent`:
la IP del cliente y el user agent recortado a 200 caracteres. En el MCP la IP es la del par TCP salvo cuando ese par
es un proxy de `FORWARDED_ALLOW_IPS` (Traefik, red `10.0.1.0/24` por defecto), que fija la de `X-Forwarded-For`; de
cualquier otro origen esa cabecera se ignora, porque el cliente la controla. En el espejo REST la IP es la última
entrada de `X-Forwarded-For` (la que agrega Traefik) o el par TCP, la misma regla con la que la API limita
(`qtpillo_api.seguridad.red`); uvicorn arranca con `--proxy-headers` y solo confía en `FORWARDED_ALLOW_IPS`
(`10.0.1.0/24` en la imagen). Un valor que no es una IP se guarda nulo.
Ninguna otra cabecera se registra, nada de esto entra en `detalle` y la retención anula ambas columnas a los 90 días.
En stdio no hay origen de red y las columnas quedan nulas.

`verificar_integridad` deja además la fila `verify.publico` que registra `verificar_expediente()` en la base. La
consola del backoffice muestra la auditoría de integración con `accion` `integracion.*` o `mcp.*`, sin seleccionar
`ip`, `user_agent`, `actor_id` ni `detalle`; al validador le filtra las llamadas en las que participó.

## 7. Conexión

**Innti por MCP.** Local, por stdio, con la clave en el entorno del proceso:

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

Remoto, por HTTP streamable: la URL `https://<host>/mcp` con la cabecera `Authorization: Bearer qtp_…`. El servidor
(`QTPILLO_MCP_TRANSPORTE=http`) escucha en claro y solo se publica detrás de un proxy con TLS 1.2+; stdio es solo local.
CORS solo para los orígenes de `QTPILLO_MCP_ORIGENES_PERMITIDOS` (la consola del backoffice), nunca `*`, y en la raíz:
cubre el MCP, las rutas OAuth y `/salud`.

**SSDD y Dei por REST.** `https://<api>/v1/integracion/*` con `Authorization: Bearer qtp_…` y, al decidir,
`Qtpillo-Validador: Bearer <jwt>`. Para desarrollar sin QTPillo: `npx @stoplight/prism-cli@5 mock -p 4010
packages/contracts/openapi/qtpillo-integracion.yaml` sirve los ejemplos del contrato (200 con el ejemplo, 401 sin api
key).

Variables y arranque de cada servicio: [instalacion.md](../instalacion.md) §7 (API), §8 (MCP) y §9 (simulador externo);
detalle de cada uno en `services/mcp/README.md` y `services/sim-externo/README.md`.

## 8. Escenarios de integración

Un escenario es lo que un sistema externo hace de principio a fin, con el resultado que debe obtener por cada
transporte. Cada uno es un archivo `packages/contracts/examples/escenarios/<nombre>.json` que cumple
`escenario_integracion.v1`; es la fuente única del simulador externo (`services/sim-externo`) y de los escenarios de
un clic de la consola del backoffice, que los ejecutan con la misma semántica:

1. **Variables.** Un argumento `${variable}` se resuelve con `random.Random(semilla)` del escenario (o la semilla
   dada): `expediente_inexistente` = `QTP-0000-NNNNNN` (el primer número de la semilla); `expediente` = el expediente
   designado (en la consola, `integracion_demo.expediente_demo`) o, sin él y solo para leer, uno elegido con la
   semilla entre los que devuelve `listar_reportes(limite = 100)` ordenados por número; `codigo_expediente` = el
   código de la clasificación de la última consulta correcta de `${expediente}`. Misma semilla y mismos datos, mismas
   peticiones en el mismo orden.
2. **Credencial.** `cliente` (la api key del sistema externo), `restringida` (la de un cliente sin
   `estadisticas:leer`) o `invalida` (`qtp_` + SHA-256 derivado de la semilla: forma válida, clave inexistente). Los
   escenarios nunca contienen claves ni JWT.
3. **Validador.** En `aprobar` y `rechazar`: `sesion` envía el JWT del validador (el simulador lo obtiene por
   *password grant*; la consola usa el de la sesión actual) y `ausente` no envía ninguno.
4. **Escritura.** Un paso con `escribe = true` solo corre sobre un expediente designado y, en la consola, tras la
   confirmación de la persona.
5. **Repetición.** `repetir` lanza N llamadas idénticas en paralelo. Con `espera.codigo`, el paso cumple si al menos
   una trae ese código y las demás terminan bien; con `espera.resultado`, todas deben cumplirlo.
6. **Evaluación.** `espera.<transporte>` declara `codigo` del catálogo o `resultado` (contrato de salida que la
   respuesta cumple y `campos` exactos por ruta con puntos), `http_estado` en REST, `auditoria_accion` de la fila que
   la llamada deja y, en decisiones nuevas, `custodia_evento`.

| escenario | qué comprueba |
|---|---|
| `consultar_expediente` | expediente minimizado del contrato |
| `listar_por_ciudad_estado` | listado filtrado por estado y ciudad |
| `verificar_integridad` | cadena de custodia íntegra |
| `decidir_con_validador` | sin JWT, `validador_invalido`; con JWT, decisión y evento `decision_registrada` |
| `estadisticas` | métricas reales y conteos |
| `error_api_key_invalida` | 401 `api_key_invalida` auditado |
| `error_scope_faltante` | `scope_insuficiente` auditado |
| `error_expediente_inexistente` | `expediente_inexistente` al consultar y al verificar |
| `decision_repetida_idempotente` | la repetición devuelve `repetida = true` |
| `rate_limit` | una ráfaga de 30 llamadas en paralelo recibe `limite_llamadas` en el MCP; REST no limita a un cliente autenticado |

Los dos escenarios que deciden envían la misma aprobación (mismo motivo y código) sobre el mismo expediente: una
corrida completa registra como mucho una decisión real. `rate_limit` es el último del orden del contrato porque agota
el cupo del cliente.

El simulador es un cliente real (DA-43): SDK cliente oficial de MCP y `httpx`, api key y JWT solo por entorno y en
memoria, sin acceso a la base y sin código de QTPillo salvo los contratos. Informa la fila de auditoría que el servidor
debe haber escrito; comprobarla es mirar `auditoria_log` (la consola la muestra). El receptor local
(`127.0.0.1`, `POST /recibir`, `GET /recibido`) guarda lo que el sistema externo recibió en cada paso.

**Modo demo** (DA-53). La configuración `integracion_demo` (`integracion_demo.v1`: `version`, `activo`,
`cliente_demo?`, `expediente_demo?`, `ocultar` ⊆ {`rotar_clave`, `desactivar_cliente`, `rechazar`,
`playground_libre`}) se publica con `publicar_configuracion` desde **Administración → Configuraciones**. Con
`activo = true` la consola muestra los escenarios de un clic sobre `expediente_demo` y oculta las opciones de
`ocultar`; con `activo = false` o sin la fila, los escenarios de un clic no aparecen.

`ocultar` es presentación: recorta lo que la consola ofrece durante una demostración, no es una barrera. Quien puede
hacer una acción sigue pudiendo hacerla por otro camino. La barrera real es la de siempre: los scopes de la api key,
la RLS de la base, el JWT del validador humano y la confirmación de la persona antes de escribir.

## 9. Consola de integración del backoffice

`/backoffice/integracion` (validador y administrador) es la cara visible de esta normativa: llama a las mismas seis
herramientas que un sistema externo, por MCP o por el espejo REST, y enseña el rastro que deja cada llamada. Detalle
de implementación en [`apps/web/.../backoffice/integracion/README.md`](../../apps/web/src/app/funcionalidades/backoffice/integracion/README.md)
y en [`web.md`](web.md) §3 y §8.

| sección | quién | qué muestra |
|---|---|---|
| Salud (`/backoffice/integracion`) | V, A | `GET <PUBLIC_API_URL>/v1/salud` y `GET <PUBLIC_MCP_URL>/salud` (estado y latencia; el MCP no publica versiones) con sondeo cada `pollingMs`, más la última llamada auditada |
| Auditoría (`auditoria`) | V, A | filas `integracion.*` y `mcp.*` por cliente, resultado y rango ≤ 31 días |
| Clientes (`clientes`) | A | la misma sección de administración: alta, rotación y activación, con la api key visible una sola vez |
| Playground (`playground`) | A | invocar cualquier herramienta con argumentos generados desde el contrato |
| Escenarios (`escenarios`) | A + modo demo | los diez escenarios de §8, de un clic, con lo esperado frente a lo obtenido |

**Identidades.** La consola usa dos credenciales distintas y ninguna se guarda: la **api key del cliente de
integración**, que la persona escribe y vive solo en un signal de la pestaña (nunca en almacenamiento, URL ni
registro; en pantalla, enmascarada) y desaparece al salir de la ruta; y el **JWT de la sesión del validador**, que
solo acompaña a `aprobar` y `rechazar`. Las lecturas de `auditoria_log`, `configuraciones` y `custodia_eventos` van
por PostgREST con la sesión del usuario y su RLS.

**Trazabilidad.** Cada llamada se dibuja en cuatro hitos: petición (destino y nombres de los argumentos, nunca sus
valores sensibles) → respuesta (código del catálogo traducido a `INT-*`, duración y estado HTTP) → fila de
`auditoria_log` → evento de la cadena de custodia cuando lo hay. Así se ve, sin salir de la pantalla, que una
decisión tomada por un sistema externo queda auditada y encadenada.

**Privacidad (E6).** La consulta de auditoría nunca pide `ip`, `user_agent`, `actor_id` ni `detalle`. Un validador
solo ve las llamadas en las que él decidió: se filtra por `actor_id = su uid` sin seleccionar la columna, y su RLS
además solo le muestra filas ligadas a un expediente.

**Escrituras.** Las únicas son `aprobar` y `rechazar`, siempre con confirmación modal que resume expediente,
transporte y acción. En los escenarios, cada paso que escribe pide su propia confirmación y solo actúa sobre
`integracion_demo.expediente_demo`. La consola no rota claves, no desactiva clientes ni publica configuraciones por
su cuenta: eso vive en Administración y pasa por sus RPC auditadas.

**Contenido externo como dato.** Una respuesta correcta se valida contra su JSON Schema antes de pintarla; si no lo
cumple, se dice. Un código fuera del catálogo se muestra como `INT-DESCONOCIDO` sin inventar una causa.

**Configuración.** `PUBLIC_MCP_URL` es la URL base del servidor MCP; su origen debe estar en `connect-src` de la CSP
(lo exige la guarda de entorno) y el MCP debe llevar el origen del backoffice en `QTPILLO_MCP_ORIGENES_PERMITIDOS`.
Sin la variable, la consola funciona solo por REST y lo dice nombrándola.

## 10. OpenCode remoto OAuth

El canal heredado (§1–§9) no cambia: `/mcp` sigue usando `Authorization: Bearer qtp_…`, stdio su `QTPILLO_MCP_API_KEY`
y el espejo REST su par de cabeceras. Encima se añade un **canal exclusivo para OpenCode** en `/mcp/opencode` que evita
copiar un JWT al chat: la persona se identifica con OAuth 2.1 en el navegador y el cliente de integración sigue
viajando en su propia cabecera.

**Dos credenciales, dos canales.** En `/mcp/opencode`, `Authorization: Bearer qto_…` es **solo** el token OAuth de la
persona y `X-Qtpillo-Integracion-Key: qtp_<64 hex>` es **solo** el cliente de integración, que determina los scopes
como en el canal legado. Nunca se multiplexan; la api key del cliente se autentica una vez por petición y no se
registra. El JWT de Supabase se usa únicamente durante la aprobación web y se descarta: no se persiste ni se devuelve.

**Flujo OAuth 2.1.** OpenCode descubre el recurso con `WWW-Authenticate: Bearer resource_metadata="<público>/.well-known/oauth-protected-resource/mcp/opencode"`,
hace registro dinámico (`POST /oauth/register`), abre `GET /oauth/authorize` con `response_type=code`, `state` y
`code_challenge` S256, y la persona aprueba en `/autorizar-mcp`. El canje `POST /oauth/token` es de un solo uso y el
`refresh_token` rota sin extender el grant absoluto. Tokens opacos; en la base solo hay SHA-256.

**Redirecciones.** El registro dinámico solo admite `redirect_uris` de loopback (`http://127.0.0.1:*`,
`http://localhost:*`, `http://[::1]:*`, lo que usa OpenCode) o de un origen `https://` exacto de
`QTPILLO_MCP_OAUTH_REDIRECTS_PERMITIDOS`. La regla se vuelve a aplicar al autorizar, al mostrar la transacción y al
aprobar: una redirección que ya no se admite nunca recibe un código ni un error. Así un tercero no puede registrar
una URL propia y pedir a una persona de QTPillo que «conecte» su cuenta para quedarse con el código.

**Consentimiento informado.** `GET /oauth/transaccion/{transaccion}` devuelve `oauth_transaccion.v1`: `valido`,
`expira_en`, `cliente_nombre` (el nombre que declaró el cliente, no verificado, saneado o `null`), `redirect_host` (el
host al que volverá el código) y `redirect_loopback`. La pantalla `/autorizar-mcp` los muestra antes de aprobar.
Aprobar deja la fila `mcp.oauth_autorizado` en `auditoria_log` (persona, `oauth_client_id`, nombre declarado y host de
retorno; nunca código, transacción ni token).

**Refresh y revocación.** El refresh solo rota para el `client_id` que lo obtuvo. Presentar un refresh ya rotado
revoca el grant completo y todos sus access (detección de reutilización: una copia robada y la legítima no conviven),
salvo el refresh inmediatamente previo del mismo cliente en los 30 s que siguen a su rotación: es la carrera de dos
refresh casi simultáneos, que recibe `invalid_grant` sin revocar.
`POST /oauth/revoke` acepta el refresh o un access del grant y lo revoca entero.

**Límites del broker.** `POST /oauth/register` y `GET /oauth/authorize` (escrituras sin credencial) tienen un cupo por
dirección y minuto (`QTPILLO_MCP_OAUTH_ANONIMAS_POR_MINUTO`, 30); pasado, `429`. Las rutas OAuth leen como mucho 8 KiB (`413` por `Content-Length` o por lo leído) antes de
interpretar el cuerpo; `/oauth/token` y `/oauth/revoke` exigen `application/x-www-form-urlencoded`. Una caída de la
base o del JWKS es `503 temporarily_unavailable` con `code` (`base_datos_no_disponible`, `autenticacion_no_disponible`),
nunca un `401` que haría creer al cliente que su credencial es inválida.

| elemento | valor |
|---|---|
| código de autorización | 2 min, uso único, PKCE S256 |
| access token | 5 min (`QTPILLO_MCP_OAUTH_ACCESS_TTL_SEGUNDOS`) |
| refresh / sesión | 8 h absolutas (`QTPILLO_MCP_OAUTH_REFRESH_TTL_SEGUNDOS`), con rotación |
| confirmación de decisión | 10 min (`QTPILLO_MCP_CONFIRMACION_TTL_SEGUNDOS`) |

**Confirmación humana por operación.** `aprobar`/`rechazar` por OpenCode no llevan `validador_jwt`. La primera llamada
crea una confirmación pendiente ligada a uid OAuth + cliente + expediente + acción + SHA-256 del cuerpo canónico y
devuelve `confirmacion_requerida`; la persona confirma en `/confirmar-decision` y el agente reintenta **la misma**
llamada. Cancelar devuelve `confirmacion_rechazada`. Una confirmación cancelada, vencida o de otro cuerpo nunca
permite escribir; ninguna confirmación escribe `decisiones` ni custodia por sí sola.

La confirmación se consume en la **misma transacción** que registra la decisión
(`registrar_decision_mcp_confirmada()`): solo una confirmada y vigente del intento exacto habilita la escritura y
queda `aplicada` con el `decision_id` de esa decisión. Si la decisión falla (score cambiado, estado, rol), la
transacción entera se revierte y la confirmación sigue confirmada hasta su vencimiento. Una aplicada solo cubre la
repetición idempotente de la misma decisión ya registrada (`repetida = true`); cualquier otra escritura deja una
pendiente nueva y responde `confirmacion_requerida`.

**Roles y scopes intactos.** La conexión exige una cuenta real (no anónima), pero el rol `validador`/`administrador`
se sigue exigiendo en la transacción de cada decisión: una cuenta sin rol puede leer según su api key y recibe
`validador_invalido` al decidir. Una revocación de rol bloquea la siguiente decisión.

**Códigos nuevos.** El catálogo suma `confirmacion_requerida` (409) y `confirmacion_rechazada` (403); el resto
conserva sus códigos. La guía en `qtpillo://integracion/guia` explica la recuperación.

**Preservación del legacy.** Sin `QTPILLO_MCP_PUBLIC_URL`/`QTPILLO_MCP_BACKOFFICE_URL` el servidor sirve solo el canal
legado. OpenCode no altera `/mcp`, REST ni stdio; ver §7 y `services/mcp/README.md`.

## 11. Límites

- Sin webhooks salientes hacia destinos distintos del configurado; el aviso saliente (§12) es la única llamada que
  QTPillo inicia. Sin sesiones MCP con estado (flujo `GET` SSE, reanudación).
- Por integración solo se aprueba o se rechaza; `devolver` y `marcar_duplicado` son del backoffice.
- El límite de llamadas por cliente es del MCP; el espejo REST solo frena, por dirección y antes de la base, a quien
  acumula credenciales rechazadas.
- Datos personales solo con `datos_personales:leer`, y aun así nunca autor, motivo, validador ni URLs de evidencias.
- stdio solo en local; HTTP solo detrás de TLS 1.2+.
- El simulador y la consola no leen la base con privilegios: la consola lee `auditoria_log`, `configuraciones` y
  `custodia_eventos` con la sesión del usuario (RLS); el simulador no lee la base.
- La consola no ejecuta el CLI del simulador: los escenarios de un clic corren en el navegador con la misma
  definición, y su generador de valores por semilla es propio (reproducible dentro de la consola, no bit a bit con
  el del simulador).

## 12. Webhooks salientes (aviso de decisión final)

Cambio de alcance `CA-webhook-saliente-ssdd`. Cuando una persona validadora registra una decisión que deja el
expediente en `aprobado`, `rechazado` o `duplicado`, QTPillo genera un **aviso** y lo entrega al destino configurado.
`recibido`, `en_analisis`, `error_analisis`, `en_revision`, `devuelto`, `purgado`, el `descartado` automático del
worker y `omitido` **no** generan aviso: la notificación representa la decisión humana, no el fin del análisis.

**Contrato `aviso_decision.v1`.** Cinco bloques cerrados, `additionalProperties: false`: `sobre` (versión, `aviso_id`
estable entre intentos, número de expediente, estado notificado e instante), `recomendacion` (disponibilidad + código,
literal, confianza, puntaje, banda o sugerencia), `decision` (acción, instante, código confirmado y categoría), `vehiculo`
(disponibilidad + tipo, placa, placa legible, marca y color) e `integridad` (referencia del evento de custodia:
`evento_id`, `secuencia`, `hash`; sello opcional). Los opcionales sin valor se omiten (nunca `null`). **Nunca** viajan
el motivo en texto libre, la identidad del validador, el propietario, imágenes, ubicación exacta ni el snapshot RUNT.

**Firma.** Ed25519 detached sobre el cuerpo canónico, con separación de dominio: se firma `qtpillo.webhook.v1:` seguido
de los 32 bytes del SHA-256 del cuerpo canónico. Se reutiliza la clave vigente de custodia; la cabecera
`X-Qtpillo-Firma` lleva `ed25519 kid=<id> huella=<hex64> sig=<base64>` y `X-Qtpillo-Hash-Cuerpo` el hex del hash. Es
distinta de la firma del evento de custodia y su verificación es opcional para el destinatario; si QTPillo no puede
firmarla, no transmite y el resultado queda `no enviado`.

**Destino y reintentos.** El destino es `configuraciones.webhook_saliente` (`mock` o `real`, publicado solo por
`publicar_configuracion`, DA-17). El `mock` se despliega también en producción, responde aleatoriamente éxito o fallo y
**no** redirige al destino real. Cada aviso admite **tres intentos en total** con el mismo `aviso_id`: el intento 1 va
en línea tras la decisión (fuera de su transacción) y los intentos 2-3 los reintenta el worker con backoff fijo de 60 s
y 300 s (`SELECT ... FOR UPDATE SKIP LOCKED`). Agotados, queda terminalmente `no enviado`, sin revertir la decisión. El
worker **reconcilia** las decisiones notificables que quedaron sin aviso (caída entre la decisión y el hook) creando el
aviso pendiente, idempotente por `(reporte_id, evento_id)`.

**Auditoría.** `GET /v1/integracion/avisos` (filtros `resultado`/`destino`/`desde`/`hasta`, cursor opaco, `limite`) y
`GET /v1/integracion/avisos/conteos` (`{enviados, no_enviados, pendientes}`), con api key y JWT de validador; la RLS es
la barrera. La sección **Envíos** de la consola muestra los conteos y un listado paginado de **ocho filas por página**
con detalle expandible (nunca claves privadas). Un expediente omitido no aparece como envío fallido: no generó aviso.

### 12.1 Operación manual y estadísticas (CA-avisos-envio-manual)

Cambio de alcance `CA-avisos-envio-manual`. La operación diaria vive en **Integración → Envíos**: consultar, enviar,
reintentar y ver el resultado, junto con las estadísticas del período. La vía manual es una intervención humana
**separada del presupuesto automático**: no consume ni amplía los tres intentos del worker.

- **`no_enviado` recuperable.** Un aviso con los tres intentos automáticos agotados deja de ser un callejón sin
  salida: significa «falló; recuperable por acción humana explícita». El historial previo no se borra y la UI nunca lo
  presenta como éxito; siempre ofrece el reintento individual a quien está autorizado.
- **Operaciones (api key + JWT de validador o administrador; el resto 403 sin efecto ni auditoría exitosa):**
  - `POST /v1/integracion/avisos/{aviso_id}/enviar` — solo un aviso `pendiente`; un aviso `enviado` responde 422
    `aviso_no_reenviable` (no hay reenvío ordinario).
  - `POST /v1/integracion/avisos/enviar` — masivo con `{aviso_ids, confirmado:true}`; **sin** `confirmado:true`
    responde 422 `confirmacion_requerida` y no envía nada. Devuelve `{lote_id, resultados:[{aviso_id, ok,
    http_status, causa_visible}]}` sin ocultar parciales.
  - `POST /v1/integracion/avisos/{aviso_id}/reintentar` — recupera un `no_enviado` (o un `pendiente` con fallo
    previo) aunque haya agotado los tres automáticos; usa el destino vigente al momento del intento.
  - `GET /v1/integracion/avisos/{aviso_id}/historial` — historial con el origen **distinguido** (`auto` del worker,
    `manual` con actor, hora y resultado).
  - `GET /v1/integracion/avisos/estadisticas?desde=&hasta=` — `{pendientes, enviados, fallidos, por_destino,
    por_causa}` contados por `actualizado_en` en el período. `desde`/`hasta` son obligatorios (la API no impone un
    período de negocio; la vista propone un rango técnico inicial de 30 días, siempre cambiable).
- **Persistencia y auditoría.** `avisos_intervenciones_manuales` es append-only y guarda `actor (sub/rol)`, hora,
  resultado, `http_status` y `causa_visible`; el envío masivo añade una entrada agregada
  `webhook.envio_masivo_iniciado/completado` con `lote_id` y conteo. La vía manual **nunca** toca
  `avisos_salientes.intentos`; si el fallo manual deja el aviso `pendiente`, el worker puede seguir reintentándolo.
- **Scopes, auditoría y límites en la API.** Las rutas de avisos van por `RutaIntegracion`, como el resto del espejo
  REST: `Cache-Control: no-store` en toda respuesta (también errores), errores `problema.v1` y el freno de rechazos de
  api key por dirección. Consultar (listado, conteos, estadísticas, historial) exige el scope `expedientes:leer`;
  enviar, reintentar y el envío masivo, `expedientes:decidir` (sin el scope, 403 `scope_insuficiente` antes de mirar
  el JWT). Cada llamada deja una fila en `auditoria_log` (`integracion.avisos_listados`, `integracion.avisos_contados`,
  `integracion.avisos_estadisticas_consultadas`, `integracion.aviso_historial_consultado`,
  `integracion.aviso_enviado_manual`, `integracion.aviso_reintentado_manual`, `integracion.avisos_envio_masivo`) con el
  cliente, el validador (`actor_id`), la duración y el desenlace (`ok` o el código). El lote del envío masivo admite
  como mucho 50 avisos (422) y los envíos manuales cuentan por validador: 200 avisos en 10 minutos y 300 por minuto en
  el proceso (`QTPILLO_API_AVISOS_MANUALES_*`; 429 `limite_llamadas` con `Retry-After`; un lote que no cabe no envía
  nada). El aviso de un reporte purgado no se reenvía: 409 `reporte_purgado` (en el masivo, `motivo: reporte_purgado`).
  Antes de entregar, la vía manual reclama el aviso en modo manual (`reclamar(aviso_id, manual=True)`: un
  `pendiente` o un `no_enviado`, sin esperar el siguiente intento automático ni su tope) para que nunca lo entreguen
  dos procesos a la vez; `registrar_intervencion_manual` lleva ese reclamo, que la base valida y libera. El orden es
  reclamo → entrega → intervención. Si otro proceso tiene un reclamo vigente, o el aviso ya se envió o se purgó, 409
  `aviso_ocupado` (en el masivo, `motivo: aviso_ocupado`) y nada se envía. Si el cupo de entregas salientes del
  proceso está lleno, la entrega no se intenta (`destino_ocupado`): la vía manual responde 503 `destino_ocupado` con
  `Retry-After` (en el masivo, `motivo: destino_ocupado`) sin registrar intervención, y el envío en línea tras decidir
  no registra intento y deja el aviso pendiente para el worker. En los dos casos el reclamo se suelta al momento
  (`liberar`), así que el aviso puede tomarse de nuevo sin esperar a que venza. Los errores de la base (`aviso_sin_reclamo`,
  `aviso_purgado`, `aviso_transicion_invalida`, `aviso_inexistente`) salen como `aviso_ocupado`,
  `reporte_purgado`, `aviso_no_reenviable` y `aviso_no_encontrado`.
- **Causa sin secretos.** La causa visible se normaliza a `destino_no_disponible`, `timeout`, `firma_no_disponible`,
  `http_5xx`, `http_4xx`, `red` o `desconocido`. Nunca se expone la api key, el JWT, el cuerpo ni una URL con secreto;
  el detalle técnico completo queda solo en los logs del servidor.

**Demostración de entrega HTTP real.** Con `destino: real` y una URL alcanzable (por ejemplo
`POST /v1/integracion/saliente/mock`), la entrega recorre los **adaptadores reales** (`PublicadorHttp` con `httpx`) a
través de la API y el receptor registra la petición con las cabeceras `X-Qtpillo-*`; el resultado se ve en Envíos. Esto
acredita **HTTP efectivo** y el recorrido de los adaptadores por la API. La selección `destino: mock` (publicador
in-process) **no** constituye evidencia de HTTP. Esta prueba **no** acredita interoperabilidad con el servicio externo
SSDD/Dei.

**GAP.** El contrato saliente es una propuesta de QTPillo sin validar con SSDD/Dei; la autenticación del destino real y
el intercambio de claves públicas se acuerdan antes de habilitarlo. La demostración desplegada requiere una URL
alcanzable publicada por `publicar_configuracion`; sin ella, la demo end-to-end se declara incompleta (no se finge con
el mock in-process).

## 13. Ficha integrada del vehículo (RUNT y SIMIT)

DA-96. El expediente del personal muestra la ficha integrada del vehículo objetivo: registro RUNT del vehículo
(identificación, características, registro con limitaciones, SOAT y revisión técnico-mecánica), propietario, licencia
de conducción del propietario y estado de cuenta SIMIT (contrato `ficha_integrada.v1`).

**Ruta.** `GET /v1/reportes/{reporte_id}/ficha-integrada` (`obtenerFichaIntegrada`, JWT de Supabase Auth). Solo
validación y administración: el caso de uso lee el rol de `perfiles` con el JWT antes de tocar el expediente, porque la
RLS deja al autor leer el vehículo de su propio reporte. Ciudadanía y sesiones anónimas reciben 403 `no_autorizado`;
un reporte que no existe o no se ve, 404 `reporte_no_encontrado`; una base caída, 502 `base_datos_no_disponible`. La
placa sale de la fila `es_objetivo` de `vehiculos_reporte`, nunca del cliente: sin fila objetivo o sin placa legible
la respuesta es 200 con `estado: sin_placa` y no se consulta ninguna fuente. Toda respuesta lleva
`Cache-Control: no-store`; la ficha se compone en cada consulta y no se guarda.

**Puerto.** `qtpillo_dominio.puertos.ProveedorRegistros`: `nombre`, `simulado` y
`consultar(placa, ContextoRegistros) -> FichaRegistros`, una `SeccionRegistro(estado, datos)` por fuente
(`runt_vehiculos`, `runt_personas`, `runt_licencias`, `simit`) con estado `ok`, `sin_resultado` (la fuente no tiene
registro; la licencia de una persona jurídica) o `no_disponible`. El contexto lleva solo lo del expediente: tipo
observado o declarado, color, marca y clase observados con su confianza, color, marca y `runt_snapshot` registrales
persistidos, la ciudad del reporte y la fecha de referencia (hoy en Bogotá); nunca un dato de la persona. El dominio
arma el documento (`estado`, `simulado`, `fuentes` con `modo`, `consultado_en`), valida cada sección por separado
contra el contrato (la que no cumple se descarta y su fuente queda `no_disponible`) y el documento completo al final.
Si el proveedor falla entero, las cuatro fuentes quedan `no_disponible` y el expediente sigue respondiendo.

**Proveedor simulado.** `qtpillo_adaptadores.registros_simulados.RegistrosSimulados`, elegido por
`QTPILLO_REGISTROS_PROVEEDOR=simulado` (defecto y único valor admitido) con `QTPILLO_REGISTROS_SEMILLA`. Sin red;
datos inventados, modestos y deterministas por placa (un generador por sección derivado de
`sha256("<semilla>:<placa>:<seccion>")`), coherentes con el formato de la placa, el tipo y lo observado, para que la
ficha no contradiga lo que ve el validador. Entidades ficticias «de demostración», teléfonos con 555 y correos
`.example`; comparendos solo con códigos y descripciones del catálogo vigente y un valor de demostración por código
(QTPillo no calcula multas). Declara `simulado = true` y cada fuente `modo: simulado`.

**Conectar un proveedor real.** Un adaptador nuevo en `packages/adaptadores` que implemente `ProveedorRegistros` con
`simulado = false` (las fuentes salen `modo: real`), traduzca la respuesta de cada sistema a su sección de
`ficha_integrada.v1` y devuelva `no_disponible` en la fuente que no responda en su plazo; se registra en
`crear_proveedor_registros` con un nombre nuevo de `QTPILLO_REGISTROS_PROVEEDOR`. La ruta, el contrato y la web no
cambian. Antes de conectarlo: base jurídica, convenio o encargo con cada fuente, aviso y estudio de impacto
actualizados (riesgo R33, acción A35).

**Auditoría.** Una fila de `auditoria_log` por desenlace: `accion = consultar_ficha_integrada`, actor el usuario,
`objeto_tipo = reporte` con su id, `reporte_id` cuando el reporte se leyó y `detalle = {proveedor, estado, fuentes:
{sistema: estado}}` (`no_autorizado` y `reporte_no_encontrado` también quedan). Nunca la placa ni un dato de la ficha.

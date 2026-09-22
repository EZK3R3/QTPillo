# services/sim-externo — simulador de SSDD/Dei (cliente externo real)

Hace de sistema externo frente a QTPillo: con una api key de integración ejecuta los escenarios de
`packages/contracts/examples/escenarios/` contra el servidor MCP (HTTP streamable, SDK cliente oficial `mcp`) y contra
el espejo REST `/v1/integracion/*` (`httpx`), y comprueba cada respuesta con los contratos publicados. No toca la base,
no importa el dominio, los adaptadores ni ningún servicio de QTPillo, no usa `service_role` y no arma JSON-RPC a mano
([decisiones.md](../../docs/arquitectura/decisiones.md) DA-42). QTPillo no emite webhooks: el receptor local solo
guarda lo que el sistema externo recibió. Normativa de la integración: [integracion.md](../../docs/arquitectura/integracion.md).
Dueño: `QTPILLO-INTEGRACION-EXPERT`.

## Uso

```bash
python -m uv run --frozen python services/sim-externo/simular_externo.py listar [--json]
python -m uv run --frozen python services/sim-externo/simular_externo.py escenario <nombre> [--transporte mcp|rest] [--semilla N] [--json] [--informe informe.md] [--receptor http://127.0.0.1:8765] [--dry-run]
python -m uv run --frozen python services/sim-externo/simular_externo.py todos [mismas opciones]
python -m uv run --frozen python -m qtpillo_sim_externo.receptor [--puerto 8765]      # bandeja local, en otra terminal
```

- Sin `--transporte`, cada escenario corre por MCP y por REST. `todos` sigue el orden del contrato y termina en
  `rate_limit`, que agota el cupo del cliente en el MCP.
- `--semilla` fija los números derivados (expediente inexistente, clave inválida, expediente elegido cuando no hay uno
  designado); sin ella, cada escenario usa su `semilla_defecto`. La misma semilla sobre los mismos datos produce las
  mismas peticiones en el mismo orden.
- `--dry-run` imprime los pasos (`estado = planificado`) sin configuración ni red.
- `--informe` escribe un Markdown con pasos, códigos, latencias y filas de auditoría esperadas; se rechaza si
  contuviera algo con forma de api key o JWT.
- `--receptor` envía cada resultado de paso a `POST <url>/recibir`; solo `http://127.0.0.1` o `localhost`.

Códigos de salida: `0` todos los pasos ejecutados cumplen · `1` algún paso no cumple · `2` argumentos o configuración
inválidos (el mensaje nombra la variable, nunca su valor).

## Salida

Una línea JSON por paso en stdout:

```json
{"escenario":"decidir_con_validador","paso":"aprobar_con_validador","transporte":"mcp",
 "peticion_resumen":{"tool":"aprobar","argumentos":["codigo_confirmado","motivo","numero_expediente","validador_ref"],
   "numero_expediente":"QTP-2026-000101","codigo_confirmado":"C.02","motivo_longitud":83,"metodo":"tools/call",
   "credencial":"cliente","validador":"sesion"},
 "estado":"ok","codigo":null,"esperado":"decision_integracion.v1","duracion_ms":412,
 "auditoria_esperada":{"accion":"mcp.aprobar","resultado":"ok","filas":1},"custodia_esperada":"decision_registrada",
 "respuesta_resumen":{"numero_expediente":"QTP-2026-000101","estado_reporte":"aprobado","accion":"aprobar",
   "repetida":false,"custodia":{"evento_id":110,"secuencia":10,"hash":"…"}}}
```

`estado`: `ok` (cumple lo esperado), `fallo` (no cumple; `motivo` dice por qué), `omitido` (falta algo opcional:
`escritura_sin_expediente_designado`, `sin_clave_restringida`, `sin_sesion_validador`, `variable_sin_resolver:<v>`)
o `planificado` (`--dry-run`). `http_estado` solo en REST; `repeticiones` en `rate_limit`. El motivo de una decisión
sale solo como longitud; la api key y el JWT nunca salen. Al final, el resumen: con `--json` una línea
`{"resumen":{"pasos","ok","fallo","omitido","planificado"}}` en stdout; sin ella, una línea de texto en stderr.

## Configuración (variables de entorno; nunca por argumento)

| variable | obligatoria | uso |
|---|---|---|
| `QTPILLO_SIM_EXTERNO_API_KEY` | sí (salvo `listar` y `--dry-run`) | api key `qtp_<64 hex>` del cliente que simula a SSDD/Dei, emitida en **Administración → Clientes de integración** con `expedientes:leer`, `integridad:verificar`, `estadisticas:leer` y, para decidir, `expedientes:decidir` |
| `QTPILLO_MCP_URL` | con `--transporte mcp` o sin `--transporte` | origen del MCP (`POST /mcp`, `GET /salud`) |
| `QTPILLO_API_URL` | con `--transporte rest` o sin `--transporte` | origen de la API (`/v1/integracion/*`) |
| `QTPILLO_SIM_EXTERNO_EXPEDIENTE` | no | expediente designado (`QTP-AAAA-NNNNNN`, en `en_revision`); los pasos que escriben solo corren con él |
| `QTPILLO_SIM_EXTERNO_API_KEY_RESTRINGIDA` | no | clave de un cliente sin `estadisticas:leer` para `error_scope_faltante`; sin ella el paso se omite |
| `SUPABASE_URL`, `SUPABASE_ANON_KEY` | para decidir | GoTrue del proyecto (`https://<ref>.supabase.co` con ref permitido, o loopback) |
| `QTPILLO_VALIDADOR_EMAIL`, `QTPILLO_VALIDADOR_PASSWORD` | para decidir | persona con rol validador o administrador; su JWT se obtiene por *password grant* y vive solo en memoria |
| `QTPILLO_SUPABASE_REFS_PERMITIDOS` | no | refs admitidos en `SUPABASE_URL` (defecto `tbfavkyhghnxzjtbtedt`) |
| `QTPILLO_SIM_EXTERNO_TIMEOUT` | no | segundos por petición, 1..120 (defecto 20) |

Guardas: toda URL es `https://` salvo loopback, sin credenciales, consulta ni fragmento. `repr` de la configuración y
de la sesión no muestra claves, correo, contraseña ni token.

## Escenarios

Fuente única: `packages/contracts/examples/escenarios/<nombre>.json` (`escenario_integracion.v1`); la consola del
backoffice ejecuta los mismos archivos con la misma semántica. Semántica completa en
[integracion.md](../../docs/arquitectura/integracion.md) §8.

| escenario | pasos | MCP | REST |
|---|---|---|---|
| `consultar_expediente` | consulta `${expediente}` | `expediente_integracion.v1` | 200 |
| `listar_por_ciudad_estado` | `en_revision` en Medellín, `limite` 10 | `listado_reportes.v1` | 200 |
| `verificar_integridad` | integridad de `${expediente}` | `cadena.integra = true` | 200 |
| `decidir_con_validador` | consulta → aprobar sin JWT → aprobar con JWT | `validador_invalido`, luego decisión + `decision_registrada` | 403, luego 201 (200 si ya estaba) |
| `estadisticas` | `origen = real` | `estadisticas_integracion.v1` | 200 |
| `error_api_key_invalida` | clave con forma válida e inexistente | `api_key_invalida` (HTTP 401, fila `mcp.autenticacion`) | 401 |
| `error_scope_faltante` | clave restringida pide estadísticas | `scope_insuficiente` | 403 |
| `error_expediente_inexistente` | consulta y verifica `${expediente_inexistente}` | `expediente_inexistente` ×2 | 404 ×2 |
| `decision_repetida_idempotente` | consulta → aprobar → aprobar otra vez | la segunda `repetida = true` | 200 con `repetida` |
| `rate_limit` | 30 `listar_reportes` en paralelo | al menos una `limite_llamadas` | 30 × 200 (REST no limita) |

Los dos escenarios que deciden envían la misma aprobación (mismo motivo y código) sobre el mismo expediente designado:
una corrida completa registra como mucho una decisión real; el resto vuelve con `repetida = true`.

## Pruebas

```bash
python -m uv run --frozen python -m pytest --import-mode=importlib -m "not integracion" services/sim-externo/tests -q
```

Sin red: el servidor MCP real de `qtpillo_mcp` en memoria (`httpx.ASGITransport`) sobre un doble con estado de la
conexión `qtpillo_api`, el espejo REST y GoTrue con `httpx.MockTransport`, y un enrutador por host para que el
simulador use URL reales. Cubren los diez escenarios por los dos transportes con la fila de auditoría de cada llamada,
el catálogo de errores, la idempotencia, la ráfaga, la reproducibilidad por semilla, la CLI (0/1/2), el informe y el
receptor sin secretos, y las fronteras por AST. Dentro de `pnpm verify`.

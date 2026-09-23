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
| `configuracion.py` | `ErrorConfiguracion` y las guardas `validar_refs`, `validar_url_supabase`, `validar_db_url`, `validar_origenes_cors(texto, *, variable, por_defecto)`, `validar_calendarios`, `validar_algoritmos`, `decodificar_clave_recibo`; cada servicio compone su propia `Configuracion` |

## Fronteras

| quién | regla |
|---|---|
| dependencias permitidas | `qtpillo-dominio` (puertos, errores, modelos), `qtpillo-contratos`, `psycopg[binary]`, `pyjwt[crypto]`, `cryptography`, `httpx`; nada de `fastapi`, `starlette`, `uvicorn` ni FastMCP |
| lo importan | `services/api` y `services/mcp`; nunca `packages/dominio` (que no conoce infraestructura) ni los paquetes puros |
| prohibido | importar `qtpillo_api`, `qtpillo_mcp`, `qtpillo_worker` o `qtpillo_simulador`; `service_role`; claims del validador fuera de la transacción de `registrar_decision_api()`/`registrar_decision_mcp()`; lógica de negocio (vive en el dominio) |
| se queda en cada servicio | lo propio de su transporte: en `services/api`, PostgREST y Storage con el JWT del usuario (`FirmadorUrlsStorage`, único uso de `service_role`), recibos HMAC y auditoría con contexto HTTP; en `services/mcp`, los adaptadores de FastMCP. Cada servicio compone su propia `Configuracion` con las guardas de `configuracion.py` |

Un adaptador entra aquí cuando lo necesitan los dos transportes; si solo lo usa uno, vive en ese servicio.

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

Sin red ni base: conexión psycopg falsa con `fetchone`/`fetchall`. `firma`, `sellos`, `jwt` y `configuracion` se prueban
además por `services/api/tests` (`test_adaptadores.py`, `test_seguridad.py`, `test_configuracion_api.py`).

# Pruebas de `services/mcp`

Sin red ni base. `conftest.py` compone el servidor real (`crear_servidor`) con los dobles de `packages/dominio/tests/dobles_dominio.py` y un verificador de JWT falso; `apoyo_mcp.py` (cargado por ruta) trae datos, el cliente `fastmcp.Client` en memoria y la app HTTP para `httpx.ASGITransport`; `servidor_stdio_dobles.py` levanta el servidor real por stdio sobre dobles para `PythonStdioTransport`.

| archivo | cubre |
|---|---|
| `test_herramientas.py` | E4–E6, E9, E10: seis tools exactas, argumentos y `outputSchema` del contrato, descripciones y anotaciones, minimización, scopes, validador humano, idempotencia, errores del catálogo, límites de entrada |
| `test_auditoria.py` | E7: una fila por desenlace (éxito, scope, validación, dominio, excepción, límite) sin motivo, JWT, api key ni placa |
| `test_limites.py` | E8: ráfaga por cliente y aislamiento entre clientes |
| `test_autenticacion.py` | E2, E3: forma inválida sin tocar la base, clave desconocida, scopes ordenados |
| `test_configuracion_mcp.py` | E1: variables obligatorias, guardas, CORS, `repr` sin secretos |
| `test_salud.py`, `test_cors.py` | E11: `/salud`, 401 `api_key_invalida` auditado, `tools/call` por SSE, CORS cerrado |
| `test_arranque.py` | composición desde el entorno y `python -m qtpillo_mcp` con los transportes sustituidos |
| `test_fronteras_mcp.py` | E2, E12 por AST: sin `qtpillo_api`/`qtpillo_worker`/`qtpillo_simulador`/`qtpillo_sim_externo` ni motores, sin SDK MCP crudo, sin `service_role`, tools sin base ni SQL, entorno solo en `configuracion.py`, logs sin secretos ni trazas, CORS sin comodín ni credenciales |
| `test_revision_adversaria.py` | JWT, api key, motivo, placa y URL de base fuera de logs (DEBUG, todos los loggers) y de la auditoría por memoria, HTTP y stdio real; `scope_insuficiente` en las seis tools por stdio y HTTP; origen CORS no listado sin ninguna cabecera `Access-Control-*`; `limite_llamadas` solo cuenta `tools/call`; paridad de códigos con el espejo REST `/v1/integracion/*` |

```bash
python -m uv run --frozen python -m pytest --import-mode=importlib -m "not integracion" services/mcp/tests -q
```

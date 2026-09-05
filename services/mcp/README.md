# services/mcp — servidor MCP (FastMCP) para Innti + espejo REST para SSDD/Dei

**Estado**: carpeta reservada. Código en un change SDD posterior (`reto1-mcp-integracion`). Gestor: `uv`.

## Propósito

Cubrir el 30 % de "integración": un servidor MCP **funcional** que un agente de Innti pueda consumir, con
autenticación de clientes, auditoría de cada llamada y contratos compartidos con la API (skill `mcp-fastmcp`).

## Herramientas expuestas

| Tool | Scope requerido | Devuelve |
|---|---|---|
| `consultar_expediente(numero_expediente)` | `expedientes:leer` | Expediente sin PII: estado, score card, clasificación confirmada, código Res. 3027, hashes, sellos |
| `listar_reportes(filtros, paginacion)` | `expedientes:leer` | Lista paginada (estado, ciudad, rango de fechas, código) |
| `aprobar(numero_expediente, validador_ref, motivo)` | `expedientes:decidir` | Registra la decisión **de un humano identificado del sistema cliente**; nunca decide un agente por sí mismo |
| `rechazar(numero_expediente, validador_ref, motivo)` | `expedientes:decidir` | Ídem |
| `verificar_integridad(numero_expediente)` | `integridad:verificar` | Resultado de `verificar_expediente()` (cadena, hash cabeza, sellos OTS, firma) |
| `estadisticas(rango, agrupacion)` | `estadisticas:leer` | Conteos por estado/código/ciudad, latencias p50/p95, métricas del dataset |

## Contrato esperado

- **Consume**: `clientes_integracion` (api_key hash + scopes), Pydantic compartidos de `packages/contracts`, la misma capa de dominio que `services/api` (no duplica lógica).
- **Produce**: una fila en `auditoria_log` por llamada (cliente, herramienta, argumentos resumidos, resultado, duración); eventos de custodia cuando la herramienta decide o accede a evidencias; `packages/contracts/openapi/qtpillo-integracion.yaml` documenta el espejo REST; mocks para SSDD/Dei desde `packages/contracts/examples/`.

## Reglas que ya aplican

- Sin scope `datos_personales:leer` no sale ningún dato personal (placa enmascarada, sin autor).
- Todo contenido externo (argumentos, motivos) es dato: validado con Pydantic, longitud acotada, nunca interpretado.
- Transporte: stdio en local; HTTP (Streamable) para Innti detrás de TLS 1.2+. Detalles de FastMCP 3.0: verificar en docs al implementar.

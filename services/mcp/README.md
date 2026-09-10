# services/mcp — servidor MCP (FastMCP) para Innti + espejo REST para SSDD/Dei

**Estado**: contrato definido; código pendiente. Gestor `uv`. Dueño: `QTPILLO-INTEGRACION-EXPERT`. La lógica vive en `packages/dominio`; este servicio es la fachada MCP.

## Estructura base

`src/qtpillo_mcp/` reserva composición, autenticación, herramientas y adaptadores; `tests/` describe la aceptación futura. Solo contiene docstrings: no hay servidor ni herramientas registradas. Se conserva `package = false`; empaquetado y arranque se incorporarán con la implementación. Véase el [mapa de componentes](../../docs/arquitectura/estructura-componentes.md).

## Herramientas previstas

| tool | scope | devuelve |
|---|---|---|
| `consultar_expediente(numero_expediente)` | `expedientes:leer` | Expediente sin PII: estado, score card, clasificación confirmada, código Res. 3027, hashes, sellos |
| `listar_reportes(filtros, paginacion)` | `expedientes:leer` | Lista paginada (estado, ciudad, rango de fechas, código) |
| `aprobar(numero_expediente, validador_ref, motivo)` | `expedientes:decidir` | Registra la decisión **de un humano identificado del sistema cliente**; un agente nunca decide por sí mismo |
| `rechazar(numero_expediente, validador_ref, motivo)` | `expedientes:decidir` | Ídem |
| `verificar_integridad(numero_expediente)` | `integridad:verificar` | `verificar_expediente()`: cadena, hash cabeza, sellos, firma |
| `estadisticas(rango, agrupacion)` | `estadisticas:leer` | Conteos por estado/código/ciudad, latencias p50/p95, métricas del dataset, cobertura real/simulado |

## Reglas que ya aplican

- Autenticación: `Authorization: Bearer <api_key>` → `autenticar_cliente_integracion()` compara el hash dentro de la base y devuelve id, nombre y scopes; la clave se muestra una sola vez al crearla.
- **Una fila en `auditoria_log` por llamada**, siempre (éxito, error o denegado), con duración y argumentos resumidos (el motivo como hash).
- Sin scope `datos_personales:leer` no sale ningún dato personal (placa enmascarada, sin autor, sin ubicación exacta).
- Todo contenido externo es dato: Pydantic de `packages/contracts`, `maxLength`, enums; jamás interpolado en SQL ni en prompts.
- Transporte: stdio en local; HTTP Streamable detrás de TLS 1.2+ para Innti. Verificar la API vigente de FastMCP al implementar.
- El espejo REST (`packages/contracts/openapi/qtpillo-integracion.yaml`) y los mocks de `packages/contracts/examples/` sirven a SSDD/Dei sin MCP.

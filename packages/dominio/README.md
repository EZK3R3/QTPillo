# packages/dominio — casos de uso compartidos por la API y el MCP

**Estado**: contrato definido; código pendiente (nace con el change de la API). Paquete `qtpillo_dominio`, gestor `uv`. Dueño: `QTPILLO-API-EXPERT`.

## Por qué existe

`src/qtpillo_dominio/` reserva `modelos.py`, `puertos.py` y `casos_uso/` con docstrings; `tests/` describe la aceptación futura. No existen todavía modelos, interfaces ni casos de uso ejecutables. Véase el [mapa de componentes](../../docs/arquitectura/estructura-componentes.md).

La API HTTP y el servidor MCP exponen las **mismas operaciones** por dos transportes. Sin este paquete, «aprobar un reporte» existiría dos veces y divergiría. Aquí vive la lógica; `services/api` y `services/mcp` son fachadas.

| caso de uso | qué hace en la base | identidad |
|---|---|---|
| `registrar_decision` | `insert into decisiones` (el trigger mueve el estado, crea la clasificación humana, emite custodia y auditoría); después firma el hash cabeza con Ed25519 (`firmar_evento`) y solicita el sello | JWT del validador humano; `via = 'api' | 'mcp'` |
| `consultar_expediente` | `verificar_expediente()` + campos adicionales según scope (nunca datos personales sin `datos_personales:leer`) | JWT o api key con scope |
| `listar_reportes` | `reportes` y vistas con filtros acotados | JWT o api key |
| `verificar_integridad` | `verificar_cadena()` | cualquiera |
| `autenticar_cliente` | `autenticar_cliente_integracion(api_key)` → id, nombre, scopes (nunca el hash) | conexión de servicio del MCP/API |
| `estadisticas` | vistas `v_metricas_*`, `v_latencias_etapas`, `v_integridad_cadena`, `v_cobertura_metricas` | JWT o api key con `estadisticas:leer` |
| `url_evidencia` | `registrar_acceso_evidencia()` y **después** firma la URL con `service_role` (única excepción) | JWT del solicitante |

## Reglas que ya aplican

1. Ninguna operación usa `service_role` salvo firmar la URL de una evidencia tras registrar el acceso.
2. Los modelos de entrada/salida son los Pydantic generados desde `packages/contracts`; nunca tipos ad hoc.
3. Todo contenido externo es dato: `maxLength`, enums, sin interpolación en SQL ni en prompts.
4. Toda operación deja rastro: evento de custodia cuando toca el expediente, `auditoria_log` siempre.

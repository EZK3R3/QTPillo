# Contratos HTTP

- `qtpillo-api.yaml`: OpenAPI 3.1 de `services/api`, **generado** por `packages/contracts/scripts/exportar_openapi.py --write`
  desde la aplicación FastAPI (`crear_app_para_documentacion`, sin entorno ni red) y comparado en `pnpm verify`
  (`--check`). Once operaciones bajo `/v1`; los cuerpos y respuestas referencian los modelos generados de
  `qtpillo_contratos` (`ingesta_reporte.v1`, `recibo_original.v1`, `reporte_creado.v1`, `url_evidencia.v1`,
  `decision_solicitud.v1`, `decision_registrada.v1`, `verificacion_expediente.v1`, `expediente_integracion.v1`,
  `listado_reportes.v1`, `decision_integracion.v1`, `estadisticas_integracion.v1`); todo error es
  `application/problem+json` con `problema.v1`. Seguridad por operación: `bearer_jwt` (Supabase Auth), `api_key`
  (`qtp_<64 hex>`) o `security: []` en las rutas públicas. No se edita a mano: cambia la ruta o el JSON Schema y vuelve a exportar.
- `qtpillo-integracion.yaml`: subconjunto **generado** del anterior para los integradores (SSDD, Dei; Innti usa el MCP):
  `/v1/integracion/*` y `/v1/salud`, con solo los componentes que esas rutas alcanzan y el esquema de seguridad `api_key`.
  Cinco operaciones: `consultarExpedienteIntegracion`, `listarReportesIntegracion`, `registrarDecisionIntegracion`
  (con `Qtpillo-Validador: Bearer <jwt>` y `Qtpillo-Validador-Ref` opcional), `verificarIntegridadIntegracion` y
  `estadisticasIntegracion`. Cada respuesta 2xx lleva como `example` el `value` de `examples/<esquema>.valido.json`
  (el 200 de decisiones, con `repetida: true`): el mock responde con los mismos ejemplos que valida `check_contracts.py`.

```bash
python -m uv run --frozen python packages/contracts/scripts/exportar_openapi.py --write                 # tras cambiar una ruta
python -m uv run --frozen python packages/contracts/scripts/exportar_openapi.py --integracion --write   # subconjunto de integración
python -m uv run --frozen python packages/contracts/scripts/exportar_openapi.py --check                 # en pnpm verify
python -m uv run --frozen python packages/contracts/scripts/exportar_openapi.py --integracion --check   # en pnpm verify
npx @redocly/cli lint packages/contracts/openapi/qtpillo-api.yaml packages/contracts/openapi/qtpillo-integracion.yaml
```

## Conexión de SSDD y Dei (REST)

1. QTPillo registra el cliente en `clientes_integracion` con los scopes que necesita (`expedientes:leer`,
   `integridad:verificar`, `estadisticas:leer`, `expedientes:decidir`; `datos_personales:leer` solo con justificación)
   y entrega la api key `qtp_<64 hex>` una sola vez, por canal seguro.
2. El integrador llama a `https://<host de la API>/v1/integracion/...` con `Authorization: Bearer qtp_…`. Para decidir
   reenvía además, en `Qtpillo-Validador`, el `access_token` de Supabase Auth del validador humano de QTPillo que toma la
   decisión; sin él la respuesta es 403 `validador_invalido`.
3. Los errores son `application/problem+json` (`problema.v1`) con el `code` del catálogo cerrado (tabla en
   `services/api/README.md`, «Espejo REST de integración»); ninguna respuesta se cachea (`Cache-Control: no-store`).

Un cliente de referencia de este contrato es el simulador externo (`services/sim-externo`, `--transporte rest`): ejecuta los escenarios de `examples/escenarios/` y valida cada respuesta contra el esquema de salida ([integracion.md](../../../docs/arquitectura/integracion.md) §8).

## Mock Prism

Sin QTPillo desplegado, el integrador desarrolla contra el mock que Prism levanta desde el contrato:

```bash
npx @stoplight/prism-cli@5 mock -p 4010 packages/contracts/openapi/qtpillo-integracion.yaml
curl -s -H "Authorization: Bearer qtp_<64 hex>" http://127.0.0.1:4010/v1/integracion/expedientes/QTP-2026-000123
curl -s -i http://127.0.0.1:4010/v1/integracion/reportes     # sin api key: 401 application/problem+json
```

Prism devuelve el `example` de la respuesta 2xx, exige el esquema `api_key` (sin `Authorization` responde 401) y valida
la petición contra el contrato. La cabecera `Prefer: code=200` pide otra respuesta declarada (p. ej. la decisión
repetida) y `prism mock -d` genera cuerpos dinámicos desde los esquemas. Los errores del mock son genéricos: el `code`
del catálogo lo fija la API real.

# Contratos HTTP

- `qtpillo-api.yaml`: OpenAPI 3.1 de `services/api`, **generado** por `packages/contracts/scripts/exportar_openapi.py --write`
  desde la aplicación FastAPI (`crear_app_para_documentacion`, sin entorno ni red) y comparado en `pnpm verify`
  (`--check`). Siete operaciones bajo `/v1`; los cuerpos y respuestas referencian los modelos generados de
  `qtpillo_contratos` (`ingesta_reporte.v1`, `recibo_original.v1`, `reporte_creado.v1`, `url_evidencia.v1`,
  `decision_solicitud.v1`, `decision_registrada.v1`, `verificacion_expediente.v1`); todo error es
  `application/problem+json` con `problema.v1`. Seguridad por operación: `bearer_jwt` (Supabase Auth), `api_key`
  (`qtp_<64 hex>`) o `security: []` en las rutas públicas. No se edita a mano: cambia la ruta o el JSON Schema y vuelve a exportar.
- `qtpillo-integracion.yaml`: reservado para el espejo REST completo de las herramientas MCP (change de integración).

```bash
python -m uv run --frozen python packages/contracts/scripts/exportar_openapi.py --write   # tras cambiar una ruta
python -m uv run --frozen python packages/contracts/scripts/exportar_openapi.py --check   # en pnpm verify
npx @redocly/cli lint packages/contracts/openapi/qtpillo-api.yaml
```

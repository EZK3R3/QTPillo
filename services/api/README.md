# services/api — FastAPI (ingesta write-first, custodia, verificación pública, backoffice)

**Estado**: carpeta reservada. Código en un change SDD posterior (`reto1-api-ingesta`). Gestor: `uv` (workspace raíz).

## Propósito

Puerta de entrada HTTP del piloto. Es la única pieza que escribe eventos de custodia en nombre de la PWA y del
backoffice, y la que expone la verificación pública. **No** ejecuta inferencia (eso es `services/worker`).

## Endpoints previstos (contrato en `packages/contracts/openapi/qtpillo-api.yaml`)

| Método y ruta | Rol | Efecto |
|---|---|---|
| `POST /v1/reportes` (ingest) | ciudadano (JWT, incl. anónimo) | **Write-first en UNA transacción**: `reportes` + `evidencias` (sha256 servidor sobre el objeto ya subido + hash cliente) + evento `recibido` en `custodia_eventos` + `pgmq.send` a la cola de análisis |
| `GET /v1/reportes/{id}` | autor / validador | Estado, score vigente, clasificaciones candidatas (RLS decide) |
| `POST /v1/reportes/{id}/decisiones` | validador | Inserta en `decisiones` (única vía a `aprobado`/`rechazado`) + evento en cadena + firma Ed25519 al cerrar |
| `GET /v1/evidencias/{id}/url` | autor / validador | URL firmada de corta vida + evento `evidencia_accedida` |
| `GET /v1/verificar/{expediente}` | público (anon) | Llama `verificar_expediente()` (SECURITY DEFINER, solo hashes/sellos/firma) |
| `GET /v1/integracion/*` | cliente de integración (api key) | Espejo REST de las herramientas MCP para SSDD/Dei |

## Contrato esperado

- **Consume**: Supabase con **rol de servicio propio** (JWT con claim `rol = servicio`; nunca `service_role`), Pydantic generados desde `packages/contracts/schemas/`, Vault/`.env` para secretos, clave privada Ed25519 (fuera de git).
- **Produce**: `openapi.json` exportado y comparado en CI contra `packages/contracts/openapi/qtpillo-api.yaml`; eventos de custodia; `auditoria_log` de llamadas de integración.

## Reglas que ya aplican

- `recibido_en` lo asigna la BD; los timestamps del cliente son señales, no hechos.
- Ningún endpoint devuelve PII por la ruta pública. Placas enmascaradas salvo scope explícito.
- Idempotencia en decisiones (misma decisión repetida → no-op) y en ingest (hash cliente + autor como clave natural).

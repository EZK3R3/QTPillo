# services/api — FastAPI: ingesta write-first, custodia, decisiones, verificación pública

**Estado**: contrato definido; código pendiente (change tras el worker). Gestor `uv`. Dueño: `QTPILLO-API-EXPERT`. La lógica de negocio vive en `packages/dominio`; este servicio es el transporte HTTP.

## Estructura base

`src/qtpillo_api/` reserva `composicion.py`, `dependencias.py`, `rutas/` y `adaptadores/`; `tests/` documenta la aceptación futura. Los archivos contienen solo docstrings: no hay aplicación, endpoints registrados ni autenticación funcional. Se mantiene `package = false` y aún no existe comando de arranque. Véase el [mapa de componentes](../../docs/arquitectura/estructura-componentes.md).

## Endpoints previstos (OpenAPI pendiente en `packages/contracts/openapi/qtpillo-api.yaml`)

| método y ruta | identidad | efecto |
|---|---|---|
| `POST /v1/reportes` | JWT del ciudadano (incluida sesión anónima) | Recibe el `reporte_id` generado por el cliente y las rutas de los originales ya subidos; recalcula el SHA-256 de cada objeto; llama a `crear_reporte()` → **una transacción**: `reportes`, `evidencias` y `analisis` pendiente con perfil vigente; los eventos de custodia los emiten los triggers de la base, no la API |
| `GET /v1/reportes/{id}` | autor / validador | Estado y datos que la RLS permita al llamante (al autor nunca el score) |
| `POST /v1/reportes/{id}/decisiones` | JWT del validador | `packages/dominio.registrar_decision` → `decisiones` (`via = 'api'`) + firma Ed25519 + solicitud de sello |
| `GET /v1/evidencias/{id}/url` | autor (derivadas) / validador | `registrar_acceso_evidencia()` **y después** URL firmada (60 s original, 300 s derivada) |
| `GET /v1/verificar/{expediente}` | público | `verificar_expediente()`: hashes, cadena, sellos, firma; sin datos personales |
| `GET /v1/integracion/*` | api key de integración | Espejo REST de las herramientas MCP (`qtpillo-integracion.yaml`) |

## Reglas que ya aplican

- La API **reenvía el JWT del usuario** a Postgres/Storage para todo lo que pertenece al usuario; así la RLS y el WORM se conservan y la auditoría registra al actor real.
- `service_role` únicamente para firmar la URL de una evidencia tras registrar el acceso. Nunca para subir, sobrescribir o borrar originales ni para escribir tablas.
- La API no inventa el `reporte_id`: si el cliente no lo manda, rechaza la petición.
- Errores RFC 9457 (`problem+json`); rutas `/v1/`; cambios incompatibles → `/v2/`.
- Toda llamada deja `auditoria_log`; ninguna respuesta pública contiene PII; placas enmascaradas salvo scope explícito.
- Clave privada Ed25519 fuera del repositorio (`QTPILLO_FIRMA_PRIVADA_PATH`); la pública en `claves_firma`.

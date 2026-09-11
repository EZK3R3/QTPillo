# apps/web — PWA de captura, backoffice de validación y verificación pública

**Estado**: contrato definido; código pendiente. Framework por decidir en su change (Next.js o SvelteKit + shadcn/ui). Una sola aplicación con *route groups*: `/reportar`, `/mis-reportes`, `/backoffice`, `/verificar/:expediente`. Dueño: `QTPILLO-WEB-EXPERT`. Diseño: [`docs/arquitectura/diseno-marca.md`](../../docs/arquitectura/diseno-marca.md).

## Estructura base

`src/funcionalidades/` contiene las reservas de captura, seguimiento, backoffice y verificación; `src/compartido/` reserva UI y clientes. `tests/` describe la aceptación futura. No hay router, framework, componentes ni aplicación arrancable. Véase el [mapa de componentes](../../docs/arquitectura/estructura-componentes.md).

## Tres superficies

| superficie | qué hace | lee | escribe |
|---|---|---|---|
| PWA ciudadana | Captura **solo en vivo** (`getUserMedia`, sin galería), geolocalización, aviso legal (Ley 1581/2012) con hash del texto aceptado, *tap* sobre el vehículo objetivo, SHA-256 en el cliente (WebCrypto), huella no identificativa del dispositivo, cola offline en el service worker, «mis reportes» con estado en vivo | `avisos_legales` vigente, `config_vigente('limites_captura')`, `v_mis_reportes` (10 columnas, **sin score**), Realtime sobre `reportes` | Storage `evidencias-originales/<uid>/<reporte_id>/…` con el JWT del usuario; después `POST /v1/reportes` |
| Backoffice | Bandeja por estado, expediente con score card explicable (`score_card.v3`: por evidencia y agregado, señales con estado y confianza, vetos, `revision_sugerida`), overlays dibujados en el cliente desde `evidencias.detecciones`, propuesta de código (VLM y motor de reglas), decisión humana con motivo; administración de catálogos y **perfiles de ejecución** (publicar un perfil = fila nueva + vigencia) | `public.*` y `antifraude.*` según RLS de validador/administrador, `v_trazabilidad`, `v_metricas_*`, `antifraude.v_calibracion_vigente` | `decisiones` (INSERT), `perfiles.rol` (administrador), catálogos, `configuraciones` y `antifraude.perfiles_ejecucion` (administrador) |
| Verificación pública | `/verificar/:expediente` con QR: hashes, cadena, sellos, firma | `GET /v1/verificar/{expediente}` | — |

## Reglas que ya aplican

- Nunca `service_role` ni secretos en el cliente; solo la clave anon/publishable. La seguridad la da la RLS.
- El `reporte_id` lo genera el cliente (uuid v4) antes de subir: es lo que permite la cola offline y la ruta `<uid>/<reporte_id>/`.
- La imagen se sube **antes** de cualquier procesamiento (write-first); si falla la red, la cola offline reintenta.
- El ciudadano nunca ve el score ni sus señales (evitaría calibrar falsificaciones por ensayo y error); su retroalimentación es el estado.
- El backoffice no descarga originales sin pasar por la API (URL firmada → evento `evidencia_accedida`).
- Tipos: `packages/contracts/generated/database.types.ts` (`pnpm db:types`, esquemas `public` y `antifraude`) y los TS generados de los JSON Schema.

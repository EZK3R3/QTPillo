# apps/web — PWA de captura + backoffice de validación

**Estado**: carpeta reservada. El código llega en un change SDD posterior (`reto1-pwa-captura`, `reto1-backoffice`).
Framework por decidir en ese change: React/Next.js o SvelteKit + shadcn/ui (roadmap §4.5). Una sola app con
*route groups* (`/reportar`, `/mis-reportes`, `/backoffice`, `/verificar/:expediente`); si hace falta, se divide en
`apps/pwa` + `apps/backoffice` (mover un route group en pnpm es barato).

## Propósito

| Área | Qué hace |
|---|---|
| PWA ciudadana | Captura **solo en vivo** (`getUserMedia`, sin galería), geolocalización, aviso legal Ley 1581/2012 con registro de aceptación, *tap* sobre el vehículo objetivo, hash SHA-256 en el cliente (WebCrypto), cola offline en service worker (tolerancia a fallos), pantalla "mis reportes" con estado en tiempo real |
| Backoffice | Validador/administrador: bandeja por estado, score card explicable (contribución por señal), overlays dibujados en el cliente desde `evidencias.detecciones` (no se almacena imagen anotada), clasificación propuesta (VLM / motor de reglas) y **aprobación/rechazo humano obligatorio** con motivo |
| Verificación pública | `/verificar/:expediente` (QR "modo evaluador"): muestra hashes, cadena y sellos; nunca PII |

## Contrato esperado

- **Consume**: Supabase Auth (anónima con upgrade opcional a email; roles ciudadano/validador/administrador vía RLS), PostgREST sobre `public` (lectura del autor y del backoffice), Supabase Storage (subida **directa** al bucket de originales con el JWT del usuario: política INSERT-only, carpeta = `auth.uid()`), Realtime sobre `reportes.estado`, y `services/api` para el ingest write-first y las URLs firmadas de evidencias.
- **Produce**: un reporte con 1..3 evidencias originales de ≤ 1,5 MB / ≤ 2 MP (el límite de Storage es 1 GB), el hash cliente por evidencia, el consentimiento (aviso_id + hash + ts servidor) y el punto del *tap*.
- **Tipos**: `packages/contracts/generated/database.types.ts` (`pnpm db:types`) + tipos TS generados de los JSON Schema compartidos.

## Reglas que ya aplican

- Nunca `service_role` ni secretos en el cliente; solo la clave anon/publishable.
- La imagen se sube antes de cualquier procesamiento (write-first). Si falla la red, la cola offline reintenta.
- Los overlays se dibujan desde `detecciones` JSONB; el backoffice no descarga la imagen original sin registrar el acceso (URL firmada emitida por la API → evento `evidencia_accedida` en la cadena).

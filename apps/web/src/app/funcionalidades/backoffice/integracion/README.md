# `funcionalidades/backoffice/integracion` — consola de integración

Lo que un evaluador ve cuando pregunta «¿y esto cómo se integra con Innti, SSDD y Dei?». La consola llama a las
**mismas seis herramientas** que un sistema externo, por el **servidor MCP** o por el **espejo REST**, y enseña la
trazabilidad completa de cada llamada: petición → respuesta → fila de `auditoria_log` → evento de la cadena de
custodia. La normativa está en `docs/arquitectura/integracion.md`; las rutas, en `docs/arquitectura/web.md` §3.

## Rutas

| Ruta | Quién | Qué hace |
|---|---|---|
| `/backoffice/integracion` | validador, administrador | Salud de la API y del MCP con sondeo, y la última llamada auditada |
| `/backoffice/integracion/auditoria` | validador, administrador | Llamadas `integracion.*` y `mcp.*` filtrables (E6) |
| `/backoffice/integracion/envios` | validador, administrador | Avisos salientes: conteos, listado de 8 filas/página, envío individual/masivo confirmado, reintento y estadísticas del período (CA-webhook-saliente-ssdd + CA-avisos-envio-manual) |
| `/backoffice/integracion/clientes` | administrador | Clientes de integración (reutiliza `admin/admin-clientes.component.ts`) |
| `/backoffice/integracion/playground` | administrador | Invocar cualquier herramienta con argumentos y ver el rastro |
| `/backoffice/integracion/escenarios` | administrador + modo demo | Los diez escenarios del contrato, de un clic |

Se montan en `backoffice.routes.ts` (`loadChildren` → `integracion.routes.ts`); todo es `loadComponent`, así que
nada de esto entra en el bundle inicial. Las secciones de administración repiten `rolGuard(['administrador'])` y
una ruta hermana pinta «sin acceso» sin cambiar la URL. El front solo oculta: **la RLS es la barrera real**.

## Archivos

| Archivo | Qué es |
|---|---|
| `integracion.routes.ts` | Rutas hijas; provee `ClaveApiService` (la api key muere al salir de la consola) |
| `integracion-shell.component.ts` | Cascarón con la navegación y el `<router-outlet>`; limpia la clave al destruirse |
| `integracion.logica.ts` | **Lógica pura**: catálogo `INT-*`, las seis herramientas, campos del formulario desde el JSON Schema, salud, enmascarado, modo demo |
| `escenarios.logica.ts` | **Lógica pura**: carga de los escenarios del contrato, variables por semilla, evaluación y `ejecutarEscenario` sobre puertos |
| `integracion.service.ts` | Salud (`sondearServicio`), auditoría de integración, modo demo, custodia y JWT de la sesión |
| `clave-api.service.ts` | La api key en un `signal` de la pestaña, nada más |
| `salud.component.ts` | Tarjetas de API y MCP con sondeo `pollingMs`; del MCP solo se lee `estado` de `/salud` (`leerSaludMcp`: el servidor no publica versiones ni transporte, y un campo ausente no falla) |
| `auditoria-integracion.component.ts` | Tabla filtrable por cliente, resultado y rango |
| `envios.logica.ts` | **Lógica pura**: lectores tolerantes del listado, historial, resultados de lote y estadísticas; etiquetas en español, causa visible sin secretos y paginado de 8 filas/página |
| `envios.component.ts` | Pestaña Envíos: conteos, listado paginado de 8 filas, selección, envío individual/masivo confirmado, reintento, historial por aviso y estadísticas del período. Los errores se muestran con `mensajeCodigo` y el código entre paréntesis (409 `reporte_purgado`: el aviso de un reporte purgado no se reenvía; 409 `aviso_ocupado`: otro proceso lo está enviando; 422 `aviso_no_reenviable`; 429 `limite_llamadas`, con un texto que sirve al cupo por cliente y al de envíos manuales por validador cada 10 min). Cada petición a `/v1/integracion/avisos*` vence a los 30 s (`fetchConLimite`): `transporte_tiempo_agotado` o, sin red, `transporte_no_disponible` |
| `playground.component.ts` | Formularios generados, invocación y línea de tiempo. Cada control sale del tipo del contrato: casillas para listas, selector de fecha para `date-time`, número entero para `integer` y textarea para texto largo. Las fechas se eligen con un selector de día y viajan como **RFC 3339 con zona** (medianoche local del día elegido) |
| `escenarios.component.ts` | Escenarios de un clic con el resultado esperado frente al obtenido |
| `linea-tiempo-llamada.component.ts` | Los cuatro hitos de una llamada (`construirLineaTiempo` es pura) |

El cliente HTTP vive fuera, en `compartido/clientes/integracion-cliente.ts`, porque es infraestructura compartida:
traduce cada herramienta a `POST /mcp` (JSON-RPC `tools/call`, sin `initialize`: el servidor es sin estado) o a su
ruta de `/v1/integracion/*`, y normaliza los desenlaces a un código del catálogo.

## Reglas que no se negocian

1. **La api key solo vive en memoria.** `ClaveApiService` es un `signal` provisto en la ruta: no hay `localStorage`,
   ni `sessionStorage`, ni URL, ni log. En pantalla se ve enmascarada (`qtp_a1b2c3d4…c3d4`) y se borra al salir.
2. **Ninguna escritura sin confirmación.** `aprobar` y `rechazar` pasan por `EscrituraAdminService.confirmar` con un
   resumen (expediente, transporte, acción) y viajan con el **JWT de la sesión actual**: un agente no decide solo.
   En los escenarios, cada paso que escribe pide su propia confirmación y solo actúa sobre `expediente_demo`.
3. **E6 en la auditoría.** Ni el SELECT ni los filtros usan `ip`, `user_agent`, `actor_id` ni `detalle` (`authenticated`
   solo puede leer las demás columnas de `auditoria_log`). Qué filas ve cada rol lo decide la RLS: el validador, las
   llamadas con `reporte_id` (las mismas de la actividad del expediente); la administración, todas.
4. **Todo lo que llega de fuera es dato.** Cada respuesta correcta se valida contra su JSON Schema
   (`compartido/contratos/validador-esquema.ts`) y el veredicto se pinta en `resultado-contrato`. En el playground
   esa validación es **informativa a propósito**: la consola existe para ver qué contesta de verdad el servidor, así
   que la respuesta se muestra cumpla o no, con el incumplimiento dicho encima —nunca disimulado— y nada se decide
   a partir de ella. Lo que sí se acota antes de pintarlo es el **código** de un error (`codigoAcotado`, 40
   caracteres y lista blanca): un servidor hostil no escribe frases suyas en un panel del backoffice.
5. **Sin claves de servicio y sin secretos en el entorno.** `PUBLIC_MCP_URL` es pública y
   su origen debe estar en `connect-src` de la CSP (lo exige `scripts/generar-environment.mjs`). La consola
   **lee** avisos salientes (webhooks) por el espejo REST con la api key de la pestaña; nunca expone claves
   privadas y el mock no se etiqueta como «prueba».
6. **Operar avisos es una acción humana auditada.** El envío individual, el masivo (que exige confirmación
   explícita en un diálogo) y el reintento viajan con el JWT del validador de la sesión; cada acción queda
   registrada con actor, hora y resultado. `no_enviado` es **recuperable** por acción humana (la vista lo
   explica) y un aviso ya `enviado` no ofrece reenvío ordinario. Las estadísticas usan un período elegido por
   el operador; el rango inicial de 30 días es un valor técnico de presentación, no un período de negocio.
7. **El contrato manda.** Las herramientas, sus argumentos y los escenarios vienen de `packages/contracts`; aquí no
   se inventa ningún campo. Los escenarios son los mismos archivos que ejecuta `services/sim-externo`.

## Modo demo (DA-53)

`configuraciones.integracion_demo` (`integracion_demo.v1`, lote 87) decide qué se ofrece:

- `activo: false` o sin versión vigente → **no hay escenarios de un clic**.
- `expediente_demo` → el único expediente sobre el que un escenario decide.
- `cliente_demo` → el nombre del cliente de integración de la demostración (nunca su clave).
- `ocultar` → esconde `rotar_clave`, `desactivar_cliente`, `rechazar` o `playground_libre`.

Se publica desde **Administración › Configuraciones** con `publicar_configuracion` (DA-17), que valida contra el
contrato y deja su fila de auditoría. Nunca con un INSERT directo.

## `data-testid` estables

`pantalla-integracion`, `tab-integracion-{salud,auditoria,envios,clientes,playground,escenarios}`, `nav-integracion` ·
**Salud**: `tarjeta-salud-{api,mcp}`, `estado-salud-{api,mcp}`, `estado-declarado-mcp`, `btn-refrescar-salud`, `salud-medida-en`,
`ultima-llamada`, `ultima-llamada-vacia`, `aviso-mcp-sin-configurar`, `aviso-salud-error` ·
**Auditoría**: `tabla-auditoria-integracion`, `fila-auditoria-<id>`, `filtros-auditoria-integracion`,
`input-auditoria-{desde,hasta}`, `select-auditoria-{cliente,resultado}`, `btn-filtrar-auditoria-integracion`,
`btn-auditoria-{anterior,siguiente}`, `error-rango-auditoria` ·
**Envíos**: `tabla-envios`, `fila-envio-<aviso_id>`, `detalle-envio-<aviso_id>`, `btn-envio-detalle-<aviso_id>`,
`envios-conteos-{enviados,no-enviados,pendientes}`, `filtros-envios`, `select-envios-resultado`,
`btn-filtrar-envios`, `btn-envios-{anterior,siguiente}`, `envios-pagina`, `envios-sin-clave`, `aviso-envios-error`,
`check-envio-<aviso_id>`, `btn-enviar-seleccion`, `btn-enviar-masivo`, `seleccion-envios`, `dialogo-confirmar-masivo`,
`btn-confirmar-masivo`, `btn-cancelar-masivo`, `resultado-masivo-por-aviso`, `resultado-aviso-<aviso_id>`,
`btn-reintentar-<aviso_id>`, `causa-fallo-<aviso_id>`, `historial-manual-<aviso_id>`, `resultado-operacion`,
`estadisticas-envios`, `estadisticas-{pendientes,enviados,fallidos}`, `filtro-periodo-desde`, `filtro-periodo-hasta`,
`btn-aplicar-periodo`, `desglose-destino`, `desglose-causa` ·
**Playground**: `form-api-key`, `input-api-key`, `input-api-key-restringida`, `api-key-estado`,
`btn-guardar-api-key`, `btn-olvidar-api-key`, `btn-transporte-{mcp,rest}`, `select-tool`, `arg-<argumento>`,
`arg-<argumento>-<opción>` (casillas de listas), `marca-requerido-<argumento>` (asterisco decorativo del campo
obligatorio), `btn-invocar`, `errores-invocacion`, `resultado-codigo`, `resultado-contrato`, `resultado-json`,
`aviso-playground-oculto`, `transporte-sin-configurar` ·
**Línea de tiempo**: `linea-tiempo-llamada`, `hito-{peticion,respuesta,auditoria,custodia}` ·
**Escenarios**: `catalogo-escenarios`, `tarjeta-escenario-<nombre>`, `prep-<nombre>`, `motivo-<nombre>`,
`btn-ejecutar-<nombre>`, `expediente-demo`, `btn-escenario-transporte-{mcp,rest}`, `tabla-pasos`, `paso-<id>`,
`resumen-corrida`, `aviso-demo-apagado`, `escenarios-sin-clave`.

## Cómo probarlo en local

```bash
# 1. API y MCP en marcha (ver docs/instalacion.md §8 y §9); el MCP debe autorizar el origen del backoffice:
#    QTPILLO_MCP_ORIGENES_PERMITIDOS=http://localhost:4210
# 2. apps/web/.env
PUBLIC_API_URL=http://localhost:8000
PUBLIC_MCP_URL=http://localhost:8765
# 3.
pnpm --filter web start   # entra con una cuenta administradora y ve a /backoffice/integracion
```

Sin `PUBLIC_MCP_URL` la consola sigue funcionando por REST y lo dice en la tarjeta de salud y en el playground.

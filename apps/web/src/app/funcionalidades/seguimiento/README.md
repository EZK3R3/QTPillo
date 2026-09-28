# Seguimiento de reportes (`/mis-reportes`, `/mis-reportes/:id`, `/mis-reportes/:id/comprobante`)

El ciudadano ve solo lo suyo (la RLS filtra en el servidor) y nunca el score, las señales, el motivo, el validador ni el payload de custodia.

| archivo | qué hace |
|---|---|
| `seguimiento.routes.ts` | `SEGUIMIENTO_ROUTES`; comparte los proveedores de la cola con `/reportar`; `:id/comprobante` lleva `data.layout = 'documento'` (sin cabecera ni navegación) y carga su componente lazy |
| `historial.logica.ts` (+spec) | lógica pura del historial: `GRUPOS_ESTADO` (5 grupos ↔ los 10 valores de `estado_reporte`, exhaustivo por tipo con `GRUPO_DE_ESTADO`): Enviados (`recibido`, `en_analisis`), En revisión (`en_revision`, `devuelto`), Decididos (`aprobado`, `rechazado`, `duplicado`, `descartado`), Archivados (`purgado`), Con incidencia (`error_analisis`); `filtrarHistorial(filas, { grupo, desde, hasta })` por fecha civil de Bogotá, inclusiva; `resumirHistorial`; presets de 7, 30 y 90 días; `leerFiltrosDeParams` / `aParams` para `?estado=&desde=&hasta=` (params inválidos → sin ese filtro; `desde > hasta` descarta el rango) |
| `resumen-reportes.component.ts` | `qx-resumen-reportes`: total, barra apilada decorativa por grupo y leyenda con los conteos (`data-grupo-<g>`); solo conteos |
| `filtros-historial.component.ts` | `qx-filtros-historial`: chips de grupo con conteo (`aria-pressed`, 44 px), presets de fecha y rango propio; emite los filtros, que la pantalla escribe en la URL con `replaceUrl` |
| `comprobante-reporte.component.ts` (+spec) | comprobante imprimible (DA-48) dentro de `qx-documento-verificacion` (franjas QUIPUX): número de expediente legible, estado, «Enviado», «Última actualización» (decisión, fin del análisis o envío, todas del servidor), «Código con que se aprobó» si `aprobado` (quien revisa aprueba el reporte; la infracción la establece la autoridad), `qx-qr-codigo` a `${origin}/verificar/<numero>` y qué garantiza la verificación; «Imprimir o guardar PDF» con `window.print` y `@media print` que oculta las acciones. El número (y con él el QR) existe desde la recepción: la base lo asigna al crear el reporte; una fila sin número (respaldo para datos anteriores) → `aviso-sin-expediente` sin QR; ajeno, inexistente o abierto sin sesión → «No encontramos este reporte». Aquí **no** se crea ninguna sesión ni se pide token de CAPTCHA: quien llega sin sesión nunca podría ver el reporte (la RLS filtra por `auth.uid()`), así que no se le da una identidad nueva para acabar en el mismo sitio |
| `mis-reportes.component.ts` (+spec) | historial de `v_mis_reportes` ordenado por `analisis_creado_en desc`: `qx-resumen-reportes`, `qx-filtros-historial` (filtros en el cliente sobre la misma lectura, en la URL), conteo «Mostrando n de m», estado vacío filtrado con «Ver todos mis reportes», el número de expediente en cada fila (`item-numero-expediente`; respaldo «Número pendiente» para una fila vieja sin él) y, por fila con número, el enlace `lnk-comprobante`; búsqueda por número (`input-buscar-mis-reportes`, espera de 350 ms) que filtra **en el servidor** sobre mis filas con `listar(busqueda)` (número completo, últimos dígitos o año, saneado con `normalizarBusqueda`), con `busqueda-sin-resultados` y «Ver todos mis reportes»; `qx-state-badge`, esqueleto, estado vacío con «Reportar»; «En vivo» / «Actualización periódica» según `RealtimeService`; refresca también al volver a la pestaña y tras un envío de la cola. Enlace `nav-mi-cuenta` a `/mi-cuenta`. Con la sesión anónima ofrece `qx-vincular-correo`; al confirmar el correo la tarjeta desaparece con la sesión anónima y la pantalla muestra `aviso-correo-confirmado` (`alTransitarCuenta`, `correo_confirmado`). Sin sesión persistida y con el CAPTCHA activo pide el token `anonimo` a `qx-captcha` antes de `asegurarSesion(token)` (DA-19) |
| `detalle-reporte.component.ts` (+spec) | estado y su explicación, «Reporte aprobado con el código <código>» si `aprobado`, línea de tiempo, derivada (redactada o miniatura) descargada con el JWT como Object URL tras registrar el acceso, número de expediente bajo el título (`detalle-numero-expediente`; «Número de expediente pendiente» si la fila no lo trae) y en mono con `qx-qr-codigo` hacia `/verificar/<numero>` y el enlace «Ver comprobante» (`lnk-comprobante`); un reporte ajeno o inexistente muestra «No encontramos este reporte». Misma regla de CAPTCHA `anonimo` y del aviso `aviso-correo-confirmado` que la lista |
| `vincular-correo.component.ts` (+spec) | invitación a conservar la sesión anónima con un correo (DA-18): `SesionService.vincularCorreo(correo, ${origin}/mi-cuenta)` → `auth.updateUser({ email }, { emailRedirectTo })` conserva el `uid`. Tras enviar muestra el mensaje neutro `MENSAJE_VINCULAR` (E7.3: un correo que ya tiene reportes recibe el mismo texto) y `qx-form-codigo` en modo `email_change` para confirmar con el código de 6 dígitos sin salir de la pantalla; el enlace del correo vuelve a `/mi-cuenta`. Su propio `aviso-correo-confirmado` solo se ve en un anfitrión que no la retire: `/mis-reportes`, `/mis-reportes/:id` y `/mi-cuenta` la muestran únicamente con la sesión anónima y dan ellos el aviso |
| `reportes.service.ts` (+spec) | `listar(busqueda?)` (filtro de `numero_expediente` con `aplicarFiltroExpediente`), `fila(id)` (comprobante), `contar()` (`head: true, count: exact`, portada anónima), `estados()` (solo `estado`, resumen de la portada), `detalle` (vista + `custodia_eventos` + `evidencias` derivadas), `descargarDerivada` (`registrar_acceso_evidencia()` y después `evidencias-derivadas`; `null` si cualquiera falla) |
| `linea-tiempo.ts` (+spec) | `construirLineaTiempo` (lista blanca `reporte_creado`, `evidencia_recibida`, `analisis_encolado`, `analisis_iniciado`, `analisis_completado`, `estado_cambiado`, `decision_registrada`; descarta el payload salvo `de`/`a` traducidos por el enum) y `explicarEstado` |

Lo que el ciudadano lee es solo `v_mis_reportes`, su cadena (lista blanca) y la redactada o miniatura (E11.1); la
decisión del validador le llega por Realtime sin recargar (`apps/web/e2e/realtime.spec.ts`, E11.2).

La confirmación del correo no llega por el output de `qx-form-codigo`: `verificarCodigo` cambia la sesión antes de
resolver y ese cambio retira la tarjeta. Las pantallas reaccionan a la transición de la sesión con `alTransitarCuenta`
([`cuenta/README.md`](../cuenta/README.md), «El padre reacciona a la sesión»).

## `data-testid`

`pantalla-mis-reportes`, `modo-actualizacion` (`data-modo`), `nav-mi-cuenta`, `captcha` (`data-activo`), `lista-reportes`,
`item-reporte` (`data-reporte-id`), `badge-estado`, `btn-reportar-vacio`, `resumen-reportes` (`data-total`, `data-grupo-<g>`),
`filtros-historial`, `filtro-grupo-todos`, `filtro-grupo-<g>` (`enviados`, `en_revision`, `decididos`, `archivados`, `con_incidencia`;
`aria-pressed`), `filtro-dias-todo`, `filtro-dias-7|30|90`, `filtro-desde`, `filtro-hasta`, `btn-limpiar-filtros`, `conteo-historial`,
`historial-vacio-filtrado`, `btn-limpiar-filtros-vacio`, `item-numero-expediente`, `input-buscar-mis-reportes`, `busqueda-sin-resultados`,
`btn-limpiar-busqueda`, `lnk-comprobante` (`data-reporte-id`), `pantalla-comprobante`
(`data-estado-carga`: `cargando`, `listo`, `no_encontrado`, `error`), `comprobante-expediente`, `comprobante-datos`,
`comprobante-codigo`, `comprobante-sin-datos`, `lnk-verificar-comprobante`, `btn-imprimir-comprobante`, `aviso-sin-expediente`,
`comprobante-no-encontrado`, `lnk-volver-comprobante`, `pantalla-detalle-reporte` (`data-estado-carga`),
`explicacion-estado`, `detalle-numero-expediente`, `imagen-derivada`, `expediente`, `qr-codigo`, `linea-tiempo`, `detalle-no-encontrado`,
`vincular-correo`, `input-correo`, `btn-vincular-correo`, `error-vincular`, `aviso-vincular-enviado`,
`aviso-correo-confirmado`; del código: `form-codigo-cuenta` (`data-tipo="email_change"`), `input-codigo-cuenta`,
`btn-verificar-codigo`, `error-codigo-cuenta`.

Pruebas: `historial.logica.spec.ts`, `comprobante-reporte.component.spec.ts`, `mis-reportes.component.spec.ts` (también resumen,
chips que cambian la lista y la URL, fechas, estado vacío filtrado y params inválidos) y `detalle-reporte.component.spec.ts` (también la confirmación del correo: aviso
sin NG0953, nunca al abrir con cuenta ni al pasar a otra cuenta), `vincular-correo.component.spec.ts`,
`reportes.service.spec.ts`, `linea-tiempo.spec.ts`; e2e `apps/web/e2e/seguimiento.spec.ts` (sin score, aislamiento
entre sesiones) y `realtime.spec.ts` (decisión en vivo; requiere `QX_E2E_REPORTE_EN_REVISION=id1,id2`).

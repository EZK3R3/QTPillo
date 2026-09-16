# Seguimiento de reportes (`/mis-reportes`, `/mis-reportes/:id`)

El ciudadano ve solo lo suyo (la RLS filtra en el servidor) y nunca el score, las señales ni el payload de custodia.

| archivo | qué hace |
|---|---|
| `seguimiento.routes.ts` | `SEGUIMIENTO_ROUTES`; comparte los proveedores de la cola con `/reportar` |
| `mis-reportes.component.ts` (+spec) | lista de `v_mis_reportes` ordenada por `analisis_creado_en desc`, `qx-state-badge`, esqueleto, estado vacío con «Reportar»; «En vivo» / «Actualización periódica» según `RealtimeService`; refresca también al volver a la pestaña y tras un envío de la cola. Enlace `nav-mi-cuenta` a `/mi-cuenta`. Con la sesión anónima ofrece `qx-vincular-correo`; al confirmar el correo la tarjeta desaparece con la sesión anónima y la pantalla muestra `aviso-correo-confirmado` (`alTransitarCuenta`, `correo_confirmado`). Sin sesión persistida y con el CAPTCHA activo pide el token `anonimo` a `qx-captcha` antes de `asegurarSesion(token)` (DA-19) |
| `detalle-reporte.component.ts` (+spec) | estado y su explicación, línea de tiempo, derivada (redactada o miniatura) descargada con el JWT como Object URL tras registrar el acceso, número de expediente en mono con `qx-qr-codigo` hacia `/verificar/<numero>`; un reporte ajeno o inexistente muestra «No encontramos este reporte». Misma regla de CAPTCHA `anonimo` y del aviso `aviso-correo-confirmado` que la lista |
| `vincular-correo.component.ts` (+spec) | invitación a conservar la sesión anónima con un correo (DA-18): `SesionService.vincularCorreo(correo, ${origin}/mi-cuenta)` → `auth.updateUser({ email }, { emailRedirectTo })` conserva el `uid`. Tras enviar muestra el mensaje neutro `MENSAJE_VINCULAR` (E7.3: un correo que ya tiene reportes recibe el mismo texto) y `qx-form-codigo` en modo `email_change` para confirmar con el código de 6 dígitos sin salir de la pantalla; el enlace del correo vuelve a `/mi-cuenta`. Su propio `aviso-correo-confirmado` solo se ve en un anfitrión que no la retire: `/mis-reportes`, `/mis-reportes/:id` y `/mi-cuenta` la muestran únicamente con la sesión anónima y dan ellos el aviso |
| `reportes.service.ts` (+spec) | `listar`, `detalle` (vista + `custodia_eventos` + `evidencias` derivadas), `descargarDerivada` (`registrar_acceso_evidencia()` y después `evidencias-derivadas`; `null` si cualquiera falla) |
| `linea-tiempo.ts` (+spec) | `construirLineaTiempo` (lista blanca `reporte_creado`, `evidencia_recibida`, `analisis_encolado`, `analisis_iniciado`, `analisis_completado`, `estado_cambiado`, `decision_registrada`; descarta el payload salvo `de`/`a` traducidos por el enum) y `explicarEstado` |

Lo que el ciudadano lee es solo `v_mis_reportes`, su cadena (lista blanca) y la redactada o miniatura (E11.1); la
decisión del validador le llega por Realtime sin recargar (`apps/web/e2e/realtime.spec.ts`, E11.2).

La confirmación del correo no llega por el output de `qx-form-codigo`: `verificarCodigo` cambia la sesión antes de
resolver y ese cambio retira la tarjeta. Las pantallas reaccionan a la transición de la sesión con `alTransitarCuenta`
([`cuenta/README.md`](../cuenta/README.md), «El padre reacciona a la sesión»).

## `data-testid`

`pantalla-mis-reportes`, `modo-actualizacion` (`data-modo`), `nav-mi-cuenta`, `captcha` (`data-activo`), `lista-reportes`,
`item-reporte` (`data-reporte-id`), `badge-estado`, `btn-reportar-vacio`, `pantalla-detalle-reporte` (`data-estado-carga`),
`explicacion-estado`, `imagen-derivada`, `expediente`, `qr-codigo`, `linea-tiempo`, `detalle-no-encontrado`,
`vincular-correo`, `input-correo`, `btn-vincular-correo`, `error-vincular`, `aviso-vincular-enviado`,
`aviso-correo-confirmado`; del código: `form-codigo-cuenta` (`data-tipo="email_change"`), `input-codigo-cuenta`,
`btn-verificar-codigo`, `error-codigo-cuenta`.

Pruebas: `mis-reportes.component.spec.ts` y `detalle-reporte.component.spec.ts` (también la confirmación del correo: aviso
sin NG0953, nunca al abrir con cuenta ni al pasar a otra cuenta), `vincular-correo.component.spec.ts`,
`reportes.service.spec.ts`, `linea-tiempo.spec.ts`; e2e `apps/web/e2e/seguimiento.spec.ts` (sin score, aislamiento
entre sesiones) y `realtime.spec.ts` (decisión en vivo; requiere `QX_E2E_REPORTE_EN_REVISION=id1,id2`).

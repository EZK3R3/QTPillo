# Portada (`/`)

Hub del ciudadano (R1). Una sola acción principal, dominante y a una mano en el móvil: **Reportar**. Abrirla no crea
sesión ni hace ningún `POST /auth/v1/*`: el panel de acceso solo lee la sesión que ya exista.

| pieza | qué hace |
|---|---|
| `inicio.component.ts` (+spec) | CTA `btn-reportar`; accesos en tarjetas (Mi historial, Pico y placa hoy, Verificar un expediente, Infracciones) y «Mi cuenta»; en escritorio, columna lateral fija con el recordatorio y el panel; debajo, cómo funciona con `qx-patron-convergencia`, lo que garantizamos y la consulta rápida de pico y placa |
| `consulta-rapida.component.ts` | `qx-consulta-rapida`: banda oscura de cierre con `lnk-pico-y-placa-inicio` y el enlace al catálogo; componente propio para que cada hoja de estilos quede bajo el presupuesto de 4 kB por componente |
| `@defer (on idle)` | `qx-recordatorio-pico-placa` (`infracciones/`) y `qx-panel-acceso` (`cuenta/`) se cargan diferidos: no pesan en el chunk de la portada ni retrasan el CTA; mientras tanto se ve un esqueleto |

El panel (`qx-panel-acceso`) ofrece entrar o crear cuenta con el correo sin contraseña (DA-47), el resumen propio con
sesión y «Ir al backoffice» al personal; el recordatorio (DA-41) solo aparece si la persona guardó su dígito en
`/infracciones/pico-y-placa`, y solo entonces se pide el catálogo. Detalle en `funcionalidades/cuenta/README.md` y
`funcionalidades/infracciones/README.md`.

## `data-testid`

`pantalla-inicio`, `btn-reportar`, `lnk-mis-reportes`, `lnk-pico-y-placa-hoy`, `lnk-verificar`, `lnk-infracciones`,
`nav-mi-cuenta`, `como-funciona`, `paso-1` … `paso-4`, `patron-convergencia`, `lnk-transparencia-inicio`, `garantias`,
`consulta-rapida`, `lnk-pico-y-placa-inicio`; diferidos: `panel-acceso` y `recordatorio-pico-placa` (y los suyos).

## Pruebas

`inicio.component.spec.ts` (CTA único, accesos, diferidos sin Auth, base ni catálogo; validador con resumen y botón del
backoffice; recordatorio que pide el catálogo); e2e `apps/web/e2e/inicio.spec.ts` y `produccion.spec.ts`. Si cambia la
portada, regenerar las capturas del manifest: `pnpm --filter web build && pnpm --filter web capturas` y volver a construir.

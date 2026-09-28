# Portada (`/`)

Hub del ciudadano (R1). Una sola acción principal, dominante y a una mano en el móvil: **Reportar**. Abrirla no crea
sesión ni hace ningún `POST /auth/v1/*`: el panel de acceso solo lee la sesión que ya exista.

| pieza | qué hace |
|---|---|
| `inicio.component.ts` (+spec) | CTA `btn-reportar`; accesos en tarjetas (Mi historial, Pico y placa hoy, Verificar un expediente, Infracciones) y «Mi cuenta»; en escritorio, columna lateral fija con el recordatorio y el panel; debajo, «Tu seguridad primero», cómo funciona con `qx-patron-convergencia`, lo que garantizamos, el resumen de cifras públicas y la consulta rápida de pico y placa |
| `seguridad-primero.component.ts` | `qx-seguridad-primero`: no reportar conduciendo, no discutir ni confrontar, solo desde el espacio público y, en una emergencia, la Línea 123 (`tel:123`, 44 px). Sin botones. Componente propio para que la hoja de estilos de la portada siga bajo los 4 kB |
| `consulta-rapida.component.ts` | `qx-consulta-rapida`: banda oscura de cierre con `lnk-pico-y-placa-inicio` y el enlace al catálogo; componente propio por el mismo presupuesto |
| `@defer (on idle)` | `qx-recordatorio-pico-placa` (`infracciones/`) y `qx-panel-acceso` (`cuenta/`) se cargan diferidos: no pesan en el chunk de la portada ni retrasan el CTA; mientras tanto se ve un esqueleto |
| `@defer (on viewport)` | `qx-cifras-portada` (`funcionalidades/transparencia/`, del change de métricas): llega al acercarse a la vista, con el espacio reservado por `.qx-reserva-cifras` (`styles.css`) |

Veracidad: la portada dice que **ninguna infracción se aprueba sin que una persona la revise** y que la IA no sanciona;
no promete que una persona tome cada decisión (el sistema cierra solo los reportes «No verificable» y los duplicados
exactos). El paso 4 es «Una persona aprueba o rechaza».

El panel (`qx-panel-acceso`) ofrece entrar o crear cuenta con el correo sin contraseña (DA-47), el resumen propio con
sesión y «Ir al backoffice» al personal; el recordatorio (DA-41) solo aparece si la persona guardó su dígito en
`/infracciones/pico-y-placa`, y solo entonces se pide el catálogo. Detalle en `funcionalidades/cuenta/README.md` y
`funcionalidades/infracciones/README.md`.

## `data-testid`

`pantalla-inicio`, `btn-reportar`, `lnk-mis-reportes`, `lnk-pico-y-placa-hoy`, `lnk-verificar`, `lnk-infracciones`,
`nav-mi-cuenta`, `seguridad-primero`, `lnk-llamar-123-inicio`, `como-funciona`, `paso-1` … `paso-4`,
`patron-convergencia`, `lnk-transparencia-inicio`, `garantias`, `reserva-cifras`, `consulta-rapida`,
`lnk-pico-y-placa-inicio`; diferidos: `panel-acceso`, `recordatorio-pico-placa` y los de `qx-cifras-portada` (y los suyos).
Los únicos botones de `pantalla-inicio` son `btn-reportar` y `btn-enviar-acceso` (del panel).

## Pruebas

`inicio.component.spec.ts` (CTA único, accesos, diferidos sin Auth, base ni catálogo; validador con resumen y botón del
backoffice; recordatorio que pide el catálogo; «Tu seguridad primero» sin botones; la ranura de cifras con su reserva;
textos veraces; vocabulario); e2e `apps/web/e2e/inicio.spec.ts` y `produccion.spec.ts`. Si cambia la portada,
regenerar las capturas del manifest: `pnpm --filter web build && pnpm --filter web capturas` y volver a construir.

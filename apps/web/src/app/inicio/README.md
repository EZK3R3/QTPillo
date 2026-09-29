# Portada (`/`)

Hub del ciudadano (R1). La primera impresión es limpia y centrada en una sola acción, dominante y a una mano en el
móvil: **Reportar**. Abrirla no crea sesión ni hace ningún `POST /auth/v1/*`: el panel de acceso solo lee la sesión
que ya exista.

| pieza | qué hace |
|---|---|
| `heroe.component.ts` | `qx-heroe`: el símbolo animado y las letras de QTPillo centrados, el título «¿Viste una infracción? Repórtala.», una frase, el CTA y dos accesos directos: «Consultar infracciones» (`lnk-infracciones`, `/infracciones`) y la cuenta (`nav-mi-cuenta`, con la misma lógica que `qx-boton-cuenta`, `accesoCuenta`: «Iniciar sesión» a `/ingresar` sin sesión o con la anónima, «Mi cuenta» a `/mi-cuenta` con una cuenta, `data-estado` `ingresar` o `cuenta`; mientras se lee la sesión, un hueco reservado `reserva-acceso-cuenta`, oculto al lector). Detrás, anillos de lente que se expanden desde el símbolo |
| `compartido/ui/simbolo-vivo.component.ts` | `qx-simbolo-vivo` (decorativo, compartido con `/infracciones/transparencia`): los trazos del símbolo se dibujan al entrar, la pupila aparece y los tres trazos de captura destellan; cada 7 s el ojo parpadea como un obturador y los trazos hacen «clic». Con puntero fino la pupila lo sigue (`mirada`, acotada al ojo); en táctil mira a los lados. `atento` (hover o foco en «Reportar») abre el ojo |
| `boton-reportar.component.ts` | `qx-boton-reportar`: el `<button>` `btn-reportar` que navega a `/reportar`, con la cámara y los tres trazos de captura; halo que respira y un brillo que lo recorre; con hover o foco, azul eléctrico y trazos que destellan |
| `inicio.component.ts` (+spec) | compone la portada: héroe; accesos rápidos (Mis reportes, Pico y placa hoy, Verificar); «Tu cuenta» con el panel de acceso y el recordatorio de pico y placa diferidos (`@defer (on idle)`); cómo funciona; lo que garantizamos; «Tu seguridad primero»; la consulta rápida. Las secciones entran con un desplazamiento ligado al scroll (solo transform, sin cambiar la opacidad del texto) |
| `pasos-portada.component.ts` | `qx-pasos-portada`: los cuatro momentos como línea de tiempo con el trazo redondo de la marca (vertical en móvil, horizontal desde 960 px) y el enlace a `/infracciones/transparencia` |
| `garantias-portada.component.ts` | `qx-garantias-portada`: cuatro compromisos; el primero depende del modo de la galería (DA-61) |
| `seguridad-primero.component.ts` | `qx-seguridad-primero`: no reportar conduciendo, no confrontar, solo desde el espacio público y la Línea 123 (`tel:123`, 44 px). Sin botones |
| `consulta-rapida.component.ts` | `qx-consulta-rapida`: banda oscura de cierre con el símbolo en negativo, `lnk-pico-y-placa-inicio` y el enlace al catálogo |

Cada pieza tiene su componente para que ninguna hoja de estilos pase de los 4 kB (`anyComponentStyle`). Toda
animación se apaga con `prefers-reduced-motion` o con «Movimiento reducido» (el reposo es el estado final) y el
seguimiento del puntero no se activa. Las cifras del piloto no están en la portada: su resumen vive en la bandeja del
backoffice.

Veracidad: la portada dice que **ninguna infracción se aprueba sin que una persona la revise** y que la IA no sanciona;
no promete que una persona tome cada decisión (el sistema cierra solo los reportes «No verificable» y los duplicados
exactos). El paso 4 es «Una persona aprueba o rechaza».

El panel (`qx-panel-acceso`, de `funcionalidades/cuenta/`) muestra el acceso a la cuenta, el resumen propio con sesión
y «Ir al backoffice» al personal; el recordatorio (DA-41) solo aparece si la persona guardó su dígito en
`/infracciones/pico-y-placa`, y solo entonces se pide el catálogo. Detalle en `funcionalidades/cuenta/README.md` y
`funcionalidades/infracciones/README.md`.

## `data-testid`

`pantalla-inicio`, `heroe`, `simbolo-vivo`, `btn-reportar`, `lnk-infracciones`, `nav-mi-cuenta` (`data-estado`),
`reserva-acceso-cuenta`, `lnk-mis-reportes`,
`lnk-pico-y-placa-hoy`, `lnk-verificar`, `seccion-cuenta`, `como-funciona`, `paso-1` … `paso-4`,
`lnk-transparencia-inicio`, `garantias`, `seguridad-primero`, `lnk-llamar-123-inicio`, `consulta-rapida`,
`lnk-pico-y-placa-inicio`; diferidos: `panel-acceso`, `recordatorio-pico-placa` (y los suyos). Fuera del panel, el
único botón de `pantalla-inicio` es `btn-reportar`.

## Pruebas

`inicio.component.spec.ts` (héroe, CTA único, accesos directos y etiqueta de la cuenta, símbolo atento con el CTA,
accesos rápidos, orden de las secciones y sin cifras, diferidos sin Auth, base ni catálogo; validador con resumen y
botón del backoffice; «Tu seguridad primero» sin botones; garantía de la galería; textos veraces; vocabulario y sin
demostraciones), `compartido/ui/simbolo-vivo.component.spec.ts` (mirada acotada, movimiento reducido, piezas del símbolo); e2e
`apps/web/e2e/inicio.spec.ts` y `produccion.spec.ts`. Si cambia la portada, regenerar las capturas del manifest:
`pnpm --filter web build && pnpm --filter web capturas` y volver a construir.

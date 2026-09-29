# Accesibilidad (`/accesibilidad`)

Página institucional pública de las superficies `portal` y `todo`, sin guardas ni sesión. Nunca del backoffice:
`scripts/verificar-chunks.mjs` falla si el build `backoffice` incluye cualquier archivo de esta carpeta. Registro en
`app.routes.ts` (`cargar.<área>` con `typeof QX_SUPERFICIE`) y `title` en la hija de `accesibilidad.routes.ts`.

| ruta | pantalla | `title` | `data-testid` |
|---|---|---|---|
| `/accesibilidad` | `accesibilidad.component.ts` (`qx-declaracion-accesibilidad`) | Accesibilidad — QTPillo | `pantalla-accesibilidad` |

## Contenido

- `h1`: el título de la declaración; bajada de la página.
- «Tus ajustes» (`ajustes-accesibilidad`): `qx-panel-accesibilidad` incrustado (sin título propio ni «Cerrar»), antes
  del documento para cambiar los ajustes aquí mismo.
- La declaración con `qx-documento-legal`: `contenido/declaracion.ts` (`DECLARACION_ACCESIBILIDAD`, versión `1.2`, vigente
  desde el 29 de septiembre de 2026, «Lo esencial» en `esencial[]`). Marco (Ley 1346 de 2009 arts. 9 y 21, Ley 1618 de
  2013 art. 16, Ley 1680 de 2013, Ley 1712 de 2014 art. 8, Resolución 1519 de 2020 Anexo 1 como modelo), referencia
  WCAG 2.1 AA y meta 2.2 AA, estado parcialmente conforme, alcance (incluidos el ingreso, la creación de la cuenta y la
  recuperación de la contraseña), método (autoevaluación, axe en claro, oscuro y contraste alto, contraste medido,
  teclado, formularios de la cuenta según los criterios 3.3.7 y 3.3.8 de las WCAG 2.2: etiquetas visibles, errores unidos
  a su campo, foco al título de cada paso, pegar y gestor de contraseñas, mostrar u ocultar, aviso de Bloq Mayús, sin
  pedir la contraseña dos veces y con el correo ya escrito en los pasos siguientes), ajustes disponibles (también en el
  área del personal) con la lectura en voz alta (la voz del dispositivo no saca el texto del equipo; la de QTPillo lo
  convierte en audio en nuestro servidor al momento, sin guardar ni el texto ni el audio, y necesita internet;
  «Automática» y la lectura de lo que se selecciona), uso de la captura con lector de pantalla y teclado, limitaciones
  conocidas (entre ellas, la revisión manual pendiente con TalkBack y VoiceOver y los correos de la cuenta: en español,
  código y enlace que vencen en 1 hora, cupo de envíos del piloto), canal para reportar barreras (plazo de la Ley 1755 de
  2015), Signos en Red y ConVerTIC, y fechas de preparación y de actualización.
- «Páginas relacionadas» (proyectadas al final del documento): `/como-funciona`, `/mapa-del-sitio` y `/contacto`,
  porque `qx-markdown` solo enlaza `https://`.

La versión y la huella SHA-256 de cada versión publicada están fijadas en `accesibilidad.component.spec.ts`
(`PUBLICADAS`): cambiar una letra obliga a publicar una versión nueva con su huella; nunca se reescribe una versión
publicada. El correo de accesibilidad (`accesibilidad@qtpillo.com`) va como texto, sin `mailto:`.

## `data-testid`

`pantalla-accesibilidad`, `ajustes-accesibilidad`, `accesibilidad-relacionadas`, `lnk-como-funciona`,
`lnk-mapa-sitio`, `lnk-contacto`; además los de `qx-documento-legal` (`documento-legal`, `documento-version`,
`documento-esencial`, `documento-indice`, `indice-<id>`, `btn-imprimir`…) y los del panel
(`compartido/accesibilidad/README.md`).

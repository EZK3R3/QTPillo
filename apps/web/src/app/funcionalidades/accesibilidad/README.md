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
- La declaración con `qx-documento-legal`: `contenido/declaracion.ts` (`DECLARACION_ACCESIBILIDAD`, versión `1.0`, vigente
  desde el 27 de septiembre de 2026, «Lo esencial» en `esencial[]`). Marco (Ley 1346 de 2009 arts. 9 y 21, Ley 1618 de
  2013 art. 16, Ley 1680 de 2013, Ley 1712 de 2014 art. 8, Resolución 1519 de 2020 Anexo 1 como modelo), referencia
  WCAG 2.1 AA y meta 2.2 AA, estado parcialmente conforme, método (autoevaluación, axe en claro, oscuro y contraste alto,
  contraste medido, teclado), ajustes disponibles, uso de la captura con lector de pantalla y teclado, limitaciones
  conocidas, canal para reportar barreras (plazo de la Ley 1755 de 2015), Signos en Red y ConVerTIC, y fecha de revisión.
- «Páginas relacionadas» (proyectadas al final del documento): `/como-funciona`, `/mapa-del-sitio` y `/contacto`,
  porque `qx-markdown` solo enlaza `https://`.

La versión y la huella SHA-256 del texto están fijadas en `accesibilidad.component.spec.ts`: cambiar una letra obliga a
cambiar la versión y la huella. El correo de accesibilidad es de demostración y va como texto, sin `mailto:`.

## `data-testid`

`pantalla-accesibilidad`, `ajustes-accesibilidad`, `accesibilidad-relacionadas`, `lnk-como-funciona`,
`lnk-mapa-sitio`, `lnk-contacto`; además los de `qx-documento-legal` (`documento-legal`, `documento-version`,
`documento-esencial`, `documento-indice`, `indice-<id>`, `btn-imprimir`…) y los del panel
(`compartido/accesibilidad/README.md`).

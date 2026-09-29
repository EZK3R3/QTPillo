# Términos y derechos de autor (`/terminos`, `/derechos-de-autor`)

Páginas públicas de las superficies `portal` y `todo`, sin guardas ni sesión. Nunca del backoffice:
`scripts/verificar-chunks.mjs` falla si el build `backoffice` incluye cualquier archivo de esta carpeta (el pie del
personal enlaza estas páginas en el portal). Registro en `app.routes.ts` (`cargar.<área>` con `typeof QX_SUPERFICIE`)
y `title` en las hijas de `terminos.routes.ts` y `derechos-autor.routes.ts`.

| ruta | pantalla | `title` | `data-testid` |
|---|---|---|---|
| `/terminos` | `terminos.component.ts` (`qx-terminos`) | Términos y condiciones — QTPillo | `pantalla-terminos` |
| `/derechos-de-autor` | `derechos-autor.component.ts` (`qx-derechos-autor`) | Derechos de autor — QTPillo | `pantalla-derechos-de-autor` |

## Documentos (R2.10-R2.12)

| contenido | documento | requisitos |
|---|---|---|
| `contenido/terminos.ts` | Términos y condiciones de uso de QTPillo, versión 1.1 (`VERSION_TERMINOS`), vigente desde el 29 de septiembre de 2026 | condiciones, alcances y límites de uso; derechos y deberes; límites de responsabilidad; contacto del Centro de Atención QTPillo (`atencion@qtpillo.com`, horario, sin teléfono propio); el reporte es información que la autoridad valora y ninguna infracción se aprueba sin que una persona la revise; uso responsable sin tono acusatorio (fraude procesal, art. 453 del Código Penal); aceptación electrónica (Ley 527 de 1999), también al crear una cuenta con la casilla de autorización; la cuenta opcional y personal: custodiar la contraseña, no compartir la cuenta, qué hacer ante un acceso ajeno (crear una contraseña nueva con «¿Olvidaste tu contraseña?», cierre de las demás sesiones, contacto), avisos de seguridad por correo y correos de Resend desde `no-reply@qtpillo.com` |
| `contenido/derechos-autor.ts` | Política de derechos de autor y autorización de uso, versión 1.1, vigente desde el 29 de septiembre de 2026 | titularidad y licencias (código, marca, íconos Lucide ISC, Lato y JetBrains Mono con SIL Open Font License 1.1 servidas desde el propio origen); las fotos siguen siendo de quien las toma y solo se autorizan para tramitar, verificar y producir estadísticas sin datos personales; reutilización de las cifras públicas citando la fuente; uso indebido por atencion@qtpillo.com y datos personales por datos.personales@qtpillo.com |

Cada módulo exporta `DOCUMENTO: DocumentoLegal` («Lo esencial» en `esencial`, el resto en `contenido`, en el subconjunto
de `qx-markdown`) y `HUELLA_SHA256`. Las páginas lo pintan con `qx-documento-legal` (versión, vigencia, huella calculada
en el navegador, «Lo esencial», índice e «Imprimir»); el `h1` es el título del documento. Los enlaces internos van en
«Documentos relacionados», fuera del markdown, que solo enlaza `https://`.

Cambiar el texto exige una versión nueva: cada spec recalcula la huella del contenido y la compara con la publicada para
esa versión (`PUBLICADAS`), así una versión publicada nunca se reescribe.

`contenido/version-terminos.ts` exporta `VERSION_TERMINOS`, la `version` de los Términos publicados, en un módulo aparte
del texto: `aceptacionActual()` de `funcionalidades/cuenta/cuenta.logica.ts` la guarda al crear una cuenta
(`user_metadata.terminos_version`, junto a `politica_version` = `VERSION_POLITICA_PRIVACIDAD`) sin cargar el documento.
Publicar una versión nueva de los Términos es cambiar esa constante, el texto y su huella.

## `data-testid`

`pantalla-terminos`, `pantalla-derechos-de-autor`, `documentos-relacionados`, `relacionado-politica`,
`relacionado-derechos-autor`, `relacionado-terminos`, `relacionado-centro-privacidad`, `relacionado-cifras`,
`relacionado-contacto` y los de `qx-documento-legal` (`documento-legal` con `data-documento`, `documento-version`,
`documento-vigente-desde`, `documento-huella`, `btn-imprimir`, `documento-esencial`, `documento-indice`,
`documento-texto`).

## Pruebas

`contenido/terminos.spec.ts` y `contenido/derechos-autor.spec.ts` (huella por versión, subconjunto de markdown, enlaces
`https://` y contenido mínimo; en los Términos, además, `VERSION_TERMINOS` y la cuenta con correo y contraseña),
`terminos.component.spec.ts` y `derechos-autor.component.spec.ts`.

# Contacto y mapa del sitio (`/contacto`, `/mapa-del-sitio`)

Páginas institucionales públicas de las superficies `portal` y `todo`, sin guardas ni sesión. Nunca del backoffice:
`scripts/verificar-chunks.mjs` falla si el build `backoffice` incluye cualquier archivo de esta carpeta (el pie del
personal enlaza los documentos legales en el portal). Registro en `app.routes.ts` (`cargar.contacto` y
`cargar.mapaSitio` con `typeof QX_SUPERFICIE`) y `title` en las hijas de `contacto.routes.ts` y `mapa-sitio.routes.ts`.

| ruta | pantalla | `title` | qué muestra |
|---|---|---|---|
| `/contacto` | `contacto.component.ts` (`qx-contacto`) | Contacto y PQRSD — QTPillo | «Lo esencial» (cómo escribirnos, el plazo de ley, el canal de datos personales y las emergencias); canales de atención (entidad, correo `mailto:`, horario, domicilio, responsable del tratamiento y las redes oficiales de Quipux con `qx-redes-sociales`); PQRSD con los plazos de la Ley 1755 de 2015, art. 14 (15, 10 y 30 días hábiles; ampliación hasta el doble) y el art. 32 (particulares); qué incluir; emergencias (`tel:123`); protección de datos (consultas 10 + 5 y reclamos 15 + 8 días hábiles; la SIC después del responsable; enlace a la política); accesibilidad (Signos en Red marcable y ConVerTIC); notificaciones judiciales; operador tecnológico. Los cuatro correos `@qtpillo.com` son `mailto:` |
| `/mapa-del-sitio` | `mapa-sitio.component.ts` (`qx-mapa-sitio`) | Mapa del sitio — QTPillo | Las rutas de `RUTAS_PUBLICAS` en cuatro grupos (Servicios, Información, Políticas, Atención y ayuda), cada una una vez; la página actual con `aria-current="page"` |

## Piezas

- `contacto.contenido.ts`: `ESENCIAL_CONTACTO`, `TIPOS_PQRSD`, `PLAZOS_PQRSD` y `AMPLIACION_PQRSD` (Ley 1755),
  `PLAZOS_DATOS` (Ley 1581, arts. 14 y 15), `PLAZO_ACCESIBILIDAD`, `QUE_INCLUIR`, `textoPlazo()` y `textoPlazoDatos()`.
  Los canales, el domicilio y las redes vienen de `compartido/institucional`.
- Los correos van como `mailto:` (`enlaceCanal`); los únicos `tel:` son el 123 y Signos en Red. Las redes son las de
  Quipux, con testids propios de la página (`contacto-red-<red>`): el pie ciudadano, que también se pinta en
  `/contacto`, usa `red-<red>`. Enlaces externos solo a direcciones verificadas, en otra pestaña.
- Objetivo táctil de 44 px para los enlaces que no van dentro de una frase: `.marcar` (los `tel:`, en negrita) y
  `.tactil` (los correos y la oficina del NUSE, sin negrita), con alto mínimo `--qx-tap-min` y el texto centrado en
  vertical; ninguno impide el salto de línea (`.tactil` parte un correo largo donde haga falta), así que su texto
  envuelve en 320 px con el texto máximo. Los enlaces dentro de una frase siguen la excepción en línea de WCAG 2.5.8.

## `data-testid`

`pantalla-contacto`, `contacto-esencial`, `contacto-canales`, `contacto-entidad`, `contacto-correo-atencion`,
`contacto-horario`, `contacto-domicilio`, `contacto-responsable`, `contacto-redes` (la lista de `qx-redes-sociales`) con
`contacto-red-linkedin`, `contacto-red-instagram`, `contacto-red-facebook` y `contacto-red-x`, `contacto-pqrsd`,
`contacto-plazos`, `contacto-emergencias`, `contacto-tel-123`, `contacto-enlace-nuse`, `contacto-datos`,
`contacto-correo-datos`, `contacto-plazo-consultas`, `contacto-plazo-reclamos`, `contacto-sic`, `contacto-politica`,
`contacto-accesibilidad`, `contacto-correo-accesibilidad`, `contacto-tel-signos`, `contacto-correo-notificaciones`,
`contacto-operador`;
`pantalla-mapa-del-sitio`, `mapa-grupo-<grupo>`, `mapa-<ruta>` (`mapa-inicio`, `mapa-contacto`, `mapa-privacidad-politica`…).

## Pruebas

`contacto.component.spec.ts` (plazos exactos, un solo `tel:` por número real, los cuatro correos como `mailto:`, redes
de Quipux con su nombre accesible, ningún aviso ni dato de demostración, enlaces externos verificados, `data-testid` sin
repetir, vocabulario) y `mapa-sitio.component.spec.ts` (cada ruta
pública una vez, grupos con `h2`, `aria-current`).

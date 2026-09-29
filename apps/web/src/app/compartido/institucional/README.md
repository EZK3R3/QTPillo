# Institucional (`compartido/institucional`)

Pie ciudadano, pie del personal, hoja «Más» de la navegación móvil, los enlaces a las redes y los datos que los alimentan. Nada de esto está
en el bundle inicial: los pies llegan con `@defer (on viewport)`, el botón «Más» (`qx-boton-mas`) con
`@defer (on idle)` y su hueco reservado en la barra móvil, y la hoja con `import()` al pulsarlo. Nada de aquí importa de
`funcionalidades/`: el build `backoffice` puede traer el pie del personal sin arrastrar pantallas ciudadanas.

No se importa `@angular/cdk/overlay`: la hoja se ancla abajo con `panelClass: 'qx-hoja-inferior'` y una regla de
`styles.css`. Importar esa entrada pública con `import()` deja vivo todo su espacio de nombres (el módulo de
desplazamiento del CDK incluido) y, por el reparto de esbuild, el código de `@angular/core` y los operadores de rxjs que
usa acaban en el chunk compartido del bundle inicial: medido, 11,68 kB. Si hace falta algo de ahí, se reexporta con
nombre desde un módulo local cargado con `import()` (`export { Overlay } from '@angular/cdk/overlay'`).

## Datos (fuente única)

| pieza | contenido |
|---|---|
| `contacto-institucional.ts` | `CONTACTO_INSTITUCIONAL`: entidad («Centro de Atención QTPillo»), responsable del tratamiento («Organismo de tránsito del piloto»), domicilio (Medellín, Antioquia, Colombia: sin dirección de calle, no hay atención presencial), horario, los cuatro correos `@qtpillo.com` (`atencion`, `datos.personales`, `notificaciones.judiciales`, `accesibilidad`; los mismos de los documentos legales), las redes oficiales de Quipux (`RedSocial` = `{ red, nombre, url }`: LinkedIn, Instagram, Facebook y X, `https://` comprobadas en www.quipux.com el `FECHA_VERIFICACION_REDES`) y el operador tecnológico (Quipux S.A.S., su sitio `https://www.quipux.com/`). Sin teléfonos propios: `LINEA_EMERGENCIAS` (123) y `TELEFONO_SIGNOS_EN_RED` (601 665 1304) son los únicos números |
| `contacto-institucional.logica.ts` | `enlaceCanal(canal)`: `tel:123` y `tel:+576016651304` para la Línea 123 y Signos en Red, `null` para cualquier otro número; `mailto:` para un correo válido, `null` si no lo es. `canalesDeAtencion()` (los cuatro correos con su `mailto:`), `textoDomicilio()`, `nombreAccesibleRed()` («Quipux en LinkedIn (abre en otra pestaña)»), `lineaVersion(version, ahora)` («Versión x · año» de Bogotá), `VERSION_WEB` (la de `package.json`) |
| `enlaces-oficiales.ts` | `ENLACES_OFICIALES`: sitios oficiales con la dirección exacta comprobada el `FECHA_VERIFICACION_ENLACES` (26 de septiembre de 2026): NUSE 123, MinTransporte, RUNT, SIMIT, ANSV, Movilidad de Medellín, SIC (inicio, protección de datos, denuncias de habeas data), ConVerTIC, Signos en Red (noticia del MinTIC), GOV.CO y Quipux; `enPie` es el texto corto con el que aparecen en «Enlaces de interés». Solo `https://` |
| `rutas-publicas.ts` | `RUTAS_PUBLICAS` (`{ ruta, etiqueta, grupo, enPie, enHoja }`): fuente única del pie, la hoja y el mapa del sitio. `rutasDelPie()`, `entradasHoja()` (con «Ajustes de accesibilidad» como acción en la posición 4), `gruposMapaSitio()`, `enlacesPiePersonal(superficie, urlPortal)` y `testidRuta()` (`/privacidad/politica` → `privacidad-politica`) |
| `vocabulario.fixtures.ts` | Guardas para specs: `VOCABULARIO_MOTOR`, `JERGA`, `PORCENTAJE`, `volcarTextoYAtributos()` y `problemasDeVocabulario()` (copia de las reglas de los e2e de `/`) |

## Componentes

| componente | selector | qué pinta |
|---|---|---|
| Pie ciudadano | `qx-pie-portal` | Modelo de la Res. 1519 de 2020, Anexo 2 §2.2.2 y §2.3, sin barra GOV.CO, marca país ni escudo. Arriba, el bloque de marca: `qx-logo variante="marca"` de 32 px, el lema «Lo viste, repórtalo: evidencia verificable para cuidar tu ciudad.» y `qx-redes-sociales` con el título «Síguenos en las redes de Quipux»; siempre a la vista, fuera de los plegables. Después, la franja «¿Emergencia? Llama al 123. QTPillo no es un canal de emergencias.» con `tel:123` de 44 px; las secciones «Atención» (entidad, responsable del tratamiento, domicilio, horario y los cuatro correos como `mailto:`), «Políticas y ayuda» y «Enlaces de interés»; versión y operador tecnológico. Por debajo de 768 px cada sección es un `<details>` con `summary` de 44 px y `h2`; desde 768 px, tres columnas con `h2` (`matchMedia`, sigue los cambios). Sin `<nav>`. Enlaces externos en otra pestaña con `rel="noopener noreferrer"` y «(abre en otra pestaña)» para lectores de pantalla. El relleno inferior deja libre el lanzador del asistente (56 px más las separaciones): ningún enlace queda tapado a 390 × 844 (WCAG 2.4.11) |
| Redes sociales | `qx-redes-sociales` | Las redes oficiales de Quipux (entrada `redes`, por defecto `CONTACTO_INSTITUCIONAL.redes`) como íconos de línea en SVG de 24 × 24 dentro de la plantilla (trazo `currentColor`, extremos redondos): LinkedIn, Instagram y Facebook de los trazados de marca que Lucide retiró (ISC) y X de «brand-x» de Tabler Icons (MIT); `@ng-icons/lucide` no trae marcas. Cada enlace mide 44 × 44 px, abre en otra pestaña con `rel="noopener noreferrer"` y se nombra «Quipux en LinkedIn (abre en otra pestaña)». Al pasar el puntero o con el foco toma el acento de marca (`--qx-text-link`) y sube 2 px; con movimiento reducido (del sistema o `data-movimiento="reducido"`) no se mueve. Entradas: `titulo` (visible; nombra la lista con `aria-labelledby`; vacío, la lista se llama «Redes sociales de Quipux»), `testid` de la lista y `prefijo` del `data-testid` de cada enlace (`<prefijo>-<red>`, distinto si la lista aparece dos veces en la misma página) |
| Pie del personal | `qx-pie-personal` | Documentos legales del portal (términos, política de privacidad, derechos de autor, accesibilidad) y la versión. En `todo`, enlaces del router; en la superficie `backoffice`, `PUBLIC_PORTAL_URL` + ruta en otra pestaña; sin esa variable no pinta nada |
| «Más» | `qx-boton-mas` | Quinto control de la barra móvil ciudadana, diferido (`@defer (on idle)`, hueco `.qx-reserva-boton`): botón de 44 px (`aria-label` «Más opciones», `aria-haspopup="dialog"`, `aria-expanded`). Carga la hoja con `import()`; si no llega, navega a `/mapa-del-sitio`. Su ícono es `qxMas` (`iconos-institucional.ts`, trazado de Lucide sin `xmlns`: no engorda el bundle inicial) |
| Hoja «Más» | `qx-hoja-mas` (`abrirHojaMas(injector, origen)`) | `@angular/cdk/dialog` anclado abajo (`panelClass` `qx-hoja-inferior` y la regla de `styles.css`), fondo oscuro, foco atrapado, Escape o el fondo cierran y el foco vuelve a «Más» (`restoreFocus: origen`). Verificar, Mi cuenta, Cómo funciona, Ajustes de accesibilidad (cierra y llama `PanelAccesibilidadService.abrir(origen)`), Centro de privacidad, Términos, Transparencia, Contacto y Mapa del sitio; elegir un destino cierra la hoja. Íconos ya usados en la app (no engordan el bundle inicial), salvo el de accesibilidad, que es el trazado local `qxAccesibilidad` |

## Reglas

- Los correos van como `mailto:` y los únicos `tel:` son el 123 y Signos en Red: QTPillo no tiene teléfonos propios.
- Las redes se presentan como de Quipux, el operador tecnológico, en el texto visible y en el nombre accesible de cada
  enlace; una red nueva entra en `CONTACTO_INSTITUCIONAL.redes` con su dirección comprobada y un ícono en
  `qx-redes-sociales`.
- Con texto «muy grande» o «máximo» la barra móvil deja solo los íconos de 44 px (regla de `styles.css`): con sus etiquetas
  no cabe a 320 px. La etiqueta sigue en el DOM, oculta a la vista, como nombre accesible de cada control.
- Texto y atributos del pie y de la hoja (se pintan en `/` y `/mis-reportes`) sin vocabulario del motor, sin jerga técnica
  y sin porcentajes: lo comprueban las specs con `vocabulario.fixtures.ts`.
- Una ruta nueva del portal entra en `RUTAS_PUBLICAS` y aparece sola en el mapa del sitio; el pie y la hoja la muestran si
  se le da posición (`enPie`, `enHoja`).

## `data-testid`

`pie-portal` (`data-disposicion` = `plegable` o `columnas`), `pie-marca`, `pie-lema`, `pie-redes` (la lista de
`qx-redes-sociales`) con `red-linkedin`, `red-instagram`, `red-facebook` y `red-x`, `pie-emergencia`, `pie-tel-123`,
`pie-seccion-atencion`, `pie-seccion-politicas`, `pie-seccion-interes`, `pie-entidad`, `pie-responsable`,
`pie-domicilio`, `pie-horario`, `pie-correo-atencion`, `pie-correo-datos`, `pie-correo-notificaciones`,
`pie-correo-accesibilidad`, `pie-<ruta>` (`pie-terminos`,
`pie-privacidad-politica`, `pie-derechos-de-autor`, `pie-privacidad`, `pie-accesibilidad`, `pie-transparencia`,
`pie-infracciones-transparencia`, `pie-contacto`, `pie-mapa-del-sitio`), `pie-enlace-<id>`, `pie-version`, `pie-operador`;
`pie-personal`, `pie-personal-<ruta>`, `pie-personal-version`; `nav-mas`; `hoja-mas`, `mas-verificar`, `mas-mi-cuenta`,
`mas-como-funciona`, `mas-ajustes-accesibilidad`, `mas-privacidad`, `mas-terminos`, `mas-transparencia`, `mas-contacto`,
`mas-mapa-del-sitio`, `mas-cerrar`.

## Pruebas

`contacto-institucional.logica.spec.ts` (datos exactos, sin rastro de datos ficticios, redes `https://` en su dominio,
`tel:` solo para el 123 y Signos en Red, `mailto:` solo para correos válidos), `enlaces-oficiales.spec.ts`,
`rutas-publicas.spec.ts` (cada ruta registrada en `todo` y `portal` y en ninguna de `backoffice`; órdenes del pie y de la
hoja; mapa sin repetidos), `redes-sociales.component.spec.ts` (orden, `https://`, `rel`, nombre accesible, íconos SVG
decorativos, título y prefijo), `pie-portal.component.spec.ts`,
`pie-personal.component.spec.ts` y `hoja-mas.component.spec.ts` (foco, Escape, «Cerrar», destino, ajustes de accesibilidad
y la salida al mapa del sitio si la hoja no carga).

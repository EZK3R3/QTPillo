# Institucional (`compartido/institucional`)

Pie ciudadano, pie del personal, hoja «Más» de la navegación móvil y los datos que los alimentan. Nada de esto está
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
| `contacto-institucional.ts` | `CONTACTO_INSTITUCIONAL`: entidad y responsable del tratamiento de demostración («Organismo de tránsito del piloto (demostración)»), sede (dirección, municipio, departamento, país, código postal), horario, línea gratuita y conmutador con ceros evidentes, correos `@qtpillo.example` (`atencion`, `datos.personales`, `notificaciones.judiciales`, `accesibilidad`, los mismos del aviso de privacidad vigente), redes como texto, línea anticorrupción (el piloto no tiene una propia) y operador tecnológico (Quipux S.A.S., su sitio `https://www.quipux.com/`, sin sus canales). `demostracion: true`. `LINEA_EMERGENCIAS` (123) y `TELEFONO_SIGNOS_EN_RED` (601 665 1304) son los únicos números reales |
| `contacto-institucional.logica.ts` | `enlaceCanal(canal, demostracion)`: con demostración ningún canal ficticio es enlace (`null`: ni `tel:`, ni `mailto:`, ni redes); `tel:123` y `tel:+576016651304` siempre. `canalesDeAtencion()`, `direccionCompleta()`, `textoRedes(redes, demostracion)` (lista en español; con demostración termina en `MARCA_REDES_DEMOSTRACION`, «(cuentas de demostración)», pegada al dato), `lineaVersion(version, ahora)` («Versión x · año» de Bogotá), `esCorreoDemostracion()`, `esTelefonoDemostracion()`, `VERSION_WEB` (la de `package.json`) |
| `enlaces-oficiales.ts` | `ENLACES_OFICIALES`: sitios oficiales con la dirección exacta comprobada el `FECHA_VERIFICACION_ENLACES` (26 de septiembre de 2026): NUSE 123, MinTransporte, RUNT, SIMIT, ANSV, Movilidad de Medellín, SIC (inicio, protección de datos, denuncias de habeas data), ConVerTIC, Signos en Red (noticia del MinTIC), GOV.CO y Quipux; `enPie` es el texto corto con el que aparecen en «Enlaces de interés». Solo `https://` |
| `rutas-publicas.ts` | `RUTAS_PUBLICAS` (`{ ruta, etiqueta, grupo, enPie, enHoja }`): fuente única del pie, la hoja y el mapa del sitio. `rutasDelPie()`, `entradasHoja()` (con «Ajustes de accesibilidad» como acción en la posición 4), `gruposMapaSitio()`, `enlacesPiePersonal(superficie, urlPortal)` y `testidRuta()` (`/privacidad/politica` → `privacidad-politica`) |
| `vocabulario.fixtures.ts` | Guardas para specs: `VOCABULARIO_MOTOR`, `JERGA`, `PORCENTAJE`, `volcarTextoYAtributos()` y `problemasDeVocabulario()` (copia de las reglas de los e2e de `/`) |

## Componentes

| componente | selector | qué pinta |
|---|---|---|
| Pie ciudadano | `qx-pie-portal` | Modelo de la Res. 1519 de 2020, Anexo 2 §2.2.2 y §2.3, sin barra GOV.CO, marca país ni escudo: franja «¿Emergencia? Llama al 123. QTPillo no es un canal de emergencias.» con `tel:123` de 44 px; insignia «Datos de demostración» y el aviso de que los canales no reciben mensajes ni llamadas; secciones «Responsable y sede», «Canales de atención», «Políticas y ayuda» y «Enlaces de interés»; versión y operador tecnológico. Por debajo de 768 px cada sección es un `<details>` con `summary` de 44 px y `h2`; desde 768 px, cuatro columnas con `h2` (`matchMedia`, sigue los cambios). Sin `<nav>`. Enlaces externos en otra pestaña con `rel="noopener noreferrer"` y «(abre en otra pestaña)» para lectores de pantalla |
| Pie del personal | `qx-pie-personal` | Documentos legales del portal (términos, política de privacidad, derechos de autor, accesibilidad) y la versión. En `todo`, enlaces del router; en la superficie `backoffice`, `PUBLIC_PORTAL_URL` + ruta en otra pestaña; sin esa variable no pinta nada |
| «Más» | `qx-boton-mas` | Quinto control de la barra móvil ciudadana, diferido (`@defer (on idle)`, hueco `.qx-reserva-boton`): botón de 44 px (`aria-label` «Más opciones», `aria-haspopup="dialog"`, `aria-expanded`). Carga la hoja con `import()`; si no llega, navega a `/mapa-del-sitio`. Su ícono es `qxMas` (`iconos-institucional.ts`, trazado de Lucide sin `xmlns`: no engorda el bundle inicial) |
| Hoja «Más» | `qx-hoja-mas` (`abrirHojaMas(injector, origen)`) | `@angular/cdk/dialog` anclado abajo (`panelClass` `qx-hoja-inferior` y la regla de `styles.css`), fondo oscuro, foco atrapado, Escape o el fondo cierran y el foco vuelve a «Más» (`restoreFocus: origen`). Verificar, Mi cuenta, Cómo funciona, Ajustes de accesibilidad (cierra y llama `PanelAccesibilidadService.abrir(origen)`), Centro de privacidad, Términos, Transparencia, Contacto y Mapa del sitio; elegir un destino cierra la hoja. Íconos ya usados en la app (no engordan el bundle inicial), salvo el de accesibilidad, que es el trazado local `qxAccesibilidad` |

## Reglas

- Mientras `demostracion` sea verdadero ningún correo, teléfono ni red es enlace; solo el 123 y Signos en Red se marcan.
- Con texto «muy grande» o «máximo» la barra móvil deja solo los íconos de 44 px (regla de `styles.css`): con sus etiquetas
  no cabe a 320 px. La etiqueta sigue en el DOM, oculta a la vista, como nombre accesible de cada control.
- Texto y atributos del pie y de la hoja (se pintan en `/` y `/mis-reportes`) sin vocabulario del motor, sin jerga técnica
  y sin porcentajes: lo comprueban las specs con `vocabulario.fixtures.ts`.
- Una ruta nueva del portal entra en `RUTAS_PUBLICAS` y aparece sola en el mapa del sitio; el pie y la hoja la muestran si
  se le da posición (`enPie`, `enHoja`).

## `data-testid`

`pie-portal` (`data-disposicion` = `plegable` o `columnas`), `pie-emergencia`, `pie-tel-123`, `pie-demostracion`,
`pie-seccion-responsable`, `pie-seccion-canales`, `pie-seccion-politicas`, `pie-seccion-interes`, `pie-responsable`,
`pie-sede`, `pie-horario`, `pie-linea-gratuita`, `pie-conmutador`, `pie-correo-atencion`, `pie-correo-datos`,
`pie-correo-notificaciones`, `pie-correo-accesibilidad`, `pie-redes`, `pie-<ruta>` (`pie-terminos`,
`pie-privacidad-politica`, `pie-derechos-de-autor`, `pie-privacidad`, `pie-accesibilidad`, `pie-transparencia`,
`pie-infracciones-transparencia`, `pie-contacto`, `pie-mapa-del-sitio`), `pie-enlace-<id>`, `pie-version`, `pie-operador`;
`pie-personal`, `pie-personal-<ruta>`, `pie-personal-version`; `nav-mas`; `hoja-mas`, `mas-verificar`, `mas-mi-cuenta`,
`mas-como-funciona`, `mas-ajustes-accesibilidad`, `mas-privacidad`, `mas-terminos`, `mas-transparencia`, `mas-contacto`,
`mas-mapa-del-sitio`, `mas-cerrar`.

## Pruebas

`contacto-institucional.logica.spec.ts`, `enlaces-oficiales.spec.ts`, `rutas-publicas.spec.ts` (cada ruta registrada en
`todo` y `portal` y en ninguna de `backoffice`; órdenes del pie y de la hoja; mapa sin repetidos), `pie-portal.component.spec.ts`,
`pie-personal.component.spec.ts` y `hoja-mas.component.spec.ts` (foco, Escape, «Cerrar», destino, ajustes de accesibilidad
y la salida al mapa del sitio si la hoja no carga).

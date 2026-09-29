# Accesibilidad de la persona (`compartido/accesibilidad`)

Ajustes de accesibilidad que la persona elige (tamaño del texto, contraste alto, espaciado de lectura, enlaces
subrayados, movimiento reducido, lectura fácil, velocidad de la voz y tema), su aplicación en `<html>` y la lectura en
voz alta de la página. Los abren la cabecera ciudadana, la hoja «Más», el pie y la página `/accesibilidad`, que los
lleva incrustados. Normativa: [`docs/arquitectura/web.md`](../../../../../../docs/arquitectura/web.md) §11 y
[`diseno-marca.md`](../../../../../../docs/arquitectura/diseno-marca.md) §11-§12.

## Piezas

| pieza | contrato | qué hace | bundle |
|---|---|---|---|
| `accesibilidad.logica.ts` | — | forma de `qtpillo.accesibilidad` (`{ esquema: 1, texto, contraste, espaciado, enlaces, movimiento, lectura_facil, voz: { velocidad } }`), lectura con fallo cerrado (`leerPreferencias`, `normalizarPreferencias`: otra forma o esquema = valores por defecto; un campo no admitido queda por defecto), `combinarPreferencias`, `serializarPreferencias` (`null` = todo por defecto: se borra la clave), `atributosDom` y `aplicarAtributos`, `preferenciasActivas` y `preferenciasActivadas` (nombres del enum de `eventos_uso.v1`), `movimientoReducidoEfectivo` | inicial |
| `aplicador-accesibilidad.ts` | — | `aplicarPreferenciasGuardadas(documento)` (lee con fallo cerrado, también sin almacenamiento, y aplica los `data-*`) e `iniciarAplicador(documento)` (lo mismo y lo repite con el evento `storage` de otra pestaña; devuelve la función que deja de escuchar) | inicial (≈ 1,1 kB; lector mínimo propio, sin importar `accesibilidad.logica.ts`, que reexporta su `CLAVE_ACCESIBILIDAD`) |
| `proveedores-accesibilidad.ts` | I3 | `proveedoresAccesibilidad()`: un `provideAppInitializer` que llama a `iniciarAplicador` antes del primer render de las rutas, en las tres superficies, y deja de escuchar al destruirse la aplicación | inicial |
| `preferencias-accesibilidad.service.ts` | — | `PreferenciasAccesibilidadService`: `preferencias` (signal, instantánea vigente), `movimientoReducido` (preferencia o `prefers-reduced-motion`, en vivo), `actualizar(cambio)` (aplica, guarda y mide con `PUERTO_MEDICION` cada preferencia que se activa), `restablecer()`; escucha `storage` (otra pestaña) sin volver a medir | diferido (con quien lo inyecta: panel, gráficas, páginas) |
| `panel-accesibilidad.service.ts` | I4 | `abierto`, `abrir(origen?)`, `cerrar()`: carga con `import()` el panel, que abre su diálogo de `@angular/cdk/dialog` (`abrirPanelAccesibilidad`, con `Dialog` importado por su nombre: nunca un `import()` de un paquete de la CDK entero); hoja inferior en móvil (< 768 px, `panelClass` + `styles/accesibilidad.css`), diálogo centrado en escritorio; foco atrapado, foco inicial en el título, Escape o el fondo lo cierran, el foco vuelve a `origen`; se cierra al navegar | diferido |
| `boton-accesibilidad.component.ts` | I5 | `qx-boton-accesibilidad` de la cabecera ciudadana (44 px, `lucideAccessibility`, `aria-haspopup="dialog"`, `aria-expanded`) | diferido (`@defer (on idle)`) |
| `panel-accesibilidad.component.ts` + `panel-accesibilidad.logica.ts` | — | `qx-panel-accesibilidad` (`incrustado`: sin título ni «Cerrar», para `/accesibilidad`): tamaño del texto (radios), cinco casillas con su ayuda (`aria-describedby`), escuchar esta página con su velocidad, tema (`TemaService.fijar`) y «Restablecer» (ajustes por defecto y tema del dispositivo). Cada cambio es inmediato y lo anuncia `LiveAnnouncer`; los nombres de los grupos y los ids son únicos por instancia | diferido |
| `iconos-accesibilidad.ts` | — | trazados de Lucide sin `xmlns` (`qxAccesibilidad`, `qxPausar`, `qxContinuar`, `qxDetener`) para el botón, la hoja «Más» y la barra del lector | diferido |
| `lector.logica.ts` | — | `elegirVoz` (solo `localService === true` y `lang` es-*; es-CO, es-419, es-US, es-MX, es-ES y después cualquier otra variante; acepta `es_CO`), `trocear` (≤ 200 caracteres: oraciones, comas, palabras), `textoLegible` y `planLectura` (bloques `h1-h3, p, li, dt, dd, caption, th, td` de `<main>`, los más externos, sin lo oculto: `aria-hidden`, `hidden`, `inert`, `.qx-visually-hidden`, `svg`) | diferido |
| `lector-pagina.service.ts` + `barra-lector.component.ts` | — | `LectorPaginaService`: `estado` (`inactivo`, `leyendo`, `en_pausa`, `sin_voz`, `no_disponible`), `leer()`, `pausar()`, `continuar()`, `detener()`. Sin voz local en español no llama a `speechSynthesis.speak` (`sin_voz`) y el panel lo dice y sugiere TalkBack o VoiceOver. Frase a frase con la velocidad vigente, resalta el bloque con `data-leyendo` y lo centra (sin animación con movimiento reducido); pausar cancela y recuerda la frase (en Chrome para Android `pause()` no funciona), continuar la repite; se detiene al navegar y en `pagehide`. `qx-barra-lector`: barra flotante no modal (se añade al final de `<body>` con `createComponent`, posición fija por su CSS) con Pausar/Continuar (un solo botón) y Detener; recibe el foco al aparecer. Cada inicio se mide como `lector_voz`. `leerTexto(texto)` lee un texto suelto (la respuesta del asistente) con la misma voz local, `trocear` y velocidad, sin resaltar, sin barra y sin medir | diferido |

## Atributos en `<html>`

Sin preferencia no hay atributo: el DOM es el de siempre. Conviven con `data-theme`.

| preferencia | atributo | efecto (`styles/tokens.css`, `styles/accesibilidad.css`) |
|---|---|---|
| `texto` | `data-texto="grande"`, `"muy_grande"`, `"maximo"` | `--qx-size-*` × 1,125, × 1,25 y × 1,5 (px enteros); `overflow-wrap: break-word` y, salvo lectura fácil, `hyphens: auto` en h1-h3 |
| `contraste` | `data-contraste="alto"` | juego de tokens con texto ≥ 7:1 y componentes ≥ 3:1 (claro y oscuro); enlaces subrayados; bordes de 2 px en campos y botones |
| `espaciado` | `data-espaciado="amplio"` | WCAG 1.4.12: interlineado 1,5, letras 0,12 em, palabras 0,16 em, párrafos 2 em |
| `enlaces` | `data-enlaces="subrayados"` | todo `a[href]` subrayado |
| `movimiento` | `data-movimiento="reducido"` | animaciones y transiciones a 0,01 ms, sin `scroll-behavior: smooth`, gráficas sin animación (`qx-grafica` usa `movimientoReducido`) |
| `lectura_facil` | `data-lectura-facil="si"` | `qx-documento-legal` empieza por «Lo esencial» (orden visual, destacado); `/como-funciona` muestra su versión breve |

## Reglas

- En el bundle inicial solo entra el aplicador (≈ 1,1 kB): no importa `accesibilidad.logica.ts`, porque un módulo que
  usa el inicial arrastra a él todo lo que de ese módulo usa cualquier chunk diferido. El servicio, el panel, el diálogo,
  el lector y la barra llegan con quien los usa o con `import()`; nunca un `import()` de un paquete de la CDK entero (lo
  que usa se importa por su nombre en un módulo diferido). Los íconos que solo usan estas piezas son trazados locales
  (`iconos-accesibilidad.ts`), no de `@ng-icons/lucide`.
- Ningún texto del botón ni del panel usa vocabulario del análisis ni porcentajes (aparecen en `/` y `/mis-reportes`).
- La voz nunca es remota: solo voces del dispositivo. Sin ella, el mensaje honesto y la alternativa (TalkBack o
  VoiceOver).
- La medición (`PUERTO_MEDICION`) solo recibe `{ tipo: 'accesibilidad', preferencia }` al activar un ajuste y
  `lector_voz` al empezar a leer; desactivar no se mide. La instantánea por visita la toma la medición con
  `PreferenciasAccesibilidadService.preferencias()` y `preferenciasActivas()`.

## `data-testid`

`btn-accesibilidad` · `panel-accesibilidad`, `btn-cerrar-accesibilidad`, `ajuste-texto`, `opcion-texto-<normal|grande|muy_grande|maximo>`,
`chk-<contraste|espaciado|enlaces|movimiento|lectura-facil>`, `ajuste-voz`, `opcion-voz-<lenta|normal|rapida>`,
`btn-escuchar-pagina`, `lector-sin-voz`, `ajuste-tema`, `opcion-tema-<sistema|claro|oscuro>`,
`btn-restablecer-accesibilidad`, `lnk-declaracion-accesibilidad` · `barra-lector`, `lector-estado`, `btn-lector-pausar`,
`btn-lector-detener`.

## Pruebas

`accesibilidad.logica.spec.ts`, `aplicador-accesibilidad.spec.ts`, `preferencias-accesibilidad.service.spec.ts` (incluye el inicializador),
`panel-accesibilidad.service.spec.ts` (apertura diferida, Escape, foco devuelto, navegación, hoja inferior),
`panel-accesibilidad.component.spec.ts` (controles, anuncios, tema, «Restablecer», instancias, vocabulario, lector),
`lector.logica.spec.ts` (voz, troceo, ocultos) y `lector-pagina.service.spec.ts` (sin voz remota, lectura, pausa,
navegación, barra).

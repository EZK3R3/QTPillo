# Accesibilidad de la persona (`compartido/accesibilidad`)

Ajustes de accesibilidad que la persona elige (tamaño del texto, contraste alto, espaciado de lectura, enlaces
subrayados, movimiento reducido, lectura fácil, lectura en voz alta y tema), su aplicación en `<html>` y la lectura en
voz alta de la página o de lo que se selecciona, con la voz del dispositivo o la de QTPillo. Los abren la cabecera de
las dos interfaces (la ciudadana y la del personal: backoffice y `/entrar`), la hoja «Más», el pie y la página
`/accesibilidad`, que los lleva incrustados. Normativa: [`docs/arquitectura/web.md`](../../../../../../docs/arquitectura/web.md)
§11, [`diseno-marca.md`](../../../../../../docs/arquitectura/diseno-marca.md) §11-§13 y las decisiones DA-69, DA-70,
DA-74 y DA-75 de [`decisiones.md`](../../../../../../docs/arquitectura/decisiones.md).

## Piezas

| pieza | contrato | qué hace | bundle |
|---|---|---|---|
| `accesibilidad.logica.ts` | — | forma de `qtpillo.accesibilidad` (`{ esquema: 1, texto, contraste, espaciado, enlaces, movimiento, lectura_facil, voz: { velocidad, motor, leer_seleccion } }`; `MotorVoz` = `automatica` \| `dispositivo` \| `qtpillo`, `MOTORES_VOZ`), lectura con fallo cerrado campo a campo y subcampo a subcampo de `voz` (lo guardado solo con `{ velocidad }` se lee con `automatica` y `false`), `combinarPreferencias` (un `CambioPreferencias.voz` parcial se mezcla con la voz vigente), `serializarPreferencias` (`null` = todo por defecto: se borra la clave), `atributosDom` y `aplicarAtributos`, `preferenciasActivas` y `preferenciasActivadas` (nombres del enum de `eventos_uso.v1`), `movimientoReducidoEfectivo` | diferido |
| `aplicador-accesibilidad.ts` | — | `aplicarPreferenciasGuardadas(documento)` (lee con fallo cerrado, también sin almacenamiento, aplica los `data-*` y devuelve lo leído) e `iniciarAplicador(documento, alLeer?)` (lo mismo y lo repite con el evento `storage` de otra pestaña; devuelve la función que deja de escuchar) | inicial (lector mínimo propio, sin importar `accesibilidad.logica.ts`) |
| `proveedores-accesibilidad.ts` | I3 | `proveedoresAccesibilidad()`: un `provideAppInitializer` que llama a `iniciarAplicador` antes del primer render de las rutas, en las tres superficies; si lo guardado tiene `voz.leer_seleccion` activa, con la aplicación ociosa carga con `import()` `activador-lector-seleccion.ts` | inicial |
| `preferencias-accesibilidad.service.ts` | — | `PreferenciasAccesibilidadService`: `preferencias` (signal), `movimientoReducido`, `actualizar(cambio)` (aplica, guarda y mide cada preferencia que se activa), `restablecer()`; escucha `storage` sin volver a medir | diferido |
| `panel-accesibilidad.service.ts` | I4 | `abierto`, `abrir(origen?)`, `cerrar()`: carga con `import()` el panel, que abre su diálogo de `@angular/cdk/dialog` (`abrirPanelAccesibilidad`, `Dialog` importado por su nombre); hoja inferior en móvil (< 768 px), diálogo centrado en escritorio; foco atrapado, foco inicial en el título, Escape o el fondo lo cierran, el foco vuelve a `origen`; se cierra al navegar | diferido |
| `boton-accesibilidad.component.ts` | I5 | `qx-boton-accesibilidad` de la cabecera de las dos interfaces (44 px, `qxAccesibilidad`, `aria-haspopup="dialog"`, `aria-expanded`); al crearse activa los atajos de la lectura en voz alta (`AtajosLectorService`) | diferido (`@defer (on idle)` con hueco reservado, un bloque por interfaz) |
| `atajos-lector.logica.ts` + `atajos-lector.service.ts` + `registro-lector.ts` | — | atajos de teclado de la lectura en voz alta en todas las pantallas: Alt+Mayús+L lee la selección legible o, si no hay, la página (reemplaza la lectura en curso; con texto seleccionado dentro de un campo editable no hace nada), Alt+Mayús+P pausa o continúa y Alt+Mayús+D detiene o cierra la barra con una falla; sin lectura, P y D no hacen nada. `interpretarAtajo` compara la tecla física (`code`, así sirve Opción+Mayús en Mac y cualquier distribución) con exactamente Alt y Mayús (sin Ctrl, AltGr ni Cmd) e ignora IME y repetición; `preventDefault()` solo cuando actúa. `ARIA_ATAJOS` (`aria-keyshortcuts`) y `TECLAS_ATAJOS` (texto) son la fuente de los nombres; `SELECTOR_CAMPO_EDITABLE` lo comparte con `lector.logica.ts`. El servicio escucha `keydown` en el documento y encuentra el lector en `REGISTRO_LECTOR` (se anota al crearse): si ya existe actúa en el mismo `keydown`, con el audio preparado dentro del gesto; si no, el primer Alt+Mayús+L lo carga con `import()` | diferido (con el botón; el lector no viene con él) |
| `panel-accesibilidad.component.ts` + `panel-accesibilidad.logica.ts` | — | `qx-panel-accesibilidad` (`incrustado`: sin título ni «Cerrar», para `/accesibilidad`; anfitrión con `data-no-leer`): tamaño del texto, cinco casillas con su ayuda, «Lectura en voz alta», tema, «Restablecer» (todo por defecto, también la voz, y tema del dispositivo) y «Declaración de accesibilidad» (router en `portal` y `todo`; en `backoffice`, `PUBLIC_PORTAL_URL/accesibilidad` en otra pestaña con «(abre en otra pestaña)» para lectores de pantalla, y sin enlace sin esa variable). «Lectura en voz alta»: grupo «Voz» (`OPCIONES_MOTOR`, cada opción con su ayuda de qué sale del equipo; solo si hay `VOZ_API_URL`), velocidad, «Leer lo que selecciones» (con su ayuda: el dedo, el ratón o el teclado), «Escuchar esta página» (principal, `aria-keyshortcuts="Alt+Shift+L"`) y «Probar la voz», los tres atajos de teclado en una línea (`AYUDA_ATAJOS_LECTOR`) y la zona `role="status"` con `mensajeLector(estado, aviso?, { vozQtpillo })`. `prepararAudio()` va síncrono dentro del clic (escuchar, probar, activar la selección); inyecta `LectorSeleccionService`. Cada cambio es inmediato y lo anuncia `LiveAnnouncer` (`anuncioCambio`); los nombres de los grupos y los ids son únicos por instancia | diferido |
| `iconos-accesibilidad.ts` | — | trazados de Lucide sin `xmlns` (`qxAccesibilidad`, `qxPausar`, `qxContinuar`, `qxDetener`, `qxAnterior`, `qxSiguiente`, `qxEnlaceExterno`) | diferido |
| `lector.logica.ts` | — | `elegirVoz` (solo `localService === true` y `lang` es-*, es-CO primero), `vozDispositivoFiable` (voz local y no Android), `trocear` (≤ 200 caracteres), `tramosDeTexto`/`planLectura` (todo el texto visible de `<main>` en orden, agrupado por bloque visual, con el `alt` de las imágenes; sin lo oculto, los controles de formulario ni lo `data-no-leer`; el `aria-hidden` se mira solo dentro de la raíz, porque el diálogo de la CDK lo pone en `qx-root`) y `textoDeSeleccion` (nunca en campos editables ni contraseñas ni lo `data-no-leer`) | diferido |
| `motor-voz.logica.ts` | — | tipos del lector (`EstadoLector`, `ModoLectura`, `MotorActivo`, `AvisoLector`, `MotorLectura`), `elegirMotor` (DA-75) y la interpretación de `voz_estado.v1` y de las fallas de `POST /v1/voz/audio` | diferido |
| `motor-dispositivo.ts` · `motor-qtpillo.ts` | — | los dos motores: Web Speech (el texto no sale del equipo; una frase que no empieza en 4 s se da por fallida) y la voz de QTPillo (`VOZ_API_URL` = `PUBLIC_API_URL`; `GET /v1/voz`, `POST /v1/voz/audio` con `voz_solicitud.v1`, sin cookies (`credentials: 'omit'`) y con `Authorization` solo con una sesión no anónima, WAV por Web Audio con pausa real) | diferido |
| `lector-pagina.service.ts` + `barra-lector.component.ts` | — | `LectorPaginaService`: señales `estado` (`inactivo`, `preparando`, `leyendo`, `en_pausa`, `sin_voz`, `no_disponible`, `error`), `modo` (`pagina`, `seleccion`, `texto`), `motor`, `aviso`, `posicion`; `prepararAudio()`, `leer()`, `leerTexto(texto, modo?)`, `leerSeleccionOPagina()` (Alt+Mayús+L), `leeLaSeleccion(texto)`, `probarVoz()`, `pausar()`, `continuar()`, `detener()`, `anterior()`, `siguiente()`; mide `lector_voz` al empezar a leer la página; se detiene al navegar y en `pagehide`. `qx-barra-lector` (modos `pagina` y `seleccion`, hija de `<body>`, `data-no-leer`): estado en vivo, cambio automático de voz, «Parte N de M», voz en uso, Anterior/Siguiente (modo página), Pausar/Continuar (`aria-disabled` mientras se prepara, `aria-keyshortcuts="Alt+Shift+P"`) y Detener (`aria-keyshortcuts="Alt+Shift+D"`); con una falla, el porqué y «Cerrar» (también Alt+Mayús+D) | diferido |
| `lector-seleccion.service.ts` + `activador-lector-seleccion.ts` | — | con `voz.leer_seleccion`, lee lo que la persona selecciona (puntero, dedo o teclado) con `leerTexto(texto, 'seleccion')`; no vuelve a empezar una selección que el lector ya lee (`leeLaSeleccion`); sin la preferencia no escucha nada | diferido |

## Atributos en `<html>`

Sin preferencia no hay atributo: el DOM es el de siempre. Conviven con `data-theme`.

| preferencia | atributo | efecto (`styles/tokens.css`, `styles/accesibilidad.css`) |
|---|---|---|
| `texto` | `data-texto="grande"`, `"muy_grande"`, `"maximo"` | `--qx-size-*` × 1,125, × 1,25 y × 1,5 (px enteros); `overflow-wrap: break-word` y, salvo lectura fácil, `hyphens: auto` en h1-h3 |
| `contraste` | `data-contraste="alto"` | juego de tokens con texto ≥ 7:1 y componentes ≥ 3:1 (claro y oscuro); enlaces subrayados; bordes de 2 px en campos y botones |
| `espaciado` | `data-espaciado="amplio"` | WCAG 1.4.12: interlineado 1,5, letras 0,12 em, palabras 0,16 em, párrafos 2 em |
| `enlaces` | `data-enlaces="subrayados"` | todo `a[href]` subrayado |
| `movimiento` | `data-movimiento="reducido"` | animaciones y transiciones a 0,01 ms, sin `scroll-behavior: smooth`, gráficas sin animación |
| `lectura_facil` | `data-lectura-facil="si"` | `qx-documento-legal` empieza por «Lo esencial»; `/como-funciona` muestra su versión breve |

Mientras la barra del lector existe, `<html>` lleva `--qx-lector-alto` (su alto más 8 px), que `styles/accesibilidad.css`
suma al `scroll-padding-bottom`: nada con foco queda debajo de la barra (WCAG 2.4.11).

## Reglas

- En el bundle inicial solo entra el aplicador: no importa `accesibilidad.logica.ts`. El servicio, el panel, el
  diálogo, el lector, sus motores y la barra llegan con quien los usa o con `import()`; nunca un `import()` de un paquete
  de la CDK entero. Los íconos que solo usan estas piezas son trazados locales (`iconos-accesibilidad.ts`).
- Ningún texto del botón, el panel o la barra usa vocabulario del análisis, porcentajes ni signos de admiración.
- La voz del dispositivo solo usa voces locales en español. La de QTPillo es la de nuestra API (DA-74): el texto se
  convierte en audio al momento y no se guarda ni el texto ni el audio; nunca una voz remota de terceros. Cada opción
  del panel dice qué sale del equipo; «Automática» avisa que con la voz de QTPillo el texto va a nuestro servidor.
- Toda lectura empieza dentro del gesto de la persona: `prepararAudio()` síncrono antes de cualquier `await`.
- Los mensajes del lector (`mensajeLector`) dicen el porqué y qué hacer: sin voz del dispositivo, la de QTPillo o
  TalkBack y VoiceOver (sin voz de QTPillo en el despliegue, solo TalkBack y VoiceOver); sin conexión, la del
  dispositivo; ocupada o al límite, esperar un momento; y cuándo la lectura cambió sola de voz.
- La barra toma el foco en modo página (Pausar) y no en modo selección, para no cortar una selección con Mayús y
  flechas; al quitarse con el foco dentro, lo devuelve a donde estaba o a `<main>`.
- Los atajos Alt+Mayús+L, P y D se documentan donde se usan: `aria-keyshortcuts` en «Escuchar esta página», Pausar y
  Detener, la línea de atajos del panel y el grupo «En todas las pantallas» de la ayuda de atajos del backoffice
  (`?`), que los muestra siempre al final. Usan Alt, así que no chocan con los atajos de una letra del backoffice.
- La medición (`PUERTO_MEDICION`) solo recibe `{ tipo: 'accesibilidad', preferencia }` al activar un ajuste y
  `lector_voz` al empezar a leer la página; desactivar no se mide.

## `data-testid`

`btn-accesibilidad` · `panel-accesibilidad`, `btn-cerrar-accesibilidad`, `ajuste-texto`, `opcion-texto-<normal|grande|muy_grande|maximo>`,
`chk-<contraste|espaciado|enlaces|movimiento|lectura-facil>`, `ajuste-voz`, `ajuste-motor`,
`opcion-motor-<automatica|dispositivo|qtpillo>`, `opcion-voz-<lenta|normal|rapida>`, `chk-leer-seleccion`,
`btn-escuchar-pagina`, `btn-probar-voz`, `lector-atajos`, `lector-aviso`, `ajuste-tema`, `opcion-tema-<sistema|claro|oscuro>`,
`btn-restablecer-accesibilidad`, `lnk-declaracion-accesibilidad` · `barra-lector` (con `data-modo` y `data-estado`),
`lector-estado`, `lector-cambio`, `lector-posicion`, `lector-voz`, `btn-lector-anterior`, `btn-lector-pausar`,
`btn-lector-siguiente`, `btn-lector-detener`.

## Pruebas

`accesibilidad.logica.spec.ts`, `aplicador-accesibilidad.spec.ts`, `proveedores-accesibilidad.spec.ts`,
`preferencias-accesibilidad.service.spec.ts`, `panel-accesibilidad.service.spec.ts` (apertura diferida, Escape, foco
devuelto, navegación, hoja inferior), `panel-accesibilidad.component.spec.ts` (controles, anuncios, tema, «Restablecer»,
instancias, vocabulario; la voz con su ayuda, la selección, `prepararAudio()` antes de leer o probar, la zona de estado,
sin voz de QTPillo en el despliegue, el enlace a la declaración por superficie; `mensajeLector` para cada estado y
aviso), `barra-lector.component.spec.ts` (modos, parte, voz, controles, `aria-disabled`, foco, cambio de voz, falla,
`--qx-lector-alto`, `aria-keyshortcuts`), `boton-accesibilidad.component.spec.ts` (activa los atajos), `lector.logica.spec.ts`,
`motor-voz.logica.spec.ts`, `motor-dispositivo.spec.ts`, `motor-qtpillo.spec.ts`, `lector-pagina.service.spec.ts`
(también `leerSeleccionOPagina` y el registro), `lector-seleccion.service.spec.ts`, `atajos-lector.logica.spec.ts`
(combinaciones válidas e inválidas, tecla física con otra distribución, selección dentro de un campo) y
`atajos-lector.service.spec.ts` (selección o página, pausa, detener, sin efecto sin lectura, carga diferida del lector).
e2e: `e2e/accesibilidad.spec.ts` (contra `ng serve`) y `e2e/lector-voz.spec.ts` (gate de producción), con los dobles de
`e2e/fixtures/voz.ts`: la Web Speech API que registra lo dicho y la voz de QTPillo con `page.route` y un WAV generado.

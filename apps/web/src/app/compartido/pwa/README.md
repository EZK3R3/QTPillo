# PWA instalable (`compartido/pwa`)

Aviso de instalación propio y aviso de versión nueva del service worker. Normativa:
[`docs/arquitectura/web.md`](../../../../../../docs/arquitectura/web.md) §12; decisiones DA-45 y DA-46 en
[`docs/arquitectura/decisiones.md`](../../../../../../docs/arquitectura/decisiones.md). Único lugar de la app que
escucha `beforeinstallprompt` (incluida la captura temprana que `src/main.ts` invoca).

## Piezas

| archivo | qué hace |
|---|---|
| `captura-instalacion.ts` | escucha temprano, sin Angular: `capturarInstalacionTemprana(ventana)` (lo llama `src/main.ts` antes de `bootstrapApplication`, con `preventDefault()`) y `tomarInstalacionTemprana()`, que entrega el evento una sola vez y suelta el escucha. Aquí vive el tipo `BeforeInstallPromptEvent` |
| `instalacion.logica.ts` | lógica pura: `esIosSafari(ua, maxTouchPoints?)`, `estaInstalada(matchMedia, navigator)`, `descarteVigente(json, ahora, dias = 14)`, `valorDescarte(ahora)`, `decidirAviso({ plataforma, interactuo, instalada, descartado, eventoCapturado })` → `'chromium' \| 'ios' \| 'ninguno'`, `enFlujoDeCaptura(url)`, `debeComprobarVersion(ultima, ahora)` |
| `entorno-pwa.ts` | token `ENTORNO_PWA`: ventana, UA, `maxTouchPoints`, `navigator.standalone`, `matchMedia`, `localStorage` protegido con try/catch, reloj y recarga (las pruebas lo sustituyen) |
| `instalacion-pwa.service.ts` | `InstalacionPwaService` (root): signals `plataforma`, `puedeInstalar`, `interactuo`, `descartado`, `instalada`, `aviso`; `iniciar()` (desde `provideAppInitializer`; registra sus escuchas y recoge el evento temprano), `capturarEvento(e)` con `preventDefault()`, `instalar()` → `'aceptada' \| 'rechazada' \| 'sin_evento'`, `descartar()`, `marcarInteraccion()` |
| `actualizacion-pwa.service.ts` | `ActualizacionPwaService` (root): `nuevaVersion`, `aplicando`; `iniciar()`, `comprobar()`, `comprobarSiToca()`, `aplicar()` (`activateUpdate()` + recarga; si la recarga no llega a pedirse, `aplicando` vuelve a `false`), `posponer()`; token `MODO_DESARROLLO_PWA` |
| `aviso-instalacion.component.ts` | `qx-aviso-instalacion`: `qx-aviso` tono `info` con `lucideDownload`, «Instalar» (Chromium) o «Cómo instalar» (iOS) y «Ahora no»; hoja iOS de tres pasos con `lucideShare`, `lucideSquarePlus` y `lucideSmartphone` |
| `aviso-actualizacion.component.ts` | `qx-aviso-actualizacion`: `qx-aviso` tono `info` con `lucideRefreshCw`, «Actualizar ahora» y «Después» |

## Reglas

- **Cuándo aparece el aviso de instalación.** Solo tras la primera interacción (segunda navegación o primer
  `pointerdown`), nunca con la app abierta como instalada (`display-mode: standalone` o `navigator.standalone`),
  nunca con un descarte de menos de 14 días y, en Chromium, solo si el navegador emitió `beforeinstallprompt`
  (sin evento no hay aviso). iOS Safari no emite el evento: ahí se ofrece la hoja de instrucciones.
- **Silencio.** Ninguna petición de red ni telemetría. La única escritura es
  `localStorage['qtpillo.pwa.instalacion'] = { "descartado_en": "<ISO>" }` al pulsar «Ahora no»; un valor ilegible
  cuenta como «sin descarte» y, sin almacenamiento, el descarte dura la pestaña.
- **Nada se pierde antes del arranque.** Chromium puede emitir `beforeinstallprompt` mientras la app arranca; por eso
  `src/main.ts` registra el escucha como primera instrucción del bundle (nada inline: la CSP es `script-src 'self'`) y
  `iniciar()` recoge lo capturado. El evento se entrega una sola vez y en los dos caminos se llama a `preventDefault()`.
- **Diálogo nativo.** «Instalar» llama a `prompt()` una sola vez; aceptado o no, el evento se suelta y el aviso se retira.
- **Versión nueva.** `VERSION_READY` enciende el aviso; nunca se recarga sin confirmación. «Después» lo oculta hasta la
  siguiente versión. `VERSION_INSTALLATION_FAILED` no pinta nada y deja un `console.warn` una vez. Comprobación cada 6 h
  y al volver a primer plano si pasaron 6 h. Sin service worker (`isEnabled = false`) o en desarrollo no hace nada.
- **Captura en curso.** En `/reportar` y sus pasos no se pinta ningún aviso de la PWA: una recarga cerraría la cámara o
  perdería fotos aún no guardadas en la cola, y el aviso de instalación distraería. Los avisos esperan y aparecen al
  salir del flujo (`enFlujoDeCaptura`, `AppComponent.hayAvisosPwa`).
- **Montaje.** `AppComponent` los pinta en `<aside data-testid="avisos-pwa">` bajo `<main>` y antes del pie, dentro de
  un `@defer` (su código no entra en el bundle inicial); fijos encima de la navegación inferior en móvil sin taparla y
  pegados abajo a la derecha en escritorio. Nunca en modo documento (`data.layout = 'documento'`).
- **Accesibilidad.** Los avisos se anuncian como `role="status"` y no roban el foco. La hoja iOS es
  `<section role="dialog" aria-modal="false">`: recibe el foco al abrirse, se cierra con Escape o «Entendido» y devuelve
  el foco a «Cómo instalar». Al retirarse un aviso por su botón, el foco vuelve a `<main id="contenido">` sin mover la
  página. Botones `qx-boton` (44 px). Animación de entrada de 240 ms desactivada con `prefers-reduced-motion`.

## `data-testid`

| testid | dónde |
|---|---|
| `avisos-pwa` | contenedor en `AppComponent` (solo existe si hay algo que avisar) |
| `aviso-instalacion` (`data-plataforma` = `chromium` \| `ios`) | aviso de instalación (`qx-aviso`, `role="status"`) |
| `btn-instalar` | «Instalar» (Chromium) |
| `btn-instalar-ios` | «Cómo instalar» / «Ocultar pasos» (iOS) |
| `btn-descartar-instalacion` | «Ahora no» |
| `hoja-instalacion-ios` | hoja de instrucciones (`role="dialog"`, `aria-modal="false"`) |
| `paso-instalacion-ios` | cada uno de los tres pasos |
| `btn-cerrar-hoja-ios` | «Entendido» |
| `aviso-actualizacion` | aviso de versión nueva (`role="status"`) |
| `btn-actualizar` | «Actualizar ahora» |
| `btn-posponer-actualizacion` | «Después» |

## Pruebas

Specs Vitest junto a cada archivo: matriz de `decidirAviso`, UA de iOS, descarte vigente y vencido, evento falso de
`beforeinstallprompt` (`preventDefault`, `prompt()` una vez, `sin_evento`, `appinstalled`), captura temprana y su
entrega al servicio, doble de `SwUpdate` (`VERSION_READY`, `activateUpdate` + recarga, recarga que no llega a pedirse,
`isEnabled = false`, fallo de instalación, intervalo y `visibilitychange`),
componentes (oculto sin interacción, hoja de tres pasos, foco, `role`) y montaje en `app.component.spec.ts` (modo
documento y `/reportar`). `*.logica.ts` entra en la capa `logica_pura_nueva` de DA-31 (≥ 95 %). `beforeinstallprompt`
no se dispara en headless: el e2e usa un evento sintético y la instalación real se prueba a mano en Android e iOS.

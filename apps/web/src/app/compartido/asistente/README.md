# Asistente conversacional (`compartido/asistente`)

Botón flotante abajo a la derecha que abre un panel de conversación con el asistente de QTPillo. El motor es Innti y
responde `services/api` (`POST /v1/asistente/respuestas`, `asistente_consulta.v1` → `text/event-stream` con
`asistente_evento.v1`); la web no guarda nada y ejecuta las herramientas en el dispositivo con sus propios motores.
Normativa: [`docs/arquitectura/web.md`](../../../../../../docs/arquitectura/web.md) y
[`diseno-marca.md`](../../../../../../docs/arquitectura/diseno-marca.md).

## Piezas

| pieza | qué hace | bundle |
|---|---|---|
| `asistente-lanzador.component.ts` | `qx-asistente-lanzador`: botón circular de 56 px (`aria-haspopup="dialog"`, `aria-expanded`, `aria-controls`), fijo abajo a la derecha (en móvil, sobre la barra inferior; sube si la barra del lector en voz alta está abierta), z-index 11. Al primer clic carga el panel con `import()` y lo pinta dentro de su elemento (`display: contents`); Esc o «Cerrar» lo cierran y el foco vuelve al botón | diferido: `AppComponent` lo monta con `@defer (on idle)` |
| `asistente-panel.component.ts` | `qx-asistente-panel` (`role="dialog"`): 400 px anclado sobre el lanzador y no modal en escritorio; pantalla completa, `aria-modal="true"` y foco atrapado (`cdkTrapFocus`) por debajo de 640 px. `qx-asistente-bienvenida` (aviso de IA y de privacidad y sugerencias por pantalla) y `qx-asistente-respuesta` (Markdown seguro, indicadores, error, fichas «Ir a …», «Según: …», Escuchar, Copiar y preguntas de seguimiento) | diferido (`import()` al primer clic) |
| `asistente.service.ts` | `AsistenteService` (raíz, solo memoria): conversación, estado (`inactivo`, `enviando`, `transmitiendo`, `herramienta`, `error`), bucle de herramientas (máximo 3 rondas), Detener, Intentar de nuevo y Nueva conversación; historial coherente tras un corte; anuncio con `LiveAnnouncer` solo al terminar cada respuesta | diferido (con el panel) |
| `asistente.cliente.ts` | `AsistenteCliente`: `fetch` a `…/v1/asistente/respuestas?ngsw-bypass=1` (el service worker de Angular deja pasar la petición: Detener corta de verdad la conexión y libera el cupo de la API) con `ReadableStream`, `Accept: text/event-stream`, `credentials: 'omit'`, `cache: 'no-store'`, `AbortController` (Detener, cierre del panel, 30 s sin datos). `Authorization: Bearer` solo con sesión del personal (rol de `perfiles.rol`), con el token de `auth.getSession()`: nunca crea sesión. `problem+json` → `ErrorTransmision { code, status, reintentarEn }` | diferido (con el panel) |
| `asistente.logica.ts` | lógica pura (≥ 95 % de cobertura): marco SSE incremental (UTF-8 partido incluido), forma de los eventos con fallo cerrado, ocultación de datos personales idéntica a la del dominio (misma tabla `packages/dominio/tests/fixtures/privacidad_casos.json`) con marcadores `[PLACA_n]` recuperables solo en el dispositivo, recorte del historial (≤ 24 mensajes y < 48 KiB, por preguntas completas), contexto de la pantalla, sugerencias iniciales, destino de los enlaces por superficie, mensajes de error con código corto (`ASI-*`) | diferido |
| `herramientas-asistente.ts` | `HerramientasAsistente`: `consultar_infracciones` (`CatalogoService` + `valores.ts`), `consultar_pico_y_placa` (`CatalogoService` + `picoplaca.ts`, con la placa del mapa local), `verificar_expediente` (`VerificacionService`) y `consultar_cifras_publicas` (`EstadisticasPublicasService`). Revalida argumentos, oculta datos personales del resultado y lo acota a 4 KiB; nunca lanza | diferido (`import()` en la primera llamada) |
| `iconos-asistente.ts` | trazados de Lucide sin `xmlns` (no desde `@ng-icons/lucide`, que arrastraría al inicial) | diferido |

## Reglas

- Hasta que la persona envía una pregunta no hay ninguna llamada a la API; el lanzador solo existe con `PUBLIC_API_URL`,
  fuera del modo documento, de `/reportar/**`, de `/entrar` y del expediente (`/backoffice/<id>`, su barra de decisión
  ocupa la esquina), sin avisos de la PWA en pantalla y, en la interfaz del backoffice, con rol de validación. Al cerrarse
  la sesión o pasar a otra cuenta (`CicloSesionService`) `AsistenteService` borra la conversación y el mapa de placas. Al
  imprimir no sale (`styles.css`).
- La placa nunca sale del dispositivo: se envía `[PLACA_n]` y la herramienta de pico y placa la recupera del mapa en
  memoria; el resultado lleva solo el marcador. Se ocultan placas de carro y de moto en cualquier caja, con o sin guion
  (`abc-123`, `ABC-12D`), con espacio en mayúsculas (`ABC 123`, `ABC 12D`) y, tras la palabra placa, también con
  espacio en minúsculas (`placa abc 123`); las mismas reglas y la misma tabla de casos que el dominio. Correos, celulares y documentos se envían como `[correo]`,
  `[telefono]` y `[documento]`. La burbuja muestra el texto original y la nota «Enviamos tu mensaje sin tu placa.».
- Nada en `localStorage`, `sessionStorage` ni IndexedDB: la conversación se pierde al recargar.
- Antes del primer envío la bienvenida dice que la pregunta pasa por el servicio de inteligencia artificial de Quipux
  (Innti) para responder, que puede equivocarse, que QTPillo no guarda la conversación y qué se oculta al enviar; la
  línea de privacidad del pie repite que la pregunta pasa por esa IA (Circular SIC 002 de 2024).
- Enlaces: solo las rutas que el servidor devuelve en `fin.enlaces` (y `/verificar/QTP-AAAA-NNNNNN`), activos cuando la
  respuesta termina; nunca una URL externa. En la superficie `backoffice` una ruta ciudadana abre `PUBLIC_PORTAL_URL`
  (sin ella, texto). En móvil seguir un enlace interno cierra el panel.
- DA-54 / DD-10: el catálogo y las cifras se cargan con `import()` bajo la condición en línea
  `typeof QX_SUPERFICIE === 'undefined' || QX_SUPERFICIE !== 'backoffice'`; el build `backoffice` declara solo
  `verificar_expediente` y no contiene `funcionalidades/infracciones/catalogo.service.ts` ni `funcionalidades/transparencia/`
  (`verificar-chunks.mjs`).
- Marca: tuteo, sin signos de admiración, «la IA sugiere, no dictamina», íconos lineales 1,5 px, 44 px, texto ≥ 16 px
  en el campo, movimiento reducido (los puntos de escritura quedan quietos), tokens `--qx-*` y estilos de componente por
  debajo de 4 kB.

## `data-testid`

`btn-asistente` · `asistente-panel`, `asistente-titulo`, `asistente-aviso-ia`, `btn-asistente-nueva`, `btn-asistente-cerrar`,
`asistente-conversacion` · `asistente-bienvenida`, `asistente-sugerencia-<0..2>` · `asistente-mensaje-persona`,
`asistente-nota-privacidad`, `asistente-mensaje-asistente` (`data-estado`: `esperando`, `transmitiendo`, `herramienta`,
`completa`, `detenida`, `error`), `asistente-respuesta-texto`, `asistente-escribiendo`, `asistente-herramienta`,
`asistente-guia-sin-ia`, `asistente-detenida`, `asistente-error`, `btn-asistente-reintentar`, `asistente-enlace`,
`asistente-fuentes`, `btn-asistente-escuchar`, `btn-asistente-copiar`, `asistente-aviso-accion`,
`asistente-seguimiento-<0..2>` · `asistente-formulario`, `asistente-entrada`, `btn-asistente-enviar`,
`btn-asistente-detener`, `asistente-contador`, `asistente-privacidad`, `asistente-politica`.

## Pruebas

`asistente.logica.spec.ts` (SSE, forma, tabla de ocultación del dominio, recorte, enlaces, sugerencias, errores,
estado), `asistente.cliente.spec.ts` (`fetch` y `ReadableStream` simulados, Bearer solo del personal, `problem+json`,
Detener, 30 s), `asistente.service.spec.ts` (bucle de herramientas sin la placa en ningún cuerpo, rondas, cortes,
Detener, Nueva conversación), `herramientas-asistente.spec.ts`, `asistente-lanzador.component.spec.ts` y
`asistente-panel.component.spec.ts`; montaje en `app.component.spec.ts`. El e2e simula el SSE con
`page.route('**/v1/asistente/respuestas')`.

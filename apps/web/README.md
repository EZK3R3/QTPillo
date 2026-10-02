# apps/web — PWA ciudadana, backoffice de validación y verificación pública

Una sola aplicación **Angular 22** (standalone, signals, zoneless, control flow `@if`/`@for`, rutas lazy) para las tres superficies
de QTPillo: la PWA ciudadana, el backoffice del personal y la verificación pública. Normativa: [`docs/arquitectura/web.md`](../../docs/arquitectura/web.md).
Marca y componentes: [`docs/arquitectura/diseno-marca.md`](../../docs/arquitectura/diseno-marca.md). Contratos: [`packages/contracts`](../../packages/contracts/README.md).
Dueño: `QTPILLO-WEB-EXPERT`.

## Estado

| superficie | rutas | qué hace |
|---|---|---|
| Portada | `/` | hub del ciudadano: héroe con el símbolo animado y las letras de QTPillo, el CTA dominante «Reportar» y accesos directos a «Consultar infracciones» y a la cuenta; accesos rápidos a Mis reportes, Pico y placa hoy y Verificar; panel de acceso diferido sin formularios ni llamadas a Auth (sin sesión, «Iniciar sesión» y «Crear cuenta»; con sesión anónima, la invitación a crear la cuenta; saludo y resumen con cuenta; «Ir al backoffice» para el personal, DA-47) y semáforo de pico y placa del dígito recordado (DA-41). La cabecera ciudadana lleva «Ingresar» o «Mi cuenta» (`qx-boton-cuenta`, `btn-cabecera-ingresar` / `btn-cabecera-cuenta`) |
| Captura | `/reportar` | consentimiento por versión con hash, cámara en vivo (galería solo en modo demo con `PUBLIC_CAPTURA_GALERIA=demo`), GPS, tap, hasta 3 fotos, SHA-256, cola offline write-first con purga al arrancar y espera ante el límite de ingesta, ingesta `rpc` o `api` (nombre estable por foto y recibos) |
| Seguimiento | `/mis-reportes`, `/mis-reportes/:id`, `/mis-reportes/:id/comprobante` | historial sin score con resumen por grupo y filtros de estado y fecha en la URL, Realtime con sondeo de respaldo, línea de tiempo, QR del expediente, comprobante imprimible con QR (DA-48) e invitación a crear la cuenta con una sesión anónima |
| Cuenta | `/ingresar`, `/crear-cuenta`, `/mi-cuenta` | cuenta opcional con correo y contraseña para la ciudadanía y el personal (DA-18, DA-76), sin guard y sin crear sesión al abrir: crear la cuenta (alta, o conversión de la sesión anónima que conserva el `uid` y sus reportes) confirmando el correo con código de 6 dígitos o enlace; entrar con contraseña y, con rol del personal, «Ir al backoffice» o «Seguir en el portal»; en «Mi cuenta», cambiar la contraseña con la actual y cerrar la sesión en el dispositivo o en todos; mensajes que no revelan cuentas. Raíces `pantalla-ingresar`, `pantalla-crear-cuenta`, `pantalla-mi-cuenta` |
| Credenciales | `/recuperar-contrasena`, `/restablecer-contrasena`, `/confirmar-correo` | en las tres superficies, sin sesión previa: recuperar la contraseña con código o con el enlace del correo, confirmar el correo (alta, conversión e invitación) y crear la contraseña; el `token_hash` del enlace queda en memoria, sale de la URL antes de pintar y solo se usa al pulsar. Raíces `pantalla-recuperar-contrasena`, `pantalla-restablecer-contrasena`, `pantalla-confirmar-correo` ([README](src/app/funcionalidades/credenciales/README.md)) |
| Infracciones | `/infracciones`, `/infracciones/pico-y-placa`, `/infracciones/transparencia` | catálogo con valores del año vigente y fuentes (también sin conexión tras visitarlo), simulador de pico y placa sin persistir la placa con recordatorio opcional de un solo dígito, recorrido «Qué pasa con tu foto» |
| Acceso | `/entrar?volver=` | contraseña o enlace mágico sin revelar cuentas, con CAPTCHA si está activo, «¿Olvidaste tu contraseña?» y el enlace al portal; «sin acceso» en la misma URL |
| Backoffice | `/backoffice`, `/backoffice/:id` | bandeja por estado; expediente con visor (redactada, mapa forense a demanda, original solo administración con motivo por la API), score card, propuestas, cadena con firma y decisión humana con motivo por la API o por INSERT |
| Métricas y mapa | `/backoffice/metricas?vista=` (`evaluacion`, `operacion`, `impacto`, `uso`), `/backoffice/mapa` | V/A, siempre por origen explícito (`real` o `simulado` etiquetado): Evaluación (Resumen con el mapa de evidencia de las 12 métricas del reto, Producción con la evaluación continua y el simulador de umbrales, Detectores en sombra, Benchmark con metas, Evolución, En vivo y Corridas del administrador; cada proporción con su n e IC de Wilson), Operación (atajos de periodo y embudo con conversión), Infracciones y ciudadanía (cifras agregadas sin placas ni personas identificables) y Uso de la app; mapa territorial por municipio, comuna y barrio con el nombre de cada territorio y la lectura estratégica del alcance |
| Administración | `/backoffice/admin/{catalogos,roles,perfiles,configuraciones,clientes,claves,simulacion,auditoria}` | solo administrador: catálogos y roles, perfiles de ejecución con publicación atómica, configuraciones con esquema y diff, clientes de integración con api key mostrada una vez, claves de firma públicas, reserva para simulación y auditoría acotada; escrituras por RPC (DA-17) |
| Consola de integración | `/backoffice/integracion`, `/auditoria`, `/clientes`, `/playground`, `/escenarios` | V/A: salud de la API y del servidor MCP con sondeo y auditoría de las llamadas `integracion.*` y `mcp.*` (sin IP, agente, actor ni detalle; el validador solo ve las suyas). Solo administrador: clientes, playground de las seis herramientas por MCP o por el espejo REST con la api key **solo en memoria**, y los diez escenarios del contrato de un clic con el modo demo (DA-43, DA-53). Cada llamada muestra petición → respuesta → fila de auditoría → evento de custodia |
| PWA instalable | todas salvo el modo documento y `/reportar` | manifest con `id`, capturas y atajos (Reportar, Mis reportes, Verificar; funcionan sin sesión), aviso de instalación propio tras la primera interacción con hoja de pasos en iOS y descarte de 14 días, aviso de versión nueva con confirmación (`compartido/pwa`, DA-45, DA-46) |
| Verificación | `/verificar`, `/verificar/:expediente` | documento público sin datos personales con integridad, evidencias, cadena, sellos, firma, QR e impresión |
| Asistente | botón fijo abajo a la derecha en el portal y en el backoffice (sección [Asistente](#asistente)) | panel de conversación con la IA de Innti por `services/api` en streaming: dudas de uso, estados, privacidad, verificación, infracciones y pico y placa, con enlaces internos; herramientas que corren en el dispositivo, placa que no sale del teléfono y nada guardado (DA-72) |

Límites vigentes (cupo del correo de Auth, CAPTCHA sin activar, decisión firmada e2e pendiente de expedientes en revisión,
datos normativos por verificar): [`docs/arquitectura/web.md`](../../docs/arquitectura/web.md) §16 y
[`docs/HANDOVER.md`](../../docs/HANDOVER.md) §4.

## Stack

| pieza | versión instalada |
|---|---|
| Node / pnpm | **^22.22.3 \|\| ^24.15.0 \|\| >=26** (exigido por Angular CLI 22) / 10.29.3. pnpm ejecuta los scripts con el primer `node` del PATH, no con el Node del shim que ejecuta pnpm; cada script de `web` y el `webServer` de Playwright empiezan por `scripts/requerir-node.mjs`, que corta con un mensaje accionable si la versión no cumple. Se eligió esa guarda frente a `use-node-version` (ámbito de todo el workspace y descarga de Node) y `devEngines.runtime` (reescribe el lockfile y obliga a regenerarlo para `--frozen-lockfile` en CI). En Windows, sin tocar el Node por defecto: anteponer `%LOCALAPPDATA%\nvm\v22.23.2` al PATH de la sesión (o `nvm use 22.23.2`); en CI, `actions/setup-node` con 22.23.2 |
| Angular (core, cli, build, service-worker, cdk) | 22.2.1 / 22.2.0 / 22.2.0 / 22.2.1 / 22.2.1 |
| TypeScript / Vitest (`@angular/build:unit-test`) | 6.0 / 4.1 |
| UI | `@angular/cdk` 22.2.1 (diálogo, overlay, a11y) + componentes propios `qx-*` · Tailwind CSS 4.3 (`@theme inline` sobre `var(--qx-*)`) · `@ng-icons/core` + `@ng-icons/lucide` 36 |
| Gráficas | `echarts` **6.1.0** (Apache-2.0; `zrender` 6.1.0 BSD-3-Clause, `tslib` 2.3.0 0BSD) modular con renderizador SVG + `ngx-echarts` **22.0.0** (MIT); solo en los chunks lazy de métricas y mapa (`scripts/verificar-chunks.mjs`) |
| Contratos en el cliente | `@cfworker/json-schema` **4.1.1** (MIT, draft 2020-12, sin `eval`) para validar contra los JSON Schema de `packages/contracts/schemas/` |
| Datos | `@supabase/supabase-js` 2.116.0 (`createClient<Database>`, flujo implícito) · `idb` 8.0.3 · `qrcode` 1.5.4 |
| CAPTCHA | Cloudflare Turnstile cargado por DOM solo con proveedor y clave (DA-19); sin dependencia npm |
| Calidad | angular-eslint 22.5.0 (+ plantillas y a11y) · `@playwright/test` 1.63.0 + `@axe-core/playwright` 4.13.0 |
| Herramientas | `sharp` 0.34 (íconos PNG y fotos sintéticas de e2e) |

Prohibido: PrimeNG y `@primeuix/themes` (licencia comercial PrimeUI en sus versiones 20–22), Nx, Module Federation,
`lucide-angular`, ajv (compila con `new Function`), Leaflet/MapLibre y teselas externas, `service_role`, `http://` en `src/`
(la API local entra solo por el índice de desarrollo generado), `unsafe-eval`, colores hex fuera de `src/styles/tokens.css`
(excepción: `theme-color` y la pantalla de arranque de `index.html`, que se pinta antes de cargar los tokens, y
`manifest.webmanifest`).

## Comandos

Desde la raíz del monorepo, con Node 22 en el PATH. Nunca `pnpm env` (es un comando propio de pnpm). Los comandos que compilan
(`ng build`, `ng test`, `ng serve`, Playwright) se ejecutan de uno en uno: antes, crear `apps/web/.gate-lock` (texto: agente, lote,
hora) de forma atómica (`set -o noclobber`) y borrarlo al terminar; si existe, esperar trabajando en lectura o documentación.

| comando | qué hace |
|---|---|
| `pnpm install` | instala el workspace; el `postinstall` de `web` genera `src/environments/environment*.ts`, `src/index.desarrollo.html` y `src/index.backoffice.html` |
| `pnpm --filter web start` | guarda de Node → entorno → modelo del detector (`descargar-detector.mjs`) → `ng serve` en `http://localhost:4200` (configuración `development`, índice de desarrollo) |
| `pnpm --filter web lint` | guarda de Node → `eslint .` (TypeScript, plantillas y accesibilidad) |
| `pnpm --filter web check` | guarda → entorno en modo producción → `node --test` de los diez `scripts/*.test.mjs` → auditoría de contraste → `scripts/comparar-tokens.mjs` → `scripts/verificar-manifest.mjs` → `scripts/verificar-almacenamiento.mjs` (todo almacenamiento de `src/` declarado en el registro; ninguna cookie) → `ng build --configuration=production --stats-json` → `scripts/verificar-chunks.mjs` → `scripts/verificar-ngsw.mjs` → `tsc -p tsconfig.app.json --noEmit` |
| `pnpm --filter web test` | guarda → entorno → `ng test` (Vitest, jsdom, `maxWorkers: '25%'`) |
| `pnpm --filter web build [--configuration development]` | guarda → `scripts/construir.mjs`: entorno en modo producción (o desarrollo si la configuración lo es) → modelo del detector (`descargar-detector.mjs`) → `ng build` con las mismas opciones → `apps/web/dist/web/browser`. Con `PUBLIC_API_URL` loopback, producción termina con exit 1 (DA-30) y `development` usa el índice de desarrollo |
| `pnpm --filter web e2e` | guarda → `playwright test` (levanta `ng serve` en 4200 o reutiliza uno fuera de CI); no pasa `--workers` a Playwright: ver «Pruebas» |
| `pnpm --filter web e2e:produccion` | tras `build`: guarda → `playwright test` solo con `e2e/produccion.spec.ts`, `e2e/pwa.spec.ts`, `e2e/asistente.spec.ts` y `e2e/lector-voz.spec.ts` contra `dist/web/browser` servido por `scripts/servir-dist.mjs` (127.0.0.1:4321, cabeceras de hosting); rutas públicas sin sesión, manifest y service worker servidos, aviso de instalación de la PWA, el asistente con el stream simulado y la lectura en voz alta con dobles de la Web Speech API y la voz de QTPillo interceptada |
| `pnpm --filter web verificar-chunks` | tras un build con `--stats-json`: falla si `echarts`, `zrender`, `ngx-echarts`, `@cfworker` o `@mediapipe` entran en el bundle inicial (los scripts que carga `dist/web/browser/index.html` y sus importaciones estáticas) |
| `pnpm --filter web umbral-cobertura` | tras `ng test --coverage`: aplica `scripts/umbrales-cobertura.json` sobre `coverage/web/coverage-summary.json` (DA-31); `--capa <nombre>` evalúa una sola capa; una capa o un patrón sin archivos falla; los umbrales solo pueden subir respecto a los pisos de DA-31 y a `origin/development`, y ninguna capa pierde patrones ni cambia de modo |
| `pnpm --filter web contraste` | mide en `tokens.css` los 40 pares WCAG de texto (≥ 4,5:1) y el anillo de foco (≥ 3:1) en claro y oscuro, y el juego de alto contraste (`data-contraste="alto"`: 68 pares de texto ≥ 7:1 y 58 de componentes ≥ 3:1) en claro y oscuro |
| `pnpm --filter web detector` | `scripts/descargar-detector.mjs`: deja EfficientDet-Lite0 en `public/modelos/detector/` (ignorado) con el SHA-256 de `detector.manifiesto.json` (versionado) y escribe `estado.json`; idempotente; sin red o con otra huella avisa y no falla, salvo `QX_DETECTOR_OBLIGATORIO=1`. Lo invocan `build`, `check` y `start` |
| `pnpm --filter web iconos` | regenera `public/icons/*.png` y `favicon.svg` desde `isologo.svg` (el símbolo de QTPillo), la vista previa al compartir `public/compartir/qtpillo.png` (1200 × 630) y los tres `atajo-*-96.png` de los `shortcuts` del manifest desde los glifos Lucide con los colores de `packages/contracts/design/quipux-tokens.json` |
| `pnpm --filter web capturas` | tras `build`: sirve `dist/web/browser` con `servir-dist.mjs` y escribe con Playwright headless `public/capturas/portada-movil.png` (1080×1920) y `escritorio.png` (1920×1080), tema claro, solo peticiones a 127.0.0.1 (las fuentes salen del propio origen), ≤ 300 kB cada una; hay que regenerarlas y volver a construir cuando cambia la portada, la cabecera, la navegación o los tokens de color |
| `pnpm --filter web entorno` | solo regenera `src/environments/environment*.ts`, `src/index.desarrollo.html` y `src/index.backoffice.html` |
| `pnpm --filter web requerir-node` | solo comprueba la versión de Node |
| `pnpm contracts:ts [esquema\|--todos]` | (raíz) genera tipos TS de JSON Schema en `packages/contracts/generated/ts/` |

Scripts sin alias de pnpm, desde `apps/web`: `node scripts/comparar-tokens.mjs` (el tema claro de `tokens.css` y
`packages/contracts/design/quipux-tokens.json` declaran los mismos colores) y `node scripts/verificar-ngsw.mjs` (tras un build: el
`ngsw.json` generado pasa la lista blanca: solo `catalogos-publicos`, un patrón por tabla del catálogo y ninguno que alcance otra URL o relación de `supabase/migrations`; DA-32) y `node scripts/verificar-manifest.mjs` (el manifest de la PWA cumple la instalabilidad y cada ícono, captura e ícono de atajo existe en `public/` con las dimensiones que declara). Los tres corren dentro de `check`.

`pnpm --filter web <script> -- <args>` no pasa opciones a los binarios: para argumentos, llamar al binario desde `apps/web`
(`node node_modules/@angular/cli/bin/ng.js test --coverage`, `node node_modules/@angular/cli/bin/ng.js test --watch=false --include 'src/app/compartido/contratos/**/*.spec.ts'`,
`node scripts/umbral-cobertura.mjs --capa cola`). Primera vez con e2e: `pnpm --filter web exec playwright install chromium`.

Gates antes de entregar: `lint`, `check`, `node node_modules/typescript/bin/tsc -p tsconfig.spec.json --noEmit` (desde `apps/web`;
`check` no revisa los tipos de los specs), `test`, `ng test --coverage` + `umbral-cobertura`, `build` y `e2e:produccion` en verde;
`grep -RIn "service_role" apps/web/src`, `grep -RIn "http://" apps/web/src | grep -v "localhost\|127.0.0.1"` y
`grep -c "http://" apps/web/src/index.html` vacíos; `pnpm verify` en la raíz. Un solo agente compila a la vez en `apps/web`.

## Variables de entorno

Todas son **públicas** (viajan al navegador). Plantilla: [`.env.example`](.env.example); copia local: `apps/web/.env` (ignorado).
`scripts/generar-environment.mjs` las lee de `apps/web/.env` y después del entorno del proceso (CI: secrets con los mismos nombres);
un valor vacío en `.env` (`PUBLIC_API_URL=`) cuenta como no definido y deja pasar la variable del proceso.

| variable | valor | uso |
|---|---|---|
| `PUBLIC_SUPABASE_URL` | `https://<ref>.supabase.co` o vacío | vacío = la app arranca sin datos (`SupabaseService.configurado = false`) |
| `PUBLIC_SUPABASE_ANON_KEY` | clave anon/publishable | `sb_publishable_…` o un JWT con `role = anon` (la guarda decodifica el payload); la RLS es la barrera real |
| `PUBLIC_INGESTA_ADAPTADOR` | `rpc` (por defecto) o `api` | `rpc`: la web sube los originales a Storage y llama a `crear_reporte()` por PostgREST; `api` (DA-20, DA-21): `POST /v1/reportes/{id}/originales` por foto con nombre estable y recibo, y `POST /v1/reportes` con `Qtpillo-Recibos` (exige `PUBLIC_API_URL` y la API en marcha). `e2e/api-local.spec.ts` exige `api`; `e2e/captura.spec.ts` asume `rpc` |
| `PUBLIC_API_URL` | vacío, `https://…` o `http://localhost` / `http://127.0.0.1` (`.env.example`: `http://localhost:8000`) | Sin ella no hay asistente. `https://`: su origen debe estar en `connect-src` de `src/index.html`. Loopback (API local): solo desarrollo; el origen entra en `src/index.desarrollo.html`, que usa la configuración `development` (`ng serve`, `ng test`, `build --configuration development`); `src/index.html` nunca lleva `http://` y un build de producción con loopback (`check`, `build`) termina con exit 1 (DA-30): para esos gates déjala vacía o usa `https://`. `ng serve` lee el índice de desarrollo al arrancar: tras cambiarla, regenera el entorno y reinícialo. Con URL, la pestaña «original» del administrador y las decisiones por la API quedan disponibles |
| `PUBLIC_DECISION_ADAPTADOR` | vacío (recomendado), `api` o `insert` | camino de las decisiones humanas (DA-22); la decisión exige la API de custodia. Sin definir toma `api` cuando hay `PUBLIC_API_URL` y, sin ella, cae en `insert` con aviso para que el build siga en verde, pero con el INSERT directo de `decisiones` revocado a las sesiones (migración 50) ese camino no registra decisiones y termina en `DEC-SOLO-API`. `api` explícito sin `PUBLIC_API_URL` termina con exit 1. Para decidir desde una web local hay que arrancar la API y fijar su URL |
| `PUBLIC_CAPTCHA_PROVEEDOR` | vacío (por defecto) o `turnstile` | proveedor de CAPTCHA con nombre neutral (DA-19); va junto con la clave |
| `PUBLIC_CAPTCHA_SITE_KEY` | vacío (por defecto) o clave pública del sitio | con clave, `https://challenges.cloudflare.com` debe estar en `script-src` y `frame-src` de `src/index.html` (y en las cabeceras del hosting); sin clave no debe estar. La clave secreta vive solo en Auth de Supabase. Activarlo es acción de la persona responsable del proyecto ([`docs/instalacion.md`](../../docs/instalacion.md) §6) |
| `PUBLIC_POLLING_MS` | entero ≥ 1000 (por defecto 30000) | sondeo de respaldo de Realtime y de la bandeja |
| `PUBLIC_SUPERFICIE` | `todo` (por defecto), `portal` o `backoffice` | superficie del despliegue (DA-54): rutas registradas, cabecera y cabeceras del hosting. `pnpm --filter web build` añade la configuración homónima de `angular.json` (`production,portal`), cuyo `define` hace que los chunks de la otra superficie no existan en `dist` (`verificar-chunks.mjs` lo comprueba) |
| `PUBLIC_BACKOFFICE_URL` | vacío u origen `https://host[:puerto]` | obligatoria con `portal`: «Ir al backoffice», `/backoffice/**` y `/entrar` salen a `${PUBLIC_BACKOFFICE_URL}/entrar?volver=…` con el traspaso de sesión (DA-40). En `todo` es opcional: apuntándola al propio origen (loopback, solo en desarrollo) se ensaya el traspaso sin dos despliegues |
| `PUBLIC_MCP_URL` | vacío, `https://…` o loopback | URL base del servidor MCP (`services/mcp` con `QTPILLO_MCP_TRANSPORTE=http`): la consola de integración llama `POST <URL>/mcp` y `GET <URL>/salud`. Misma regla que `PUBLIC_API_URL` (origen en `connect-src`, loopback solo en desarrollo). Vacía: la consola solo usa el espejo REST y lo dice. El MCP debe autorizar el origen del backoffice en `QTPILLO_MCP_ORIGENES_PERMITIDOS` o el navegador bloqueará la llamada por CORS |
| `PUBLIC_PORTAL_URL` | vacío u origen `https://host[:puerto]` | obligatoria con `backoffice`: «Ir al portal ciudadano» y «Volver al portal» de ACC-TRASPASO. Distinta de `PUBLIC_BACKOFFICE_URL` |
| `PUBLIC_CAPTURA_GALERIA` | vacío (por defecto) o `demo` | galería de la captura ciudadana (DA-61). `demo`: botón secundario «Subir desde galería» junto al disparador (la foto se marca «Foto de galería» y los escenarios se ofrecen como «Lugar y hora de ejemplo»); la foto se declara `origen_captura = galeria` y el análisis la trata con más cautela que una captura en vivo. Vacía: no existe ni el botón ni el `<input type="file">`. Solo para demostraciones. Se escribe en `src/environments/environment.captura.ts` (generado, ignorado), que solo importa la captura: no suma bytes al bundle inicial. En los e2e, los casos de galería corren con la variable en el proceso de Playwright y sin otro `ng serve` en el puerto (`e2e/fixtures/galeria.ts`) |

La guarda termina con exit 1 si una variable `PUBLIC_*` tiene nombre de secreto, si `PUBLIC_SUPABASE_URL` no es `https://`, si la
clave no es pública (`sb_secret_…`, un JWT con otro rol que `anon` o un formato desconocido), si un adaptador no está en su lista o
`PUBLIC_DECISION_ADAPTADOR=api` no tiene `PUBLIC_API_URL`, si el sondeo es inválido, si `src/index.html` contiene `http://` o
`unsafe-eval`, si `PUBLIC_API_URL` o `PUBLIC_MCP_URL` incumplen la regla de la tabla (con el origen a añadir en el mensaje), si proveedor y clave de
CAPTCHA no van juntos o la CSP no coincide con ellos, si el build es de producción (`--produccion`) con una API o un MCP loopback, si
`PUBLIC_SUPERFICIE` no está en su lista, si `PUBLIC_CAPTURA_GALERIA` no es vacía ni `demo`, si `portal` no tiene `PUBLIC_BACKOFFICE_URL` o `backoffice` no tiene `PUBLIC_PORTAL_URL`, si
alguna de las dos no es un origen `https://` sin ruta (loopback solo fuera de producción) o si ambas son el mismo origen. Navegar al
otro origen no cambia la CSP: no entra en `connect-src` ni en `form-action`. Una
variable del proceso manda sobre `apps/web/.env` aunque esté vacía (la misma precedencia usa `servir-dist.mjs`). Los archivos
generados no se editan ni se versionan; `environment.tipo.ts` versiona su forma.

Variables de proceso de los e2e (nunca en `apps/web/.env`, que viaja al navegador):

| variable | valor | uso |
|---|---|---|
| `QX_E2E_ESCRITURAS_ADMIN` | `1` o sin definir | `e2e/admin.spec.ts` intercepta las RPC de administración y todo PATCH/POST/DELETE sobre tablas y responde con datos sintéticos; con `1` las escrituras llegan a la base. Solo a propósito y con datos de prueba |
| `QX_E2E_REPORTE_EN_REVISION` | `<id>` o `<id1>,<id2>` | expedientes REALES `en_revision` del simulador que designa quien corre la suite: el primero lo consume `decision-real.spec.ts` (decisión irreversible) y el segundo `realtime.spec.ts`. Sin la variable esos specs se omiten con motivo y nunca crean expedientes por otros medios; cada id sirve para una sola corrida |
| `QX_E2E_PRODUCCION` | `1` o sin definir | equivale a `e2e:produccion`: solo `produccion.spec.ts` y `pwa.spec.ts` contra `dist/web/browser` |

## Estructura

```text
apps/web/
  angular.json · package.json · tsconfig*.json · eslint.config.js · ngsw-config.json · playwright.config.ts · vitest-base.config.ts · .postcssrc.json
  scripts/        requerir-node · generar-environment · construir · auditar-contraste · comparar-tokens · generar-iconos · servir-dist
                  cabeceras-hosting · generar-nginx · verificar-chunks · verificar-ngsw · verificar-manifest · verificar-almacenamiento · umbral-cobertura (+ umbrales-cobertura.json) · *.test.mjs
  public/         icons/ (símbolo de QTPillo, favicon y PNG generados) · robots.txt
  e2e/            inicio · fundamentos · infracciones · verificacion · sesion-anonima · captura · seguimiento · cuenta · credenciales · acceso
                  backoffice · expediente · metricas · mapa-territorial · admin · api-local · decision-real · realtime · produccion · correo-real
                  fixtures/ (api-custodia · auth-credenciales · decision-real · metricas · mapa-territorial · sesion-backoffice · evaluacion_corrida.simulada.json;
                  todos sintéticos)
  src/
    index.html            lang es-CO, CSP (sin http:// ni unsafe-eval), fuentes, manifest, theme-color
    index.desarrollo.html generado (ignorado): index.html + API loopback en connect-src; solo configuración development
    index.backoffice.html generado (ignorado): el de desarrollo sin 'wasm-unsafe-eval'; configuración backoffice (A-06)
    manifest.webmanifest  diseno-marca §6.3
    styles.css            tokens + fuentes + Tailwind 4 (@theme inline) + accesibilidad + reglas base, utilidades qx-*,
                          reservas de las ranuras diferidas (.qx-reserva-*) e impresión
    styles/tokens.css     diseno-marca §3.1 y §12 (única ubicación de hex)
    styles/fuentes.css · styles/accesibilidad.css
    environments/         environment.tipo.ts (versionado) + environment*.ts (generados)
    app/
      app.config.ts · app.routes.ts · app.component.ts · inicio/
      compartido/         clientes (Supabase, sesión, Realtime, API de custodia) · guards · tema · ui
                          graficas (ECharts, tabla, tarjeta KPI, intervalos, matriz de calor) · descargas (CSV)
                          contratos (validador de JSON Schema y de fragmentos) · captcha (puerto y Turnstile)
                          institucional (pies, «Más», contacto, enlaces oficiales, rutas públicas) · privacidad · accesibilidad · medicion
      funcionalidades/    acceso · captura · seguimiento · cuenta · credenciales (las tres superficies) · infracciones · verificacion
                          privacidad · legal · accesibilidad · como-funciona · transparencia · institucional (contacto, mapa del sitio)
                          backoffice (bandeja, expediente, decision/, metricas/, mapa/, admin/, integracion/)
```

Cada carpeta de `compartido/` y `funcionalidades/` tiene su README con piezas, reglas y `data-testid`. Tipos de la base: alias
`@contratos/*` → `packages/contracts/*` (`import type { Database } from '@contratos/generated/database.types'`; payloads de la API y
configuraciones desde `@contratos/generated/ts/*`; esquemas JSON desde `@contratos/schemas/*.json`; ejemplos en los specs desde
`@contratos/examples/*.json`). Nunca se definen interfaces propias de esos payloads.

## Pruebas

| nivel | archivos | notas |
|---|---|---|
| Scripts | `scripts/scripts.test.mjs`, `cabeceras-hosting.test.mjs`, `generar-nginx.test.mjs`, `verificar-chunks.test.mjs`, `umbral-cobertura.test.mjs`, `verificar-ngsw.test.mjs`, `tokens.test.mjs`, `verificar-manifest.test.mjs`, `descargar-detector.test.mjs`, `verificar-almacenamiento.test.mjs` | guardas de entorno (API, índice de desarrollo, CAPTCHA, decisión), construir, contraste, Node, cabeceras (fuentes propias, `X-Frame-Options`, paridad con la meta), nginx, chunks, umbrales, manifiesto ngsw, tokens, manifest de la PWA (íconos y capturas por su IHDR), modelo del detector (manifiesto, descarga, idempotencia, huella distinta, sin red) y registro de almacenamiento (literales, claves armadas, IndexedDB, cookies); corren en `check` |
| Unitarias | `src/**/*.spec.ts` | lógica pura y componentes; Vitest con jsdom. `check` no comprueba sus tipos: `tsc -p tsconfig.spec.json --noEmit` aparte |
| Cobertura | `ng test --coverage` → `coverage/web/coverage-summary.json` (reporters `text-summary`, `json-summary`, `html`) | `scripts/umbral-cobertura.mjs` aplica DA-31: líneas globales ≥ 75 %; `cola`, `captura` y `administracion` ≥ 80 % (agregadas); `logica_pura_nueva` ≥ 95 % por archivo (pisos; el JSON puede fijar más); una capa o un patrón sin archivos falla; los valores del JSON solo suben y sus patrones no se pierden. Vitest no escribe el resumen si alguna prueba falla |
| e2e | `e2e/*.spec.ts` | proyectos `escritorio` (Desktop Chrome) y `movil` (Pixel 7), `es-CO`, `America/Bogota`, axe en claro y oscuro; `produccion.spec.ts`, `pwa.spec.ts`, `asistente.spec.ts` y `lector-voz.spec.ts` solo con `e2e:produccion` |

Las cifras de la última corrida verde (Vitest, cobertura por capa, `node --test`, e2e y bundle) viven en una sola fuente:
[`docs/arquitectura/web.md`](../../docs/arquitectura/web.md) §13, fila «Cifras vigentes».

### e2e contra `qtpillo-development`

1. `apps/web/.env` con la URL y la clave anon del proyecto.
2. `.env.web-e2e.local` en la raíz del monorepo (ignorado) con las credenciales de `admin@qtpillo.dev`, `validador@qtpillo.dev` y
   `ciudadano@qtpillo.dev`; los specs lo leen dentro del proceso y nunca imprimen su contenido. Sin él, esos specs se omiten.
3. Desde `apps/web`, con Node 22 en el PATH y pocos workers, por grupos:

   ```bash
   cd apps/web
   node scripts/requerir-node.mjs
   node node_modules/@playwright/test/cli.js test <archivos del grupo> --workers=2 --reporter=list
   ```

Supabase limita los inicios de sesión a **30 por hora por IP** (incluidos los anónimos): máximo **3 corridas completas por hora**.
Los specs se agrupan por lo que consumen y se corren por archivos:

| grupo | specs | inicios de sesión | workers |
|---|---|---|---|
| A | `inicio`, `infracciones`, `fundamentos`, `verificacion` (sin sesión; los dos proyectos) | ninguno | 2 |
| B1 | `expediente`, `metricas`, `cuenta`, `credenciales`, `mapa-territorial` (sesión sintética inyectada en localStorage y PostgREST o Auth interceptados; `credenciales` con el Auth simulado de `fixtures/auth-credenciales.ts`) y `sesion-anonima` (`movil`, sesiones anónimas reales) | los anónimos de `sesion-anonima` | 2 |
| B2 | `acceso`, `backoffice`, `admin` (cuentas reales, `escritorio`) y `seguimiento` (anónimas y ciudadano, los dos proyectos) | varios por corrida | 2 |
| C | `captura` (`movil`, cámara falsa; crea reportes «e2e sintético») | anónimos | 1 |
| aparte | `api-local` (API real en `:8000`), `produccion` y `pwa` (solo con `pnpm --filter web e2e:produccion`, tras `build`), `decision-real` y `realtime` (expedientes designados con `QX_E2E_REPORTE_EN_REVISION`), `correo-real` (solo con `E2E_CORREO_REAL=1` y `--project=movil`: correos reales a un buzón temporal de mail.tm, fuera de CI) | 3 en `api-local`; 1 en `decision-real`; 2 en `realtime`; los de las cuentas sintéticas en `correo-real`; ninguno en `produccion` ni en `pwa` | 1; `decision-real` y `realtime` como máximo 2 corridas por tarea; `correo-real` envía unos cuatro correos del cupo del proyecto por corrida |

Memoria y workers: Playwright usa por defecto la mitad de los núcleos lógicos y, con la suite completa, Chromium puede agotar la
memoria (`Target crashed`). Limita `--workers` y corre por grupos. `pnpm --filter web e2e -- --workers=N` no pasa la opción a
Playwright. No correr a la vez `ng serve`, Vitest con cobertura, Playwright y el arnés de PostgreSQL.

`e2e/api-local.spec.ts` (E10) corre la web contra la API de custodia REAL en `http://localhost:8000` y se omite, con el motivo,
si falta algo: exige `PUBLIC_INGESTA_ADAPTADOR=api` y `PUBLIC_API_URL=http://localhost:8000` en `apps/web/.env` (entorno
regenerado), la API local en marcha solo durante el spec (`services/api/README.md`; `GET /v1/salud` → 200) y las tres
credenciales e2e. Solo proyecto `escritorio`:

```bash
cd apps/web
node node_modules/@playwright/test/cli.js test e2e/api-local.spec.ts --workers=1 --reporter=list
```

Escribe en el remoto UN reporte «e2e sintético (api)» por corrida (nombre estable y recibo verificados en IndexedDB antes de
`POST /v1/reportes`; 422 `recibo_original_invalido` interceptado una vez → re-subida con el mismo nombre → 200 real → 201 real)
y, con ese reporte, un acceso registrado al original como administrador (200 real); 409 `original_ya_subido` (nombre nuevo) y
429 `limite_ingesta` (`Retry-After`, sin reintento anticipado) se interceptan sin escribir; 403 (validador), 404 y 422 del
original son reales y sin efectos; la decisión firmada contra `:8000` se omite mientras no haya un expediente `en_revision`
designado. `captura.spec.ts` asume `rpc`: con `.env` en `api` hay que correrlo aparte (o al revés). Si `ng serve` arrancó antes de
regenerar el entorno, el spec sustituye la meta CSP del documento por la de `src/index.desarrollo.html` y lo anota: reinícialo
para probar sin ese parche. El spec concede el permiso `local-network-access`: Chromium (Local Network Access) deniega en
headless todo `fetch` a una dirección `loopback` y la web vería la API local como caída (`red`); en un Chrome con interfaz el
navegador pregunta una vez y en producción (`https://`) no aplica.

`e2e/decision-real.spec.ts` (E11.3) rechaza con el validador e2e el primer expediente de `QX_E2E_REPORTE_EN_REVISION`: exige una
sola escritura (POST a la API con firma y sello cuando el adaptador es `api`; INSERT con aviso «sin firma» con `insert`) y, al
recargar, «No procede» sin acciones. `e2e/realtime.spec.ts` (E11.2) abre `/mis-reportes` del ciudadano en un contexto móvil,
decide el segundo expediente en otro contexto de escritorio y exige ver el cambio antes de `PUBLIC_POLLING_MS`, sin recargar.
Con el adaptador `api` ambos comprueban antes `GET /v1/salud`.

Omisiones declaradas: `acceso`, `backoffice`, `admin`, `expediente`, `metricas`, `mapa-territorial`, `api-local` y `decision-real` solo en
escritorio; `captura`, `sesion-anonima` y `cuenta` solo en móvil (captura con Chromium y cámara falsa; su caso de axe por paso
aborta la subida y no escribe); `realtime` corre una vez con sus propios contextos. El expediente real de `backoffice.spec.ts` se
omite si el remoto no tiene expedientes en revisión y lo cubre `expediente.spec.ts` con fixtures interceptados y una sesión de
validador inyectada. `backoffice.spec.ts` comprueba la redirección de `/backoffice/admin` a `catalogos` y las tablas de catálogos,
roles y perfiles; `admin.spec.ts` recorre las ocho secciones. `cuenta.spec.ts` y `credenciales.spec.ts` interceptan Auth: no envían correos
reales; `correo-real.spec.ts` sí, solo con `E2E_CORREO_REAL=1`, y anota sus cuentas sintéticas para retirarlas (HANDOVER §4). La verificación pública, la portada y los fundamentos corren en los dos proyectos.
CI (`.github/workflows/base.yml`, job `web`, con historial completo) ejecuta `lint`, `check`, `tsc -p tsconfig.spec.json`, `ng test --coverage` + `umbral-cobertura.mjs` (DA-31), `build` y `e2e:produccion`; la suite e2e no corre en CI porque depende del
proyecto remoto, de credenciales y de la cuota.

## Asistente

Lanzador (`qx-asistente-lanzador`, `@defer (on idle)`) y panel (`import()` al primer clic) de
[`src/app/compartido/asistente`](src/app/compartido/asistente/README.md), con sus `data-testid`. La web llama a
`POST <PUBLIC_API_URL>/v1/asistente/respuestas?ngsw-bypass=1` solo cuando la persona envía una pregunta, ejecuta las
herramientas en el dispositivo (catálogo, pico y placa, verificación y cifras, con la clave anon), oculta la placa como
`[PLACA_n]` y no guarda nada en el navegador. Marco, llamadas y privacidad: [`web.md`](../../docs/arquitectura/web.md) §1, §3
y §10; API, contratos, audiencias, límites y seguridad: [`asistente.md`](../../docs/arquitectura/asistente.md) (DA-72).

Probarlo en local:

1. Arrancar la API en `:8000` con el perfil `api` ([`instalacion.md`](../../docs/instalacion.md) §7). Sin
   `QTPILLO_ASISTENTE_HABILITADO=1` responde la guía sin IA («Respuesta de la guía, sin IA»); con `1`, el perfil toma
   `INNTI_DEV_API_KEY` de `.env.remota.local` y responde Innti.
2. Fijar `PUBLIC_API_URL=http://localhost:8000` en `apps/web/.env`, regenerar el entorno (`pnpm --filter web entorno`) y
   arrancar `pnpm --filter web start`: el índice de desarrollo lleva la API local en `connect-src`.
3. En `/` el botón aparece abajo a la derecha cuando el navegador queda en reposo; no aparece en `/reportar`, `/entrar`,
   `/ingresar`, `/crear-cuenta`, las páginas de credenciales, modo documento, con avisos de la PWA, en el backoffice sin rol
   ni en el expediente.

Sobre el build de producción, `scripts/servir-dist.mjs` arma la CSP con la `PUBLIC_API_URL` del proceso al servir: sin
ella `connect-src` no incluye la API y el navegador bloquea la llamada. El e2e `e2e/asistente.spec.ts` corre en el gate de
producción (`e2e:produccion`) con el stream simulado por `page.route('**/v1/asistente/respuestas*')`, sin red ni inicios de
sesión; necesita un build con `PUBLIC_API_URL` (en CI, `https://api.qtpillo.com`) para que el lanzador exista.

La voz de QTPillo de la lectura en voz alta (DA-74) usa la misma `PUBLIC_API_URL` (`GET /v1/voz` y
`POST /v1/voz/audio`); sin ella el panel de accesibilidad solo ofrece la voz del dispositivo. El e2e
`e2e/lector-voz.spec.ts` corre en el gate de producción con dobles de la Web Speech API y la voz interceptada con
`page.route` (`e2e/fixtures/voz.ts`, un WAV generado en la prueba), sin red.

## Reglas

- Solo la clave anon/publishable; la RLS es la barrera real y el front solo oculta (`rolGuard`). La API de custodia recibe el JWT de la sesión, nunca la clave anon.
- El rol viene de `perfiles.rol`, nunca de los claims. La sesión anónima se crea solo en `/reportar`; `/mis-reportes`, `/mis-reportes/:id`, `/mi-cuenta`, `/ingresar`, `/crear-cuenta` y las páginas de credenciales nunca la crean. Al salir o cambiar de cuenta, los servicios raíz con datos de la sesión los borran (`CicloSesionService`), y en el backoffice la sesión del personal se cierra tras 30 min sin actividad (`compartido/inactividad`).
- Toda petición HTTP lleva límite de tiempo (`compartido/clientes/red.ts`: 30 s; 120 s para Storage y formularios con fotos) y todo reintento o sondeo lleva azar; los sondeos no corren con la pestaña oculta (`compartido/clientes/sondeo.ts`).
- Los mensajes de acceso y de cuenta no revelan si un correo existe. La contraseña y el `token_hash` de los enlaces de correo viven solo en memoria: nunca en el almacenamiento, la URL, los registros, la medición ni el asistente.
- El ciudadano nunca ve score, señales ni payload de custodia; `descartado` se presenta neutro («No verificable»).
- El original nunca se pide por Storage desde el front: solo el administrador, con motivo, por la API; las placas se enmascaran fuera del backoffice.
- Decidir es pedir a la API una fila nueva en `decisiones` (`registrar_decision_api()`, con firma y sello); nunca un UPDATE de `reportes.estado`.
- Las escrituras de administración sobre `configuraciones`, perfiles de ejecución, clientes de integración y claves de firma son RPC (DA-17); una api key se muestra una sola vez y no se persiste.
- `real` y `simulado` nunca se mezclan en un agregado sin la insignia «Mezcla de orígenes: no son métricas oficiales»; el mapa solo recibe agregados por territorio, nunca un reporte individual.
- Ningún color hex fuera de `tokens.css` (las gráficas leen los tokens `--qx-*` en tiempo de ejecución); íconos Lucide 1,5; objetivos de 44 px; foco `--qx-focus-ring`; 16 px mínimo; `lang="es-CO"`.
- Nada de `http://` ni terceros fuera de la CSP (`self`, `*.supabase.co`, la API y el MCP propios; el proveedor de CAPTCHA solo con clave). Las fuentes salen del propio origen (`@fontsource`).
- Todo almacenamiento del navegador se declara en `src/app/compartido/privacidad/registro-almacenamiento.json` (lo exige `scripts/verificar-almacenamiento.mjs`, que lee el AST: todo literal `qtpillo.*`/`qtpillo-*`, `setItem` y las escrituras por propiedad o índice sobre `localStorage` y `sessionStorage`, `openDB`/`indexedDB.open` y `caches.open`); ninguna escritura de cookie.
- ECharts y `@cfworker/json-schema` solo desde rutas lazy; GeoJSON siempre como objeto; sin `unsafe-eval`.
- Los umbrales de cobertura de `scripts/umbrales-cobertura.json` solo suben.

# apps/web — PWA ciudadana, backoffice de validación y verificación pública

Una sola aplicación **Angular 22** (standalone, signals, zoneless, control flow `@if`/`@for`, rutas lazy) para las tres superficies
de QTPillo: la PWA ciudadana, el backoffice del personal y la verificación pública. Normativa: [`docs/arquitectura/web.md`](../../docs/arquitectura/web.md).
Marca y componentes: [`docs/arquitectura/diseno-marca.md`](../../docs/arquitectura/diseno-marca.md). Contratos: [`packages/contracts`](../../packages/contracts/README.md).
Dueño: `QTPILLO-WEB-EXPERT`.

## Estado

| superficie | rutas | qué hace |
|---|---|---|
| Portada | `/` | propuesta de valor, CTA único «Reportar», accesos a infracciones, verificación y mis reportes |
| Captura | `/reportar` | consentimiento por versión con hash, cámara en vivo sin galería, GPS, tap, hasta 3 fotos, SHA-256, cola offline write-first e ingesta `rpc` o `api` |
| Seguimiento | `/mis-reportes`, `/mis-reportes/:id` | estado sin score, Realtime con sondeo de respaldo, línea de tiempo, QR del expediente, vincular correo |
| Infracciones | `/infracciones`, `/infracciones/pico-y-placa`, `/infracciones/transparencia` | catálogo con valores del año vigente y fuentes, simulador de pico y placa sin persistir la placa, recorrido «Qué pasa con tu foto» |
| Acceso | `/entrar?volver=` | contraseña o enlace mágico sin revelar cuentas; «sin acceso» en la misma URL |
| Backoffice | `/backoffice`, `/backoffice/:id`, `/backoffice/admin` | bandeja por estado, expediente con visor, score card, propuestas y cadena, decisión humana con motivo, administración |
| Verificación | `/verificar`, `/verificar/:expediente` | documento público sin datos personales con integridad, evidencias, cadena, sellos, firma, QR e impresión |

Límites (API inexistente, Realtime pendiente en el remoto, datos normativos por verificar, marca provisional): [`docs/HANDOVER.md`](../../docs/HANDOVER.md) §4.

## Stack

| pieza | versión instalada |
|---|---|
| Node / pnpm | **^22.22.3 \|\| ^24.15.0 \|\| >=26** (exigido por Angular CLI 22) / 10.29.3. pnpm ejecuta los scripts con el primer `node` del PATH, no con el Node del shim que ejecuta pnpm; cada script de `web` y el `webServer` de Playwright empiezan por `scripts/requerir-node.mjs`, que corta con un mensaje accionable si la versión no cumple. Se eligió esa guarda frente a `use-node-version` (ámbito de todo el workspace y descarga de Node) y `devEngines.runtime` (reescribe el lockfile y obliga a regenerarlo para `--frozen-lockfile` en CI). En Windows, sin tocar el Node por defecto: anteponer `%LOCALAPPDATA%\nvm\v22.23.2` al PATH de la sesión (o `nvm use 22.23.2`); en CI, `actions/setup-node` con 22.23.2 |
| Angular (core, cli, build, service-worker, cdk) | 22.1.6 / 22.1.8 / 22.1.8 / 22.1.6 / 22.1.6 |
| TypeScript / Vitest (`@angular/build:unit-test`) | 6.0 / 4.1 |
| UI | `@angular/cdk` 22.1.6 (diálogo, overlay, a11y) + componentes propios `qx-*` · Tailwind CSS 4.3 (`@theme inline` sobre `var(--qx-*)`) · `@ng-icons/core` + `@ng-icons/lucide` 36 |
| Datos | `@supabase/supabase-js` 2.116.0 (`createClient<Database>`) · `idb` 8.0.3 · `qrcode` 1.5.4 |
| Calidad | angular-eslint 22.5.0 (+ plantillas y a11y) · `@playwright/test` 1.63.0 + `@axe-core/playwright` 4.13.0 |
| Herramientas | `sharp` 0.34 (íconos PNG y fotos sintéticas de e2e) |

Prohibido: PrimeNG y `@primeuix/themes` (licencia comercial PrimeUI en sus versiones 20–22), Nx, Module Federation,
`lucide-angular`, `service_role`, `http://` en `src/`, colores hex fuera de `src/styles/tokens.css` (excepción: `theme-color` de
`index.html` y `manifest.webmanifest`).

## Comandos

Desde la raíz del monorepo, con Node 22 en el PATH. Nunca `pnpm env` (es un comando propio de pnpm).

| comando | qué hace |
|---|---|
| `pnpm install` | instala el workspace; el `postinstall` de `web` genera `src/environments/environment*.ts` |
| `pnpm --filter web start` | guarda de Node → entorno → `ng serve` en `http://localhost:4200` |
| `pnpm --filter web lint` | guarda de Node → `eslint .` (TypeScript, plantillas y accesibilidad) |
| `pnpm --filter web check` | guarda → entorno → `node --test scripts/scripts.test.mjs scripts/cabeceras-hosting.test.mjs` → auditoría de contraste → `ng build --configuration=production` → `tsc -p tsconfig.app.json --noEmit` |
| `pnpm --filter web test` | guarda → entorno → `ng test` (Vitest, jsdom, `maxWorkers: '25%'`) |
| `pnpm --filter web build` | guarda → entorno → `ng build` (producción) → `apps/web/dist/web/browser` |
| `pnpm --filter web e2e` | guarda → `playwright test` (levanta `ng serve` en 4200 o reutiliza uno fuera de CI); no pasa `--workers` a Playwright: ver «Pruebas» |
| `pnpm --filter web e2e:produccion` | tras `build`: guarda → `playwright test` solo con `e2e/produccion.spec.ts` contra `dist/web/browser` servido por `scripts/servir-dist.mjs` (127.0.0.1:4321, cabeceras de hosting); rutas públicas sin sesión |
| `pnpm --filter web contraste` | mide 38 pares WCAG de `tokens.css` en claro y oscuro |
| `pnpm --filter web iconos` | regenera `public/icons/*.png` desde `isologo.svg` con los colores de `packages/contracts/design/quipux-tokens.json` |
| `pnpm --filter web entorno` | solo regenera `src/environments/environment*.ts` |
| `pnpm --filter web requerir-node` | solo comprueba la versión de Node |
| `pnpm contracts:ts [esquema\|--todos]` | (raíz) genera tipos TS de JSON Schema en `packages/contracts/generated/ts/` |

Primera vez con e2e: `pnpm --filter web exec playwright install chromium`.

Gates antes de entregar: `lint`, `check`, `test`, `build` y `e2e:produccion` en verde; `grep -RIn "service_role" apps/web/src` y
`grep -RIn "http://" apps/web/src | grep -v "localhost\|127.0.0.1"` vacíos; `pnpm verify` en la raíz. Un solo agente compila
a la vez en `apps/web`.

## Variables de entorno

Todas son **públicas** (viajan al navegador). Plantilla: [`.env.example`](.env.example); copia local: `apps/web/.env` (ignorado).
`scripts/generar-environment.mjs` las lee de `apps/web/.env` y después del entorno del proceso (CI: secrets con los mismos nombres).

| variable | valor | uso |
|---|---|---|
| `PUBLIC_SUPABASE_URL` | `https://<ref>.supabase.co` o vacío | vacío = la app arranca sin datos (`SupabaseService.configurado = false`) |
| `PUBLIC_SUPABASE_ANON_KEY` | clave anon/publishable | la RLS es la barrera real |
| `PUBLIC_INGESTA_ADAPTADOR` | `rpc` (por defecto) o `api` | `rpc`: `crear_reporte()` por PostgREST; `api`: `POST /v1/reportes` |
| `PUBLIC_API_URL` | vacío o URL de `services/api` | con `api`: obligatoria, `https://` (o `http://localhost` / `http://127.0.0.1` en desarrollo) y su origen en `connect-src` de `src/index.html`; con `rpc`: opcional y, si se define, `https://` |
| `PUBLIC_POLLING_MS` | entero ≥ 1000 (por defecto 30000) | sondeo de respaldo de Realtime y de la bandeja |

La guarda termina con exit 1 si una variable `PUBLIC_*` tiene nombre de secreto, si `PUBLIC_SUPABASE_URL` no es `https://`,
si la clave parece `service_role`, si el adaptador no es `rpc`/`api`, si el sondeo es inválido o si `PUBLIC_API_URL` incumple la
regla de la tabla; cuando falta su origen en `connect-src`, el mensaje indica el origen que hay que añadir. Los archivos generados no se editan ni se versionan;
`environment.tipo.ts` versiona su forma.

## Estructura

```text
apps/web/
  angular.json · package.json · tsconfig*.json · eslint.config.js · ngsw-config.json · playwright.config.ts · vitest-base.config.ts · .postcssrc.json
  scripts/        requerir-node · generar-environment · auditar-contraste · generar-iconos · servir-dist · cabeceras-hosting · *.test.mjs
  public/         icons/ (isologo provisional + PNG generados) · robots.txt
  e2e/            inicio · fundamentos · infracciones · sesion-anonima · captura · seguimiento · acceso · backoffice · expediente · verificacion · produccion
  src/
    index.html            lang es-CO, CSP, fuentes, manifest, theme-color
    manifest.webmanifest  diseno-marca §6.3
    styles.css            tokens + Tailwind 4 (@theme inline) + reglas base y utilidades qx-*
    styles/tokens.css     diseno-marca §3.1 y §12 (única ubicación de hex)
    environments/         environment.tipo.ts (versionado) + environment*.ts (generados)
    app/
      app.config.ts · app.routes.ts · app.component.ts · inicio/
      compartido/         clientes · guards · tema · ui
      funcionalidades/    acceso · captura · seguimiento · infracciones · backoffice · verificacion
```

Cada carpeta de `compartido/` y `funcionalidades/` tiene su README con piezas, reglas y `data-testid`. Tipos de la base: alias
`@contratos/*` → `packages/contracts/*` (`import type { Database } from '@contratos/generated/database.types'`).

## Pruebas

| nivel | archivos | notas |
|---|---|---|
| Scripts | `scripts/scripts.test.mjs`, `scripts/cabeceras-hosting.test.mjs` | contraste, guarda de Node y cabeceras de hosting; corren en `check` |
| Unitarias | `src/**/*.spec.ts` | lógica pura y componentes; Vitest con jsdom |
| e2e | `e2e/*.spec.ts` | proyectos `escritorio` (Desktop Chrome) y `movil` (Pixel 7), `es-CO`, `America/Bogota`, axe en claro y oscuro; `produccion.spec.ts` solo con `e2e:produccion` |

Cifras vigentes (árbol final, Node 22.23.2): `node --test` 12 pruebas; Vitest 49 archivos y 367 pruebas (líneas 69,97 % sobre 102
archivos de `src/app`, módulos puros 99,60 %); build inicial de 558,81 kB; `e2e:produccion` 6 pruebas aprobadas; Playwright 128 pruebas
en 10 archivos: 114 aprobadas, 14 omitidas declaradas y 0 fallidas. Veredicto de `sdd-verify`: PASS WITH WARNINGS.

Cómo correr e2e contra `qtpillo-development`:

1. `apps/web/.env` con la URL y la clave anon del proyecto.
2. `.env.web-e2e.local` en la raíz del monorepo (ignorado) con las credenciales de `admin@qtpillo.dev`, `validador@qtpillo.dev` y
   `ciudadano@qtpillo.dev`; los specs lo leen dentro del proceso y nunca imprimen su contenido. Sin él, esos specs se omiten.
3. Desde `apps/web`, con Node 22 en el PATH y pocos workers:

   ```bash
   cd apps/web
   node scripts/requerir-node.mjs
   node node_modules/@playwright/test/cli.js test --workers=2 --reporter=list
   ```

   Máximo **3 corridas por hora**: Supabase limita los inicios de sesión a 30 por hora por IP.

Memoria y workers: Playwright usa por defecto la mitad de los núcleos lógicos y, con la suite completa, Chromium puede agotar la
memoria (`Target crashed`). Limita `--workers` y, si hace falta, corre por grupos pasando los archivos: `inicio`, `infracciones`,
`fundamentos` y `verificacion` con 2 workers; `acceso`, `backoffice`, `expediente`, `seguimiento` y `sesion-anonima` con 2; `captura`
con 1. `pnpm --filter web e2e -- --workers=N` no pasa la opción a Playwright.

Omisiones declaradas: acceso y backoffice solo en escritorio; captura solo en móvil con Chromium (cámara falsa; cada corrida crea
reportes «e2e sintético» en el remoto; su caso de axe por paso aborta la subida y no escribe); el expediente real de `backoffice.spec.ts` se omite si el remoto no tiene
expedientes en revisión y lo cubre `expediente.spec.ts` con fixtures interceptados y una sesión de validador inyectada (solo escritorio, sin iniciar sesión).
`sesion-anonima.spec.ts` solo en móvil. La verificación pública, la portada y los fundamentos corren en los dos proyectos.
CI (`.github/workflows/base.yml`, job `web`) ejecuta `lint`, `check`, `test`, `build` y `e2e:produccion`; la suite e2e no corre en CI porque depende del
proyecto remoto, de credenciales y de la cuota.

## Reglas

- Solo la clave anon/publishable; la RLS es la barrera real y el front solo oculta (`rolGuard`).
- El rol viene de `perfiles.rol`, nunca de los claims. La sesión anónima se crea solo cuando una pantalla la pide.
- El ciudadano nunca ve score, señales ni payload de custodia; `descartado` se presenta neutro («No verificable»).
- El original nunca se pide desde el front; las placas se enmascaran fuera del backoffice.
- Decidir es un INSERT en `decisiones`; nunca un UPDATE de `reportes.estado`.
- Ningún color hex fuera de `tokens.css`; íconos Lucide 1,5; objetivos de 44 px; foco `--qx-focus-ring`; 16 px mínimo; `lang="es-CO"`.
- Nada de `http://` ni terceros fuera de la CSP (`self`, `*.supabase.co`, Google Fonts).

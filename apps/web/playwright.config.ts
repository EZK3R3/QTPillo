import { defineConfig, devices, type PlaywrightTestConfig } from '@playwright/test';

/**
 * e2e de apps/web. Levanta ng serve en el puerto 4200 (u otro con `QX_E2E_PUERTO`) salvo que ya haya un servidor
 * escuchando ahí: primero exige Node
 * ^22.22.3 (scripts/requerir-node.mjs) y genera el environment; ng se invoca con el mismo `node` del PATH
 * que ejecuta Playwright, sin pasar por el shim de pnpm. En CI (`CI=1`) no reutiliza servidores ajenos.
 * Los proyectos cubren escritorio (backoffice) y móvil (PWA ciudadana).
 *
 * Gate de producción (`pnpm --filter web e2e:produccion`, o `QX_E2E_PRODUCCION=1`): solo
 * `e2e/produccion.spec.ts`, `e2e/pwa.spec.ts` (PWA instalable, sin sesión), `e2e/asistente.spec.ts` (asistente con la
 * API, Supabase y Realtime interceptados; necesita un build con `PUBLIC_API_URL`) y `e2e/lector-voz.spec.ts` (lectura
 * en voz alta con dobles de la Web Speech API y la voz de QTPillo interceptada), contra `dist/web/browser` servido
 * por `scripts/servir-dist.mjs` en 4321 con las cabeceras de hosting; no levanta `ng serve`. El resto de la suite
 * nunca corre esos specs.
 */
const produccion =
  process.env['npm_lifecycle_event'] === 'e2e:produccion' ||
  process.env['QX_E2E_PRODUCCION'] === '1';

/**
 * Puerto de `ng serve` para la suite de desarrollo. `QX_E2E_PUERTO` permite correr contra otro puerto cuando
 * el 4200 está ocupado por un servidor ajeno; con un servidor ya escuchando ahí, Playwright lo reutiliza
 * (fuera de CI) en vez de levantar otro.
 */
const PUERTO_SERVE = Number.parseInt(process.env['QX_E2E_PUERTO'] ?? '4200', 10);
const URL_SERVE = `http://localhost:${PUERTO_SERVE}`;

const SPECS_PRODUCCION = ['produccion.spec.ts', 'pwa.spec.ts', 'asistente.spec.ts', 'lector-voz.spec.ts'];

const gateProduccion: Pick<PlaywrightTestConfig, 'projects' | 'webServer'> & {
  testMatch: string[];
  baseURL: string;
} = {
  testMatch: SPECS_PRODUCCION,
  baseURL: 'http://127.0.0.1:4321',
  projects: [
    { name: 'produccion-escritorio', use: { ...devices['Desktop Chrome'] } },
    { name: 'produccion-movil', use: { ...devices['Pixel 7'] } },
  ],
  webServer: {
    command: 'node scripts/servir-dist.mjs --puerto 4321',
    url: 'http://127.0.0.1:4321',
    reuseExistingServer: false,
    timeout: 30_000,
  },
};

export default defineConfig({
  testDir: './e2e',
  ...(produccion ? { testMatch: gateProduccion.testMatch } : { testIgnore: SPECS_PRODUCCION }),
  fullyParallel: true,
  forbidOnly: !!process.env['CI'],
  retries: process.env['CI'] ? 2 : 0,
  reporter: process.env['CI'] ? [['list'], ['html', { open: 'never' }]] : 'list',
  use: {
    baseURL: produccion ? gateProduccion.baseURL : URL_SERVE,
    locale: 'es-CO',
    timezoneId: 'America/Bogota',
    trace: 'on-first-retry',
  },
  projects: produccion
    ? gateProduccion.projects
    : [
        { name: 'escritorio', use: { ...devices['Desktop Chrome'] } },
        { name: 'movil', use: { ...devices['Pixel 7'] } },
      ],
  webServer: produccion
    ? gateProduccion.webServer
    : {
        command:
          `node scripts/requerir-node.mjs && node scripts/generar-environment.mjs && node node_modules/@angular/cli/bin/ng.js serve --port ${PUERTO_SERVE}`,
        url: URL_SERVE,
        reuseExistingServer: !process.env['CI'],
        timeout: 180_000,
      },
});

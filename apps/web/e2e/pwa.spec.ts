import AxeBuilder from '@axe-core/playwright';
import { expect as expectBase, test, type Page } from '@playwright/test';

import { VERSION_POLITICA_PRIVACIDAD } from '../src/app/compartido/privacidad/privacidad.logica';
import { SUPERFICIE } from './fixtures/superficie';
import { emularEsquema } from './fixtures/esquema';

/**
 * PWA instalable, grupo A sin sesión (S2–S5, S9 de reto1-pwa-instalable). Corre en el gate de producción
 * (`pnpm --filter web e2e:produccion`) contra `dist/web/browser` servido por `scripts/servir-dist.mjs`: no consume
 * inicios de sesión ni cuota del remoto. `beforeinstallprompt` no se puede provocar en headless, así que se emite un
 * evento sintético con `prompt()` y `userChoice` que cuentan sus llamadas; iOS se emula con el UA de Safari 17.5 y la
 * app instalada sustituyendo `matchMedia('(display-mode: standalone)')` o `navigator.standalone` antes de cargar.
 * El service worker queda bloqueado: el aviso de instalación no depende de él.
 */

const expect = expectBase.configure({ timeout: 15_000 });
const CLAVE = 'qtpillo.pwa.instalacion';
/** Decisión sobre la medición anónima: la única clave que escribe decidir en la franja de privacidad. */
const CLAVE_PRIVACIDAD = 'qtpillo.privacidad';
const DIA_MS = 24 * 60 * 60 * 1000;
const UA_IOS =
  'Mozilla/5.0 (iPhone; CPU iPhone OS 17_5 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/17.5 Mobile/15E148 Safari/604.1';
/** Único host externo permitido: el proyecto Supabase (las fuentes salen del propio origen, D3). */
const HOSTS_PERMITIDOS = /(^|\.)supabase\.co$/;
const IMPACTOS_SERIOS = new Set(['serious', 'critical']);

test.use({ serviceWorkers: 'block', colorScheme: 'light' });
// DA-54: el backoffice no ofrece instalar la PWA ciudadana (sin aviso de instalación).
test.skip(SUPERFICIE === 'backoffice', 'La superficie backoffice no ofrece instalar la PWA ciudadana');

/** Hosts externos a loopback que la página pidió; al final no puede haber ninguno fuera de los ya permitidos (S9). */
function vigilarHosts(page: Page): Set<string> {
  const hosts = new Set<string>();
  page.on('request', (r) => {
    const host = new URL(r.url()).hostname;
    if (!/^(localhost|127\.0\.0\.1)$/.test(host)) hosts.add(host);
  });
  return hosts;
}

const hostsNuevos = (hosts: Set<string>) => [...hosts].filter((h) => !HOSTS_PERMITIDOS.test(h));

/**
 * Emite un `beforeinstallprompt` sintético como el de Chromium. Devuelve si la app llamó `preventDefault()`.
 * `window.__qxPrompts` cuenta las llamadas a `prompt()`.
 */
async function emitirBeforeInstallPrompt(page: Page, resultado: 'accepted' | 'dismissed' = 'dismissed'): Promise<boolean> {
  return page.evaluate((outcome) => {
    const w = window as unknown as { __qxPrompts: number };
    w.__qxPrompts = 0;
    const e = new Event('beforeinstallprompt', { cancelable: true }) as Event & {
      prompt: () => Promise<void>;
      userChoice: Promise<{ outcome: string; platform: string }>;
    };
    e.prompt = () => {
      w.__qxPrompts += 1;
      return Promise.resolve();
    };
    e.userChoice = Promise.resolve({ outcome, platform: 'web' });
    window.dispatchEvent(e);
    return e.defaultPrevented;
  }, resultado);
}

const prompts = (page: Page) => page.evaluate(() => (window as unknown as { __qxPrompts?: number }).__qxPrompts ?? 0);

/** Primera interacción real: un `pointerdown` del ratón sobre el margen de `<main>`, sin pulsar ningún control. */
async function interactuar(page: Page): Promise<void> {
  const caja = await page.locator('main').boundingBox();
  if (!caja) throw new Error('<main> sin caja');
  await page.mouse.click(caja.x + 2, caja.y + 2);
}

/** Espera medio segundo y comprueba que no se pintó ningún aviso de la PWA. */
async function sinAvisos(page: Page): Promise<void> {
  await page.waitForTimeout(500);
  await expect(page.getByTestId('avisos-pwa')).toHaveCount(0);
  await expect(page.getByTestId('aviso-instalacion')).toHaveCount(0);
  await expect(page.getByTestId('hoja-instalacion-ios')).toHaveCount(0);
}

async function claves(page: Page): Promise<string[]> {
  return page.evaluate(() => Object.keys(localStorage).sort());
}

async function axeClaroYOscuro(page: Page): Promise<void> {
  for (const esquema of ['light', 'dark'] as const) {
    await emularEsquema(page, esquema);
    const r = await new AxeBuilder({ page }).withTags(['wcag2a', 'wcag2aa', 'wcag21aa']).analyze();
    const serias = r.violations
      .filter((v) => IMPACTOS_SERIOS.has(v.impact ?? ''))
      .map((v) => `${v.id}: ${v.nodes.map((n) => n.target.join(' ')).join(' | ')}`);
    expect(serias, `axe en ${esquema}`).toEqual([]);
  }
  await emularEsquema(page, 'light');
}

async function abrirPortada(page: Page): Promise<void> {
  await page.goto('/', { waitUntil: 'load' });
  await expect(page.getByTestId('pantalla-inicio')).toBeVisible();
}

test.describe('Chromium: aviso diferido con beforeinstallprompt (S2)', () => {
  test('el evento se guarda con preventDefault; el banner espera al primer pointerdown; «Instalar» llama prompt() una vez y lo retira; axe claro/oscuro', async ({ page }) => {
    const hosts = vigilarHosts(page);
    await abrirPortada(page);
    const antes = await claves(page);

    expect(await emitirBeforeInstallPrompt(page), 'preventDefault() llamado').toBe(true);
    await sinAvisos(page);

    await interactuar(page);
    const aviso = page.getByTestId('aviso-instalacion');
    await expect(aviso).toBeVisible();
    await expect(aviso).toHaveAttribute('data-plataforma', 'chromium');
    await expect(page.getByTestId('avisos-pwa')).toBeVisible();
    await expect(page.getByTestId('btn-instalar-ios')).toHaveCount(0);
    await axeClaroYOscuro(page);

    await page.getByTestId('btn-instalar').click();
    await expect(aviso).toHaveCount(0);
    expect(await prompts(page)).toBe(1);
    await expect(page.locator('#contenido')).toBeFocused();
    // Instalar no escribe nada: el almacenamiento solo cambia con «Ahora no».
    expect(await claves(page)).toEqual(antes);
    expect(hostsNuevos(hosts)).toEqual([]);
  });

  test('la segunda navegación (teclado, sin pointerdown) también cuenta como interacción', async ({ page }) => {
    await abrirPortada(page);
    expect(await emitirBeforeInstallPrompt(page, 'accepted')).toBe(true);
    await sinAvisos(page);

    await page.getByTestId('lnk-verificar').focus();
    await page.keyboard.press('Enter');
    await expect(page).toHaveURL(/\/verificar$/);
    await expect(page.getByTestId('aviso-instalacion')).toHaveAttribute('data-plataforma', 'chromium');

    await page.getByTestId('btn-instalar').click();
    await expect(page.getByTestId('aviso-instalacion')).toHaveCount(0);
    expect(await prompts(page)).toBe(1);
  });

  test('el evento que llega durante el arranque lo captura main.ts y el traspaso lo entrega al servicio (DA-45)', async ({ page }) => {
    // El caso que `capturar-instalacion.ts` existe para cubrir: Chromium emite `beforeinstallprompt` mientras la
    // app arranca, antes de que Angular exista. Un `dispatchEvent` literal en `document-start` no serviría —el
    // bundle todavía no se ha ejecutado y no hay escucha de nadie, ni con la corrección ni sin ella—, así que el
    // guion se INSTALA en `document-start` y engancha `window.addEventListener` para emitir el evento en cuanto
    // el bundle registra el PRIMER escucha de este tipo.
    //
    // Discrimina la corrección por el número de registros: con `capturarInstalacionTemprana(globalThis.window)`
    // como primera instrucción de `main.ts` hay DOS (el temprano, que recibe este evento, y el de
    // `InstalacionPwaService.iniciar()`, que llega después con el `provideAppInitializer`). Sin ella habría UNO
    // solo, el del servicio, y el evento real de Chromium —que llega antes de que el initializer corra— se
    // perdería con la mini-infobar del navegador.
    await page.addInitScript(() => {
      const w = window as unknown as { __qxPrompts: number; __qxPrevenido: boolean | null; __qxRegistros: number; __qxRegistrosAlEmitir: number };
      w.__qxPrompts = 0;
      w.__qxPrevenido = null;
      w.__qxRegistros = 0;
      w.__qxRegistrosAlEmitir = -1;
      const original = window.addEventListener.bind(window);
      window.addEventListener = function (tipo: string, escucha: never, opciones?: never) {
        original(tipo, escucha, opciones);
        if (tipo !== 'beforeinstallprompt') return;
        w.__qxRegistros += 1;
        if (w.__qxRegistros > 1) return;
        const e = new Event('beforeinstallprompt', { cancelable: true }) as Event & {
          prompt: () => Promise<void>;
          userChoice: Promise<{ outcome: string; platform: string }>;
        };
        e.prompt = () => {
          w.__qxPrompts += 1;
          return Promise.resolve();
        };
        e.userChoice = Promise.resolve({ outcome: 'dismissed', platform: 'web' });
        window.dispatchEvent(e);
        w.__qxPrevenido = e.defaultPrevented;
        w.__qxRegistrosAlEmitir = w.__qxRegistros;
      } as typeof window.addEventListener;
    });

    const hosts = vigilarHosts(page);
    await abrirPortada(page);

    const arranque = await page.evaluate(() => {
      const w = window as unknown as { __qxPrevenido: boolean | null; __qxRegistros: number; __qxRegistrosAlEmitir: number };
      return { prevenido: w.__qxPrevenido, registros: w.__qxRegistros, alEmitir: w.__qxRegistrosAlEmitir };
    });
    expect(arranque.alEmitir, 'el evento se emitió sobre el primer escucha registrado').toBe(1);
    expect(arranque.prevenido, 'ese primer escucha llamó preventDefault()').toBe(true);
    expect(arranque.registros, 'dos escuchas: la captura temprana de main.ts y el de InstalacionPwaService').toBe(2);

    // El evento llegó antes de que hubiera pantalla: el banner sigue esperando la primera interacción.
    await sinAvisos(page);

    await interactuar(page);
    const aviso = page.getByTestId('aviso-instalacion');
    await expect(aviso).toBeVisible();
    await expect(aviso).toHaveAttribute('data-plataforma', 'chromium');

    // El banner solo puede existir si `tomarInstalacionTemprana()` entregó el evento al servicio, y «Instalar»
    // promptea ese mismo evento: sin el traspaso no habría nada que promptear.
    await page.getByTestId('btn-instalar').click();
    await expect(aviso).toHaveCount(0);
    expect(await prompts(page)).toBe(1);
    expect(hostsNuevos(hosts)).toEqual([]);
  });

  test('sin beforeinstallprompt (navegador sin soporte) no aparece nada aunque haya interacción (S5)', async ({ page }) => {
    await abrirPortada(page);
    await interactuar(page);
    await sinAvisos(page);
  });

  test('en /reportar no se pinta ningún aviso aunque haya evento e interacción', async ({ page }) => {
    const hosts = vigilarHosts(page);
    await page.goto('/reportar', { waitUntil: 'load' });
    await expect(page.getByTestId('pantalla-reportar')).toBeAttached();
    expect(await emitirBeforeInstallPrompt(page)).toBe(true);
    await interactuar(page);
    await sinAvisos(page);
    // Tampoco la franja de privacidad: una captura no se interrumpe.
    await expect(page.getByTestId('franja-privacidad')).toHaveCount(0);
    expect(await prompts(page)).toBe(0);
    expect(hostsNuevos(hosts)).toEqual([]);
  });
});

test.describe('franja de privacidad y aviso de instalación (R2.5, DA-45)', () => {
  test('decidir en la franja escribe solo qtpillo.privacidad con la forma exacta; la franja y el aviso conviven; «Ahora no» suma solo qtpillo.pwa.instalacion', async ({ page }) => {
    const hosts = vigilarHosts(page);
    await abrirPortada(page);
    await expect(page.getByTestId('franja-privacidad')).toBeVisible();
    const antes = await claves(page);
    expect(antes, 'abrir la portada no escribe ninguna decisión').not.toContain(CLAVE_PRIVACIDAD);

    // El aviso de instalación aparece con la franja todavía en pantalla; ambos accesibles.
    await emitirBeforeInstallPrompt(page);
    await interactuar(page);
    await expect(page.getByTestId('aviso-instalacion')).toBeVisible();
    await expect(page.getByTestId('franja-privacidad')).toBeVisible();
    await axeClaroYOscuro(page);

    const inicio = Date.now();
    await page.getByTestId('btn-solo-necesario').click();
    await expect(page.getByTestId('franja-privacidad')).toHaveCount(0);
    expect(await claves(page)).toEqual([...antes, CLAVE_PRIVACIDAD].sort());
    const texto = (await page.evaluate((k) => localStorage.getItem(k), CLAVE_PRIVACIDAD)) ?? '';
    // La versión es la de la política vigente en la app (no un literal que envejece con cada versión publicada).
    const version = VERSION_POLITICA_PRIVACIDAD.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
    expect(texto).toMatch(
      new RegExp(`^\\{"esquema":1,"version_politica":"${version}","decidido_en":"\\d{4}-\\d{2}-\\d{2}T\\d{2}:\\d{2}:\\d{2}\\.\\d{3}Z","medicion":false\\}$`),
    );
    expect(Date.parse((JSON.parse(texto) as { decidido_en: string }).decidido_en)).toBeGreaterThanOrEqual(inicio - 1000);

    await page.getByTestId('btn-descartar-instalacion').click();
    await expect(page.getByTestId('aviso-instalacion')).toHaveCount(0);
    expect(await claves(page)).toEqual([...antes, CLAVE_PRIVACIDAD, CLAVE].sort());

    await page.reload({ waitUntil: 'load' });
    await expect(page.getByTestId('pantalla-inicio')).toBeVisible();
    await expect(page.getByTestId('franja-privacidad')).toHaveCount(0);
    await expect(page.getByTestId('reserva-franja')).toHaveCount(0);
    expect(hostsNuevos(hosts)).toEqual([]);
  });
});

test.describe('descarte recordado 14 días (S3)', () => {
  test('«Ahora no» guarda solo { descartado_en } y el aviso no vuelve tras recargar', async ({ page }) => {
    const hosts = vigilarHosts(page);
    await abrirPortada(page);
    const antes = await claves(page);
    await emitirBeforeInstallPrompt(page);
    await interactuar(page);
    await expect(page.getByTestId('aviso-instalacion')).toBeVisible();

    const inicio = Date.now();
    await page.getByTestId('btn-descartar-instalacion').click();
    await expect(page.getByTestId('aviso-instalacion')).toHaveCount(0);
    expect(await prompts(page)).toBe(0);

    expect(await claves(page)).toEqual([...antes, CLAVE].sort());
    const valor = JSON.parse((await page.evaluate((k) => localStorage.getItem(k), CLAVE)) ?? 'null') as Record<string, unknown>;
    expect(Object.keys(valor)).toEqual(['descartado_en']);
    const instante = Date.parse(String(valor['descartado_en']));
    expect(instante).toBeGreaterThanOrEqual(inicio - 1000);
    expect(instante).toBeLessThanOrEqual(Date.now() + 1000);

    await page.reload({ waitUntil: 'load' });
    await emitirBeforeInstallPrompt(page);
    await interactuar(page);
    await sinAvisos(page);
    expect(hostsNuevos(hosts)).toEqual([]);
  });

  for (const [dias, visible] of [
    [13, false],
    [15, true],
  ] as const) {
    test(`un descarte de hace ${dias} días ${visible ? 'venció: el aviso vuelve' : 'sigue vigente: no hay aviso'}`, async ({ page }) => {
      await page.addInitScript(
        ([clave, iso]) => localStorage.setItem(clave, JSON.stringify({ descartado_en: iso })),
        [CLAVE, new Date(Date.now() - dias * DIA_MS).toISOString()] as const,
      );
      await abrirPortada(page);
      await emitirBeforeInstallPrompt(page);
      await interactuar(page);
      if (visible) await expect(page.getByTestId('aviso-instalacion')).toHaveAttribute('data-plataforma', 'chromium');
      else await sinAvisos(page);
    });
  }
});

test.describe('iOS Safari: hoja con los pasos, sin prompt() (S4)', () => {
  test.use({ userAgent: UA_IOS });
  test.skip(({ isMobile }) => !isMobile, 'La hoja de iOS se prueba en el proyecto móvil');

  test('tras interactuar, «Cómo instalar» abre la hoja de tres pasos; axe claro/oscuro con la hoja abierta; «Entendido» la cierra', async ({ page }) => {
    const hosts = vigilarHosts(page);
    await abrirPortada(page);
    await sinAvisos(page);

    await interactuar(page);
    const aviso = page.getByTestId('aviso-instalacion');
    await expect(aviso).toHaveAttribute('data-plataforma', 'ios');
    await expect(page.getByTestId('btn-instalar')).toHaveCount(0);

    await page.getByTestId('btn-instalar-ios').click();
    const hoja = page.getByTestId('hoja-instalacion-ios');
    await expect(hoja).toBeVisible();
    await expect(hoja).toHaveAttribute('role', 'dialog');
    await expect(hoja.getByTestId('paso-instalacion-ios')).toHaveCount(3);
    await expect(hoja).toContainText('Compartir');
    await expect(hoja).toContainText('Añadir a pantalla de inicio');
    await axeClaroYOscuro(page);

    await page.getByTestId('btn-cerrar-hoja-ios').click();
    await expect(hoja).toHaveCount(0);
    await expect(aviso).toBeVisible();
    expect(await prompts(page)).toBe(0);
    expect(hostsNuevos(hosts)).toEqual([]);
  });
});

test.describe('ya instalada: ni banner ni hoja (S5)', () => {
  test('display-mode: standalone con beforeinstallprompt e interacción no muestra nada', async ({ page }) => {
    await page.addInitScript(() => {
      const original = window.matchMedia.bind(window);
      // `all` siempre casa: una MediaQueryList real con matches = true en lugar de la de display-mode.
      window.matchMedia = (consulta: string) => original(/display-mode:\s*standalone/.test(consulta) ? 'all' : consulta);
    });
    await abrirPortada(page);
    expect(await emitirBeforeInstallPrompt(page)).toBe(true);
    await interactuar(page);
    await sinAvisos(page);
    expect(await prompts(page)).toBe(0);
  });

  test.describe('iOS con navigator.standalone', () => {
    test.use({ userAgent: UA_IOS });
    test.skip(({ isMobile }) => !isMobile, 'iOS se prueba en el proyecto móvil');

    test('navigator.standalone = true no muestra la hoja de iOS', async ({ page }) => {
      await page.addInitScript(() => Object.defineProperty(Navigator.prototype, 'standalone', { get: () => true, configurable: true }));
      await abrirPortada(page);
      await interactuar(page);
      await sinAvisos(page);
    });
  });
});

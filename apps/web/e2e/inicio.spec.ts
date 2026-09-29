import AxeBuilder from '@axe-core/playwright';
import { expect, test, type Page } from '@playwright/test';

import {
  CLAVE_RECORDATORIO,
  CLAVE_SESION,
  CODIGO_VALIDO,
  CONFIGURADO,
  CORREO,
  MENSAJE_ACCESO_PORTADA,
  UID,
  UID_CUENTA_NUEVA,
  VOCABULARIO_MOTOR,
  historialSintetico,
  PORCENTAJE,
  interceptarPortal,
  inyectarSesion,
  pintarPie,
  violacionesClaroYOscuro,
  volcarAlmacenamiento,
  volcarDom,
} from './fixtures/portal-ciudadano';
import { emularEsquema } from './fixtures/esquema';

const IMPACTOS_SERIOS = new Set(['serious', 'critical']);

async function violacionesSerias(page: Page) {
  const resultado = await new AxeBuilder({ page }).withTags(['wcag2a', 'wcag2aa', 'wcag21aa']).analyze();
  return resultado.violations.filter((v) => IMPACTOS_SERIOS.has(v.impact ?? ''));
}

test.describe('humo: la app arranca y es accesible', () => {
  test('la portada muestra la marca, el CTA de reportar y no tiene violaciones serias', async ({ page }) => {
    const erroresConsola: string[] = [];
    page.on('console', (m) => {
      if (m.type() === 'error') erroresConsola.push(m.text());
    });
    page.on('pageerror', (e) => erroresConsola.push(e.message));

    await page.goto('/', { waitUntil: 'networkidle' });
    await expect(page).toHaveTitle(/QTPillo/);
    await expect(page.locator('html')).toHaveAttribute('lang', 'es-CO');
    await expect(page.getByTestId('marca')).toHaveAttribute('aria-label', 'QTPillo, inicio');
    await expect(page.getByTestId('btn-reportar')).toBeVisible();

    // Los errores de consola se evalúan ANTES de inyectar axe: axe-core intenta leer las hojas de
    // estilo de terceros con fetch() y eso dispara, a propósito, la CSP (connect-src) de la app.
    expect(erroresConsola).toEqual([]);
    expect(await violacionesSerias(page)).toEqual([]);
  });

  test('el conmutador de tema invierte lo que se ve en cada clic y persiste (sistema en claro)', async ({ page }) => {
    await emularEsquema(page, 'light');
    await page.goto('/');
    const conmutador = page.getByTestId('tema-toggle');
    await expect(conmutador).toHaveAttribute('data-tema', 'claro');
    await expect(conmutador).toHaveAttribute('aria-label', 'Cambiar a tema oscuro');
    await conmutador.click();
    await expect(page.locator('html')).toHaveAttribute('data-theme', 'dark');
    await expect(conmutador).toHaveAttribute('data-icono', 'lucideMoon');
    expect(await page.evaluate(() => localStorage.getItem('qtpillo.tema'))).toBe('oscuro');
    await conmutador.click();
    await expect(page.locator('html')).toHaveAttribute('data-theme', 'light');
    await expect(conmutador).toHaveAttribute('data-icono', 'lucideSun');
  });

  test('/verificar funciona sin sesión y sin violaciones serias', async ({ page }) => {
    await page.goto('/verificar');
    await expect(page.getByTestId('input-expediente')).toBeVisible();
    // Pie ciudadano: el tratamiento de datos remite a la Política y la verificación pública no muestra datos personales.
    await expect(page.getByTestId('pie-sin-datos')).toContainText('La verificación pública no muestra datos personales.');
    await expect(page.getByTestId('pie-sin-datos-politica')).toHaveAttribute('href', '/privacidad/politica');
    expect(await violacionesSerias(page)).toEqual([]);
  });

  test('/backoffice sin sesión lleva a entrar y conserva el destino', async ({ page }) => {
    await page.goto('/backoffice');
    // Con la suite en paralelo, ng serve tarda más de 5 s en servir el chunk lazy del guard: la redirección se espera hasta 15 s.
    await expect(page).toHaveURL(/\/entrar\?volver=%2Fbackoffice/, { timeout: 15_000 });
  });
});

test.describe('portada: propuesta de valor y accesos (E3)', () => {
  test('primera impresión: símbolo y marca centrados, un único CTA «Reportar» visible sin desplazarse y los accesos directos', async ({ page }) => {
    await page.goto('/');
    const principal = page.getByTestId('pantalla-inicio');
    const heroe = principal.getByTestId('heroe');
    await expect(heroe.getByTestId('simbolo-vivo')).toHaveAttribute('aria-hidden', 'true');
    await expect(heroe.getByRole('img', { name: 'QTPillo' })).toBeVisible();
    await expect(heroe.getByRole('heading', { level: 1 })).toHaveText('¿Viste una infracción? Repórtala.');
    await expect(principal.getByTestId('btn-reportar')).toHaveText(/Reportar/);
    await expect(principal.getByTestId('btn-reportar')).toHaveCount(1);
    await expect(principal.getByTestId('btn-reportar')).toBeInViewport();
    await expect(heroe.getByTestId('lnk-infracciones')).toHaveAttribute('href', '/infracciones');
    await expect(heroe.getByTestId('nav-mi-cuenta')).toHaveAttribute('href', '/mi-cuenta');
    await expect(heroe.getByTestId('nav-mi-cuenta')).toHaveText('Iniciar sesión');
    // Fuera del panel de acceso (diferido `on idle`, con sus propios controles), el único botón es «Reportar».
    await expect(principal.getByTestId('panel-acceso')).toHaveAttribute('data-estado', 'sin_sesion');
    const botones = await principal
      .locator('button')
      .evaluateAll((bs) => bs.filter((b) => !b.closest('qx-panel-acceso')).map((b) => b.getAttribute('data-testid')));
    expect(botones).toEqual(['btn-reportar']);
    await expect(page.getByTestId('lnk-verificar')).toHaveAttribute('href', '/verificar');
    await expect(page.getByTestId('lnk-mis-reportes')).toHaveAttribute('href', '/mis-reportes');
    await expect(page.getByTestId('lnk-pico-y-placa-hoy')).toHaveAttribute('href', '/infracciones/pico-y-placa');

    await expect(page.getByTestId('como-funciona').locator('li.paso')).toHaveCount(4);
    await expect(page.getByTestId('garantias').locator('li')).toHaveCount(4);
    await expect(page.getByTestId('lnk-pico-y-placa-inicio')).toHaveAttribute('href', '/infracciones/pico-y-placa');
    // Las cifras del piloto viven en el backoffice, no en la portada.
    await expect(page.getByTestId('cifras-portada')).toHaveCount(0);
  });

  test('el CTA lleva a /reportar y la consulta rápida al simulador de pico y placa', async ({ page }) => {
    await page.goto('/');
    await page.getByTestId('btn-reportar').press('Enter');
    await expect(page).toHaveURL(/\/reportar$/);

    await page.goto('/');
    await page.getByTestId('lnk-pico-y-placa-inicio').press('Enter');
    await expect(page).toHaveURL(/\/infracciones\/pico-y-placa$/);
    await expect(page.getByTestId('input-placa')).toBeVisible();
  });

  test('el texto visible de la portada, con la franja de privacidad y el pie institucional, no usa jerga técnica, vocabulario del motor ni porcentajes', async ({ page }) => {
    const JERGA = ['hash', 'SHA', 'RLS', 'JWT', 'score', 'PixelGuard', 'pgTAP', 'Supabase', 'API', 'uuid', 'umbral'];
    await page.goto('/', { waitUntil: 'networkidle' });
    await expect(page.getByTestId('pantalla-inicio')).toBeVisible();
    await expect(page.getByTestId('como-funciona').locator('li.paso')).toHaveCount(4);
    await expect(page.getByTestId('franja-privacidad')).toBeVisible();
    // El pie institucional se pinta al entrar en pantalla: se lleva a la vista para medir también su texto.
    await pintarPie(page);
    const texto = await page.locator('body').innerText();
    expect(texto).toContain('Síguenos en las redes de Quipux');
    expect(texto).not.toMatch(/datos de demostración|cuentas de demostración/i);
    expect(texto.length).toBeGreaterThan(200);
    // Palabra completa y sin distinguir mayúsculas: «SHA-256» o «API» cuentan; «rápida» no contiene «api».
    const encontradas = JERGA.filter((termino) => new RegExp(`(?<![\\p{L}\\p{N}])${termino}(?![\\p{L}\\p{N}])`, 'iu').test(texto));
    expect(encontradas).toEqual([]);
    const dom = await volcarDom(page);
    expect(dom).not.toMatch(VOCABULARIO_MOTOR);
    expect(dom, 'ningún porcentaje en la portada ni en su pie').not.toMatch(PORCENTAJE);
  });

  test('con «Movimiento reducido» de QTPillo (sin la preferencia del sistema), las secciones no se desplazan con el scroll', async ({ page }) => {
    await page.goto('/');
    await expect(page.getByTestId('como-funciona')).toBeAttached();
    const antes = await page.locator('.revelar').evaluateAll((els) => els.map((el) => getComputedStyle(el).animationName));
    expect(antes.every((n) => n === 'revelar' || n === 'none')).toBe(true);
    await page.evaluate(() => document.documentElement.setAttribute('data-movimiento', 'reducido'));
    const despues = await page.locator('.revelar').evaluateAll((els) => els.map((el) => getComputedStyle(el).animationName));
    expect(new Set(despues)).toEqual(new Set(['none']));
  });

  test.describe('con movimiento reducido', () => {
    test.use({ reducedMotion: 'reduce' });

    test('el símbolo del héroe y el CTA no animan: el símbolo queda completo desde el inicio', async ({ page }) => {
      await page.goto('/');
      const simbolo = page.getByTestId('simbolo-vivo');
      await expect(simbolo).toBeVisible();
      const animaciones = await simbolo.locator('path, g').evaluateAll((els) => els.map((el) => getComputedStyle(el).animationName));
      expect(new Set(animaciones)).toEqual(new Set(['none']));
      const offsets = await simbolo.locator('path.trazo').evaluateAll((els) => els.map((el) => getComputedStyle(el).strokeDashoffset));
      expect(offsets.every((o) => o === '0' || o === '0px')).toBe(true);
      expect(await page.getByTestId('btn-reportar').evaluate((el) => getComputedStyle(el).animationName)).toBe('none');
    });
  });
});

/**
 * Portada hub del ciudadano (reto1-portal-ciudadano S1–S4, S9, S11) con sesión sintética inyectada y Auth/PostgREST
 * interceptados (fixtures/portal-ciudadano.ts): ningún inicio de sesión real ni correo enviado.
 */
test.describe('portada hub: panel de acceso por estado (S1–S4, S11)', () => {
  test.skip(() => !CONFIGURADO, 'Falta apps/web/.env (la clave de la sesión sale de PUBLIC_SUPABASE_URL)');

  test('S1 sin sesión: panel sin_sesion, CTA y 4 accesos; ninguna petición a /auth/v1/* ni a v_mis_reportes hasta enviar; axe claro/oscuro', async ({ page }) => {
    const registro = await interceptarPortal(page, { perfil: null });
    await page.goto('/', { waitUntil: 'networkidle' });
    const panel = page.getByTestId('panel-acceso');
    await expect(panel).toHaveAttribute('data-estado', 'sin_sesion');
    await expect(panel.getByTestId('input-correo-portada')).toBeVisible();
    await expect(panel.getByTestId('btn-enviar-acceso')).toHaveText(/Enviarme el enlace o código/);
    await expect(page.getByTestId('btn-reportar')).toBeVisible();
    for (const [testid, href] of [
      ['lnk-mis-reportes', '/mis-reportes'],
      ['lnk-pico-y-placa-hoy', '/infracciones/pico-y-placa'],
      ['lnk-infracciones', '/infracciones'],
      ['lnk-verificar', '/verificar'],
    ] as const) {
      await expect(page.getByTestId('pantalla-inicio').getByTestId(testid)).toHaveAttribute('href', href);
    }
    await expect(page.getByTestId('recordatorio-pico-placa')).toHaveCount(0);

    expect(registro.auth, 'peticiones a Auth al abrir la portada').toEqual([]);
    expect(registro.misReportes).toEqual([]);
    expect(registro.catalogoPicoPlaca, 'sin recordatorio no se pide el catálogo de pico y placa (S9)').toEqual([]);
    expect(await page.evaluate((k) => localStorage.getItem(k), CLAVE_SESION)).toBeNull();
    expect(await volcarDom(page)).not.toMatch(VOCABULARIO_MOTOR);
    expect(await violacionesClaroYOscuro(page)).toEqual([]);
  });

  test('S2 entrar o crear cuenta: un solo POST /otp con create_user y redirect a /mi-cuenta, mensaje neutro, código correcto → sesión y /mis-reportes', async ({ page }) => {
    const registro = await interceptarPortal(page, { perfil: null, filas: [] });
    await page.goto('/');
    const panel = page.getByTestId('panel-acceso');
    await expect(panel).toHaveAttribute('data-estado', 'sin_sesion');

    // Correo inválido: se valida en el cliente y Auth no se toca.
    await panel.getByTestId('input-correo-portada').fill('no-es-un-correo');
    await panel.getByTestId('btn-enviar-acceso').click();
    await expect(panel.getByTestId('error-acceso-portada')).toContainText('ACC-DATOS');
    expect(registro.auth).toEqual([]);

    await panel.getByTestId('input-correo-portada').fill(CORREO);
    await panel.getByTestId('btn-enviar-acceso').click();
    await expect(panel.getByTestId('aviso-acceso-enviado')).toContainText(MENSAJE_ACCESO_PORTADA);
    await expect(panel.getByTestId('form-codigo-cuenta')).toHaveAttribute('data-tipo', 'email');
    expect(registro.auth.filter((a) => a.startsWith('POST'))).toEqual(['POST /auth/v1/otp']);
    expect(registro.otp[0]).toMatchObject({ email: CORREO, create_user: true });
    expect(registro.otp[0]?.gotrue_meta_security?.captcha_token, 'sin CAPTCHA activo no se envía token').toBeUndefined();
    const origen = new URL(page.url()).origin;
    expect(new URL(registro.otpUrls[0] ?? '').searchParams.get('redirect_to')).toBe(`${origen}/mi-cuenta`);
    expect(await volcarDom(page)).not.toMatch(VOCABULARIO_MOTOR);
    expect(await violacionesSerias(page)).toEqual([]);

    await panel.getByTestId('input-codigo-cuenta').fill(CODIGO_VALIDO);
    await panel.getByTestId('btn-verificar-codigo').click();
    await expect(page).toHaveURL(/\/mis-reportes$/, { timeout: 15_000 });
    const guardada = await page.evaluate((k) => localStorage.getItem(k), CLAVE_SESION);
    expect((JSON.parse(guardada ?? '{}') as { user?: { id?: string; is_anonymous?: boolean } }).user).toMatchObject({ id: UID_CUENTA_NUEVA, is_anonymous: false });
    expect(registro.verify).toEqual([expect.objectContaining({ email: CORREO, token: CODIGO_VALIDO, type: 'email' })]);
    expect(registro.auth.filter((a) => a === 'POST /auth/v1/signup'), 'ningún alta anónima').toEqual([]);
  });

  test('S2 mensaje neutro único: un límite de Auth (429) muestra el mismo texto y el mismo formulario', async ({ page }) => {
    await interceptarPortal(page, { perfil: null, otpEstado: 429 });
    await page.goto('/');
    const panel = page.getByTestId('panel-acceso');
    await panel.getByTestId('input-correo-portada').fill('otra.persona@example.com');
    await panel.getByTestId('btn-enviar-acceso').click();
    await expect(panel.getByTestId('aviso-acceso-enviado')).toHaveText(MENSAJE_ACCESO_PORTADA);
    await expect(panel.getByTestId('form-codigo-cuenta')).toBeVisible();
    await expect(panel).not.toContainText(/existe|registrad|límite|limite|rate/i);
  });

  test('S3 sesión anónima: conteo de v_mis_reportes con HEAD, vincular correo en el panel, sin crear otra sesión; axe claro/oscuro', async ({ page }) => {
    const registro = await interceptarPortal(page, { perfil: 'anonima', filas: historialSintetico() });
    await inyectarSesion(page, 'anonima');
    await page.goto('/');
    const panel = page.getByTestId('panel-acceso');
    await expect(panel).toHaveAttribute('data-estado', 'anonima');
    await expect(panel.getByTestId('resumen-portada')).toHaveAttribute('data-total', '7');
    await expect(panel.getByTestId('resumen-portada')).toHaveText('Tienes 7 reportes ligados a este teléfono.');
    await expect(panel.getByTestId('vincular-correo')).toBeVisible();
    await expect(panel.getByTestId('lnk-historial-portada')).toHaveAttribute('href', '/mis-reportes');
    expect(registro.misReportes).toEqual(['HEAD select=reporte_id']);
    expect(registro.auth.filter((a) => a.startsWith('POST'))).toEqual([]);
    expect((JSON.parse((await page.evaluate((k) => localStorage.getItem(k), CLAVE_SESION)) ?? '{}') as { user?: { id?: string } }).user?.id).toBe(UID.anonima);
    await expect(page.getByTestId('btn-ir-backoffice')).toHaveCount(0);
    expect(await volcarDom(page)).not.toMatch(VOCABULARIO_MOTOR);
    expect(await violacionesClaroYOscuro(page)).toEqual([]);
  });

  test('S4 con correo (ciudadano): saludo enmascarado, resumen total y en revisión, «Mi cuenta», sin «Ir al backoffice»; axe claro/oscuro', async ({ page }) => {
    const registro = await interceptarPortal(page, { perfil: 'con_correo', filas: historialSintetico() });
    await inyectarSesion(page, 'con_correo');
    await page.goto('/');
    const panel = page.getByTestId('panel-acceso');
    await expect(panel).toHaveAttribute('data-estado', 'con_correo');
    await expect(panel.getByTestId('saludo-portada')).toContainText('c***o@example.com');
    await expect(panel).not.toContainText('con_correo.sintetico');
    const resumen = panel.getByTestId('resumen-portada');
    await expect(resumen).toHaveAttribute('data-total', '7');
    await expect(resumen).toHaveAttribute('data-en-revision', '3');
    await expect(resumen).toHaveText('7 reportes · 3 en revisión');
    await expect(panel.getByTestId('lnk-cuenta-portada')).toHaveAttribute('href', '/mi-cuenta');
    expect(registro.misReportes).toEqual(['GET select=estado']);
    await expect(page.getByTestId('btn-ir-backoffice')).toHaveCount(0);
    expect(await volcarDom(page)).not.toMatch(VOCABULARIO_MOTOR);
    expect(await violacionesClaroYOscuro(page)).toEqual([]);
  });

  test('S4 personal (validador): estado personal con «Ir al backoffice» en el panel y en la cabecera; axe claro/oscuro', async ({ page }) => {
    await interceptarPortal(page, { perfil: 'validador', filas: [] });
    await inyectarSesion(page, 'validador');
    await page.goto('/');
    const panel = page.getByTestId('panel-acceso');
    await expect(panel).toHaveAttribute('data-estado', 'personal');
    await expect(panel.getByTestId('btn-ir-backoffice')).toBeVisible();
    await expect(panel.getByTestId('btn-ir-backoffice')).toHaveAttribute('data-externo', 'false');
    await expect(page.locator('header').getByTestId('btn-ir-backoffice')).toHaveCount(1);
    await expect(panel.getByTestId('resumen-portada')).toHaveAttribute('data-total', '0');
    expect(await violacionesClaroYOscuro(page)).toEqual([]);
  });
});

test.describe('portada hub: recordatorio de pico y placa (S9, S11)', () => {
  // Lunes 14-sep-2026 08:00 en Medellín: carro con último dígito 7 → restricción (mismo caso que infracciones.spec).
  const LUNES_0800 = new Date('2026-09-14T13:00:00Z');
  const FESTIVO_0800 = new Date('2026-10-12T13:00:00Z');
  const RECORDATORIO = { digito: 7, posicion: 'ultimo', tipo_vehiculo: 'carro', ciudad: '05001' };

  async function conRecordatorio(page: Page, valor: string = JSON.stringify(RECORDATORIO)) {
    await page.addInitScript(([k, v]) => localStorage.setItem(k, v), [CLAVE_RECORDATORIO, valor] as const);
  }

  test('con recordatorio y restricción vigente: «Hoy tu dígito 7 tiene pico y placa de …», sin placa; axe claro/oscuro', async ({ page }) => {
    await page.clock.setFixedTime(LUNES_0800);
    await conRecordatorio(page);
    await page.goto('/');
    const semaforo = page.getByTestId('recordatorio-pico-placa');
    await expect(semaforo).toHaveAttribute('data-motivo', 'aplica', { timeout: 20_000 });
    await expect(semaforo).toHaveAttribute('data-tono', 'restringe');
    await expect(semaforo.locator('h2')).toHaveText(/^Hoy tu dígito 7 tiene pico y placa de \d{1,2}:\d{2} a \d{1,2}:\d{2}$/);
    await expect(semaforo.getByTestId('lnk-recordatorio-detalle')).toHaveAttribute('href', '/infracciones/pico-y-placa');
    expect(await volcarAlmacenamiento(page)).not.toMatch(/[A-Z]{3}\d{2}[0-9A-Z]/);
    expect(await violacionesClaroYOscuro(page)).toEqual([]);
  });

  test('festivo: «Hoy no tienes pico y placa: es festivo»', async ({ page }) => {
    await page.clock.setFixedTime(FESTIVO_0800);
    await conRecordatorio(page);
    await page.goto('/');
    const semaforo = page.getByTestId('recordatorio-pico-placa');
    await expect(semaforo).toHaveAttribute('data-motivo', 'dia_no_habil', { timeout: 20_000 });
    await expect(semaforo.locator('h2')).toHaveText('Hoy no tienes pico y placa: es festivo');
  });

  test('sin catálogo (lectura fallida): «Sin conexión para consultar» y el dígito sigue guardado', async ({ page }) => {
    await page.route(/\/rest\/v1\/reglas_pico_placa/, (route) => route.abort('internetdisconnected'));
    await conRecordatorio(page);
    await page.goto('/');
    const semaforo = page.getByTestId('recordatorio-pico-placa');
    await expect(semaforo.locator('h2')).toHaveText('Sin conexión para consultar', { timeout: 20_000 });
    await expect(semaforo).toHaveAttribute('data-tono', 'neutral');
    expect(await page.evaluate((k) => localStorage.getItem(k), CLAVE_RECORDATORIO)).toBe(JSON.stringify(RECORDATORIO));
  });

  test('un recordatorio inválido (con placa) se descarta sin pintar nada ni pedir el catálogo (fallo cerrado)', async ({ page }) => {
    const peticiones: string[] = [];
    page.on('request', (r) => peticiones.push(r.url()));
    await conRecordatorio(page, JSON.stringify({ ...RECORDATORIO, placa: 'QXT127' }));
    await page.goto('/', { waitUntil: 'networkidle' });
    await expect(page.getByTestId('panel-acceso')).toBeAttached();
    await expect(page.getByTestId('recordatorio-pico-placa')).toHaveCount(0);
    expect(peticiones.filter((u) => /\/rest\/v1\/(reglas_pico_placa|dias_no_habiles|ciudades)/.test(u))).toEqual([]);
    expect(await volcarAlmacenamiento(page)).not.toContain('QXT127');
  });
});

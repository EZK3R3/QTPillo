import AxeBuilder from '@axe-core/playwright';
import { expect as expectBase, test, type Page } from '@playwright/test';
import { emularEsquema } from './fixtures/esquema';

// Los catálogos llegan del proyecto remoto: con varias máquinas en paralelo la primera carga supera 5 s.
const expect = expectBase.configure({ timeout: 15_000 });

/**
 * E2E de la superficie de información normativa, SIN sesión, contra el proyecto de desarrollo
 * configurado en apps/web/.env. Los datos son los catálogos normativos sembrados por las migraciones.
 */

const IMPACTOS_SERIOS = new Set(['serious', 'critical']);
const CODIGOS = ['B.03', 'C.02', 'C.03', 'C.14', 'C.24'];
const PLACA_CARRO = 'QXT127';
const PLACA_MOTO = 'QXT17K';

async function violacionesSerias(page: Page) {
  const resultado = await new AxeBuilder({ page }).withTags(['wcag2a', 'wcag2aa', 'wcag21aa']).analyze();
  return resultado.violations
    .filter((v) => IMPACTOS_SERIOS.has(v.impact ?? ''))
    .map((v) => ({ id: v.id, nodos: v.nodes.map((n) => n.target.join(' ')) }));
}

/** Marca un radio con teclado: evita que la barra de navegación fija del móvil intercepte el clic. */
async function elegirTipo(page: Page, tipo: string) {
  const radio = page.getByTestId(`tipo-${tipo}`);
  await radio.focus();
  await radio.press('Space');
  await expect(radio).toBeChecked();
}

test.describe('infracciones: catálogo', () => {
  test('muestra los 5 códigos con artículo, valor en pesos y marca de verificación', async ({ page }) => {
    await page.goto('/infracciones');
    const tarjetas = page.getByTestId('tarjeta-infraccion');
    await expect(tarjetas).toHaveCount(5);

    for (const codigo of CODIGOS) {
      const tarjeta = page.locator(`[data-testid="tarjeta-infraccion"][data-codigo="${codigo}"]`);
      await expect(tarjeta.getByTestId('infraccion-codigo')).toHaveText(codigo);
      await expect(tarjeta.getByTestId('infraccion-articulo')).toContainText('art.');
      await expect(tarjeta.getByTestId('infraccion-valor-cop')).toContainText('$');
      await expect(tarjeta.getByTestId('infraccion-valor-smldv')).toContainText('SMLDV');
    }
    await expect(page.getByTestId('catalogo-anio')).toContainText('Valores de');
    await expect(page.getByTestId('nota-verificacion')).toContainText('Pendiente de verificación');
    // Las 5 infracciones del lote 20 siguen con verificado = false: cada tarjeta lo muestra.
    expect(await page.locator('[data-testid="tarjeta-infraccion"] .resumen [data-testid="badge-pendiente-verificacion"]').count()).toBeGreaterThan(0);
    expect(await violacionesSerias(page)).toEqual([]);
  });

  test('la tarjeta se despliega con literales, fuentes y la guía de foto; la búsqueda filtra', async ({ page }) => {
    await page.goto('/infracciones');
    await expect(page.getByTestId('tarjeta-infraccion')).toHaveCount(5);

    const boton = page.getByTestId('btn-desplegar-C24');
    await expect(boton).toHaveAttribute('aria-expanded', 'false');
    await boton.press('Enter');
    await expect(boton).toHaveAttribute('aria-expanded', 'true');
    const tarjeta = page.locator('[data-testid="tarjeta-infraccion"][data-codigo="C.24"]');
    const panel = tarjeta.getByTestId('infraccion-panel');
    await expect(panel).toBeVisible();
    await expect(panel.getByTestId('infraccion-literal')).toContainText(['casco']);
    await expect(panel.getByTestId('guia-foto')).toContainText('No es texto legal');
    await expect(panel).toContainText('Por medios electrónicos');
    expect(await violacionesSerias(page)).toEqual([]);

    await page.getByTestId('buscar-infraccion').fill('casco');
    await expect(page.getByTestId('tarjeta-infraccion')).toHaveCount(1);
    await expect(page.getByTestId('conteo-infracciones')).toContainText('1 de 5');
    await page.getByTestId('buscar-infraccion').fill('zzzz');
    await expect(page.getByTestId('estado-vacio')).toBeVisible();
  });
});

test.describe('infracciones: pico y placa', () => {
  test('responde en vivo con motivo, regla y fuente, y la placa no se persiste ni se envía', async ({ page }) => {
    const peticiones: string[] = [];
    page.on('request', (r) => peticiones.push(`${r.url()} ${r.postData() ?? ''}`));

    await page.goto('/infracciones/pico-y-placa');
    const resultado = page.getByTestId('picoplaca-resultado');
    await expect(page.getByTestId('input-placa')).toBeVisible();
    await expect(resultado).toHaveAttribute('aria-live', 'polite');

    // Lunes 14-sep-2026 08:00 (hora de Medellín): carro con último dígito 7 → restricción [1, 7].
    await page.getByTestId('input-fecha').fill('2026-09-14');
    await page.getByTestId('input-hora').fill('08:00');
    await page.getByTestId('input-placa').fill(PLACA_CARRO.toLowerCase());
    await expect(page.getByTestId('input-placa')).toHaveValue(PLACA_CARRO);
    await expect(resultado).toHaveAttribute('data-motivo', 'aplica');
    await expect(resultado).toContainText('Tiene pico y placa');
    await expect(page.getByTestId('picoplaca-detalle')).toContainText('Fuente');
    await expect(page.getByTestId('picoplaca-detalle').getByTestId('badge-pendiente-verificacion')).toBeVisible();
    await expect(page.locator('[data-testid="semana-dia-1"]')).toHaveAttribute('aria-pressed', 'true');
    await expect(page.locator('[data-testid="semana-dia-1"]')).toContainText('Tu placa');

    await page.getByTestId('input-hora').fill('21:00');
    await expect(resultado).toHaveAttribute('data-motivo', 'fuera_de_horario');

    await page.getByTestId('input-hora').fill('08:00');
    await page.getByTestId('input-fecha').fill('2026-10-12'); // festivo nacional (lote 21)
    await expect(resultado).toHaveAttribute('data-motivo', 'dia_no_habil');

    await page.getByTestId('semana-dia-6').press('Enter'); // sábado de esa semana
    await expect(resultado).toHaveAttribute('data-motivo', 'dia_sin_restriccion');

    await page.getByTestId('input-fecha').fill('2026-09-14');
    await elegirTipo(page, 'moto');
    await page.getByTestId('input-placa').fill(PLACA_MOTO);
    await expect(resultado).toHaveAttribute('data-motivo', 'aplica');
    await page.getByTestId('input-placa').fill('QXT127');
    await expect(resultado).toHaveAttribute('data-motivo', 'placa_invalida');
    await page.getByTestId('input-placa').fill(PLACA_MOTO);

    expect(await violacionesSerias(page)).toEqual([]);

    const almacenado = await page.evaluate(() => {
      const volcar = (s: Storage) => Array.from({ length: s.length }, (_, i) => `${s.key(i)}=${s.getItem(s.key(i) ?? '')}`).join('\n');
      return `${volcar(localStorage)}\n${volcar(sessionStorage)}\n${location.href}`;
    });
    for (const placa of [PLACA_CARRO, PLACA_MOTO]) {
      expect(almacenado.toUpperCase()).not.toContain(placa);
      expect(page.url().toUpperCase()).not.toContain(placa);
      expect(peticiones.filter((p) => p.toUpperCase().includes(placa))).toEqual([]);
    }

    // Al salir de la pantalla y volver, la placa ya no está.
    await page.goto('/infracciones');
    await page.getByTestId('lnk-pico-y-placa').press('Enter');
    await expect(page.getByTestId('input-placa')).toHaveValue('');
  });
});

test.describe('infracciones: transparencia', () => {
  test('recorrido navegable por teclado, aviso vigente, sección de la IA y sin revelar el motor', async ({ page }) => {
    await page.goto('/infracciones/transparencia');
    await expect(page.getByTestId('pantalla-infracciones-transparencia')).toBeVisible();
    const primero = page.getByTestId('recorrido-paso-1');
    await expect(primero).toHaveAttribute('aria-selected', 'true');
    await primero.focus();
    await page.keyboard.press('ArrowRight');
    await expect(page.getByTestId('recorrido-paso-2')).toHaveAttribute('aria-selected', 'true');
    await expect(page.getByTestId('recorrido-paso-2')).toBeFocused();
    await page.keyboard.press('End');
    await expect(page.getByTestId('recorrido-paso-9')).toHaveAttribute('aria-selected', 'true');
    await expect(page.getByTestId('btn-paso-siguiente')).toBeDisabled();
    await page.keyboard.press('Home');
    await expect(page.getByTestId('recorrido-panel')).toContainText('Paso 1 de 9');

    await expect(page.getByTestId('aviso-version')).not.toBeEmpty();
    await expect(page.getByTestId('aviso-legal').getByTestId('hash-valor')).toBeVisible();
    await page.getByTestId('aviso-detalle').locator('summary').press('Enter');
    await expect(page.getByTestId('aviso-detalle').getByTestId('markdown')).toContainText('Ley 1581');
    await expect(page.getByTestId('lnk-verificar-expediente')).toHaveAttribute('href', '/verificar');

    // La IA ayuda y una persona aprueba: ninguna infracción se aprueba sin revisión humana; enlaza las cifras públicas.
    const ia = page.getByTestId('seccion-ia');
    await expect(ia.locator('h2')).toHaveText('La inteligencia artificial ayuda; ninguna infracción se aprueba sin que una persona la revise');
    await expect(page.getByTestId('lnk-transparencia-cifras')).toHaveAttribute('href', '/transparencia');
    await expect(page.getByTestId('cierres-automaticos')).toBeVisible();

    const texto = (await page.locator('main').innerText()).toLowerCase();
    expect(texto).not.toMatch(/\bumbral(es)?\b/);
    expect(texto).not.toMatch(/\bpesos?\b/);
    expect(texto).not.toMatch(/\bscore\b/);
    expect(await violacionesSerias(page)).toEqual([]);
  });
});

test.describe('infracciones: accesibilidad por ruta', () => {
  for (const ruta of ['/', '/infracciones', '/infracciones/pico-y-placa', '/infracciones/transparencia']) {
    test(`${ruta} no tiene violaciones serias de axe`, async ({ page }) => {
      await page.goto(ruta, { waitUntil: 'networkidle' });
      await expect(page.locator('[aria-busy="true"]')).toHaveCount(0);
      expect(await violacionesSerias(page)).toEqual([]);
    });
  }
});

test.describe('infracciones: accesibilidad por ruta en modo oscuro', () => {
  test.use({ colorScheme: 'dark' });
  for (const ruta of ['/', '/infracciones', '/infracciones/pico-y-placa', '/infracciones/transparencia']) {
    test(`${ruta} no tiene violaciones serias de axe en modo oscuro`, async ({ page }) => {
      await page.goto(ruta, { waitUntil: 'networkidle' });
      await expect(page.locator('[aria-busy="true"]')).toHaveCount(0);
      expect(await page.evaluate(() => matchMedia('(prefers-color-scheme: dark)').matches)).toBe(true);
      expect(await violacionesSerias(page)).toEqual([]);
    });
  }
});

test.describe('infracciones: recordatorio de pico y placa (S8, S9, S11, DA-41)', () => {
  const CLAVE = 'qtpillo.picoplaca.recordatorio';

  test('guardar recuerda exactamente {digito, posicion, tipo_vehiculo, ciudad} sin la placa; la portada lo usa; «Olvidar» lo borra; axe claro/oscuro', async ({ page }) => {
    const peticiones: string[] = [];
    page.on('request', (r) => peticiones.push(`${r.url()} ${r.postData() ?? ''}`));

    await page.goto('/infracciones/pico-y-placa');
    await page.getByTestId('input-fecha').fill('2026-09-14');
    await page.getByTestId('input-hora').fill('08:00');
    await page.getByTestId('input-placa').fill(PLACA_CARRO);
    await expect(page.getByTestId('picoplaca-resultado')).toHaveAttribute('data-motivo', 'aplica');

    const casilla = page.getByTestId('chk-recordar-digito');
    await expect(casilla).not.toBeChecked();
    expect(await page.evaluate((k) => localStorage.getItem(k), CLAVE)).toBeNull();
    // Teclado: la barra de navegación fija del móvil no intercepta la acción.
    await casilla.focus();
    await casilla.press('Space');
    await expect(casilla).toBeChecked();
    await expect(page.getByTestId('recordatorio-guardado')).toContainText('7');

    const crudo = await page.evaluate((k) => localStorage.getItem(k), CLAVE);
    const guardado = JSON.parse(crudo ?? 'null') as Record<string, unknown>;
    expect(Object.keys(guardado), 'exactamente las 4 claves, en orden').toEqual(['digito', 'posicion', 'tipo_vehiculo', 'ciudad']);
    expect(guardado).toMatchObject({ digito: 7, posicion: 'ultimo', tipo_vehiculo: 'carro' });
    expect(guardado['ciudad']).toMatch(/^\d{5}$/);

    const almacenado = await page.evaluate(() => {
      const volcar = (s: Storage) => Array.from({ length: s.length }, (_, i) => `${s.key(i)}=${s.getItem(s.key(i) ?? '')}`).join('\n');
      return `${volcar(localStorage)}\n${volcar(sessionStorage)}\n${location.href}`;
    });
    expect(almacenado.toUpperCase()).not.toContain(PLACA_CARRO);
    expect(page.url().toUpperCase()).not.toContain(PLACA_CARRO);
    expect(peticiones.filter((p) => p.toUpperCase().includes(PLACA_CARRO))).toEqual([]);
    for (const esquema of ['light', 'dark'] as const) {
      await emularEsquema(page, esquema);
      expect(await violacionesSerias(page), `axe ${esquema} con recordatorio`).toEqual([]);
    }
    await emularEsquema(page, 'light');

    // La portada evalúa el dígito guardado (sin placa) y enlaza de vuelta a la consulta.
    await page.goto('/');
    const semaforo = page.getByTestId('recordatorio-pico-placa');
    await expect(semaforo).toHaveAttribute('data-motivo', /.+/);
    await expect(semaforo).toContainText('7');
    await expect(semaforo).not.toContainText(PLACA_CARRO);

    // Al volver, la placa no está pero el dígito sí; «Olvidar» borra la clave y la portada deja de mostrarlo.
    await semaforo.getByTestId('lnk-recordatorio-detalle').press('Enter');
    await expect(page.getByTestId('input-placa')).toHaveValue('');
    await expect(page.getByTestId('recordatorio-guardado')).toBeVisible();
    await page.getByTestId('btn-olvidar-digito').press('Enter');
    await expect(page.getByTestId('recordatorio-guardado')).toHaveCount(0);
    expect(await page.evaluate((k) => localStorage.getItem(k), CLAVE)).toBeNull();
    await page.goto('/', { waitUntil: 'networkidle' });
    await expect(page.getByTestId('panel-acceso')).toBeAttached();
    await expect(page.getByTestId('recordatorio-pico-placa')).toHaveCount(0);
  });

  test('una moto recuerda su primer dígito y nunca la placa', async ({ page }) => {
    await page.goto('/infracciones/pico-y-placa');
    await page.getByTestId('input-fecha').fill('2026-09-14');
    await page.getByTestId('input-hora').fill('08:00');
    await elegirTipo(page, 'moto');
    await page.getByTestId('input-placa').fill(PLACA_MOTO);
    await expect(page.getByTestId('picoplaca-resultado')).toHaveAttribute('data-motivo', 'aplica');
    const casilla = page.getByTestId('chk-recordar-digito');
    await casilla.focus();
    await casilla.press('Space');
    await expect(casilla).toBeChecked();
    const guardado = JSON.parse((await page.evaluate((k) => localStorage.getItem(k), CLAVE)) ?? 'null') as Record<string, unknown>;
    expect(Object.keys(guardado)).toEqual(['digito', 'posicion', 'tipo_vehiculo', 'ciudad']);
    expect(guardado).toMatchObject({ digito: 1, posicion: 'primero', tipo_vehiculo: 'moto' });
    expect(JSON.stringify(guardado).toUpperCase()).not.toContain(PLACA_MOTO);
  });
});

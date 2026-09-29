import { createHash, randomUUID } from 'node:crypto';
import { readFileSync } from 'node:fs';

import { expect as expectBase, test, type Page, type Route } from '@playwright/test';

import { DOCUMENTO as DERECHOS, HUELLA_SHA256 as HUELLA_DERECHOS } from '../src/app/funcionalidades/legal/contenido/derechos-autor';
import { DOCUMENTO as TERMINOS, HUELLA_SHA256 as HUELLA_TERMINOS } from '../src/app/funcionalidades/legal/contenido/terminos';
import { DOCUMENTO as POLITICA, HUELLA_SHA256 as HUELLA_POLITICA } from '../src/app/funcionalidades/privacidad/contenido/politica-privacidad';
import {
  CLAVE_ACCESIBILIDAD,
  CLAVE_PRIVACIDAD,
  CLAVE_RECORDATORIO,
  CLAVE_SESION,
  CONFIGURADO,
  DECISION_SOLO_NECESARIO,
  UID,
  VOCABULARIO_MOTOR,
  activarGpc,
  interceptarPortal,
  inyectarSesion,
  sembrarDecisionPrivacidad,
  sesionPortal,
  violacionesTresModos,
  volcarAlmacenamiento,
  volcarDom,
} from './fixtures/portal-ciudadano';

/**
 * Privacidad y documentos legales (reto1-privacidad-legal, R2.3-R2.13; cierre R6.1 y R6.2), grupos A y B1: ningún inicio
 * de sesión real. Las sesiones son sintéticas (`fixtures/portal-ciudadano.ts`) con Auth y PostgREST interceptados.
 *
 * - Franja de privacidad: dos opciones con el mismo peso, «Solo lo necesario» guarda la decisión con la fecha y la
 *   versión de la política y la franja desaparece; con Global Privacy Control no se pregunta; en móvil no intercepta
 *   toques; al imprimir no sale.
 * - Centro de privacidad (`/privacidad`): inventario en vivo sin valores de la sesión, «¿Y las cookies?» con el conteo
 *   real (0), terceros, «Descargar una copia» sin tokens, «Borrar mis preferencias» y «Borrar todo» con confirmación, y
 *   cancelar sin efectos.
 * - Documentos (`/terminos`, `/privacidad/politica`, `/derechos-de-autor`): versión, vigencia, huella SHA-256 del texto
 *   publicado, índice que no navega a la raíz e «Imprimir» sin la cabecera.
 * - Consentimiento de `/reportar`: la línea de enlaces a los Términos y a la Política (paso 1, sin cámara).
 * axe (serias y críticas) en claro, oscuro y contraste alto en cada pantalla.
 */

const expect = expectBase.configure({ timeout: 15_000 });
/** axe en cuatro combinaciones por pantalla (claro, oscuro y contraste alto en los dos) no cabe en los 30 s por defecto. */
test.describe.configure({ timeout: 120_000 });

/** Captura una impresión: `window.print` cuenta sus llamadas en vez de abrir el diálogo del navegador. */
async function contarImpresiones(page: Page): Promise<void> {
  await page.addInitScript(() => {
    (window as unknown as { __qxImpresiones: number }).__qxImpresiones = 0;
    window.print = () => {
      (window as unknown as { __qxImpresiones: number }).__qxImpresiones += 1;
    };
  });
}

const impresiones = (page: Page) => page.evaluate(() => (window as unknown as { __qxImpresiones?: number }).__qxImpresiones ?? 0);

/** Anuncios de `LiveAnnouncer` (región viva del CDK). */
const anuncios = (page: Page) => page.locator('.cdk-live-announcer-element');

/** `localStorage` completo como objeto (para comparar antes y después de una acción). */
const almacenLocal = (page: Page) =>
  page.evaluate(() => Object.fromEntries(Array.from({ length: localStorage.length }, (_, i) => [localStorage.key(i) ?? '', localStorage.getItem(localStorage.key(i) ?? '') ?? ''])));

/** Estilo que define el peso visual de un botón (variante, colores, borde, tipografía y tamaño). */
async function pesoVisual(page: Page, testid: string) {
  return page.getByTestId(testid).evaluate((boton) => {
    const estilo = getComputedStyle(boton);
    const caja = boton.getBoundingClientRect();
    return {
      etiqueta: boton.tagName.toLowerCase(),
      clases: boton.className,
      fondo: estilo.backgroundColor,
      color: estilo.color,
      borde: `${estilo.borderTopWidth} ${estilo.borderTopStyle} ${estilo.borderTopColor}`,
      tipografia: `${estilo.fontWeight} ${estilo.fontSize} ${estilo.fontFamily}`,
      alto: Math.round(caja.height),
      ancho: Math.round(caja.width),
    };
  });
}

// ── Franja de privacidad ────────────────────────────────────────────────────────────────────
test.describe('franja de privacidad (R2.3-R2.5, D5)', () => {
  test('sin decisión: región «Tu privacidad» con dos opciones del mismo peso, sin cierre sin decidir; «Configurar» lleva al Centro; axe tres modos', async ({ page, isMobile }) => {
    await page.goto('/');
    const franja = page.getByTestId('franja-privacidad');
    await expect(franja).toBeVisible();
    await expect(page.getByRole('region', { name: 'Tu privacidad' })).toBeVisible();
    await expect(page.getByTestId('franja-texto')).toContainText('QTPillo no usa cookies');
    await expect(page.getByTestId('btn-permitir-medicion')).toHaveText('Permitir medición anónima');
    await expect(page.getByTestId('btn-solo-necesario')).toHaveText('Solo lo necesario');
    // Solo las dos decisiones: ni casillas ni un cierre que deje la pregunta sin responder.
    await expect(franja.locator('button')).toHaveCount(2);
    await expect(franja.locator('input')).toHaveCount(0);

    const permitir = await pesoVisual(page, 'btn-permitir-medicion');
    const soloNecesario = await pesoVisual(page, 'btn-solo-necesario');
    expect(permitir.clases).not.toMatch(/primaria/);
    // Mismo peso: misma variante, colores, borde, tipografía y alto; en móvil ocupan también el mismo ancho.
    expect(permitir).toEqual({ ...soloNecesario, ancho: isMobile ? soloNecesario.ancho : permitir.ancho });

    expect(await violacionesTresModos(page)).toEqual([]);

    await page.getByTestId('franja-configurar').click();
    await expect(page).toHaveURL(/\/privacidad$/);
    await expect(page.getByTestId('pantalla-privacidad')).toBeVisible();
    await expect(page.getByTestId('privacidad-eleccion')).toHaveAttribute('data-estado', 'pendiente');
    expect(await page.evaluate((k) => localStorage.getItem(k), CLAVE_PRIVACIDAD), 'abrir el Centro no decide nada').toBeNull();
  });

  test('«Solo lo necesario» guarda la decisión exacta con fecha y versión de la política, anuncia, devuelve el foco a <main> y la franja no vuelve', async ({ page }) => {
    await page.goto('/');
    await expect(page.getByTestId('franja-privacidad')).toBeVisible();
    const inicio = Date.now();
    // Con teclado: el foco estaba en la franja y pasa a <main> para no perderse.
    await page.getByTestId('btn-solo-necesario').focus();
    await page.keyboard.press('Enter');
    await expect(page.getByTestId('franja-privacidad')).toHaveCount(0);
    await expect(page.locator('#contenido')).toBeFocused();
    await expect(anuncios(page)).toContainText('Listo: solo guardamos lo necesario.');

    const texto = (await page.evaluate((k) => localStorage.getItem(k), CLAVE_PRIVACIDAD)) ?? '';
    expect(texto).toMatch(/^\{"esquema":1,"version_politica":"[^"]+","decidido_en":"[^"]+","medicion":false\}$/);
    const decision = JSON.parse(texto) as { version_politica: string; decidido_en: string };
    expect(decision.version_politica, 'la versión es la de la política publicada').toBe(POLITICA.version);
    const instante = Date.parse(decision.decidido_en);
    expect(instante).toBeGreaterThanOrEqual(inicio - 1000);
    expect(instante).toBeLessThanOrEqual(Date.now() + 1000);

    await page.reload();
    await expect(page.getByTestId('pantalla-inicio')).toBeVisible();
    await expect(page.getByTestId('reserva-franja')).toHaveCount(0);
    await expect(page.getByTestId('franja-privacidad')).toHaveCount(0);

    await page.goto('/privacidad');
    await expect(page.getByTestId('privacidad-eleccion')).toHaveAttribute('data-estado', 'solo_necesario');
    await expect(page.getByTestId('eleccion-estado')).toContainText(`con la versión ${POLITICA.version} de la Política de privacidad`);
  });

  test('AC-13 E13.2: un permiso de medición dado con otra versión de la política vuelve a preguntarse; con la vigente, no; «Solo lo necesario» vale con cualquiera', async ({ page }) => {
    const decision = (version: string, medicion: boolean) =>
      JSON.stringify({ esquema: 1, version_politica: version, decidido_en: '2026-09-27T00:00:00.000Z', medicion });
    const casos: readonly (readonly [string, string, 'pendiente' | 'permitida' | 'solo_necesario'])[] = [
      ['permiso con la versión anterior', decision('1.1', true), 'pendiente'],
      ['permiso con la versión vigente', decision(POLITICA.version, true), 'permitida'],
      ['«Solo lo necesario» con la versión anterior', decision('1.1', false), 'solo_necesario'],
    ];
    for (const [nombre, texto, estado] of casos) {
      await page.goto('/privacidad');
      await page.evaluate(([clave, valor]) => localStorage.setItem(clave, valor), [CLAVE_PRIVACIDAD, texto] as const);
      await page.goto('/');
      await expect(page.getByTestId('pantalla-inicio'), nombre).toBeVisible();
      if (estado === 'pendiente') await expect(page.getByTestId('franja-privacidad'), `${nombre}: la franja vuelve a preguntar`).toBeVisible();
      else await expect(page.getByTestId('franja-privacidad'), `${nombre}: sin franja`).toHaveCount(0);
      await page.goto('/privacidad');
      await expect(page.getByTestId('privacidad-eleccion'), nombre).toHaveAttribute('data-estado', estado);
    }
  });

  test('con Global Privacy Control no hay franja ni pregunta: la medición queda apagada y no se escribe ninguna decisión', async ({ page }) => {
    await activarGpc(page);
    await page.goto('/', { waitUntil: 'networkidle' });
    await expect(page.getByTestId('pantalla-inicio')).toBeVisible();
    await expect(page.getByTestId('reserva-franja')).toHaveCount(0);
    await expect(page.getByTestId('franja-privacidad')).toHaveCount(0);

    await page.goto('/privacidad');
    await expect(page.getByTestId('privacidad-eleccion')).toHaveAttribute('data-estado', 'gpc');
    await expect(page.getByTestId('eleccion-estado')).toContainText('Control Global de Privacidad (GPC)');
    await expect(page.getByTestId('btn-eleccion-permitir')).toHaveCount(0);
    await expect(page.getByTestId('btn-eleccion-solo-necesario')).toHaveCount(0);
    expect(await page.evaluate((k) => localStorage.getItem(k), CLAVE_PRIVACIDAD)).toBeNull();
  });

  test('móvil: la franja está en el flujo y no intercepta toques (CTA, navegación inferior, cabecera); al imprimir no sale', async ({ page, isMobile }) => {
    test.skip(!isMobile, 'Los toques sobre la navegación inferior se prueban en el proyecto móvil');
    await page.goto('/');
    const franja = page.getByTestId('franja-privacidad');
    await expect(franja).toBeVisible();
    // En el flujo: ni fija ni flotante, así que no tapa nada.
    expect(await franja.evaluate((el) => getComputedStyle(el.querySelector('section') ?? el).position)).toBe('static');

    // `trial`: Playwright comprueba que cada control recibe el toque (nada lo intercepta) sin pulsarlo.
    for (const control of [
      page.getByTestId('btn-reportar'),
      page.getByTestId('tema-toggle'),
      page.getByTestId('btn-accesibilidad'),
      page.getByTestId('nav-mas'),
      page.locator('nav.nav-movil a[href="/mis-reportes"]'),
    ]) {
      await control.click({ trial: true });
    }
    await page.locator('nav.nav-movil a[href="/infracciones"]').click();
    await expect(page).toHaveURL(/\/infracciones$/);
    await expect(page.getByTestId('franja-privacidad'), 'sigue pendiente en otra pantalla').toBeVisible();

    await page.emulateMedia({ media: 'print' });
    await expect(page.getByTestId('franja-privacidad')).toBeHidden();
    await page.emulateMedia({ media: 'screen' });
    await expect(page.getByTestId('franja-privacidad')).toBeVisible();
  });
});

// ── Centro de privacidad ────────────────────────────────────────────────────────────────────
test.describe('Centro de privacidad /privacidad (R2.6-R2.8)', () => {
  test.skip(() => !CONFIGURADO, 'Falta apps/web/.env (la clave de la sesión sintética sale de PUBLIC_SUPABASE_URL)');

  test('inventario en vivo sin valores de la sesión, todo declarado, «¿Y las cookies?» = 0, cola vacía y terceros; axe tres modos', async ({ page, context }) => {
    await interceptarPortal(page, { perfil: 'anonima' });
    await inyectarSesion(page, 'anonima');
    await sembrarDecisionPrivacidad(page);
    await page.goto('/privacidad');
    await expect(page.getByTestId('privacidad-estado')).toHaveAttribute('data-estado', 'listo');

    const sesion = page.locator(`[data-testid="inventario-fila"][data-almacen="localStorage"][data-clave="sb-<ref>-auth-token"]`);
    await expect(sesion).toHaveAttribute('data-estado', 'guardado');
    await expect(page.locator('[data-testid="inventario-fila"][data-clave="qtpillo.privacidad"][data-almacen="localStorage"]')).toHaveAttribute(
      'data-estado',
      'guardado',
    );
    await expect(page.locator('[data-testid="inventario-fila"][data-declarada="false"]'), 'todo lo guardado está en el registro').toHaveCount(0);

    // Nunca el contenido: ni los tokens de la sesión, ni el uid, ni el valor de la decisión.
    const token = sesionPortal('anonima');
    const dom = await volcarDom(page);
    for (const secreto of [token.access_token, token.refresh_token, UID.anonima, DECISION_SOLO_NECESARIO]) {
      expect(dom.includes(secreto), 'el inventario no muestra valores guardados').toBe(false);
    }

    await expect(page.getByTestId('privacidad-cookies')).toHaveAttribute('data-cantidad', '0');
    await expect(page.getByTestId('privacidad-cookies')).toContainText('En este navegador no hay ninguna cookie de este sitio.');
    // El rótulo del navegador («cookies y datos de sitios») y la cookie técnica de Cloudflare en el dominio de Supabase.
    await expect(page.getByTestId('privacidad-cookies')).toContainText('cookies y datos de sitios');
    await expect(page.getByTestId('privacidad-cookies')).toContainText('__cf_bm');
    expect(await context.cookies(), 'ninguna cookie del sitio').toEqual([]);
    await expect(page.getByTestId('privacidad-cola')).toHaveAttribute('data-pendientes', '0');

    for (const tercero of ['quipux', 'supabase', 'resend', 'hostinger', 'ia-quipux', 'open-meteo', 'overpass']) {
      await expect(page.getByTestId(`tercero-${tercero}`), tercero).toBeVisible();
    }
    await expect(page.getByTestId('tercero-turnstile'), 'Turnstile solo con el CAPTCHA activo').toHaveCount(0);
    await expect(page.getByTestId('tercero-supabase')).toContainText('us-east-2');
    await expect(page.getByTestId('tercero-resend')).toContainText('no-reply@qtpillo.com');
    await expect(page.getByTestId('tercero-resend')).toContainText('us-east-1');

    for (const [testid, ruta] of [
      ['enlace-politica', '/privacidad/politica'],
      ['enlace-terminos', '/terminos'],
      ['enlace-derechos-autor', '/derechos-de-autor'],
    ] as const) {
      await expect(page.getByTestId(testid)).toHaveAttribute('href', ruta);
    }
    expect(dom).not.toMatch(VOCABULARIO_MOTOR);
    expect(await violacionesTresModos(page)).toEqual([]);
  });

  test('«Descargar una copia» entrega un JSON legible sin tokens, uid, fotos ni coordenadas', async ({ page }) => {
    await interceptarPortal(page, { perfil: 'anonima' });
    await inyectarSesion(page, 'anonima');
    await sembrarDecisionPrivacidad(page);
    await page.goto('/privacidad');
    await expect(page.getByTestId('privacidad-estado')).toHaveAttribute('data-estado', 'listo');

    const [descarga] = await Promise.all([page.waitForEvent('download'), page.getByTestId('btn-descargar-copia').click()]);
    expect(descarga.suggestedFilename()).toMatch(/^copia-qtpillo-\d{4}-\d{2}-\d{2}\.json$/);
    const texto = readFileSync(await descarga.path(), 'utf8');
    const token = sesionPortal('anonima');
    for (const secreto of [token.access_token, token.refresh_token, UID.anonima, 'eyJ']) {
      expect(texto.includes(secreto), 'la copia no lleva tokens ni identificadores de la sesión').toBe(false);
    }
    expect(texto).not.toMatch(/"(lat|lon|latitud|longitud|foto|fotos|blob|imagen)"\s*:/i);

    const copia = JSON.parse(texto) as {
      version: number;
      sesion: { tipo: string };
      privacidad: unknown;
      cola: { pendientes: number | null; entradas: unknown[] };
      almacenamiento: { clave: string; almacen: string; presente: boolean | null }[];
    };
    expect(copia.version).toBe(1);
    expect(copia.sesion).toEqual({ tipo: 'anonima' });
    expect(copia.privacidad).toEqual({ medicion: false, decidido_en: '2026-09-27T00:00:00.000Z', version_politica: POLITICA.version });
    expect(copia.cola).toEqual({ pendientes: 0, entradas: [] });
    expect(copia.almacenamiento).toContainEqual(expect.objectContaining({ clave: 'sb-<ref>-auth-token', almacen: 'localStorage', presente: true }));
    await expect(page.getByTestId('privacidad-mensaje')).toContainText(`Descargamos la copia en este dispositivo: ${descarga.suggestedFilename()}.`);
  });

  test('«Borrar mis preferencias»: cancelar no borra nada; confirmar borra tema, accesibilidad, recordatorio y aviso de instalación y conserva la sesión y las decisiones', async ({ page }) => {
    await interceptarPortal(page, { perfil: 'anonima' });
    await page.goto('/privacidad');
    // Semilla con `evaluate`, una sola vez: un `addInitScript` la volvería a escribir en la recarga que sigue al borrado.
    await page.evaluate(
      ([clavePrivacidad, decision, claveSesion, sesion, claveRecordatorio, claveAccesibilidad]) => {
        localStorage.setItem(clavePrivacidad, decision);
        localStorage.setItem(claveSesion, sesion);
        localStorage.setItem('qtpillo.consentimiento', JSON.stringify({ aviso_legal_id: '0e2e0000-0000-4000-8000-0000000000f1', sha256: 'a'.repeat(64), version: 'e2e', aceptado_en: '2026-09-27T00:00:00.000Z' }));
        localStorage.setItem('qtpillo.tema', 'oscuro');
        localStorage.setItem(claveAccesibilidad, JSON.stringify({ esquema: 1, texto: 'grande', contraste: 'normal', espaciado: 'normal', enlaces: 'normal', movimiento: 'sistema', lectura_facil: false, voz: { velocidad: 1 } }));
        localStorage.setItem(claveRecordatorio, JSON.stringify({ digito: 7, posicion: 'ultimo', tipo_vehiculo: 'carro', ciudad: '05001' }));
        localStorage.setItem('qtpillo.pwa.instalacion', JSON.stringify({ descartado_en: '2026-09-26T00:00:00.000Z' }));
      },
      [CLAVE_PRIVACIDAD, DECISION_SOLO_NECESARIO, CLAVE_SESION, JSON.stringify(sesionPortal('anonima')), CLAVE_RECORDATORIO, CLAVE_ACCESIBILIDAD] as const,
    );
    await page.reload();
    await expect(page.getByTestId('privacidad-estado')).toHaveAttribute('data-estado', 'listo');
    await expect(page.locator('html')).toHaveAttribute('data-theme', 'dark');
    await expect(page.locator('html')).toHaveAttribute('data-texto', 'grande');
    const antes = await almacenLocal(page);

    await page.getByTestId('btn-borrar-preferencias').click();
    const dialogo = page.getByTestId('dialogo-confirmacion');
    await expect(dialogo).toContainText('¿Borrar tus preferencias?');
    await expect(page.getByTestId('dialogo-cancelar')).toBeFocused();
    await page.getByTestId('dialogo-cancelar').click();
    await expect(dialogo).toHaveCount(0);
    expect(await almacenLocal(page), 'cancelar no cambia nada').toEqual(antes);

    await page.getByTestId('btn-borrar-preferencias').click();
    await Promise.all([page.waitForEvent('load'), page.getByTestId('dialogo-confirmar').click()]);
    await expect(page.getByTestId('privacidad-estado')).toHaveAttribute('data-estado', 'listo');
    const despues = await almacenLocal(page);
    for (const borrada of ['qtpillo.tema', CLAVE_ACCESIBILIDAD, CLAVE_RECORDATORIO, 'qtpillo.pwa.instalacion']) {
      expect(despues, borrada).not.toHaveProperty([borrada]);
    }
    for (const conservada of [CLAVE_PRIVACIDAD, 'qtpillo.consentimiento', CLAVE_SESION]) {
      expect(despues[conservada], conservada).toBe(antes[conservada]);
    }
    await expect(page.locator('html')).not.toHaveAttribute('data-theme', /.+/);
    await expect(page.locator('html')).not.toHaveAttribute('data-texto', /.+/);
  });

  test('«Borrar todo»: la confirmación explica la pérdida de la sesión anónima; cancelar no borra nada; confirmar cierra la sesión, borra lo de QTPillo y vuelve a /', async ({ page }) => {
    const registro = await interceptarPortal(page, { perfil: 'anonima' });
    await page.goto('/privacidad');
    // Sin `addInitScript`: tras el borrado se navega a / y una semilla por guion volvería a escribir la sesión.
    await page.evaluate(
      ([clavePrivacidad, decision, claveSesion, sesion]) => {
        localStorage.setItem(clavePrivacidad, decision);
        localStorage.setItem(claveSesion, sesion);
        localStorage.setItem('qtpillo.tema', 'claro');
        sessionStorage.setItem('qtpillo.backoffice.guia-estado', 'abierta');
      },
      [CLAVE_PRIVACIDAD, DECISION_SOLO_NECESARIO, CLAVE_SESION, JSON.stringify(sesionPortal('anonima'))] as const,
    );
    await page.reload();
    await expect(page.getByTestId('privacidad-estado')).toHaveAttribute('data-estado', 'listo');
    const antes = await volcarAlmacenamiento(page);

    await page.getByTestId('btn-borrar-todo').click();
    const dialogo = page.getByTestId('dialogo-confirmacion');
    await expect(dialogo).toContainText('¿Borrar todo lo de QTPillo en este dispositivo?');
    await expect(dialogo).toContainText('Ninguno');
    await expect(dialogo).toContainText('Es anónima: perderás el acceso a tus reportes desde este dispositivo');
    await expect(page.getByTestId('dialogo-aviso')).toContainText('crea tu cuenta antes de borrar');
    await page.getByTestId('dialogo-cancelar').click();
    await expect(dialogo).toHaveCount(0);
    expect(await volcarAlmacenamiento(page), 'cancelar no borra nada').toBe(antes);
    await expect(page).toHaveURL(/\/privacidad$/);
    await expect(page.getByTestId('privacidad-mensaje')).toBeEmpty();
    expect(registro.auth.filter((a) => a.startsWith('POST')), 'cancelar no cierra la sesión').toEqual([]);

    await page.getByTestId('btn-borrar-todo').click();
    await page.getByTestId('dialogo-confirmar').click();
    await page.waitForURL((url) => url.pathname === '/');
    await expect(page.getByTestId('pantalla-inicio')).toBeVisible();
    expect(registro.auth).toContain('POST /auth/v1/logout');
    const restos = await page.evaluate(() => ({
      local: Object.keys(localStorage).filter((k) => k.startsWith('qtpillo') || /^sb-.+-auth-token$/.test(k)),
      sesion: sessionStorage.length,
    }));
    expect(restos).toEqual({ local: [], sesion: 0 });
    await expect(page.getByTestId('franja-privacidad'), 'sin decisión, la franja vuelve a preguntar').toBeVisible();
  });
});

// ── Documentos legales ──────────────────────────────────────────────────────────────────────
const DOCUMENTOS = [
  {
    ruta: '/terminos',
    pantalla: 'pantalla-terminos',
    documento: TERMINOS,
    huella: HUELLA_TERMINOS,
    relacionados: { 'relacionado-politica': '/privacidad/politica', 'relacionado-derechos-autor': '/derechos-de-autor', 'relacionado-centro-privacidad': '/privacidad' },
  },
  {
    ruta: '/privacidad/politica',
    pantalla: 'pantalla-privacidad-politica',
    documento: POLITICA,
    huella: HUELLA_POLITICA,
    relacionados: { 'relacionado-terminos': '/terminos', 'relacionado-derechos-autor': '/derechos-de-autor', 'relacionado-centro-privacidad': '/privacidad' },
  },
  {
    ruta: '/derechos-de-autor',
    pantalla: 'pantalla-derechos-de-autor',
    documento: DERECHOS,
    huella: HUELLA_DERECHOS,
    relacionados: { 'relacionado-terminos': '/terminos', 'relacionado-politica': '/privacidad/politica' },
  },
] as const;

test.describe('documentos legales (R2.9-R2.12)', () => {
  for (const d of DOCUMENTOS) {
    test(`${d.ruta}: versión, vigencia y huella del texto publicado; índice sin salir de la página; «Imprimir» sin cabecera; axe tres modos`, async ({ page }) => {
      await sembrarDecisionPrivacidad(page);
      await contarImpresiones(page);
      await page.goto(d.ruta);
      const pantalla = page.getByTestId(d.pantalla);
      await expect(pantalla).toBeVisible();
      await expect(page.getByTestId('titulo-pagina')).toHaveText(d.documento.titulo);
      await expect(page.getByTestId('documento-version')).toHaveText(d.documento.version);
      await expect(page.getByTestId('documento-vigente-desde').locator('time')).toHaveAttribute('datetime', d.documento.vigenteDesde);

      // Huella: la calculada en el navegador sobre el texto mostrado es la publicada y la de este mismo texto.
      const huella = page.getByTestId('documento-huella');
      await expect(huella).toHaveAttribute('data-estado', 'lista');
      const calculada = createHash('sha256').update(d.documento.contenido, 'utf8').digest('hex');
      expect(calculada, 'la huella publicada es la del texto del documento').toBe(d.huella);
      await expect(huella.locator('.huella-completa')).toHaveText(d.huella);
      await expect(page.getByTestId('documento-esencial').locator('li')).toHaveCount(d.documento.esencial.length);

      // Índice: cada entrada apunta a esta ruta con su ancla (nunca a la raíz) y un clic lleva el foco al título.
      const entradas = page.getByTestId('documento-indice').locator('a');
      expect(await entradas.count()).toBeGreaterThan(2);
      for (const href of await entradas.evaluateAll((as) => as.map((a) => a.getAttribute('href') ?? ''))) {
        expect(href.startsWith(`${d.ruta}#`), href).toBe(true);
      }
      const segunda = entradas.nth(1);
      const ancla = ((await segunda.getAttribute('href')) ?? '').split('#')[1] ?? '';
      const antes = page.url();
      await segunda.click();
      await expect(page.locator(`[id="${ancla}"]`)).toBeFocused();
      expect(page.url(), 'el índice no navega').toBe(antes);
      expect(new URL(page.url()).pathname).toBe(d.ruta);

      for (const [testid, ruta] of Object.entries(d.relacionados)) {
        await expect(page.getByTestId(testid), testid).toHaveAttribute('href', ruta);
      }
      expect(await volcarDom(page)).not.toMatch(VOCABULARIO_MOTOR);
      expect(await violacionesTresModos(page)).toEqual([]);

      await page.getByTestId('btn-imprimir').click();
      expect(await impresiones(page)).toBe(1);
      await page.emulateMedia({ media: 'print' });
      for (const oculto of ['header.cabecera', 'footer.pie', 'nav.nav-movil', 'a.saltar']) {
        await expect(page.locator(oculto), `${oculto} no se imprime`).toBeHidden();
      }
      await expect(page.getByTestId('btn-imprimir')).toBeHidden();
      await expect(page.getByTestId('documento-texto')).toBeVisible();
      await expect(huella.locator('.huella-completa'), 'la huella completa sale en papel').toBeVisible();
      await page.emulateMedia({ media: 'screen' });
    });
  }
});

test('Política: el índice lleva a «Cookies y almacenamiento en tu teléfono» sin salir de la página (AC-13 E13.1)', async ({ page }) => {
  await sembrarDecisionPrivacidad(page);
  await page.goto('/privacidad/politica');
  const entrada = page.getByTestId('documento-indice').getByRole('link', { name: 'Cookies y almacenamiento en tu teléfono' });
  const ancla = ((await entrada.getAttribute('href')) ?? '').split('#')[1] ?? '';
  expect(ancla, 'la entrada del índice tiene ancla').not.toBe('');
  const antes = page.url();
  await entrada.click();
  await expect(page.locator(`[id="${ancla}"]`)).toBeFocused();
  await expect(page.locator(`[id="${ancla}"]`)).toContainText('Cookies y almacenamiento en tu teléfono');
  expect(page.url(), 'el índice no navega').toBe(antes);
  await expect(page.getByTestId('documento-texto')).toContainText('__cf_bm');
});

// ── Consentimiento de /reportar ─────────────────────────────────────────────────────────────
/** Aviso vigente sintético con su huella real: el paso 1 de `/reportar` lo verifica antes de mostrarlo. */
function avisoSintetico() {
  const contenido_md = '## Aviso de privacidad (sintético e2e)\n\nTratamos los datos del reporte para verificar la infracción. Texto de prueba.';
  return {
    id: randomUUID(),
    version: 'e2e-1',
    titulo: 'Aviso de privacidad sintético',
    contenido_md,
    sha256: createHash('sha256').update(contenido_md, 'utf8').digest('hex'),
  };
}

async function interceptarAviso(page: Page): Promise<void> {
  const aviso = avisoSintetico();
  await page.route('**/rest/v1/avisos_legales**', (route: Route) => {
    const objeto = (route.request().headers()['accept'] ?? '').includes('vnd.pgrst.object');
    return route.fulfill({
      status: 200,
      contentType: 'application/json',
      headers: { 'access-control-allow-origin': '*' },
      body: JSON.stringify(objeto ? aviso : [aviso]),
    });
  });
}

test.describe('B1 consentimiento de /reportar: enlaces a los documentos (R2.13)', () => {
  test.skip(() => !CONFIGURADO, 'Falta apps/web/.env (la clave de la sesión sintética sale de PUBLIC_SUPABASE_URL)');

  test('el paso 1 enlaza en línea los Términos y la Política sin cambiar el flujo; sin franja en la captura; axe tres modos', async ({ page }) => {
    const registro = await interceptarPortal(page, { perfil: 'anonima' });
    await inyectarSesion(page, 'anonima');
    await interceptarAviso(page);
    await page.goto('/reportar');
    await expect(page.getByTestId('paso-consentimiento')).toBeVisible({ timeout: 30_000 });
    await expect(page.getByTestId('franja-privacidad'), 'la franja no interrumpe una captura').toHaveCount(0);
    const linea = page.getByTestId('consentimiento-documentos');
    await expect(linea).toContainText('Lee también los');
    await expect(page.getByTestId('consentimiento-terminos')).toHaveAttribute('href', '/terminos');
    await expect(page.getByTestId('consentimiento-politica')).toHaveAttribute('href', '/privacidad/politica');
    await expect(page.getByTestId('btn-consentir')).toBeVisible();
    expect(registro.auth.filter((a) => a === 'POST /auth/v1/signup'), 'ninguna sesión anónima nueva').toEqual([]);
    expect(await violacionesTresModos(page)).toEqual([]);

    await page.getByTestId('consentimiento-terminos').click();
    await expect(page).toHaveURL(/\/terminos$/);
    await expect(page.getByTestId('pantalla-terminos')).toBeVisible();
    expect(await page.evaluate(() => localStorage.getItem('qtpillo.consentimiento')), 'leer los términos no acepta el aviso').toBeNull();
  });
});

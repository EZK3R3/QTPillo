import { expect as expectBase, test, type Page } from '@playwright/test';

import {
  aceptarAviso,
  avisoSintetico,
  esperarEntradaEnEspera,
  interceptarCaptura,
  leerEntradaCola,
  registrarAceptacion,
  tomarFotoYRevisar,
  type ServidorCaptura,
} from './fixtures/captura-sintetica';
import { CONFIGURADO, interceptarPortal, inyectarSesion } from './fixtures/portal-ciudadano';

/**
 * Reconsentimiento de la cola del dispositivo (DA-68; reto1-metricas-base R4.12: con un aviso nuevo vigente, un
 * consentimiento con el anterior falla con `aviso_legal_no_vigente`), grupo B1: sesión sintética, cámara falsa y base
 * simulada (`fixtures/captura-sintetica.ts`). Ninguna captura llega a Storage ni a la base y nadie inicia sesión.
 *
 * Una captura guardada con el aviso anterior se envía con el aviso vigente que la persona acepta, sin perderse:
 * - pendiente por red cuando la persona acepta el aviso nuevo: su payload pasa al aviso aceptado, conserva la espera
 *   por red y, al volver la conexión, la ingesta sale con ese aviso;
 * - rechazada por el aviso anterior cuando el nuevo ya está aceptado en el dispositivo: abrir `/reportar` la reestampa y
 *   la reenvía sin volver a pedir el aviso;
 * - rechazada al enviarla porque el aviso cambió durante la captura: «Reportar otra» muestra el aviso vigente y, al
 *   aceptarlo, la captura rechazada se reenvía con él.
 * En los tres casos el original se sube una sola vez y, sin decisión de privacidad, no sale ninguna petición de medición.
 */

const expect = expectBase.configure({ timeout: 15_000 });
test.describe.configure({ timeout: 120_000 });

test.use({
  permissions: ['camera', 'geolocation'],
  geolocation: { latitude: 6.2442, longitude: -75.5812, accuracy: 12 },
  launchOptions: { args: ['--use-fake-device-for-media-stream', '--use-fake-ui-for-media-stream'] },
});

/** Sesión sintética, PostgREST y Auth interceptados (lo no previsto se aborta) y la base simulada con `v1` vigente. */
async function prepararCaptura(page: Page, vigente = avisoSintetico('e2e-v1')): Promise<ServidorCaptura> {
  await interceptarPortal(page, { perfil: 'anonima', restoVacio: true });
  await inyectarSesion(page, 'anonima');
  return interceptarCaptura(page, { vigente });
}

/** Envía la revisión y devuelve el `reporte_id` del recibo, que queda pendiente de envío. */
async function enviarQuedaPendiente(page: Page): Promise<string> {
  await page.getByTestId('btn-enviar').click();
  const recibo = page.getByTestId('recibo-reporte');
  await expect(recibo).toHaveAttribute('data-envio', 'pendiente', { timeout: 30_000 });
  const reporteId = (await recibo.getAttribute('data-reporte-id')) ?? '';
  expect(reporteId).toMatch(/^[0-9a-f-]{36}$/);
  return reporteId;
}

test.describe('reconsentimiento de la cola del dispositivo (DA-68, R4.12)', () => {
  test.skip(() => !CONFIGURADO, 'Falta apps/web/.env (la clave de la sesión sintética sale de PUBLIC_SUPABASE_URL)');
  test.skip(({ browserName }) => browserName !== 'chromium', 'La cámara falsa es de Chromium');
  test.skip(({ isMobile }) => !isMobile, 'La captura es de la PWA móvil');

  test('pendiente por red al aceptar el aviso nuevo: el payload pasa al aviso aceptado sin perder la espera y, al volver la red, la ingesta sale con él', async ({ page }) => {
    const v1 = avisoSintetico('e2e-v1');
    const v2 = avisoSintetico('e2e-v2');
    const servidor = await prepararCaptura(page, v1);
    servidor.red = 'caida';

    await page.goto('/reportar');
    await aceptarAviso(page, v1);
    await tomarFotoYRevisar(page);
    const reporteId = await enviarQuedaPendiente(page);
    const cola = page.getByTestId('cola-pendientes');
    await expect(cola).toHaveAttribute('data-motivo', 'red');
    const guardada = await leerEntradaCola(page, reporteId);
    expect(guardada).toMatchObject({ estado: 'pendiente', ultimo_tipo: 'red', payload: { reporte_id: reporteId, aviso_legal_id: v1.id, consentimiento_hash: v1.sha256 } });
    const evidencias = guardada?.payload.evidencias ?? [];
    expect(evidencias).toHaveLength(1);

    // El aviso v2 entra en vigor (v1 deja de valer) con la red todavía caída; la persona vuelve a /reportar.
    servidor.vigente = v2;
    await page.reload();
    await expect(page.getByTestId('paso-consentimiento')).toHaveAttribute('data-version', v2.version, { timeout: 30_000 });
    await expect(cola).toHaveAttribute('data-cantidad', '1');
    await esperarEntradaEnEspera(page, reporteId);
    const antesDeAceptar = servidor.respuestas.length;
    await aceptarAviso(page, v2);

    // Reestampa: el mismo reporte, con su foto, lleva ahora el aviso aceptado y sigue esperando la red.
    await expect
      .poll(async () => {
        const e = await leerEntradaCola(page, reporteId);
        return e && { estado: e.estado, ultimo_tipo: e.ultimo_tipo, aviso: e.payload.aviso_legal_id, hash: e.payload.consentimiento_hash };
      }, { message: 'la entrada pendiente por red lleva el aviso aceptado', timeout: 15_000 })
      .toEqual({ estado: 'pendiente', ultimo_tipo: 'red', aviso: v2.id, hash: v2.sha256 });
    expect((await leerEntradaCola(page, reporteId))?.payload.evidencias, 'la captura no cambia').toEqual(evidencias);
    await expect(cola).toHaveAttribute('data-motivo', 'red');

    // Vuelve la red: la ingesta sale con el aviso vigente y la entrada deja el dispositivo.
    servidor.red = 'normal';
    await page.evaluate(() => window.dispatchEvent(new Event('online')));
    await expect(cola).toHaveCount(0, { timeout: 30_000 });
    expect(await leerEntradaCola(page, reporteId)).toBeNull();

    const aceptadas = servidor.respuestas.filter((r) => r.estado === 200);
    expect(aceptadas).toHaveLength(1);
    expect(aceptadas[0]?.cuerpo).toMatchObject({ p_reporte_id: reporteId, p_aviso_legal_id: v2.id, p_consentimiento_hash: v2.sha256 });
    expect(aceptadas[0]?.cuerpo.p_evidencias.map((e) => e.hash_cliente)).toEqual(evidencias.map((e) => e.hash_cliente));
    const conAvisoAnterior = servidor.respuestas.slice(antesDeAceptar).filter((r) => r.cuerpo.p_aviso_legal_id !== v2.id || r.cuerpo.p_consentimiento_hash !== v2.sha256);
    expect(conAvisoAnterior, 'después de aceptar v2 ninguna ingesta sale con el aviso anterior').toEqual([]);
    expect(servidor.respuestas.filter((r) => r.estado === 400), 'la base nunca rechaza el consentimiento').toEqual([]);
    expect(servidor.subidas, 'un solo original, en la ruta declarada').toEqual(evidencias.map((e) => e.ruta_storage));
    expect(servidor.medicion, 'sin decisión de privacidad no se mide').toEqual([]);
  });

  test('rechazada por el aviso anterior con el nuevo ya aceptado en el dispositivo: abrir /reportar la reestampa y la reenvía sin volver a pedir el aviso', async ({ page }) => {
    const v1 = avisoSintetico('e2e-v1');
    const v2 = avisoSintetico('e2e-v2');
    const servidor = await prepararCaptura(page, v1);

    await page.goto('/reportar');
    await aceptarAviso(page, v1);
    await tomarFotoYRevisar(page);
    // El aviso v2 entra en vigor mientras la persona revisa: la base rechaza el consentimiento con v1.
    servidor.vigente = v2;
    const reporteId = await enviarQuedaPendiente(page);
    await expect(page.getByTestId('recibo-aviso')).toContainText('El aviso de tratamiento de datos cambió');
    await expect(page.getByTestId('recibo-aviso')).toContainText('ING-CON-AVISO');
    const cola = page.getByTestId('cola-pendientes');
    await expect(cola).toHaveAttribute('data-motivo', 'consentimiento');
    const bloqueada = await leerEntradaCola(page, reporteId);
    expect(bloqueada).toMatchObject({ estado: 'error', ultimo_tipo: 'consentimiento', ultimo_codigo: 'ING-CON-AVISO', payload: { aviso_legal_id: v1.id, consentimiento_hash: v1.sha256 } });
    expect(servidor.respuestas.map((r) => r.motivo)).toEqual(['aviso_legal_no_vigente']);
    const evidencias = bloqueada?.payload.evidencias ?? [];

    // En este dispositivo v2 ya está aceptado y la captura sigue rechazada con v1 (la aceptación no la reestampó: otra
    // pestaña con una versión anterior de la app u otra sesión). Abrir /reportar basta.
    await registrarAceptacion(page, v2);
    await page.reload();
    await expect(page.getByTestId('indicador-pasos')).toHaveAttribute('data-paso', '2', { timeout: 30_000 });
    await expect(page.getByTestId('paso-consentimiento'), 'el aviso vigente ya está aceptado: no se vuelve a pedir').toHaveCount(0);
    await expect(cola).toHaveCount(0, { timeout: 30_000 });
    expect(await leerEntradaCola(page, reporteId)).toBeNull();

    expect(servidor.respuestas.map((r) => r.motivo)).toEqual(['aviso_legal_no_vigente', 'aceptado']);
    expect(servidor.respuestas[1]?.cuerpo).toMatchObject({ p_reporte_id: reporteId, p_aviso_legal_id: v2.id, p_consentimiento_hash: v2.sha256 });
    expect(servidor.subidas, 'un solo original, en la ruta declarada').toEqual(evidencias.map((e) => e.ruta_storage));
    expect(servidor.medicion, 'sin decisión de privacidad no se mide').toEqual([]);
  });

  test('rechazada porque el aviso cambió durante la captura: «Reportar otra» muestra el aviso vigente y, al aceptarlo, la captura rechazada se reenvía con él', async ({ page }) => {
    const v1 = avisoSintetico('e2e-v1');
    const v2 = avisoSintetico('e2e-v2');
    const servidor = await prepararCaptura(page, v1);

    await page.goto('/reportar');
    await aceptarAviso(page, v1);
    await tomarFotoYRevisar(page);
    servidor.vigente = v2;
    const reporteId = await enviarQuedaPendiente(page);
    const cola = page.getByTestId('cola-pendientes');
    await expect(cola).toHaveAttribute('data-motivo', 'consentimiento');
    const evidencias = (await leerEntradaCola(page, reporteId))?.payload.evidencias ?? [];

    await page.getByTestId('btn-reportar-otra').click();
    await aceptarAviso(page, v2);
    await expect(cola).toHaveCount(0, { timeout: 30_000 });
    expect(await leerEntradaCola(page, reporteId)).toBeNull();

    expect(servidor.respuestas.map((r) => r.motivo)).toEqual(['aviso_legal_no_vigente', 'aceptado']);
    expect(servidor.respuestas[1]?.cuerpo).toMatchObject({ p_reporte_id: reporteId, p_aviso_legal_id: v2.id, p_consentimiento_hash: v2.sha256 });
    expect(servidor.subidas, 'un solo original, en la ruta declarada').toEqual(evidencias.map((e) => e.ruta_storage));
    expect(servidor.medicion, 'sin decisión de privacidad no se mide').toEqual([]);
  });
});

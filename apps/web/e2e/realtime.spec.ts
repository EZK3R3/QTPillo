import { expect as expectBase, test, devices } from '@playwright/test';
import { createClient } from '@supabase/supabase-js';

import {
  ADAPTADOR_DECISION,
  ANON_KEY,
  API_URL,
  CREDENCIALES,
  MOTIVO_SKIP_REALTIME,
  POLLING_MS,
  REPORTE_REALTIME,
  URL_SUPABASE,
  UUID,
  entrarValidador,
  estadoDelExpediente,
  rechazarExpediente,
  tieneCredencial,
} from './fixtures/decision-real';

/**
 * E11.2 — una decisión registrada por el validador llega por Realtime (`postgres_changes` sobre `public.reportes`,
 * filtrado por `autor_id`) a la sesión del ciudadano autor, que tiene `/mis-reportes` abierto en otro contexto del
 * navegador y no recarga. Necesita un expediente REAL `en_revision` del ciudadano e2e (segundo id de
 * `QX_E2E_REPORTE_EN_REVISION=id1,id2`; el primero lo consume `decision-real.spec.ts`): sin él se omite con motivo
 * y no crea expedientes por otros medios. Consume dos inicios de sesión (ciudadano en Node, validador en pantalla).
 * El cambio debe verse antes de `PUBLIC_POLLING_MS`: así se distingue Realtime del sondeo de respaldo.
 */

const expect = expectBase.configure({ timeout: 20_000 });

test.describe('la decisión llega por Realtime a la sesión del ciudadano (E11.2)', () => {
  test.skip(() => !REPORTE_REALTIME, MOTIVO_SKIP_REALTIME);
  test.skip(() => !URL_SUPABASE || !ANON_KEY, 'Falta apps/web/.env');
  test.skip(() => !tieneCredencial('VALIDADOR') || !tieneCredencial('CIUDADANO'), 'Faltan credenciales del validador o del ciudadano e2e');
  test.skip(({ isMobile }) => isMobile, 'Una sola corrida: el spec abre sus propios contextos móvil (ciudadano) y escritorio (validador)');

  test('el ciudadano ve pasar su reporte de «En revisión» a «No procede» sin recargar, antes del intervalo de sondeo', async ({ browser, request }) => {
    test.setTimeout(180_000);
    expect(REPORTE_REALTIME, 'el segundo id de QX_E2E_REPORTE_EN_REVISION debe ser un uuid').toMatch(UUID);
    if (ADAPTADOR_DECISION === 'api') {
      const salud = await request.get(`${API_URL}/v1/salud`).catch(() => null);
      test.skip(!salud?.ok(), `La API de custodia no responde en ${API_URL}/v1/salud: levanta services/api antes de la decisión real`);
    }

    // Sesión del ciudadano en Node (1 inicio): el expediente debe ser suyo (Realtime filtra por autor_id) y estar en revisión.
    const cliente = createClient(URL_SUPABASE, ANON_KEY, { auth: { persistSession: false, autoRefreshToken: false } });
    const { data, error } = await cliente.auth.signInWithPassword({
      email: CREDENCIALES['E2E_CIUDADANO_EMAIL'] ?? '',
      password: CREDENCIALES['E2E_CIUDADANO_PASSWORD'] ?? '',
    });
    if (error || !data.session) throw new Error(`No se pudo iniciar la sesión e2e del ciudadano: ${error?.message ?? 'sin sesión'}`);
    const { data: fila, error: errorFila } = await cliente.from('v_mis_reportes').select('reporte_id, estado').eq('reporte_id', REPORTE_REALTIME).maybeSingle();
    if (errorFila) throw new Error(`v_mis_reportes: ${errorFila.message}`);
    test.skip(!fila, 'El expediente designado no pertenece al ciudadano e2e: Realtime solo entrega los reportes del autor');
    test.skip(fila?.estado !== 'en_revision', `El expediente designado está en «${String(fila?.estado)}», no en revisión`);

    const ciudadano = await browser.newContext({ ...devices['Pixel 7'], locale: 'es-CO', timezoneId: 'America/Bogota' });
    const validador = await browser.newContext({ ...devices['Desktop Chrome'], locale: 'es-CO', timezoneId: 'America/Bogota' });
    try {
      const paginaCiudadano = await ciudadano.newPage();
      const ref = new URL(URL_SUPABASE).hostname.split('.')[0];
      await paginaCiudadano.addInitScript(
        ([clave, valor]) => {
          if (!localStorage.getItem(clave)) localStorage.setItem(clave, valor);
        },
        [`sb-${ref}-auth-token`, JSON.stringify(data.session)] as const,
      );
      await paginaCiudadano.goto('/mis-reportes');
      const item = paginaCiudadano.locator(`[data-reporte-id="${REPORTE_REALTIME}"]`);
      await expect(item).toBeVisible({ timeout: 30_000 });
      await expect(item.getByTestId('badge-estado')).toHaveText('En revisión');
      await expect(paginaCiudadano.getByTestId('modo-actualizacion')).toHaveAttribute('data-modo', 'realtime', { timeout: 20_000 });

      // El validador decide en otro contexto (1 inicio por pantalla).
      const paginaValidador = await validador.newPage();
      await entrarValidador(paginaValidador, `/backoffice/${REPORTE_REALTIME}`);
      expect(await estadoDelExpediente(paginaValidador)).toBe('En revisión');
      const inicio = Date.now();
      await rechazarExpediente(paginaValidador, REPORTE_REALTIME);

      // El ciudadano recibe el cambio sin recargar y antes de que el sondeo de respaldo pudiera actuar.
      await expect(item.getByTestId('badge-estado')).toHaveText('No procede', { timeout: Math.min(POLLING_MS - 5_000, 25_000) });
      const transcurrido = Date.now() - inicio;
      expect(transcurrido, 'el cambio llegó antes del intervalo de sondeo').toBeLessThan(POLLING_MS);
      await expect(paginaCiudadano.getByTestId('modo-actualizacion')).toHaveAttribute('data-modo', 'realtime');
      test.info().annotations.push({ type: 'realtime', description: `cambio recibido en ${transcurrido} ms (pollingMs=${POLLING_MS})` });

      // El ciudadano nunca ve score ni señales, tampoco tras la decisión.
      expect(await paginaCiudadano.getByTestId('pantalla-mis-reportes').innerText()).not.toMatch(/score|puntaje|señal/i);
    } finally {
      await ciudadano.close();
      await validador.close();
    }
  });
});

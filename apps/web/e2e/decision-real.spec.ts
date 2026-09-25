import AxeBuilder from '@axe-core/playwright';
import { expect as expectBase, test } from '@playwright/test';

import {
  ADAPTADOR_DECISION,
  API_URL,
  MOTIVO_SKIP_DECISION,
  REPORTE_DECISION,
  URL_SUPABASE,
  UUID,
  entrarValidador,
  estadoDelExpediente,
  rechazarExpediente,
  tieneCredencial,
} from './fixtures/decision-real';

/**
 * E11.3 — decisión humana sobre un expediente REAL `en_revision` del simulador en qtpillo-development, con la
 * cuenta del validador e2e. El expediente lo designa quien corre la suite (`QX_E2E_REPORTE_EN_REVISION=<id>`):
 * sin la variable el spec se omite con motivo y no crea expedientes por otros medios. La decisión es
 * irreversible: rechaza con categoría «No es una infracción», exige UNA sola escritura (POST a la API con firma y
 * sello cuando `PUBLIC_DECISION_ADAPTADOR=api`; INSERT en `decisiones` con aviso «sin firma» con `insert`) y,
 * al recargar, el expediente queda «Rechazado» (etiqueta del personal) con la decisión registrada y sin acciones disponibles.
 */

const expect = expectBase.configure({ timeout: 20_000 });
const IMPACTOS_SERIOS = new Set(['serious', 'critical']);

test.describe('decisión real sobre un expediente en_revision del simulador (E11.3)', () => {
  test.skip(() => !REPORTE_DECISION, MOTIVO_SKIP_DECISION);
  test.skip(() => !URL_SUPABASE, 'Falta apps/web/.env');
  test.skip(() => !tieneCredencial('VALIDADOR'), 'Faltan credenciales del validador e2e');
  test.skip(({ isMobile }) => isMobile, 'El backoffice se prueba en escritorio');

  test('el validador rechaza el expediente designado: una sola escritura, resultado con firma y sello (api) o aviso sin firma (insert), estado «Rechazado» al recargar', async ({ page, request }) => {
    test.setTimeout(150_000);
    expect(REPORTE_DECISION, 'QX_E2E_REPORTE_EN_REVISION debe ser un uuid').toMatch(UUID);
    if (ADAPTADOR_DECISION === 'api') {
      const salud = await request.get(`${API_URL}/v1/salud`).catch(() => null);
      test.skip(!salud?.ok(), `La API de custodia no responde en ${API_URL}/v1/salud: levanta services/api antes de la decisión real`);
    }
    const errores: string[] = [];
    page.on('console', (m) => {
      if (m.type() === 'error') errores.push(m.text());
    });
    page.on('pageerror', (e) => errores.push(e.message));

    await entrarValidador(page, `/backoffice/${REPORTE_DECISION}`);
    const estado = await estadoDelExpediente(page);
    test.skip(estado !== 'En revisión', `El expediente designado está en «${estado}», no en revisión: designa otro con QX_E2E_REPORTE_EN_REVISION`);
    await expect(page.getByTestId('decision-previa')).toHaveCount(0);
    for (const accion of ['btn-aprobar', 'btn-rechazar', 'btn-devolver', 'btn-duplicado']) await expect(page.getByTestId(accion)).toBeEnabled();

    await rechazarExpediente(page, REPORTE_DECISION);
    test.info().annotations.push({ type: 'decision', description: `rechazar vía ${ADAPTADOR_DECISION} sobre ${REPORTE_DECISION}` });
    // Los errores de consola se evalúan ANTES de axe: axe-core dispara a propósito la CSP (connect-src).
    expect(errores).toEqual([]);

    // Al recargar, la base manda: estado «Rechazado» (etiqueta del personal), la decisión aparece registrada y ya no hay acciones.
    await page.reload();
    expect(await estadoDelExpediente(page)).toBe('Rechazado');
    await expect(page.getByTestId('decision-previa')).toHaveCount(1);
    await expect(page.getByTestId('decision-previa')).toContainText('Rechazar');
    await expect(page.getByTestId('decision-previa')).toContainText('No es una infracción');
    await expect(page.getByTestId('decision-no-disponible')).toBeVisible();
    await expect(page.getByTestId('formulario-decision')).toHaveCount(0);

    const resultado = await new AxeBuilder({ page }).withTags(['wcag2a', 'wcag2aa', 'wcag21aa']).analyze();
    expect(resultado.violations.filter((v) => IMPACTOS_SERIOS.has(v.impact ?? '')).map((v) => v.id)).toEqual([]);
  });
});

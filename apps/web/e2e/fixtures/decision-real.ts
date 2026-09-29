import { existsSync, readFileSync } from 'node:fs';

import { expect, type Page } from '@playwright/test';

import { credencialesE2e, entornoWeb } from './configuracion-local';

/**
 * Apoyo de los e2e que deciden sobre un expediente REAL `en_revision` de qtpillo-development
 * (`decision-real.spec.ts`, E11.3; `realtime.spec.ts`, E11.2). Los expedientes los designa la persona que
 * corre la suite con `QX_E2E_REPORTE_EN_REVISION=<id>[,<id2>]` (los produce el simulador tras el paso G.4 del
 * change 2); sin la variable los specs se omiten con motivo y NUNCA crean expedientes por otros medios. La
 * decisión es irreversible (queda en la cadena de custodia): cada id sirve para una sola corrida.
 */

export function leerEnv(ruta: string): Record<string, string> {
  if (!existsSync(ruta)) return {};
  const valores: Record<string, string> = {};
  for (const linea of readFileSync(ruta, 'utf8').split(/\r?\n/)) {
    const limpia = linea.trim();
    const igual = limpia.indexOf('=');
    if (!limpia || limpia.startsWith('#') || igual < 1) continue;
    valores[limpia.slice(0, igual).trim()] = limpia.slice(igual + 1).trim().replace(/^['"]|['"]$/g, '');
  }
  return valores;
}

/** `apps/web/.env` con las `PUBLIC_*` del proceso por encima (un worktree solo tiene las del proceso). */
export const WEB = entornoWeb();
/** Usuarios e2e: `.env.web-e2e.local` o, en un worktree, las `E2E_*` de `source scripts/entorno.sh e2e`. */
export const CREDENCIALES = credencialesE2e();
export const URL_SUPABASE = WEB['PUBLIC_SUPABASE_URL'] ?? '';
export const ANON_KEY = WEB['PUBLIC_SUPABASE_ANON_KEY'] ?? '';
export const POLLING_MS = Number.parseInt(WEB['PUBLIC_POLLING_MS'] ?? '30000', 10) || 30_000;

/** Expedientes designados: el primero lo consume `decision-real.spec.ts`, el segundo `realtime.spec.ts`. */
const designados = (process.env['QX_E2E_REPORTE_EN_REVISION'] ?? '')
  .split(',')
  .map((v) => v.trim())
  .filter(Boolean);
export const REPORTE_DECISION = designados[0] ?? '';
export const REPORTE_REALTIME = designados[1] ?? '';

export const MOTIVO_SKIP_DECISION =
  'QX_E2E_REPORTE_EN_REVISION vacía: no hay expedientes en_revision del simulador en el remoto (change 2 G.4 pendiente) y no se crean por otros medios';
export const MOTIVO_SKIP_REALTIME =
  'QX_E2E_REPORTE_EN_REVISION sin segundo expediente (formato id1,id2): el primero lo consume decision-real.spec.ts; no hay expedientes en_revision del simulador en el remoto (change 2 G.4 pendiente) y no se crean por otros medios';

export const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

/** Misma regla que scripts/generar-environment.mjs (DA-22): `api` sin PUBLIC_API_URL cae en `insert`. */
export const ADAPTADOR_DECISION: 'api' | 'insert' = WEB['PUBLIC_DECISION_ADAPTADOR'] === 'api' && WEB['PUBLIC_API_URL'] ? 'api' : 'insert';
export const API_URL = (WEB['PUBLIC_API_URL'] ?? '').replace(/\/+$/, '');

export const MOTIVO_RECHAZO = 'Decisión del e2e sobre el expediente en_revision designado: las evidencias no muestran una infracción de tránsito.';

export function tieneCredencial(rol: 'ADMIN' | 'VALIDADOR' | 'CIUDADANO'): boolean {
  return Boolean(CREDENCIALES[`E2E_${rol}_EMAIL`] && CREDENCIALES[`E2E_${rol}_PASSWORD`]);
}

/** Inicio de sesión del validador por la pantalla `/entrar` (consume 1 de los 30 inicios por hora). */
export async function entrarValidador(page: Page, volver: string): Promise<void> {
  await page.goto(`/entrar?volver=${encodeURIComponent(volver)}`);
  await page.getByTestId('input-correo').fill(CREDENCIALES['E2E_VALIDADOR_EMAIL'] ?? '');
  await page.getByTestId('input-contrasena-entrar').fill(CREDENCIALES['E2E_VALIDADOR_PASSWORD'] ?? '');
  await page.getByTestId('btn-entrar').click();
}

/** Texto del chip de estado de la cabecera del expediente con la etiqueta del personal («En revisión», «Rechazado», …). */
export async function estadoDelExpediente(page: Page): Promise<string> {
  const cabecera = page.getByTestId('expediente-cabecera');
  await expect(cabecera).toBeVisible({ timeout: 30_000 });
  return (await cabecera.getByTestId('estado-chip').innerText()).trim();
}

export interface ResultadoRechazo {
  /** Rutas de las escrituras de decisión observadas (API o PostgREST): debe haber exactamente una. */
  readonly escrituras: string[];
}

/**
 * Rechaza el expediente abierto con categoría «No es una infracción» y `motivo`, confirma el diálogo y espera el
 * resultado. Con `api` exige firma y sello en pantalla; con `insert`, el aviso «sin firma».
 */
export async function rechazarExpediente(page: Page, reporteId: string, motivo = MOTIVO_RECHAZO): Promise<ResultadoRechazo> {
  const escrituras: string[] = [];
  page.on('request', (r) => {
    if (r.method() !== 'POST') return;
    const ruta = new URL(r.url()).pathname;
    if (/\/v1\/reportes\/[^/]+\/decisiones$/.test(ruta) || /\/rest\/v1\/decisiones$/.test(ruta)) escrituras.push(ruta);
  });

  await page.getByTestId('btn-rechazar').click();
  await expect(page.getByTestId('formulario-decision')).toBeVisible();
  await expect(page.getByTestId('btn-registrar-decision')).toBeDisabled();
  await page.getByTestId('select-categoria').selectOption('no_es_infraccion');
  await page.getByTestId('input-motivo').fill(motivo);
  await expect(page.getByTestId('decision-pendientes')).toHaveCount(0);
  await expect(page.getByTestId('btn-registrar-decision')).toBeEnabled();

  await page.getByTestId('btn-registrar-decision').click();
  const dialogo = page.getByTestId('dialogo-confirmacion');
  await expect(dialogo).toBeVisible();
  await expect(dialogo).toContainText(/cadena/i);
  await page.getByTestId('dialogo-confirmar').click();
  await expect(page.getByTestId('decision-resultado')).toBeVisible({ timeout: 30_000 });

  expect(escrituras, 'exactamente una escritura de decisión').toHaveLength(1);
  if (ADAPTADOR_DECISION === 'api') {
    expect(escrituras[0]).toBe(`/v1/reportes/${reporteId}/decisiones`);
    await expect(page.getByTestId('decision-firma')).toBeVisible();
    await expect(page.getByTestId('decision-sello')).toBeVisible();
    await expect(page.getByTestId('aviso-sin-firma')).toHaveCount(0);
  } else {
    expect(escrituras[0]).toMatch(/\/rest\/v1\/decisiones$/);
    await expect(page.getByTestId('aviso-sin-firma')).toBeVisible();
  }
  return { escrituras };
}

import { createHash } from 'node:crypto';
import { existsSync, readFileSync } from 'node:fs';
import { resolve } from 'node:path';

import { expect as expectBase, test, type Page } from '@playwright/test';

import { GALERIA_DEMO } from './fixtures/galeria';

/**
 * E2, E5 y E11 contra qtpillo-development, sin credenciales: abrir /mis-reportes crea una sesión
 * anónima (claim is_anonymous) cuyo perfiles.rol es «ciudadano»; /reportar reutiliza esa sesión, pide
 * el aviso vigente una sola vez (id + SHA-256 del texto guardados en el dispositivo) y, sin permiso de
 * cámara, muestra un mensaje accionable sin alternativa de archivo. La cámara se deniega de forma
 * determinista sustituyendo getUserMedia. Crea UNA sesión anónima por corrida y no escribe reportes.
 */

const expect = expectBase.configure({ timeout: 30_000 });

function leerEnv(ruta: string): Record<string, string> {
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

const web = leerEnv(resolve(process.cwd(), '.env'));
const URL_SUPABASE = web['PUBLIC_SUPABASE_URL'] ?? '';
const ANON = web['PUBLIC_SUPABASE_ANON_KEY'] ?? '';
const configurado = Boolean(URL_SUPABASE && ANON);

interface SesionGuardada {
  readonly access_token: string;
  readonly user: { readonly id: string; readonly is_anonymous?: boolean };
}

async function sesionDelNavegador(page: Page): Promise<SesionGuardada | null> {
  const clave = `sb-${new URL(URL_SUPABASE).hostname.split('.')[0]}-auth-token`;
  const crudo = await page.evaluate((k) => localStorage.getItem(k), clave);
  return crudo ? (JSON.parse(crudo) as SesionGuardada) : null;
}

function reclamos(jwt: string): Record<string, unknown> {
  return JSON.parse(Buffer.from(jwt.split('.')[1] ?? '', 'base64url').toString('utf8')) as Record<string, unknown>;
}

test.describe('sesión anónima, consentimiento y cámara denegada (E2, E5, E11)', () => {
  test.skip(() => !configurado, 'Falta apps/web/.env');
  test.skip(({ isMobile }) => !isMobile, 'Solo en el proyecto móvil (PWA ciudadana): cada corrida crea una sesión anónima en el remoto');

  test('/mis-reportes crea la sesión anónima con rol ciudadano; /reportar la reutiliza, pide el aviso una vez y sin cámara da un mensaje accionable', async ({ page, request }) => {
    await page.addInitScript(() => {
      Object.defineProperty(navigator, 'mediaDevices', {
        configurable: true,
        value: { getUserMedia: () => Promise.reject(new DOMException('Permiso denegado en la prueba', 'NotAllowedError')) },
      });
    });

    // E2: abrir /mis-reportes crea la sesión anónima.
    await page.goto('/mis-reportes');
    await expect(page.getByTestId('estado-vacio').or(page.getByTestId('lista-reportes'))).toBeVisible();
    await expect.poll(async () => (await sesionDelNavegador(page))?.user.id ?? null).not.toBeNull();
    const sesion = await sesionDelNavegador(page);
    if (!sesion) throw new Error('sin sesión en el navegador');
    expect(sesion.user.is_anonymous).toBe(true);
    expect(reclamos(sesion.access_token)).toMatchObject({ sub: sesion.user.id, is_anonymous: true, role: 'authenticated' });
    await expect(page.getByTestId('vincular-correo')).toBeVisible();

    // E2 / E11: el perfil de esa sesión es ciudadano (leído con su propio JWT; la RLS decide).
    const perfil = await request.get(`${URL_SUPABASE}/rest/v1/perfiles?select=rol&id=eq.${sesion.user.id}`, {
      headers: { apikey: ANON, Authorization: `Bearer ${sesion.access_token}` },
    });
    expect(perfil.ok()).toBe(true);
    expect(await perfil.json()).toEqual([{ rol: 'ciudadano' }]);

    // E5: el aviso vigente y la huella de su texto.
    const avisos = await request.get(`${URL_SUPABASE}/rest/v1/avisos_legales?select=id,sha256,contenido_md&vigente_hasta=is.null`, {
      headers: { apikey: ANON },
    });
    expect(avisos.ok()).toBe(true);
    const [aviso] = (await avisos.json()) as { id: string; sha256: string; contenido_md: string }[];
    if (!aviso) throw new Error('sin aviso vigente en el remoto');
    const huella = createHash('sha256').update(aviso.contenido_md, 'utf8').digest('hex');
    expect(huella).toBe(aviso.sha256);

    // /reportar reutiliza la sesión y pide el aviso en un dispositivo que nunca lo aceptó.
    await page.goto('/reportar');
    await expect(page.getByTestId('btn-consentir')).toBeVisible();
    await expect(page.getByTestId('indicador-pasos')).toHaveAttribute('data-paso', '1');
    expect((await sesionDelNavegador(page))?.user.id).toBe(sesion.user.id);
    await page.getByTestId('btn-consentir').click();
    const guardado = JSON.parse((await page.evaluate(() => localStorage.getItem('qtpillo.consentimiento'))) ?? '{}') as Record<string, unknown>;
    expect(guardado).toMatchObject({ aviso_legal_id: aviso.id, sha256: huella });

    // E5: sin cámara, mensaje accionable, disparador bloqueado y sin selector de archivos (salvo la galería del modo
    // demo, DA-61: con PUBLIC_CAPTURA_GALERIA=demo hay uno, sin `capture`).
    await expect(page.getByTestId('indicador-pasos')).toHaveAttribute('data-paso', '2');
    const sinCamara = page.getByTestId('camara-no-disponible');
    await expect(sinCamara).toContainText('La cámara está bloqueada para esta página');
    await expect(sinCamara).toContainText('Permitir');
    await expect(sinCamara.getByRole('button', { name: 'Intentar de nuevo' })).toBeVisible();
    await expect(page.getByTestId('instruccion-captura')).toHaveText('Necesitamos la cámara para tomar la foto');
    await expect(page.getByTestId('btn-disparar')).toBeDisabled();
    await expect(page.locator('input[type="file"]')).toHaveCount(GALERIA_DEMO ? 1 : 0);
    await expect(page.locator('input[type="file"][capture]')).toHaveCount(0);

    // E5: el aviso aceptado no se vuelve a pedir en este dispositivo; la sesión sigue siendo la misma.
    await page.reload();
    await expect(page.getByTestId('indicador-pasos')).toHaveAttribute('data-paso', '2');
    await expect(page.getByTestId('btn-consentir')).toHaveCount(0);
    expect((await sesionDelNavegador(page))?.user.id).toBe(sesion.user.id);
  });
});

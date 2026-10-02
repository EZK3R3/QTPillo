import { createHash } from 'node:crypto';

import { expect as expectBase, test, type Page } from '@playwright/test';

import { entornoWeb } from './fixtures/configuracion-local';
import { GALERIA_DEMO } from './fixtures/galeria';

/**
 * E2, E5 y E11 contra qtpillo-development, sin credenciales: abrir /mis-reportes no crea ninguna sesión (es de solo
 * lectura y el cupo de sesiones anónimas por IP queda para quien reporta); /reportar crea la sesión anónima (claim
 * is_anonymous) cuyo perfiles.rol es «ciudadano», pide el aviso vigente una sola vez (id + SHA-256 del texto y el uid
 * de la sesión, guardados en el dispositivo) y, sin permiso de cámara, muestra un mensaje accionable sin alternativa
 * de archivo; después /mis-reportes la usa. La cámara se deniega de forma determinista sustituyendo getUserMedia.
 * Crea UNA sesión anónima por corrida y no escribe reportes.
 */

const expect = expectBase.configure({ timeout: 30_000 });

const web = entornoWeb();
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

  test('/mis-reportes no crea sesión; /reportar crea la anónima con rol ciudadano, pide el aviso una vez y sin cámara da un mensaje accionable', async ({ page, request }) => {
    await page.addInitScript(() => {
      Object.defineProperty(navigator, 'mediaDevices', {
        configurable: true,
        value: { getUserMedia: () => Promise.reject(new DOMException('Permiso denegado en la prueba', 'NotAllowedError')) },
      });
    });

    // E2: abrir /mis-reportes sin sesión muestra el estado vacío y no crea ninguna.
    const altasAnonimas: string[] = [];
    page.on('request', (peticion) => {
      if (peticion.method() === 'POST' && /\/auth\/v1\/signup/.test(peticion.url())) altasAnonimas.push(peticion.url());
    });
    await page.goto('/mis-reportes');
    await expect(page.getByTestId('mis-reportes-vacio')).toHaveAttribute('data-sin-sesion', 'true');
    expect(await sesionDelNavegador(page)).toBeNull();
    expect(altasAnonimas).toEqual([]);

    // E2: /reportar crea la sesión anónima.
    await page.goto('/reportar');
    await expect(page.getByTestId('btn-consentir')).toBeVisible();
    await expect.poll(async () => (await sesionDelNavegador(page))?.user.id ?? null).not.toBeNull();
    const sesion = await sesionDelNavegador(page);
    if (!sesion) throw new Error('sin sesión en el navegador');
    expect(sesion.user.is_anonymous).toBe(true);
    expect(reclamos(sesion.access_token)).toMatchObject({ sub: sesion.user.id, is_anonymous: true, role: 'authenticated' });
    expect(altasAnonimas).toHaveLength(1);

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

    // /reportar pide el aviso en un dispositivo que nunca lo aceptó; la aceptación queda atada a esta sesión.
    await expect(page.getByTestId('indicador-pasos')).toHaveAttribute('data-paso', '1');
    await page.getByTestId('btn-consentir').click();
    const guardado = JSON.parse((await page.evaluate(() => localStorage.getItem('qtpillo.consentimiento'))) ?? '{}') as Record<string, unknown>;
    expect(guardado).toMatchObject({ aviso_legal_id: aviso.id, sha256: huella, uid: sesion.user.id });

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

    // Con la sesión ya creada, /mis-reportes la usa (sin otra alta) e invita a crear una cuenta para no perder los reportes.
    await page.goto('/mis-reportes');
    await expect(page.getByTestId('invitacion-cuenta')).toBeVisible();
    await expect(page.getByTestId('lnk-crear-cuenta-invitacion')).toHaveAttribute('href', /^\/crear-cuenta/);
    expect((await sesionDelNavegador(page))?.user.id).toBe(sesion.user.id);
    expect(altasAnonimas).toHaveLength(1);
  });
});

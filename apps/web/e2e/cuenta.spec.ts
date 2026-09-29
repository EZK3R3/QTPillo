import { expect, test } from '@playwright/test';

import { interceptarAuthCredenciales, inyectarSesion, sesionGuardada } from './fixtures/auth-credenciales';
import { CONFIGURADO, historialSintetico, sembrarDecisionPrivacidad, violacionesTresModos } from './fixtures/portal-ciudadano';

/**
 * `/mi-cuenta` (DA-18, DA-76) por estado de la sesión, en el proyecto móvil y en el grupo B1: Auth y PostgREST simulados
 * por `fixtures/auth-credenciales.ts`, sin inicios de sesión reales ni correos. La pantalla no tiene formularios de
 * acceso ni de código: sin sesión enlaza a `/ingresar` y `/crear-cuenta`; con la sesión anónima invita a crear la cuenta;
 * con el correo por confirmar lleva a terminar el alta; con cuenta muestra el correo enmascarado, el cambio de
 * contraseña, las sesiones y cómo eliminar la cuenta. Abrirla nunca crea una sesión. Los flujos de alta, entrada,
 * cambio de contraseña y cierre de sesión con sus peticiones exactas están en `credenciales.spec.ts`.
 */

const CORREO = 'persona.sintetica@example.com';
const CORREO_ENMASCARADO = 'p***a@example.com';
const CONTRASENA = 'Brisa-Andina-2026';

test.describe('cuenta ciudadana /mi-cuenta por estado (DA-18, DA-76)', () => {
  test.skip(() => !CONFIGURADO, 'Falta apps/web/.env (la clave de la sesión sintética sale de PUBLIC_SUPABASE_URL)');
  test.skip(({ isMobile }) => !isMobile, 'La cuenta ciudadana se prueba en el proyecto móvil (PWA)');
  test.describe.configure({ timeout: 90_000 });

  test('sin sesión: no crea sesión ni llama a Auth; enlaza a iniciar sesión y crear cuenta, sin formularios de código; axe tres modos', async ({ page }) => {
    const servidor = await interceptarAuthCredenciales(page);
    await sembrarDecisionPrivacidad(page);
    await page.goto('/mi-cuenta');
    await expect(page.getByTestId('estado-cuenta')).toHaveAttribute('data-estado', 'sin_sesion');
    await expect(page.getByTestId('lnk-ingresar-mi-cuenta')).toHaveAttribute('href', '/ingresar?volver=%2Fmi-cuenta');
    await expect(page.getByTestId('lnk-crear-cuenta-mi-cuenta')).toHaveAttribute('href', '/crear-cuenta?volver=%2Fmi-cuenta');
    await expect(page.getByTestId('pantalla-mi-cuenta')).toContainText('Puedes reportar sin cuenta');
    for (const retirado of ['form-entrar-cuenta', 'form-codigo-cuenta', 'input-codigo-cuenta', 'captcha']) {
      await expect(page.getByTestId(retirado), retirado).toHaveCount(0);
    }
    await page.waitForLoadState('networkidle');
    expect(servidor.escrituras(), 'abrir /mi-cuenta no llama a Auth').toEqual([]);
    expect(await sesionGuardada(page)).toBeNull();
    expect(await violacionesTresModos(page)).toEqual([]);

    await page.getByTestId('lnk-ingresar-mi-cuenta').click();
    await expect(page).toHaveURL(/\/ingresar\?volver=%2Fmi-cuenta$/);
    await expect(page.getByTestId('pantalla-ingresar')).toBeVisible();
  });

  test('con sesión anónima: «Mi cuenta» desde Mis reportes muestra el estado anónimo con la invitación a crear la cuenta; sin otra sesión', async ({ page }) => {
    const servidor = await interceptarAuthCredenciales(page, { filas: historialSintetico() });
    await inyectarSesion(page, servidor.sesionPersistida(servidor.agregarAnonimo()));
    await sembrarDecisionPrivacidad(page);
    await page.goto('/mis-reportes');
    await expect(page.getByTestId('invitacion-cuenta')).toContainText('Crea tu cuenta para conservar tus 7 reportes');
    await expect(page.getByTestId('nav-mi-cuenta')).toHaveAttribute('href', '/mi-cuenta');
    await page.getByTestId('nav-mi-cuenta').click();

    await expect(page).toHaveURL(/\/mi-cuenta$/);
    await expect(page.getByTestId('estado-cuenta')).toHaveAttribute('data-estado', 'anonima');
    const invitacion = page.getByTestId('pantalla-mi-cuenta').getByTestId('invitacion-cuenta');
    await expect(invitacion).toBeVisible();
    await expect(invitacion.getByTestId('lnk-crear-cuenta-invitacion')).toHaveAttribute('href', '/crear-cuenta?volver=%2Fmi-cuenta');
    await expect(invitacion.getByTestId('lnk-ingresar-invitacion')).toHaveAttribute('href', '/ingresar?volver=%2Fmi-cuenta');
    await expect(page.getByTestId('btn-cerrar-sesion-cuenta')).toHaveCount(0);
    expect(servidor.altasAnonimas(), 'reutiliza la sesión anónima').toEqual([]);
    expect(await violacionesTresModos(page)).toEqual([]);
  });

  test('con el correo por confirmar: correo enmascarado y «Terminar de crear mi cuenta» reanuda /crear-cuenta en el código', async ({ page }) => {
    const servidor = await interceptarAuthCredenciales(page, { filas: historialSintetico().slice(0, 2) });
    const anonimo = servidor.agregarAnonimo();
    servidor.iniciarCambioCorreo(anonimo, CORREO);
    await inyectarSesion(page, servidor.sesionPersistida(anonimo));
    await sembrarDecisionPrivacidad(page);
    await page.goto('/mi-cuenta');
    await expect(page.getByTestId('estado-cuenta')).toHaveAttribute('data-estado', 'pendiente_confirmacion');
    await expect(page.getByTestId('correo-pendiente-cuenta')).toContainText(CORREO_ENMASCARADO);
    await expect(page.getByTestId('pantalla-mi-cuenta')).not.toContainText(CORREO);

    await page.getByTestId('lnk-continuar-alta-mi-cuenta').click();
    const pantalla = page.getByTestId('pantalla-crear-cuenta');
    await expect(pantalla).toHaveAttribute('data-paso', 'codigo');
    await expect(pantalla).toHaveAttribute('data-modo', 'conversion');
    await expect(page.getByTestId('form-codigo-cuenta')).toHaveAttribute('data-tipo', 'email_change');
    expect(servidor.escrituras(), 'reanudar no vuelve a pedir el correo').toEqual([]);
  });

  test('con correo: correo enmascarado, cambio de contraseña, sesiones y cómo eliminar la cuenta; sin «Ir al backoffice»; axe tres modos', async ({ page }) => {
    const servidor = await interceptarAuthCredenciales(page, { cuentas: [{ email: CORREO, password: CONTRASENA }] });
    await inyectarSesion(page, servidor.sesionPersistida(servidor.porCorreo(CORREO)?.uid ?? ''));
    await sembrarDecisionPrivacidad(page);
    await page.goto('/mi-cuenta');
    await expect(page.getByTestId('estado-cuenta')).toHaveAttribute('data-estado', 'con_correo');
    await expect(page.getByTestId('correo-cuenta')).toHaveText(CORREO_ENMASCARADO);
    await expect(page.getByTestId('cambiar-contrasena')).toBeVisible();
    await expect(page.getByTestId('lnk-recuperar-cambiar')).toHaveAttribute('href', /^\/recuperar-contrasena/);
    await expect(page.getByTestId('btn-cerrar-sesion-cuenta')).toBeVisible();
    await expect(page.getByTestId('btn-cerrar-sesion-todos')).toBeVisible();
    await expect(page.getByTestId('eliminar-cuenta')).toContainText('Eliminar tu cuenta');
    await expect(page.getByTestId('btn-ir-backoffice')).toHaveCount(0);
    await expect(page.getByTestId('invitacion-cuenta')).toHaveCount(0);
    await page.waitForLoadState('networkidle');
    expect(servidor.escrituras(), 'abrir /mi-cuenta no llama a Auth').toEqual([]);
    expect(await violacionesTresModos(page)).toEqual([]);
  });

  test('sin sesión, la portada enlaza a «Iniciar sesión» (/ingresar) sin crear sesión', async ({ page }) => {
    const servidor = await interceptarAuthCredenciales(page);
    await sembrarDecisionPrivacidad(page);
    await page.goto('/');
    await expect(page.getByTestId('nav-mi-cuenta')).toHaveAttribute('href', '/ingresar');
    await expect(page.getByTestId('nav-mi-cuenta')).toHaveText('Iniciar sesión');
    await page.getByTestId('nav-mi-cuenta').click();
    await expect(page.getByTestId('pantalla-ingresar')).toBeVisible();
    expect(await sesionGuardada(page)).toBeNull();
    expect(servidor.altasAnonimas()).toEqual([]);
  });
});

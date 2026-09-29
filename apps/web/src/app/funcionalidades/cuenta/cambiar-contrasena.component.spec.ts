import { signal } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { provideRouter } from '@angular/router';
import { vi } from 'vitest';

import { SesionService } from '../../compartido/clientes/sesion.service';
import { CARGADOR_CONTRASENAS_COMUNES } from '../credenciales/campo-contrasena.component';
import { MENSAJES_ERROR } from '../credenciales/credenciales.logica';
import { CambiarContrasenaComponent, MENSAJE_CONTRASENA_CAMBIADA, MENSAJE_FALTA_ACTUAL } from './cambiar-contrasena.component';

/**
 * AC-09 E9.1 / E9.2 — cambiar la contraseña desde Mi cuenta: la nueva se valida antes de Auth, se manda la actual,
 * «Cerramos tu sesión en los demás dispositivos», la actual incorrecta queda en su campo con el enlace a recuperar.
 */

const ACTUAL = 'Brisa-Andina-2026';
const NUEVA = 'Cumbre-Nevada-2027';
const COMUNES: ReadonlySet<string> = new Set(['contrasena']);

async function montar() {
  const fijarContrasena = vi.fn(async (_nueva: string, _actual?: string): Promise<void> => undefined);
  const sesion = { usuario: signal({ id: 'u-1', is_anonymous: false, email: 'persona@example.com' }), fijarContrasena };
  TestBed.configureTestingModule({
    providers: [
      provideRouter([]),
      { provide: SesionService, useValue: sesion },
      { provide: CARGADOR_CONTRASENAS_COMUNES, useValue: async () => COMUNES },
    ],
  });
  const fixture = TestBed.createComponent(CambiarContrasenaComponent);
  const cambio = vi.fn();
  fixture.componentInstance.cambio.subscribe(cambio);
  await fixture.whenStable();
  const raiz = fixture.nativeElement as HTMLElement;
  const porTestid = (id: string) => raiz.querySelector<HTMLElement>(`[data-testid="${id}"]`);
  const refrescar = async () => {
    await new Promise<void>((resolver) => setTimeout(resolver, 0));
    fixture.detectChanges();
    await fixture.whenStable();
  };
  /** Como en el navegador, la detección de cambios corre entre lo que se escribe y el envío. */
  const escribir = (id: string, valor: string) => {
    const campo = porTestid(id) as HTMLInputElement;
    campo.value = valor;
    campo.dispatchEvent(new Event('input'));
    fixture.detectChanges();
  };
  const enviar = async () => {
    porTestid('form-cambiar-contrasena')?.dispatchEvent(new Event('submit', { cancelable: true }));
    await refrescar();
    await refrescar();
  };
  /** `aria-invalid` del campo y el texto de lo que referencia su `aria-describedby`. */
  const errorDe = (id: string) => {
    const campo = porTestid(id) as HTMLInputElement;
    const descripcion = (campo.getAttribute('aria-describedby') ?? '')
      .split(/\s+/)
      .filter(Boolean)
      .map((ref) => raiz.querySelector(`#${ref}`)?.textContent ?? '')
      .join(' ');
    return { invalido: campo.getAttribute('aria-invalid'), descripcion };
  };
  return { fixture, raiz, porTestid, escribir, enviar, errorDe, fijarContrasena, cambio };
}

describe('qx-cambiar-contrasena', () => {
  it('actual y nueva con su autocomplete, un usuario oculto para el gestor y el enlace a recuperar', async () => {
    const { porTestid, raiz } = await montar();
    expect(porTestid('input-contrasena-actual')?.getAttribute('autocomplete')).toBe('current-password');
    expect(porTestid('input-contrasena-nueva')?.getAttribute('autocomplete')).toBe('new-password');
    const usuario = raiz.querySelector<HTMLInputElement>('input[autocomplete="username"]');
    expect(usuario?.value).toBe('persona@example.com');
    expect(usuario?.hidden).toBe(true);
    expect(porTestid('lnk-recuperar-cambiar')?.getAttribute('href')).toBe('/recuperar-contrasena');
    expect(porTestid('comprobaciones-contrasena-nueva')).not.toBeNull();
  });

  it('E9.1: con la actual y una nueva válida llama a fijarContrasena(nueva, actual), avisa y borra los campos', async () => {
    const { porTestid, escribir, enviar, fijarContrasena, cambio } = await montar();
    escribir('input-contrasena-actual', ACTUAL);
    escribir('input-contrasena-nueva', NUEVA);
    await enviar();
    expect(fijarContrasena).toHaveBeenCalledExactlyOnceWith(NUEVA, ACTUAL);
    expect(porTestid('aviso-contrasena-cambiada')?.textContent).toContain(MENSAJE_CONTRASENA_CAMBIADA);
    expect(MENSAJE_CONTRASENA_CAMBIADA).toContain('Cerramos tu sesión en los demás dispositivos');
    expect((porTestid('input-contrasena-actual') as HTMLInputElement).value).toBe('');
    expect((porTestid('input-contrasena-nueva') as HTMLInputElement).value).toBe('');
    expect(cambio).toHaveBeenCalledTimes(1);
  });

  it('sin la actual: ACC-DATOS en su campo, que explica cómo crear una si la cuenta no tiene; sin Auth', async () => {
    const { escribir, enviar, errorDe, fijarContrasena, porTestid } = await montar();
    escribir('input-contrasena-nueva', NUEVA);
    await enviar();
    expect(fijarContrasena).not.toHaveBeenCalled();
    const error = errorDe('input-contrasena-actual');
    expect(error.invalido).toBe('true');
    expect(error.descripcion).toContain('ACC-DATOS');
    expect(error.descripcion).toContain(MENSAJE_FALTA_ACTUAL);
    expect(document.activeElement).toBe(porTestid('input-contrasena-actual'));
  });

  it('AC-11: una nueva común, corta o igual a la actual se rechaza en su campo sin llamar a Auth', async () => {
    const casos: readonly (readonly [string, string])[] = [
      ['contraseña', 'ACC-CONTRASENA-COMUN'],
      ['Qx7#pLm', 'ACC-CONTRASENA-CORTA'],
      [ACTUAL, 'ACC-CONTRASENA-IGUAL'],
    ];
    const { escribir, enviar, errorDe, fijarContrasena } = await montar();
    for (const [nueva, codigo] of casos) {
      escribir('input-contrasena-actual', ACTUAL);
      escribir('input-contrasena-nueva', nueva);
      await enviar();
      const error = errorDe('input-contrasena-nueva');
      expect(error.invalido, nueva).toBe('true');
      expect(error.descripcion, nueva).toContain(codigo);
    }
    expect(fijarContrasena).not.toHaveBeenCalled();
  });

  it('E9.2: la actual incorrecta (current_password_invalid) queda en su campo con ACC-CONTRASENA-ACTUAL y sin texto de Auth', async () => {
    const { escribir, enviar, errorDe, fijarContrasena, porTestid, raiz } = await montar();
    fijarContrasena.mockRejectedValueOnce({ name: 'AuthApiError', message: 'Current password required when setting new password.', status: 400, code: 'current_password_invalid' });
    escribir('input-contrasena-actual', 'No-Es-La-Actual-3');
    escribir('input-contrasena-nueva', NUEVA);
    await enviar();
    const error = errorDe('input-contrasena-actual');
    expect(error.invalido).toBe('true');
    expect(error.descripcion).toContain('ACC-CONTRASENA-ACTUAL');
    expect(error.descripcion).toContain(MENSAJES_ERROR['ACC-CONTRASENA-ACTUAL']);
    expect(porTestid('aviso-contrasena-cambiada')).toBeNull();
    expect(raiz.textContent).not.toContain('Current password required');
    expect(porTestid('lnk-recuperar-cambiar')).not.toBeNull();
  });

  it('una contraseña rechazada por Auth (weak_password pwned o same_password) va a la nueva; red o sesión, al mensaje general', async () => {
    const { escribir, enviar, errorDe, fijarContrasena, porTestid } = await montar();
    fijarContrasena.mockRejectedValueOnce({ name: 'AuthWeakPasswordError', message: 'weak', status: 422, code: 'weak_password', reasons: ['pwned'] });
    escribir('input-contrasena-actual', ACTUAL);
    escribir('input-contrasena-nueva', NUEVA);
    await enviar();
    expect(errorDe('input-contrasena-nueva').descripcion).toContain('ACC-CONTRASENA-COMUN');

    fijarContrasena.mockRejectedValueOnce(new TypeError('Failed to fetch'));
    escribir('input-contrasena-actual', ACTUAL);
    escribir('input-contrasena-nueva', NUEVA);
    await enviar();
    expect(porTestid('error-cambiar-contrasena')?.textContent).toContain('ACC-RED');

    fijarContrasena.mockRejectedValueOnce({ name: 'AuthSessionMissingError', message: 'Auth session missing!', status: 400 });
    escribir('input-contrasena-actual', ACTUAL);
    escribir('input-contrasena-nueva', NUEVA);
    await enviar();
    expect(porTestid('error-cambiar-contrasena')?.textContent).toContain('ACC-SESION');
  });
});

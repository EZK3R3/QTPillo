import { ChangeDetectionStrategy, Component, viewChild } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { vi } from 'vitest';

import { CaptchaComponent, pedidorCaptcha, type PedidorCaptcha } from './captcha.component';
import { PUERTO_CAPTCHA, type PuertoCaptcha } from './puerto-captcha';

/** DA-19 — `qx-captcha`: contenedor vacío sin clave (E8.1); con puerto activo entrega el contenedor al proveedor y el token a la pantalla. */

function puertoFalso(activo: boolean): PuertoCaptcha & { llamadas: { accion: string; contenedor: HTMLElement }[] } {
  const llamadas: { accion: string; contenedor: HTMLElement }[] = [];
  return {
    activo,
    llamadas,
    obtenerToken: vi.fn(async (accion, contenedor: HTMLElement) => {
      llamadas.push({ accion, contenedor });
      return `token-${accion}`;
    }),
    reiniciar: vi.fn(),
  };
}

@Component({
  selector: 'qx-anfitrion-prueba',
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [CaptchaComponent],
  template: `<qx-captcha />`,
})
class AnfitrionPrueba {
  readonly captcha = viewChild(CaptchaComponent);
  readonly pedir: PedidorCaptcha = pedidorCaptcha(() => this.captcha());
}

function montar(puerto: PuertoCaptcha) {
  TestBed.configureTestingModule({ imports: [AnfitrionPrueba], providers: [{ provide: PUERTO_CAPTCHA, useValue: puerto }] });
  const fixture = TestBed.createComponent(AnfitrionPrueba);
  const contenedor = () => (fixture.nativeElement as HTMLElement).querySelector<HTMLElement>('[data-testid="captcha"]');
  return { fixture, contenedor, anfitrion: fixture.componentInstance };
}

describe('qx-captcha', () => {
  it('con el puerto inactivo el contenedor queda vacío, sin ARIA, y el token es null sin llamar al proveedor', async () => {
    const puerto = puertoFalso(false);
    const { fixture, contenedor, anfitrion } = montar(puerto);
    fixture.detectChanges();
    const div = contenedor();
    expect(div).not.toBeNull();
    expect(div?.childElementCount).toBe(0);
    expect(div?.getAttribute('data-activo')).toBe('false');
    expect(div?.hasAttribute('role')).toBe(false);
    expect(div?.hasAttribute('aria-label')).toBe(false);
    expect(anfitrion.captcha()?.activo).toBe(false);
    expect(await anfitrion.captcha()?.obtenerToken('anonimo')).toBeNull();
    expect(puerto.obtenerToken).not.toHaveBeenCalled();
    expect(document.querySelectorAll('script[src*="challenges.cloudflare.com"]')).toHaveLength(0);
  });

  it('con el puerto activo es un grupo accesible y entrega su contenedor al proveedor con la acción', async () => {
    const puerto = puertoFalso(true);
    const { fixture, contenedor, anfitrion } = montar(puerto);
    fixture.detectChanges();
    const div = contenedor();
    expect(div?.getAttribute('data-activo')).toBe('true');
    expect(div?.getAttribute('role')).toBe('group');
    expect(div?.getAttribute('aria-label')).toBe('Verificación de seguridad');
    expect(await anfitrion.captcha()?.obtenerToken('otp')).toBe('token-otp');
    expect(puerto.llamadas[0]?.accion).toBe('otp');
    expect(puerto.llamadas[0]?.contenedor).toBe(div);
    anfitrion.captcha()?.reiniciar();
    expect(puerto.reiniciar).toHaveBeenCalledTimes(1);
  });

  describe('pedidorCaptcha (política + espera a la primera pintura)', () => {
    it('inactivo: resuelve null de inmediato para cualquier acción, aun antes de pintar', async () => {
      const puerto = puertoFalso(false);
      const { anfitrion } = montar(puerto);
      expect(await anfitrion.pedir('anonimo', { tieneSesion: false })).toBeNull();
      expect(await anfitrion.pedir('otp')).toBeNull();
      expect(puerto.obtenerToken).not.toHaveBeenCalled();
    });

    it('activo: anonimo con sesión persistida no pide token; sin sesión espera la pintura y lo pide', async () => {
      const puerto = puertoFalso(true);
      const { fixture, anfitrion } = montar(puerto);
      expect(await anfitrion.pedir('anonimo', { tieneSesion: true })).toBeNull();
      expect(puerto.obtenerToken).not.toHaveBeenCalled();

      const pendiente = anfitrion.pedir('anonimo', { tieneSesion: false });
      fixture.detectChanges();
      await fixture.whenStable();
      expect(await pendiente).toBe('token-anonimo');
      expect(puerto.llamadas[0]?.accion).toBe('anonimo');
      expect(await anfitrion.pedir('contrasena')).toBe('token-contrasena');
      expect(await anfitrion.pedir('verificar')).toBe('token-verificar');
    });
  });
});

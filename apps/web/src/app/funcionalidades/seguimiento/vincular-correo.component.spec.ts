import { TestBed } from '@angular/core/testing';
import { vi } from 'vitest';

import { SesionService } from '../../compartido/clientes/sesion.service';
import { MENSAJE_VINCULAR } from '../cuenta/cuenta.logica';
import { VincularCorreoComponent } from './vincular-correo.component';

/**
 * E2 / E7.1 — vincular un correo a la sesión anónima va por `SesionService.vincularCorreo` (mismo uid, mismos
 * reportes) con vuelta a `/mi-cuenta`; después ofrece el código de 6 dígitos (`email_change`) y el mensaje
 * es el mismo aunque el correo ya tenga reportes (E7.3).
 */

async function montar(vincular: (correo: string, redirigirA?: string) => Promise<void> = async () => undefined) {
  const espia = vi.fn(vincular);
  const verificarCodigo = vi.fn(async () => undefined);
  TestBed.configureTestingModule({ providers: [{ provide: SesionService, useValue: { vincularCorreo: espia, verificarCodigo } }] });
  const fixture = TestBed.createComponent(VincularCorreoComponent);
  const refrescar = async () => {
    fixture.detectChanges();
    await fixture.whenStable();
  };
  await refrescar();
  const raiz = fixture.nativeElement as HTMLElement;
  const porTestid = (id: string) => raiz.querySelector<HTMLElement>(`[data-testid="${id}"]`);
  const enviar = async (correo: string) => {
    const campo = raiz.querySelector<HTMLInputElement>('[data-testid="input-correo"]');
    const formulario = raiz.querySelector('form');
    if (!campo || !formulario) throw new Error('sin formulario');
    campo.value = correo;
    campo.dispatchEvent(new Event('input'));
    formulario.dispatchEvent(new Event('submit', { cancelable: true }));
    await refrescar();
    await refrescar();
  };
  return { raiz, porTestid, enviar, refrescar, vincular: espia, verificarCodigo };
}

describe('VincularCorreoComponent', () => {
  it('un correo mal formado no llama a Auth y explica el formato', async () => {
    const { raiz, enviar, vincular } = await montar();
    await enviar('sin-arroba');
    expect(vincular).not.toHaveBeenCalled();
    expect(raiz.textContent).toContain('nombre@dominio.com');
  });

  it('un correo válido se vincula a la sesión actual con vuelta a /mi-cuenta y muestra el código a verificar', async () => {
    const { raiz, porTestid, enviar, vincular } = await montar();
    await enviar('  persona@example.com ');
    expect(vincular).toHaveBeenCalledTimes(1);
    expect(vincular).toHaveBeenCalledWith('persona@example.com', `${location.origin}/mi-cuenta`);
    expect(porTestid('aviso-vincular-enviado')?.textContent).toContain(MENSAJE_VINCULAR);
    expect(porTestid('form-codigo-cuenta')?.getAttribute('data-tipo')).toBe('email_change');
    expect(raiz.querySelector('[data-testid="input-correo"]')).toBeNull();
  });

  it('un correo que ya tiene reportes (422 email_exists) recibe el mismo mensaje y también el formulario de código (E7.3)', async () => {
    const { porTestid, enviar } = await montar(async () => {
      throw { message: 'A user with this email address has already been registered', status: 422, code: 'email_exists' };
    });
    await enviar('persona@example.com');
    expect(porTestid('aviso-vincular-enviado')?.textContent).toContain(MENSAJE_VINCULAR);
    expect(porTestid('aviso-vincular-enviado')?.textContent).not.toMatch(/registered|existe/i);
    expect(porTestid('form-codigo-cuenta')).not.toBeNull();
  });

  it('el límite de envío de correos recibe el mismo mensaje y el mismo formulario de código que un correo con cuenta (E7.3)', async () => {
    const limite = await montar(async () => {
      throw { message: 'Email rate limit exceeded', status: 429, code: 'over_email_send_rate_limit' };
    });
    await limite.enviar('persona@example.com');
    expect(limite.porTestid('aviso-vincular-enviado')?.textContent).toContain(MENSAJE_VINCULAR);
    expect(limite.porTestid('form-codigo-cuenta')?.getAttribute('data-tipo')).toBe('email_change');
    expect(limite.raiz.textContent).not.toMatch(/rate limit|ACC-LIMITE|no podemos enviar/i);
    const textoLimite = limite.porTestid('vincular-correo')?.textContent;

    TestBed.resetTestingModule();
    const conCuenta = await montar(async () => {
      throw { message: 'A user with this email address has already been registered', status: 422, code: 'email_exists' };
    });
    await conCuenta.enviar('persona@example.com');
    expect(conCuenta.porTestid('vincular-correo')?.textContent).toBe(textoLimite);
  });

  it('al verificar el código confirma el correo y retira el formulario', async () => {
    const { porTestid, enviar, verificarCodigo, refrescar, raiz } = await montar();
    await enviar('persona@example.com');
    const campo = porTestid('input-codigo-cuenta') as HTMLInputElement;
    campo.value = '123456';
    campo.dispatchEvent(new Event('input'));
    porTestid('form-codigo-cuenta')?.dispatchEvent(new Event('submit', { cancelable: true }));
    await refrescar();
    await refrescar();
    expect(verificarCodigo).toHaveBeenCalledWith('persona@example.com', '123456', 'email_change', null);
    expect(porTestid('aviso-correo-confirmado')).not.toBeNull();
    expect(raiz.querySelector('form')).toBeNull();
  });
});

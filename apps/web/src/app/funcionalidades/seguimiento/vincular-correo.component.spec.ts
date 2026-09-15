import { TestBed } from '@angular/core/testing';
import { vi } from 'vitest';

import { SesionService } from '../../compartido/clientes/sesion.service';
import { VincularCorreoComponent } from './vincular-correo.component';

/** E2 — vincular un correo a la sesión anónima va por `SesionService.vincularCorreo` (mismo uid, mismos reportes). */

async function montar(vincular: (correo: string) => Promise<void> = async () => undefined) {
  const espia = vi.fn(vincular);
  TestBed.configureTestingModule({ providers: [{ provide: SesionService, useValue: { vincularCorreo: espia } }] });
  const fixture = TestBed.createComponent(VincularCorreoComponent);
  const refrescar = async () => {
    fixture.detectChanges();
    await fixture.whenStable();
  };
  await refrescar();
  const raiz = fixture.nativeElement as HTMLElement;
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
  return { raiz, enviar, vincular: espia };
}

describe('VincularCorreoComponent', () => {
  it('un correo mal formado no llama a Auth y explica el formato', async () => {
    const { raiz, enviar, vincular } = await montar();
    await enviar('sin-arroba');
    expect(vincular).not.toHaveBeenCalled();
    expect(raiz.textContent).toContain('nombre@dominio.com');
  });

  it('un correo válido se vincula a la sesión actual y avisa que llega un enlace', async () => {
    const { raiz, enviar, vincular } = await montar();
    await enviar('  persona@example.com ');
    expect(vincular).toHaveBeenCalledTimes(1);
    expect(vincular).toHaveBeenCalledWith('persona@example.com');
    expect(raiz.querySelector('[role="status"]')?.textContent).toContain('Te enviamos un enlace a persona@example.com');
    expect(raiz.querySelector('form')).toBeNull();
  });

  it('si Auth lo rechaza, lo dice sin detalles técnicos y conserva el formulario', async () => {
    const { raiz, enviar } = await montar(async () => {
      throw new Error('Email rate limit exceeded');
    });
    await enviar('persona@example.com');
    expect(raiz.textContent).toContain('No pudimos enviar el enlace');
    expect(raiz.textContent).not.toContain('rate limit');
    expect(raiz.querySelector('form')).not.toBeNull();
  });
});

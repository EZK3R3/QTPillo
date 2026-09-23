import { TestBed } from '@angular/core/testing';
import { Router, provideRouter } from '@angular/router';
import { vi } from 'vitest';

import { BuscarComponent } from './buscar.component';
import { CONTEXTO_VERIFICACION, type ContextoVerificacion } from './contexto-verificacion';
import { QrService } from './qr.service';

const CONTEXTO_BACKOFFICE: ContextoVerificacion = {
  base: '/backoffice/verificar',
  salida: { ruta: '/backoffice', etiqueta: 'Ir a la bandeja' },
  incrustado: true,
};

async function montar(qrSoportado = false, contexto?: ContextoVerificacion, leerExpediente = vi.fn()) {
  TestBed.configureTestingModule({
    imports: [BuscarComponent],
    providers: [
      provideRouter([]),
      { provide: QrService, useValue: { soportado: async () => qrSoportado, leerExpediente } },
      ...(contexto ? [{ provide: CONTEXTO_VERIFICACION, useValue: contexto }] : []),
    ],
  });
  const navegar = vi.spyOn(TestBed.inject(Router), 'navigate').mockResolvedValue(true);
  const fixture = TestBed.createComponent(BuscarComponent);
  fixture.detectChanges();
  await fixture.whenStable();
  // `soportado()` resuelve después del primer ciclo: una segunda vuelta pinta el botón del lector QR.
  await new Promise((resolver) => setTimeout(resolver, 0));
  fixture.detectChanges();
  await fixture.whenStable();
  const raiz = fixture.nativeElement as HTMLElement;
  const porTestid = <T extends HTMLElement>(id: string) => raiz.querySelector<T>(`[data-testid="${id}"]`);
  const enviar = async (texto: string) => {
    const campo = porTestid<HTMLInputElement>('input-expediente');
    if (!campo) throw new Error('sin campo');
    campo.value = texto;
    campo.dispatchEvent(new Event('input'));
    raiz.querySelector('form')?.dispatchEvent(new Event('submit', { cancelable: true }));
    fixture.detectChanges();
    await fixture.whenStable();
  };
  return { fixture, raiz, porTestid, enviar, navegar };
}

describe('BuscarComponent (/verificar)', () => {
  it('explica qué se comprueba y qué no', async () => {
    const { porTestid } = await montar();
    expect(porTestid('que-comprueba')?.querySelectorAll('li').length).toBeGreaterThan(0);
    expect(porTestid('que-no-comprueba')?.textContent).toContain('no contiene datos personales');
  });

  it('formato inválido: error anunciado y sin navegar', async () => {
    const { porTestid, enviar, navegar } = await montar();
    await enviar('QTP-26-42');
    expect(porTestid('error-expediente')?.textContent).toContain('QTP-AAAA-NNNNNN');
    expect(porTestid('error-expediente')?.getAttribute('aria-live')).toBe('polite');
    expect(porTestid('input-expediente')?.getAttribute('aria-invalid')).toBe('true');
    expect(navegar).not.toHaveBeenCalled();
  });

  it('número en minúsculas con espacios o enlace pegado: navega al número normalizado', async () => {
    const { enviar, navegar } = await montar();
    await enviar('  qtp-2026-000342 ');
    expect(navegar).toHaveBeenLastCalledWith(['/verificar', 'QTP-2026-000342']);
    await enviar('https://qtpillo.quipux.com/verificar/QTP-2026-000343?x=1');
    expect(navegar).toHaveBeenLastCalledWith(['/verificar', 'QTP-2026-000343']);
  });

  it('el lector QR solo aparece si el navegador lo soporta y nunca hay selector de archivos', async () => {
    const sin = await montar(false);
    expect(sin.porTestid('btn-leer-qr')).toBeNull();
    expect(sin.raiz.querySelector('input[type="file"]')).toBeNull();
    TestBed.resetTestingModule();
    const con = await montar(true);
    expect(con.porTestid('btn-leer-qr')).not.toBeNull();
    expect(con.raiz.querySelector('input[type="file"]')).toBeNull();
  });
});

describe('BuscarComponent dentro del backoffice (CONTEXTO_VERIFICACION)', () => {
  it('buscar lleva a /backoffice/verificar/<número>: no sale del backoffice', async () => {
    const { enviar, navegar } = await montar(false, CONTEXTO_BACKOFFICE);
    await enviar('https://qtpillo.quipux.com/verificar/qtp-2026-000342');
    expect(navegar).toHaveBeenLastCalledWith(['/backoffice/verificar', 'QTP-2026-000342']);
  });

  it('el número leído del QR (enlace público) también se abre en el backoffice', async () => {
    const leer = vi.fn(async () => 'QTP-2026-000344');
    const { fixture, porTestid, navegar } = await montar(true, CONTEXTO_BACKOFFICE, leer);
    porTestid('btn-leer-qr')?.click();
    for (let i = 0; i < 5 && !navegar.mock.calls.length; i++) {
      fixture.detectChanges();
      await fixture.whenStable();
      await new Promise((resolver) => setTimeout(resolver, 0));
    }
    expect(leer).toHaveBeenCalledTimes(1);
    expect(navegar).toHaveBeenLastCalledWith(['/backoffice/verificar', 'QTP-2026-000344']);
  });
});

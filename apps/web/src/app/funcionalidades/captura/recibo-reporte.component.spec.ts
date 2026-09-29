import { computed, signal } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { provideRouter } from '@angular/router';
import { vi } from 'vitest';

import { SesionService } from '../../compartido/clientes/sesion.service';
import type { Recibo } from './modelo';
import { ReciboReporteComponent } from './recibo-reporte.component';

/**
 * T09 — el recibo muestra el número de expediente que asignó la base; en la cola offline dice que se asigna al
 * sincronizar. AC-10 E10.4 — enviado con la sesión anónima, invita a crear una cuenta; con cuenta o pendiente, no.
 */

const BASE: Recibo = {
  reporte_id: '2f3a9c1e-8b47-4d2a-9f31-6c0e5a7b8d90',
  envio: 'enviado',
  estado: 'recibido',
  recibido_en: '2026-09-14T15:00:00Z',
  numero_expediente: 'QTP-2026-000123',
  fotos: 2,
  precision_m: 8,
  aviso: null,
};

async function montar(recibo: Recibo, sesion: { anonima: boolean } = { anonima: true }) {
  const anonima = signal(sesion.anonima);
  TestBed.configureTestingModule({
    providers: [
      provideRouter([]),
      {
        provide: SesionService,
        useValue: { uid: signal('uid-sintetico'), tieneSesion: computed(() => true), esAnonimo: computed(() => anonima()) },
      },
    ],
  });
  const fixture = TestBed.createComponent(ReciboReporteComponent);
  fixture.componentRef.setInput('recibo', recibo);
  await fixture.whenStable();
  const raiz = fixture.nativeElement as HTMLElement;
  return { fixture, raiz, porTestid: (id: string) => raiz.querySelector<HTMLElement>(`[data-testid="${id}"]`) };
}

describe('qx-recibo-reporte — número de expediente', () => {

  it('enviado: número grande en mono, «úsalo para consultar y verificar», copiar accesible y enlace a /verificar/<número>', async () => {
    const escribir = vi.fn(async () => undefined);
    Object.defineProperty(navigator, 'clipboard', { configurable: true, value: { writeText: escribir } });
    const { porTestid, fixture } = await montar(BASE);
    expect(porTestid('recibo-numero-expediente')?.textContent?.trim()).toBe('QTP-2026-000123');
    expect(porTestid('recibo-expediente')?.textContent).toContain('Úsalo para consultar y verificar tu reporte');
    expect(porTestid('lnk-verificar-recibo')?.getAttribute('href')).toBe('/verificar/QTP-2026-000123');
    const copiar = porTestid('btn-copiar-expediente') as HTMLButtonElement;
    expect(copiar.getAttribute('aria-label')).toBe('Copiar número de expediente QTP-2026-000123');
    copiar.click();
    await fixture.whenStable();
    expect(escribir).toHaveBeenCalledWith('QTP-2026-000123');
    expect(porTestid('recibo-sin-expediente')).toBeNull();
  });

  it('en la cola offline: sin número, «se asigna al sincronizar», sin enlace de verificación', async () => {
    const { porTestid } = await montar({ ...BASE, envio: 'pendiente', estado: null, recibido_en: null, numero_expediente: null });
    expect(porTestid('recibo-expediente')).toBeNull();
    expect(porTestid('recibo-sin-expediente')?.textContent).toContain('se asigna al sincronizar');
    expect(porTestid('lnk-verificar-recibo')).toBeNull();
  });

  it('galería: insignia discreta «Foto de galería»; sin ella en una captura en vivo', async () => {
    const { porTestid } = await montar({ ...BASE, galeria: true });
    expect(porTestid('recibo-galeria')?.textContent?.trim()).toBe('Foto de galería');
    TestBed.resetTestingModule();
    const vivo = await montar(BASE);
    expect(vivo.porTestid('recibo-galeria')).toBeNull();
  });

  it('AC-10 E10.4: enviado con la sesión anónima invita a crear la cuenta y vuelve a «Mis reportes»', async () => {
    const { porTestid } = await montar(BASE);
    expect(porTestid('invitacion-cuenta')?.textContent).toContain('Crea tu cuenta para conservar tus reportes');
    expect(porTestid('lnk-crear-cuenta-invitacion')?.getAttribute('href')).toBe('/crear-cuenta?volver=%2Fmis-reportes');
    expect(porTestid('lnk-ingresar-invitacion')?.getAttribute('href')).toBe('/ingresar?volver=%2Fmis-reportes');
    // Fuera del recibo: el recibo sigue siendo solo lo que la base fijó.
    expect(porTestid('recibo-reporte')?.querySelector('[data-testid="invitacion-cuenta"]')).toBeNull();
  });

  it('pendiente en la cola o con una cuenta, sin invitación', async () => {
    const pendiente = await montar({ ...BASE, envio: 'pendiente', estado: null, recibido_en: null, numero_expediente: null });
    expect(pendiente.porTestid('invitacion-cuenta')).toBeNull();
    TestBed.resetTestingModule();
    const conCuenta = await montar(BASE, { anonima: false });
    expect(conCuenta.porTestid('invitacion-cuenta')).toBeNull();
  });
});

import { TestBed } from '@angular/core/testing';
import { provideRouter } from '@angular/router';

import { SUPERFICIE, URL_PORTAL } from '../superficie/superficie-activa';
import type { Superficie } from '../superficie/superficie';
import { PiePersonalComponent } from './pie-personal.component';

async function montar(superficie: Superficie, urlPortal: string) {
  TestBed.configureTestingModule({
    providers: [provideRouter([]), { provide: SUPERFICIE, useValue: superficie }, { provide: URL_PORTAL, useValue: urlPortal }],
  });
  const fixture = TestBed.createComponent(PiePersonalComponent);
  fixture.detectChanges();
  await fixture.whenStable();
  return fixture.nativeElement as HTMLElement;
}

const enlaces = (el: HTMLElement) =>
  [...el.querySelectorAll<HTMLAnchorElement>('[data-testid="pie-personal"] a')].map((a) => [a.getAttribute('data-testid'), a.getAttribute('href')]);

describe('PiePersonalComponent (R1.8)', () => {
  it('todo: los documentos legales con el router y la versión; nada ciudadano', async () => {
    const el = await montar('todo', '');
    expect(enlaces(el)).toEqual([
      ['pie-personal-terminos', '/terminos'],
      ['pie-personal-privacidad-politica', '/privacidad/politica'],
      ['pie-personal-derechos-de-autor', '/derechos-de-autor'],
      ['pie-personal-accesibilidad', '/accesibilidad'],
    ]);
    expect(el.querySelector('[data-testid="pie-personal-version"]')?.textContent).toMatch(/^QTPillo · Versión \d+\.\d+\.\d+\S* · \d{4}$/);
    expect(el.querySelector('a[target]')).toBeNull();
    for (const ciudadano of ['pie-emergencia', 'pie-demostracion', 'pie-portal']) {
      expect(el.querySelector(`[data-testid="${ciudadano}"]`), ciudadano).toBeNull();
    }
  });

  it('backoffice con PUBLIC_PORTAL_URL: abren el portal en otra pestaña con rel seguro', async () => {
    const el = await montar('backoffice', 'https://portal.qtpillo.test');
    expect(enlaces(el).map(([, href]) => href)).toEqual([
      'https://portal.qtpillo.test/terminos',
      'https://portal.qtpillo.test/privacidad/politica',
      'https://portal.qtpillo.test/derechos-de-autor',
      'https://portal.qtpillo.test/accesibilidad',
    ]);
    for (const a of el.querySelectorAll('[data-testid="pie-personal"] a')) {
      expect(a.getAttribute('target')).toBe('_blank');
      expect(a.getAttribute('rel')).toBe('noopener noreferrer');
    }
  });

  it('backoffice sin PUBLIC_PORTAL_URL: no pinta nada', async () => {
    const el = await montar('backoffice', '');
    expect(el.querySelector('[data-testid="pie-personal"]')).toBeNull();
    expect(el.querySelector('a')).toBeNull();
  });
});

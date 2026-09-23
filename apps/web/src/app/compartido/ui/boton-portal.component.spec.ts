import { Component } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { Router, provideRouter } from '@angular/router';
import { vi } from 'vitest';

import { SUPERFICIE, URL_PORTAL } from '../superficie/superficie-activa';
import type { Superficie } from '../superficie/superficie';
import { BotonPortalComponent } from './boton-portal.component';

@Component({
  imports: [BotonPortalComponent],
  template: '<header><qx-boton-portal [compacto]="true" /></header><footer><qx-boton-portal testid="pie-ir-portal" /></footer>',
})
class AnfitrionComponent {}

/** «Ir al portal ciudadano» (DA-54): `/` con el router en `todo`; `PUBLIC_PORTAL_URL` en `backoffice`. */
describe('BotonPortalComponent', () => {
  async function montar(superficie: Superficie, portal = '') {
    TestBed.configureTestingModule({
      imports: [AnfitrionComponent],
      providers: [provideRouter([]), { provide: SUPERFICIE, useValue: superficie }, { provide: URL_PORTAL, useValue: portal }],
    });
    const fixture = TestBed.createComponent(AnfitrionComponent);
    fixture.detectChanges();
    await fixture.whenStable();
    return fixture.nativeElement as HTMLElement;
  }

  it('en todo: enlace a / en cabecera (botón con ícono) y pie; el clic navega con el router sin recargar', async () => {
    const el = await montar('todo');
    const cabecera = el.querySelector<HTMLAnchorElement>('header [data-testid="lnk-ir-portal"]');
    const pie = el.querySelector<HTMLAnchorElement>('footer [data-testid="pie-ir-portal"]');
    expect(cabecera?.getAttribute('href')).toBe('/');
    expect(cabecera?.classList.contains('boton')).toBe(true);
    expect(cabecera?.querySelector('ng-icon')).not.toBeNull();
    expect(cabecera?.textContent).toContain('Ir al portal ciudadano');
    expect(pie?.getAttribute('href')).toBe('/');
    expect(pie?.querySelector('ng-icon')).toBeNull();

    const navegar = vi.spyOn(TestBed.inject(Router), 'navigateByUrl').mockResolvedValue(true);
    const clic = new MouseEvent('click', { bubbles: true, cancelable: true, button: 0 });
    cabecera?.dispatchEvent(clic);
    expect(clic.defaultPrevented).toBe(true);
    expect(navegar).toHaveBeenCalledWith('/');
  });

  it('en todo, un clic con modificador o con otro botón no se intercepta (pestaña nueva)', async () => {
    const el = await montar('todo');
    const navegar = vi.spyOn(TestBed.inject(Router), 'navigateByUrl').mockResolvedValue(true);
    const enlace = el.querySelector<HTMLAnchorElement>('[data-testid="pie-ir-portal"]');
    for (const init of [{ ctrlKey: true }, { metaKey: true }, { shiftKey: true }, { altKey: true }, { button: 1 }]) {
      const clic = new MouseEvent('click', { bubbles: true, cancelable: true, ...init });
      enlace?.dispatchEvent(clic);
      expect(clic.defaultPrevented, JSON.stringify(init)).toBe(false);
    }
    expect(navegar).not.toHaveBeenCalled();
  });

  it('en backoffice: abre PUBLIC_PORTAL_URL sin pasar por el router', async () => {
    const el = await montar('backoffice', 'https://portal.qtpillo.test');
    const navegar = vi.spyOn(TestBed.inject(Router), 'navigateByUrl').mockResolvedValue(true);
    const enlace = el.querySelector<HTMLAnchorElement>('[data-testid="lnk-ir-portal"]');
    expect(enlace?.getAttribute('href')).toBe('https://portal.qtpillo.test');
    expect(el.querySelector('[data-testid="pie-ir-portal"]')?.getAttribute('href')).toBe('https://portal.qtpillo.test');
    const clic = new MouseEvent('click', { bubbles: true, cancelable: true, button: 0 });
    // jsdom no navega a otro documento: basta con comprobar que el clic no se intercepta.
    enlace?.addEventListener('click', (e) => e.preventDefault());
    enlace?.dispatchEvent(clic);
    expect(navegar).not.toHaveBeenCalled();
  });

  it('en backoffice sin PUBLIC_PORTAL_URL no hay enlace', async () => {
    const el = await montar('backoffice', '');
    expect(el.querySelector('[data-testid="lnk-ir-portal"]')).toBeNull();
    expect(el.querySelector('[data-testid="pie-ir-portal"]')).toBeNull();
  });
});

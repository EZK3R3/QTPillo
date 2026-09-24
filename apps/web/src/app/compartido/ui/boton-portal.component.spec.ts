import { Component } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { Router, provideRouter } from '@angular/router';
import { vi } from 'vitest';

import { SUPERFICIE, URL_PORTAL } from '../superficie/superficie-activa';
import type { Superficie } from '../superficie/superficie';
import {
  BotonPortalComponent,
  RUTA_PORTAL_LOCAL,
  TESTID_PORTAL,
  TESTID_PORTAL_PIE,
  TEXTO_PORTAL,
} from './boton-portal.component';

/** Origen sintético del portal ciudadano en la superficie `backoffice`. */
const PORTAL = 'https://portal.qtpillo.test';

@Component({
  imports: [BotonPortalComponent],
  template: '<header><qx-boton-portal [compacto]="true" /></header><footer><qx-boton-portal [testid]="testidPie" /></footer>',
})
class AnfitrionComponent {
  protected readonly testidPie = TESTID_PORTAL_PIE;
}

const enCabecera = `header [data-testid="${TESTID_PORTAL}"]`;
const enPie = `footer [data-testid="${TESTID_PORTAL_PIE}"]`;

const clic = (init: MouseEventInit = {}) => new MouseEvent('click', { bubbles: true, cancelable: true, button: 0, ...init });
const MODIFICADORES: readonly MouseEventInit[] = [{ ctrlKey: true }, { metaKey: true }, { shiftKey: true }, { altKey: true }, { button: 1 }];

/** «Ir al portal ciudadano» (DA-54): la portada con el router en `todo` y `portal`; `PUBLIC_PORTAL_URL` en `backoffice`. */
describe('BotonPortalComponent', () => {
  async function montar(superficie: Superficie, portal = '') {
    TestBed.configureTestingModule({
      imports: [AnfitrionComponent],
      providers: [provideRouter([]), { provide: SUPERFICIE, useValue: superficie }, { provide: URL_PORTAL, useValue: portal }],
    });
    const fixture = TestBed.createComponent(AnfitrionComponent);
    fixture.detectChanges();
    await fixture.whenStable();
    const navegar = vi.spyOn(TestBed.inject(Router), 'navigateByUrl').mockResolvedValue(true);
    return { el: fixture.nativeElement as HTMLElement, navegar };
  }

  it('en todo: enlace a la portada en cabecera (botón con ícono) y pie; el clic navega con el router sin recargar', async () => {
    const { el, navegar } = await montar('todo');
    const cabecera = el.querySelector<HTMLAnchorElement>(enCabecera);
    const pie = el.querySelector<HTMLAnchorElement>(enPie);
    expect(cabecera?.getAttribute('href')).toBe(RUTA_PORTAL_LOCAL);
    expect(cabecera?.classList.contains('boton')).toBe(true);
    expect(cabecera?.querySelector('ng-icon')?.getAttribute('aria-hidden')).toBe('true');
    // En móvil la cabecera muestra solo el ícono: el texto sigue en el DOM como nombre accesible.
    expect(cabecera?.querySelector('.texto')?.textContent).toBe(TEXTO_PORTAL);
    expect(pie?.getAttribute('href')).toBe(RUTA_PORTAL_LOCAL);
    expect(pie?.classList.contains('boton')).toBe(false);
    expect(pie?.querySelector('ng-icon')).toBeNull();
    expect(pie?.textContent?.trim()).toBe(TEXTO_PORTAL);

    const evento = clic();
    cabecera?.dispatchEvent(evento);
    expect(evento.defaultPrevented).toBe(true);
    expect(navegar).toHaveBeenCalledWith(RUTA_PORTAL_LOCAL);
  });

  it('en todo, un clic con modificador o con otro botón no se intercepta (pestaña nueva)', async () => {
    const { el, navegar } = await montar('todo');
    const enlace = el.querySelector<HTMLAnchorElement>(enPie);
    for (const init of MODIFICADORES) {
      const evento = clic(init);
      enlace?.dispatchEvent(evento);
      expect(evento.defaultPrevented, JSON.stringify(init)).toBe(false);
    }
    expect(navegar).not.toHaveBeenCalled();
  });

  it('en todo ignora PUBLIC_PORTAL_URL: el portal es este mismo origen', async () => {
    const { el } = await montar('todo', PORTAL);
    expect(el.querySelector(enCabecera)?.getAttribute('href')).toBe(RUTA_PORTAL_LOCAL);
    expect(el.querySelector(enPie)?.getAttribute('href')).toBe(RUTA_PORTAL_LOCAL);
  });

  it('en portal se comporta como en todo: la portada con el router', async () => {
    const { el, navegar } = await montar('portal', PORTAL);
    const enlace = el.querySelector<HTMLAnchorElement>(enPie);
    expect(enlace?.getAttribute('href')).toBe(RUTA_PORTAL_LOCAL);
    const evento = clic();
    enlace?.dispatchEvent(evento);
    expect(evento.defaultPrevented).toBe(true);
    expect(navegar).toHaveBeenCalledWith(RUTA_PORTAL_LOCAL);
  });

  it('en backoffice: abre PUBLIC_PORTAL_URL sin pasar por el router, también con modificadores', async () => {
    const { el, navegar } = await montar('backoffice', PORTAL);
    const enlace = el.querySelector<HTMLAnchorElement>(enCabecera);
    expect(enlace?.getAttribute('href')).toBe(PORTAL);
    expect(el.querySelector(enPie)?.getAttribute('href')).toBe(PORTAL);
    // jsdom no navega a otro documento: basta con comprobar que el clic no se intercepta.
    const eventos = [clic(), ...MODIFICADORES.map(clic)];
    const interceptados: boolean[] = [];
    enlace?.addEventListener('click', (e) => {
      interceptados.push(e.defaultPrevented);
      e.preventDefault();
    });
    for (const evento of eventos) enlace?.dispatchEvent(evento);
    expect(interceptados).toEqual(eventos.map(() => false));
    expect(navegar).not.toHaveBeenCalled();
  });

  it('en backoffice sin PUBLIC_PORTAL_URL no hay enlace', async () => {
    const { el } = await montar('backoffice', '');
    expect(el.querySelector(enCabecera)).toBeNull();
    expect(el.querySelector(enPie)).toBeNull();
  });
});

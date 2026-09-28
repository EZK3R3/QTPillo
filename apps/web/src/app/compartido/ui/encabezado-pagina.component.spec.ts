import { Location } from '@angular/common';
import { Component, signal } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { Router, provideRouter } from '@angular/router';
import { vi } from 'vitest';

import { EncabezadoPaginaComponent } from './encabezado-pagina.component';
import type { Miga } from './encabezado-pagina.logica';

@Component({
  selector: 'qx-anfitrion-encabezado',
  imports: [EncabezadoPaginaComponent],
  template: `
    <qx-encabezado-pagina
      [titulo]="titulo()"
      [bajada]="bajada()"
      [migas]="migas()"
      [volver]="volver()"
      [idTitulo]="idTitulo()"
    >
      <span data-testid="proyectado">Datos de demostración</span>
    </qx-encabezado-pagina>
  `,
})
class AnfitrionComponent {
  readonly titulo = signal('Política de privacidad');
  readonly bajada = signal('Cómo tratamos tus datos.');
  readonly migas = signal<readonly Miga[]>([{ etiqueta: 'Centro de privacidad', ruta: '/privacidad' }]);
  readonly volver = signal<string | null | undefined>(undefined);
  readonly idTitulo = signal('titulo-pagina');
}

describe('EncabezadoPaginaComponent', () => {
  beforeEach(() => {
    TestBed.configureTestingModule({
      imports: [AnfitrionComponent],
      providers: [provideRouter([{ path: 'a', children: [] }, { path: 'b', children: [] }, { path: '**', children: [] }])],
    });
  });

  async function montar(cambios: (a: AnfitrionComponent) => void = () => undefined) {
    const fixture = TestBed.createComponent(AnfitrionComponent);
    cambios(fixture.componentInstance);
    fixture.detectChanges();
    await fixture.whenStable();
    return { fixture, el: fixture.nativeElement as HTMLElement };
  }

  /** Clic sobre el enlace; devuelve si la app anuló la acción del navegador (y la anula después para jsdom). */
  function clicEn(enlace: HTMLElement, init: MouseEventInit = {}): boolean {
    let anulado = false;
    const alBurbujear = (e: Event) => {
      anulado = e.defaultPrevented;
      e.preventDefault();
    };
    document.addEventListener('click', alBurbujear);
    enlace.dispatchEvent(new MouseEvent('click', { bubbles: true, cancelable: true, button: 0, ...init }));
    document.removeEventListener('click', alBurbujear);
    return anulado;
  }

  it('pinta el único h1 con su id, la bajada y lo proyectado dentro del encabezado', async () => {
    const { el } = await montar();
    const encabezado = el.querySelector('[data-testid="encabezado-pagina"]')!;
    const h1 = encabezado.querySelectorAll('h1');
    expect(h1).toHaveLength(1);
    expect(h1[0]?.textContent?.trim()).toBe('Política de privacidad');
    expect(h1[0]?.id).toBe('titulo-pagina');
    expect(h1[0]?.getAttribute('data-testid')).toBe('titulo-pagina');
    expect(encabezado.querySelector('[data-testid="bajada-pagina"]')?.textContent?.trim()).toBe('Cómo tratamos tus datos.');
    expect(encabezado.querySelector('[data-testid="proyectado"]')?.textContent).toBe('Datos de demostración');
  });

  it('sin bajada no hay párrafo; el id del h1 es configurable para aria-labelledby', async () => {
    const { el } = await montar((a) => {
      a.bajada.set('');
      a.idTitulo.set('titulo-politica');
    });
    expect(el.querySelector('[data-testid="bajada-pagina"]')).toBeNull();
    expect(el.querySelector('h1')?.id).toBe('titulo-politica');
  });

  it('migas: «Inicio», las intermedias como enlaces y la página actual como texto con aria-current', async () => {
    const { el } = await montar();
    const migas = el.querySelector('nav[data-testid="migas"]')!;
    expect(migas.getAttribute('aria-label')).toBe('Ruta de navegación');
    const enlaces = [...migas.querySelectorAll('a')].map((a) => [a.textContent?.trim(), a.getAttribute('href')]);
    expect(enlaces).toEqual([
      ['Inicio', '/'],
      ['Centro de privacidad', '/privacidad'],
    ]);
    const actual = migas.querySelector('[aria-current="page"]');
    expect(actual?.tagName).toBe('SPAN');
    expect(actual?.textContent?.trim()).toBe('Política de privacidad');
    expect(migas.querySelectorAll('li')).toHaveLength(3);
  });

  it('«Volver» va al padre de la página; con una ruta explícita, a ella; con null no existe', async () => {
    const { fixture, el } = await montar();
    const volver = () => el.querySelector('[data-testid="lnk-volver"]');
    expect(volver()?.getAttribute('href')).toBe('/privacidad');
    expect(volver()?.textContent?.trim()).toBe('Volver');

    fixture.componentInstance.migas.set([]);
    fixture.detectChanges();
    expect(volver()?.getAttribute('href')).toBe('/');

    fixture.componentInstance.volver.set('/reportar');
    fixture.detectChanges();
    expect(volver()?.getAttribute('href')).toBe('/reportar');

    fixture.componentInstance.volver.set(null);
    fixture.detectChanges();
    expect(volver()).toBeNull();
  });

  it('clic simple sin navegación previa en la app: navega al padre con el router', async () => {
    const { el } = await montar();
    const router = TestBed.inject(Router);
    const navegar = vi.spyOn(router, 'navigateByUrl');
    const atras = vi.spyOn(TestBed.inject(Location), 'back');
    expect(clicEn(el.querySelector('[data-testid="lnk-volver"]')!)).toBe(true);
    expect(navegar).toHaveBeenCalledWith('/privacidad');
    expect(atras).not.toHaveBeenCalled();
  });

  it('clic simple con una navegación previa en la app: vuelve con el historial', async () => {
    const router = TestBed.inject(Router);
    await router.navigateByUrl('/a');
    await router.navigateByUrl('/b');
    const { el } = await montar();
    const navegar = vi.spyOn(router, 'navigateByUrl');
    const atras = vi.spyOn(TestBed.inject(Location), 'back').mockImplementation(() => undefined);
    expect(clicEn(el.querySelector('[data-testid="lnk-volver"]')!)).toBe(true);
    expect(atras).toHaveBeenCalledTimes(1);
    expect(navegar).not.toHaveBeenCalled();
  });

  it('con Ctrl o el botón central el navegador abre el padre en otra pestaña: la app no interviene', async () => {
    const { el } = await montar();
    const navegar = vi.spyOn(TestBed.inject(Router), 'navigateByUrl');
    const enlace = el.querySelector<HTMLElement>('[data-testid="lnk-volver"]')!;
    expect(clicEn(enlace, { ctrlKey: true })).toBe(false);
    expect(clicEn(enlace, { button: 1 })).toBe(false);
    expect(navegar).not.toHaveBeenCalled();
  });
});

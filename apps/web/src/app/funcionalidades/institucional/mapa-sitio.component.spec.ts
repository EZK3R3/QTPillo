import { Component } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { Router, provideRouter } from '@angular/router';

import { RUTAS_PUBLICAS } from '../../compartido/institucional/rutas-publicas';
import { MapaSitioComponent } from './mapa-sitio.component';

@Component({ selector: 'qx-pantalla-prueba', template: '' })
class PantallaPruebaComponent {}

async function montarEn(url: string) {
  TestBed.configureTestingModule({ providers: [provideRouter([{ path: '**', component: PantallaPruebaComponent }])] });
  await TestBed.inject(Router).navigateByUrl(url);
  const fixture = TestBed.createComponent(MapaSitioComponent);
  fixture.detectChanges();
  await fixture.whenStable();
  return fixture.nativeElement as HTMLElement;
}

describe('MapaSitioComponent (R1.11)', () => {
  it('cada ruta pública aparece una sola vez, con su etiqueta, agrupada bajo un h2', async () => {
    const el = await montarEn('/mapa-del-sitio');
    expect(el.querySelector('[data-testid="pantalla-mapa-del-sitio"] h1')?.textContent?.trim()).toBe('Mapa del sitio');
    const enlaces = [...el.querySelectorAll<HTMLAnchorElement>('[data-testid^="mapa-grupo-"] a')];
    expect(enlaces.map((a) => a.getAttribute('href')).sort()).toEqual(RUTAS_PUBLICAS.map((r) => r.ruta).sort());
    expect(enlaces.map((a) => a.textContent?.trim())).toEqual(RUTAS_PUBLICAS.map((r) => r.etiqueta));
    const grupos = [...el.querySelectorAll('[data-testid^="mapa-grupo-"]')];
    expect(grupos.map((g) => g.querySelector('h2')?.textContent?.trim())).toEqual(['Servicios', 'Información', 'Políticas', 'Atención y ayuda']);
    for (const g of grupos) expect(g.getAttribute('aria-labelledby')).toBe(g.querySelector('h2')?.id);
    expect(el.querySelector('[data-testid="mapa-contacto"]')?.getAttribute('href')).toBe('/contacto');
  });

  it('la página actual se marca con aria-current', async () => {
    const el = await montarEn('/mapa-del-sitio');
    expect(el.querySelector('[data-testid="mapa-mapa-del-sitio"]')?.getAttribute('aria-current')).toBe('page');
    // Dentro del mapa, solo su propio enlace (las migas del encabezado marcan también la página actual).
    expect(el.querySelectorAll('[data-testid^="mapa-grupo-"] [aria-current="page"]')).toHaveLength(1);
  });
});

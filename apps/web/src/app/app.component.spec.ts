import { Component } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { Router, provideRouter } from '@angular/router';

import { AppComponent, layoutDeHoja } from './app.component';
import { SupabaseService } from './compartido/clientes/supabase.service';

@Component({ selector: 'qx-pantalla-prueba', template: '<p data-testid="pantalla-prueba">pantalla</p>' })
class PantallaPruebaComponent {}

const RUTAS = [
  { path: 'app', component: PantallaPruebaComponent },
  {
    path: 'documento',
    children: [{ path: ':id', component: PantallaPruebaComponent, data: { layout: 'documento' } }],
  },
];

describe('AppComponent (layout raíz)', () => {
  beforeEach(async () => {
    await TestBed.configureTestingModule({
      imports: [AppComponent],
      providers: [provideRouter(RUTAS), { provide: SupabaseService, useValue: { configurado: false, cliente: {} } }],
    }).compileComponents();
  });

  async function montarEn(url: string) {
    const fixture = TestBed.createComponent(AppComponent);
    await TestBed.inject(Router).navigateByUrl(url);
    fixture.detectChanges();
    await fixture.whenStable();
    return { fixture, el: fixture.nativeElement as HTMLElement };
  }

  it('muestra la marca, la navegación, el conmutador de tema y el pie sin datos personales', async () => {
    const fixture = TestBed.createComponent(AppComponent);
    await fixture.whenStable();
    const el = fixture.nativeElement as HTMLElement;
    expect(el.querySelector('[data-testid="marca"]')?.textContent).toContain('QUIPUX');
    expect(el.querySelector('[data-testid="marca"]')?.textContent).toContain('QTPillo');
    expect(el.querySelector('[data-testid="tema-toggle"]')).not.toBeNull();
    expect(el.querySelector('main#contenido router-outlet')).not.toBeNull();
    expect(el.querySelector('[data-testid="pie-sin-datos"]')?.textContent).toContain('Sin datos personales');
    expect(el.querySelector('[data-testid="pie-verificar"]')?.getAttribute('href')).toBe('/verificar');
  });

  it('no ofrece el enlace al backoffice sin rol de validación', async () => {
    const fixture = TestBed.createComponent(AppComponent);
    await fixture.whenStable();
    const el = fixture.nativeElement as HTMLElement;
    expect(el.querySelector('[data-testid="nav-backoffice"]')).toBeNull();
    expect(el.querySelector('[data-testid="nav-reportar"]')).not.toBeNull();
  });

  it('en una ruta normal pinta cabecera, navegación y pie alrededor de la pantalla', async () => {
    const { el } = await montarEn('/app');
    expect(el.querySelector('[data-testid="pantalla-prueba"]')).not.toBeNull();
    expect(el.querySelector('header.cabecera')).not.toBeNull();
    expect(el.querySelectorAll('nav')).toHaveLength(2);
    expect(el.querySelector('[data-testid="pie-verificar"]')).not.toBeNull();
    expect(el.querySelector('main#contenido')?.classList.contains('documento')).toBe(false);
  });

  it('en modo documento (data.layout = documento) no pinta cabecera, navegación ni pie', async () => {
    const { el } = await montarEn('/documento/QTP-2026-000342');
    expect(el.querySelector('[data-testid="pantalla-prueba"]')).not.toBeNull();
    expect(el.querySelector('header.cabecera')).toBeNull();
    expect(el.querySelector('[data-testid="marca"]')).toBeNull();
    expect(el.querySelector('nav')).toBeNull();
    expect(el.querySelector('[data-testid="pie-sin-datos"]')).toBeNull();
    expect(el.querySelector('main#contenido router-outlet')).not.toBeNull();
    expect(el.querySelector('main#contenido')?.classList.contains('documento')).toBe(true);
    expect(el.querySelector('a.saltar')?.getAttribute('href')).toBe('#contenido');
  });

  it('vuelve al layout de la app al salir del documento sin recrear el outlet', async () => {
    const { fixture, el } = await montarEn('/documento/QTP-2026-000342');
    const outlet = el.querySelector('router-outlet');
    await TestBed.inject(Router).navigateByUrl('/app');
    fixture.detectChanges();
    await fixture.whenStable();
    expect(el.querySelector('[data-testid="marca"]')).not.toBeNull();
    expect(el.querySelector('router-outlet')).toBe(outlet);
  });
});

describe('layoutDeHoja', () => {
  it('lee data.layout de la hoja más profunda y devuelve null si no hay', () => {
    const hoja = { firstChild: null, data: { layout: 'documento' } };
    const raiz = { firstChild: { firstChild: hoja, data: {} }, data: {} };
    expect(layoutDeHoja(raiz as never)).toBe('documento');
    expect(layoutDeHoja({ firstChild: null, data: {} } as never)).toBeNull();
    expect(layoutDeHoja({ firstChild: null, data: { layout: 3 } } as never)).toBeNull();
    expect(layoutDeHoja(null)).toBeNull();
  });
});

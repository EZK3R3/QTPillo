import { signal } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { Router, provideRouter, type ActivatedRouteSnapshot } from '@angular/router';

import { SesionService } from '../../compartido/clientes/sesion.service';
import { BuscarComponent } from '../verificacion/buscar.component';
import { CONTEXTO_VERIFICACION } from '../verificacion/contexto-verificacion';
import { ExpedientePublicoComponent } from '../verificacion/expediente-publico.component';
import { BACKOFFICE_ROUTES, CONTEXTO_VERIFICACION_BACKOFFICE } from './backoffice.routes';
import { ExpedienteComponent } from './expediente.component';
import { NavegacionBackofficeComponent } from './navegacion-backoffice.component';
import { VerificarShellComponent } from './verificar-shell.component';

/** Verificación dentro del backoffice: `/backoffice/verificar/**` antes de `:id`, en el cascarón del personal. */

const caminos = BACKOFFICE_ROUTES.map((r) => r.path);
const verificar = BACKOFFICE_ROUTES.find((r) => r.path === 'verificar')!;

function hoja(raiz: ActivatedRouteSnapshot): ActivatedRouteSnapshot {
  let nodo = raiz;
  while (nodo.firstChild) nodo = nodo.firstChild;
  return nodo;
}

describe('BACKOFFICE_ROUTES: verificar', () => {
  it('toda palabra fija, verificar incluida, va antes de :id (que la tomaría por un expediente)', () => {
    expect(caminos).toEqual(['', 'metricas', 'mapa', 'integracion', 'verificar', 'admin', 'admin', ':id']);
    expect(caminos.indexOf('verificar')).toBeLessThan(caminos.indexOf(':id'));
  });

  it('declara el contexto del backoffice y sus hijas no son documento (el cascarón del personal sigue visible)', () => {
    expect(verificar.providers).toEqual([{ provide: CONTEXTO_VERIFICACION, useValue: CONTEXTO_VERIFICACION_BACKOFFICE }]);
    expect(CONTEXTO_VERIFICACION_BACKOFFICE).toEqual({
      base: '/backoffice/verificar',
      salida: { ruta: '/backoffice', etiqueta: 'Ir a la bandeja' },
      incrustado: true,
    });
    expect(verificar.children?.map((h) => h.path)).toEqual(['', ':expediente']);
    for (const hija of verificar.children ?? []) expect(hija.data?.['layout'], hija.path).toBeUndefined();
    // Sin guardas propias: la protección es el canMatch por rol de /backoffice en app.routes.ts, como el resto.
    expect(verificar.canMatch).toBeUndefined();
  });

  // Un caso por ruta (cada una carga su chunk lazy): juntas rozaban el límite de 5 s con la suite en paralelo.
  it.each([
    ['/backoffice/verificar', BuscarComponent],
    ['/backoffice/verificar/QTP-2026-000342', ExpedientePublicoComponent],
    ['/backoffice/0e2e0000-0000-4000-8000-000000000001', ExpedienteComponent],
  ] as const)('el router resuelve %s (verificar y su número antes de :id, que queda para los expedientes)', async (url, componente) => {
    TestBed.configureTestingModule({ providers: [provideRouter([{ path: 'backoffice', children: BACKOFFICE_ROUTES }])] });
    const router = TestBed.inject(Router);
    await router.navigateByUrl(url);
    const actual = hoja(router.routerState.snapshot.root);
    expect(actual.component).toBe(componente);
    if (componente === BuscarComponent) expect(actual.parent?.component).toBe(VerificarShellComponent);
    if (componente === ExpedientePublicoComponent) {
      expect(actual.params['expediente']).toBe('QTP-2026-000342');
      expect(actual.data['layout']).toBeUndefined();
    }
  });
});

describe('NavegacionBackofficeComponent', () => {
  it('ofrece «Verificar» dentro del backoffice, junto a las demás herramientas', async () => {
    TestBed.configureTestingModule({
      imports: [NavegacionBackofficeComponent],
      providers: [provideRouter([]), { provide: SesionService, useValue: { rol: signal('validador') } }],
    });
    const fixture = TestBed.createComponent(NavegacionBackofficeComponent);
    fixture.detectChanges();
    await fixture.whenStable();
    const el = fixture.nativeElement as HTMLElement;
    expect(el.querySelector('[data-testid="nav-verificar"]')?.getAttribute('href')).toBe('/backoffice/verificar');
    expect(el.querySelector('[data-testid="nav-integracion"]')?.getAttribute('href')).toBe('/backoffice/integracion');
    expect([...el.querySelectorAll('ul a')].map((a) => a.textContent?.trim())).toEqual(['Bandeja', 'Métricas', 'Mapa', 'Integración', 'Verificar']);
  });
});

describe('VerificarShellComponent', () => {
  it('pinta la navegación del backoffice y un outlet; su hoja de impresión deja solo el documento', async () => {
    TestBed.configureTestingModule({
      imports: [VerificarShellComponent],
      providers: [provideRouter([]), { provide: SesionService, useValue: { rol: signal('validador') } }],
    });
    const fixture = TestBed.createComponent(VerificarShellComponent);
    fixture.detectChanges();
    await fixture.whenStable();
    const el = fixture.nativeElement as HTMLElement;
    const pantalla = el.querySelector('[data-testid="pantalla-backoffice-verificar"]');
    expect(pantalla?.querySelector('[data-testid="navegacion-backoffice"]')).not.toBeNull();
    expect(pantalla?.querySelector('router-outlet')).not.toBeNull();
    const hojas = [...document.querySelectorAll('style')].map((s) => s.textContent ?? '').join('\n');
    expect(hojas).toContain('@media print');
    expect(hojas).toMatch(/qx-root:has\(qx-verificar-shell\)\s*>\s*:is\(header\.cabecera,\s*footer\.pie,\s*nav\.nav-movil,\s*aside\.avisos-pwa\)/);
  });
});

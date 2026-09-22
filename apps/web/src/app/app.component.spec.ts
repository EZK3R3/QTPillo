import { Component } from '@angular/core';
import { DeferBlockState, TestBed, type ComponentFixture } from '@angular/core/testing';
import { Router, provideRouter } from '@angular/router';
import { SwUpdate, type VersionEvent } from '@angular/service-worker';
import { Subject } from 'rxjs';

import { AppComponent, layoutDeHoja } from './app.component';
import { SesionService } from './compartido/clientes/sesion.service';
import { SupabaseService } from './compartido/clientes/supabase.service';
import { ActualizacionPwaService, MODO_DESARROLLO_PWA } from './compartido/pwa/actualizacion-pwa.service';
import { InstalacionPwaService, type BeforeInstallPromptEvent } from './compartido/pwa/instalacion-pwa.service';

@Component({ selector: 'qx-pantalla-prueba', template: '<p data-testid="pantalla-prueba">pantalla</p>' })
class PantallaPruebaComponent {}

const RUTAS = [
  { path: 'app', component: PantallaPruebaComponent },
  { path: 'reportar', component: PantallaPruebaComponent },
  {
    path: 'documento',
    children: [{ path: ':id', component: PantallaPruebaComponent, data: { layout: 'documento' } }],
  },
];

const versiones = new Subject<VersionEvent>();
const SW_DOBLE = {
  isEnabled: true,
  versionUpdates: versiones,
  checkForUpdate: () => Promise.resolve(false),
  activateUpdate: () => Promise.resolve(true),
};

describe('AppComponent (layout raíz)', () => {
  beforeEach(async () => {
    await TestBed.configureTestingModule({
      imports: [AppComponent],
      providers: [
        provideRouter(RUTAS),
        { provide: SupabaseService, useValue: { configurado: false, cliente: {} } },
        { provide: SwUpdate, useValue: SW_DOBLE },
        { provide: MODO_DESARROLLO_PWA, useValue: false },
      ],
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

  it('no ofrece «Ir al backoffice» sin rol de validación (S10)', async () => {
    const fixture = TestBed.createComponent(AppComponent);
    await fixture.whenStable();
    const el = fixture.nativeElement as HTMLElement;
    expect(el.querySelector('[data-testid="btn-ir-backoffice"]')).toBeNull();
    expect(el.querySelector('[data-testid="nav-backoffice"]')).toBeNull();
    expect(el.querySelector('[data-testid="nav-reportar"]')).not.toBeNull();
  });

  it('con rol validador (de perfiles.rol) la cabecera muestra «Ir al backoffice» con carga diferida (S10)', async () => {
    const sesion = TestBed.inject(SesionService);
    await sesion.listo();
    sesion.usuario.set({ id: 'u-val', is_anonymous: false } as never);
    sesion.rol.set('validador');
    const fixture = TestBed.createComponent(AppComponent);
    fixture.detectChanges();
    for (const bloque of await fixture.getDeferBlocks()) await bloque.render(DeferBlockState.Complete);
    await fixture.whenStable();
    const el = fixture.nativeElement as HTMLElement;
    expect(el.querySelector('header.cabecera [data-testid="btn-ir-backoffice"]')?.textContent).toContain('Ir al backoffice');
    sesion.rol.set('ciudadano');
    fixture.detectChanges();
    await fixture.whenStable();
    expect(el.querySelector('[data-testid="btn-ir-backoffice"]')).toBeNull();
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

describe('AppComponent (avisos de la PWA)', () => {
  beforeEach(async () => {
    await TestBed.configureTestingModule({
      imports: [AppComponent],
      providers: [
        provideRouter(RUTAS),
        { provide: SupabaseService, useValue: { configurado: false, cliente: {} } },
        { provide: SwUpdate, useValue: SW_DOBLE },
        { provide: MODO_DESARROLLO_PWA, useValue: false },
      ],
    }).compileComponents();
  });

  function prepararAvisos() {
    TestBed.inject(ActualizacionPwaService).iniciar();
    versiones.next({ type: 'VERSION_READY', currentVersion: { hash: 'a' }, latestVersion: { hash: 'b' } });
    const instalacion = TestBed.inject(InstalacionPwaService);
    const e = new Event('instalacion-sintetica', { cancelable: true }) as BeforeInstallPromptEvent;
    Object.assign(e, { prompt: () => Promise.resolve(), userChoice: Promise.resolve({ outcome: 'dismissed' }) });
    instalacion.capturarEvento(e);
    instalacion.marcarInteraccion();
  }

  /** Pinta y resuelve el `@defer` de los avisos. */
  async function pintar(fixture: ComponentFixture<AppComponent>) {
    fixture.detectChanges();
    await fixture.whenStable();
    for (const bloque of await fixture.getDeferBlocks()) await bloque.render(DeferBlockState.Complete);
    fixture.detectChanges();
    await fixture.whenStable();
  }

  async function montarEn(url: string) {
    const fixture = TestBed.createComponent(AppComponent);
    await TestBed.inject(Router).navigateByUrl(url);
    await pintar(fixture);
    return { fixture, el: fixture.nativeElement as HTMLElement };
  }

  it('sin nada que avisar no hay contenedor de avisos', async () => {
    const { el } = await montarEn('/app');
    expect(el.querySelector('[data-testid="avisos-pwa"]')).toBeNull();
  });

  it('en una ruta normal pinta los dos avisos bajo <main> y antes del pie', async () => {
    prepararAvisos();
    const { el } = await montarEn('/app');
    const avisos = el.querySelector('[data-testid="avisos-pwa"]');
    expect(avisos?.querySelector('[data-testid="aviso-actualizacion"]')).not.toBeNull();
    expect(avisos?.querySelector('[data-testid="aviso-instalacion"]')).not.toBeNull();
    expect(avisos?.closest('main')).toBeNull();
    const main = el.querySelector('main#contenido');
    const pie = el.querySelector('footer.pie');
    expect(main && avisos && main.compareDocumentPosition(avisos) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    expect(pie && avisos && avisos.compareDocumentPosition(pie) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
  });

  it('en modo documento no los pinta', async () => {
    prepararAvisos();
    const { el } = await montarEn('/documento/QTP-2026-000342');
    expect(el.querySelector('[data-testid="avisos-pwa"]')).toBeNull();
  });

  it('en el flujo de captura los pospone y aparecen al salir', async () => {
    prepararAvisos();
    const { fixture, el } = await montarEn('/reportar');
    expect(el.querySelector('[data-testid="aviso-actualizacion"]')).toBeNull();
    expect(el.querySelector('[data-testid="aviso-instalacion"]')).toBeNull();
    await TestBed.inject(Router).navigateByUrl('/app');
    await pintar(fixture);
    expect(el.querySelector('[data-testid="aviso-actualizacion"]')).not.toBeNull();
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

import { PlatformLocation } from '@angular/common';
import { MOCK_PLATFORM_LOCATION_CONFIG, MockPlatformLocation } from '@angular/common/testing';
import { Component, signal } from '@angular/core';
import { DeferBlockBehavior, DeferBlockState, TestBed, type ComponentFixture } from '@angular/core/testing';
import {
  NavigationCancel,
  NavigationCancellationCode,
  NavigationEnd,
  NavigationError,
  NavigationStart,
  Router,
  provideRouter,
  type UrlTree,
} from '@angular/router';
import { SwUpdate, type VersionEvent } from '@angular/service-worker';
import { Subject } from 'rxjs';
import { vi } from 'vitest';

import { environment } from '../environments/environment';
import { AppComponent, asistenteVisibleEn, esRutaBackoffice, layoutDeHoja, rutaVerificacion, urlDeArranque, urlDeEvento } from './app.component';
import { PanelAccesibilidadService } from './compartido/accesibilidad/panel-accesibilidad.service';
import { AsistenteCliente } from './compartido/asistente/asistente.cliente';
import { AsistenteService } from './compartido/asistente/asistente.service';
import { SesionService } from './compartido/clientes/sesion.service';
import { SupabaseService } from './compartido/clientes/supabase.service';
import { PreferenciasPrivacidadService } from './compartido/privacidad/preferencias-privacidad.service';
import { ActualizacionPwaService, MODO_DESARROLLO_PWA } from './compartido/pwa/actualizacion-pwa.service';
import { InstalacionPwaService, type BeforeInstallPromptEvent } from './compartido/pwa/instalacion-pwa.service';
import { SUPERFICIE, URL_PORTAL } from './compartido/superficie/superficie-activa';
import { RUTAS_DE_CREDENCIALES } from './funcionalidades/credenciales/credenciales.logica';

@Component({ selector: 'qx-pantalla-prueba', template: '<p data-testid="pantalla-prueba">pantalla</p>' })
class PantallaPruebaComponent {}

/**
 * jsdom no trae IntersectionObserver: el pie institucional (`@defer (on viewport)`) lo necesita para registrar su
 * disparador. Un observador inerte basta: las pruebas resuelven los bloques diferidos a mano.
 */
class ObservadorInerte {
  observe = (): void => undefined;
  unobserve = (): void => undefined;
  disconnect = (): void => undefined;
  takeRecords = (): [] => [];
}
if (typeof globalThis.IntersectionObserver !== 'function') {
  Object.defineProperty(globalThis, 'IntersectionObserver', { value: ObservadorInerte, configurable: true, writable: true });
}

/** Texto veraz del pie ciudadano (D6): la cadena de custodia conserva el código interno de la cuenta. */
const TEXTO_PIE_CIUDADANO = 'Tratamos tus datos según la Política de privacidad. La verificación pública no muestra datos personales.';
const textoPie = (el: HTMLElement) => (el.querySelector('[data-testid="pie-sin-datos"]')?.textContent ?? '').replace(/\s+/g, ' ').trim();

const RUTAS = [
  { path: '', pathMatch: 'full' as const, component: PantallaPruebaComponent },
  { path: 'app', component: PantallaPruebaComponent },
  { path: 'reportar', component: PantallaPruebaComponent },
  { path: 'entrar', component: PantallaPruebaComponent },
  { path: 'verificar', component: PantallaPruebaComponent },
  {
    path: 'backoffice',
    children: [
      { path: '', component: PantallaPruebaComponent },
      { path: 'integracion', component: PantallaPruebaComponent },
      { path: 'verificar', component: PantallaPruebaComponent },
    ],
  },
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

  it('muestra la marca, la navegación, el conmutador de tema y el pie con el tratamiento de datos veraz', async () => {
    const fixture = TestBed.createComponent(AppComponent);
    await fixture.whenStable();
    const el = fixture.nativeElement as HTMLElement;
    // La marca es el logo de QTPillo (SVG decorativo); el enlace la nombra.
    const marca = el.querySelector('[data-testid="marca"]');
    expect(marca?.getAttribute('aria-label')).toBe('QTPillo, inicio');
    expect(marca?.querySelector('qx-logo svg')?.getAttribute('aria-hidden')).toBe('true');
    expect(marca?.textContent).not.toContain('QUIPUX');
    expect(marca?.querySelector('qx-logo')?.getAttribute('data-recorte')).toBe('estrecho');
    expect(el.querySelector('[data-testid="tema-toggle"]')).not.toBeNull();
    expect(el.querySelector('main#contenido router-outlet')).not.toBeNull();
    expect(textoPie(el)).toBe(TEXTO_PIE_CIUDADANO);
    expect(textoPie(el)).not.toMatch(/cadena de custodia no guarda|sin datos personales\./i);
    // El enlace a la política va en línea dentro del párrafo.
    const politica = el.querySelector('[data-testid="pie-sin-datos"] a[data-testid="pie-sin-datos-politica"]');
    expect(politica?.getAttribute('href')).toBe('/privacidad/politica');
    expect(politica?.textContent?.trim()).toBe('Política de privacidad');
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

describe('AppComponent (superficie backoffice, DA-54)', () => {
  async function montar(portalUrl: string) {
    await TestBed.configureTestingModule({
      imports: [AppComponent],
      providers: [
        provideRouter(RUTAS),
        { provide: SupabaseService, useValue: { configurado: false, cliente: {} } },
        { provide: SwUpdate, useValue: SW_DOBLE },
        { provide: MODO_DESARROLLO_PWA, useValue: false },
        { provide: SUPERFICIE, useValue: 'backoffice' },
        { provide: URL_PORTAL, useValue: portalUrl },
      ],
    }).compileComponents();
    const fixture = TestBed.createComponent(AppComponent);
    await fixture.whenStable();
    fixture.detectChanges();
    for (const bloque of await fixture.getDeferBlocks()) await bloque.render(DeferBlockState.Complete);
    fixture.detectChanges();
    return fixture.nativeElement as HTMLElement;
  }

  it('cabecera del personal: etiqueta de entorno, marca a la bandeja, sin Bandeja/Verificar duplicados, portal ciudadano en cabecera y pie', async () => {
    const el = await montar('https://portal.qtpillo.test');
    expect(el.querySelector('[data-testid="etiqueta-entorno"]')?.textContent).toBe('Backoffice · validación');
    expect(el.querySelector('[data-testid="marca"]')?.getAttribute('href')).toBe('/backoffice');
    expect(el.querySelector('[data-testid="marca"]')?.getAttribute('aria-label')).toContain('backoffice');
    // Deduplicación (CA-expediente-jerarquia-visual): «Bandeja» y «Verificar» viven solo en la subnavegación.
    expect([...el.querySelectorAll('.nav-escritorio a')]).toHaveLength(0);
    expect(el.querySelector('[data-testid="nav-cabecera-bandeja"]')).toBeNull();
    expect(el.querySelector('[data-testid="nav-cabecera-verificar"]')).toBeNull();
    // En el móvil del backoffice la marca se reduce al símbolo: la etiqueta del entorno la acompaña.
    expect(el.querySelector('[data-testid="marca"] qx-logo')?.getAttribute('data-recorte')).toBe('movil');
    expect(el.querySelector('[data-testid="nav-reportar"]')).toBeNull();
    expect(el.querySelector('[data-testid="lnk-ir-portal"]')?.getAttribute('href')).toBe('https://portal.qtpillo.test');
    expect(el.querySelector('[data-testid="pie-ir-portal"]')?.getAttribute('href')).toBe('https://portal.qtpillo.test');
    expect(el.querySelector('[data-testid="pie-sin-datos"]')?.textContent).toContain('Entorno del personal');
    expect(el.querySelector('[data-testid="btn-ir-backoffice"]')).toBeNull();
    // Pie del personal: los documentos legales en el portal ciudadano; nada del pie ciudadano ni «Más».
    expect(el.querySelector('footer.pie [data-testid="pie-personal-terminos"]')?.getAttribute('href')).toBe('https://portal.qtpillo.test/terminos');
    expect(el.querySelector('[data-testid="pie-portal"]')).toBeNull();
    expect(el.querySelector('[data-testid="nav-mas"]')).toBeNull();
    // «Ajustes de accesibilidad» también en la cabecera del personal, junto al tema.
    const accesibilidad = el.querySelector('header.cabecera.personal .acciones qx-boton-accesibilidad');
    expect(accesibilidad?.querySelector('[data-testid="btn-accesibilidad"]')).not.toBeNull();
    expect(accesibilidad?.nextElementSibling?.tagName).toBe('QX-TEMA-TOGGLE');
  });

  it('sin PUBLIC_PORTAL_URL (desarrollo) no pinta enlaces al portal', async () => {
    const el = await montar('');
    expect(el.querySelector('[data-testid="lnk-ir-portal"]')).toBeNull();
    expect(el.querySelector('[data-testid="pie-ir-portal"]')).toBeNull();
    expect(el.querySelector('[data-testid="pie-personal"]')).toBeNull();
  });

  it('no ofrece instalar la PWA ciudadana: sin contenedor de avisos aunque el navegador lo permita', async () => {
    await montar('https://portal.qtpillo.test');
    const instalacion = TestBed.inject(InstalacionPwaService);
    const e = new Event('instalacion-sintetica', { cancelable: true }) as BeforeInstallPromptEvent;
    Object.assign(e, { prompt: () => Promise.resolve(), userChoice: Promise.resolve({ outcome: 'dismissed' }) });
    instalacion.capturarEvento(e);
    instalacion.marcarInteraccion();
    const fixture = TestBed.createComponent(AppComponent);
    await TestBed.inject(Router).navigateByUrl('/app');
    fixture.detectChanges();
    await fixture.whenStable();
    for (const bloque of await fixture.getDeferBlocks()) await bloque.render(DeferBlockState.Complete);
    fixture.detectChanges();
    expect(instalacion.aviso()).not.toBe('ninguno');
    expect((fixture.nativeElement as HTMLElement).querySelector('[data-testid="avisos-pwa"]')).toBeNull();
  });
});

describe('rutaVerificacion', () => {
  it('solo dentro del backoffice y con rol de validación es /backoffice/verificar; si no, la pública', () => {
    expect(rutaVerificacion(true, true)).toBe('/backoffice/verificar');
    expect(rutaVerificacion(true, false)).toBe('/verificar');
    expect(rutaVerificacion(false, true)).toBe('/verificar');
    expect(rutaVerificacion(false, false)).toBe('/verificar');
  });
});

describe('esRutaBackoffice', () => {
  it('reconoce /backoffice, sus hijas y /entrar, con o sin query o fragmento; nada más', () => {
    for (const url of ['/backoffice', '/backoffice/', '/backoffice/integracion', '/backoffice/abc?x=1', '/entrar', '/entrar?volver=%2Fbackoffice', '/backoffice#f']) {
      expect(esRutaBackoffice(url), url).toBe(true);
    }
    for (const url of ['/', '/reportar', '/verificar', '/verificar/QTP-1', '/backofficex', '/entrarx', '/mis-reportes?b=/backoffice', '']) {
      expect(esRutaBackoffice(url), url).toBe(false);
    }
  });
});

describe('AppComponent (superficie todo: la maquetación la decide la ruta, DA-54)', () => {
  beforeEach(async () => {
    await TestBed.configureTestingModule({
      imports: [AppComponent],
      providers: [
        provideRouter(RUTAS),
        { provide: SupabaseService, useValue: { configurado: false, cliente: {} } },
        { provide: SwUpdate, useValue: SW_DOBLE },
        { provide: MODO_DESARROLLO_PWA, useValue: false },
        { provide: SUPERFICIE, useValue: 'todo' },
        { provide: URL_PORTAL, useValue: '' },
      ],
    }).compileComponents();
  });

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

  const textos = (el: HTMLElement, selector: string) => [...el.querySelectorAll(selector)].map((a) => a.textContent?.trim());

  async function comoValidador() {
    const sesion = TestBed.inject(SesionService);
    await sesion.listo();
    sesion.usuario.set({ id: 'u-val', is_anonymous: false } as never);
    sesion.rol.set('validador');
  }

  function capturarInstalacion() {
    const instalacion = TestBed.inject(InstalacionPwaService);
    const e = new Event('instalacion-sintetica', { cancelable: true }) as BeforeInstallPromptEvent;
    Object.assign(e, { prompt: () => Promise.resolve(), userChoice: Promise.resolve({ outcome: 'dismissed' }) });
    instalacion.capturarEvento(e);
    instalacion.marcarInteraccion();
  }

  function esperarCiudadana(el: HTMLElement) {
    expect(textos(el, '.nav-escritorio a')).toEqual(['Inicio', 'Reportar', 'Mis reportes', 'Infracciones']);
    expect(textos(el, '.nav-movil a')).toEqual(['Inicio', 'Reportar', 'Mis reportes', 'Infracciones']);
    expect(el.querySelector('[data-testid="nav-reportar"]')).not.toBeNull();
    expect(el.querySelector('[data-testid="etiqueta-entorno"]')).toBeNull();
    expect(el.querySelector('[data-testid="marca"]')?.getAttribute('href')).toBe('/');
    expect(textoPie(el)).toBe(TEXTO_PIE_CIUDADANO);
    expect(el.querySelector('[data-testid="lnk-ir-portal"]')).toBeNull();
    expect(el.querySelector('[data-testid="pie-ir-portal"]')).toBeNull();
    expect(el.querySelector('[data-testid="pie-verificar"]')?.getAttribute('href')).toBe('/verificar');
    // «Más» (un botón) en la barra móvil y el pie ciudadano diferido; nada del pie del personal.
    expect(el.querySelector('nav.nav-movil button[data-testid="nav-mas"]')).not.toBeNull();
    expect(el.querySelector('footer.pie [data-testid="pie-portal"]')).not.toBeNull();
    expect(el.querySelector('[data-testid="pie-personal"]')).toBeNull();
  }

  function esperarBackoffice(el: HTMLElement) {
    // Deduplicación (CA-expediente-jerarquia-visual): el shell no repite «Bandeja»/«Verificar»; viven una sola vez
    // en la subnavegación del backoffice.
    expect(textos(el, '.nav-escritorio a')).toEqual([]);
    expect(textos(el, '.nav-movil a')).toEqual([]);
    expect(el.querySelector('[data-testid="nav-cabecera-bandeja"]')).toBeNull();
    expect(el.querySelector('[data-testid="nav-cabecera-verificar"]')).toBeNull();
    expect(el.querySelector('[data-testid="nav-bandeja"]')).toBeNull();
    expect(el.querySelector('[data-testid="nav-verificar"]')).toBeNull();
    for (const ciudadano of ['nav-inicio', 'nav-reportar', 'nav-mis-reportes', 'nav-infracciones']) {
      expect(el.querySelector('[data-testid="' + ciudadano + '"]'), ciudadano).toBeNull();
    }
    expect(el.querySelector('[data-testid="etiqueta-entorno"]')?.textContent).toBe('Backoffice · validación');
    expect(el.querySelector('[data-testid="marca"]')?.getAttribute('href')).toBe('/backoffice');
    expect(el.querySelector('[data-testid="marca"]')?.getAttribute('aria-label')).toContain('backoffice');
    expect(el.querySelector('[data-testid="pie-sin-datos"]')?.textContent).toContain('Entorno del personal');
    expect(el.querySelector('header.cabecera [data-testid="lnk-ir-portal"]')?.getAttribute('href')).toBe('/');
    expect(el.querySelector('[data-testid="lnk-ir-portal"]')?.textContent).toContain('Ir al portal ciudadano');
    expect(el.querySelector('footer.pie [data-testid="pie-ir-portal"]')?.getAttribute('href')).toBe('/');
    expect(el.querySelector('[data-testid="btn-ir-backoffice"]')).toBeNull();
    // «Verificar» del pie sigue llevando a la verificación dentro del backoffice.
    expect(el.querySelector('footer.pie [data-testid="pie-verificar"]')?.getAttribute('href')).toBe('/backoffice/verificar');
    // Sin «Más» ni pie ciudadano: el pie del personal enlaza los documentos legales con el router (superficie todo).
    expect(el.querySelector('[data-testid="nav-mas"]')).toBeNull();
    expect(el.querySelector('[data-testid="pie-portal"]')).toBeNull();
    expect(el.querySelector('footer.pie [data-testid="pie-personal-terminos"]')?.getAttribute('href')).toBe('/terminos');
  }

  for (const url of ['/', '/reportar', '/verificar']) {
    it(url + ': maquetación ciudadana (Inicio, Reportar, Mis reportes, Infracciones), sin etiqueta del personal ni botón de vuelta', async () => {
      const { el } = await montarEn(url);
      esperarCiudadana(el);
    });
  }

  for (const url of ['/backoffice', '/backoffice/integracion', '/backoffice/verificar', '/entrar?volver=%2Fbackoffice']) {
    it(url + ': solo la interfaz del backoffice, con «Ir al portal ciudadano» en cabecera y pie', async () => {
      await comoValidador();
      const { el } = await montarEn(url);
      esperarBackoffice(el);
    });
  }

  it('/entrar sin rol de validación: la interfaz es la del personal, pero «Verificar» del pie es la verificación pública', async () => {
    const { el } = await montarEn('/entrar');
    expect(el.querySelector('[data-testid="etiqueta-entorno"]')).not.toBeNull();
    // La cabecera global ya no lleva «Verificar»; el pie conserva la verificación pública para quien no tiene rol.
    expect(el.querySelector('[data-testid="nav-cabecera-verificar"]')).toBeNull();
    expect(el.querySelector('[data-testid="pie-verificar"]')?.getAttribute('href')).toBe('/verificar');
  });

  it('con rol validador, en /verificar (pública) todo sigue igual: maquetación ciudadana y pie a /verificar', async () => {
    await comoValidador();
    const { el } = await montarEn('/verificar');
    esperarCiudadana(el);
  });

  it('con rol validador, «Ir al backoffice» existe fuera del backoffice y desaparece dentro', async () => {
    await comoValidador();
    const { fixture, el } = await montarEn('/');
    expect(el.querySelector('[data-testid="btn-ir-backoffice"]')).not.toBeNull();
    await TestBed.inject(Router).navigateByUrl('/backoffice');
    await pintar(fixture);
    expect(el.querySelector('[data-testid="btn-ir-backoffice"]')).toBeNull();
  });

  it('«Ir al portal ciudadano» navega a / con el router y vuelve la maquetación ciudadana', async () => {
    await comoValidador();
    const { fixture, el } = await montarEn('/backoffice');
    (el.querySelector('[data-testid="lnk-ir-portal"]') as HTMLAnchorElement).click();
    await fixture.whenStable();
    await pintar(fixture);
    expect(TestBed.inject(Router).url).toBe('/');
    esperarCiudadana(el);
  });

  it('dentro del backoffice no ofrece instalar la PWA ciudadana; sí avisa de una versión nueva', async () => {
    TestBed.inject(ActualizacionPwaService).iniciar();
    versiones.next({ type: 'VERSION_READY', currentVersion: { hash: 'a' }, latestVersion: { hash: 'b' } });
    capturarInstalacion();
    const { el } = await montarEn('/backoffice');
    expect(el.querySelector('[data-testid="aviso-instalacion"]')).toBeNull();
    expect(el.querySelector('[data-testid="avisos-pwa"] [data-testid="aviso-actualizacion"]')).not.toBeNull();
  });

  it('solo con el aviso de instalación pendiente, dentro del backoffice no hay contenedor de avisos; en / sí', async () => {
    capturarInstalacion();
    const { fixture, el } = await montarEn('/backoffice');
    expect(el.querySelector('[data-testid="avisos-pwa"]')).toBeNull();
    await TestBed.inject(Router).navigateByUrl('/');
    await pintar(fixture);
    expect(el.querySelector('[data-testid="avisos-pwa"] [data-testid="aviso-instalacion"]')).not.toBeNull();
  });
});

/**
 * Ranuras de los contratos I1–I5: la franja de privacidad y «Ajustes de accesibilidad». Los servicios van dobles para
 * que las pruebas valgan igual con la implementación nula y con la definitiva; los `@defer` se resuelven a mano para
 * ver también las reservas de espacio.
 */
describe('AppComponent (ranuras de privacidad y accesibilidad)', () => {
  const pendiente = signal(false);
  const panel = { abierto: signal(false), abrir: vi.fn(), cerrar: vi.fn() };

  beforeEach(async () => {
    pendiente.set(false);
    panel.abrir.mockClear();
    await TestBed.configureTestingModule({
      imports: [AppComponent],
      deferBlockBehavior: DeferBlockBehavior.Manual,
      providers: [
        provideRouter(RUTAS),
        { provide: SupabaseService, useValue: { configurado: false, cliente: {} } },
        { provide: SwUpdate, useValue: SW_DOBLE },
        { provide: MODO_DESARROLLO_PWA, useValue: false },
        { provide: SUPERFICIE, useValue: 'todo' },
        { provide: URL_PORTAL, useValue: '' },
        { provide: PreferenciasPrivacidadService, useValue: { pendiente, medicionPermitida: signal(false), decidir: vi.fn(), borrar: vi.fn() } },
        { provide: PanelAccesibilidadService, useValue: panel },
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

  async function completarDiferidos(fixture: ComponentFixture<AppComponent>) {
    for (const bloque of await fixture.getDeferBlocks()) await bloque.render(DeferBlockState.Complete);
    fixture.detectChanges();
    await fixture.whenStable();
  }

  const posicion = (a: Node, b: Node) => a.compareDocumentPosition(b);

  it('cabecera ciudadana: hueco reservado y después «Ajustes de accesibilidad» junto al tema; abre el panel desde el botón', async () => {
    const { fixture, el } = await montarEn('/');
    const reserva = el.querySelector('header.cabecera [data-testid="reserva-accesibilidad"]');
    expect(reserva?.classList.contains('qx-reserva-boton')).toBe(true);
    expect(reserva?.getAttribute('aria-hidden')).toBe('true');
    expect(reserva?.nextElementSibling?.tagName).toBe('QX-TEMA-TOGGLE');

    await completarDiferidos(fixture);
    expect(el.querySelector('header.cabecera .qx-reserva-boton')).toBeNull();
    const anfitrion = el.querySelector('header.cabecera qx-boton-accesibilidad')!;
    expect(anfitrion.nextElementSibling?.tagName).toBe('QX-TEMA-TOGGLE');
    const boton = anfitrion.querySelector<HTMLButtonElement>('button[aria-label="Ajustes de accesibilidad"]')!;
    expect(boton.getAttribute('data-testid')).toBe('btn-accesibilidad');
    // Trazado de Lucide local (iconos-accesibilidad.ts): no engorda el bundle inicial.
    expect(boton.querySelector('ng-icon')?.getAttribute('name')).toBe('qxAccesibilidad');
    boton.click();
    expect(panel.abrir).toHaveBeenCalledTimes(1);
    expect(anfitrion.contains(panel.abrir.mock.calls[0]?.[0] as Node)).toBe(true);
    // La navegación no cambia: dos <nav> y los cuatro enlaces de la barra móvil.
    expect(el.querySelectorAll('nav')).toHaveLength(2);
    expect([...el.querySelectorAll('.nav-movil a')].map((a) => a.textContent?.trim())).toEqual(['Inicio', 'Reportar', 'Mis reportes', 'Infracciones']);
  });

  it('decisión pendiente: la franja va en el flujo bajo la cabecera y antes de <main>, con la altura reservada mientras llega', async () => {
    pendiente.set(true);
    const { fixture, el } = await montarEn('/');
    const reserva = el.querySelector('[data-testid="reserva-franja"]')!;
    expect(reserva.classList.contains('qx-reserva-franja')).toBe(true);
    expect(reserva.getAttribute('aria-hidden')).toBe('true');

    await completarDiferidos(fixture);
    expect(el.querySelector('[data-testid="reserva-franja"]')).toBeNull();
    const franja = el.querySelector('qx-franja-privacidad')!;
    expect(posicion(el.querySelector('header.cabecera')!, franja) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    expect(posicion(franja, el.querySelector('main#contenido')!) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    expect(franja.closest('header, main, footer, nav')).toBeNull();

    // Al decidir, desaparece.
    pendiente.set(false);
    fixture.detectChanges();
    await fixture.whenStable();
    expect(el.querySelector('qx-franja-privacidad')).toBeNull();
  });

  it('sin decisión pendiente no hay franja ni reserva', async () => {
    const { fixture, el } = await montarEn('/app');
    await completarDiferidos(fixture);
    expect(el.querySelector('qx-franja-privacidad')).toBeNull();
    expect(el.querySelector('[data-testid="reserva-franja"]')).toBeNull();
  });

  for (const url of ['/reportar', '/documento/QTP-2026-000342', '/backoffice', '/entrar']) {
    it(`${url}: nunca hay franja aunque la decisión esté pendiente`, async () => {
      pendiente.set(true);
      const { fixture, el } = await montarEn(url);
      await completarDiferidos(fixture);
      expect(el.querySelector('qx-franja-privacidad')).toBeNull();
      expect(el.querySelector('[data-testid="reserva-franja"]')).toBeNull();
    });
  }

  it('/verificar (pública) sigue la maquetación ciudadana: franja pendiente y botón de accesibilidad', async () => {
    pendiente.set(true);
    const { fixture, el } = await montarEn('/verificar');
    await completarDiferidos(fixture);
    expect(el.querySelector('qx-franja-privacidad')).not.toBeNull();
    expect(el.querySelector('header.cabecera qx-boton-accesibilidad')).not.toBeNull();
  });

  it('pie ciudadano diferido con reserva y sin <nav>; «Más» es el quinto control (un botón) de la barra móvil', async () => {
    const { fixture, el } = await montarEn('/');
    const reserva = el.querySelector('footer.pie [data-testid="reserva-pie"]');
    expect(reserva?.classList.contains('qx-reserva-pie')).toBe(true);
    expect(reserva?.getAttribute('aria-hidden')).toBe('true');
    expect(el.querySelector('[data-testid="pie-portal"]')).toBeNull();
    // «Más» llega diferido: mientras tanto, su hueco de 44 px en el quinto puesto de la barra.
    expect(el.querySelectorAll('nav.nav-movil > ul > li')).toHaveLength(5);
    expect(el.querySelector('nav.nav-movil > ul > li:last-child .qx-reserva-boton')?.getAttribute('aria-hidden')).toBe('true');
    expect(el.querySelector('[data-testid="nav-mas"]')).toBeNull();

    await completarDiferidos(fixture);
    const mas = el.querySelector<HTMLButtonElement>('nav.nav-movil > ul > li:last-child button[data-testid="nav-mas"]');
    expect(mas?.getAttribute('aria-haspopup')).toBe('dialog');
    expect(mas?.getAttribute('aria-expanded')).toBe('false');
    expect(el.querySelector('nav.nav-movil .qx-reserva-boton')).toBeNull();
    expect(el.querySelector('footer.pie [data-testid="pie-portal"]')).not.toBeNull();
    expect(el.querySelector('[data-testid="reserva-pie"]')).toBeNull();
    expect(el.querySelector('footer nav')).toBeNull();
    expect(el.querySelectorAll('nav')).toHaveLength(2);
    expect([...el.querySelectorAll('.nav-movil a')].map((a) => a.textContent?.trim())).toEqual(['Inicio', 'Reportar', 'Mis reportes', 'Infracciones']);
  });

  it('interfaz del backoffice: reserva compacta y pie del personal diferido, sin «Más»', async () => {
    const { fixture, el } = await montarEn('/backoffice');
    expect(el.querySelector('footer.pie .qx-reserva-pie.compacta')).not.toBeNull();
    expect(el.querySelector('[data-testid="nav-mas"]')).toBeNull();
    await completarDiferidos(fixture);
    expect(el.querySelector('footer.pie [data-testid="pie-personal"]')).not.toBeNull();
    expect(el.querySelector('[data-testid="pie-portal"]')).toBeNull();
  });

  for (const url of ['/backoffice', '/entrar']) {
    it(`${url}: la cabecera del personal también lleva «Ajustes de accesibilidad», diferido con su hueco y junto al tema`, async () => {
      const { fixture, el } = await montarEn(url);
      expect(el.querySelector('header.cabecera')?.classList.contains('personal')).toBe(true);
      const reserva = el.querySelector('header.cabecera .acciones .qx-reserva-boton');
      expect(reserva?.getAttribute('aria-hidden')).toBe('true');
      expect(reserva?.nextElementSibling?.tagName).toBe('QX-TEMA-TOGGLE');
      // «Más» sigue siendo solo de la barra ciudadana.
      expect(el.querySelector('nav.nav-movil .qx-reserva-boton')).toBeNull();

      await completarDiferidos(fixture);
      expect(el.querySelector('header.cabecera .qx-reserva-boton')).toBeNull();
      const anfitrion = el.querySelector('header.cabecera .acciones qx-boton-accesibilidad')!;
      expect(anfitrion.nextElementSibling?.tagName).toBe('QX-TEMA-TOGGLE');
      const boton = anfitrion.querySelector<HTMLButtonElement>('[data-testid="btn-accesibilidad"]')!;
      boton.click();
      expect(panel.abrir).toHaveBeenCalledWith(boton);
      expect(el.querySelector('[data-testid="etiqueta-entorno"]')).not.toBeNull();
    });
  }

  it('en la interfaz ciudadana la cabecera no lleva la clase del personal', async () => {
    const { el } = await montarEn('/');
    expect(el.querySelector('header.cabecera')?.classList.contains('personal')).toBe(false);
  });

  /** Acciones de la cabecera en orden: etiqueta del elemento o `data-testid` de la reserva. */
  const acciones = (el: HTMLElement) =>
    [...el.querySelectorAll('header.cabecera .acciones > *')].map((n) => n.getAttribute('data-testid') ?? n.tagName.toLowerCase());

  it('cabecera ciudadana sin sesión (DA-76, AC-10 E10.3): el hueco de la cuenta va primero y después llega «Ingresar» a /ingresar', async () => {
    const { fixture, el } = await montarEn('/');
    const reserva = el.querySelector('header.cabecera [data-testid="reserva-cuenta"]');
    expect(reserva?.classList.contains('qx-reserva-boton')).toBe(true);
    expect(reserva?.classList.contains('reserva-cuenta')).toBe(true);
    expect(reserva?.getAttribute('aria-hidden')).toBe('true');
    expect(acciones(el)).toEqual(['reserva-cuenta', 'reserva-accesibilidad', 'qx-tema-toggle']);
    expect(el.querySelector('[data-testid="btn-cabecera-ingresar"]')).toBeNull();

    await completarDiferidos(fixture);
    expect(acciones(el)).toEqual(['qx-boton-cuenta', 'qx-boton-accesibilidad', 'qx-tema-toggle']);
    const ingresar = el.querySelector<HTMLAnchorElement>('header.cabecera [data-testid="btn-cabecera-ingresar"]');
    expect(ingresar?.getAttribute('href')).toBe('/ingresar');
    expect(ingresar?.textContent?.trim()).toBe('Ingresar');
    expect(el.querySelector('[data-testid="btn-cabecera-cuenta"]')).toBeNull();
    expect(el.querySelector('[data-testid="btn-ir-backoffice"]')).toBeNull();
    // Nada cambia en la navegación.
    expect(el.querySelectorAll('nav')).toHaveLength(2);
  });

  it('con la sesión anónima de reporte sigue «Ingresar»; con una cuenta, «Mi cuenta» a /mi-cuenta', async () => {
    const sesion = TestBed.inject(SesionService);
    await sesion.listo();
    sesion.usuario.set({ id: 'u-anon', is_anonymous: true } as never);
    const { fixture, el } = await montarEn('/app');
    await completarDiferidos(fixture);
    expect(el.querySelector('header.cabecera [data-testid="btn-cabecera-ingresar"]')?.getAttribute('href')).toBe('/ingresar');

    sesion.usuario.set({ id: 'u-cuenta', is_anonymous: false } as never);
    fixture.detectChanges();
    await fixture.whenStable();
    const cuenta = el.querySelector('header.cabecera [data-testid="btn-cabecera-cuenta"]');
    expect(cuenta?.getAttribute('href')).toBe('/mi-cuenta');
    expect(cuenta?.textContent?.trim()).toBe('Mi cuenta');
    expect(el.querySelector('[data-testid="btn-cabecera-ingresar"]')).toBeNull();
  });

  it('el personal (validador) ve «Ir al backoffice» en lugar de «Ingresar»/«Mi cuenta», sin la reserva de la cuenta', async () => {
    const sesion = TestBed.inject(SesionService);
    await sesion.listo();
    sesion.usuario.set({ id: 'u-val', is_anonymous: false } as never);
    sesion.rol.set('validador');
    const { fixture, el } = await montarEn('/');
    expect(el.querySelector('[data-testid="reserva-cuenta"]')).toBeNull();
    await completarDiferidos(fixture);
    expect(el.querySelector('header.cabecera .acciones [data-testid="btn-ir-backoffice"]')).not.toBeNull();
    expect(el.querySelector('qx-boton-cuenta')).toBeNull();
    expect(el.querySelector('[data-testid="btn-cabecera-ingresar"]')).toBeNull();
    expect(el.querySelector('[data-testid="btn-cabecera-cuenta"]')).toBeNull();
  });

  it('interfaz del backoffice (todo): ni la cuenta ni su reserva; portal, accesibilidad y tema', async () => {
    const { fixture, el } = await montarEn('/entrar');
    expect(el.querySelector('[data-testid="reserva-cuenta"]')).toBeNull();
    expect(acciones(el)).toEqual(['reserva-accesibilidad', 'qx-tema-toggle']);
    await completarDiferidos(fixture);
    expect(el.querySelector('qx-boton-cuenta')).toBeNull();
    expect(acciones(el)).toEqual(['qx-boton-portal', 'qx-boton-accesibilidad', 'qx-tema-toggle']);
  });
});

describe('urlDeArranque', () => {
  it('antes de la navegación inicial usa la ruta del navegador; después, la del router', () => {
    expect(urlDeArranque(false, '/', '/backoffice/abc?x=1')).toBe('/backoffice/abc?x=1');
    expect(urlDeArranque(false, '/', '')).toBe('/');
    expect(urlDeArranque(false, '/', 'entrar')).toBe('/entrar');
    expect(urlDeArranque(true, '/reportar', '/backoffice')).toBe('/reportar');
  });
});

describe('urlDeEvento', () => {
  it('toma la pedida al empezar, la definitiva al terminar y la vigente al cancelar o fallar', () => {
    expect(urlDeEvento(new NavigationStart(1, '/backoffice/x'), '/')).toBe('/backoffice/x');
    expect(urlDeEvento(new NavigationEnd(1, '/backoffice', '/entrar'), '/')).toBe('/entrar');
    expect(urlDeEvento(new NavigationCancel(1, '/backoffice', 'guard', NavigationCancellationCode.GuardRejected), '/')).toBe('/');
    expect(urlDeEvento(new NavigationError(1, '/backoffice', new Error('x')), '/reportar')).toBe('/reportar');
  });

  it('una cancelación por redirección o por otra navegación no cambia la URL (sin pasar por / entre dos rutas del backoffice)', () => {
    expect(urlDeEvento(new NavigationCancel(1, '/backoffice', 'redirige', NavigationCancellationCode.Redirect), '/')).toBeNull();
    expect(urlDeEvento(new NavigationCancel(1, '/backoffice', 'otra', NavigationCancellationCode.SupersededByNewNavigation), '/')).toBeNull();
  });
});

/**
 * Recarga de `/backoffice/**` en la superficie `todo`: `rolGuard` espera la sesión y el rol antes de activar la ruta.
 * La cabecera del personal debe pintarse desde el primer render, sin pasar por la ciudadana.
 */
describe('AppComponent (recarga en /backoffice con la guarda pendiente, superficie todo)', () => {
  let liberar: (resultado: boolean | UrlTree) => void = () => undefined;
  let avisarGuarda: () => void = () => undefined;
  /** Resuelve cuando el router ya evalúa la guarda (y `liberar` apunta a su promesa). */
  let guardaEvaluando = Promise.resolve();
  const guardaPendiente = () => {
    avisarGuarda();
    return new Promise<boolean | UrlTree>((resolver) => {
      liberar = resolver;
    });
  };

  beforeEach(() => {
    guardaEvaluando = new Promise<void>((resolver) => {
      avisarGuarda = resolver;
    });
  });

  async function configurar(urlNavegador: string) {
    await TestBed.configureTestingModule({
      imports: [AppComponent],
      providers: [
        provideRouter([
          { path: '', pathMatch: 'full', component: PantallaPruebaComponent },
          { path: 'entrar', component: PantallaPruebaComponent },
          { path: 'backoffice', canActivate: [guardaPendiente], children: [{ path: '**', component: PantallaPruebaComponent }] },
        ]),
        { provide: MOCK_PLATFORM_LOCATION_CONFIG, useValue: { startUrl: `https://qtpillo.test${urlNavegador}` } },
        { provide: PlatformLocation, useClass: MockPlatformLocation },
        { provide: SupabaseService, useValue: { configurado: false, cliente: {} } },
        { provide: SwUpdate, useValue: SW_DOBLE },
        { provide: MODO_DESARROLLO_PWA, useValue: false },
        { provide: SUPERFICIE, useValue: 'todo' },
        { provide: URL_PORTAL, useValue: '' },
      ],
    }).compileComponents();
  }

  const etiquetaEntorno = (el: HTMLElement) => el.querySelector('[data-testid="etiqueta-entorno"]');

  it('pinta la cabecera del personal antes de navegar y mientras la guarda espera', async () => {
    await configurar('/backoffice/integracion');
    const fixture = TestBed.createComponent(AppComponent);
    fixture.detectChanges();
    const el = fixture.nativeElement as HTMLElement;
    expect(TestBed.inject(Router).url).toBe('/');
    expect(etiquetaEntorno(el)?.textContent).toBe('Backoffice · validación');
    expect(el.querySelector('[data-testid="nav-reportar"]')).toBeNull();

    const navegacion = TestBed.inject(Router).navigateByUrl('/backoffice/integracion');
    await guardaEvaluando;
    fixture.detectChanges();
    expect(etiquetaEntorno(el)).not.toBeNull();

    // La guarda redirige a /entrar (sin sesión): la interfaz sigue siendo la del personal.
    liberar(TestBed.inject(Router).parseUrl('/entrar'));
    await navegacion;
    await fixture.whenStable();
    fixture.detectChanges();
    expect(TestBed.inject(Router).url).toBe('/entrar');
    expect(etiquetaEntorno(el)).not.toBeNull();
  });

  it('desde la portada cambia a la del personal al empezar la navegación y vuelve a la ciudadana si la guarda la rechaza', async () => {
    await configurar('/');
    const fixture = TestBed.createComponent(AppComponent);
    const router = TestBed.inject(Router);
    await router.navigateByUrl('/');
    fixture.detectChanges();
    const el = fixture.nativeElement as HTMLElement;
    expect(etiquetaEntorno(el)).toBeNull();

    const navegacion = router.navigateByUrl('/backoffice');
    await guardaEvaluando;
    fixture.detectChanges();
    expect(etiquetaEntorno(el)).not.toBeNull();

    liberar(false);
    expect(await navegacion).toBe(false);
    await fixture.whenStable();
    fixture.detectChanges();
    expect(router.url).toBe('/');
    expect(etiquetaEntorno(el)).toBeNull();
    expect(el.querySelector('[data-testid="nav-reportar"]')).not.toBeNull();
  });
});

describe('asistenteVisibleEn', () => {
  it('nunca en /entrar, ni en el backoffice sin rol, ni en el expediente con su barra de decisión', () => {
    expect(asistenteVisibleEn('/', false, false)).toBe(true);
    expect(asistenteVisibleEn('/infracciones?x=1', false, false)).toBe(true);
    expect(asistenteVisibleEn('/entrar', true, false)).toBe(false);
    expect(asistenteVisibleEn('/entrar?volver=%2F', true, true)).toBe(false);
    expect(asistenteVisibleEn('/backoffice', true, false)).toBe(false);
    expect(asistenteVisibleEn('/backoffice', true, true)).toBe(true);
    expect(asistenteVisibleEn('/backoffice/metricas', true, true)).toBe(true);
    expect(asistenteVisibleEn('/backoffice/0b0e0000-0000-4000-8000-000000000001', true, true)).toBe(false);
  });

  it('nunca en las páginas de credenciales (DA-76, AC-13 E13.4): la lista local es RUTAS_DE_CREDENCIALES', () => {
    for (const ruta of RUTAS_DE_CREDENCIALES) {
      for (const [enBackoffice, conRol] of [
        [false, false],
        [false, true],
        [true, true],
      ] as const) {
        expect(asistenteVisibleEn(ruta, enBackoffice, conRol), `${ruta} ${enBackoffice} ${conRol}`).toBe(false);
      }
    }
    expect(asistenteVisibleEn('/ingresar?volver=%2Fmis-reportes', false, false)).toBe(false);
    expect(asistenteVisibleEn('/crear-cuenta?volver=%2Finfracciones', false, false)).toBe(false);
    expect(asistenteVisibleEn('/confirmar-correo#token_hash=0123456789abcdef0123&type=email', false, false)).toBe(false);
    expect(asistenteVisibleEn('/restablecer-contrasena#token_hash=0123456789abcdef0123&type=recovery', true, true)).toBe(false);
    expect(asistenteVisibleEn('/recuperar-contrasena;x=1', false, false)).toBe(false);
    // Solo el primer segmento exacto: rutas parecidas y las demás del portal sí lo tienen.
    for (const ruta of ['/ingresarx', '/mi-cuenta', '/crear', '/mis-reportes?volver=/ingresar', '/verificar/QTP-2026-000001']) {
      expect(asistenteVisibleEn(ruta, false, false), ruta).toBe(true);
    }
  });
});

describe('AppComponent (asistente, AS-R02)', () => {
  const EXPEDIENTE = '/backoffice/0b0e0000-0000-4000-8000-000000000001';
  const apiOriginal = environment.apiUrl;
  const transmitir = vi.fn(async (_c: unknown, emitir: (e: object) => void) => {
    emitir({ tipo: 'texto', texto: 'Hola.' });
    emitir({ tipo: 'fin', motivo: 'completo', enlaces: [], sugerencias: [], fuentes: [], motor: { modelo: null, degradado: true, audiencia: 'publico', prompt_version: 'a1b2c3d4e5f6' } });
  });

  beforeEach(async () => {
    Object.assign(environment, { apiUrl: 'https://api.example.test' });
    transmitir.mockClear();
    await TestBed.configureTestingModule({
      imports: [AppComponent],
      deferBlockBehavior: DeferBlockBehavior.Manual,
      providers: [
        provideRouter([
          ...RUTAS,
          { path: 'backoffice/:id', component: PantallaPruebaComponent },
          ...RUTAS_DE_CREDENCIALES.filter((r) => r !== '/entrar').map((r) => ({ path: r.slice(1), component: PantallaPruebaComponent })),
        ]),
        { provide: SupabaseService, useValue: { configurado: false, cliente: {} } },
        { provide: SwUpdate, useValue: SW_DOBLE },
        { provide: MODO_DESARROLLO_PWA, useValue: false },
        { provide: SUPERFICIE, useValue: 'todo' },
        { provide: URL_PORTAL, useValue: '' },
        { provide: AsistenteCliente, useValue: { configurado: true, transmitir } },
      ],
    }).compileComponents();
  });

  afterEach(() => Object.assign(environment, { apiUrl: apiOriginal }));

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

  const lanzador = (el: HTMLElement) => el.querySelector('qx-asistente-lanzador');

  it('en / el lanzador llega diferido, sin reserva, como último elemento de la raíz y sin llamar a la API (AC-01.3)', async () => {
    const { el } = await montarEn('/');
    expect(lanzador(el)).not.toBeNull();
    expect(el.lastElementChild?.tagName.toLowerCase()).toBe('qx-asistente-lanzador');
    expect(el.querySelector('[data-testid="btn-asistente"]')?.getAttribute('aria-label')).toBe('Abrir el asistente');
    expect(transmitir).not.toHaveBeenCalled();
  });

  for (const url of ['/reportar', '/entrar', '/documento/QTP-2026-000342', '/backoffice']) {
    it(`${url}: sin lanzador (AC-02.1)`, async () => {
      const { el } = await montarEn(url);
      expect(lanzador(el)).toBeNull();
    });
  }

  for (const url of ['/ingresar', '/crear-cuenta', '/recuperar-contrasena', '/restablecer-contrasena#token_hash=0123456789abcdef0123&type=recovery', '/confirmar-correo']) {
    it(`${url}: sin lanzador en las páginas de credenciales (DA-76, AC-13 E13.4)`, async () => {
      const { el } = await montarEn(url);
      expect(lanzador(el)).toBeNull();
      // La maquetación sigue siendo la ciudadana (superficie todo).
      expect(el.querySelector('[data-testid="etiqueta-entorno"]')).toBeNull();
    });
  }

  it('con sesión de validación en /backoffice sí; en el expediente no', async () => {
    const sesion = TestBed.inject(SesionService);
    await sesion.listo();
    sesion.usuario.set({ id: 'u-val', is_anonymous: false } as never);
    sesion.rol.set('validador');
    const { fixture, el } = await montarEn('/backoffice');
    expect(lanzador(el)).not.toBeNull();
    await TestBed.inject(Router).navigateByUrl(EXPEDIENTE);
    await pintar(fixture);
    expect(lanzador(el)).toBeNull();
  });

  it('sin PUBLIC_API_URL no hay lanzador', async () => {
    Object.assign(environment, { apiUrl: '  ' });
    const { el } = await montarEn('/');
    expect(lanzador(el)).toBeNull();
  });

  it('con avisos de la PWA en pantalla el lanzador se oculta', async () => {
    TestBed.inject(ActualizacionPwaService).iniciar();
    versiones.next({ type: 'VERSION_READY', currentVersion: { hash: 'a' }, latestVersion: { hash: 'b' } });
    const { el } = await montarEn('/app');
    expect(el.querySelector('[data-testid="avisos-pwa"]')).not.toBeNull();
    expect(lanzador(el)).toBeNull();
  });

  it('ir a /reportar desmonta el lanzador; al volver reaparece y la conversación en memoria sigue ahí (AC-02.3)', async () => {
    const { fixture, el } = await montarEn('/');
    const asistente = TestBed.inject(AsistenteService);
    await asistente.enviar('Pregunta');
    expect(asistente.mensajes()).toHaveLength(2);
    await TestBed.inject(Router).navigateByUrl('/reportar');
    await pintar(fixture);
    expect(lanzador(el)).toBeNull();
    await TestBed.inject(Router).navigateByUrl('/');
    await pintar(fixture);
    expect(lanzador(el)).not.toBeNull();
    expect(TestBed.inject(AsistenteService).mensajes()).toHaveLength(2);
  });
});

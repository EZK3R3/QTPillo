import { PlatformLocation } from '@angular/common';
import { MOCK_PLATFORM_LOCATION_CONFIG, MockPlatformLocation } from '@angular/common/testing';
import { Component } from '@angular/core';
import { DeferBlockState, TestBed, type ComponentFixture } from '@angular/core/testing';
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

import { AppComponent, esRutaBackoffice, layoutDeHoja, rutaVerificacion, urlDeArranque, urlDeEvento } from './app.component';
import { SesionService } from './compartido/clientes/sesion.service';
import { SupabaseService } from './compartido/clientes/supabase.service';
import { ActualizacionPwaService, MODO_DESARROLLO_PWA } from './compartido/pwa/actualizacion-pwa.service';
import { InstalacionPwaService, type BeforeInstallPromptEvent } from './compartido/pwa/instalacion-pwa.service';
import { SUPERFICIE, URL_PORTAL } from './compartido/superficie/superficie-activa';

@Component({ selector: 'qx-pantalla-prueba', template: '<p data-testid="pantalla-prueba">pantalla</p>' })
class PantallaPruebaComponent {}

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

  it('cabecera del personal: etiqueta de entorno, marca a la bandeja, Bandeja y Verificar, portal ciudadano en cabecera y pie', async () => {
    const el = await montar('https://portal.qtpillo.test');
    expect(el.querySelector('[data-testid="etiqueta-entorno"]')?.textContent).toBe('Backoffice · validación');
    expect(el.querySelector('[data-testid="marca"]')?.getAttribute('href')).toBe('/backoffice');
    expect(el.querySelector('[data-testid="marca"]')?.getAttribute('aria-label')).toContain('backoffice');
    const navegacion = [...el.querySelectorAll('.nav-escritorio a')].map((a) => a.textContent?.trim());
    expect(navegacion).toEqual(['Bandeja', 'Verificar']);
    expect(el.querySelector('[data-testid="nav-reportar"]')).toBeNull();
    expect(el.querySelector('[data-testid="lnk-ir-portal"]')?.getAttribute('href')).toBe('https://portal.qtpillo.test');
    expect(el.querySelector('[data-testid="pie-ir-portal"]')?.getAttribute('href')).toBe('https://portal.qtpillo.test');
    expect(el.querySelector('[data-testid="pie-sin-datos"]')?.textContent).toContain('Entorno del personal');
    expect(el.querySelector('[data-testid="btn-ir-backoffice"]')).toBeNull();
  });

  it('sin PUBLIC_PORTAL_URL (desarrollo) no pinta enlaces al portal', async () => {
    const el = await montar('');
    expect(el.querySelector('[data-testid="lnk-ir-portal"]')).toBeNull();
    expect(el.querySelector('[data-testid="pie-ir-portal"]')).toBeNull();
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
    expect(el.querySelector('[data-testid="pie-sin-datos"]')?.textContent).toContain('Sin datos personales');
    expect(el.querySelector('[data-testid="lnk-ir-portal"]')).toBeNull();
    expect(el.querySelector('[data-testid="pie-ir-portal"]')).toBeNull();
    expect(el.querySelector('[data-testid="pie-verificar"]')?.getAttribute('href')).toBe('/verificar');
  }

  function esperarBackoffice(el: HTMLElement) {
    expect(textos(el, '.nav-escritorio a')).toEqual(['Bandeja', 'Verificar']);
    expect(textos(el, '.nav-movil a')).toEqual(['Bandeja', 'Verificar']);
    // Sin choque con `nav-bandeja` de la subnavegación del backoffice.
    expect(el.querySelector('.nav-escritorio [data-testid="nav-cabecera-bandeja"]')?.getAttribute('href')).toBe('/backoffice');
    expect(el.querySelector('[data-testid="nav-bandeja"]')).toBeNull();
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
    // «Verificar» no saca del backoffice: cabecera (escritorio y móvil) y pie van a /backoffice/verificar.
    expect(el.querySelector('.nav-escritorio [data-testid="nav-cabecera-verificar"]')?.getAttribute('href')).toBe('/backoffice/verificar');
    expect([...el.querySelectorAll('.nav-movil a')].map((a) => a.getAttribute('href'))).toEqual(['/backoffice', '/backoffice/verificar']);
    expect(el.querySelector('footer.pie [data-testid="pie-verificar"]')?.getAttribute('href')).toBe('/backoffice/verificar');
    expect(el.querySelector('[data-testid="nav-verificar"]')).toBeNull();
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

  it('/entrar sin rol de validación: la interfaz es la del personal, pero «Verificar» es la verificación pública', async () => {
    const { el } = await montarEn('/entrar');
    expect(el.querySelector('[data-testid="etiqueta-entorno"]')).not.toBeNull();
    expect(el.querySelector('[data-testid="nav-cabecera-verificar"]')?.getAttribute('href')).toBe('/verificar');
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

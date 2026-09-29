import { computed, signal } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { Router, provideRouter } from '@angular/router';
import { RouterTestingHarness } from '@angular/router/testing';

import { SesionService } from '../../../compartido/clientes/sesion.service';
import { SalidaSesionService } from '../../captura/servicios/salida-sesion.service';
import { AdminConfiguracionService } from '../servicios/admin-configuracion.service';
import { AdminIntegracionService } from '../servicios/admin-integracion.service';
import { AdminService } from '../servicios/admin.service';
import { AuditoriaService } from '../servicios/auditoria.service';
import { ADMIN_ROUTES, SECCIONES_ADMIN } from './admin.routes';

/** Servicios sin datos: cada sección debe pintar su estado vacío honesto, nunca ceros ni cifras. */
const vacios = [
  { provide: AdminService, useValue: { infracciones: async () => [], literales: async () => [], reglas: async () => [], perfilesUsuario: async () => [], perfilesEjecucion: async () => [] } },
  { provide: AdminConfiguracionService, useValue: { versiones: async () => [], vigente: async () => null } },
  { provide: AdminIntegracionService, useValue: { clientes: async () => [], claves: async () => [] } },
  { provide: AuditoriaService, useValue: { pagina: async () => ({ filas: [], hayMas: false }) } },
];

async function montar(ruta: string) {
  const usuario = signal({ anonima: false });
  const sesionFalsa = {
    usuario,
    uid: signal('00000000-0000-4000-8000-0000000000ad'),
    rol: signal<'administrador'>('administrador'),
    tieneSesion: computed(() => usuario() !== null),
    esAnonimo: computed(() => false),
    listo: () => Promise.resolve(),
  };
  TestBed.configureTestingModule({
    providers: [
      provideRouter([{ path: 'backoffice/admin', children: ADMIN_ROUTES }]),
      { provide: SesionService, useValue: sesionFalsa },
      { provide: SalidaSesionService, useValue: { cerrarSesion: async () => 'salio' as const } },
      ...vacios,
    ],
  });
  const harness = await RouterTestingHarness.create();
  await harness.navigateByUrl(ruta);
  await harness.fixture.whenStable();
  await new Promise((resolver) => setTimeout(resolver, 0));
  harness.detectChanges();
  const raiz: HTMLElement = harness.routeNativeElement!.ownerDocument.body;
  return { harness, raiz, router: TestBed.inject(Router) };
}

describe('AdminShellComponent y ADMIN_ROUTES', () => {
  // Primer montaje del archivo: paga la carga en frío de las rutas lazy y, con la suite en paralelo y cobertura, supera los 5 s.
  it('lista las ocho secciones como enlaces tab-<seccion> y redirige la raíz a catálogos', { timeout: 15_000 }, async () => {
    const { raiz, router } = await montar('/backoffice/admin');
    expect(router.url).toBe('/backoffice/admin/catalogos');
    expect(raiz.querySelector('[data-testid="pantalla-admin"]')).not.toBeNull();
    const enlaces = Array.from(raiz.querySelectorAll<HTMLAnchorElement>('nav.secciones a'));
    expect(enlaces.map((a) => a.dataset['testid'])).toEqual(SECCIONES_ADMIN.map((s) => `tab-${s.ruta}`));
    expect(enlaces.map((a) => a.getAttribute('href'))).toEqual(SECCIONES_ADMIN.map((s) => `/backoffice/admin/${s.ruta}`));
    expect(raiz.querySelector('[data-testid="tab-catalogos"]')?.getAttribute('aria-current')).toBe('page');
    expect(raiz.querySelector('[data-testid="seccion-admin-catalogos"]')).not.toBeNull();
  });

  // Un caso por sección: cada una monta su ruta lazy por separado y queda muy por debajo del límite de 5 s también
  // con la instrumentación de cobertura, y un fallo nombra la sección.
  it.each([...SECCIONES_ADMIN])('la sección $ruta pinta su título y, sin datos, un estado vacío honesto sin cifras', async (seccion) => {
    const { raiz } = await montar(`/backoffice/admin/${seccion.ruta}`);
    const cuerpo = raiz.querySelector(`[data-testid="seccion-admin-${seccion.ruta}"]`);
    expect(cuerpo, seccion.ruta).not.toBeNull();
    expect(cuerpo?.querySelector('h2')?.textContent?.trim()).toBe(seccion.etiqueta);
    if (seccion.ruta === 'configuraciones') {
      expect(cuerpo?.textContent, seccion.ruta).toMatch(/todavía no tiene versiones/);
    } else if (seccion.ruta === 'simulacion') {
      // Simulación es la explicación estática del pipeline: no depende de datos ni pinta estado vacío.
      expect(cuerpo?.querySelector('[data-testid="diagrama-pipeline"]'), seccion.ruta).not.toBeNull();
    } else {
      expect(cuerpo?.querySelector('[data-testid="estado-vacio"]')?.textContent, seccion.ruta).toMatch(/Sin datos/);
    }
    expect(cuerpo?.textContent).not.toMatch(/\d+\s*%/);
    expect(raiz.querySelector(`[data-testid="tab-${seccion.ruta}"]`)?.getAttribute('aria-current')).toBe('page');
  });
});

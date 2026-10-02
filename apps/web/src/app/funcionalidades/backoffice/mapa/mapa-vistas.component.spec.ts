import { computed, signal } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { Router, provideRouter } from '@angular/router';
import { RouterTestingHarness } from '@angular/router/testing';
import { provideEchartsCore } from 'ngx-echarts';
import { vi } from 'vitest';

import { SesionService } from '../../../compartido/clientes/sesion.service';
import { SalidaSesionService } from '../../captura/servicios/salida-sesion.service';
import { MapaVistasComponent } from './mapa-vistas.component';
import { REGISTRAR_MAPA } from './registro-mapas';
import { CATALOGO_SINTETICO, GEOJSON_COMUNAS, mapaComunas, resumenDeMapa } from './territorial/mapa-territorial.fixtures';
import { DESCARGAR_ARCHIVO, PUERTO_MAPA_TERRITORIAL, RETARDO_FILTROS_MS } from './territorial/puerto-mapa-territorial';

/** `/backoffice/mapa`: navegación, título y el mapa territorial real sobre un puerto doble y un ECharts falso. Sin red. */
async function montar(url = '/backoffice/mapa') {
  (globalThis as unknown as { ResizeObserver?: unknown }).ResizeObserver ??= class {
    observe(): void {
      /* nada */
    }
    unobserve(): void {
      /* nada */
    }
    disconnect(): void {
      /* nada */
    }
  };
  const instancia = { setOption: vi.fn(), resize: vi.fn(), dispose: vi.fn(), isDisposed: () => false, on: vi.fn(), off: vi.fn(), showLoading: vi.fn(), hideLoading: vi.fn(), dispatchAction: vi.fn() };
  const usuario = signal({ anonima: false });
  TestBed.configureTestingModule({
    providers: [
      provideRouter([{ path: 'backoffice/mapa', component: MapaVistasComponent }]),
      provideEchartsCore({ echarts: { init: vi.fn(() => instancia) } }),
      {
        provide: SesionService,
        useValue: {
          usuario,
          uid: signal('00000000-0000-4000-8000-0000000000b2'),
          rol: signal<'validador'>('validador'),
          tieneSesion: computed(() => true),
          esAnonimo: computed(() => false),
          listo: () => Promise.resolve(),
        },
      },
      { provide: SalidaSesionService, useValue: { cerrarSesion: async () => 'salio' as const } },
      {
        provide: PUERTO_MAPA_TERRITORIAL,
        useValue: {
          geojson: async () => GEOJSON_COMUNAS,
          agregados: async () => mapaComunas(),
          resumen: async () => resumenDeMapa(mapaComunas()),
          detalle: vi.fn(),
          codigos: async () => CATALOGO_SINTETICO,
        },
      },
      { provide: REGISTRAR_MAPA, useValue: vi.fn() },
      { provide: DESCARGAR_ARCHIVO, useValue: vi.fn() },
      { provide: RETARDO_FILTROS_MS, useValue: 0 },
    ],
  });
  const harness = await RouterTestingHarness.create();
  await harness.navigateByUrl(url);
  const refrescar = async () => {
    await new Promise((resolver) => setTimeout(resolver, 0));
    harness.detectChanges();
    await harness.fixture.whenStable();
    harness.detectChanges();
  };
  await refrescar();
  const raiz = harness.routeNativeElement!;
  const por = (testid: string) => raiz.querySelector<HTMLElement>(`[data-testid="${testid}"]`);
  const hasta = async (condicion: () => boolean, ms = 5000) => {
    const limite = Date.now() + ms;
    while (!condicion()) {
      if (Date.now() > limite) throw new Error('Se agotó la espera');
      await refrescar();
    }
  };
  return { harness, raiz, por, refrescar, hasta, router: TestBed.inject(Router) };
}

describe('MapaVistasComponent', () => {
  it('una sola vista: navegación, título y el mapa territorial con su lectura estratégica, sin pestañas', { timeout: 20_000 }, async () => {
    const { por, raiz, hasta } = await montar();
    await hasta(() => por('pantalla-mapa-territorial') !== null && por('lectura-estrategica') !== null);
    expect(raiz.querySelectorAll('[data-testid="navegacion-backoffice"]')).toHaveLength(1);
    expect(por('pantalla-mapa-vistas')?.querySelector('h1')?.textContent?.trim()).toBe('Mapa de reportes');
    expect(raiz.querySelector('[role="tablist"]')).toBeNull();
    expect(raiz.querySelector('[data-testid^="tab-mapa-"]')).toBeNull();
    expect(raiz.querySelector('[data-testid^="panel-mapa-"]')).toBeNull();
  });

  it('un enlace guardado con ?vista=celdas abre el mapa territorial y quita el parámetro conservando los demás', { timeout: 20_000 }, async () => {
    const { por, hasta, router } = await montar('/backoffice/mapa?vista=celdas&origenes=real,simulado');
    await hasta(() => por('pantalla-mapa-territorial') !== null && !router.url.includes('vista='));
    expect(router.url).toContain('origenes=real,simulado');
  });

  it('el botón de atajos de la navegación abre la ayuda', { timeout: 20_000 }, async () => {
    const { raiz, refrescar } = await montar();
    raiz.querySelector<HTMLButtonElement>('[data-testid="btn-atajos"]')!.click();
    await refrescar();
    expect(document.body.querySelector('[role="dialog"]')).not.toBeNull();
  });
});

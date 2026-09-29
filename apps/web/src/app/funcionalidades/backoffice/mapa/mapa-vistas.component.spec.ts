import { computed, signal } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { Router, provideRouter } from '@angular/router';
import { RouterTestingHarness } from '@angular/router/testing';
import { provideEchartsCore } from 'ngx-echarts';
import { vi } from 'vitest';

import { SesionService } from '../../../compartido/clientes/sesion.service';
import { SalidaSesionService } from '../../captura/servicios/salida-sesion.service';
import { CIUDAD_SINTETICA, INFRACCIONES_SINTETICAS } from './mapa-calor.fixtures';
import { MapaVistasComponent } from './mapa-vistas.component';
import { REGISTRAR_MAPA } from './registro-mapas';
import { MapaService } from './servicios/mapa.service';
import { GEOJSON_COMUNAS, mapaComunas } from './territorial/mapa-territorial.fixtures';
import { DESCARGAR_ARCHIVO, PUERTO_MAPA_TERRITORIAL, RETARDO_FILTROS_MS } from './territorial/puerto-mapa-territorial';

/**
 * `/backoffice/mapa`: pestañas Territorios (por defecto) y Celdas con las dos vistas reales sobre dobles de sus
 * servicios y un ECharts falso. Sin red.
 */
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
        useValue: { geojson: async () => GEOJSON_COMUNAS, agregados: async () => mapaComunas(), detalle: vi.fn(), codigos: async () => [] },
      },
      {
        provide: MapaService,
        useValue: {
          ciudadesConLimite: async () => [{ codigoDane: CIUDAD_SINTETICA.codigo_dane, nombre: CIUDAD_SINTETICA.nombre, limite: CIUDAD_SINTETICA.limite }],
          codigos: async () => INFRACCIONES_SINTETICAS.map((i) => ({ codigo: i.codigo, descripcion: i.descripcion })),
          mapaCalor: vi.fn(),
          serie: vi.fn(),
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
  it('abre en Territorios: pestaña seleccionada con tabindex 0, el mapa territorial montado y Celdas sin montar', { timeout: 20_000 }, async () => {
    const { por, raiz, hasta } = await montar();
    expect(por('pantalla-mapa-vistas')?.getAttribute('data-vista')).toBe('territorios');
    expect(por('tab-mapa-territorios')?.getAttribute('aria-selected')).toBe('true');
    expect(por('tab-mapa-territorios')?.getAttribute('tabindex')).toBe('0');
    expect(por('tab-mapa-celdas')?.getAttribute('tabindex')).toBe('-1');
    expect(por('tab-mapa-celdas')?.getAttribute('aria-controls')).toBe('panel-mapa-celdas');
    expect(por('panel-mapa-territorios')?.hidden).toBe(false);
    expect(por('panel-mapa-territorios')?.getAttribute('aria-labelledby')).toBe('tab-mapa-territorios');
    await hasta(() => por('pantalla-mapa-territorial') !== null);
    expect(por('pantalla-mapa')).toBeNull();
    expect(raiz.querySelectorAll('[data-testid="navegacion-backoffice"]')).toHaveLength(1);
    expect(por('pantalla-mapa-vistas')?.querySelector('h1')?.textContent?.trim()).toBe('Mapa de reportes');
  });

  it('elegir Celdas escribe ?vista=celdas conservando los demás parámetros y monta el mapa de calor sin repetir navegación ni título', { timeout: 20_000 }, async () => {
    const { por, raiz, refrescar, hasta, router } = await montar('/backoffice/mapa?origenes=real,simulado');
    por('tab-mapa-celdas')!.click();
    await refrescar();
    expect(router.url).toBe('/backoffice/mapa?origenes=real,simulado&vista=celdas');
    expect(por('tab-mapa-celdas')?.getAttribute('aria-selected')).toBe('true');
    expect(por('panel-mapa-territorios')?.hidden).toBe(true);
    await hasta(() => por('pantalla-mapa') !== null);
    // Las celdas agregan todos los orígenes: insignia fija mientras no filtren por origen (DA-12).
    expect(por('insignia-origen-celdas')?.textContent?.trim()).toBe('Todos los orígenes: no son métricas oficiales');
    expect(por('panel-mapa-territorios')?.querySelector('[data-testid="insignia-origen-celdas"]')).toBeNull();
    expect(raiz.querySelectorAll('[data-testid="navegacion-backoffice"]')).toHaveLength(1);
    expect(raiz.querySelectorAll('h1')).toHaveLength(1);
    por('tab-mapa-territorios')!.click();
    await refrescar();
    expect(router.url).toBe('/backoffice/mapa?origenes=real,simulado');
    expect(por('pantalla-mapa-territorial')).not.toBeNull();
    expect(por('pantalla-mapa')).not.toBeNull();
    // Pulsar la pestaña ya activa no navega.
    por('tab-mapa-territorios')!.click();
    await refrescar();
    expect(router.url).toBe('/backoffice/mapa?origenes=real,simulado');
  });

  it('una vista desconocida en la URL abre Territorios', { timeout: 20_000 }, async () => {
    const { por } = await montar('/backoffice/mapa?vista=satelite');
    expect(por('tab-mapa-territorios')?.getAttribute('aria-selected')).toBe('true');
  });

  it('las flechas, Inicio y Fin mueven el foco entre las pestañas; otras teclas no', { timeout: 20_000 }, async () => {
    const { por } = await montar();
    // El gestor de foco del CDK lee keyCode, como los navegadores.
    const teclear = (key: string, keyCode: number) => {
      const evento = new KeyboardEvent('keydown', { key, bubbles: true, cancelable: true });
      Object.defineProperty(evento, 'keyCode', { value: keyCode });
      document.activeElement?.dispatchEvent(evento);
    };
    por('tab-mapa-territorios')!.focus();
    teclear('ArrowRight', 39);
    expect(document.activeElement).toBe(por('tab-mapa-celdas'));
    teclear('Home', 36);
    expect(document.activeElement).toBe(por('tab-mapa-territorios'));
    teclear('End', 35);
    expect(document.activeElement).toBe(por('tab-mapa-celdas'));
    teclear('ArrowLeft', 37);
    expect(document.activeElement).toBe(por('tab-mapa-territorios'));
    teclear('a', 65);
    expect(document.activeElement).toBe(por('tab-mapa-territorios'));
    expect(por('tab-mapa-territorios')?.getAttribute('aria-selected')).toBe('true');
  });

  it('el botón de atajos de la navegación abre la ayuda', { timeout: 20_000 }, async () => {
    const { raiz, refrescar } = await montar();
    raiz.querySelector<HTMLButtonElement>('[data-testid="btn-atajos"]')!.click();
    await refrescar();
    expect(document.body.querySelector('[role="dialog"]')).not.toBeNull();
  });
});

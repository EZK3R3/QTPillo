import { Component, signal } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import type { EChartsCoreOption } from 'echarts/core';
import { provideEchartsCore } from 'ngx-echarts';
import { vi } from 'vitest';

import { PreferenciasAccesibilidadService } from '../accesibilidad/preferencias-accesibilidad.service';
import { GraficaComponent } from './grafica.component';
import { TOKENS_CATEGORICOS } from './tema-graficas';

const RESUMEN = 'F1 por categoría de fraude';
const ETIQUETA_INGLES = 'This is a chart with type Bar. The data for __limite__ is NaN.';

/** Lo que ECharts (visual/aria) hace con la etiqueta accesible; el resto se registra sin dibujar (jsdom no mide ni pinta). */
interface AriaFalsa {
  enabled?: boolean;
  label?: { enabled?: boolean; description?: string };
}

/**
 * ECharts falso: registra `init` y `setOption`. Como el real, con `aria.enabled` y `aria.label.enabled` distinto
 * de `false` escribe `aria-label` en el contenedor: la descripción si viene y, si no, su texto automático en
 * inglés con las series internas. Así el spec reproduce el defecto E3.1 si la gráfica no entrega el resumen.
 */
function echartsFalso() {
  let contenedor: HTMLElement | null = null;
  const setOption = vi.fn((opciones: Record<string, unknown>) => {
    const aria = opciones['aria'] as AriaFalsa | undefined;
    if (!contenedor || !aria?.enabled || aria.label?.enabled === false) return;
    contenedor.setAttribute('role', 'img');
    contenedor.setAttribute('aria-label', aria.label?.description || ETIQUETA_INGLES);
  });
  const instancia = {
    setOption,
    resize: vi.fn(),
    dispose: vi.fn(),
    isDisposed: () => false,
    on: vi.fn(),
    off: vi.fn(),
    showLoading: vi.fn(),
    hideLoading: vi.fn(),
  };
  const init = vi.fn((dom: HTMLElement, _tema?: unknown, _initOpts?: unknown) => {
    contenedor = dom;
    return instancia;
  });
  return { modulo: { init }, init, setOption };
}

@Component({
  imports: [GraficaComponent],
  template: `
    <qx-grafica [opciones]="opciones()" titulo="Fraude por categoría" [resumen]="resumen()" [alto]="200" testid="grafica-fraude">
      <p class="hijo">tabla</p>
    </qx-grafica>
  `,
})
class AnfitrionComponent {
  readonly opciones = signal<EChartsCoreOption>({ series: [{ type: 'bar', data: [1, 2] }] });
  readonly resumen = signal(RESUMEN);
}

async function esperarA(condicion: () => boolean, ms = 1000): Promise<void> {
  const limite = Date.now() + ms;
  while (!condicion()) {
    if (Date.now() > limite) throw new Error('Se agotó la espera');
    await new Promise((resolver) => setTimeout(resolver, 5));
  }
}

describe('qx-grafica', () => {
  beforeAll(() => {
    // jsdom no implementa ResizeObserver y ngx-echarts lo exige con autoResize.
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
  });

  async function montar() {
    const falso = echartsFalso();
    TestBed.configureTestingModule({ imports: [AnfitrionComponent], providers: [provideEchartsCore({ echarts: falso.modulo })] });
    const fixture = TestBed.createComponent(AnfitrionComponent);
    fixture.detectChanges();
    await esperarA(() => falso.setOption.mock.calls.length > 0);
    const raiz: HTMLElement = fixture.nativeElement;
    const lienzo = raiz.querySelector<HTMLElement>('.lienzo')!;
    const ultimaOpcion = () => falso.setOption.mock.calls.at(-1)![0] as Record<string, unknown>;
    return { fixture, raiz, lienzo, falso, ultimaOpcion };
  }

  it('inicializa ECharts en SVG y combina la base de tokens con las opciones propias', async () => {
    const { falso } = await montar();
    expect(falso.init).toHaveBeenCalledTimes(1);
    expect(falso.init.mock.calls[0][2]).toEqual({ renderer: 'svg' });
    const opciones = falso.setOption.mock.calls[0][0] as Record<string, unknown>;
    expect(opciones['series']).toEqual([{ type: 'bar', data: [1, 2] }]);
    expect(opciones['aria']).toEqual({ enabled: true, decal: { show: true }, label: { enabled: true, description: RESUMEN } });
    expect(opciones['color']).toHaveLength(TOKENS_CATEGORICOS.length);
    expect(opciones['backgroundColor']).toBe('transparent');
    expect(typeof opciones['animation']).toBe('boolean');
    expect(JSON.stringify(opciones)).not.toMatch(/#[0-9a-f]{3,8}\b/i);
  });

  it('expone la figura con título, role="img", resumen, alto y el contenido proyectado', async () => {
    const { raiz, lienzo } = await montar();
    const figura = raiz.querySelector('[data-testid="grafica-fraude"]')!;
    expect(figura.tagName).toBe('FIGURE');
    expect(figura.querySelector('figcaption')?.textContent?.trim()).toBe('Fraude por categoría');
    expect(lienzo.getAttribute('role')).toBe('img');
    expect(lienzo.getAttribute('aria-label')).toBe(RESUMEN);
    expect(lienzo.style.height).toBe('200px');
    expect(figura.querySelector('.hijo')?.textContent).toBe('tabla');
  });

  it('tras setOption el aria-label del contenedor sigue siendo el resumen en español, con decal en las opciones (E3.1)', async () => {
    const { lienzo, ultimaOpcion } = await montar();
    const aria = ultimaOpcion()['aria'] as { decal?: unknown; label?: { description?: string } };
    expect(aria.decal).toEqual({ show: true });
    expect(aria.label?.description).toBe(RESUMEN);
    expect(lienzo.getAttribute('aria-label')).toBe(RESUMEN);
    expect(lienzo.getAttribute('aria-label')).not.toMatch(/This is a chart|__limite__/);
  });

  it('una gráfica con su propio aria (el mapa apaga el decal) conserva ese decal y recibe igual el resumen', async () => {
    const { fixture, falso, lienzo, ultimaOpcion } = await montar();
    fixture.componentInstance.opciones.set({ series: [{ type: 'map', data: [] }], aria: { enabled: true, decal: { show: false } } });
    fixture.componentInstance.resumen.set('Mapa de calor con 4 celdas de 500 m');
    fixture.detectChanges();
    await esperarA(() => falso.setOption.mock.calls.length > 1);
    expect(ultimaOpcion()['aria']).toEqual({
      enabled: true,
      decal: { show: false },
      label: { enabled: true, description: 'Mapa de calor con 4 celdas de 500 m' },
    });
    expect(lienzo.getAttribute('aria-label')).toBe('Mapa de calor con 4 celdas de 500 m');
  });

  it('sin animación cuando la persona pide reducir el movimiento en los ajustes, aunque el sistema no lo pida (R3.4)', async () => {
    const { fixture, falso, ultimaOpcion } = await montar();
    expect(ultimaOpcion()['animation']).toBe(true);
    TestBed.inject(PreferenciasAccesibilidadService).actualizar({ movimiento: 'reducido' });
    fixture.detectChanges();
    await esperarA(() => falso.setOption.mock.calls.length > 1);
    expect(ultimaOpcion()['animation']).toBe(false);
    TestBed.inject(PreferenciasAccesibilidadService).restablecer();
    localStorage.clear();
    document.documentElement.removeAttribute('data-movimiento');
  });

  it('al cambiar las opciones vuelve a llamar a setOption con las nuevas series', async () => {
    const { fixture, falso, ultimaOpcion } = await montar();
    fixture.componentInstance.opciones.set({ series: [{ type: 'line', data: [3] }] });
    fixture.detectChanges();
    await esperarA(() => falso.setOption.mock.calls.length > 1);
    expect(ultimaOpcion()['series']).toEqual([{ type: 'line', data: [3] }]);
    expect(ultimaOpcion()['aria']).toEqual({ enabled: true, decal: { show: true }, label: { enabled: true, description: RESUMEN } });
  });
});

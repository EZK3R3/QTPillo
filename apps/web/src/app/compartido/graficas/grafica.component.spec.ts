import { Component, signal, viewChild } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import type { EChartsCoreOption } from 'echarts/core';
import { provideEchartsCore } from 'ngx-echarts';
import { vi } from 'vitest';

import { PreferenciasAccesibilidadService } from '../accesibilidad/preferencias-accesibilidad.service';
import { GraficaComponent, aEventoGrafica, type EventoGrafica } from './grafica.component';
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
  const setOption = vi.fn((opciones: Record<string, unknown>, _ajustes?: unknown) => {
    const aria = opciones['aria'] as AriaFalsa | undefined;
    if (!contenedor || !aria?.enabled || aria.label?.enabled === false) return;
    contenedor.setAttribute('role', 'img');
    contenedor.setAttribute('aria-label', aria.label?.description || ETIQUETA_INGLES);
  });
  const manejadores = new Map<string, (parametros: unknown) => void>();
  const instancia = {
    setOption,
    resize: vi.fn(),
    dispose: vi.fn(),
    isDisposed: () => false,
    on: vi.fn((evento: string, manejador: (parametros: unknown) => void) => manejadores.set(evento, manejador)),
    off: vi.fn(),
    showLoading: vi.fn(),
    hideLoading: vi.fn(),
    dispatchAction: vi.fn(),
  };
  const init = vi.fn((dom: HTMLElement, _tema?: unknown, _initOpts?: unknown) => {
    contenedor = dom;
    return instancia;
  });
  /** Simula un evento de ECharts sobre una marca (como el real, con `name`, `dataIndex` y `seriesIndex`). */
  const disparar = (evento: string, parametros: unknown) => manejadores.get(evento)?.(parametros);
  return { modulo: { init }, init, setOption, instancia, disparar, manejadores };
}

@Component({
  imports: [GraficaComponent],
  template: `
    <qx-grafica
      [opciones]="opciones()"
      titulo="Fraude por categoría"
      [resumen]="resumen()"
      [alto]="200"
      [resaltado]="resaltado()"
      [enfasis]="enfasis()"
      testid="grafica-fraude"
      (eventoClic)="eventos.push(['clic', $event])"
      (eventoDobleClic)="eventos.push(['doble', $event])"
      (eventoSobre)="eventos.push(['sobre', $event])"
      (eventoFuera)="eventos.push(['fuera', $event])"
    >
      <p class="hijo">tabla</p>
    </qx-grafica>
  `,
})
class AnfitrionComponent {
  readonly opciones = signal<EChartsCoreOption>({ series: [{ type: 'bar', data: [1, 2] }] });
  readonly resumen = signal(RESUMEN);
  readonly resaltado = signal<string | null>(null);
  readonly enfasis = signal<string | null>(null);
  readonly eventos: [string, EventoGrafica][] = [];
  readonly grafica = viewChild.required(GraficaComponent);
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

  it('un tooltip propio conserva el del tema, los ejes declarados reciben el estilo hairline y la leyenda sigue a las series (GR-01, GR-02)', async () => {
    const { fixture, falso, ultimaOpcion } = await montar();
    expect((ultimaOpcion()['legend'] as Record<string, unknown>)['show']).toBe(false);
    fixture.componentInstance.opciones.set({
      tooltip: { trigger: 'axis' },
      xAxis: { type: 'category', data: ['a', 'b'] },
      yAxis: { type: 'value' },
      series: [
        { type: 'bar', data: [1, 2] },
        { type: 'bar', data: [3, 4] },
      ],
    });
    fixture.detectChanges();
    await esperarA(() => falso.setOption.mock.calls.length > 1);
    const tooltip = ultimaOpcion()['tooltip'] as Record<string, unknown>;
    expect(tooltip['trigger']).toBe('axis');
    expect(Object.keys(tooltip)).toEqual(expect.arrayContaining(['backgroundColor', 'borderColor', 'textStyle']));
    const ejeY = ultimaOpcion()['yAxis'] as Record<string, Record<string, Record<string, unknown>>>;
    expect(ejeY['splitLine']!['lineStyle']).toMatchObject({ width: 1, type: 'solid' });
    expect((ultimaOpcion()['legend'] as Record<string, unknown>)['show']).toBe(true);
  });

  // ── Interacción (mapa territorial) ─────────────────────────────────────────

  it('aEventoGrafica entrega solo nombre e índices, con valores seguros si faltan', () => {
    expect(aEventoGrafica({ name: 'M05001-C14', dataIndex: 3, seriesIndex: 0, value: 12, data: { secreto: 1 } })).toEqual({
      nombre: 'M05001-C14',
      indiceDato: 3,
      indiceSerie: 0,
    });
    expect(aEventoGrafica({ name: 7, dataIndex: '3' })).toEqual({ nombre: '', indiceDato: -1, indiceSerie: -1 });
    expect(aEventoGrafica(null)).toEqual({ nombre: '', indiceDato: -1, indiceSerie: -1 });
  });

  it('clic, doble clic, sobre y fuera de una marca llegan como EventoGrafica', async () => {
    const { fixture, falso } = await montar();
    await esperarA(() => falso.manejadores.has('mouseout'));
    falso.disparar('click', { name: 'A', dataIndex: 2, seriesIndex: 0 });
    falso.disparar('dblclick', { name: 'A', dataIndex: 2, seriesIndex: 0 });
    falso.disparar('mouseover', { name: 'B', dataIndex: 1, seriesIndex: 0 });
    falso.disparar('mouseout', { name: 'B', dataIndex: 1, seriesIndex: 0 });
    expect(fixture.componentInstance.eventos).toEqual([
      ['clic', { nombre: 'A', indiceDato: 2, indiceSerie: 0 }],
      ['doble', { nombre: 'A', indiceDato: 2, indiceSerie: 0 }],
      ['sobre', { nombre: 'B', indiceDato: 1, indiceSerie: 0 }],
      ['fuera', { nombre: 'B', indiceDato: 1, indiceSerie: 0 }],
    ]);
  });

  it('resaltado selecciona la marca con dispatchAction sin tocar las opciones, y null la deselecciona', async () => {
    const { fixture, falso } = await montar();
    const llamadasOpciones = falso.setOption.mock.calls.length;
    fixture.componentInstance.resaltado.set('A');
    fixture.detectChanges();
    await esperarA(() => falso.instancia.dispatchAction.mock.calls.length > 0);
    expect(falso.instancia.dispatchAction).toHaveBeenLastCalledWith({ type: 'select', name: 'A' });
    fixture.componentInstance.resaltado.set('B');
    fixture.detectChanges();
    await esperarA(() => falso.instancia.dispatchAction.mock.calls.length > 1);
    expect(falso.instancia.dispatchAction).toHaveBeenLastCalledWith({ type: 'select', name: 'B' });
    fixture.componentInstance.resaltado.set(null);
    fixture.detectChanges();
    await esperarA(() => falso.instancia.dispatchAction.mock.calls.length > 2);
    expect(falso.instancia.dispatchAction).toHaveBeenLastCalledWith({ type: 'unselect', name: 'B' });
    expect(falso.setOption.mock.calls.length).toBe(llamadasOpciones);
  });

  it('opciones nuevas borran la selección en ECharts: resaltado se vuelve a aplicar después de pintar', async () => {
    const { fixture, falso } = await montar();
    fixture.componentInstance.resaltado.set('A');
    fixture.detectChanges();
    await esperarA(() => falso.instancia.dispatchAction.mock.calls.length === 1);
    fixture.componentInstance.opciones.set({ series: [{ type: 'map', data: [] }] });
    fixture.detectChanges();
    await esperarA(() => falso.instancia.dispatchAction.mock.calls.length === 2);
    expect(falso.instancia.dispatchAction.mock.calls[1][0]).toEqual({ type: 'select', name: 'A' });
  });

  it('un clic que quien usa la gráfica no acepta se deshace: ECharts vuelve a mostrar el resaltado', async () => {
    const { fixture, falso } = await montar();
    await esperarA(() => falso.manejadores.has('click'));
    fixture.componentInstance.resaltado.set('A');
    fixture.detectChanges();
    await esperarA(() => falso.instancia.dispatchAction.mock.calls.length === 1);
    // ECharts alterna su propia selección con el clic sobre B; el anfitrión no cambia `resaltado`.
    falso.disparar('click', { name: 'B', dataIndex: 1, seriesIndex: 0 });
    await esperarA(() => falso.instancia.dispatchAction.mock.calls.length === 2);
    expect(falso.instancia.dispatchAction.mock.calls[1][0]).toEqual({ type: 'select', name: 'A' });
    // Un clic sobre la ya seleccionada la deselecciona en ECharts: se vuelve a seleccionar.
    falso.disparar('click', { name: 'A', dataIndex: 0, seriesIndex: 0 });
    await esperarA(() => falso.instancia.dispatchAction.mock.calls.length === 3);
    expect(falso.instancia.dispatchAction.mock.calls[2][0]).toEqual({ type: 'select', name: 'A' });
  });

  it('restablecerVista reaplica las opciones sin combinar (encuadre inicial) y conserva el resaltado', async () => {
    const { fixture, falso } = await montar();
    fixture.componentInstance.resaltado.set('A');
    fixture.detectChanges();
    await esperarA(() => falso.instancia.dispatchAction.mock.calls.length === 1);
    fixture.componentInstance.grafica().restablecerVista();
    const [opciones, ajustes] = falso.setOption.mock.calls.at(-1)!;
    expect(ajustes).toEqual({ notMerge: true });
    expect((opciones as Record<string, unknown>)['series']).toEqual([{ type: 'bar', data: [1, 2] }]);
    expect(falso.instancia.dispatchAction).toHaveBeenLastCalledWith({ type: 'select', name: 'A' });
  });

  it('enfasis resalta la marca como al pasar el puntero y la suelta al cambiar; opciones nuevas lo reaplican', async () => {
    const { fixture, falso } = await montar();
    const llamadas = () => falso.instancia.dispatchAction.mock.calls.map((c) => c[0]);
    fixture.componentInstance.enfasis.set('A');
    fixture.detectChanges();
    await esperarA(() => llamadas().length === 1);
    fixture.componentInstance.enfasis.set('B');
    fixture.detectChanges();
    await esperarA(() => llamadas().length === 3);
    fixture.componentInstance.enfasis.set(null);
    fixture.detectChanges();
    await esperarA(() => llamadas().length === 4);
    expect(llamadas()).toEqual([
      { type: 'highlight', name: 'A' },
      { type: 'downplay', name: 'A' },
      { type: 'highlight', name: 'B' },
      { type: 'downplay', name: 'B' },
    ]);
    fixture.componentInstance.enfasis.set('C');
    fixture.detectChanges();
    await esperarA(() => llamadas().length === 5);
    fixture.componentInstance.opciones.set({ series: [{ type: 'map', data: [] }] });
    fixture.detectChanges();
    await esperarA(() => llamadas().length === 6);
    expect(llamadas().at(-1)).toEqual({ type: 'highlight', name: 'C' });
  });

  it('restablecerVista antes de que exista ECharts no hace nada', () => {
    TestBed.configureTestingModule({ imports: [AnfitrionComponent], providers: [provideEchartsCore({ echarts: echartsFalso().modulo })] });
    const fixture = TestBed.createComponent(AnfitrionComponent);
    fixture.detectChanges();
    expect(() => fixture.componentInstance.grafica().restablecerVista()).not.toThrow();
  });
});

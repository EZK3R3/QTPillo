import { TestBed } from '@angular/core/testing';
import operacionValida from '@contratos/examples/metricas_operacion.v1.valido.json';
import type { MetricasOperacionV1 } from '@contratos/generated/ts/metricas_operacion.v1';
import { provideEchartsCore } from 'ngx-echarts';
import { vi } from 'vitest';

import { ErrorMetricas } from '../metricas.service';
import type { FiltroOperacion } from './operacion.logica';
import { MetricasOperacionComponent } from './operacion.component';
import { OperacionService } from './operacion.service';

/**
 * Pestaña Operación: filtros de origen, fechas y ciudad; `simulado` etiquetado en cada bloque y vaciado antes de pedir;
 * sin_origen aparte; integridad alterada como fallo; estados vacío y de error con código `MET-*`. Servicio y ECharts
 * falsos; formato real de la base (el ejemplo válido del contrato).
 */

const D = operacionValida.value as MetricasOperacionV1;

function echartsFalso() {
  const instancia = { setOption: vi.fn(), resize: vi.fn(), dispose: vi.fn(), isDisposed: () => false, on: vi.fn(), off: vi.fn(), showLoading: vi.fn(), hideLoading: vi.fn() };
  return { init: vi.fn(() => instancia) };
}

async function esperar(condicion: () => boolean, tick: () => void): Promise<void> {
  const limite = Date.now() + 2000;
  tick();
  while (!condicion()) {
    if (Date.now() > limite) throw new Error('Se agotó la espera');
    await new Promise((r) => setTimeout(r, 5));
    tick();
  }
}

async function montar(cargar: (f: FiltroOperacion) => Promise<MetricasOperacionV1> = async (f) => ({ ...D, origen: f.origen })) {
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
  TestBed.resetTestingModule();
  const servicio = { cargar: vi.fn(cargar), ciudades: vi.fn(async () => [{ codigoDane: '05001', nombre: 'Medellín' }]) };
  TestBed.configureTestingModule({ providers: [provideEchartsCore({ echarts: echartsFalso() }), { provide: OperacionService, useValue: servicio }] });
  const fixture = TestBed.createComponent(MetricasOperacionComponent);
  const raiz = fixture.nativeElement as HTMLElement;
  const tick = () => fixture.detectChanges();
  const porTestid = (id: string) => raiz.querySelector<HTMLElement>(`[data-testid="${id}"]`);
  const listo = () => esperar(() => !raiz.querySelector('[data-testid="esqueleto"]'), tick);
  await listo();
  const fijar = (testid: string, valor: string) => {
    const campo = porTestid(testid) as HTMLInputElement | HTMLSelectElement;
    campo.value = valor;
    campo.dispatchEvent(new Event('change'));
  };
  const consultar = async () => {
    (porTestid('filtros-operacion') as HTMLFormElement).dispatchEvent(new Event('submit', { cancelable: true }));
    await listo();
  };
  return { fixture, raiz, servicio, porTestid, fijar, consultar, tick, componente: fixture.componentInstance };
}

describe('MetricasOperacionComponent', () => {
  it('al abrir pide los últimos 30 días de origen real en todas las ciudades y pinta tarjetas, gráficas y tablas', async () => {
    const { servicio, porTestid, raiz, componente } = await montar();
    const filtro = servicio.cargar.mock.calls[0]?.[0] as FiltroOperacion;
    expect(filtro.origen).toBe('real');
    expect(filtro.ciudadId).toBeNull();
    expect(Date.parse(filtro.rango.hasta) - Date.parse(filtro.rango.desde)).toBe(29 * 86_400_000);
    expect(componente.origenActual()).toBe('real');
    expect(porTestid('panel-operacion')?.getAttribute('data-origen')).toBe('real');
    expect(porTestid('op-recibidos')?.textContent).toContain('24');
    expect(porTestid('op-integridad')?.textContent).toContain('24 de 24');
    for (const id of ['grafica-op-volumen', 'grafica-op-embudo', 'grafica-op-horario', 'tabla-op-volumen-alternar', 'tabla-op-tiempos', 'tabla-op-bandas', 'tabla-op-concordancia', 'tabla-op-plataformas', 'tabla-op-custodia']) {
      expect(porTestid(id), id).not.toBeNull();
    }
    expect(porTestid('op-sin-origen')?.textContent).toContain('2 reportes del rango');
    expect(porTestid('op-integridad-alterada')).toBeNull();
    expect(porTestid('op-aviso-simulado')).toBeNull();
    expect(raiz.querySelectorAll('[data-testid="aviso-simulado"]')).toHaveLength(0);
    expect([...(porTestid('op-selector-ciudad') as HTMLSelectElement).options].map((o) => o.textContent?.trim())).toEqual(['Todas las ciudades', 'Medellín']);
    expect(porTestid('op-periodo')?.textContent).toContain('Medellín');
  });

  it('simulado: vacía lo mostrado antes de pedir y etiqueta cada tarjeta y bloque; nunca queda data-origen="real"', async () => {
    let soltar: (() => void) | null = null;
    const { fijar, porTestid, raiz, servicio, tick } = await montar(async (f) => {
      if (f.origen === 'simulado') await new Promise<void>((r) => (soltar = r));
      return { ...D, origen: f.origen, cola: { ...D.cola, consumidor: f.origen === 'real' ? 'worker' : 'simulador' } };
    });
    fijar('op-selector-origen', 'simulado');
    (porTestid('filtros-operacion') as HTMLFormElement).dispatchEvent(new Event('submit', { cancelable: true }));
    tick();
    expect(porTestid('op-recibidos')).toBeNull();
    (soltar as (() => void) | null)?.();
    await esperar(() => !!porTestid('op-recibidos'), tick);
    expect(servicio.cargar).toHaveBeenLastCalledWith(expect.objectContaining({ origen: 'simulado' }));
    expect(porTestid('op-aviso-simulado')).not.toBeNull();
    const tarjetas = raiz.querySelectorAll('.tarjeta');
    expect(tarjetas.length).toBe(6);
    expect(raiz.querySelectorAll('.tarjeta [data-testid="aviso-simulado"]')).toHaveLength(6);
    expect(raiz.querySelector('[data-testid="grafica-op-volumen"] figcaption')?.textContent).toContain('(simulado)');
    expect(raiz.querySelectorAll('[data-origen="real"]')).toHaveLength(0);
    expect(porTestid('op-cola-detalle')?.textContent).toContain('simulador');
    expect(raiz.querySelectorAll('[data-testid="op-cola"]')).toHaveLength(1);
  });

  it('un rango inválido se explica en pantalla y no se pide; la ciudad elegida viaja como código DANE', async () => {
    const { fijar, consultar, porTestid, servicio } = await montar();
    fijar('op-desde', '2026-09-28');
    fijar('op-hasta', '2026-09-01');
    await consultar();
    expect(porTestid('op-error-filtro')?.textContent).toContain('anterior a la final');
    expect(servicio.cargar).toHaveBeenCalledTimes(1);
    fijar('op-desde', '2026-09-21');
    fijar('op-hasta', '2026-09-27');
    fijar('op-selector-ciudad', '05001');
    await consultar();
    expect(porTestid('op-error-filtro')?.textContent).toBe('');
    expect(servicio.cargar).toHaveBeenLastCalledWith({ origen: 'real', rango: { desde: '2026-09-21', hasta: '2026-09-27' }, ciudadId: '05001' });
  });

  it('sin reportes: estado vacío honesto; expedientes alterados: aviso de fallo', async () => {
    const vacia = await montar(async () => ({ ...D, embudo: { ...D.embudo, recibidos: 0 }, sin_origen: { reportes: 0 } }));
    expect(vacia.porTestid('estado-vacio-operacion')).not.toBeNull();
    expect(vacia.porTestid('op-recibidos')).toBeNull();
    const alterada = await montar(async () => ({ ...D, integridad: { expedientes: 24, integros: 23 } }));
    expect(alterada.porTestid('op-integridad-alterada')?.textContent).toContain('1 expediente del rango no pasó');
  });

  it('un error se muestra con su código y sin cifras; uno inesperado como MET-DESC', async () => {
    const noDisponible = await montar(async () => {
      throw new ErrorMetricas('MET-NO-DISPONIBLE', 'Esta vista necesita una función de la base que aún no está disponible en este entorno.');
    });
    expect(noDisponible.porTestid('error-operacion')?.textContent).toContain('(MET-NO-DISPONIBLE)');
    expect(noDisponible.porTestid('op-recibidos')).toBeNull();
    const inesperado = await montar(async () => {
      throw new Error('otra cosa');
    });
    expect(inesperado.porTestid('error-operacion')?.textContent).toContain('(MET-DESC)');
  });
});

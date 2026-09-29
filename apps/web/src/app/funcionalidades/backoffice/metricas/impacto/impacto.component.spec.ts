import { TestBed } from '@angular/core/testing';
import { provideRouter } from '@angular/router';
import type { MetricasImpactoV1 } from '@contratos/generated/ts/metricas_impacto.v1';
import { provideEchartsCore } from 'ngx-echarts';
import { vi } from 'vitest';

import { DESCARGAR_ARCHIVO } from '../../../../compartido/descargas/descargar-archivo';
import { GEOJSON_COMUNAS, mapaComunas } from '../../mapa/territorial/mapa-territorial.fixtures';
import { PUERTO_MAPA_TERRITORIAL } from '../../mapa/territorial/puerto-mapa-territorial';
import { ErrorMetricas } from '../metricas.service';
import { OperacionService } from '../operacion/operacion.service';
import { diaBogota, sumarDias } from '../periodo.logica';
import { IMPACTO, conCambios } from './impacto.fixtures';
import { MetricasImpactoComponent } from './impacto.component';
import { ImpactoService, type FiltroImpacto } from './impacto.service';

/**
 * Vista «Infracciones y ciudadanía» (IM-01..IM-09): filtros `im-*` (origen, atajos, fechas, ciudad), indicadores, Sankey,
 * barras apiladas, matrices, ciudadanía y placas en cantidades exactas, ranking por comunas; `simulado` etiquetado y
 * vaciado antes de pedir; recarga del periodo que conserva el cuadro; estados vacío y de error con código `MET-*`; ni
 * placas ni identificadores en el DOM ni en los CSV. Servicio, puerto territorial, descarga y ECharts falsos.
 */

const PLACA = /[A-Z]{3}[0-9]{2}[0-9A-Z]/;
const UUID = /[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-/i;

function echartsFalso() {
  const setOption = vi.fn();
  const instancia = { setOption, resize: vi.fn(), dispose: vi.fn(), isDisposed: () => false, on: vi.fn(), off: vi.fn(), showLoading: vi.fn(), hideLoading: vi.fn(), dispatchAction: vi.fn() };
  return { init: vi.fn(() => instancia), setOption };
}

// Máquina compartida con otras suites y builds: las esperas terminan en cuanto se cumple su condición.
vi.setConfig({ testTimeout: 30_000 });

async function esperar(condicion: () => boolean, tick: () => void): Promise<void> {
  const limite = Date.now() + 10_000;
  tick();
  while (!condicion()) {
    if (Date.now() > limite) throw new Error('Se agotó la espera');
    await new Promise((r) => setTimeout(r, 5));
    tick();
  }
}

type Cargar = (f: FiltroImpacto) => Promise<MetricasImpactoV1>;

async function montar(cargar: Cargar = async (f) => ({ ...IMPACTO, origen: f.origen, ciudad_id: f.ciudadId }), descripciones = new Map([['C.02', 'Estacionar en sitio prohibido']])) {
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
  const echarts = echartsFalso();
  const servicio = { cargar: vi.fn(cargar), descripciones: vi.fn(async () => descripciones) };
  const operacion = { ciudades: vi.fn(async () => [{ codigoDane: '05001', nombre: 'Medellín' }, { codigoDane: '11001', nombre: 'Bogotá' }]) };
  const territorial = { geojson: vi.fn(async () => GEOJSON_COMUNAS), agregados: vi.fn(async () => mapaComunas()), detalle: vi.fn(), codigos: vi.fn(async () => []) };
  const descargar = vi.fn();
  TestBed.configureTestingModule({
    providers: [
      provideRouter([]),
      provideEchartsCore({ echarts }),
      { provide: ImpactoService, useValue: servicio },
      { provide: OperacionService, useValue: operacion },
      { provide: PUERTO_MAPA_TERRITORIAL, useValue: territorial },
      { provide: DESCARGAR_ARCHIVO, useValue: descargar },
    ],
  });
  const fixture = TestBed.createComponent(MetricasImpactoComponent);
  const raiz = fixture.nativeElement as HTMLElement;
  const tick = () => fixture.detectChanges();
  const porTestid = (id: string) => raiz.querySelector<HTMLElement>(`[data-testid="${id}"]`);
  const todos = (id: string) => [...raiz.querySelectorAll<HTMLElement>(`[data-testid="${id}"]`)];
  const listo = () => esperar(() => !raiz.querySelector('[data-testid="esqueleto"]'), tick);
  await listo();
  const fijar = (testid: string, valor: string) => {
    const campo = porTestid(testid) as HTMLInputElement | HTMLSelectElement;
    campo.value = valor;
    campo.dispatchEvent(new Event('change'));
  };
  return { fixture, raiz, servicio, operacion, territorial, descargar, echarts, porTestid, todos, fijar, tick, listo, componente: fixture.componentInstance };
}

describe('MetricasImpactoComponent', () => {
  it('al abrir pide 90 días de origen real en todas las ciudades y pinta indicadores, gráficas, matrices y tablas', async () => {
    const { servicio, porTestid, todos, raiz, componente, echarts } = await montar();
    const filtro = servicio.cargar.mock.calls[0]?.[0] as FiltroImpacto;
    const hoy = diaBogota(new Date());
    expect(filtro).toEqual({ origen: 'real', rango: { desde: sumarDias(hoy, -89), hasta: hoy }, ciudadId: null });
    expect(componente.origenActual()).toBe('real');
    expect(porTestid('panel-impacto')?.getAttribute('data-origen')).toBe('real');
    expect(porTestid('im-atajo-90')?.getAttribute('aria-pressed')).toBe('true');

    expect(porTestid('kpi-im-reportes')?.textContent).toContain('18');
    expect(porTestid('kpi-im-autores')?.textContent).toContain('12');
    expect(porTestid('kpi-im-aprobacion')?.textContent).toContain('66,7 %');
    expect(porTestid('kpi-im-aprobacion')?.textContent).toContain('sin contar 1 devuelto');
    expect(porTestid('kpi-im-infraccion')?.textContent).toContain('C.02');
    expect(porTestid('kpi-im-infraccion')?.textContent).toContain('Estacionar en sitio prohibido');
    expect(porTestid('kpi-im-placas')?.textContent).toContain('76,5 %');
    expect(todos('chip-n-pequeno')).toHaveLength(2);

    for (const id of [
      'grafica-flujo',
      'tabla-flujo-alternar',
      'tabla-flujo-csv',
      'grafica-infracciones',
      'tabla-infracciones-csv',
      'matriz-vehiculos',
      'im-vehiculos-concordancia',
      'intervalos-tramos',
      'tabla-tramos-csv',
      'im-cuentas',
      'im-nuevos',
      'im-relato',
      'tabla-avisos',
      'tabla-reincidencia',
      'im-a14',
      'im-placas-alcance',
      'matriz-decisiones',
      'tabla-vias',
      'ranking-comunas',
      'enlace-mapa-territorial',
    ]) {
      expect(porTestid(id), id).not.toBeNull();
    }
    expect(porTestid('im-sin-origen')?.textContent).toContain('2 reportes del rango aún no tienen');
    expect(porTestid('im-aviso-simulado')).toBeNull();
    expect(todos('aviso-simulado')).toHaveLength(0);
    expect(porTestid('matriz-vehiculos-carro-carro')?.classList.contains('diagonal')).toBe(true);
    expect(porTestid('matriz-vehiculos-carro-carro')?.textContent?.trim()).toBe('8');
    expect(porTestid('matriz-decisiones-rechazar-fraude_sospechado')?.textContent?.trim()).toBe('2');
    expect(porTestid('im-cuentas')?.textContent).toContain('4 (33,3 %)');
    expect(porTestid('im-a14')?.getAttribute('data-pares')).toBe('1');
    expect(porTestid('im-a14')?.textContent).toContain('hostigamiento');
    expect(porTestid('tabla-reincidencia')?.textContent).toContain('Placas con 3 o más reportes');
    expect(porTestid('im-periodo')?.textContent).toContain('todas las ciudades');

    // El Sankey llega a ECharts con sus tres niveles.
    const opciones = echarts.setOption.mock.calls.map((c) => c[0] as { series?: { type?: string; data?: { name: string }[] }[] });
    const sankey = opciones.find((o) => o.series?.[0]?.type === 'sankey');
    expect(sankey?.series?.[0]?.data?.map((n) => n.name).slice(0, 4)).toEqual(['Recibidos', 'IA: descartar', 'IA: revisar', 'IA: aceptar']);
    expect(opciones.some((o) => o.series?.[0]?.type === 'bar')).toBe(true);

    // Privacidad: ninguna placa ni identificador en el DOM.
    expect(raiz.textContent).not.toMatch(PLACA);
    expect(raiz.innerHTML).not.toMatch(UUID);
  });

  it('simulado: vacía lo mostrado antes de pedir y etiqueta cada tarjeta y bloque; nunca queda data-origen="real"', async () => {
    let soltar: (() => void) | null = null;
    const { fijar, porTestid, todos, raiz, servicio, tick, territorial } = await montar(async (f) => {
      if (f.origen === 'simulado') await new Promise<void>((r) => (soltar = r));
      return { ...IMPACTO, origen: f.origen };
    });
    fijar('im-selector-origen', 'simulado');
    tick();
    expect(porTestid('kpi-im-reportes')).toBeNull();
    expect(porTestid('im-aviso-simulado')).not.toBeNull();
    (soltar as (() => void) | null)?.();
    await esperar(() => !!porTestid('kpi-im-reportes') && !!porTestid('ranking-comunas'), tick);
    expect(servicio.cargar).toHaveBeenLastCalledWith(expect.objectContaining({ origen: 'simulado' }));
    expect(territorial.agregados).toHaveBeenLastCalledWith(expect.objectContaining({ p_origenes: ['simulado'] }));
    const tarjetas = raiz.querySelectorAll('qx-tarjeta-kpi');
    expect(tarjetas).toHaveLength(5);
    expect(raiz.querySelectorAll('qx-tarjeta-kpi [data-testid="aviso-simulado"]')).toHaveLength(5);
    // Una insignia por tarjeta y por bloque: recorrido, infracciones, vehículos, ciudadanía, placas, decisiones y comunas.
    expect(todos('aviso-simulado').length).toBe(5 + 7);
    expect(raiz.querySelector('[data-testid="grafica-flujo"] figcaption')?.textContent).toContain('(simulado)');
    expect(raiz.querySelector('[data-testid="grafica-infracciones"] figcaption')?.textContent).toContain('(simulado)');
    expect(raiz.querySelectorAll('[data-origen="real"]')).toHaveLength(0);
    expect(porTestid('panel-impacto')?.getAttribute('data-origen')).toBe('simulado');
  });

  it('el atajo de 30 días relee conservando el cuadro; la ciudad viaja y otra ciudad deja el ranking sin aplicar', async () => {
    let soltar: (() => void) | null = null;
    const { porTestid, raiz, servicio, tick, fijar, territorial } = await montar(async (f) => {
      if (f.ciudadId === null && f.rango.desde !== sumarDias(diaBogota(new Date()), -89)) await new Promise<void>((r) => (soltar = r));
      return { ...IMPACTO, origen: f.origen, ciudad_id: f.ciudadId };
    });
    porTestid('im-atajo-30')?.click();
    tick();
    // Mientras relee, el cuadro sigue a la vista atenuado.
    expect(porTestid('kpi-im-reportes')).not.toBeNull();
    expect(raiz.querySelector('.contenido.recargando')).not.toBeNull();
    (soltar as (() => void) | null)?.();
    await esperar(() => !raiz.querySelector('.recargando'), tick);
    const hoy = diaBogota(new Date());
    expect(servicio.cargar).toHaveBeenLastCalledWith({ origen: 'real', rango: { desde: sumarDias(hoy, -29), hasta: hoy }, ciudadId: null });

    await esperar(() => (porTestid('im-selector-ciudad') as HTMLSelectElement).options.length === 3, tick);
    fijar('im-selector-ciudad', '05001');
    await esperar(() => (porTestid('im-periodo')?.textContent ?? '').includes('Medellín'), tick);
    expect(servicio.cargar).toHaveBeenLastCalledWith(expect.objectContaining({ ciudadId: '05001' }));
    const llamadasTerritorio = territorial.agregados.mock.calls.length;

    fijar('im-selector-ciudad', '11001');
    await esperar(() => !!porTestid('im-territorio-no-aplica'), tick);
    expect(territorial.agregados.mock.calls.length).toBe(llamadasTerritorio);
    expect(porTestid('enlace-mapa-territorial')).toBeNull();
  });

  it('sin reportes: estado vacío honesto; sin reportes del origen pero con reportes sin origen, estos aparte', async () => {
    const vacia = await montar(async () => conCambios({ universo: { reportes: 0, decididos: 0, sin_origen: 0 } }));
    expect(vacia.porTestid('estado-vacio-impacto')?.textContent).toContain('Sin reportes en el rango');
    expect(vacia.porTestid('kpi-im-reportes')).toBeNull();
    expect(vacia.porTestid('grafica-flujo')).toBeNull();
    const soloSinOrigen = await montar(async () => conCambios({ universo: { reportes: 0, decididos: 0, sin_origen: 1 } }));
    expect(soloSinOrigen.porTestid('estado-vacio-impacto')?.textContent).toContain('Sin reportes de este origen');
    expect(soloSinOrigen.porTestid('im-sin-origen')?.textContent).toContain('1 reporte del rango aún no tiene');
    // Cifras con punto de miles en es-CO (A-13).
    const muchos = await montar(async () => conCambios({ universo: { reportes: 0, decididos: 0, sin_origen: 1240 } }));
    expect(muchos.porTestid('im-sin-origen')?.textContent).toContain('1.240 reportes del rango aún no tienen');
  });

  it('bloques sin datos lo dicen: sin propuestas, sin vehículos, sin decisiones', async () => {
    const { porTestid } = await montar(async () =>
      conCambios({ infracciones: { sin_propuesta: 1, codigos: [] }, vehiculos: [], decisiones: [], universo: { reportes: 18, decididos: 0, sin_origen: 0 } }),
    );
    expect(porTestid('im-infracciones-vacio')).not.toBeNull();
    expect(porTestid('grafica-infracciones')).toBeNull();
    expect(porTestid('im-sin-propuesta')?.textContent).toContain('1 reporte sin propuesta');
    expect(porTestid('matriz-vehiculos')).toBeNull();
    expect(porTestid('im-decisiones-vacio')).not.toBeNull();
    expect(porTestid('im-sin-origen')).toBeNull();
    expect(porTestid('kpi-im-infraccion')?.textContent).toContain('Sin propuestas');
  });

  it('un error se muestra con su código y un mensaje humano, sin cifras; el ranking territorial se pide igual', async () => {
    const { porTestid, territorial } = await montar(async () => {
      throw new ErrorMetricas('MET-NO-DISPONIBLE', 'texto interno');
    });
    expect(porTestid('error-impacto')?.textContent).toContain('(MET-NO-DISPONIBLE)');
    expect(porTestid('error-impacto')?.textContent).toContain('metricas_impacto');
    expect(porTestid('error-impacto')?.textContent).not.toContain('texto interno');
    expect(porTestid('kpi-im-reportes')).toBeNull();
    expect(territorial.agregados).toHaveBeenCalled();
    const inesperado = await montar(async () => {
      throw new Error('boom');
    });
    expect(inesperado.porTestid('error-impacto')?.textContent).toContain('(MET-DESC)');
  });

  it('CSV del flujo e infracciones: metadatos, sin placas y con las fórmulas neutralizadas', async () => {
    const { porTestid, descargar, tick } = await montar(undefined, new Map([['C.02', '=HYPERLINK("https://x","clic")']]));
    tick();
    porTestid('tabla-flujo-csv')?.click();
    const [nombre, contenido] = descargar.mock.calls[0] as [string, string];
    expect(nombre).toMatch(/^impacto-flujo-real-\d{4}-\d{2}-\d{2}-\d{4}-\d{2}-\d{2}\.csv$/);
    expect(contenido).toContain('# Origen: Real');
    expect(contenido).toContain('Descartar,Duplicado (IA),1,0.25');
    expect(contenido).not.toMatch(PLACA);
    porTestid('tabla-infracciones-csv')?.click();
    const infracciones = descargar.mock.calls[1]?.[1] as string;
    expect(infracciones).toContain(`"'=HYPERLINK(""https://x"",""clic"")"`);
    expect(infracciones).not.toMatch(UUID);
  });
});

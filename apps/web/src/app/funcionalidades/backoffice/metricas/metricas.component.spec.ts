import { computed, signal } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { Router, provideRouter } from '@angular/router';
import metasValidas from '@contratos/examples/metas_reto.v1.valido.json';
import concordanciaValida from '@contratos/examples/metricas_concordancia_evaluador.v1.valido.json';
import continuaValida from '@contratos/examples/metricas_evaluacion_continua.v1.valido.json';
import operacionValida from '@contratos/examples/metricas_operacion.v1.valido.json';
import retroValida from '@contratos/examples/metricas_retroalimentacion.v1.valido.json';
import usoValido from '@contratos/examples/metricas_uso.v1.valido.json';
import type { MetasRetoV1 } from '@contratos/generated/ts/metas_reto.v1';
import { provideEchartsCore } from 'ngx-echarts';
import { vi } from 'vitest';

import { SesionService, type RolUsuario } from '../../../compartido/clientes/sesion.service';
import { SalidaSesionService } from '../../captura/servicios/salida-sesion.service';
import { GEOJSON_COMUNAS, mapaComunas } from '../mapa/territorial/mapa-territorial.fixtures';
import { PUERTO_MAPA_TERRITORIAL } from '../mapa/territorial/puerto-mapa-territorial';
import { EvaluacionService } from './evaluacion/evaluacion.service';
import { MetricasPersonalService } from './evaluacion/personal.service';
import { IMPACTO } from './impacto/impacto.fixtures';
import { ImpactoService } from './impacto/impacto.service';
import { SOMBRA_COMPLETA } from './evaluacion/sombra.fixtures';
import { MetricasComponent } from './metricas.component';
import { VISTAS_EN_VIVO, type FilaEvaluacion } from './metricas.logica';
import { ErrorMetricas, MetricasService, type MetasCargadas, type VistaEnVivoCargada } from './metricas.service';
import { OperacionService } from './operacion/operacion.service';
import { UsoService } from './uso/uso.service';
import { diaBogota, sumarDias } from './periodo.logica';

/**
 * E1 — `/backoffice/metricas`: cuatro vistas por `?vista=` (Evaluación por defecto, Operación, Infracciones y ciudadanía,
 * Uso de la app) con un
 * `tablist` navegable con flechas; en Evaluación, el contenedor con filtros (origen, periodo de 90 días, ciudad y
 * partición) y subpestañas con un solo `tabpanel`: Resumen (lecturas en paralelo y mapa de evidencia), Producción,
 * Detectores en sombra, Benchmark (la última corrida: origen explícito, cada % con su n, metas de `metas_reto`,
 * `aviso-simulado` en cada tarjeta y gráfica con `simulado` y nunca mezclado con `real`, estado vacío sin ceros),
 * Evolución por `evaluaciones_serie`, En vivo solo con datos reales y Corridas solo para el administrador. ECharts
 * falso; sin red.
 */

// Pantalla con cuatro vistas diferidas: con la máquina compartida (otras suites, builds y cobertura v8) la primera carga
// de un chunk tarda varios segundos. Las esperas terminan en cuanto se cumple su condición; aquí solo se amplía el límite.
vi.setConfig({ testTimeout: 30_000 });

// La vista de impacto registra el Sankey de ECharts real al cargarse: esa evaluación (ECharts completo, sin el doble de
// `provideEchartsCore`) se paga una vez aquí y no dentro del límite de una prueba. Producción (diferida, sin ECharts real
// con el doble: su `markArea` solo se carga con un ECharts que admite `use`) se precarga por lo mismo.
beforeAll(async () => {
  await Promise.all([import('./impacto/impacto.component'), import('./evaluacion/produccion.component')]);
}, 120_000);

const CORRIDA = 'c0000000-0000-4000-8000-000000000001';

function fila(parcial: Partial<FilaEvaluacion> & Pick<FilaEvaluacion, 'familia' | 'metrica' | 'dimension_tipo' | 'dimension_valor'>, origen: 'real' | 'simulado'): FilaEvaluacion {
  return {
    corrida_id: CORRIDA,
    ejecutada_en: '2026-09-15T14:00:00Z',
    origen_dato: origen,
    particion: 'test',
    mvp: true,
    estado_corrida: 'completo',
    perfil_ejecucion_id: '0c7d3f2a-5b1e-4a9c-8d6f-2e4b1a3c5d7e',
    perfil_clave: 'perfil-2026-09-v1',
    prompt_version: 'clasificacion-cnt.v1',
    dataset_version: 'ds-2026-09-v1',
    dataset_hash: '4f1a2b3c4d5e6f708192a3b4c5d6e7f8091a2b3c4d5e6f708192a3b4c5d6e7f8',
    valor: 0.5,
    n: 100,
    ...parcial,
  };
}

function filas(origen: 'real' | 'simulado'): FilaEvaluacion[] {
  return [
    fila({ familia: 'fraude', metrica: 'precision', dimension_tipo: 'categoria', dimension_valor: 'recaptura', valor: 0.8, n: 100 }, origen),
    fila({ familia: 'fraude', metrica: 'recall', dimension_tipo: 'categoria', dimension_valor: 'recaptura', valor: 0.888889, n: 100 }, origen),
    fila({ familia: 'fraude', metrica: 'f1', dimension_tipo: 'categoria', dimension_valor: 'recaptura', valor: 0.842105, n: 100 }, origen),
    fila({ familia: 'clasificacion', metrica: 'accuracy', dimension_tipo: 'codigo', dimension_valor: 'C.02', valor: 0.85, n: 20 }, origen),
    fila({ familia: 'latencia', metrica: 'p50_ms', dimension_tipo: 'etapa', dimension_valor: 'clasificacion_vlm', valor: 900, n: 45 }, origen),
    fila({ familia: 'latencia', metrica: 'p95_ms', dimension_tipo: 'etapa', dimension_valor: 'clasificacion_vlm', valor: 2500, n: 45 }, origen),
    fila({ familia: 'latencia', metrica: 'p95_ms', dimension_tipo: 'total', dimension_valor: 'total', valor: 4200, n: 45 }, origen),
    fila({ familia: 'integridad', metrica: 'tasa_integridad', dimension_tipo: 'total', dimension_valor: 'total', valor: 1, n: 45 }, origen),
    fila({ familia: 'ocr', metrica: 'exactitud', dimension_tipo: 'total', dimension_valor: 'total', valor: 0.8, n: 30 }, origen),
  ];
}

const METAS: MetasCargadas = { metas: metasValidas.value as MetasRetoV1, version: 1, valida: true, errores: [], ausente: false };

/** Filas con el formato real de la base: `pct_integros` y `pct_real` ya vienen en 0..100. */
const FILAS_VIVO: Readonly<Record<string, VistaEnVivoCargada['filas']>> = {
  v_metricas_ocr: [{ muestras: 12, aciertos: 9, exactitud: 0.75 }],
  v_integridad_cadena: [{ pct_integros: 100, expedientes: 45 }],
  v_cobertura_metricas: [{ corridas_reales: 1, corridas_simuladas: 2, corridas_totales: 3, contextos_simulados: 1, pct_real: 33.33 }],
};

const VISTAS: VistaEnVivoCargada[] = VISTAS_EN_VIVO.map((v) => ({
  ...v,
  filas: FILAS_VIVO[v.vista] ?? [],
  error: v.vista === 'v_metricas_guardrails' ? 'MET-ROL' : null,
}));

function echartsFalso() {
  const setOption = vi.fn();
  const instancia = { setOption, resize: vi.fn(), dispose: vi.fn(), isDisposed: () => false, on: vi.fn(), off: vi.fn(), showLoading: vi.fn(), hideLoading: vi.fn() };
  return { init: vi.fn(() => instancia), setOption };
}

type Servicio = Pick<MetricasService, 'ultima' | 'serie' | 'metas' | 'enVivo' | 'corridas' | 'registrarCorrida' | 'retirarCorrida'>;

function servicioFalso(parcial: Partial<Servicio> = {}) {
  return {
    ultima: vi.fn(async (f: { origen: 'real' | 'simulado' }) => filas(f.origen)),
    serie: vi.fn(async (f: { origen: 'real' | 'simulado'; familia?: string; metrica?: string }) =>
      filas(f.origen).filter((x) => (!f.familia || x.familia === f.familia) && (!f.metrica || x.metrica === f.metrica)),
    ),
    metas: vi.fn(async () => METAS),
    enVivo: vi.fn(async () => VISTAS),
    corridas: vi.fn(async () => []),
    registrarCorrida: vi.fn(),
    retirarCorrida: vi.fn(),
    ...parcial,
  };
}

/**
 * Espera a que se cumpla la condición. Las vistas, Producción e «Infracciones y ciudadanía» llegan con `@defer`: la
 * primera carga de su chunk en jsdom, con la suite completa en paralelo, puede tardar varios segundos; por eso 10 s.
 */
async function esperarA(condicion: () => boolean, tick: () => void, ms = 10_000): Promise<void> {
  const limite = Date.now() + ms;
  tick();
  while (!condicion()) {
    if (Date.now() > limite) throw new Error('Se agotó la espera');
    await new Promise((resolver) => setTimeout(resolver, 5));
    tick();
  }
}

async function montar(
  rol: RolUsuario = 'validador',
  parcial: Partial<Servicio> = {},
  url = '/',
  parcialEvaluacion: Partial<Pick<EvaluacionService, 'benchmark' | 'sombra' | 'continua'>> = {},
  /** Paciencia de las esperas de la pantalla. */
  espera = 10_000,
) {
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
  const servicio = servicioFalso(parcial);
  const operacion = { cargar: vi.fn(async () => operacionValida.value), ciudades: vi.fn(async () => [{ codigoDane: '05001', nombre: 'Medellín' }]) };
  // Sin la evaluación continua (función inexistente): Producción usa el respaldo de `metricas_operacion`.
  const evaluacion = {
    benchmark: vi.fn(async () => []),
    sombra: vi.fn(async () => SOMBRA_COMPLETA),
    continua: vi.fn(async (): Promise<never> => {
      throw new ErrorMetricas('MET-NO-DISPONIBLE', 'Esta vista necesita una función de la base que aún no está disponible en este entorno.');
    }),
    ...parcialEvaluacion,
  };
  const uso = { cargar: vi.fn(async () => usoValido.value) };
  const personal = { retroalimentacion: vi.fn(async () => retroValida.value), concordancia: vi.fn(async () => concordanciaValida.value) };
  const impacto = { cargar: vi.fn(async (f: { origen: 'real' | 'simulado' }) => ({ ...IMPACTO, origen: f.origen })), descripciones: vi.fn(async () => new Map<string, string>()) };
  const territorial = { geojson: vi.fn(async () => GEOJSON_COMUNAS), agregados: vi.fn(async () => mapaComunas()), detalle: vi.fn(), codigos: vi.fn(async () => []) };
  const usuario = signal({ id: 'u1' });
  TestBed.configureTestingModule({
    providers: [
      provideRouter([]),
      provideEchartsCore({ echarts: echartsFalso() }),
      { provide: MetricasService, useValue: servicio },
      {
        provide: SesionService,
        useValue: { usuario, rol: signal<RolUsuario>(rol), tieneSesion: computed(() => usuario() !== null), esAnonimo: computed(() => false), listo: () => Promise.resolve() },
      },
      { provide: SalidaSesionService, useValue: { cerrarSesion: async () => 'salio' as const } },
      { provide: OperacionService, useValue: operacion },
      { provide: UsoService, useValue: uso },
      { provide: EvaluacionService, useValue: evaluacion },
      { provide: MetricasPersonalService, useValue: personal },
      { provide: ImpactoService, useValue: impacto },
      { provide: PUERTO_MAPA_TERRITORIAL, useValue: territorial },
    ],
  });
  await TestBed.inject(Router).navigateByUrl(url);
  const fixture = TestBed.createComponent(MetricasComponent);
  const raiz = fixture.nativeElement as HTMLElement;
  const tick = () => fixture.detectChanges();
  const porTestid = (id: string) => raiz.querySelector<HTMLElement>(`[data-testid="${id}"]`);
  const todos = (id: string) => [...raiz.querySelectorAll<HTMLElement>(`[data-testid="${id}"]`)];
  const sinEsqueleto = (ms = espera) => esperarA(() => !raiz.querySelector('[data-testid="esqueleto"]'), tick, ms);
  const elegir = async (testid: string, valor: string) => {
    const select = porTestid(testid) as HTMLSelectElement | null;
    if (!select) throw new Error(`sin ${testid}`);
    select.value = valor;
    select.dispatchEvent(new Event('change'));
    await sinEsqueleto();
  };
  const pulsar = async (testid: string) => {
    porTestid(testid)?.click();
    await sinEsqueleto();
  };
  await sinEsqueleto();
  return { fixture, raiz, servicio, operacion, uso, impacto, territorial, evaluacion, personal, porTestid, todos, elegir, pulsar, sinEsqueleto, tick };
}

/** Paneles de pestaña visibles (fuera de un contenedor `hidden`). */
const panelesVisibles = (raiz: HTMLElement) => [...raiz.querySelectorAll('[role="tabpanel"]')].filter((p) => !p.closest('[hidden]'));

describe('MetricasComponent — vistas por ?vista=', () => {
  it('Evaluación por defecto: tablist de cuatro pestañas, la URL sin parámetro y un solo tabpanel en la página', async () => {
    const { raiz, porTestid, operacion, uso, impacto } = await montar();
    const pestanas = [...raiz.querySelectorAll<HTMLButtonElement>('[role="tablist"][aria-label="Vistas de las métricas"] [role="tab"]')];
    expect(pestanas.map((p) => p.textContent?.trim())).toEqual(['Evaluación', 'Operación', 'Infracciones y ciudadanía', 'Uso de la app']);
    expect(pestanas.map((p) => p.getAttribute('data-testid'))).toEqual(['tab-vista-evaluacion', 'tab-vista-operacion', 'tab-vista-impacto', 'tab-vista-uso']);
    expect(pestanas.map((p) => p.getAttribute('aria-selected'))).toEqual(['true', 'false', 'false', 'false']);
    expect(pestanas.map((p) => p.tabIndex)).toEqual([0, -1, -1, -1]);
    expect(porTestid('panel-vista-impacto')?.hasAttribute('hidden')).toBe(true);
    expect(porTestid('panel-vista-impacto')?.getAttribute('role')).toBeNull();
    expect(impacto.cargar).not.toHaveBeenCalled();
    expect(porTestid('pantalla-metricas')?.getAttribute('data-vista')).toBe('evaluacion');
    expect(raiz.querySelector('#panel-vista-evaluacion')?.getAttribute('role')).toBe('region');
    expect(raiz.querySelector('#panel-vista-operacion')?.hasAttribute('hidden')).toBe(true);
    expect(raiz.querySelector('#panel-vista-operacion')?.getAttribute('role')).toBeNull();
    // Como exige el e2e de métricas: un único [role="tabpanel"] en todo el DOM, el de la sección de Evaluación.
    expect(raiz.querySelectorAll('[role="tabpanel"]')).toHaveLength(1);
    expect(porTestid('panel-operacion')).toBeNull();
    // La única lectura de metricas_operacion es la del Resumen de Evaluación (90 días); la vista Operación no se creó.
    expect(operacion.cargar).toHaveBeenCalledTimes(1);
    expect(uso.cargar).not.toHaveBeenCalled();
  });

  it('pulsar Operación escribe ?vista=operacion, carga su vista diferida y marca data-origen con su origen', async () => {
    const { fixture, raiz, porTestid, operacion, tick } = await montar();
    porTestid('tab-vista-operacion')?.click();
    await fixture.whenStable();
    expect(TestBed.inject(Router).url).toBe('/?vista=operacion');
    await esperarA(() => !!porTestid('panel-operacion') && !raiz.querySelector('[data-testid="panel-operacion"] [data-testid="esqueleto"]'), tick);
    // Una del Resumen de Evaluación (90 días) y otra de la vista Operación (30 días).
    expect(operacion.cargar).toHaveBeenCalledTimes(2);
    expect(porTestid('tab-vista-operacion')?.getAttribute('aria-selected')).toBe('true');
    expect(raiz.querySelector('#panel-vista-operacion')?.getAttribute('role')).toBe('tabpanel');
    expect(raiz.querySelector('#panel-vista-evaluacion')?.hasAttribute('hidden')).toBe(true);
    expect(panelesVisibles(raiz).map((p) => p.id)).toEqual(['panel-vista-operacion']);
    expect(porTestid('pantalla-metricas')?.getAttribute('data-origen')).toBe('real');
    expect(porTestid('op-recibidos')?.textContent).toContain('24');

    // Volver a Evaluación deja la URL sin parámetro y conserva la vista ya cargada.
    porTestid('tab-vista-evaluacion')?.click();
    await fixture.whenStable();
    tick();
    expect(TestBed.inject(Router).url).toBe('/');
    expect(porTestid('panel-operacion')).not.toBeNull();
  });

  it('?vista=uso al abrir: la vista de uso, sin data-origen y sin pedir la evaluación', async () => {
    const { porTestid, servicio, uso, tick } = await montar('validador', {}, '/?vista=uso');
    await esperarA(() => !!porTestid('uso-periodo'), tick);
    expect(porTestid('tab-vista-uso')?.getAttribute('aria-selected')).toBe('true');
    expect(porTestid('pantalla-metricas')?.hasAttribute('data-origen')).toBe(false);
    expect(uso.cargar).toHaveBeenCalledTimes(1);
    expect(servicio.ultima).not.toHaveBeenCalled();
  });

  it('?vista=impacto al abrir: su panel diferido es el único tabpanel, pide 90 días de origen real y marca data-origen', async () => {
    const { raiz, porTestid, impacto, territorial, servicio, tick } = await montar('validador', {}, '/?vista=impacto');
    await esperarA(() => !!porTestid('kpi-im-reportes') && !!porTestid('ranking-comunas'), tick);
    expect(porTestid('tab-vista-impacto')?.getAttribute('aria-selected')).toBe('true');
    expect(porTestid('pantalla-metricas')?.getAttribute('data-vista')).toBe('impacto');
    expect(porTestid('pantalla-metricas')?.getAttribute('data-origen')).toBe('real');
    expect(panelesVisibles(raiz).map((p) => p.id)).toEqual(['panel-vista-impacto']);
    expect(raiz.querySelectorAll('[role="tabpanel"]')).toHaveLength(1);
    expect(impacto.cargar).toHaveBeenCalledWith(expect.objectContaining({ origen: 'real', rango: DIAS_90, ciudadId: null }));
    expect(territorial.agregados).toHaveBeenCalledWith(expect.objectContaining({ p_nivel: 2, p_origenes: ['real'] }));
    // La evaluación no se creó: no se pidió ninguna corrida.
    expect(servicio.ultima).not.toHaveBeenCalled();
  });

  it('pulsar Infracciones y ciudadanía escribe ?vista=impacto; con simulado, data-origen de la pantalla es simulado', async () => {
    const { fixture, porTestid, tick } = await montar();
    porTestid('tab-vista-impacto')?.click();
    await fixture.whenStable();
    expect(TestBed.inject(Router).url).toBe('/?vista=impacto');
    await esperarA(() => !!porTestid('kpi-im-reportes'), tick);
    const origen = porTestid('im-selector-origen') as HTMLSelectElement;
    origen.value = 'simulado';
    origen.dispatchEvent(new Event('change'));
    await esperarA(() => porTestid('kpi-im-reportes')?.getAttribute('data-origen') === 'simulado', tick);
    expect(porTestid('pantalla-metricas')?.getAttribute('data-origen')).toBe('simulado');
    expect(porTestid('im-aviso-simulado')).not.toBeNull();
  });

  it('ninguna placa en el DOM de las cuatro vistas, con Producción en la evaluación continua (texto por nodo)', async () => {
    const continua = vi.fn(async () => continuaValida.value as unknown as Awaited<ReturnType<EvaluacionService['continua']>>);
    const { fixture, raiz, porTestid, pulsar, tick } = await montar('validador', {}, '/', { continua });
    await pulsar('tab-metricas-produccion');
    await esperarA(() => !!porTestid('grafica-triage'), tick);
    for (const [pestana, listo] of [
      ['tab-vista-operacion', 'op-recibidos'],
      ['tab-vista-impacto', 'kpi-im-reportes'],
      ['tab-vista-uso', 'uso-periodo'],
    ] as const) {
      porTestid(pestana)?.click();
      await fixture.whenStable();
      await esperarA(() => !!porTestid(listo), tick);
    }
    // Las vistas visitadas se conservan ocultas en el DOM: se revisan todas. Por nodo, para que dos celdas contiguas
    // («Consulta RUNT» y el orden «11») no formen un falso positivo.
    const nodos: string[] = [];
    const recorrido = document.createTreeWalker(raiz, NodeFilter.SHOW_TEXT);
    while (recorrido.nextNode()) nodos.push(recorrido.currentNode.textContent ?? '');
    expect(nodos.filter((t) => /[A-Z]{3}[0-9]{2}[0-9A-Z]/.test(t))).toEqual([]);
    expect(nodos.filter((t) => /[0-9a-f]{8}-[0-9a-f]{4}-/i.test(t))).toEqual([]);
  });

  it('las flechas, Inicio y Fin mueven el foco entre pestañas sin cambiar de vista; Enter activa', async () => {
    const { fixture, porTestid } = await montar();
    const teclear = (key: string, keyCode: number) => {
      const evento = new KeyboardEvent('keydown', { key, bubbles: true, cancelable: true });
      Object.defineProperty(evento, 'keyCode', { value: keyCode });
      document.activeElement?.dispatchEvent(evento);
    };
    porTestid('tab-vista-evaluacion')?.focus();
    teclear('ArrowRight', 39);
    expect(document.activeElement).toBe(porTestid('tab-vista-operacion'));
    teclear('ArrowRight', 39);
    expect(document.activeElement).toBe(porTestid('tab-vista-impacto'));
    teclear('End', 35);
    expect(document.activeElement).toBe(porTestid('tab-vista-uso'));
    teclear('ArrowRight', 39);
    expect(document.activeElement).toBe(porTestid('tab-vista-evaluacion'));
    teclear('ArrowLeft', 37);
    expect(document.activeElement).toBe(porTestid('tab-vista-uso'));
    teclear('Home', 36);
    expect(document.activeElement).toBe(porTestid('tab-vista-evaluacion'));
    teclear('ArrowDown', 40);
    expect(document.activeElement).toBe(porTestid('tab-vista-evaluacion'));
    expect(TestBed.inject(Router).url).toBe('/');
    (document.activeElement as HTMLButtonElement).click();
    porTestid('tab-vista-uso')?.click();
    await fixture.whenStable();
    expect(TestBed.inject(Router).url).toBe('/?vista=uso');
  });
});

const DIAS_90 = (() => {
  const hasta = diaBogota(new Date());
  return { desde: sumarDias(hasta, -89), hasta };
})();

describe('MetricasComponent — Evaluación: según el personal y concordancia', () => {
  it('«Según el personal» se pide solo al abrirla, con el filtro vigente, declara el sesgo y muestra la precisión con IC', async () => {
    const { personal, pulsar, porTestid, elegir } = await montar();
    expect(personal.retroalimentacion).not.toHaveBeenCalled();
    expect(personal.concordancia).not.toHaveBeenCalled();
    await pulsar('tab-metricas-personal');
    expect(personal.retroalimentacion).toHaveBeenCalledWith({ origen: 'real', rango: DIAS_90, ciudadId: null });
    expect(porTestid('met-retro')?.dataset['origen']).toBe('real');
    expect(porTestid('met-retro-sesgo')?.textContent).toContain('no son la exactitud global');
    expect(porTestid('met-retro-precision')?.textContent).toContain('31 de 39');
    expect(porTestid('met-retro-n-pequeno')).not.toBeNull();
    await elegir('ev-selector-origen', 'simulado');
    expect(personal.retroalimentacion).toHaveBeenLastCalledWith({ origen: 'simulado', rango: DIAS_90, ciudadId: null });
    expect(personal.concordancia).not.toHaveBeenCalled();
  });

  it('Producción muestra la concordancia por versión del prompt; un error no oculta el resto', async () => {
    const { personal, pulsar, porTestid, tick } = await montar();
    await pulsar('tab-metricas-produccion');
    expect(personal.concordancia).toHaveBeenCalledWith({ origen: 'real', rango: DIAS_90, ciudadId: null });
    await esperarA(() => porTestid('met-concordancia-tabla') !== null, tick, 5_000);
    expect(porTestid('met-concordancia-tabla')?.textContent).toContain('neurocnt-evaluacion.v3');
    expect(porTestid('panel-produccion')).not.toBeNull();
  });

  it('sin la función: MET-NO-DISPONIBLE a la vista', async () => {
    const { personal, pulsar, porTestid } = await montar();
    personal.retroalimentacion.mockImplementationOnce(async () => {
      throw new ErrorMetricas('MET-NO-DISPONIBLE', 'no disponible');
    });
    await pulsar('tab-metricas-personal');
    expect(porTestid('met-retro-error')?.textContent).toContain('MET-NO-DISPONIBLE');
  });
});

describe('MetricasComponent — Evaluación: contenedor y Resumen', () => {
  it('subpestañas en orden, Resumen por defecto y sus lecturas en paralelo: benchmark, sombra, producción de 90 días, vistas en vivo y metas', async () => {
    const { raiz, servicio, evaluacion, operacion, porTestid } = await montar();
    const pestanas = [...raiz.querySelectorAll<HTMLButtonElement>('[role="tablist"][aria-label="Secciones de la evaluación"] [role="tab"]')];
    expect(pestanas.map((p) => p.textContent?.trim())).toEqual(['Resumen', 'Producción', 'Según el personal', 'Detectores en sombra', 'Benchmark', 'Evolución', 'En vivo']);
    expect(porTestid('tab-metricas-resumen')?.getAttribute('aria-selected')).toBe('true');
    expect(evaluacion.benchmark).toHaveBeenCalledWith({ origen: 'real', particion: 'test' });
    expect(evaluacion.sombra).toHaveBeenCalledWith({ origen: 'real', particion: 'test' });
    expect(operacion.cargar).toHaveBeenCalledWith({ origen: 'real', rango: DIAS_90, ciudadId: null });
    expect(servicio.enVivo).toHaveBeenCalledTimes(1);
    expect(servicio.metas).toHaveBeenCalledTimes(1);
    expect(servicio.ultima).not.toHaveBeenCalled();
    expect((porTestid('ev-selector-origen') as HTMLSelectElement).value).toBe('real');
    expect((porTestid('ev-desde') as HTMLInputElement).value).toBe(DIAS_90.desde);
    expect(porTestid('ev-atajo-90')?.getAttribute('aria-pressed')).toBe('true');
    expect((porTestid('ev-selector-ciudad') as HTMLSelectElement).options).toHaveLength(2);
    expect(porTestid('kpis-evaluacion')).not.toBeNull();
    expect(porTestid('mapa-evidencia')).not.toBeNull();
    // El piloto real no deja el Resumen vacío: la sombra, la producción y las vistas en vivo ya dan evidencia.
    expect(porTestid('evidencia-fraude-recaptura-benchmark')?.getAttribute('data-estado')).toBe('medido');
    expect(porTestid('evidencia-fraude-sistema-produccion')?.getAttribute('data-estado')).toBe('medido');
    expect(porTestid('evidencia-ocr-vivo')?.textContent).toContain('75,0 %');
    expect(porTestid('aviso-sesgo-verificacion')).not.toBeNull();
    expect(porTestid('ev-sin-origen')?.textContent).toContain('2 reportes');
    expect(raiz.querySelectorAll('[role="tabpanel"]')).toHaveLength(1);
  });

  it('cambiar el periodo relee solo la producción; la ciudad viaja; las secciones de corridas no se piden otra vez', async () => {
    const { evaluacion, operacion, pulsar, elegir } = await montar();
    await pulsar('ev-atajo-30');
    const hasta = diaBogota(new Date());
    expect(operacion.cargar).toHaveBeenLastCalledWith({ origen: 'real', rango: { desde: sumarDias(hasta, -29), hasta }, ciudadId: null });
    await elegir('ev-selector-ciudad', '05001');
    expect(operacion.cargar).toHaveBeenLastCalledWith(expect.objectContaining({ ciudadId: '05001' }));
    expect(operacion.cargar).toHaveBeenCalledTimes(3);
    expect(evaluacion.benchmark).toHaveBeenCalledTimes(1);
    expect(evaluacion.sombra).toHaveBeenCalledTimes(1);
  });

  it('cambiar a simulado vacía y relee todo con el nuevo origen, sin pedir las vistas en vivo; aviso global y nada real en pantalla', async () => {
    const { raiz, servicio, evaluacion, operacion, porTestid, elegir } = await montar();
    await elegir('ev-selector-origen', 'simulado');
    expect(evaluacion.benchmark).toHaveBeenLastCalledWith({ origen: 'simulado', particion: 'test' });
    expect(evaluacion.sombra).toHaveBeenLastCalledWith({ origen: 'simulado', particion: 'test' });
    expect(operacion.cargar).toHaveBeenLastCalledWith(expect.objectContaining({ origen: 'simulado' }));
    expect(servicio.enVivo).toHaveBeenCalledTimes(1);
    expect(porTestid('aviso-simulado-global')).not.toBeNull();
    expect(porTestid('pantalla-metricas')?.getAttribute('data-origen')).toBe('simulado');
    expect(porTestid('evidencia-integridad-vivo')?.getAttribute('data-estado')).toBe('no_aplica');
    expect(porTestid('kpi-integridad')?.querySelector('[data-testid="aviso-simulado"]')).not.toBeNull();
    expect(raiz.querySelectorAll('[data-origen="real"]')).toHaveLength(0);
  });

  it('cambiar la partición relee benchmark y sombra (no la producción)', async () => {
    const { evaluacion, operacion, elegir } = await montar();
    await elegir('selector-particion', 'valid');
    expect(evaluacion.benchmark).toHaveBeenLastCalledWith({ origen: 'real', particion: 'valid' });
    expect(evaluacion.sombra).toHaveBeenLastCalledWith({ origen: 'real', particion: 'valid' });
    expect(operacion.cargar).toHaveBeenCalledTimes(1);
  });

  it('sin la evaluación continua, Producción muestra el respaldo de las decisiones del periodo y lo avisa', async () => {
    const { raiz, porTestid, pulsar, evaluacion, operacion } = await montar();
    expect(evaluacion.continua).toHaveBeenCalledWith({ origen: 'real', rango: DIAS_90, ciudadId: null });
    expect(operacion.cargar).toHaveBeenCalledTimes(1);
    await pulsar('tab-metricas-produccion');
    expect(porTestid('panel-produccion')).not.toBeNull();
    expect(porTestid('produccion-respaldo')).not.toBeNull();
    expect(porTestid('aviso-produccion-respaldo')?.textContent).toContain('metricas_evaluacion_continua');
    expect(porTestid('prod-respaldo-sospecha')?.textContent).toContain('F1 80,0 %');
    expect(porTestid('prod-respaldo-codigo')?.textContent).toContain('83,3 %');
    expect(porTestid('produccion-sesgo')).not.toBeNull();
    const visibles = [...raiz.querySelectorAll('[role="tabpanel"]')];
    expect(visibles.map((p) => p.id)).toEqual(['panel-produccion']);
    // El Resumen se conserva oculto con su estado.
    expect(raiz.querySelector('#panel-resumen')?.hasAttribute('hidden')).toBe(true);
    expect(porTestid('mapa-evidencia')).not.toBeNull();
  });

  it('con la evaluación continua, Producción la pinta sin pedir metricas_operacion y el Resumen la usa', async () => {
    const continua = vi.fn(async () => continuaValida.value as unknown as Awaited<ReturnType<EvaluacionService['continua']>>);
    const { porTestid, pulsar, operacion } = await montar('validador', {}, '/', { continua });
    expect(operacion.cargar).not.toHaveBeenCalled();
    expect(porTestid('evidencia-latencia-p95-produccion')?.getAttribute('data-estado')).toBe('medido');
    expect(porTestid('evidencia-fraude-sistema-produccion')?.textContent).toContain('F1 57,1 %');
    await pulsar('tab-metricas-produccion');
    for (const id of ['grafica-triage', 'intervalos-sospecha', 'triage-auc', 'simulador-umbrales', 'matriz-codigos', 'intervalos-etapas', 'tabla-senales', 'prod-placa']) {
      expect(porTestid(id), id).not.toBeNull();
    }
    expect(porTestid('produccion-respaldo')).toBeNull();
    await pulsar('ev-atajo-30');
    expect(continua).toHaveBeenCalledTimes(2);
    expect(operacion.cargar).not.toHaveBeenCalled();
  });

  it('un error de la evaluación continua que no es de disponibilidad se muestra y no cae al respaldo', async () => {
    const continua = vi.fn(async (): Promise<never> => {
      throw new ErrorMetricas('MET-CONTRATO', 'No cumple el contrato.');
    });
    const { porTestid, pulsar, operacion } = await montar('validador', {}, '/', { continua });
    await pulsar('tab-metricas-produccion');
    expect(porTestid('error-produccion')?.textContent).toContain('MET-CONTRATO');
    expect(operacion.cargar).not.toHaveBeenCalled();
  });

  it('un error de la producción se muestra con su código', async () => {
    const { porTestid, pulsar, operacion, tick } = await montar();
    operacion.cargar.mockRejectedValueOnce(new ErrorMetricas('MET-RANGO', 'Rango inválido.'));
    await pulsar('ev-atajo-7');
    await pulsar('tab-metricas-produccion');
    // El respaldo llega tras intentar la evaluación continua: se espera a que el error se pinte.
    await esperarA(() => !!porTestid('error-produccion'), tick);
    expect(porTestid('error-produccion')?.textContent).toContain('MET-RANGO');
  });

  it('Detectores en sombra usa la lectura ya hecha; las flechas mueven el foco entre subpestañas', async () => {
    const { porTestid, pulsar, evaluacion } = await montar();
    await pulsar('tab-metricas-sombra');
    expect(porTestid('panel-sombra')).not.toBeNull();
    expect(porTestid('sombra-recaptura')).not.toBeNull();
    expect(evaluacion.sombra).toHaveBeenCalledTimes(1);
    const teclear = (key: string) => document.activeElement?.dispatchEvent(new KeyboardEvent('keydown', { key, bubbles: true, cancelable: true }));
    porTestid('tab-metricas-sombra')?.focus();
    teclear('ArrowRight');
    expect(document.activeElement).toBe(porTestid('tab-metricas-benchmark'));
    teclear('End');
    expect(document.activeElement).toBe(porTestid('tab-metricas-en-vivo'));
    teclear('ArrowRight');
    expect(document.activeElement).toBe(porTestid('tab-metricas-resumen'));
    teclear('ArrowLeft');
    expect(document.activeElement).toBe(porTestid('tab-metricas-en-vivo'));
    teclear('Home');
    expect(document.activeElement).toBe(porTestid('tab-metricas-resumen'));
    teclear('ArrowDown');
    expect(document.activeElement).toBe(porTestid('tab-metricas-resumen'));
    expect(porTestid('tab-metricas-sombra')?.getAttribute('aria-selected')).toBe('true');
  });
});

describe('MetricasComponent — Benchmark (la última corrida)', () => {
  it('pide evaluaciones_ultima con origen real y partición test al abrir la pestaña y muestra procedencia, tarjetas con n y metas', async () => {
    const { servicio, porTestid, pulsar, raiz } = await montar();
    await pulsar('tab-metricas-benchmark');
    const panel = raiz.querySelector<HTMLElement>('#panel-benchmark')!;
    expect(servicio.ultima).toHaveBeenCalledWith({ origen: 'real', particion: 'test' });
    expect(servicio.metas).toHaveBeenCalledTimes(1);
    expect((porTestid('selector-particion') as HTMLSelectElement).value).toBe('test');
    expect(porTestid('pantalla-metricas')?.getAttribute('data-origen')).toBe('real');
    expect(porTestid('procedencia-corrida')?.textContent).toContain('ds-2026-09-v1');
    expect(porTestid('procedencia-corrida')?.textContent).toContain('perfil-2026-09-v1');

    const integridad = porTestid('tarjeta-metrica-integridad-tasa_integridad');
    expect(integridad?.textContent).toContain('100,0 % (n = 45)');
    expect(integridad?.querySelector('h3')).not.toBeNull();
    expect(integridad?.querySelector('[data-testid="meta-cumple"]')?.textContent).toContain('≥ 100,0 %');
    expect(porTestid('tarjeta-metrica-ocr-exactitud')?.textContent).toContain('80,0 % (n = 30)');
    expect(porTestid('tarjeta-metrica-ocr-exactitud')?.querySelector('[data-testid="sin-meta"]')).not.toBeNull();
    expect(porTestid('tarjeta-metrica-latencia-p95_ms')?.textContent).toContain('4.200 ms (n = 45)');

    expect(porTestid('grafica-fraude')?.querySelector('figcaption')).not.toBeNull();
    expect(porTestid('grafica-clasificacion')).not.toBeNull();
    expect(porTestid('lista-latencias')).not.toBeNull();
    expect(porTestid('grafica-latencias')).toBeNull();
    // La lista expone las cifras por etapa sin hover: p50, p95 y n de clasificacion_vlm.
    const latencias = porTestid('lista-latencias');
    expect(latencias?.textContent).toContain('p50 900 ms');
    expect(latencias?.textContent).toContain('p95 2.500 ms');
    expect(latencias?.textContent).toContain('n 45');
    expect(raiz.querySelector('h1')?.textContent?.trim()).toBe('Métricas de la aplicación');
    expect(porTestid('tabla-fraude-alternar')).not.toBeNull();
    // Meta de latencia p95 · clasificacion_vlm (5.000 ms) frente a 2.500 ms medidos: cumple.
    expect(porTestid('metas-latencia')?.querySelector('[data-testid="meta-cumple"]')).not.toBeNull();
    expect(porTestid('metas-fraude')?.querySelector('[data-testid="sin-meta"]')?.textContent).toContain('Sin metas');

    expect(panel.querySelectorAll('[data-testid="aviso-simulado"]')).toHaveLength(0);
    expect(porTestid('aviso-simulado-global')).toBeNull();
    expect(porTestid('estado-vacio-metricas')).toBeNull();
    expect(porTestid('tab-metricas-corridas')).toBeNull();
    expect(porTestid('metas-no-validas')).toBeNull();
    expect([...raiz.querySelectorAll('[role="tabpanel"]')].map((p) => p.id)).toEqual(['panel-benchmark']);
  });

  it('con simulado pide solo simulado y etiqueta cada tarjeta y gráfica; los títulos llevan «(simulado)»', async () => {
    const { servicio, porTestid, elegir, pulsar, raiz } = await montar();
    await pulsar('tab-metricas-benchmark');
    await elegir('ev-selector-origen', 'simulado');
    expect(servicio.ultima).toHaveBeenLastCalledWith({ origen: 'simulado', particion: 'test' });
    expect(servicio.ultima).toHaveBeenCalledTimes(2);
    expect(servicio.ultima).toHaveBeenNthCalledWith(1, { origen: 'real', particion: 'test' });
    expect(porTestid('pantalla-metricas')?.getAttribute('data-origen')).toBe('simulado');
    expect(porTestid('aviso-simulado-global')?.textContent).toMatch(/simulados/i);

    const panel = raiz.querySelector<HTMLElement>('#panel-benchmark')!;
    const tarjetas = [...panel.querySelectorAll('[data-testid^="tarjeta-metrica-"]')];
    const graficas = ['grafica-fraude', 'grafica-clasificacion'].map((id) => porTestid(id));
    const latencias = porTestid('lista-latencias');
    expect(tarjetas.length).toBeGreaterThan(0);
    for (const t of tarjetas) {
      expect(t.querySelector('[data-testid="aviso-simulado"]')).not.toBeNull();
      expect(t.getAttribute('data-origen')).toBe('simulado');
      expect(t.querySelector('h3')?.textContent).toContain('(simulado)');
    }
    for (const g of graficas) {
      expect(g?.querySelector('[data-testid="aviso-simulado"]')).not.toBeNull();
      expect(g?.querySelector('figcaption')?.textContent).toContain('(simulado)');
    }
    // La lista de latencias no es una gráfica ECharts, pero conserva su badge y su título con sufijo.
    expect(latencias?.querySelector('[data-testid="aviso-simulado"]')).not.toBeNull();
    expect(latencias?.querySelector('h3')?.textContent).toContain('(simulado)');
    expect(panel.querySelectorAll('[data-testid="aviso-simulado"]').length).toBe(tarjetas.length + graficas.length + 1);
    expect(raiz.querySelectorAll('[data-origen="real"]')).toHaveLength(0);
  });

  it('sin filas muestra el estado vacío honesto, sin porcentajes ni ceros', async () => {
    const { porTestid, raiz, pulsar } = await montar('validador', { ultima: vi.fn(async () => []) });
    await pulsar('tab-metricas-benchmark');
    expect(porTestid('estado-vacio-metricas')).not.toBeNull();
    expect(porTestid('estado-vacio-metricas')?.textContent).toContain('Real');
    expect(raiz.querySelectorAll('[data-testid^="tarjeta-metrica-"]')).toHaveLength(0);
    expect(raiz.querySelector('[role="tabpanel"]')?.textContent).not.toMatch(/\d+,\d\s*%/);
  });

  it('cambiar la partición vacía lo mostrado y vuelve a pedir con la partición nueva', async () => {
    const { servicio, elegir, pulsar } = await montar();
    await pulsar('tab-metricas-benchmark');
    await elegir('selector-particion', 'valid');
    expect(servicio.ultima).toHaveBeenLastCalledWith({ origen: 'real', particion: 'valid' });
    expect(servicio.ultima).toHaveBeenCalledTimes(2);
  });

  it('una configuración de metas inválida se avisa y las tarjetas quedan sin meta', async () => {
    const invalidas: MetasCargadas = { metas: null, version: 2, valida: false, errores: [{ ruta: '/metas/0/objetivo', mensaje: 'Instance is greater than 1.' }], ausente: false };
    const { porTestid, pulsar } = await montar('validador', { metas: vi.fn(async () => invalidas) });
    await pulsar('tab-metricas-benchmark');
    expect(porTestid('metas-no-validas')?.textContent).toContain('versión 2');
    expect(porTestid('metas-no-validas')?.textContent).toContain('/metas/0/objetivo');
    expect(porTestid('tarjeta-metrica-integridad-tasa_integridad')?.querySelector('[data-testid="sin-meta"]')).not.toBeNull();
    expect(porTestid('tarjeta-metrica-integridad-tasa_integridad')?.querySelector('[data-testid="meta-cumple"]')).toBeNull();
  });

  it('sin configuración vigente de metas avisa que no hay metas; si la lectura falla, muestra el código', async () => {
    const ausente: MetasCargadas = { metas: null, version: null, valida: false, errores: [{ ruta: '/', mensaje: 'x' }], ausente: true };
    const sinMetas = await montar('validador', { metas: vi.fn(async () => ausente) });
    await sinMetas.pulsar('tab-metricas-benchmark');
    expect(sinMetas.porTestid('metas-no-validas')?.textContent).toMatch(/No hay una configuración/);
    TestBed.resetTestingModule();
    const conError = await montar('validador', { metas: vi.fn(async () => Promise.reject(new ErrorMetricas('MET-ROL', 'Sin permiso.'))) });
    await conError.pulsar('tab-metricas-benchmark');
    expect(conError.porTestid('metas-no-validas')?.textContent).toContain('MET-ROL');
  });

  it('un error de la lectura se muestra con su código y no deja cifras en pantalla', async () => {
    const { porTestid, raiz, pulsar } = await montar('validador', { ultima: vi.fn(async () => Promise.reject(new ErrorMetricas('MET-ROL', 'Tu cuenta no tiene permiso.'))) });
    await pulsar('tab-metricas-benchmark');
    expect(porTestid('error-metricas')?.textContent).toContain('MET-ROL');
    expect(porTestid('estado-vacio-metricas')).toBeNull();
    expect(raiz.querySelectorAll('[data-testid^="tarjeta-metrica-"]')).toHaveLength(0);
  });

  it('un error sin traducir de la lectura también sale con su código MET-*', async () => {
    const { porTestid, pulsar } = await montar('validador', { ultima: vi.fn(async () => Promise.reject(new TypeError('Failed to fetch'))) });
    await pulsar('tab-metricas-benchmark');
    expect(porTestid('error-metricas')?.textContent).toContain('MET-RED');
  });
});

describe('MetricasComponent — evolución, en vivo y corridas', () => {
  it('la evolución pide evaluaciones_serie con familia y métrica, grafica la serie y cambia de familia', async () => {
    const { servicio, porTestid, pulsar, elegir } = await montar();
    await pulsar('tab-metricas-evolucion');
    expect(servicio.serie).toHaveBeenCalledWith({ origen: 'real', particion: 'test', familia: 'fraude', metrica: 'f1' });
    expect(porTestid('grafica-serie-fraude')).not.toBeNull();
    expect(porTestid('tabla-serie-alternar')).not.toBeNull();
    expect(porTestid('tab-metricas-evolucion')?.getAttribute('aria-selected')).toBe('true');

    await elegir('select-familia', 'latencia');
    expect(servicio.serie).toHaveBeenLastCalledWith({ origen: 'real', particion: 'test', familia: 'latencia', metrica: 'p50_ms' });
    expect(porTestid('grafica-serie-latencia')).not.toBeNull();
    const dimension = porTestid('select-dimension') as HTMLSelectElement;
    // Los datos de prueba solo traen p50_ms para la etapa clasificacion_vlm (la fila total es de p95_ms).
    expect([...dimension.options].map((o) => o.value)).toEqual(['', 'clasificacion_vlm']);
    expect(porTestid('select-dimension')?.previousElementSibling?.textContent).toContain('Etapa');

    await elegir('select-metrica', 'p95_ms');
    expect(servicio.serie).toHaveBeenLastCalledWith({ origen: 'real', particion: 'test', familia: 'latencia', metrica: 'p95_ms' });
    await elegir('select-dimension', 'clasificacion_vlm');
    expect(porTestid('grafica-serie-latencia')?.querySelector('figcaption')?.textContent).toContain('clasificacion_vlm');
    // El filtro de dimensión no vuelve a pedir la serie; volver a la pestaña tampoco.
    await pulsar('tab-metricas-resumen');
    await pulsar('tab-metricas-evolucion');
    expect(servicio.serie).toHaveBeenCalledTimes(3);
  });

  it('la evolución sin corridas muestra su estado vacío, con error su código, y con simulado etiqueta la gráfica', async () => {
    const vacia = await montar('validador', { serie: vi.fn(async () => []) });
    await vacia.pulsar('tab-metricas-evolucion');
    expect(vacia.porTestid('estado-vacio-serie')).not.toBeNull();
    TestBed.resetTestingModule();
    const conError = await montar('validador', { serie: vi.fn(async () => Promise.reject(new ErrorMetricas('MET-FILTRO', 'Filtro.'))) });
    await conError.pulsar('tab-metricas-evolucion');
    expect(conError.porTestid('error-serie')?.textContent).toContain('MET-FILTRO');
    TestBed.resetTestingModule();
    const simulada = await montar();
    await simulada.pulsar('tab-metricas-evolucion');
    await simulada.elegir('ev-selector-origen', 'simulado');
    expect(simulada.servicio.serie).toHaveBeenLastCalledWith({ origen: 'simulado', particion: 'test', familia: 'fraude', metrica: 'f1' });
    expect(simulada.porTestid('grafica-serie-fraude')?.querySelector('[data-testid="aviso-simulado"]')).not.toBeNull();
    await simulada.elegir('select-familia', 'no-existe');
    await simulada.elegir('select-metrica', 'no-existe');
    expect(simulada.servicio.serie).toHaveBeenCalledTimes(2);
  });

  it('en vivo solo consulta las vistas con origen real; con simulado avisa y no las pide', async () => {
    const { servicio, porTestid, pulsar, elegir } = await montar();
    expect(servicio.enVivo).toHaveBeenCalledTimes(1);
    await elegir('ev-selector-origen', 'simulado');
    await pulsar('tab-metricas-en-vivo');
    expect(servicio.enVivo).toHaveBeenCalledTimes(1);
    expect(porTestid('en-vivo-solo-real')).not.toBeNull();

    await elegir('ev-selector-origen', 'real');
    expect(servicio.enVivo).toHaveBeenCalledTimes(2);
    expect(porTestid('en-vivo-solo-real')).toBeNull();
    expect(porTestid('vivo-v_metricas_ocr')?.textContent).toContain('75,0 %');
    expect(porTestid('vivo-v_metricas_fraude')?.textContent).toContain('Sin datos');
    expect(porTestid('vivo-v_metricas_guardrails')?.textContent).toContain('MET-ROL');
    // pct_integros = 100 en la base → «100,0 %», nunca «10.000,0 %»; pct_real 33,33 → «33,3 %».
    const integridad = porTestid('vivo-v_integridad_cadena')?.textContent ?? '';
    expect(integridad).toContain('100,0 %');
    expect(integridad).toContain('45');
    expect(integridad).not.toContain('10.000');
    expect(porTestid('vivo-v_cobertura_metricas')?.textContent).toContain('33,3 %');
  });

  it('si la lectura de las vistas en vivo falla, cada vista muestra el código', async () => {
    const { porTestid, pulsar } = await montar('validador', { enVivo: vi.fn(async () => Promise.reject(new ErrorMetricas('MET-RED', 'Sin red.'))) });
    await pulsar('tab-metricas-en-vivo');
    expect(porTestid('vivo-v_metricas_ocr')?.textContent).toContain('MET-RED');
    expect(porTestid('evidencia-integridad-vivo')?.textContent).toContain('MET-RED');
  });

  it('el validador no ve la pestaña Corridas y el administrador sí, con la sección de ingreso', async () => {
    const validador = await montar('validador');
    expect(validador.porTestid('tab-metricas-corridas')).toBeNull();
    expect(validador.porTestid('seccion-corridas')).toBeNull();
    TestBed.resetTestingModule();
    const admin = await montar('administrador');
    expect(admin.porTestid('tab-metricas-corridas')).not.toBeNull();
    expect(admin.porTestid('enlace-publicar-metas')).not.toBeNull();
    await admin.pulsar('tab-metricas-corridas');
    expect(admin.porTestid('seccion-corridas')).not.toBeNull();
    expect(admin.porTestid('cargar-corrida')).not.toBeNull();
    expect(admin.servicio.corridas).toHaveBeenCalledTimes(1);
  });
});

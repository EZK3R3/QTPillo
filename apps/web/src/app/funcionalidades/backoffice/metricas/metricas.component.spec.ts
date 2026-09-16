import { computed, signal } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { provideRouter } from '@angular/router';
import metasValidas from '@contratos/examples/metas_reto.v1.valido.json';
import type { MetasRetoV1 } from '@contratos/generated/ts/metas_reto.v1';
import { provideEchartsCore } from 'ngx-echarts';
import { vi } from 'vitest';

import { SesionService, type RolUsuario } from '../../../compartido/clientes/sesion.service';
import { SalidaSesionService } from '../../captura/servicios/salida-sesion.service';
import { MetricasComponent } from './metricas.component';
import { VISTAS_EN_VIVO, type FilaEvaluacion } from './metricas.logica';
import { ErrorMetricas, MetricasService, type MetasCargadas, type VistaEnVivoCargada } from './metricas.service';

/**
 * E1 — `/backoffice/metricas`: origen explícito (`real` por defecto), cada % con su n, metas de
 * `metas_reto` (cumple / no cumple / sin meta), `aviso-simulado` en cada tarjeta y gráfica con
 * `simulado` y nunca mezclado con `real`, estado vacío sin ceros, evolución por `evaluaciones_serie`,
 * en vivo solo con datos reales y la sección Corridas solo para el administrador. ECharts falso; sin red.
 */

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

const VISTAS: VistaEnVivoCargada[] = VISTAS_EN_VIVO.map((v) => ({
  ...v,
  filas: v.vista === 'v_metricas_ocr' ? [{ muestras: 12, aciertos: 9, exactitud: 0.75 }] : [],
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

async function esperarA(condicion: () => boolean, tick: () => void, ms = 2000): Promise<void> {
  const limite = Date.now() + ms;
  tick();
  while (!condicion()) {
    if (Date.now() > limite) throw new Error('Se agotó la espera');
    await new Promise((resolver) => setTimeout(resolver, 5));
    tick();
  }
}

async function montar(rol: RolUsuario = 'validador', parcial: Partial<Servicio> = {}) {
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
    ],
  });
  const fixture = TestBed.createComponent(MetricasComponent);
  const raiz = fixture.nativeElement as HTMLElement;
  const tick = () => fixture.detectChanges();
  const porTestid = (id: string) => raiz.querySelector<HTMLElement>(`[data-testid="${id}"]`);
  const todos = (id: string) => [...raiz.querySelectorAll<HTMLElement>(`[data-testid="${id}"]`)];
  const sinEsqueleto = () => esperarA(() => !raiz.querySelector('[data-testid="esqueleto"]'), tick);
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
  return { fixture, raiz, servicio, porTestid, todos, elegir, pulsar, sinEsqueleto, tick };
}

describe('MetricasComponent — resumen', () => {
  it('pide evaluaciones_ultima con origen real y partición test por defecto y muestra procedencia, tarjetas con n y metas', async () => {
    const { servicio, porTestid, todos } = await montar();
    expect(servicio.ultima).toHaveBeenCalledWith({ origen: 'real', particion: 'test' });
    expect(servicio.metas).toHaveBeenCalledTimes(1);
    expect((porTestid('selector-origen') as HTMLSelectElement).value).toBe('real');
    expect((porTestid('selector-particion') as HTMLSelectElement).value).toBe('test');
    expect(porTestid('pantalla-metricas')?.getAttribute('data-origen')).toBe('real');
    expect(porTestid('procedencia-corrida')?.textContent).toContain('ds-2026-09-v1');
    expect(porTestid('procedencia-corrida')?.textContent).toContain('perfil-2026-09-v1');

    const integridad = porTestid('tarjeta-metrica-integridad-tasa_integridad');
    expect(integridad?.textContent).toContain('100,0 % (n = 45)');
    expect(integridad?.querySelector('[data-testid="meta-cumple"]')?.textContent).toContain('≥ 100,0 %');
    expect(porTestid('tarjeta-metrica-ocr-exactitud')?.textContent).toContain('80,0 % (n = 30)');
    expect(porTestid('tarjeta-metrica-ocr-exactitud')?.querySelector('[data-testid="sin-meta"]')).not.toBeNull();
    expect(porTestid('tarjeta-metrica-latencia-p95_ms')?.textContent).toContain('4.200 ms (n = 45)');

    expect(porTestid('grafica-fraude')).not.toBeNull();
    expect(porTestid('grafica-clasificacion')).not.toBeNull();
    expect(porTestid('grafica-latencias')).not.toBeNull();
    expect(porTestid('tabla-fraude-alternar')).not.toBeNull();
    // Meta de latencia p95 · clasificacion_vlm (5.000 ms) frente a 2.500 ms medidos: cumple.
    expect(porTestid('metas-latencia')?.querySelector('[data-testid="meta-cumple"]')).not.toBeNull();
    expect(porTestid('metas-fraude')?.querySelector('[data-testid="sin-meta"]')?.textContent).toContain('Sin metas');

    expect(todos('aviso-simulado')).toHaveLength(0);
    expect(porTestid('aviso-simulado-global')).toBeNull();
    expect(porTestid('estado-vacio-metricas')).toBeNull();
    expect(porTestid('tab-metricas-corridas')).toBeNull();
    expect(porTestid('metas-no-validas')).toBeNull();
  });

  it('con simulado pide solo simulado y etiqueta cada tarjeta y gráfica; los títulos llevan «(simulado)»', async () => {
    const { servicio, porTestid, todos, elegir, raiz } = await montar();
    await elegir('selector-origen', 'simulado');
    expect(servicio.ultima).toHaveBeenLastCalledWith({ origen: 'simulado', particion: 'test' });
    expect(porTestid('pantalla-metricas')?.getAttribute('data-origen')).toBe('simulado');
    expect(porTestid('aviso-simulado-global')?.textContent).toMatch(/simulados/i);

    const tarjetas = [...raiz.querySelectorAll('[data-testid^="tarjeta-metrica-"]')];
    const graficas = ['grafica-fraude', 'grafica-clasificacion', 'grafica-latencias'].map(porTestid);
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
    expect(todos('aviso-simulado').length).toBe(tarjetas.length + graficas.length);
    expect(raiz.querySelectorAll('[data-origen="real"]')).toHaveLength(0);
  });

  it('sin filas muestra el estado vacío honesto, sin porcentajes ni ceros', async () => {
    const { porTestid, raiz } = await montar('validador', { ultima: vi.fn(async () => []) });
    expect(porTestid('estado-vacio-metricas')).not.toBeNull();
    expect(porTestid('estado-vacio-metricas')?.textContent).toContain('Real');
    expect(raiz.querySelectorAll('[data-testid^="tarjeta-metrica-"]')).toHaveLength(0);
    expect(raiz.querySelector('[role="tabpanel"]')?.textContent).not.toMatch(/\d+,\d\s*%/);
  });

  it('cambiar la partición vacía lo mostrado y vuelve a pedir con la partición nueva', async () => {
    const { servicio, elegir } = await montar();
    await elegir('selector-particion', 'valid');
    expect(servicio.ultima).toHaveBeenLastCalledWith({ origen: 'real', particion: 'valid' });
    expect(servicio.ultima).toHaveBeenCalledTimes(2);
  });

  it('una configuración de metas inválida se avisa y las tarjetas quedan sin meta', async () => {
    const invalidas: MetasCargadas = { metas: null, version: 2, valida: false, errores: [{ ruta: '/metas/0/objetivo', mensaje: 'Instance is greater than 1.' }], ausente: false };
    const { porTestid } = await montar('validador', { metas: vi.fn(async () => invalidas) });
    expect(porTestid('metas-no-validas')?.textContent).toContain('versión 2');
    expect(porTestid('metas-no-validas')?.textContent).toContain('/metas/0/objetivo');
    expect(porTestid('tarjeta-metrica-integridad-tasa_integridad')?.querySelector('[data-testid="sin-meta"]')).not.toBeNull();
    expect(porTestid('tarjeta-metrica-integridad-tasa_integridad')?.querySelector('[data-testid="meta-cumple"]')).toBeNull();
  });

  it('sin configuración vigente de metas avisa que no hay metas; si la lectura falla, muestra el código', async () => {
    const ausente: MetasCargadas = { metas: null, version: null, valida: false, errores: [{ ruta: '/', mensaje: 'x' }], ausente: true };
    const sinMetas = await montar('validador', { metas: vi.fn(async () => ausente) });
    expect(sinMetas.porTestid('metas-no-validas')?.textContent).toMatch(/No hay una configuración/);
    TestBed.resetTestingModule();
    const conError = await montar('validador', { metas: vi.fn(async () => Promise.reject(new ErrorMetricas('MET-ROL', 'Sin permiso.'))) });
    expect(conError.porTestid('metas-no-validas')?.textContent).toContain('MET-ROL');
  });

  it('un error de la lectura se muestra con su código y no deja cifras en pantalla', async () => {
    const { porTestid, raiz } = await montar('validador', { ultima: vi.fn(async () => Promise.reject(new ErrorMetricas('MET-ROL', 'Tu cuenta no tiene permiso.'))) });
    expect(porTestid('error-metricas')?.textContent).toContain('MET-ROL');
    expect(porTestid('estado-vacio-metricas')).toBeNull();
    expect(raiz.querySelectorAll('[data-testid^="tarjeta-metrica-"]')).toHaveLength(0);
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
    // El filtro de dimensión no vuelve a pedir la serie.
    expect(servicio.serie).toHaveBeenCalledTimes(3);
  });

  it('la evolución sin corridas muestra su estado vacío y con simulado etiqueta la gráfica', async () => {
    const vacia = await montar('validador', { serie: vi.fn(async () => []) });
    await vacia.pulsar('tab-metricas-evolucion');
    expect(vacia.porTestid('estado-vacio-serie')).not.toBeNull();
    TestBed.resetTestingModule();
    const simulada = await montar();
    await simulada.elegir('selector-origen', 'simulado');
    await simulada.pulsar('tab-metricas-evolucion');
    expect(simulada.servicio.serie).toHaveBeenLastCalledWith({ origen: 'simulado', particion: 'test', familia: 'fraude', metrica: 'f1' });
    expect(simulada.porTestid('grafica-serie-fraude')?.querySelector('[data-testid="aviso-simulado"]')).not.toBeNull();
  });

  it('en vivo solo consulta las vistas con origen real; con simulado avisa y no las pide', async () => {
    const { servicio, porTestid, pulsar, elegir } = await montar();
    await elegir('selector-origen', 'simulado');
    await pulsar('tab-metricas-en-vivo');
    expect(servicio.enVivo).not.toHaveBeenCalled();
    expect(porTestid('en-vivo-solo-real')).not.toBeNull();

    await elegir('selector-origen', 'real');
    expect(servicio.enVivo).toHaveBeenCalledTimes(1);
    expect(porTestid('en-vivo-solo-real')).toBeNull();
    expect(porTestid('vivo-v_metricas_ocr')?.textContent).toContain('75,0 %');
    expect(porTestid('vivo-v_metricas_fraude')?.textContent).toContain('Sin datos');
    expect(porTestid('vivo-v_metricas_guardrails')?.textContent).toContain('MET-ROL');
  });

  it('el validador no ve la pestaña Corridas y el administrador sí, con la sección de ingreso', async () => {
    const validador = await montar('validador');
    expect(validador.porTestid('tab-metricas-corridas')).toBeNull();
    expect(validador.porTestid('seccion-corridas')).toBeNull();
    TestBed.resetTestingModule();
    const admin = await montar('administrador');
    expect(admin.porTestid('tab-metricas-corridas')).not.toBeNull();
    await admin.pulsar('tab-metricas-corridas');
    expect(admin.porTestid('seccion-corridas')).not.toBeNull();
    expect(admin.porTestid('cargar-corrida')).not.toBeNull();
    expect(admin.servicio.corridas).toHaveBeenCalledTimes(1);
  });
});

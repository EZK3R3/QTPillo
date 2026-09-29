import { TestBed } from '@angular/core/testing';
import continuaValida from '@contratos/examples/metricas_evaluacion_continua.v1.valido.json';
import type { MetricasEvaluacionContinuaV1 } from '@contratos/generated/ts/metricas_evaluacion_continua.v1';
import { provideEchartsCore } from 'ngx-echarts';
import { vi } from 'vitest';

import { OPERACION } from './evaluacion.fixtures';
import type { CeldaEvidencia, Fuente } from './mapa-evidencia.logica';
import { ProduccionComponent, admiteRegistro, type TarjetaRespaldo } from './produccion.component';
import { produccionDesdeContinua, produccionDesdeOperacion, type EvidenciaProduccion } from './produccion.logica';
import { ESPERA_ANUNCIO_MS } from './simulador-umbrales.component';

/**
 * Subpestaña Producción: estados (esqueleto, error con código, respaldo sin la evaluación continua, periodo vacío), la
 * evaluación continua completa con sus `data-testid`, `simulado` etiquetado en cada bloque y el simulador de umbrales
 * (EV-07: aprobaciones perdidas, trabajo ahorrado, carga, descartes sin verificar y la nota del umbral alto). ECharts falso.
 */

const D = continuaValida.value as unknown as MetricasEvaluacionContinuaV1;

function echartsFalso() {
  const instancia = { setOption: vi.fn(), resize: vi.fn(), dispose: vi.fn(), isDisposed: () => false, on: vi.fn(), off: vi.fn(), showLoading: vi.fn(), hideLoading: vi.fn() };
  return { init: vi.fn(() => instancia) };
}

const CELDA: CeldaEvidencia = {
  estado: 'medido',
  valor: 0.8,
  unidad: 'tasa',
  texto: 'F1 80,0 %',
  detalle: 'Precisión 2 de 3',
  x: 2,
  n: 3,
  ic95: null,
  fecha: '21 sept – 27 sept',
  procedencia: 'Producción',
  chips: [],
  razon: null,
  objetivo: null,
  estadoMeta: null,
};
const RESPALDO: TarjetaRespaldo[] = [
  { testid: 'prod-respaldo-sospecha', etiqueta: 'Sospecha de la IA frente a la persona', celda: CELDA },
  { testid: 'prod-respaldo-codigo', etiqueta: 'Código propuesto confirmado', celda: { ...CELDA, texto: '83,3 %' } },
];

function montar(fuente: Fuente<EvidenciaProduccion>, origen: 'real' | 'simulado' = 'real') {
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
  TestBed.configureTestingModule({ providers: [provideEchartsCore({ echarts: echartsFalso() })] });
  const fixture = TestBed.createComponent(ProduccionComponent);
  fixture.componentRef.setInput('fuente', fuente);
  fixture.componentRef.setInput('origen', origen);
  fixture.componentRef.setInput('respaldo', RESPALDO);
  fixture.detectChanges();
  const raiz = fixture.nativeElement as HTMLElement;
  const porTestid = (id: string) => raiz.querySelector<HTMLElement>(`[data-testid="${id}"]`);
  const texto = (id: string) => porTestid(id)?.textContent?.replace(/\s+/g, ' ').trim() ?? '';
  const deslizar = (id: 'sim-bajo' | 'sim-alto', valor: number) => {
    const campo = porTestid(id) as HTMLInputElement;
    campo.value = String(valor);
    campo.dispatchEvent(new Event('input'));
    fixture.detectChanges();
    return campo;
  };
  return { fixture, raiz, porTestid, texto, deslizar };
}

const listo = (datos: EvidenciaProduccion): Fuente<EvidenciaProduccion> => ({ estado: 'listo', datos });

describe('ProduccionComponent — estados', () => {
  it('la zona de descarte solo se registra con un ECharts que admite extensiones (nunca con el doble de pruebas)', () => {
    expect(admiteRegistro({ use: () => undefined, init: () => undefined })).toBe(true);
    expect(admiteRegistro(echartsFalso())).toBe(false);
    expect(admiteRegistro(null)).toBe(false);
    expect(admiteRegistro(() => Promise.resolve({}))).toBe(false);
  });

  it('pendiente: esqueleto; error: el código, sin cifras', () => {
    expect(montar({ estado: 'pendiente' }).porTestid('esqueleto')).not.toBeNull();
    const error = montar({ estado: 'error', codigo: 'MET-RANGO' });
    expect(error.texto('error-produccion')).toContain('MET-RANGO');
    expect(error.porTestid('grafica-triage')).toBeNull();
  });

  it('sin la evaluación continua: aviso y tarjetas de respaldo desde metricas_operacion, con el sesgo declarado', () => {
    const { porTestid, texto } = montar(listo(produccionDesdeOperacion(OPERACION)));
    expect(porTestid('produccion-respaldo')).not.toBeNull();
    expect(texto('aviso-produccion-respaldo')).toContain('metricas_evaluacion_continua');
    expect(texto('prod-respaldo-sospecha')).toContain('F1 80,0 %');
    expect(texto('prod-respaldo-codigo')).toContain('83,3 %');
    expect(texto('produccion-sesgo')).toContain('positivo es cualquier rechazo');
    expect(porTestid('grafica-triage')).toBeNull();
  });

  it('periodo sin reportes del origen: estado vacío honesto que menciona los reportes sin origen', () => {
    const vacia = produccionDesdeContinua({ ...D, universo: { reportes: 0, con_decision: 0, sin_origen: 1 }, triage: [], umbrales: [] });
    const { porTestid, texto } = montar(listo(vacia));
    expect(texto('produccion-vacia')).toContain('1 reporte del periodo aún no tiene score vigente');
    expect(porTestid('prod-universo')).toBeNull();
  });
});

describe('ProduccionComponent — evaluación continua', () => {
  it('pinta tarjetas, histograma con su tabla, intervalos, matriz, etapas, señales, guardrails, costo y placa', () => {
    const { porTestid, texto, raiz } = montar(listo(produccionDesdeContinua(D)));
    expect(porTestid('panel-produccion')?.getAttribute('data-origen')).toBe('real');
    expect(texto('prod-universo')).toContain('18');
    expect(texto('prod-universo')).toContain('11 con decisión humana · 7 sin ella');
    expect(texto('prod-sospecha')).toContain('F1 57,1 %');
    expect(texto('prod-sospecha')).toContain('Precisión 40,0 % (2 de 5; IC 95 %: 11,8–76,9 %) · Recall 100,0 % (2 de 2; IC 95 %: 34,2–100,0 %) · 7 sin verificar');
    expect(texto('triage-auc')).toContain('1,00');
    expect(texto('triage-auc')).toContain('2 rechazos por manipulación frente a 7 legítimos');
    expect(texto('prod-codigo')).toContain('Exacta: 80,0 % (4 de 5; IC 95 %: 37,6–96,4 %)');
    expect(texto('prod-codigo')).toContain('top-k): 83,3 % (5 de 6; IC 95 %: 43,6–97,0 %)');
    expect(porTestid('prod-codigo')?.querySelector('[data-testid="prod-n-pequeno"]')).not.toBeNull();
    expect(texto('prod-latencia')).toContain('17,9 s');
    expect(raiz.querySelectorAll('[data-testid="prod-n-pequeno"]').length).toBeGreaterThan(0);
    expect(texto('prod-sin-origen')).toContain('2 reportes del periodo aún no tienen score vigente');
    expect(texto('produccion-sesgo')).toContain('rechazo por sospecha de manipulación');
    expect(texto('prod-umbrales')).toContain('perfil-2026-09-v11: bajo 40 y alto 70');
    for (const id of ['grafica-triage', 'tabla-triage', 'intervalos-sospecha', 'simulador-umbrales', 'matriz-codigos', 'tabla-codigo-fuentes', 'intervalos-etapas', 'tabla-etapas', 'tabla-senales', 'prod-guardrails', 'prod-costo', 'prod-placa']) {
      expect(porTestid(id), id).not.toBeNull();
    }
    expect(porTestid('tabla-triage-csv')).not.toBeNull();
    // Las tablas con desplazamiento horizontal son regiones con nombre y enfocables (scrollable-region-focusable).
    for (const id of ['tabla-senales', 'tabla-guardrails', 'tabla-costo']) {
      const region = porTestid(id)!;
      expect([region.getAttribute('role'), region.getAttribute('tabindex')], id).toEqual(['region', '0']);
      expect(region.getAttribute('aria-label'), id).toBe(region.querySelector('caption')?.textContent?.trim());
    }
    expect(porTestid('matriz-codigos-C.02-C.02')?.classList.contains('diagonal')).toBe(true);
    expect(texto('intervalos-etapas-recaptura')).toContain('p50 820 ms · p95 1,5 s');
    expect(texto('tabla-senales')).toContain('exif_consistente');
    expect(texto('prod-costo')).toContain('Total registrado: US$ 0,0780');
    expect(texto('prod-costo')).toContain('Sin costo registrado');
    expect(texto('prod-placa-obtenidas')).toBe('81,3 % (13 de 16; IC 95 %: 57,0–93,4 %) n pequeño');
    expect(porTestid('prod-placa-obtenidas')?.querySelector('[data-testid="prod-n-pequeno"]')).not.toBeNull();
    expect(porTestid('prod-placa-objetivo')?.querySelector('[data-testid="prod-n-pequeno"]')).toBeNull();
    expect(raiz.querySelectorAll('[data-testid="aviso-simulado"]')).toHaveLength(0);
    // Ninguna placa en el DOM (texto por nodo: «Consulta RUNT» y el orden «11» van en celdas distintas).
    const nodos: string[] = [];
    const recorrido = document.createTreeWalker(raiz, NodeFilter.SHOW_TEXT);
    while (recorrido.nextNode()) nodos.push(recorrido.currentNode.textContent ?? '');
    expect(nodos.filter((t) => /[A-Z]{3}[0-9]{2}[0-9A-Z]/.test(t))).toEqual([]);
  });

  it('simulado: sufijo e insignia en cada tarjeta y bloque; nada queda marcado como real', () => {
    const simulada = produccionDesdeContinua({ ...D, origen: 'simulado' });
    const { raiz, porTestid } = montar(listo(simulada), 'simulado');
    expect(porTestid('panel-produccion')?.getAttribute('data-origen')).toBe('simulado');
    expect(raiz.querySelectorAll('[data-origen="real"]')).toHaveLength(0);
    // 5 tarjetas + histograma, sospecha, simulador, código, etapas, señales, guardrails, costo y placa.
    expect(raiz.querySelectorAll('[data-testid="aviso-simulado"]')).toHaveLength(14);
    expect(porTestid('grafica-triage')?.querySelector('figcaption')?.textContent).toContain('(simulado)');
    expect(porTestid('simulador-umbrales')?.querySelector('h3')?.textContent).toContain('(simulado)');
  });

  it('sin decisiones ni pares: sospecha, AUC y código no calculables, sin ceros de relleno', () => {
    const sinDecisiones = produccionDesdeContinua({
      ...D,
      triage: [{ score: 20, banda: 'descartar', resultado: 'descartado_ia', motivo: null, n: 3 }],
      clasificacion: { aprobaciones: 0, pares: [] },
      total: { corridas: 0, p50_ms: null, p95_ms: null },
      costo: { corridas: 0, componentes: [] },
    });
    const { texto } = montar(listo(sinDecisiones));
    expect(texto('prod-sospecha')).toContain('No calculable');
    expect(texto('triage-auc')).toContain('No calculable');
    expect(texto('prod-codigo')).toContain('Sin aprobaciones con código confirmado');
    expect(texto('prod-latencia')).toContain('Sin medición');
    expect(texto('intervalos-sospecha')).toContain('No calculable (n = 0)');
    expect(texto('matriz-codigos')).toContain('Sin aprobaciones con código confirmado');
    expect(texto('prod-costo')).toContain('Sin costo registrado · 0 corridas de análisis');
  });
});

describe('ProduccionComponent — simulador de umbrales (EV-07)', () => {
  const ESCENARIO = produccionDesdeContinua({
    ...D,
    triage: [
      { score: 45, banda: 'revisar', resultado: 'aprobado', motivo: null, n: 1 },
      { score: 48, banda: 'revisar', resultado: 'rechazado', motivo: 'fraude_sospechado', n: 1 },
      { score: 30, banda: 'descartar', resultado: 'descartado_ia', motivo: null, n: 2 },
      { score: 80, banda: 'aceptar', resultado: 'aprobado', motivo: null, n: 1 },
    ],
  });

  it('el resultado visible no es región viva; sim-anuncio lo resume al lector solo cuando el deslizador se queda quieto (A-16)', () => {
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
    try {
      const { fixture, porTestid, texto, deslizar } = montar(listo(ESCENARIO));
      expect(porTestid('sim-resultado')?.getAttribute('role')).toBeNull();
      expect(porTestid('sim-resultado')?.getAttribute('aria-live')).toBeNull();
      expect(porTestid('sim-anuncio')?.getAttribute('role')).toBe('status');
      expect(texto('sim-anuncio')).toBe('');
      deslizar('sim-bajo', 45);
      vi.advanceTimersByTime(ESPERA_ANUNCIO_MS - 100);
      deslizar('sim-bajo', 50);
      vi.advanceTimersByTime(ESPERA_ANUNCIO_MS - 100);
      fixture.detectChanges();
      // Cada paso reinicia la espera: todavía no se anuncia nada.
      expect(texto('sim-anuncio')).toBe('');
      vi.advanceTimersByTime(100);
      fixture.detectChanges();
      expect(texto('sim-anuncio')).toBe(
        'Con bajo 50 y alto 70: 1 de 2 aprobaciones se habrían descartado, 1 de 1 rechazos no llegarían a una persona y la carga humana sería de 1 reportes (vigente 3).',
      );
      (porTestid('sim-restablecer') as HTMLButtonElement).click();
      fixture.detectChanges();
      vi.advanceTimersByTime(ESPERA_ANUNCIO_MS);
      fixture.detectChanges();
      expect(texto('sim-anuncio')).toContain('Con bajo 40 y alto 70');
      deslizar('sim-alto', 80);
      fixture.destroy();
      expect(vi.getTimerCount()).toBe(0);
    } finally {
      vi.useRealTimers();
    }
  });

  it('empieza en los umbrales vigentes; con el bajo en 50 pierde 1 aprobación y ahorra 1 rechazo; el alto solo cambia la nota', () => {
    const { texto, deslizar, porTestid } = montar(listo(ESCENARIO));
    expect((porTestid('sim-bajo') as HTMLInputElement).value).toBe('40');
    expect((porTestid('sim-alto') as HTMLInputElement).value).toBe('70');
    expect((porTestid('sim-restablecer') as HTMLButtonElement).disabled).toBe(true);
    expect(texto('sim-aprobaciones-perdidas')).toBe('0');
    expect(texto('sim-carga')).toBe('3');

    deslizar('sim-bajo', 50);
    expect(texto('sim-aprobaciones-perdidas')).toBe('1');
    expect(texto('sim-trabajo-ahorrado')).toBe('1');
    expect(texto('sim-carga')).toBe('1');
    expect(texto('sim-resultado')).toContain('vigente 3 (−2)');
    expect(texto('sim-sin-verificar')).toBe('0');
    expect(porTestid('grafica-triage')?.getAttribute('data-testid')).toBe('grafica-triage');

    const antes = ['sim-aprobaciones-perdidas', 'sim-trabajo-ahorrado', 'sim-carga', 'sim-sin-verificar'].map(texto);
    const notaAntes = texto('sim-nota-alto');
    deslizar('sim-alto', 90);
    expect(['sim-aprobaciones-perdidas', 'sim-trabajo-ahorrado', 'sim-carga', 'sim-sin-verificar'].map(texto)).toEqual(antes);
    expect(texto('sim-nota-alto')).not.toBe(notaAntes);
    expect(texto('sim-nota-alto')).toContain('Con alto 90, 1 reporte cambiaría de etiqueta');
  });

  it('bajar el bajo pasa descartes a revisión; el bajo nunca alcanza al alto; restablecer vuelve a los vigentes', () => {
    const { texto, deslizar, porTestid, fixture } = montar(listo(ESCENARIO));
    deslizar('sim-bajo', 25);
    expect(texto('sim-sin-verificar')).toBe('2');
    expect(texto('sim-carga')).toBe('5');
    const bajo = deslizar('sim-bajo', 95);
    expect(bajo.value).toBe('69');
    expect(porTestid('sim-bajo')?.nextElementSibling?.textContent?.trim()).toBe('69');
    const restablecer = porTestid('sim-restablecer') as HTMLButtonElement;
    expect(restablecer.disabled).toBe(false);
    restablecer.click();
    fixture.detectChanges();
    expect((porTestid('sim-bajo') as HTMLInputElement).value).toBe('40');
    expect(texto('sim-carga')).toBe('3');
    expect(restablecer.disabled).toBe(true);
  });

  it('umbrales del perfil no enteros: lo explica y parte de los redondeados', () => {
    const noEnteros = produccionDesdeContinua({ ...D, umbrales: [{ ...D.umbrales[0]!, umbral_bajo: 40.5, umbral_alto: 70 }] });
    const { texto, porTestid } = montar(listo(noEnteros));
    expect(texto('sim-no-exactos')).toContain('(40,5 y 70) no son enteros');
    expect((porTestid('sim-bajo') as HTMLInputElement).value).toBe('41');
  });
});

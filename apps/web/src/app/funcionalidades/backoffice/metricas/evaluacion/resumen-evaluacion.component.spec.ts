import { TestBed } from '@angular/core/testing';
import { provideRouter } from '@angular/router';
import type { MetasRetoV1 } from '@contratos/generated/ts/metas_reto.v1';

import { BENCH_PILOTO, BENCH_VACIO, PENDIENTE, entradas, listo, metas } from './evaluacion.fixtures';
import { construirMapa, type EntradasMapa } from './mapa-evidencia.logica';
import { ResumenEvaluacionComponent } from './resumen-evaluacion.component';
import { SOMBRA_COMPLETA } from './sombra.fixtures';

/**
 * EV-03, EV-04, EV-05, EV-15, EV-16 — Resumen: KPI con su fuente, metas incompletas (enlace solo para el administrador),
 * sesgo de verificación, reportes sin origen y el mapa de evidencia con `data-estado`, chips y simulado etiquetado.
 */

interface Opciones {
  readonly esAdmin?: boolean;
  readonly metasListas?: boolean;
  readonly sinOrigen?: number;
}

function montar(e: EntradasMapa, opciones: Opciones = {}) {
  TestBed.resetTestingModule();
  TestBed.configureTestingModule({ providers: [provideRouter([])] });
  const fixture = TestBed.createComponent(ResumenEvaluacionComponent);
  fixture.componentRef.setInput('mapa', construirMapa(e));
  fixture.componentRef.setInput('sombra', e.sombra);
  fixture.componentRef.setInput('origen', e.origen);
  fixture.componentRef.setInput('esAdmin', opciones.esAdmin ?? false);
  fixture.componentRef.setInput('metasListas', opciones.metasListas ?? true);
  fixture.componentRef.setInput('sinOrigen', opciones.sinOrigen ?? 0);
  fixture.detectChanges();
  const raiz = fixture.nativeElement as HTMLElement;
  const porTestid = (id: string, dentro: ParentNode = raiz) => dentro.querySelector<HTMLElement>(`[data-testid="${id}"]`);
  return { raiz, porTestid };
}

describe('ResumenEvaluacionComponent', () => {
  it('con los datos del piloto real el Resumen no queda vacío: KPI, avisos y mapa con evidencia de sombra y en vivo', () => {
    const { raiz, porTestid } = montar(entradas({ benchmark: listo(BENCH_PILOTO) }), { sinOrigen: 2 });
    const kpis = porTestid('kpis-evaluacion')!;
    expect([...kpis.children].map((k) => k.getAttribute('data-testid'))).toEqual(['kpi-integridad', 'kpi-sospecha', 'kpi-codigo', 'kpi-latencia', 'kpi-evidencia', 'kpi-sombra']);
    expect(porTestid('kpi-integridad')?.textContent).toContain('100,0 %');
    expect(porTestid('kpi-integridad')?.textContent).toContain('Base en vivo');
    expect(porTestid('meta-cumple', porTestid('kpi-integridad')!)).not.toBeNull();
    expect(porTestid('chip-n-pequeno', porTestid('kpi-integridad')!)).not.toBeNull();
    expect(porTestid('kpi-sombra')?.textContent).toContain('3 de 3');
    expect(porTestid('chip-sombra', porTestid('kpi-sombra')!)).not.toBeNull();

    expect(porTestid('aviso-metas-incompletas')?.textContent).toContain('Solo 1 de 11');
    expect(porTestid('enlace-publicar-metas')).toBeNull();
    expect(porTestid('aviso-sesgo-verificacion')?.textContent).toContain('falsos negativos');
    expect(porTestid('ev-sin-origen')?.textContent).toContain('2 reportes');

    const recaptura = porTestid('evidencia-fraude-recaptura-benchmark')!;
    expect(recaptura.getAttribute('data-estado')).toBe('medido');
    expect(recaptura.textContent).toContain('3 de 4');
    expect(recaptura.textContent).toContain('IC 95 %');
    expect(porTestid('chip-sombra', recaptura)).not.toBeNull();
    expect(porTestid('evidencia-fraude-duplicada-benchmark')?.getAttribute('data-estado')).toBe('sin_medicion');
    expect(porTestid('evidencia-ocr-produccion')?.getAttribute('data-estado')).toBe('no_aplica');
    expect(porTestid('evidencia-integridad-vivo')?.textContent).toContain('12 de 12');
    expect(porTestid('evidencia-integridad-meta')?.textContent).toContain('Meta ≥ 100,0 %');
    expect(porTestid('chip-no-oficial', porTestid('evidencia-fraude-ia_generada-benchmark')!)).not.toBeNull();
    expect(raiz.querySelectorAll('[role="table"] [role="row"]')).toHaveLength(13);
    expect(raiz.querySelectorAll('[role="columnheader"]')).toHaveLength(5);
    expect(raiz.querySelectorAll('[role="rowheader"]')).toHaveLength(12);
    expect(porTestid('aviso-simulado')).toBeNull();
  });

  it('el administrador ve el enlace para publicar metas; con metas completas o sin leer no hay aviso', () => {
    expect(montar(entradas(), { esAdmin: true }).porTestid('enlace-publicar-metas')?.getAttribute('href')).toBe('/backoffice/admin/configuraciones');
    expect(montar(entradas(), { metasListas: false }).porTestid('aviso-metas-incompletas')).toBeNull();
    const total = (familia: string, metrica: string, objetivo: number) => ({ familia, metrica, dimension_tipo: 'total', dimension_valor: 'total', objetivo, sentido: 'mayor_mejor', fuente: null });
    const todas = metas([
      ...['recaptura', 'editada', 'ia_generada', 'duplicada'].map((c) => ({ ...total('fraude', 'f1', 0.8), dimension_tipo: 'categoria', dimension_valor: c })),
      total('clasificacion', 'accuracy', 0.8),
      total('ocr', 'exactitud', 0.8),
      total('latencia', 'p50_ms', 3000),
      total('latencia', 'p95_ms', 5000),
      total('integridad', 'tasa_integridad', 1),
      total('guardrails', 'tasa_desviacion', 0.1),
      total('cobertura', 'tasa_real', 1),
    ] as unknown as MetasRetoV1['metas']);
    const completo = montar(entradas({ metas: listo(todas) }), { sinOrigen: 1 });
    expect(completo.porTestid('aviso-metas-incompletas')).toBeNull();
    expect(completo.porTestid('ev-sin-origen')?.textContent).toContain('1 reporte del periodo');
  });

  it('con simulado: sufijo, insignia en cada KPI, chip en las celdas y ningún data-origen real', () => {
    const { raiz, porTestid } = montar(entradas({ origen: 'simulado' }));
    expect(raiz.querySelector('.titulo')?.textContent).toContain('(simulado)');
    const tarjetas = [...porTestid('kpis-evaluacion')!.querySelectorAll('qx-tarjeta-kpi')];
    expect(tarjetas).toHaveLength(6);
    for (const t of tarjetas) expect(porTestid('aviso-simulado', t)).not.toBeNull();
    expect(porTestid('aviso-simulado', porTestid('evidencia-codigo-benchmark')!)).not.toBeNull();
    expect(porTestid('evidencia-integridad-vivo')?.getAttribute('data-estado')).toBe('no_aplica');
    expect(porTestid('mapa-evidencia')?.getAttribute('data-origen')).toBe('simulado');
    expect(raiz.querySelectorAll('[data-origen="real"]')).toHaveLength(0);
  });

  it('mientras las fuentes cargan, los KPI y las celdas pintan su esqueleto', () => {
    const { raiz, porTestid } = montar(
      { origen: 'real', benchmark: PENDIENTE, sombra: PENDIENTE, produccion: PENDIENTE, vivo: PENDIENTE, metas: PENDIENTE },
      { metasListas: false },
    );
    expect(porTestid('kpi-integridad')?.getAttribute('data-estado')).toBe('pendiente');
    expect(porTestid('evidencia-codigo-benchmark')?.getAttribute('data-estado')).toBe('pendiente');
    expect(raiz.querySelectorAll('[data-testid="esqueleto"]').length).toBeGreaterThan(6);
    expect(montar(entradas({ benchmark: listo(BENCH_VACIO), sombra: listo(SOMBRA_COMPLETA) })).porTestid('kpi-codigo')?.textContent).toContain('83,3 %');
  });
});

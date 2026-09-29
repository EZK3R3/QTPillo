import { TestBed } from '@angular/core/testing';
import { provideEchartsCore } from 'ngx-echarts';
import { vi } from 'vitest';

import type { Fuente } from './mapa-evidencia.logica';
import { SombraComponent } from './sombra.component';
import { SOMBRA_COMPLETA, SOMBRA_VACIA } from './sombra.fixtures';
import type { SombraCargada } from './sombra.logica';

/**
 * EV-12 — Detectores en sombra: insignias «En sombra: no decide» y «No oficial» con causas, curva de recaptura con
 * selector de corte y matriz 2×2 del corte elegido, candidatos con intervalos (nunca «el mejor»), matriz categoría ×
 * resultado, localización de splicing y excluidos; simulado etiquetado; vacío, error y carga. ECharts falso.
 */

function echartsFalso() {
  const instancia = { setOption: vi.fn(), resize: vi.fn(), dispose: vi.fn(), isDisposed: () => false, on: vi.fn(), off: vi.fn(), showLoading: vi.fn(), hideLoading: vi.fn() };
  return { init: vi.fn(() => instancia) };
}

function montar(fuente: Fuente<SombraCargada>, origen: 'real' | 'simulado' = 'real') {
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
  const fixture = TestBed.createComponent(SombraComponent);
  fixture.componentRef.setInput('fuente', fuente);
  fixture.componentRef.setInput('origen', origen);
  fixture.detectChanges();
  const raiz = fixture.nativeElement as HTMLElement;
  const porTestid = (id: string, dentro: ParentNode = raiz) => dentro.querySelector<HTMLElement>(`[data-testid="${id}"]`);
  return { fixture, raiz, porTestid };
}

describe('SombraComponent', () => {
  it('los tres detectores con su insignia de sombra; «No oficial» y sus causas solo donde el bloque lo declara', () => {
    const { porTestid } = montar({ estado: 'listo', datos: SOMBRA_COMPLETA });
    expect(porTestid('panel-sombra')?.getAttribute('data-origen')).toBe('real');
    for (const d of ['recaptura', 'ia_generada', 'splicing']) {
      const seccion = porTestid(`sombra-${d}`)!;
      expect(seccion).not.toBeNull();
      expect(porTestid('insignia-sombra', seccion)?.textContent).toContain('En sombra: no decide');
    }
    const ia = porTestid('sombra-ia_generada')!;
    expect(porTestid('insignia-no-oficial', ia)).not.toBeNull();
    expect(ia.textContent).toContain('el origen de los datos no es real; causa nueva');
    expect(porTestid('insignia-no-oficial', porTestid('sombra-recaptura')!)).toBeNull();
    expect(porTestid('aviso-simulado')).toBeNull();
  });

  it('recaptura: curva, selector con el corte declarado y la matriz 2×2 del corte elegido', () => {
    const { fixture, porTestid } = montar({ estado: 'listo', datos: SOMBRA_COMPLETA });
    expect(porTestid('grafica-curva-recaptura')?.querySelector('figcaption')?.textContent).toContain('Curva de operación por corte');
    expect(porTestid('tabla-curva-recaptura-alternar')).not.toBeNull();
    const selector = porTestid('selector-corte') as HTMLSelectElement;
    expect([...selector.options].map((o) => o.textContent?.trim())).toEqual(['0,3', '0,5 (declarado)', '0,7']);
    expect(selector.value).toBe('0.5');
    expect(porTestid('matriz-confusion-recaptura-positivo-positivo')?.textContent?.trim()).toBe('3');
    expect(porTestid('matriz-confusion-recaptura-negativo-negativo')?.textContent?.trim()).toBe('24');
    expect(porTestid('cifras-corte-recaptura')?.textContent).toContain('3 de 4');

    selector.value = '0.7';
    selector.dispatchEvent(new Event('change'));
    fixture.detectChanges();
    expect(porTestid('matriz-confusion-recaptura')?.querySelector('caption')?.textContent).toContain('0,7');
    expect(porTestid('matriz-confusion-recaptura-positivo-positivo')?.textContent?.trim()).toBe('2');
    expect(porTestid('cifras-corte-recaptura')?.textContent).toContain('1 · 1');
    expect(porTestid('segmentos-recaptura')).not.toBeNull();

    selector.value = 'x';
    selector.dispatchEvent(new Event('change'));
    fixture.detectChanges();
    expect(porTestid('matriz-confusion-recaptura-positivo-positivo')?.textContent?.trim()).toBe('2');
  });

  it('candidatos: intervalos por candidato, selector solo con varios, matriz categoría × resultado y tasa marcada', () => {
    const { fixture, porTestid } = montar({ estado: 'listo', datos: SOMBRA_COMPLETA });
    expect(porTestid('intervalos-candidatos-ia-modelo-a')).not.toBeNull();
    expect(porTestid('intervalos-candidatos-ia-modelo-b')).not.toBeNull();
    expect(porTestid('tabla-candidatos-ia-csv')).not.toBeNull();
    const selector = porTestid('selector-candidato-ia') as HTMLSelectElement;
    expect(selector.value).toBe('modelo-a');
    expect(porTestid('matriz-categorias-ia-ia_generada-tp')?.textContent?.trim()).toBe('6');
    selector.value = 'modelo-b';
    selector.dispatchEvent(new Event('change'));
    fixture.detectChanges();
    expect(porTestid('matriz-categorias-ia-ia_generada-tp')?.textContent?.trim()).toBe('8');
    expect(porTestid('intervalos-marcadas-ia')?.querySelector('caption')?.textContent).toContain('modelo-b');

    expect(porTestid('selector-candidato-splicing')).toBeNull();
    expect(porTestid('matriz-categorias-splicing-edicion_sitio-tp')?.textContent?.trim()).toBe('0');
    const localizacion = porTestid('sombra-splicing-localizacion')!;
    expect(porTestid('loc-iou-media', localizacion)?.textContent).toContain('42,0 %');
    expect(porTestid('loc-cobertura', localizacion)?.textContent).toContain('4 de 5');
    expect(porTestid('lista-excluidos')?.querySelectorAll('li')).toHaveLength(2);
    expect(porTestid('lista-excluidos')?.textContent).toContain('turbolens: términos de uso sin verificar');
  });

  it('con simulado: sufijo en los títulos, data-origen e insignia en cada detector y gráfica', () => {
    const { raiz, porTestid } = montar({ estado: 'listo', datos: SOMBRA_COMPLETA }, 'simulado');
    expect(porTestid('sombra-recaptura')?.querySelector('h3')?.textContent).toContain('(simulado)');
    expect(porTestid('aviso-simulado', porTestid('grafica-curva-recaptura')!)).not.toBeNull();
    expect(raiz.querySelectorAll('[data-testid="aviso-simulado"]').length).toBeGreaterThanOrEqual(8);
    expect(raiz.querySelectorAll('[data-origen="real"]')).toHaveLength(0);
  });

  it('sin corridas de un detector lo dice; error por detector, error general y carga', () => {
    const vacia = montar({ estado: 'listo', datos: SOMBRA_VACIA });
    expect(vacia.porTestid('sombra-recaptura-vacio')?.textContent).toContain('Ninguna corrida con origen «Real»');
    expect(vacia.porTestid('insignia-sombra')).toBeNull();
    expect(vacia.porTestid('lista-excluidos')).toBeNull();

    const conError = montar({ estado: 'listo', datos: { ...SOMBRA_VACIA, splicing: { estado: 'error', codigo: 'MET-CONTRATO', mensaje: 'x' } } });
    expect(conError.porTestid('sombra-splicing')?.textContent).toContain('MET-CONTRATO');

    expect(montar({ estado: 'error', codigo: 'MET-ROL' }).porTestid('error-sombra')?.textContent).toContain('MET-ROL');
    expect(montar({ estado: 'pendiente' }).porTestid('esqueleto')).not.toBeNull();
  });
});

import { Component, signal } from '@angular/core';
import { TestBed } from '@angular/core/testing';

import { GraficaIntervalosComponent } from './intervalos.component';
import type { EscalaIntervalos, FilaIntervalos, FormatoIntervalos } from './intervalos.logica';

@Component({
  imports: [GraficaIntervalosComponent],
  template: `
    <qx-grafica-intervalos
      caption="Sospecha de la IA frente a la persona"
      [filas]="filas()"
      [escala]="escala()"
      [formato]="formato()"
      [series]="series()"
      [rotuloIntervalo]="rotulo()"
      columnaEtiqueta="Métrica"
      columnaValor="Valor e IC 95 %"
      testid="intervalos-sospecha"
    />
  `,
})
class AnfitrionComponent {
  readonly filas = signal<readonly FilaIntervalos[]>([
    { clave: 'precision', etiqueta: 'Precisión', marcas: [{ serie: 0, punto: 0.8, desde: 0.6, hasta: 0.9 }] },
    { clave: 'recall', etiqueta: 'Recall', marcas: [{ serie: 1, punto: 0.5, desde: null, hasta: null }], texto: '1 de 2' },
    { clave: 'otros', etiqueta: 'Otros', marcas: [{ serie: 'contexto', punto: 0.3, desde: 0.2, hasta: 0.4, hueco: true }] },
  ]);
  readonly escala = signal<EscalaIntervalos>('lineal');
  readonly formato = signal<FormatoIntervalos>('porcentaje');
  readonly series = signal<readonly string[]>(['Precisión', 'Recall']);
  readonly rotulo = signal<string | null>('IC 95 %');
}

describe('qx-grafica-intervalos (GR-05)', () => {
  function montar() {
    TestBed.configureTestingModule({ imports: [AnfitrionComponent] });
    const fixture = TestBed.createComponent(AnfitrionComponent);
    fixture.detectChanges();
    const raiz: HTMLElement = fixture.nativeElement;
    return { fixture, raiz, figura: raiz.querySelector<HTMLElement>('[data-testid="intervalos-sospecha"]')! };
  }

  it('es una tabla con caption, cabeceras de fila y la columna de cifras; la pista es decorativa', () => {
    const { figura } = montar();
    expect(figura.tagName).toBe('FIGURE');
    expect(figura.getAttribute('data-escala')).toBe('lineal');
    const tabla = figura.querySelector('table')!;
    expect(tabla.querySelector('caption')?.textContent?.trim()).toBe('Sospecha de la IA frente a la persona');
    expect(Array.from(tabla.querySelectorAll('tbody th[scope="row"]')).map((th) => th.textContent?.trim())).toEqual(['Precisión', 'Recall', 'Otros']);
    expect(Array.from(tabla.querySelectorAll('tbody td.num')).map((td) => td.textContent?.trim())).toEqual([
      '80,0 % (IC 95 %: 60,0 %–90,0 %)',
      '1 de 2',
      '30,0 % (IC 95 %: 20,0 %–40,0 %)',
    ]);
    // A-04: la columna de la pista es decorativa en la cabecera y en el cuerpo: el lector recorre dos columnas que cuadran.
    for (const pista of Array.from(tabla.querySelectorAll('td.pista, th.pista'))) expect(pista.getAttribute('aria-hidden')).toBe('true');
    expect(tabla.querySelectorAll('thead th:not([aria-hidden])')).toHaveLength(2);
    expect(tabla.querySelector('tbody tr')!.querySelectorAll('th, td:not([aria-hidden])')).toHaveLength(2);
    // Región desplazable con nombre y enfocable (scrollable-region-focusable).
    const region = figura.querySelector('.envoltura')!;
    expect(region.getAttribute('role')).toBe('region');
    expect(region.getAttribute('tabindex')).toBe('0');
    expect(region.getAttribute('aria-label')).toBe('Sospecha de la IA frente a la persona');
    expect(figura.querySelector('[data-testid="intervalos-sospecha-recall"]')).not.toBeNull();
  });

  it('dibuja punto e intervalo en su posición con el color de su serie (y el contexto en gris)', () => {
    const { figura } = montar();
    const precision = figura.querySelector('[data-testid="intervalos-sospecha-precision"]')!;
    const punto = precision.querySelector<HTMLElement>('.punto')!;
    const ic = precision.querySelector<HTMLElement>('.ic')!;
    expect(punto.getAttribute('data-serie')).toBe('0');
    expect(punto.style.left).toBe('80%');
    expect(ic.style.left).toBe('60%');
    expect(parseFloat(ic.style.width)).toBeCloseTo(30, 6);
    const recall = figura.querySelector('[data-testid="intervalos-sospecha-recall"]')!;
    expect(recall.querySelector('.ic')).toBeNull();
    expect(recall.querySelector('.punto')?.getAttribute('data-serie')).toBe('1');
    const otros = figura.querySelector('[data-testid="intervalos-sospecha-otros"] .punto')!;
    expect(otros.getAttribute('data-serie')).toBe('c');
    expect(otros.classList.contains('hueco')).toBe(true);
    // Cinco marcas de eje en la cabecera y su rejilla en cada fila.
    expect(Array.from(figura.querySelectorAll('thead .marca')).map((m) => m.textContent?.trim())).toEqual(['0,0 %', '25,0 %', '50,0 %', '75,0 %', '100,0 %']);
    expect(precision.querySelectorAll('.rejilla')).toHaveLength(5);
  });

  it('leyenda solo con dos series o más', () => {
    const { fixture, figura } = montar();
    expect(Array.from(figura.querySelectorAll('.leyenda li')).map((li) => li.textContent?.trim())).toEqual(['Precisión', 'Recall']);
    fixture.componentInstance.series.set(['Precisión']);
    fixture.detectChanges();
    expect(figura.querySelector('.leyenda')).toBeNull();
  });

  it('escala logarítmica de latencias con marcas en ms, s y min; sin filas dice «Sin datos»', () => {
    const { fixture, figura } = montar();
    fixture.componentInstance.escala.set('log');
    fixture.componentInstance.formato.set('ms');
    fixture.componentInstance.rotulo.set(null);
    fixture.componentInstance.filas.set([
      { clave: 'vlm', etiqueta: 'VLM', marcas: [{ serie: 0, punto: 1200, desde: 1200, hasta: 9000 }, { serie: 0, punto: 9000, hueco: true }] },
    ]);
    fixture.detectChanges();
    expect(figura.getAttribute('data-escala')).toBe('log');
    expect(figura.querySelector('caption')?.textContent?.trim()).toBe('Sospecha de la IA frente a la persona (escala logarítmica)');
    expect(figura.querySelector('.envoltura')?.getAttribute('aria-label')).toBe('Sospecha de la IA frente a la persona (escala logarítmica)');
    expect(Array.from(figura.querySelectorAll('thead .marca')).map((m) => m.textContent?.trim())).toEqual(['1 s', '10 s']);
    expect(figura.querySelector('td.num')?.textContent?.trim()).toBe('1,2 s · 9 s');
    fixture.componentInstance.filas.set([]);
    fixture.detectChanges();
    expect(figura.querySelector('td.vacio')?.textContent?.trim()).toBe('Sin datos');
  });
});

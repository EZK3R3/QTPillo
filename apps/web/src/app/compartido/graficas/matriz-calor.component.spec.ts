import { Component, signal } from '@angular/core';
import { TestBed } from '@angular/core/testing';

import { MatrizCalorComponent } from './matriz-calor.component';
import type { EjeMatriz, ValorMatriz } from './matriz-calor.logica';

@Component({
  imports: [MatrizCalorComponent],
  template: `
    <qx-matriz-calor
      caption="Código propuesto por la IA frente al confirmado"
      [filas]="filas()"
      [columnas]="columnas"
      [valores]="valores()"
      esquina="Propuesto / Confirmado"
      [resaltarDiagonal]="true"
      testid="matriz-codigos"
    />
  `,
})
class AnfitrionComponent {
  readonly filas = signal<readonly EjeMatriz[]>([
    { clave: 'C.02', etiqueta: 'C.02' },
    { clave: 'C.14', etiqueta: 'C.14' },
  ]);
  readonly columnas: readonly EjeMatriz[] = [
    { clave: 'C.02', etiqueta: 'C.02' },
    { clave: 'C.14', etiqueta: 'C.14' },
  ];
  readonly valores = signal<readonly (readonly ValorMatriz[])[]>([
    [9, 1],
    [0, 'suprimido'],
  ]);
}

describe('qx-matriz-calor (GR-06)', () => {
  function montar() {
    TestBed.configureTestingModule({ imports: [AnfitrionComponent] });
    const fixture = TestBed.createComponent(AnfitrionComponent);
    fixture.detectChanges();
    const raiz: HTMLElement = fixture.nativeElement;
    return { fixture, raiz, figura: raiz.querySelector<HTMLElement>('[data-testid="matriz-codigos"]')! };
  }

  it('es una tabla con caption, esquina, cabeceras de columna y de fila, y la cifra de cada celda sobre su pastilla', () => {
    const { figura } = montar();
    const tabla = figura.querySelector('table')!;
    expect(tabla.querySelector('caption')?.textContent?.trim()).toBe('Código propuesto por la IA frente al confirmado');
    expect(tabla.parentElement?.getAttribute('role')).toBe('region');
    expect(tabla.parentElement?.getAttribute('tabindex')).toBe('0');
    expect(tabla.parentElement?.getAttribute('aria-label')).toBe('Código propuesto por la IA frente al confirmado');
    expect(Array.from(tabla.querySelectorAll('thead th')).map((th) => th.textContent?.trim())).toEqual(['Propuesto / Confirmado', 'C.02', 'C.14']);
    expect(Array.from(tabla.querySelectorAll('tbody th[scope="row"]')).map((th) => th.textContent?.trim())).toEqual(['C.02', 'C.14']);
    expect(Array.from(tabla.querySelectorAll('tbody td .cifra')).map((c) => c.textContent?.trim())).toEqual(['9', '1', '0', 'Oculto']);
  });

  it('sombrea por clase, deja el 0 en el neutro, lo oculto con su tipo y marca la diagonal', () => {
    const { figura } = montar();
    const celda = (f: string, c: string) => figura.querySelector<HTMLElement>(`[data-testid="matriz-codigos-${f}-${c}"]`)!;
    expect(celda('C.02', 'C.02').getAttribute('data-paso')).toBe('6');
    expect(celda('C.02', 'C.02').classList.contains('diagonal')).toBe(true);
    expect(celda('C.02', 'C.14').getAttribute('data-paso')).toBe('1');
    expect(celda('C.02', 'C.14').classList.contains('diagonal')).toBe(false);
    expect(celda('C.14', 'C.02').getAttribute('data-tipo')).toBe('cero');
    expect(celda('C.14', 'C.02').hasAttribute('data-paso')).toBe(false);
    expect(celda('C.14', 'C.14').getAttribute('data-tipo')).toBe('suprimida');
  });

  it('la leyenda nombra cada clase, el 0 y lo oculto; sin filas dice «Sin datos» y no hay leyenda', () => {
    const { fixture, figura } = montar();
    expect(Array.from(figura.querySelectorAll('[data-testid="matriz-codigos-leyenda"] li')).map((li) => li.textContent?.trim())).toEqual([
      '1',
      '9',
      '0',
      'Oculto por privacidad',
    ]);
    fixture.componentInstance.filas.set([]);
    fixture.componentInstance.valores.set([]);
    fixture.detectChanges();
    expect(figura.querySelector('td.vacio')?.textContent?.trim()).toBe('Sin datos');
    expect(figura.querySelector('td.vacio')?.getAttribute('colspan')).toBe('3');
    expect(figura.querySelector('[data-testid="matriz-codigos-leyenda"]')).toBeNull();
  });
});

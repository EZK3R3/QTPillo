import { Component, signal } from '@angular/core';
import { TestBed } from '@angular/core/testing';

import { TablaDatosComponent, formatearCelda, type ColumnaTabla, type FilaTabla } from './tabla-datos.component';

@Component({
  imports: [TablaDatosComponent],
  template: `<qx-tabla-datos caption="Fraude por categoría" [columnas]="columnas" [filas]="filas()" testid="tabla-fraude" />`,
})
class AnfitrionComponent {
  readonly columnas: readonly ColumnaTabla[] = [
    { clave: 'categoria', etiqueta: 'Categoría' },
    { clave: 'f1', etiqueta: 'F1', formato: 'porcentaje' },
    { clave: 'n', etiqueta: 'n', formato: 'entero' },
    { clave: 'p95', etiqueta: 'p95', formato: 'ms' },
  ];
  readonly filas = signal<readonly FilaTabla[]>([
    { categoria: 'recaptura', f1: 0.842105, n: 1240, p95: 310 },
    { categoria: 'ia_generada', f1: null, n: 0, p95: undefined },
  ]);
}

describe('formatearCelda', () => {
  it('formatea en es-CO según la columna y muestra «—» cuando no hay valor', () => {
    expect(formatearCelda(0.833, 'porcentaje')).toBe('83,3 %');
    expect(formatearCelda(1240, 'entero')).toBe('1.240');
    expect(formatearCelda(1240, 'ms')).toBe('1.240 ms');
    expect(formatearCelda('C.02')).toBe('C.02');
    expect(formatearCelda(7)).toBe('7');
    expect(formatearCelda(null, 'porcentaje')).toBe('—');
    expect(formatearCelda(undefined, 'entero')).toBe('—');
    expect(formatearCelda('', 'texto')).toBe('—');
    expect(formatearCelda(Number.NaN, 'porcentaje')).toBe('—');
  });

  it('porcentaje_100 muestra tal cual el porcentaje 0..100 que entrega la base (100, no 1): «100,0 %», nunca «10.000,0 %»', () => {
    expect(formatearCelda(100, 'porcentaje_100')).toBe('100,0 %');
    expect(formatearCelda(66.67, 'porcentaje_100')).toBe('66,7 %');
    expect(formatearCelda(0, 'porcentaje_100')).toBe('0,0 %');
    expect(formatearCelda('33.33', 'porcentaje_100')).toBe('33,3 %');
    expect(formatearCelda('n/d', 'porcentaje_100')).toBe('n/d');
    expect(formatearCelda(Number.POSITIVE_INFINITY, 'porcentaje_100')).toBe('—');
    expect(formatearCelda(null, 'porcentaje_100')).toBe('—');
  });
});

describe('qx-tabla-datos', () => {
  function montar() {
    TestBed.configureTestingModule({ imports: [AnfitrionComponent] });
    const fixture = TestBed.createComponent(AnfitrionComponent);
    fixture.detectChanges();
    const raiz: HTMLElement = fixture.nativeElement;
    return { fixture, raiz, boton: raiz.querySelector<HTMLButtonElement>('[data-testid="tabla-fraude-alternar"]')! };
  }

  it('arranca plegada con «Ver como tabla» y aria-expanded=false', () => {
    const { raiz, boton } = montar();
    expect(raiz.querySelector('[data-testid="tabla-fraude"]')).not.toBeNull();
    expect(boton.textContent?.trim()).toBe('Ver como tabla');
    expect(boton.getAttribute('aria-expanded')).toBe('false');
    expect(raiz.querySelector('table')).toBeNull();
  });

  it('al abrir muestra caption, cabeceras y celdas formateadas; al cerrar la oculta', async () => {
    const { fixture, raiz, boton } = montar();
    boton.click();
    await fixture.whenStable();
    expect(boton.getAttribute('aria-expanded')).toBe('true');
    expect(boton.textContent?.trim()).toBe('Ocultar tabla');
    const tabla = raiz.querySelector('table')!;
    expect(tabla.querySelector('caption')?.textContent).toBe('Fraude por categoría');
    expect(Array.from(tabla.querySelectorAll('th')).map((th) => th.textContent?.trim())).toEqual(['Categoría', 'F1', 'n', 'p95']);
    const filas = Array.from(tabla.querySelectorAll('tbody tr')).map((tr) =>
      Array.from(tr.querySelectorAll('td')).map((td) => td.textContent?.trim()),
    );
    expect(filas).toEqual([
      ['recaptura', '84,2 %', '1.240', '310 ms'],
      ['ia_generada', '—', '0', '—'],
    ]);
    expect(raiz.querySelector('[aria-controls]')?.getAttribute('aria-controls')).toBe(raiz.querySelector('.envoltura')?.id);
    boton.click();
    await fixture.whenStable();
    expect(raiz.querySelector('table')).toBeNull();
  });

  it('sin filas muestra «Sin datos» en vez de ceros', async () => {
    const { fixture, raiz, boton } = montar();
    fixture.componentInstance.filas.set([]);
    boton.click();
    await fixture.whenStable();
    expect(raiz.querySelector('td.vacio')?.textContent?.trim()).toBe('Sin datos');
    expect(raiz.querySelector('td.vacio')?.getAttribute('colspan')).toBe('4');
  });
});

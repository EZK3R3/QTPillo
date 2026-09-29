import { Component, signal } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { vi } from 'vitest';

import { BOM } from '../descargas/csv.logica';
import { DESCARGAR_ARCHIVO } from '../descargas/descargar-archivo';
import { TablaDatosComponent, csvDeTabla, formatearCelda, type ColumnaTabla, type FilaTabla } from './tabla-datos.component';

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
    // La tabla se desplaza en una región con nombre y enfocable con el teclado (scrollable-region-focusable).
    const region = raiz.querySelector('.envoltura')!;
    expect([region.getAttribute('role'), region.getAttribute('tabindex'), region.getAttribute('aria-label')]).toEqual(['region', '0', raiz.querySelector('caption')?.textContent?.trim()]);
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

const CRLF = '\r\n';

@Component({
  imports: [TablaDatosComponent],
  template: `<qx-tabla-datos
    caption="Códigos propuestos y confirmados"
    [columnas]="columnas"
    [filas]="filas"
    [descargable]="true"
    [nombreArchivo]="nombre()"
    [metadatosCsv]="['Origen: real', 'Periodo: 2026-07-01 a 2026-09-28']"
    testid="tabla-codigos"
  />`,
})
class AnfitrionCsvComponent {
  readonly nombre = signal('Matriz de códigos');
  readonly columnas: readonly ColumnaTabla[] = [
    { clave: 'codigo', etiqueta: 'Código' },
    { clave: 'tasa', etiqueta: 'Exactitud', formato: 'porcentaje' },
    { clave: 'pct', etiqueta: 'Real', formato: 'porcentaje_100' },
    { clave: 'p95', etiqueta: 'p95', formato: 'ms' },
    { clave: 'n', etiqueta: 'n', formato: 'entero' },
  ];
  readonly filas: readonly FilaTabla[] = [
    { codigo: '=HYPERLINK("x")', tasa: 0.833, pct: 50, p95: 310, n: 12 },
    { codigo: 'C.14', tasa: null, pct: undefined, p95: 0, n: 0 },
  ];
}

describe('qx-tabla-datos: CSV (GR-07)', () => {
  function montar() {
    const descargar = vi.fn();
    TestBed.configureTestingModule({ imports: [AnfitrionCsvComponent], providers: [{ provide: DESCARGAR_ARCHIVO, useValue: descargar }] });
    const fixture = TestBed.createComponent(AnfitrionCsvComponent);
    fixture.detectChanges();
    const raiz: HTMLElement = fixture.nativeElement;
    return { fixture, raiz, descargar, boton: raiz.querySelector<HTMLButtonElement>('[data-testid="tabla-codigos-csv"]')! };
  }

  it('sin descargable no hay botón de CSV', () => {
    TestBed.configureTestingModule({ imports: [AnfitrionComponent] });
    const fixture = TestBed.createComponent(AnfitrionComponent);
    fixture.detectChanges();
    expect(fixture.nativeElement.querySelector('[data-testid="tabla-fraude-csv"]')).toBeNull();
  });

  it('«Descargar CSV» entrega BOM, metadatos, cabecera con unidades y valores sin formatear, con la fórmula neutralizada', () => {
    const { boton, descargar } = montar();
    expect(boton.textContent?.trim()).toBe('Descargar CSV');
    expect(boton.getAttribute('aria-label')).toBe('Descargar CSV: Códigos propuestos y confirmados');
    boton.click();
    expect(descargar).toHaveBeenCalledTimes(1);
    const [nombre, contenido, tipo] = descargar.mock.calls[0] as [string, string, string];
    expect(nombre).toBe('matriz-de-codigos.csv');
    expect(tipo).toBe('text/csv;charset=utf-8');
    expect(contenido.startsWith(BOM)).toBe(true);
    const lineas = contenido.slice(1).trimEnd().split(CRLF);
    expect(lineas.slice(0, 3)).toEqual(['# Códigos propuestos y confirmados', '# Origen: real', '# Periodo: 2026-07-01 a 2026-09-28']);
    expect(lineas[3]).toMatch(/^# Generado: \d{4}-\d{2}-\d{2}T/);
    expect(lineas.slice(4)).toEqual([
      'Código,Exactitud (0-1),Real (%),p95 (ms),n',
      `"'=HYPERLINK(""x"")",0.833,50,310,12`,
      'C.14,,,0,0',
    ]);
  });

  it('sin nombre de archivo usa el título de la tabla', () => {
    const { fixture, boton, descargar } = montar();
    fixture.componentInstance.nombre.set('');
    fixture.detectChanges();
    boton.click();
    expect(descargar.mock.calls[0]![0]).toBe('codigos-propuestos-y-confirmados.csv');
  });

  it('csvDeTabla sin metadatos propios deja el título y la hora de generación', () => {
    const csv = csvDeTabla('T', [{ clave: 'a', etiqueta: 'A' }], [{ a: '@x' }], [], new Date(0));
    expect(csv).toBe(`${BOM}${['# T', '# Generado: 1970-01-01T00:00:00.000Z', 'A', "'@x"].join(CRLF)}${CRLF}`);
  });
});

import { Component, signal } from '@angular/core';
import { TestBed } from '@angular/core/testing';

import { ATAJOS_PERIODO, FiltrosMetricasComponent, type FiltrosMetricas, type NotasFiltros } from './filtros-metricas.component';

const HOY = '2026-09-29';

@Component({
  imports: [FiltrosMetricasComponent],
  template: `
    <qx-filtros-metricas
      [valor]="valor()"
      prefijo="ev"
      [hoy]="hoy"
      [mostrarCiudad]="conCiudad()"
      [ciudades]="ciudades"
      [notas]="notas()"
      (cambio)="cambios.push($event)"
    />
  `,
})
class AnfitrionComponent {
  readonly hoy = HOY;
  readonly valor = signal<FiltrosMetricas>({ origen: 'real', desde: '2026-07-02', hasta: HOY, ciudad: null });
  readonly conCiudad = signal(true);
  readonly notas = signal<NotasFiltros>({ periodo: 'Afecta a Producción', origen: 'Afecta a todo', ciudad: 'Afecta a Producción' });
  readonly ciudades = [
    { codigoDane: '05001', nombre: 'Medellín' },
    { codigoDane: '11001', nombre: 'Bogotá' },
  ];
  readonly cambios: Partial<FiltrosMetricas>[] = [];
}

describe('qx-filtros-metricas (EV-02)', () => {
  function montar() {
    TestBed.configureTestingModule({ imports: [AnfitrionComponent] });
    const fixture = TestBed.createComponent(AnfitrionComponent);
    fixture.detectChanges();
    const raiz: HTMLElement = fixture.nativeElement;
    const porTestid = <T extends HTMLElement>(id: string) => raiz.querySelector<T>(`[data-testid="${id}"]`)!;
    return { fixture, raiz, porTestid, anfitrion: fixture.componentInstance };
  }

  function cambiar(elemento: HTMLInputElement | HTMLSelectElement, valor: string): void {
    elemento.value = valor;
    elemento.dispatchEvent(new Event('change'));
  }

  it('los atajos van primero, como chips con aria-pressed; 90 días está activo con el rango por defecto', () => {
    const { raiz, porTestid } = montar();
    expect(ATAJOS_PERIODO).toEqual([7, 30, 90, 365]);
    const chips = Array.from(raiz.querySelectorAll<HTMLButtonElement>('.chip'));
    expect(chips.map((c) => c.textContent?.trim())).toEqual(['7 días', '30 días', '90 días', '1 año']);
    expect(chips.map((c) => c.getAttribute('aria-pressed'))).toEqual(['false', 'false', 'true', 'false']);
    expect(porTestid('ev-filtros').firstElementChild?.tagName).toBe('FIELDSET');
    expect(porTestid<HTMLInputElement>('ev-desde').value).toBe('2026-07-02');
    expect(porTestid<HTMLInputElement>('ev-hasta').value).toBe(HOY);
  });

  it('un atajo emite los últimos N días de Bogotá hasta hoy, ambos incluidos', () => {
    const { porTestid, anfitrion } = montar();
    porTestid('ev-atajo-7').click();
    porTestid('ev-atajo-365').click();
    expect(anfitrion.cambios).toEqual([
      { desde: '2026-09-23', hasta: HOY },
      { desde: '2025-09-30', hasta: HOY },
    ]);
  });

  it('unas fechas válidas se emiten; unas invertidas o de más de 366 días se quedan con su mensaje y no salen', async () => {
    const { fixture, porTestid, anfitrion } = montar();
    cambiar(porTestid<HTMLInputElement>('ev-desde'), '2026-09-01');
    expect(anfitrion.cambios).toEqual([{ desde: '2026-09-01', hasta: HOY }]);

    cambiar(porTestid<HTMLInputElement>('ev-hasta'), '2026-08-01');
    await fixture.whenStable();
    expect(anfitrion.cambios).toHaveLength(1);
    expect(porTestid('ev-error-filtro').textContent?.trim()).toBe('La fecha inicial debe ser igual o anterior a la final.');
    expect(porTestid('ev-hasta').getAttribute('aria-invalid')).toBe('true');

    cambiar(porTestid<HTMLInputElement>('ev-desde'), '2024-01-01');
    cambiar(porTestid<HTMLInputElement>('ev-hasta'), HOY);
    await fixture.whenStable();
    expect(porTestid('ev-error-filtro').textContent?.trim()).toBe('El rango puede tener como máximo 366 días.');

    cambiar(porTestid<HTMLInputElement>('ev-desde'), '');
    await fixture.whenStable();
    expect(porTestid('ev-error-filtro').textContent?.trim()).toBe('Escribe las dos fechas completas (día, mes y año).');
    expect(anfitrion.cambios).toHaveLength(1);
  });

  it('origen y ciudad emiten solo cuando cambian; «Todas» es null y un valor ajeno se ignora', () => {
    const { porTestid, anfitrion } = montar();
    const origen = porTestid<HTMLSelectElement>('ev-selector-origen');
    expect(Array.from(origen.options).map((o) => o.textContent?.trim())).toEqual(['Real', 'Simulado']);
    cambiar(origen, 'real');
    cambiar(origen, 'simulado');
    const ciudad = porTestid<HTMLSelectElement>('ev-selector-ciudad');
    expect(Array.from(ciudad.options).map((o) => o.textContent?.trim())).toEqual(['Todas las ciudades', 'Medellín', 'Bogotá']);
    cambiar(ciudad, '');
    cambiar(ciudad, '05001');
    expect(anfitrion.cambios).toEqual([{ origen: 'simulado' }, { ciudad: '05001' }]);
  });

  it('rotula cada filtro con lo que afecta y oculta la ciudad si no se pide', () => {
    const { fixture, raiz, porTestid } = montar();
    expect(Array.from(raiz.querySelectorAll('.nota')).map((n) => n.textContent?.trim())).toEqual([
      'Afecta a Producción',
      'Afecta a todo',
      'Afecta a Producción',
    ]);
    fixture.componentInstance.conCiudad.set(false);
    fixture.componentInstance.notas.set({});
    fixture.detectChanges();
    expect(porTestid('ev-selector-ciudad')).toBeNull();
    expect(raiz.querySelectorAll('.nota')).toHaveLength(0);
  });

  it('un valor nuevo desde el contenedor reemplaza el borrador de las fechas y quita el atajo activo', () => {
    const { fixture, raiz, porTestid } = montar();
    fixture.componentInstance.valor.set({ origen: 'simulado', desde: '2026-01-01', hasta: '2026-01-31', ciudad: '11001' });
    fixture.detectChanges();
    expect(porTestid<HTMLInputElement>('ev-desde').value).toBe('2026-01-01');
    expect(Array.from(raiz.querySelectorAll('.chip')).every((c) => c.getAttribute('aria-pressed') === 'false')).toBe(true);
    expect(porTestid<HTMLSelectElement>('ev-selector-ciudad').value).toBe('11001');
  });
});

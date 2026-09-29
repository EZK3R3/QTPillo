import { Component, signal } from '@angular/core';
import { TestBed } from '@angular/core/testing';

import { TarjetaKpiComponent, testidMetaKpi, type MetaKpi, type OrigenKpi } from './tarjeta-kpi.component';

@Component({
  imports: [TarjetaKpiComponent],
  template: `
    <qx-tarjeta-kpi
      etiqueta="Integridad de la cadena"
      [valor]="valor()"
      [detalle]="detalle()"
      [fuente]="fuente()"
      [meta]="meta()"
      [origen]="origen()"
      [principal]="true"
      testid="kpi-integridad"
    >
      <span class="chip" data-testid="chip-n-pequeno">n pequeño</span>
    </qx-tarjeta-kpi>
  `,
})
class AnfitrionComponent {
  readonly valor = signal('100,0 %');
  readonly detalle = signal('412 de 412 expedientes');
  readonly fuente = signal('Base en vivo');
  readonly meta = signal<MetaKpi | null>({ estado: 'cumple', texto: 'Meta ≥ 100,0 % · Cumple la meta' });
  readonly origen = signal<OrigenKpi | null>('real');
}

describe('qx-tarjeta-kpi (GR-04)', () => {
  function montar() {
    TestBed.configureTestingModule({ imports: [AnfitrionComponent] });
    const fixture = TestBed.createComponent(AnfitrionComponent);
    fixture.detectChanges();
    const raiz: HTMLElement = fixture.nativeElement;
    return { fixture, raiz, host: raiz.querySelector<HTMLElement>('qx-tarjeta-kpi')! };
  }

  it('lleva el data-testid y el origen en el propio elemento y conserva la clase .tarjeta dentro', () => {
    const { host } = montar();
    expect(host.getAttribute('data-testid')).toBe('kpi-integridad');
    expect(host.getAttribute('data-origen')).toBe('real');
    const tarjeta = host.querySelector('.tarjeta')!;
    expect(tarjeta.classList.contains('principal')).toBe(true);
    expect(tarjeta.querySelector('.etiqueta')?.textContent?.trim()).toBe('Integridad de la cadena');
    expect(tarjeta.querySelector('.valor')?.textContent?.trim()).toBe('100,0 %');
    expect(Array.from(tarjeta.querySelectorAll('.pie')).map((p) => p.textContent?.trim())).toEqual(['412 de 412 expedientes', 'Base en vivo']);
    expect(tarjeta.querySelector('[data-testid="chip-n-pequeno"]')).not.toBeNull();
    expect(host.querySelector('[data-testid="aviso-simulado"]')).toBeNull();
  });

  it('el estado de la meta va con ícono y texto, con el data-testid de Evaluación y data-estado', () => {
    const { host } = montar();
    const meta = host.querySelector<HTMLElement>('[data-testid="meta-cumple"]')!;
    expect(meta.getAttribute('data-estado')).toBe('cumple');
    expect(meta.textContent?.trim()).toBe('Meta ≥ 100,0 % · Cumple la meta');
    expect(meta.querySelector('ng-icon')?.getAttribute('aria-hidden')).toBe('true');
  });

  it('con origen simulado muestra la insignia «Simulado»; sin meta ni detalle ni fuente no pinta esas líneas', () => {
    const { fixture, host } = montar();
    fixture.componentInstance.origen.set('simulado');
    fixture.componentInstance.meta.set(null);
    fixture.componentInstance.detalle.set('');
    fixture.componentInstance.fuente.set('');
    fixture.detectChanges();
    expect(host.getAttribute('data-origen')).toBe('simulado');
    expect(host.querySelector('[data-testid="aviso-simulado"]')?.textContent?.trim()).toBe('Simulado');
    expect(host.querySelector('.meta')).toBeNull();
    expect(host.querySelectorAll('.pie')).toHaveLength(0);
    fixture.componentInstance.origen.set(null);
    fixture.detectChanges();
    expect(host.hasAttribute('data-origen')).toBe(false);
  });

  it('testidMetaKpi: meta-cumple, meta-no-cumple, meta-sin-dato y sin-meta', () => {
    expect(testidMetaKpi('cumple')).toBe('meta-cumple');
    expect(testidMetaKpi('no_cumple')).toBe('meta-no-cumple');
    expect(testidMetaKpi('sin_dato')).toBe('meta-sin-dato');
    expect(testidMetaKpi('sin_meta')).toBe('sin-meta');
  });

  it('cada estado de meta pinta su propio ícono', () => {
    const { fixture, host } = montar();
    const iconos = new Set<string | null>();
    for (const estado of ['cumple', 'no_cumple', 'sin_dato', 'sin_meta'] as const) {
      fixture.componentInstance.meta.set({ estado, texto: estado });
      fixture.detectChanges();
      iconos.add(host.querySelector('.meta ng-icon')?.innerHTML ?? null);
      expect(host.querySelector(`[data-testid="${testidMetaKpi(estado)}"]`)?.getAttribute('data-estado')).toBe(estado);
    }
    expect(iconos.size).toBe(4);
  });
});

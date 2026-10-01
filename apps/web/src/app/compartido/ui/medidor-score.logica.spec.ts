import { TestBed } from '@angular/core/testing';

import { MedidorScoreComponent } from './medidor-score.component';
import { acotar, arco, geometriaMedidor, puntoDelArco, textoMedidor, umbralesValidos } from './medidor-score.logica';

/** Medidor del score: tramos según los umbrales del card (nunca constantes), aguja y `role="meter"`. */

describe('medidor-score.logica', () => {
  it('puntos del arco: 0 a la izquierda, 50 arriba, 100 a la derecha', () => {
    expect(puntoDelArco(0)).toEqual({ x: 10, y: 50 });
    expect(puntoDelArco(50)).toEqual({ x: 50, y: 10 });
    expect(puntoDelArco(100)).toEqual({ x: 90, y: 50 });
    expect(puntoDelArco(-5)).toEqual(puntoDelArco(0));
    expect(puntoDelArco(140)).toEqual(puntoDelArco(100));
  });

  it('arco por arriba de izquierda a derecha', () => {
    expect(arco(0, 100)).toBe('M 10 50 A 40 40 0 0 1 90 50');
  });

  it('acota y trata lo no finito como 0', () => {
    expect(acotar(62.4)).toBe(62.4);
    expect(acotar(Number.NaN)).toBe(0);
    expect(acotar(Number.POSITIVE_INFINITY)).toBe(0);
    expect(acotar(-1)).toBe(0);
  });

  it('tres tramos con los umbrales del card; cambian si cambian los umbrales', () => {
    const a = geometriaMedidor(62, 40, 70);
    expect(a.valor).toBe(62);
    expect(a.tramos.map((t) => t.tramo)).toEqual(['bajo', 'medio', 'alto']);
    expect(a.tramos[0]?.d).toBe(arco(0, 40));
    expect(a.tramos[1]?.d).toBe(arco(40, 70));
    expect(a.tramos[2]?.d).toBe(arco(70, 100));
    const b = geometriaMedidor(62, 30, 80);
    expect(b.tramos[0]?.d).toBe(arco(0, 30));
    expect(b.tramos[1]?.d).toBe(arco(30, 80));
  });

  it('umbrales en los extremos omiten el tramo vacío; inválidos no dibujan tramos (sin constantes de respaldo)', () => {
    expect(geometriaMedidor(10, 0, 100).tramos.map((t) => t.tramo)).toEqual(['medio']);
    expect(geometriaMedidor(10, 50, 50).tramos.map((t) => t.tramo)).toEqual(['bajo', 'alto']);
    expect(geometriaMedidor(10, 80, 20).tramos).toEqual([]);
    expect(geometriaMedidor(10, null, 70).tramos).toEqual([]);
    expect(geometriaMedidor(10, Number.NaN, 70).tramos).toEqual([]);
    expect(umbralesValidos(-1, 70)).toBe(false);
    expect(umbralesValidos(40, 101)).toBe(false);
    expect(umbralesValidos(40, 70)).toBe(true);
  });

  it('la aguja apunta al valor desde el centro', () => {
    const g = geometriaMedidor(50, 40, 70);
    expect(g.aguja).toEqual({ x1: 50, y1: 50, x2: 50, y2: 16 });
    expect(geometriaMedidor(0, 40, 70).aguja.x2).toBe(16);
  });

  it('texto del valor: «62 de 100: Revisión media»', () => {
    expect(textoMedidor(62.4, 'Revisión media')).toBe('62 de 100: Revisión media');
    expect(textoMedidor(150, '')).toBe('100 de 100');
  });
});

describe('MedidorScoreComponent', () => {
  it('role=meter con valor, texto, nombre y tramos del card', async () => {
    const fixture = TestBed.createComponent(MedidorScoreComponent);
    fixture.componentRef.setInput('valor', 62);
    fixture.componentRef.setInput('umbralBajo', 40);
    fixture.componentRef.setInput('umbralAlto', 70);
    fixture.componentRef.setInput('etiqueta', 'Revisión media');
    fixture.componentRef.setInput('tono', 'warning');
    fixture.detectChanges();
    await fixture.whenStable();
    const host = fixture.nativeElement as HTMLElement;
    expect(host.getAttribute('role')).toBe('meter');
    expect(host.getAttribute('aria-valuemin')).toBe('0');
    expect(host.getAttribute('aria-valuemax')).toBe('100');
    expect(host.getAttribute('aria-valuenow')).toBe('62');
    expect(host.getAttribute('aria-valuetext')).toBe('62 de 100: Revisión media');
    expect(host.getAttribute('aria-label')).toBe('Evaluación de la evidencia');
    expect(host.dataset['testid']).toBe('medidor-score');
    expect(host.dataset['tono']).toBe('warning');
    expect(host.querySelector('svg')?.getAttribute('aria-hidden')).toBe('true');
    expect(host.querySelector('svg')?.hasAttribute('xmlns')).toBe(false);
    expect([...host.querySelectorAll<SVGPathElement>('path.tramo')].map((p) => p.dataset['tramo'])).toEqual(['bajo', 'medio', 'alto']);
    expect(host.querySelector('.cifra')?.textContent).toBe('62/100');
    expect(host.querySelector('.etiqueta')?.textContent).toBe('Revisión media');
  });
});

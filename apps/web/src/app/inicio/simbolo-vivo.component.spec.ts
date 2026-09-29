import { TestBed } from '@angular/core/testing';

import { MIRADA_MAXIMA, SimboloVivoComponent, mirada, movimientoReducido } from './simbolo-vivo.component';

describe('SimboloVivoComponent (símbolo animado de la portada)', () => {
  it('la pupila mira hacia el puntero sin salirse del ojo', () => {
    expect(mirada(0, 0)).toEqual({ x: 0, y: 0 });
    expect(mirada(1000, 0)).toEqual({ x: MIRADA_MAXIMA, y: 0 });
    expect(mirada(0, -1000)).toEqual({ x: 0, y: -MIRADA_MAXIMA });
    const cerca = mirada(120, 0);
    expect(cerca.x).toBeCloseTo(MIRADA_MAXIMA / 2, 1);
    const diagonal = mirada(-3000, 3000);
    expect(Math.hypot(diagonal.x, diagonal.y)).toBeLessThanOrEqual(MIRADA_MAXIMA + 0.1);
  });

  it('respeta «Movimiento reducido» de QTPillo aunque el sistema no lo pida', () => {
    document.documentElement.dataset['movimiento'] = 'reducido';
    expect(movimientoReducido(document)).toBe(true);
    delete document.documentElement.dataset['movimiento'];
    expect(movimientoReducido(document)).toBe(false);
  });

  it('es decorativo: aria-hidden, sin foco y con las ocho piezas del símbolo', () => {
    const fixture = TestBed.createComponent(SimboloVivoComponent);
    fixture.detectChanges();
    const el = fixture.nativeElement as HTMLElement;
    expect(el.getAttribute('aria-hidden')).toBe('true');
    expect(el.querySelector('svg')?.getAttribute('focusable')).toBe('false');
    expect(el.querySelectorAll('.trazo')).toHaveLength(5);
    expect(el.querySelectorAll('.rayo')).toHaveLength(3);
    expect(el.querySelector('.pupila')).not.toBeNull();
    fixture.componentRef.setInput('atento', true);
    fixture.detectChanges();
    expect(el.classList.contains('atento')).toBe(true);
  });
});

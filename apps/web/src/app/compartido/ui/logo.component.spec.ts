import { TestBed } from '@angular/core/testing';

import { IsologoComponent, PROPORCION_SIMBOLO } from './isologo.component';
import { LogoComponent } from './logo.component';

function montarLogo(entradas: Record<string, unknown> = {}) {
  const fixture = TestBed.createComponent(LogoComponent);
  for (const [clave, valor] of Object.entries(entradas)) fixture.componentRef.setInput(clave, valor);
  fixture.detectChanges();
  return fixture.nativeElement as HTMLElement;
}

describe('LogoComponent (logo de QTPillo)', () => {
  it('horizontal: símbolo y letras, con el alto pedido y el ancho de la proporción', () => {
    const el = montarLogo({ alto: 30 });
    const svg = el.querySelector('svg')!;
    expect(svg.getAttribute('viewBox')).toBe('40 40 2086 452');
    expect(svg.getAttribute('height')).toBe('30');
    expect(Number(svg.getAttribute('width'))).toBeCloseTo((30 * 2086) / 452, 0);
    expect(el.querySelector('.pupila')).not.toBeNull();
    expect(el.querySelectorAll('.acento')).toHaveLength(1);
    expect(svg.getAttribute('role')).toBe('img');
    expect(svg.getAttribute('aria-label')).toBe('QTPillo');
  });

  it('letras: solo «QTPillo», sin el símbolo', () => {
    const el = montarLogo({ forma: 'letras', alto: 40 });
    expect(el.querySelector('svg')?.getAttribute('viewBox')).toBe('879 95 1247 382');
    expect(el.querySelector('.pupila')).toBeNull();
    expect(el.querySelector('.punto')).not.toBeNull();
    expect(el.getAttribute('data-forma')).toBe('letras');
  });

  it('decorativo con etiqueta vacía; variante y recorte quedan en el anfitrión para el CSS', () => {
    const el = montarLogo({ etiqueta: '', variante: 'negativo', recorte: 'estrecho' });
    const svg = el.querySelector('svg')!;
    expect(svg.getAttribute('aria-hidden')).toBe('true');
    expect(svg.getAttribute('role')).toBe('presentation');
    expect(svg.hasAttribute('aria-label')).toBe(false);
    expect(el.getAttribute('data-variante')).toBe('negativo');
    expect(el.getAttribute('data-recorte')).toBe('estrecho');
    expect(el.style.getPropertyValue('--logo-alto')).toBe('32px');
  });
});

describe('IsologoComponent (símbolo de QTPillo)', () => {
  it('tamano es el ancho; el alto sale de la proporción del símbolo; nombre accesible «QTPillo» por defecto', () => {
    const fixture = TestBed.createComponent(IsologoComponent);
    fixture.componentRef.setInput('tamano', 72);
    fixture.detectChanges();
    const svg = (fixture.nativeElement as HTMLElement).querySelector('svg')!;
    expect(svg.getAttribute('width')).toBe('72');
    expect(Number(svg.getAttribute('height'))).toBeCloseTo(72 / PROPORCION_SIMBOLO, 0);
    expect(svg.getAttribute('aria-label')).toBe('QTPillo');
    expect(svg.getAttribute('viewBox')).toBe('40 40 715 452');
  });

  it('sin etiqueta es decorativo', () => {
    const fixture = TestBed.createComponent(IsologoComponent);
    fixture.componentRef.setInput('etiqueta', '');
    fixture.detectChanges();
    const svg = (fixture.nativeElement as HTMLElement).querySelector('svg')!;
    expect(svg.getAttribute('aria-hidden')).toBe('true');
    expect(svg.getAttribute('role')).toBe('presentation');
  });
});

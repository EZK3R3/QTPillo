import { TestBed } from '@angular/core/testing';

import { PlateTagComponent, enmascararPlaca, presentarPlaca } from './plate-tag.component';

describe('PlateTag (§9.4)', () => {
  it('enmascara dejando visibles el primer y el último carácter', () => {
    expect(enmascararPlaca('abc12d')).toBe('A••••D');
    expect(enmascararPlaca('AB')).toBe('••');
  });

  it('no disponible nunca muestra una placa a medias', () => {
    expect(presentarPlaca('ABC123', false, false)).toEqual({ texto: '— no disponible —', legible: false });
    expect(presentarPlaca(null, true, true)).toEqual({ texto: '— sin lectura —', legible: false });
    expect(presentarPlaca('abc123', true, false)).toEqual({ texto: 'ABC123', legible: true });
    expect(presentarPlaca('ABC123', true, true).texto).toBe('A••••3');
  });

  it('pinta la placa en claro solo cuando el llamante lo pide', async () => {
    const fixture = TestBed.createComponent(PlateTagComponent);
    fixture.componentRef.setInput('placa', 'XYZ98A');
    fixture.componentRef.setInput('enmascarar', false);
    fixture.detectChanges();
    await fixture.whenStable();
    expect((fixture.nativeElement as HTMLElement).textContent?.trim()).toBe('XYZ98A');
  });
});

import { TestBed } from '@angular/core/testing';

import { RECORRIDO, RecorridoFotoComponent } from './recorrido-foto.component';

function montar() {
  const fixture = TestBed.createComponent(RecorridoFotoComponent);
  fixture.detectChanges();
  const el = fixture.nativeElement as HTMLElement;
  const q = (testid: string) => el.querySelector<HTMLElement>(`[data-testid="${testid}"]`);
  return { fixture, el, q };
}

describe('RecorridoFotoComponent («Qué pasa con tu foto»)', () => {
  it('nueve pestañas con número y rótulo, la primera seleccionada, y la barra de progreso en el primer noveno', () => {
    const { el, q } = montar();
    const tabs = [...el.querySelectorAll<HTMLButtonElement>('[role="tab"]')];
    expect(tabs).toHaveLength(9);
    expect(tabs.map((t) => t.querySelector('.rotulo')?.textContent?.trim())).toEqual(RECORRIDO.map((p) => p.corto));
    expect(tabs[0]!.getAttribute('aria-selected')).toBe('true');
    expect(tabs[0]!.tabIndex).toBe(0);
    expect(tabs[1]!.tabIndex).toBe(-1);
    expect((el.querySelector('.relleno') as HTMLElement).style.width).toBe('11.1%');
    expect(q('recorrido-panel')?.textContent).toContain('Paso 1 de 9');
    expect((q('btn-paso-anterior') as HTMLButtonElement).disabled).toBe(true);
  });

  it('«Siguiente» avanza, marca los pasos hechos y el último paso deshabilita «Siguiente»', () => {
    const { el, q, fixture } = montar();
    for (let i = 0; i < 8; i++) {
      q('btn-paso-siguiente')!.click();
      fixture.detectChanges();
    }
    expect(q('recorrido-panel')?.textContent).toContain('Paso 9 de 9');
    expect(q('recorrido-panel')?.textContent).toContain(RECORRIDO[8]!.titulo);
    expect((q('btn-paso-siguiente') as HTMLButtonElement).disabled).toBe(true);
    expect(el.querySelectorAll('.ficha.hecho')).toHaveLength(8);
    expect((el.querySelector('.relleno') as HTMLElement).style.width).toBe('100%');
  });

  it('teclado WAI-ARIA: flechas, Inicio y Fin mueven la selección y el foco', () => {
    const { q, fixture } = montar();
    const primero = q('recorrido-paso-1')!;
    primero.focus();
    primero.dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowRight', bubbles: true }));
    fixture.detectChanges();
    expect(q('recorrido-paso-2')?.getAttribute('aria-selected')).toBe('true');
    expect(document.activeElement).toBe(q('recorrido-paso-2'));
    q('recorrido-paso-2')!.dispatchEvent(new KeyboardEvent('keydown', { key: 'End', bubbles: true }));
    fixture.detectChanges();
    expect(q('recorrido-paso-9')?.getAttribute('aria-selected')).toBe('true');
    q('recorrido-paso-9')!.dispatchEvent(new KeyboardEvent('keydown', { key: 'Home', bubbles: true }));
    fixture.detectChanges();
    expect(q('recorrido-paso-1')?.getAttribute('aria-selected')).toBe('true');
  });

  it('cada paso trae su ícono y «Qué queda registrado» como lista', () => {
    const { el, q, fixture } = montar();
    q('recorrido-paso-2')!.click();
    fixture.detectChanges();
    expect(el.querySelector('.icono')?.getAttribute('data-icono')).toBe('lucideFingerprint');
    expect([...el.querySelectorAll('.registro li')].map((li) => li.textContent?.trim())).toEqual(RECORRIDO[1]!.registro);
  });
});

import { TestBed, type ComponentFixture } from '@angular/core/testing';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';

import { SelectorModoCapturaComponent, type ModoCaptura } from './selector-modo-captura.component';

let fixture: ComponentFixture<SelectorModoCapturaComponent>;

const q = <T extends Element = HTMLElement>(id: string): T | null => fixture.nativeElement.querySelector(`[data-testid="${id}"]`) as T | null;

async function montar(modo: ModoCaptura = 'foto'): Promise<void> {
  fixture = TestBed.createComponent(SelectorModoCapturaComponent);
  fixture.componentRef.setInput('modo', modo);
  await fixture.whenStable();
}

describe('qx-selector-modo-captura', () => {
  beforeEach(() => {
    TestBed.configureTestingModule({});
  });

  afterEach(() => {
    TestBed.resetTestingModule();
  });

  it('es un radiogroup con dos radios y sin disparador propio', async () => {
    await montar('foto');
    const grupo = q('selector-modo');
    expect(grupo?.getAttribute('role')).toBe('radiogroup');
    expect(grupo?.getAttribute('data-modo')).toBe('foto');
    const radios = fixture.nativeElement.querySelectorAll('[role="radio"]') as NodeListOf<HTMLButtonElement>;
    expect(radios).toHaveLength(2);
    expect(radios[0]!.getAttribute('aria-checked')).toBe('true');
    expect(radios[1]!.getAttribute('aria-checked')).toBe('false');
    // El selector no duplica la acción principal de captura.
    expect(fixture.nativeElement.textContent).not.toContain('Iniciar vigilancia');
    expect(fixture.nativeElement.querySelector('[data-testid="btn-disparar"]')).toBeNull();
  });

  it('marca el modo activo por texto/forma y no solo por color (aria-checked + clase activa)', async () => {
    await montar('vigilancia');
    const grupo = q('selector-modo');
    expect(grupo?.getAttribute('data-modo')).toBe('vigilancia');
    expect(q('modo-vigilancia')?.getAttribute('aria-checked')).toBe('true');
    expect(q('modo-vigilancia')?.classList.contains('activa')).toBe(true);
    expect(q('modo-foto')?.classList.contains('activa')).toBe(false);
    expect(q('modo-vigilancia')?.textContent).toContain('Vigilancia');
  });

  it('pulsar el otro modo emite cambio; pulsar el activo no emite', async () => {
    await montar('foto');
    const cambios: ModoCaptura[] = [];
    fixture.componentInstance.cambio.subscribe((m) => cambios.push(m));
    q('modo-vigilancia')!.click();
    expect(cambios).toEqual(['vigilancia']);
    fixture.componentRef.setInput('modo', 'vigilancia');
    await fixture.whenStable();
    q('modo-vigilancia')!.click();
    expect(cambios).toEqual(['vigilancia']);
  });

  it('las flechas cambian de modo y mueven el foco', async () => {
    await montar('foto');
    const cambios: ModoCaptura[] = [];
    fixture.componentInstance.cambio.subscribe((m) => cambios.push(m));
    q('modo-foto')!.dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowRight', bubbles: true }));
    expect(cambios).toEqual(['vigilancia']);
    fixture.componentRef.setInput('modo', 'vigilancia');
    await fixture.whenStable();
    expect(document.activeElement).toBe(q('modo-vigilancia'));
    q('modo-vigilancia')!.dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowLeft', bubbles: true }));
    expect(cambios).toEqual(['vigilancia', 'foto']);
  });
});

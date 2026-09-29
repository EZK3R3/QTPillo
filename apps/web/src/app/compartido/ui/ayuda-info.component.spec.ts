import { TestBed } from '@angular/core/testing';

import { AyudaInfoComponent } from './ayuda-info.component';

/**
 * Indicador de ayuda informativa: botón nativo con ícono de información cuyo texto se anuncia con
 * `aria-describedby` + `role="tooltip"` (patrón de `boton.component.ts`), con ids únicos por instancia.
 */

async function pintar(texto: string, testid = 'ayuda-prueba') {
  const fixture = TestBed.createComponent(AyudaInfoComponent);
  fixture.componentRef.setInput('texto', texto);
  fixture.componentRef.setInput('testid', testid);
  fixture.detectChanges();
  await fixture.whenStable();
  const raiz = fixture.nativeElement as HTMLElement;
  return {
    fixture,
    raiz,
    boton: raiz.querySelector<HTMLElement>(`[data-testid="${testid}-info"]`),
    tooltip: raiz.querySelector<HTMLElement>('[role="tooltip"]'),
    icono: raiz.querySelector<HTMLElement>('ng-icon'),
  };
}

describe('AyudaInfoComponent', () => {
  it('expone la ayuda con aria-label y aria-describedby hacia el tooltip; el ícono es decorativo', async () => {
    const texto = 'Hora informada por el dispositivo; comparala con la hora de recepción del sistema';
    const { boton, tooltip, icono } = await pintar(texto);

    expect(boton).not.toBeNull();
    expect(boton?.tagName).toBe('BUTTON');
    expect((boton as HTMLButtonElement).type).toBe('button');
    expect(boton?.getAttribute('aria-label')).toBe(texto);
    expect(tooltip?.getAttribute('role')).toBe('tooltip');
    expect(boton?.getAttribute('aria-describedby')).toBe(tooltip?.id);
    expect(tooltip?.textContent).toBe(texto);

    expect(icono?.getAttribute('aria-hidden')).toBe('true');
    // `qxInfo` (lucideInfo), nunca el triángulo de admiración de `qxAviso`.
    const svg = icono?.innerHTML ?? '';
    expect(svg).toContain('M12 16v-4');
    expect(svg).toContain('M12 8h.01');
    expect(svg).not.toContain('m21.73');
  });

  it('dos instancias tienen ids de tooltip distintos y cada botón apunta al suyo', async () => {
    const a = await pintar('Ayuda de la primera fila', 'ayuda-uno');
    const b = await pintar('Ayuda de la segunda fila', 'ayuda-dos');

    expect(a.tooltip?.id).not.toBe(b.tooltip?.id);
    expect(a.boton?.getAttribute('aria-describedby')).toBe(a.tooltip?.id);
    expect(b.boton?.getAttribute('aria-describedby')).toBe(b.tooltip?.id);
    expect(a.boton?.querySelector('ng-icon')).not.toBeNull();
    expect(b.boton?.querySelector('ng-icon')).not.toBeNull();
  });

  it('se alcanza con foco de teclado sin puntero: el botón es nativo y el tooltip existe en el DOM', async () => {
    const { boton, tooltip } = await pintar('Información comunicada por el navegador');
    boton?.focus();
    expect(document.activeElement).toBe(boton);
    expect(boton?.getAttribute('aria-describedby')).toBe(tooltip?.id);
    expect(tooltip).not.toBeNull();
  });

  it('sin testid, el host queda identificable por su testid por defecto', async () => {
    const fixture = TestBed.createComponent(AyudaInfoComponent);
    fixture.componentRef.setInput('texto', 'Ayuda genérica');
    fixture.detectChanges();
    await fixture.whenStable();
    const raiz = fixture.nativeElement as HTMLElement;
    expect(raiz.getAttribute('data-testid')).toBe('ayuda-info');
    expect(raiz.querySelector('button')?.getAttribute('data-testid')).toBeNull();
  });
});

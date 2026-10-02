import { TestBed } from '@angular/core/testing';

import { DatoIconoComponent } from './dato-icono.component';
import { qxCiudad } from './iconos-expediente';

/** `qx-dato-icono`: nombre accesible «rótulo: valor», globo en hover y foco, Escape lo oculta. */

async function pintar(entradas: Record<string, unknown>) {
  const fixture = TestBed.createComponent(DatoIconoComponent);
  fixture.componentRef.setInput('icono', qxCiudad);
  for (const [k, v] of Object.entries(entradas)) fixture.componentRef.setInput(k, v);
  fixture.detectChanges();
  await fixture.whenStable();
  const raiz = fixture.nativeElement as HTMLElement;
  return {
    fixture,
    raiz,
    dato: raiz.querySelector<HTMLElement>('.dato') as HTMLElement,
    globo: raiz.querySelector<HTMLElement>('[role="tooltip"]') as HTMLElement,
    refrescar: async () => {
      fixture.detectChanges();
      await fixture.whenStable();
    },
  };
}

describe('DatoIconoComponent', () => {
  it('sin rótulo visible: nombre accesible «Ciudad: Medellín», texto visible fuera del árbol y enfocable', async () => {
    const { dato, globo, raiz } = await pintar({ rotulo: 'Ciudad', valor: 'Medellín', testid: 'dato-ciudad' });
    expect(dato.dataset['testid']).toBe('dato-ciudad');
    expect(dato.getAttribute('role')).toBe('group');
    expect(dato.getAttribute('aria-label')).toBe('Ciudad: Medellín');
    expect(dato.tabIndex).toBe(0);
    expect(raiz.querySelector('.valor')?.textContent).toBe('Medellín');
    expect(raiz.querySelector('.valor')?.getAttribute('aria-hidden')).toBe('true');
    expect(raiz.querySelector('ng-icon')?.getAttribute('aria-hidden')).toBe('true');
    // Sin detalle, el globo repite el nombre y no se duplica como descripción.
    expect(globo.textContent).toBe('Ciudad: Medellín');
    expect(dato.getAttribute('aria-describedby')).toBeNull();
    expect(raiz.textContent).not.toContain('Ciudad:  ');
  });

  it('con detalle: el globo lo muestra y queda como descripción accesible', async () => {
    const detalle = 'Recibido por el sistema: 14 sept 2026, 09:00:00';
    const { dato, globo } = await pintar({ rotulo: 'Recibido', valor: 'hace 3 h', detalle, alinear: 'fin', tono: 'aviso' });
    expect(globo.textContent).toBe(detalle);
    expect(dato.getAttribute('aria-describedby')).toBe(globo.id);
    expect(globo.classList.contains('fin')).toBe(true);
    expect(dato.dataset['tono']).toBe('aviso');
  });

  it('Escape oculta el globo sin mover el foco; al salir vuelve a estar disponible', async () => {
    const { dato, globo, refrescar } = await pintar({ rotulo: 'Ciudad', valor: 'Medellín' });
    dato.focus();
    dato.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));
    await refrescar();
    expect(globo.classList.contains('oculto')).toBe(true);
    expect(document.activeElement).toBe(dato);
    dato.dispatchEvent(new FocusEvent('blur'));
    await refrescar();
    expect(globo.classList.contains('oculto')).toBe(false);
  });
});

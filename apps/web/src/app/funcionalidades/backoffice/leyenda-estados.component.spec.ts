import { TestBed } from '@angular/core/testing';
import { vi } from 'vitest';

import { GUIA_ESTADOS } from '../../compartido/estados/estados-guia';
import { LeyendaEstadosComponent } from './leyenda-estados.component';
import { ESTADOS_BANDEJA } from './servicios/bandeja.service';

describe('LeyendaEstadosComponent', () => {
  it('explica cada estado de la bandeja en su orden, con qué hacer, y pide la guía completa', () => {
    const fixture = TestBed.createComponent(LeyendaEstadosComponent);
    const guia = vi.fn();
    fixture.componentInstance.guiaCompleta.subscribe(guia);
    fixture.detectChanges();
    const raiz = fixture.nativeElement as HTMLElement;

    expect(raiz.querySelector('details[data-testid="leyenda-estados"] summary')?.textContent).toBe('Qué significa cada estado');
    const fichas = [...raiz.querySelectorAll<HTMLElement>('[data-testid^="leyenda-"]:not(details)')];
    expect(fichas.map((f) => f.dataset['testid'])).toEqual(ESTADOS_BANDEJA.map((estado) => `leyenda-${estado}`));
    const primero = ESTADOS_BANDEJA[0]!;
    expect(fichas[0]?.textContent).toContain(GUIA_ESTADOS[primero].significado);
    expect(fichas[0]?.textContent).toContain('Qué hacer:');

    raiz.querySelector<HTMLButtonElement>('[data-testid="btn-guia-completa-bandeja"]')?.click();
    expect(guia).toHaveBeenCalledTimes(1);
  });
});

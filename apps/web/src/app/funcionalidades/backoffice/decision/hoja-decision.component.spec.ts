import { DIALOG_DATA, Dialog, DialogRef } from '@angular/cdk/dialog';
import { Injector } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { of } from 'rxjs';
import { vi } from 'vitest';

import { HojaDecisionComponent, abrirHojaDecision, type DatosHojaDecision } from './hoja-decision.component';

/** RA-04: la hoja de la decisión en móvil con las cuatro acciones del mismo tamaño y su cierre. */

const DATOS: DatosHojaDecision = {
  acciones: [
    { accion: 'aprobar', etiqueta: 'Aprobar', bloqueada: false, motivo: null },
    { accion: 'rechazar', etiqueta: 'Rechazar', bloqueada: false, motivo: null },
    { accion: 'devolver', etiqueta: 'Devolver', bloqueada: true, motivo: 'El expediente está en «Aprobado»: no admite «Devolver».' },
    { accion: 'marcar_duplicado', etiqueta: 'Marcar duplicado', bloqueada: false, motivo: null },
  ],
};

async function pintar() {
  const cerrar = vi.fn();
  TestBed.configureTestingModule({
    providers: [
      { provide: DIALOG_DATA, useValue: DATOS },
      { provide: DialogRef, useValue: { close: cerrar } },
    ],
  });
  const fixture = TestBed.createComponent(HojaDecisionComponent);
  fixture.detectChanges();
  await fixture.whenStable();
  const raiz = fixture.nativeElement as HTMLElement;
  return { raiz, cerrar, porTestid: <T extends HTMLElement>(id: string) => raiz.querySelector<T>(`[data-testid="${id}"]`) };
}

describe('HojaDecisionComponent', () => {
  it('cuatro acciones con la misma clase en una rejilla de filas iguales; la bloqueada sigue visible y dice por qué', async () => {
    const { raiz, porTestid } = await pintar();
    expect(raiz.querySelector('h2')?.id).toBe('qx-hoja-decision-titulo');
    const ids = ['btn-hoja-aprobar', 'btn-hoja-rechazar', 'btn-hoja-devolver', 'btn-hoja-duplicado'];
    const botones = ids.map((id) => porTestid<HTMLButtonElement>(id));
    expect(botones.every((b) => b !== null)).toBe(true);
    expect(new Set(botones.map((b) => b?.className)).size).toBe(1);
    expect(botones.map((b) => b?.disabled)).toEqual([false, false, true, false]);
    expect(porTestid('btn-hoja-devolver-motivo')?.textContent).toContain('no admite «Devolver»');
    expect(raiz.querySelector('[role="group"]')?.getAttribute('aria-labelledby')).toBe('qx-hoja-decision-titulo');
  });

  it('elegir cierra con la acción; «Cerrar» cierra sin elegir', async () => {
    const { porTestid, cerrar } = await pintar();
    porTestid<HTMLButtonElement>('btn-hoja-rechazar')?.click();
    expect(cerrar).toHaveBeenLastCalledWith('rechazar');
    porTestid<HTMLButtonElement>('btn-cerrar-hoja-decision')?.click();
    expect(cerrar).toHaveBeenLastCalledWith();
  });
});

describe('abrirHojaDecision', () => {
  it('abre anclada abajo con foco atrapado y devuelve la acción elegida o null; no abre dos', async () => {
    const injector = TestBed.inject(Injector);
    const dialog = { open: vi.fn(() => ({ closed: of('aprobar') })), openDialogs: [] as unknown[] };
    expect(await abrirHojaDecision(dialog as unknown as Dialog, injector, DATOS)).toBe('aprobar');
    const opciones = (dialog.open.mock.calls[0] as unknown[])[1] as { positionStrategy: unknown; autoFocus: string; restoreFocus: boolean; data: unknown };
    expect(opciones.positionStrategy).toBeTruthy();
    expect(opciones.autoFocus).toBe('first-tabbable');
    expect(opciones.restoreFocus).toBe(true);
    expect(opciones.data).toBe(DATOS);

    dialog.open.mockReturnValueOnce({ closed: of(undefined as unknown as string) });
    expect(await abrirHojaDecision(dialog as unknown as Dialog, injector, DATOS)).toBeNull();

    dialog.openDialogs.push({ componentInstance: Object.create(HojaDecisionComponent.prototype) });
    expect(await abrirHojaDecision(dialog as unknown as Dialog, injector, DATOS)).toBeNull();
    expect(dialog.open).toHaveBeenCalledTimes(2);
  });
});

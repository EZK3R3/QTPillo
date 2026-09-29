import { Dialog, DialogRef } from '@angular/cdk/dialog';
import { TestBed } from '@angular/core/testing';
import { vi } from 'vitest';

import { AyudaVerificacionComponent, abrirAyudaVerificacion } from './ayuda-verificacion.component';
import { AYUDA_VERIFICACION } from './verificacion.logica';

/**
 * CA-verificacion-publica-ciudadano — modal «¿Cómo leer esta verificación?». Monta el componente con
 * `DialogRef` falso y comprueba la apertura (dedupe + opciones accesibles) contra un `Dialog` falso,
 * sin overlay real.
 */

async function montar() {
  const cerrar = vi.fn();
  TestBed.resetTestingModule();
  TestBed.configureTestingModule({
    providers: [{ provide: DialogRef, useValue: { close: cerrar } }],
  });
  const fixture = TestBed.createComponent(AyudaVerificacionComponent);
  fixture.detectChanges();
  await fixture.whenStable();
  const raiz = fixture.nativeElement as HTMLElement;
  const porTestid = <E extends HTMLElement>(id: string) => raiz.querySelector<E>(`[data-testid="${id}"]`);
  return { fixture, raiz, porTestid, cerrar };
}

interface DialogEspiado {
  readonly open: ReturnType<typeof vi.fn>;
  readonly openDialogs: { componentInstance: unknown }[];
}

/** Instancia falsa que sí pasa `instanceof AyudaVerificacionComponent` (dedupe por prototipo). */
const instanciaAbierta = (): { componentInstance: unknown } => ({
  componentInstance: Object.create(AyudaVerificacionComponent.prototype) as unknown,
});

describe('AyudaVerificacionComponent', () => {
  it('pinta el título y las seis secciones ciudadanas en orden', async () => {
    const { raiz } = await montar();
    expect(raiz.getAttribute('data-testid')).toBe('dialogo-como-leer');
    const titulo = raiz.querySelector('h2');
    expect(titulo?.getAttribute('id')).toBe('qx-como-leer-titulo');
    expect(titulo?.textContent).toBe('¿Cómo leer esta verificación?');
    expect([...raiz.querySelectorAll('h3')].map((h) => h.textContent)).toEqual(AYUDA_VERIFICACION.map((s) => s.titulo));
    expect([...raiz.querySelectorAll('section')].length).toBe(AYUDA_VERIFICACION.length);
  });

  it('«Entendido» cierra el diálogo', async () => {
    const { porTestid, cerrar } = await montar();
    const boton = porTestid<HTMLButtonElement>('btn-cerrar-como-leer');
    expect(boton?.textContent?.trim()).toBe('Entendido');
    boton?.click();
    await Promise.resolve();
    expect(cerrar).toHaveBeenCalledTimes(1);
  });

  it('abre el modal con foco restaurado y sin textos por DIALOG_DATA', () => {
    const dialog: DialogEspiado = { open: vi.fn(), openDialogs: [] };
    abrirAyudaVerificacion(dialog as unknown as Dialog);
    expect(dialog.open).toHaveBeenCalledTimes(1);
    expect(dialog.open).toHaveBeenCalledWith(
      AyudaVerificacionComponent,
      expect.objectContaining({ ariaLabelledBy: 'qx-como-leer-titulo', restoreFocus: true, backdropClass: 'cdk-overlay-dark-backdrop' }),
    );
    const opciones = dialog.open.mock.calls[0]![1] as Record<string, unknown>;
    expect(Object.hasOwn(opciones, 'data')).toBe(false);
  });

  it('una segunda apertura no duplica el modal', () => {
    const dialog: DialogEspiado = { open: vi.fn(), openDialogs: [instanciaAbierta()] };
    abrirAyudaVerificacion(dialog as unknown as Dialog);
    expect(dialog.open).not.toHaveBeenCalled();
  });
});

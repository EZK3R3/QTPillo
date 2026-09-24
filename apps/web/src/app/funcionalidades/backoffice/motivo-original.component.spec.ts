import { DIALOG_DATA, DialogRef } from '@angular/cdk/dialog';
import { vi } from 'vitest';

import { MOTIVOS_ORIGINAL } from '../../compartido/clientes/api-custodia.logica';
import { MENSAJE_FALTAN_OBLIGATORIOS } from '../../compartido/ui/boton.component';
import { montarComponente } from './admin/pruebas-admin.fixtures';
import { MotivoOriginalComponent } from './motivo-original.component';

/**
 * DA-06 / CA-afordancia-botones-bloqueados — el diálogo del motivo para abrir un original explica con
 * «Faltan campos obligatorios» mientras no se haya elegido el motivo; con el motivo elegido (aunque
 * falte la casilla de confirmación) no muestra el mensaje. `DIALOG_DATA` y `DialogRef` falsos.
 */

async function montar() {
  const cerrar = vi.fn();
  const montaje = await montarComponente(MotivoOriginalComponent, [
    { provide: DIALOG_DATA, useValue: { orden: 1 } },
    { provide: DialogRef, useValue: { close: cerrar } },
  ]);
  return { ...montaje, cerrar };
}

describe('MotivoOriginalComponent', () => {
  it('sin motivo elegido deshabilita «Abrir el original» y muestra «Faltan campos obligatorios»', async () => {
    const { porTestid } = await montar();

    expect(porTestid<HTMLButtonElement>('btn-confirmar-motivo-original')?.disabled).toBe(true);
    expect(porTestid('btn-confirmar-motivo-original-motivo')?.textContent).toBe(MENSAJE_FALTAN_OBLIGATORIOS);
  });

  it('con el motivo elegido y la casilla pendiente el botón sigue bloqueado pero sin mensaje', async () => {
    const { escribir, porTestid } = await montar();
    await escribir('select-motivo-original', MOTIVOS_ORIGINAL[0]!, 'change');

    expect(porTestid<HTMLButtonElement>('btn-confirmar-motivo-original')?.disabled).toBe(true);
    expect(porTestid('btn-confirmar-motivo-original-motivo')).toBeNull();
  });

  it('con motivo y casilla marcados el botón queda habilitado y sin mensaje', async () => {
    const { escribir, marcar, porTestid } = await montar();
    await escribir('select-motivo-original', MOTIVOS_ORIGINAL[0]!, 'change');
    await marcar('chk-confirmo-original', true);

    expect(porTestid<HTMLButtonElement>('btn-confirmar-motivo-original')?.disabled).toBe(false);
    expect(porTestid('btn-confirmar-motivo-original-motivo')).toBeNull();
  });
});

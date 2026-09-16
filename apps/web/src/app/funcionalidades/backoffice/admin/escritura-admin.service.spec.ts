import { signal } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { vi } from 'vitest';

import { ErrorAdmin } from '../admin.logica';
import { EscrituraAdminService, type AvisoAdmin } from './escritura-admin.service';
import { proveedorDialogo } from './pruebas-admin.fixtures';

function montar(confirma: boolean) {
  TestBed.configureTestingModule({ providers: [proveedorDialogo(confirma)] });
  return TestBed.inject(EscrituraAdminService);
}

describe('EscrituraAdminService', () => {
  it('ejecutar: confirma, marca ocupado, corre la acción y deja un aviso de éxito con el resultado', async () => {
    const servicio = montar(true);
    const aviso = signal<AvisoAdmin | null>(null);
    const ocupado = signal(false);
    const vistos: boolean[] = [];
    const resultado = await servicio.ejecutar(
      { titulo: 'Probar' },
      async () => {
        vistos.push(ocupado());
        return 'id-1';
      },
      'Hecho.',
      aviso,
      ocupado,
    );
    expect(resultado).toEqual({ hecho: true, resultado: 'id-1' });
    expect(vistos).toEqual([true]);
    expect(ocupado()).toBe(false);
    expect(aviso()).toEqual({ tono: 'success', titulo: 'Cambio aplicado', texto: 'Hecho.' });
  });

  it('si la persona cancela, no corre la acción ni toca el aviso', async () => {
    const servicio = montar(false);
    const aviso = signal<AvisoAdmin | null>(null);
    const accion = vi.fn(async () => undefined);
    expect(await servicio.ejecutar({ titulo: 'Probar' }, accion, 'x', aviso, signal(false))).toEqual({ hecho: false });
    expect(accion).not.toHaveBeenCalled();
    expect(aviso()).toBeNull();
  });

  it('un fallo se traduce a ADM-* con el título indicado y libera ocupado', async () => {
    const servicio = montar(true);
    const aviso = signal<AvisoAdmin | null>(null);
    const ocupado = signal(false);
    const resultado = await servicio.ejecutar(
      { titulo: 'Probar' },
      async () => {
        throw { code: '42501', message: 'publicar_perfil_no_autorizado' };
      },
      'x',
      aviso,
      ocupado,
      'No se publicó',
    );
    expect(resultado).toEqual({ hecho: false });
    expect(ocupado()).toBe(false);
    expect(aviso()).toMatchObject({ tono: 'danger', titulo: 'No se publicó' });
    expect(aviso()?.texto).toContain('(ADM-ROL)');
    expect(servicio.fallo(new ErrorAdmin('ADM-X', 'propio')).texto).toBe('propio (ADM-X)');
    expect(servicio.exito('ok', 'Título').titulo).toBe('Título');
  });
});

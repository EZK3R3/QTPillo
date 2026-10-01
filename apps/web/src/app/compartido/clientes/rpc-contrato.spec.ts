import { TestBed } from '@angular/core/testing';

import { FuncionNoDisponible, TRANSPORTE_CONTRATO, TRANSPORTE_NO_DISPONIBLE } from './rpc-contrato';

/** Puerto de las funciones de contrato nuevas: sin transporte cableado, falla cerrado con RPC-NO-DISPONIBLE. */
describe('TRANSPORTE_CONTRATO', () => {
  it('por defecto no está disponible y rechaza cada llamada sin salir a la red', async () => {
    const transporte = TestBed.inject(TRANSPORTE_CONTRATO);
    expect(transporte).toBe(TRANSPORTE_NO_DISPONIBLE);
    expect(transporte.disponible).toBe(false);
    const error = await transporte.llamar('casos_parecidos', { p_reporte_id: 'x' }).catch((e: unknown) => e);
    expect(error).toBeInstanceOf(FuncionNoDisponible);
    expect(error).toMatchObject({ code: 'RPC-NO-DISPONIBLE', funcion: 'casos_parecidos' });
    expect((error as Error).message).toContain('casos_parecidos');
  });
});

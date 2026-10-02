import { TestBed } from '@angular/core/testing';
import fichaEjemplo from '@contratos/examples/ficha_integrada.v1.valido.json';
import type { FichaIntegradaV1 } from '@contratos/generated/ts/ficha_integrada.v1';
import { vi } from 'vitest';

import { ApiCustodiaCliente } from '../../../compartido/clientes/api-custodia.cliente';
import { ErrorApi } from '../../../compartido/clientes/api-custodia.logica';
import { FichaIntegradaService } from './ficha-integrada.service';

/** DA-96 — `FichaIntegradaService`: una consulta por reporte, validación contra el contrato y estados `FICHA-*`. */

const A = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa';
const B = 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb';
const ficha = (reporteId: string): FichaIntegradaV1 => ({ ...(fichaEjemplo.value as FichaIntegradaV1), reporte_id: reporteId });

function montar(get: (ruta: string) => Promise<unknown>, configurado = true) {
  const api = { configurado, get: vi.fn(get) };
  TestBed.configureTestingModule({ providers: [FichaIntegradaService, { provide: ApiCustodiaCliente, useValue: api }] });
  return { servicio: TestBed.inject(FichaIntegradaService), api };
}

describe('FichaIntegradaService', () => {
  it('consulta la ruta del reporte, valida contra ficha_integrada.v1 y queda lista; volver a cargarlo no repite la petición', async () => {
    const { servicio, api } = montar(async (ruta) => ficha(ruta.split('/')[3] ?? ''));
    expect(servicio.estado().estado).toBe('cargando');
    await servicio.cargar(A);
    expect(api.get).toHaveBeenCalledWith(`/v1/reportes/${A}/ficha-integrada`, expect.any(Function));
    expect(servicio.estado()).toEqual({ estado: 'lista', ficha: ficha(A) });
    await servicio.cargar(A);
    await Promise.all([servicio.cargar(A), servicio.cargar(A)]);
    expect(api.get).toHaveBeenCalledTimes(1);
  });

  it('cada reporte tiene su consulta; una respuesta tardía del anterior no pisa la del reporte abierto', async () => {
    let soltarA: (v: unknown) => void = () => undefined;
    const { servicio, api } = montar((ruta) => (ruta.includes(A) ? new Promise((r) => (soltarA = r)) : Promise.resolve(ficha(B))));
    const primero = servicio.cargar(A);
    await servicio.cargar(B);
    expect(servicio.estado()).toEqual({ estado: 'lista', ficha: ficha(B) });
    soltarA(ficha(A));
    await primero;
    expect(servicio.estado()).toEqual({ estado: 'lista', ficha: ficha(B) });
    // Al volver a A ya está en memoria.
    await servicio.cargar(A);
    expect(servicio.estado()).toEqual({ estado: 'lista', ficha: ficha(A) });
    expect(api.get).toHaveBeenCalledTimes(2);
  });

  it('un error queda con su código y no se reintenta solo; «reintentar» vuelve a consultar', async () => {
    let intento = 0;
    const { servicio, api } = montar(async () => {
      intento++;
      if (intento === 1) throw new ErrorApi('red', 0);
      return ficha(A);
    });
    await servicio.cargar(A);
    expect(servicio.estado()).toMatchObject({ estado: 'error', codigo: 'FICHA-RED' });
    await servicio.cargar(A);
    expect(api.get).toHaveBeenCalledTimes(1);
    await servicio.reintentar();
    expect(servicio.estado().estado).toBe('lista');
    expect(api.get).toHaveBeenCalledTimes(2);
  });

  it('fallo cerrado: fuera del contrato, otro reporte o sin cuerpo → FICHA-CONTRATO; sin placa → sin_placa', async () => {
    for (const cuerpo of [{ ...ficha(A), extra: 1 }, ficha(B), null, { ...ficha(A), fuentes: [{ sistema: 'simit', modo: 'real', estado: 'ok' }] }]) {
      TestBed.resetTestingModule();
      const { servicio } = montar(async () => {
        if (cuerpo === null) throw new ErrorApi('respuesta_invalida', 200);
        return cuerpo;
      });
      await servicio.cargar(A);
      expect(servicio.estado()).toMatchObject({ estado: 'error', codigo: 'FICHA-CONTRATO' });
    }
    TestBed.resetTestingModule();
    const sinPlaca = { ...ficha(A), estado: 'sin_placa', placa: null, fuentes: [], vehiculo: null, propietario: null, licencia: null, simit: null };
    const { servicio } = montar(async () => sinPlaca);
    await servicio.cargar(A);
    expect(servicio.estado()).toEqual({ estado: 'sin_placa', ficha: sinPlaca });
  });

  it('sin API configurada: no_configurada y ninguna petición; un 403 es FICHA-ACCESO', async () => {
    const { servicio, api } = montar(async () => ficha(A), false);
    expect(servicio.disponible).toBe(false);
    await servicio.cargar(A);
    expect(servicio.estado()).toMatchObject({ estado: 'no_configurada', codigo: 'FICHA-SIN-API' });
    expect(api.get).not.toHaveBeenCalled();

    TestBed.resetTestingModule();
    const conRol = montar(async () => {
      throw new ErrorApi('', 403);
    });
    await conRol.servicio.cargar(A);
    expect(conRol.servicio.estado()).toMatchObject({ estado: 'error', codigo: 'FICHA-ACCESO' });
  });

  it('no guarda nada en el dispositivo', async () => {
    const antes = { local: localStorage.length, sesion: sessionStorage.length };
    const { servicio } = montar(async () => ficha(A));
    await servicio.cargar(A);
    expect({ local: localStorage.length, sesion: sessionStorage.length }).toEqual(antes);
  });
});

import { TestBed } from '@angular/core/testing';
import concordanciaValida from '@contratos/examples/metricas_concordancia_evaluador.v1.valido.json';
import retroValida from '@contratos/examples/metricas_retroalimentacion.v1.valido.json';

import { TRANSPORTE_CONTRATO, TRANSPORTE_NO_DISPONIBLE, type FuncionContrato, type TransporteContrato } from '../../../../compartido/clientes/rpc-contrato';
import { ErrorMetricas } from '../metricas.service';
import type { FiltroOperacion } from '../operacion/operacion.logica';
import { MetricasPersonalService } from './personal.service';

/** `MetricasPersonalService`: filtro validado antes de llamar, contrato y eco del filtro (fallo cerrado), errores MET-*. */

const FILTRO: FiltroOperacion = { origen: 'real', rango: { desde: '2026-09-01', hasta: '2026-09-30' }, ciudadId: null };

function montar(respuesta: (funcion: FuncionContrato, args: Readonly<Record<string, unknown>>) => unknown, transporte?: TransporteContrato) {
  const llamadas: { funcion: FuncionContrato; args: Readonly<Record<string, unknown>> }[] = [];
  const doble: TransporteContrato = transporte ?? {
    disponible: true,
    llamar: async (funcion, args) => {
      llamadas.push({ funcion, args });
      const r = respuesta(funcion, args);
      if (r instanceof Error || (r && typeof r === 'object' && 'code' in r)) throw r;
      return r;
    },
  };
  TestBed.configureTestingModule({ providers: [{ provide: TRANSPORTE_CONTRATO, useValue: doble }] });
  return { servicio: TestBed.inject(MetricasPersonalService), llamadas };
}

const codigo = (p: Promise<unknown>) => p.then(() => 'ok', (e: unknown) => (e instanceof ErrorMetricas ? e.codigo : String(e)));

describe('MetricasPersonalService', () => {
  it('retroalimentación: llama con origen, periodo y ciudad y devuelve lo validado', async () => {
    const { servicio, llamadas } = montar(() => retroValida.value);
    await expect(servicio.retroalimentacion(FILTRO)).resolves.toEqual(retroValida.value);
    expect(llamadas).toEqual([{ funcion: 'metricas_retroalimentacion', args: { p_origen: 'real', p_desde: '2026-09-01', p_hasta: '2026-09-30', p_ciudad_id: null } }]);
  });

  it('concordancia: misma forma de llamada y eco de la ciudad', async () => {
    const { servicio, llamadas } = montar(() => concordanciaValida.value);
    await expect(servicio.concordancia({ ...FILTRO, ciudadId: '05001' })).resolves.toEqual(concordanciaValida.value);
    expect(llamadas[0]?.funcion).toBe('metricas_concordancia_evaluador');
    expect(await codigo(servicio.concordancia(FILTRO))).toBe('MET-CONTRATO');
  });

  it('fallo cerrado: fuera de contrato u otro origen o periodo → MET-CONTRATO', async () => {
    const { servicio } = montar((_, args) => (args['p_origen'] === 'simulado' ? retroValida.value : { ...retroValida.value, version: 2 }));
    expect(await codigo(servicio.retroalimentacion(FILTRO))).toBe('MET-CONTRATO');
    expect(await codigo(servicio.retroalimentacion({ ...FILTRO, origen: 'simulado' }))).toBe('MET-CONTRATO');
  });

  it('filtro inválido no sale a la red (MET-RANGO, MET-FILTRO)', async () => {
    const { servicio, llamadas } = montar(() => retroValida.value);
    expect(await codigo(servicio.retroalimentacion({ ...FILTRO, rango: { desde: '2026-09-30', hasta: '2026-09-01' } }))).toBe('MET-RANGO');
    expect(await codigo(servicio.retroalimentacion({ ...FILTRO, ciudadId: 'medellin' }))).toBe('MET-FILTRO');
    expect(llamadas).toEqual([]);
  });

  it('errores de la base y del entorno', async () => {
    const { servicio } = montar(() => ({ code: '42501', message: 'permission denied for function metricas_retroalimentacion' }));
    expect(await codigo(servicio.retroalimentacion(FILTRO))).toBe('MET-ROL');
    TestBed.resetTestingModule();
    const sinFuncion = montar(() => null, TRANSPORTE_NO_DISPONIBLE);
    expect(await codigo(sinFuncion.servicio.concordancia(FILTRO))).toBe('MET-NO-DISPONIBLE');
  });
});

import { TestBed } from '@angular/core/testing';
import ListaValida from '@contratos/examples/retroalimentacion_expediente.v1.valido.json';
import SolicitudValida from '@contratos/examples/retroalimentacion_solicitud.v1.valido.json';
import type { Item, RetroalimentacionExpedienteV1 } from '@contratos/generated/ts/retroalimentacion_expediente.v1';
import type { RetroalimentacionSolicitudV1 } from '@contratos/generated/ts/retroalimentacion_solicitud.v1';

import { TRANSPORTE_CONTRATO, type FuncionContrato, type TransporteContrato } from '../../../compartido/clientes/rpc-contrato';
import { ErrorContratoRetro } from '../expediente/retroalimentacion.logica';
import { RetroalimentacionService } from './retroalimentacion.service';

/**
 * `RetroalimentacionService` con el transporte doblado: valida la solicitud antes de salir y cada respuesta contra
 * `retroalimentacion_expediente.v1` antes de devolverla (fallo cerrado, RET-CONTRATO); leer no escribe.
 */

const LISTA = ListaValida.value as RetroalimentacionExpedienteV1;
const SOLICITUD = SolicitudValida.value as RetroalimentacionSolicitudV1;

function doble(respuesta: (funcion: FuncionContrato, args: Readonly<Record<string, unknown>>) => unknown, disponible = true) {
  const llamadas: { funcion: FuncionContrato; args: Readonly<Record<string, unknown>> }[] = [];
  const transporte: TransporteContrato = {
    disponible,
    llamar: async (funcion, args) => {
      llamadas.push({ funcion, args });
      const r = respuesta(funcion, args);
      if (r instanceof Error) throw r;
      return r;
    },
  };
  TestBed.configureTestingModule({ providers: [{ provide: TRANSPORTE_CONTRATO, useValue: transporte }] });
  return { servicio: TestBed.inject(RetroalimentacionService), llamadas };
}

const itemDe = (s: RetroalimentacionSolicitudV1, cambio: Partial<Item> = {}): Item => ({
  ...(LISTA.items[0] as Item),
  campo: s.campo,
  objetivo_tipo: s.objetivo_tipo,
  objetivo_id: s.objetivo_id,
  objetivo_clave: s.objetivo_clave,
  objetivo_evidencia_id: s.objetivo_evidencia_id,
  veredicto: s.veredicto,
  valor_corregido: s.valor_corregido,
  comentario: s.comentario,
  reemplaza_id: s.reemplaza_id,
  es_propia: true,
  vigente: true,
  ...cambio,
});

describe('RetroalimentacionService', () => {
  it('lista con retroalimentaciones_reporte(p_reporte_id) y valida la respuesta', async () => {
    const { servicio, llamadas } = doble(() => LISTA);
    expect(servicio.disponible).toBe(true);
    await expect(servicio.listar(LISTA.reporte_id)).resolves.toEqual(LISTA);
    expect(llamadas).toEqual([{ funcion: 'retroalimentaciones_reporte', args: { p_reporte_id: LISTA.reporte_id } }]);
  });

  it('rechaza una lista fuera de contrato o de otro reporte (RET-CONTRATO)', async () => {
    const { servicio } = doble((_, args) => (args['p_reporte_id'] === 'otro' ? LISTA : { ...LISTA, items: [{ ...LISTA.items[0], validador_id: 'x' }] }));
    await expect(servicio.listar(LISTA.reporte_id)).rejects.toBeInstanceOf(ErrorContratoRetro);
    const otro = await servicio.listar('otro').catch((e: unknown) => e);
    expect(otro).toBeInstanceOf(ErrorContratoRetro);
    expect((otro as ErrorContratoRetro).detalle).toEqual(['reporte_id distinto del pedido']);
  });

  it('registra con registrar_retroalimentacion(p_solicitud) y devuelve el ítem validado', async () => {
    const { servicio, llamadas } = doble((_, args) => itemDe(args['p_solicitud'] as RetroalimentacionSolicitudV1));
    const item = await servicio.registrar(SOLICITUD);
    expect(item).toMatchObject({ campo: SOLICITUD.campo, veredicto: SOLICITUD.veredicto, es_propia: true });
    expect(llamadas).toEqual([{ funcion: 'registrar_retroalimentacion', args: { p_solicitud: SOLICITUD } }]);
  });

  it('no envía una solicitud fuera de contrato y no acepta un ítem que no corresponde', async () => {
    const { servicio, llamadas } = doble(() => itemDe(SOLICITUD, { es_propia: false }));
    await expect(servicio.registrar({ ...SOLICITUD, fuente: 'ocr' } as RetroalimentacionSolicitudV1)).rejects.toBeInstanceOf(ErrorContratoRetro);
    expect(llamadas).toEqual([]);
    await expect(servicio.registrar(SOLICITUD)).rejects.toBeInstanceOf(ErrorContratoRetro);
    expect(llamadas).toHaveLength(1);
  });

  it('un ítem fuera de contrato también falla cerrado', async () => {
    const { servicio } = doble(() => ({ id: 'no-uuid' }));
    await expect(servicio.registrar(SOLICITUD)).rejects.toBeInstanceOf(ErrorContratoRetro);
  });

  it('propaga el error de la base tal cual (lo traduce quien llama)', async () => {
    const error = Object.assign(new Error('retroalimentacion_limite: 120 por hora'), { code: 'P0001' });
    const { servicio } = doble(() => error, false);
    expect(servicio.disponible).toBe(false);
    await expect(servicio.registrar(SOLICITUD)).rejects.toBe(error);
  });
});

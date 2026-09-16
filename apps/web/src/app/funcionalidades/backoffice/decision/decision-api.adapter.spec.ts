import { TestBed } from '@angular/core/testing';
import type { DecisionRegistradaV1 } from '@contratos/generated/ts/decision_registrada.v1';
import type { DecisionSolicitudV1 } from '@contratos/generated/ts/decision_solicitud.v1';
import { vi } from 'vitest';

import { ApiCustodiaCliente } from '../../../compartido/clientes/api-custodia.cliente';
import { ErrorApi } from '../../../compartido/clientes/api-custodia.logica';
import { BORRADOR_VACIO, ErrorDecisionRegistrada, construirInsert, type ContextoDecision, type DecisionInsert } from '../decision.logica';
import { DecisionApiAdapter, construirSolicitudDecision } from './decision-api.adapter';

/**
 * E10.2 — camino `api` (A2): la fila de `construirInsert` se traduce a `decision_solicitud.v1` sin `reporte_id`
 * (va en la ruta) ni `validador_id` (sale del JWT); se envía a `POST /v1/reportes/{id}/decisiones`; la respuesta
 * `decision_registrada.v1` da `firma.estado` y `sello.estado`; los códigos del contrato llegan como `DEC-*`.
 * `ApiCustodiaCliente` simulado; dobles tipados con los tipos generados.
 */

const REPORTE = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa';
const SCORE = 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb';
const ORIGINAL = 'cccccccc-cccc-4ccc-8ccc-cccccccccccc';
const CLASIFICACION = 'dddddddd-dddd-4ddd-8ddd-dddddddddddd';
const MOTIVO = 'Vehículo detenido sobre el andén peatonal (sintético).';
const EN_REVISION: ContextoDecision = { reporteId: REPORTE, estado: 'en_revision', scoreVigenteId: SCORE, esPropio: false };

function registrada(parcial: Partial<DecisionRegistradaV1> = {}): DecisionRegistradaV1 {
  return {
    decision_id: '99999999-9999-4999-8999-999999999999',
    reporte_id: REPORTE,
    accion: 'rechazar',
    estado_reporte: 'rechazado',
    creado_en: '2026-09-15T10:00:01Z',
    custodia: { evento_id: 41, secuencia: 7, hash: 'f'.repeat(64) },
    firma: { estado: 'firmada', motivo: null, clave_firma_id: 'cccccccc-cccc-4ccc-8ccc-cccccccccccc', huella: 'ab'.repeat(16) },
    sello: { estado: 'pendiente', sello_id: null, proveedor: 'opentimestamps', enviado_a_calendario: false },
    ...parcial,
  };
}

function montar(post: (ruta: string, cuerpo: unknown, esForma: (v: unknown) => boolean) => Promise<unknown>) {
  const cliente = { configurado: true, post: vi.fn(post) };
  TestBed.configureTestingModule({ providers: [{ provide: ApiCustodiaCliente, useValue: cliente }] });
  return { adaptador: TestBed.inject(DecisionApiAdapter), post: cliente.post };
}

async function fallo(promesa: Promise<unknown>): Promise<ErrorDecisionRegistrada> {
  const e = await promesa.then(
    () => null,
    (error: unknown) => error,
  );
  expect(e).toBeInstanceOf(ErrorDecisionRegistrada);
  return e as ErrorDecisionRegistrada;
}

describe('construirSolicitudDecision', () => {
  it('copia solo los campos de decision_solicitud.v1: fuera reporte_id, validador_id, via, creado_en e id', () => {
    const fila: DecisionInsert = {
      ...construirInsert(
        { ...BORRADOR_VACIO, accion: 'aprobar', codigo: 'C.02', literal: 'a', literalRequerido: true, confirmaCodigo: true, motivo: MOTIVO, clasificacionIaId: CLASIFICACION },
        EN_REVISION,
      ),
      validador_id: '0e2e0000-0000-4000-8000-0000000000b1',
      via: 'backoffice',
      creado_en: '2026-09-15T10:00:00Z',
      id: '77777777-7777-4777-8777-777777777777',
    };
    const solicitud: DecisionSolicitudV1 = construirSolicitudDecision(fila);
    expect(solicitud).toEqual({
      accion: 'aprobar',
      motivo: MOTIVO,
      score_id: SCORE,
      clasificacion_ia_id: CLASIFICACION,
      codigo_confirmado: 'C.02',
      literal_confirmado: 'a',
    });
    for (const ajeno of ['reporte_id', 'validador_id', 'via', 'creado_en', 'id', 'cliente_integracion_id']) expect(solicitud).not.toHaveProperty(ajeno);
  });

  it('rechazar/devolver llevan categoria_motivo; devolver sin score envía score_id null; duplicado lleva el original', () => {
    expect(construirSolicitudDecision(construirInsert({ ...BORRADOR_VACIO, accion: 'rechazar', categoria: 'no_es_infraccion', motivo: MOTIVO }, EN_REVISION))).toEqual({
      accion: 'rechazar',
      motivo: MOTIVO,
      score_id: SCORE,
      categoria_motivo: 'no_es_infraccion',
    });
    expect(
      construirSolicitudDecision(
        construirInsert({ ...BORRADOR_VACIO, accion: 'devolver', categoria: 'datos_incompletos', motivo: MOTIVO }, { ...EN_REVISION, estado: 'error_analisis', scoreVigenteId: null }),
      ),
    ).toEqual({ accion: 'devolver', motivo: MOTIVO, score_id: null, categoria_motivo: 'datos_incompletos' });
    expect(construirSolicitudDecision(construirInsert({ ...BORRADOR_VACIO, accion: 'marcar_duplicado', duplicadoDe: ORIGINAL, motivo: MOTIVO }, EN_REVISION))).toEqual({
      accion: 'marcar_duplicado',
      motivo: MOTIVO,
      score_id: SCORE,
      reporte_duplicado_de: ORIGINAL,
      categoria_motivo: 'duplicado',
    });
  });

  it('sin motivo (fila anómala) no se envía nada: DEC-CONTRATO', () => {
    expect(() => construirSolicitudDecision({ reporte_id: REPORTE, accion: 'rechazar' })).toThrow(ErrorDecisionRegistrada);
    try {
      construirSolicitudDecision({ reporte_id: REPORTE, accion: 'rechazar', motivo: null });
    } catch (e) {
      expect((e as ErrorDecisionRegistrada).codigo).toBe('DEC-CONTRATO');
    }
  });
});

describe('DecisionApiAdapter.registrar', () => {
  const fila = () => construirInsert({ ...BORRADOR_VACIO, accion: 'rechazar', categoria: 'no_es_infraccion', motivo: MOTIVO }, EN_REVISION);

  it('POST a /v1/reportes/{reporte_id}/decisiones con el cuerpo del contrato y devuelve firma y sello de la respuesta', async () => {
    const respuesta = registrada();
    const { adaptador, post } = montar(async () => respuesta);
    const resultado = await adaptador.registrar(fila());

    expect(adaptador.via).toBe('api');
    expect(post).toHaveBeenCalledTimes(1);
    const [ruta, cuerpo, esForma] = post.mock.calls[0] as [string, unknown, (v: unknown) => boolean];
    expect(ruta).toBe(`/v1/reportes/${REPORTE}/decisiones`);
    expect(cuerpo).toEqual({ accion: 'rechazar', motivo: MOTIVO, score_id: SCORE, categoria_motivo: 'no_es_infraccion' });
    expect(esForma(respuesta)).toBe(true);
    expect(esForma({ ...respuesta, firma: null })).toBe(false);
    expect(resultado).toEqual({ via: 'api', firma: 'firmada', sello: 'pendiente', registrada: respuesta });
  });

  it('firma pendiente y sello no solicitado se reflejan tal cual (la base es la fuente después)', async () => {
    const respuesta = registrada({
      firma: { estado: 'pendiente', motivo: 'clave_no_registrada', clave_firma_id: null, huella: null },
      sello: { estado: 'no_solicitado', sello_id: null, proveedor: null, enviado_a_calendario: false },
    });
    const { adaptador } = montar(async () => respuesta);
    const resultado = await adaptador.registrar(fila());
    expect(resultado.firma).toBe('pendiente');
    expect(resultado.sello).toBe('no_solicitado');
    expect(resultado.registrada?.firma.motivo).toBe('clave_no_registrada');
  });

  it.each([
    ['decision_no_autorizada', 403, 'DEC-ROL'],
    ['decision_autoevaluacion', 403, 'DEC-AUTOR'],
    ['reporte_no_encontrado', 404, 'DEC-SIN-REPORTE'],
    ['decision_estado_invalido', 409, 'DEC-ESTADO'],
    ['score_desactualizado', 409, 'DEC-SCORE'],
    ['decision_solicitud_invalida', 422, 'DEC-CONTRATO'],
    ['decisiones_score', 422, 'DEC-CONTRATO'],
    ['contrato_invalido', 422, 'DEC-CONTRATO'],
    ['token_invalido', 401, 'DEC-SESION'],
    ['base_datos_no_disponible', 502, 'DEC-SERVIDOR'],
    ['respuesta_invalida', 201, 'DEC-FORMA'],
    ['red', 0, 'DEC-RED'],
    ['api_no_configurada', 0, 'DEC-SIN-API'],
  ])('problem+json %s (%i) → %s sin exponer el código del contrato', async (code, status, esperado) => {
    const { adaptador } = montar(async () => {
      throw new ErrorApi(code, status);
    });
    const e = await fallo(adaptador.registrar(fila()));
    expect(e.codigo).toBe(esperado);
    expect(e.message).not.toContain(code);
    expect(e.message).not.toMatch(/\b(401|403|404|409|422|502)\b/);
  });

  it('una respuesta con otro reporte o otra acción es fallo cerrado DEC-FORMA', async () => {
    const otro = montar(async () => registrada({ reporte_id: ORIGINAL }));
    expect((await fallo(otro.adaptador.registrar(fila()))).codigo).toBe('DEC-FORMA');
    TestBed.resetTestingModule();
    const otraAccion = montar(async () => registrada({ accion: 'aprobar', estado_reporte: 'aprobado' }));
    expect((await fallo(otraAccion.adaptador.registrar(fila()))).codigo).toBe('DEC-FORMA');
  });

  it('un reporte_id que no es uuid no llega a la red', async () => {
    const { adaptador, post } = montar(async () => registrada());
    const e = await fallo(adaptador.registrar({ ...fila(), reporte_id: 'no-es-uuid' }));
    expect(e.codigo).toBe('DEC-DESC');
    expect(post).not.toHaveBeenCalled();
  });
});

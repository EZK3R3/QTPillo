import { describe, expect, it } from 'vitest';

import type { PeticionResumen, RespuestaIntegracion } from '../../../compartido/clientes/integracion-cliente';
import { construirLineaTiempo, type DatosLineaTiempo } from './linea-tiempo-llamada.component';

const peticion: PeticionResumen = {
  transporte: 'mcp',
  tool: 'aprobar',
  destino: 'POST /mcp · tools/call aprobar',
  argumentos: ['motivo', 'numero_expediente'],
  conValidador: true,
};

const respuesta = (parcial: Partial<RespuestaIntegracion> = {}): RespuestaIntegracion => ({
  transporte: 'mcp',
  codigo: null,
  datos: null,
  duracionMs: 42,
  httpEstado: 200,
  ...parcial,
});

const vacia: DatosLineaTiempo = {
  peticion: null,
  respuesta: null,
  auditoria: null,
  auditoriaEsperada: null,
  custodia: null,
  custodiaEsperada: null,
  enCurso: false,
};

const hito = (datos: DatosLineaTiempo, clave: string) => construirLineaTiempo(datos).find((h) => h.clave === clave)!;

describe('línea de tiempo de una llamada', () => {
  it('siempre tiene los cuatro hitos en orden', () => {
    expect(construirLineaTiempo(vacia).map((h) => h.clave)).toEqual(['peticion', 'respuesta', 'auditoria', 'custodia']);
    expect(construirLineaTiempo(vacia).every((h) => h.estado === 'pendiente' || h.estado === 'ausente')).toBe(true);
  });

  it('la petición muestra destino y claves, nunca valores', () => {
    const h = hito({ ...vacia, peticion }, 'peticion');
    expect(h.estado).toBe('ok');
    expect(h.detalle).toContain('tools/call aprobar');
    expect(h.nota).toContain('motivo, numero_expediente');
    expect(h.nota).toContain('con JWT del validador');
  });

  it('la respuesta distingue éxito, error con su código INT-* y la espera', () => {
    expect(hito({ ...vacia, peticion, enCurso: true }, 'respuesta').detalle).toContain('Esperando');
    const ok = hito({ ...vacia, peticion, respuesta: respuesta() }, 'respuesta');
    expect(ok.estado).toBe('ok');
    expect(ok.detalle).toContain('42 ms');
    const error = hito({ ...vacia, peticion, respuesta: respuesta({ codigo: 'validador_invalido', httpEstado: 403 }) }, 'respuesta');
    expect(error.estado).toBe('error');
    expect(error.detalle).toContain('INT-VALIDADOR');
    expect(error.detalle).toContain('HTTP 403');
    expect(error.nota).toContain('validador humano');
  });

  it('la auditoría queda «sin registro» hasta que aparece la fila, y muestra acción, resultado y duración', () => {
    const esperando = hito({ ...vacia, peticion, respuesta: respuesta(), auditoriaEsperada: 'mcp.aprobar' }, 'auditoria');
    expect(esperando.estado).toBe('ausente');
    expect(esperando.detalle).toContain('mcp.aprobar');
    const conFila = hito(
      {
        ...vacia,
        peticion,
        respuesta: respuesta(),
        auditoria: { id: 1, ocurridoEn: '2026-09-22T12:00:00Z', accion: 'mcp.aprobar', clienteIntegracionId: 'c1', objetoTipo: 'reporte', reporteId: 'r1', resultado: 'ok', duracionMs: 30 },
      },
      'auditoria',
    );
    expect(conFila.estado).toBe('ok');
    expect(conFila.detalle).toContain('mcp.aprobar · ok · 30 ms');
  });

  it('la custodia solo se espera cuando la llamada encadena un evento', () => {
    expect(hito({ ...vacia, peticion, respuesta: respuesta() }, 'custodia').detalle).toContain('no encadena custodia');
    const pendiente = hito({ ...vacia, peticion, respuesta: respuesta(), custodiaEsperada: 'decision_registrada' }, 'custodia');
    expect(pendiente.estado).toBe('ausente');
    const encadenada = hito(
      { ...vacia, peticion, respuesta: respuesta(), custodiaEsperada: 'decision_registrada', custodia: { secuencia: 7, accion: 'decision_registrada', actorTipo: 'validador', ocurridoEn: '2026-09-22T12:00:00Z', hash: 'abcdef0123456789' } },
      'custodia',
    );
    expect(encadenada.estado).toBe('ok');
    expect(encadenada.detalle).toContain('#7 decision_registrada');
    expect(encadenada.detalle).toContain('abcdef012345…');
  });
});

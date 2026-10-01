import { describe, expect, it } from 'vitest';

import {
  TAMANO_PAGINA_ENVIOS,
  causaVisibleDesde,
  corto,
  etiquetaCausa,
  etiquetaDestino,
  etiquetaEstadoNotificado,
  etiquetaResultado,
  leerConteos,
  leerEstadisticas,
  leerFilaEnvio,
  leerHistorial,
  leerPagina,
  leerResultadoEnvio,
  leerResultadoLote,
  parametrosListado,
  puedeEnviar,
  puedeReintentar,
  rangoUltimosDias,
} from './envios.logica';

const AVISO = {
  aviso_id: '22222222-2222-2222-2222-222222222222',
  numero_expediente: 'QTP-2026-000123',
  estado_notificado: 'aprobado',
  accion: 'aprobar',
  destino: 'mock',
  resultado: 'pendiente',
  intentos: 2,
  hash_cuerpo: 'c'.repeat(64),
  kid: 'custodia',
  huella: 'a'.repeat(64),
  proximo_intento_en: '2026-10-01T12:05:00+00:00',
  actualizado_en: '2026-10-01T12:00:00+00:00',
  ultimo_error: 'destino_no_disponible',
  clave_privada: 'NO-DEBE-VIAJAR',
};

describe('envios.logica', () => {
  it('lee una fila ignorando campos fuera de la lista', () => {
    const fila = leerFilaEnvio(AVISO);
    expect(fila).not.toBeNull();
    expect(fila).toMatchObject({
      avisoId: AVISO.aviso_id,
      numeroExpediente: 'QTP-2026-000123',
      resultado: 'pendiente',
      intentos: 2,
    });
    expect(Object.keys(fila ?? {})).not.toContain('clave_privada');
  });

  it('descarta lo que no tiene la forma mínima', () => {
    expect(leerFilaEnvio(null)).toBeNull();
    expect(leerFilaEnvio({ numero_expediente: 'QTP-2026-000123' })).toBeNull();
    expect(leerFilaEnvio('texto')).toBeNull();
  });

  it('lee conteos y pagina tolerando basura', () => {
    expect(leerConteos({ enviados: 3, no_enviados: 1, pendientes: 2 })).toEqual({ enviados: 3, noEnviados: 1, pendientes: 2 });
    expect(leerConteos(null)).toEqual({ enviados: 0, noEnviados: 0, pendientes: 0 });
    const pagina = leerPagina({ items: [AVISO, { raro: true }], siguiente_cursor: 'abc' });
    expect(pagina.filas).toHaveLength(1);
    expect(pagina.siguienteCursor).toBe('abc');
  });

  it('etiquetas en español y sin la palabra «prueba» en el destino simulado', () => {
    expect(etiquetaResultado('no_enviado')).toBe('No enviado');
    expect(etiquetaEstadoNotificado('duplicado')).toBe('Duplicado');
    expect(etiquetaDestino('mock')).toBe('Simulado');
    expect(etiquetaDestino('real')).toBe('SSDD/Dei');
    expect(`${etiquetaDestino('mock')} ${etiquetaDestino('real')}`.toLowerCase()).not.toContain('prueba');
  });

  it('pagina de a ocho filas y arma los parámetros del listado', () => {
    const parametros = parametrosListado({ resultado: 'enviado', destino: null, cursor: 'x' });
    expect(TAMANO_PAGINA_ENVIOS).toBe(8);
    expect(parametros.get('limite')).toBe('8');
    expect(parametros.get('resultado')).toBe('enviado');
    expect(parametros.get('cursor')).toBe('x');
    expect(parametros.get('destino')).toBeNull();
  });

  it('acorta identificadores largos para la tabla', () => {
    expect(corto('a'.repeat(64))).toBe(`${'a'.repeat(10)}…`);
    expect(corto(null)).toBe('—');
  });

  it('decide qué acciones manuales ofrece cada fila', () => {
    const base = leerFilaEnvio(AVISO);
    expect(base).not.toBeNull();
    expect(puedeEnviar({ ...base!, resultado: 'pendiente' })).toBe(true);
    expect(puedeEnviar({ ...base!, resultado: 'no_enviado' })).toBe(false);
    expect(puedeReintentar({ ...base!, resultado: 'no_enviado', intentos: 3 })).toBe(true);
    expect(puedeReintentar({ ...base!, resultado: 'pendiente', intentos: 0 })).toBe(false);
    expect(puedeReintentar({ ...base!, resultado: 'pendiente', intentos: 1 })).toBe(true);
    expect(puedeReintentar({ ...base!, resultado: 'enviado', intentos: 1 })).toBe(false);
  });

  it('normaliza la causa visible sin eco de secretos', () => {
    expect(causaVisibleDesde('timeout after 5000ms')).toBe('timeout');
    expect(causaVisibleDesde('api_key=secreta')).toBe('desconocido');
    expect(causaVisibleDesde(null)).toBe('desconocido');
    expect(etiquetaCausa('timeout')).toBe('Tiempo de espera agotado');
    expect(etiquetaCausa(null)).toBe('—');
  });

  it('lee el resultado de un lote y el historial con origen distinguido', () => {
    const lote = leerResultadoLote({
      lote_id: 'lote-1',
      resultados: [
        { aviso_id: 'a', ok: true, http_status: 200, causa_visible: null, motivo: null },
        { aviso_id: 'b', ok: false, http_status: 500, causa_visible: 'destino_no_disponible', motivo: null },
      ],
    });
    expect(lote.loteId).toBe('lote-1');
    expect(lote.resultados).toHaveLength(2);
    expect(leerResultadoEnvio({ ok: true })).toBeNull();
    expect(leerResultadoEnvio({})).toBeNull();

    const historial = leerHistorial({
      aviso_id: 'a',
      items: [
        { origen: 'auto', intento_n: 3, iniciado_en: 'x', ok: false, http_status: 500, causa_visible: 'red' },
        { origen: 'manual', iniciado_en: 'y', ok: true, http_status: 200, actor_sub: 'uid', actor_rol: 'validador', accion: 'reintentar' },
      ],
    });
    expect(historial.map((h) => h.origen)).toEqual(['auto', 'manual']);
    expect(historial[1]?.actorSub).toBe('uid');
  });

  it('lee las estadísticas y el rango inicial de presentación', () => {
    const datos = leerEstadisticas({
      pendientes: 1,
      enviados: 2,
      fallidos: 1,
      por_destino: [{ destino: 'mock', count: 2 }],
      por_causa: [{ causa: 'timeout', count: 1 }],
    });
    expect(datos).toMatchObject({ pendientes: 1, enviados: 2, fallidos: 1 });
    expect(datos.porDestino).toEqual([{ etiqueta: 'mock', count: 2 }]);
    expect(datos.porCausa).toEqual([{ etiqueta: 'timeout', count: 1 }]);
    expect(leerEstadisticas(null)).toMatchObject({ pendientes: 0, enviados: 0, fallidos: 0 });

    const rango = rangoUltimosDias(30, new Date('2026-10-31T00:00:00Z'));
    expect(rango.hasta).toBe('2026-10-31T00:00:00.000Z');
    expect(rango.desde).toBe('2026-10-01T00:00:00.000Z');
  });
});
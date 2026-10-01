import { describe, expect, it } from 'vitest';

import {
  TAMANO_PAGINA_ENVIOS,
  corto,
  etiquetaDestino,
  etiquetaEstadoNotificado,
  etiquetaResultado,
  leerConteos,
  leerFilaEnvio,
  leerPagina,
  parametrosListado,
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
});
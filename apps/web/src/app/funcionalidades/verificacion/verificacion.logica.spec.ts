import { Constants } from '@contratos/generated/database.types';

import { HASH_CABEZA, VERIFICACION_INTEGRA, VERIFICACION_PURGADA, VERIFICACION_ROTA } from './verificacion.fixtures';
import {
  AYUDA_VERIFICACION,
  ETIQUETA_ACCION,
  ETIQUETA_ACTOR,
  ETIQUETA_ESTADO_SELLO,
  ETIQUETA_PROVEEDOR_SELLO,
  ETIQUETA_TIPO_EVIDENCIA,
  clasificarError,
  contarEventos,
  contarMovimientos,
  esExpedienteValido,
  esVerificacionExpediente,
  etiquetar,
  formatearDia,
  formatearDiaDeInstante,
  formatearMinuto,
  formatearTamano,
  fraseIntegridad,
  normalizarExpediente,
  urlVerificacion,
} from './verificacion.logica';

/** Copia profunda editable de un fixture para romperlo a propósito. */
const copia = (valor: unknown): Record<string, unknown> => JSON.parse(JSON.stringify(valor)) as Record<string, unknown>;

describe('normalizarExpediente / esExpedienteValido', () => {
  it('acepta el número tal cual', () => {
    expect(normalizarExpediente('QTP-2026-000342')).toBe('QTP-2026-000342');
    expect(esExpedienteValido('QTP-2026-000342')).toBe(true);
  });

  it('extrae el número de la URL completa pegada o leída del QR', () => {
    expect(normalizarExpediente('https://qtpillo.quipux.com/verificar/QTP-2026-000342')).toBe('QTP-2026-000342');
    expect(normalizarExpediente('http://localhost:4200/verificar/qtp-2026-000342?origen=qr#x')).toBe('QTP-2026-000342');
    expect(normalizarExpediente('  Mira: https://qtpillo.quipux.com/verificar/QTP-2026-000342  ')).toBe('QTP-2026-000342');
  });

  it('pasa minúsculas a mayúsculas, recorta espacios y corrige guiones tipográficos', () => {
    expect(normalizarExpediente('  qtp-2026-000342\n')).toBe('QTP-2026-000342');
    expect(normalizarExpediente('QTP–2026—000342')).toBe('QTP-2026-000342');
  });

  it('la basura no pasa la validación', () => {
    for (const basura of ['', '   ', 'QTP-26-42', 'QTP-2026-0003421', 'XYZ-2026-000342', 'https://ejemplo.invalid/otra/QTP-2026-000342x', '<script>', null, undefined]) {
      expect(esExpedienteValido(normalizarExpediente(basura)), String(basura)).toBe(false);
    }
    expect(esExpedienteValido('qtp-2026-000342')).toBe(false);
  });
});

describe('esVerificacionExpediente (forma de la migración 18)', () => {
  it('acepta los fixtures íntegro, roto y purgado', () => {
    expect(esVerificacionExpediente(VERIFICACION_INTEGRA)).toBe(true);
    expect(esVerificacionExpediente(VERIFICACION_ROTA)).toBe(true);
    expect(esVerificacionExpediente(VERIFICACION_PURGADA)).toBe(true);
  });

  it('acepta una cadena sin eventos (cabeza y fechas nulas)', () => {
    const d = copia(VERIFICACION_INTEGRA);
    d['cadena'] = { integra: true, eventos: 0, hash_genesis: '0'.repeat(64), hash_cabeza: null, primer_evento_en: null, ultimo_evento_en: null, eventos_detalle: [] };
    d['firma'] = { clave_firma_id: null, huella: null, eventos_firmados: 0 };
    expect(esVerificacionExpediente(d)).toBe(true);
  });

  it('rechaza campos extra en cualquier nivel', () => {
    expect(esVerificacionExpediente({ ...VERIFICACION_INTEGRA, placa: 'ABC123' })).toBe(false);
    const evidencia = copia(VERIFICACION_INTEGRA);
    (evidencia['evidencias'] as Record<string, unknown>[])[0]['ruta'] = 'uid/reporte/foto.jpg';
    expect(esVerificacionExpediente(evidencia)).toBe(false);
    const evento = copia(VERIFICACION_INTEGRA);
    ((evento['cadena'] as Record<string, unknown>)['eventos_detalle'] as Record<string, unknown>[])[0]['payload'] = { lat: 6.2 };
    expect(esVerificacionExpediente(evento)).toBe(false);
    const firma = copia(VERIFICACION_INTEGRA);
    (firma['firma'] as Record<string, unknown>)['actor_id'] = 'x';
    expect(esVerificacionExpediente(firma)).toBe(false);
  });

  it('rechaza campos faltantes o mal tipados', () => {
    const { cadena: _cadena, ...sinCadena } = VERIFICACION_INTEGRA;
    expect(esVerificacionExpediente(sinCadena)).toBe(false);
    const sinHuella = copia(VERIFICACION_INTEGRA);
    delete (sinHuella['firma'] as Record<string, unknown>)['huella'];
    expect(esVerificacionExpediente(sinHuella)).toBe(false);
    expect(esVerificacionExpediente({ ...VERIFICACION_INTEGRA, recibido_en: '2026-09-05T14:32:10Z' })).toBe(false);
    expect(esVerificacionExpediente({ ...VERIFICACION_INTEGRA, decision_final_en: '2026-09-05T14:32Z' })).toBe(false);
    expect(esVerificacionExpediente({ ...VERIFICACION_INTEGRA, numero_expediente: 'QTP-1' })).toBe(false);
    const hashCorto = copia(VERIFICACION_INTEGRA);
    (hashCorto['evidencias'] as Record<string, unknown>[])[0]['sha256'] = 'abc';
    expect(esVerificacionExpediente(hashCorto)).toBe(false);
    const integraTexto = copia(VERIFICACION_INTEGRA);
    (integraTexto['cadena'] as Record<string, unknown>)['integra'] = 'true';
    expect(esVerificacionExpediente(integraTexto)).toBe(false);
    for (const valor of [null, undefined, 'texto', 42, [], [VERIFICACION_INTEGRA]]) expect(esVerificacionExpediente(valor)).toBe(false);
  });
});

describe('etiquetas de los enums', () => {
  const casos = [
    ['accion_custodia', ETIQUETA_ACCION, Constants.public.Enums.accion_custodia],
    ['actor_tipo', ETIQUETA_ACTOR, Constants.public.Enums.actor_tipo],
    ['tipo_evidencia', ETIQUETA_TIPO_EVIDENCIA, Constants.public.Enums.tipo_evidencia],
    ['proveedor_sello', ETIQUETA_PROVEEDOR_SELLO, Constants.public.Enums.proveedor_sello],
    ['estado_sello', ETIQUETA_ESTADO_SELLO, Constants.public.Enums.estado_sello],
  ] as const;

  for (const [nombre, mapa, valores] of casos) {
    it(`${nombre}: una etiqueta por valor del enum generado, ni más ni menos`, () => {
      expect(Object.keys(mapa).sort()).toEqual([...valores].sort());
      for (const valor of valores) {
        const e = etiquetar(mapa, valor);
        expect(e.crudo).toBe(false);
        expect(e.texto.length).toBeGreaterThan(0);
        expect(e.texto).not.toMatch(/[!¡]|score|puntaje/i);
      }
    });
  }

  it('un valor desconocido se devuelve crudo', () => {
    expect(etiquetar(ETIQUETA_ACCION, 'accion_futura')).toEqual({ texto: 'accion_futura', crudo: true });
    expect(etiquetar(ETIQUETA_ACCION, 'toString')).toEqual({ texto: 'toString', crudo: true });
  });

  it('la imagen adaptada se nombra por su propósito («Imagen protegida», no «Redactada»)', () => {
    expect(etiquetar(ETIQUETA_TIPO_EVIDENCIA, 'redactada')).toEqual({ texto: 'Imagen protegida', crudo: false });
  });
});

describe('formatos es-CO en hora de Colombia', () => {
  it('instante al minuto en America/Bogota', () => {
    expect(formatearMinuto('2026-09-05T14:32Z')).toBe('05 de sept de 2026, 09:32');
    // 03:15 UTC del 6 es 22:15 del 5 en Bogotá.
    expect(formatearMinuto('2026-09-06T03:15Z')).toBe('05 de sept de 2026, 22:15');
    expect(formatearMinuto(null)).toBe('—');
    expect(formatearMinuto('basura')).toBe('—');
  });

  it('fecha de decisión al día sin desplazarla de zona', () => {
    expect(formatearDia('2026-09-05')).toBe('05 de sept de 2026');
    expect(formatearDia('2026-01-01')).toBe('01 de ene de 2026');
    expect(formatearDia(null)).toBe('—');
    expect(formatearDia('2026-09-05T10:00Z')).toBe('—');
  });

  it('día de un instante (sello confirmado) en America/Bogota', () => {
    expect(formatearDiaDeInstante('2026-09-06T03:15:22.120394+00:00')).toBe('05 de sept de 2026');
  });

  it('tamaño legible con coma decimal', () => {
    expect(formatearTamano(512)).toBe('512 B');
    expect(formatearTamano(41_943)).toBe('41,0 kB');
    expect(formatearTamano(1_488_977)).toBe('1,42 MB');
    expect(formatearTamano(-1)).toBe('—');
  });
});

describe('frase de integridad y utilidades', () => {
  it('voz ciudadana sin hash ni nombres de algoritmo y sin punto de ruptura inventado', () => {
    expect(fraseIntegridad(VERIFICACION_INTEGRA.cadena)).toBe('Cadena íntegra: 9 movimientos revisados por el sistema.');
    expect(fraseIntegridad({ integra: true, eventos: 0, hash_cabeza: null })).toBe('Cadena íntegra: 0 movimientos revisados por el sistema.');
    expect(fraseIntegridad(VERIFICACION_INTEGRA.cadena)).not.toMatch(/hash|cabeza/i);
    const rota = fraseIntegridad(VERIFICACION_ROTA.cadena);
    expect(rota).toMatch(/^Cadena rota: /);
    expect(rota).not.toMatch(/#\d|ruptura/i);
    expect(rota).not.toMatch(/hash|cabeza/i);
    expect(contarEventos(1)).toBe('1 evento');
    expect(HASH_CABEZA).toHaveLength(64);
  });

  it('cuenta movimientos con singular y plural', () => {
    expect(contarMovimientos(0)).toBe('0 movimientos');
    expect(contarMovimientos(1)).toBe('1 movimiento');
    expect(contarMovimientos(2)).toBe('2 movimientos');
  });

  it('la ayuda ciudadana tiene las seis secciones en orden', () => {
    expect(AYUDA_VERIFICACION.map((s) => s.titulo)).toEqual([
      'Qué ves en esta pantalla',
      'Estado y actividad',
      'Evidencias y huellas',
      'Firma',
      'Sellos de tiempo',
      'Referencia para consultas',
    ]);
    for (const seccion of AYUDA_VERIFICACION) expect(seccion.parrafos.length).toBeGreaterThan(0);
  });

  it('URL pública de verificación', () => {
    expect(urlVerificacion('https://qtpillo.quipux.com', 'QTP-2026-000342')).toBe('https://qtpillo.quipux.com/verificar/QTP-2026-000342');
  });

  it('clasifica errores de red y del servidor', () => {
    expect(clasificarError({ message: 'TypeError: Failed to fetch' }, 'QTP-2026-000342', true)).toEqual({ estado: 'sin_conexion', numero: 'QTP-2026-000342', codigo: 'VER-RED' });
    expect(clasificarError({ message: 'cualquier cosa' }, 'QTP-2026-000342', false).estado).toBe('sin_conexion');
    expect(clasificarError({ message: 'permission denied' }, 'QTP-2026-000342', true)).toEqual({ estado: 'error', numero: 'QTP-2026-000342', codigo: 'VER-SRV' });
  });
});

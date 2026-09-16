import { PRESENTACION_ESTADOS, presentarEstado, type EstadoReporte } from './estados';

const ESTADOS: EstadoReporte[] = [
  'recibido',
  'en_analisis',
  'error_analisis',
  'descartado',
  'en_revision',
  'aprobado',
  'rechazado',
  'devuelto',
  'duplicado',
  'purgado',
];

describe('presentarEstado (§5.1)', () => {
  it('cubre los diez estados del enum con etiqueta y tono', () => {
    for (const estado of ESTADOS) {
      const p = presentarEstado(estado);
      expect(p).toEqual(PRESENTACION_ESTADOS[estado]);
      expect(p.etiqueta.length).toBeGreaterThan(0);
      expect(p.etiqueta).not.toMatch(/[!¡]/);
    }
  });

  it('descartado y duplicado son neutros: nunca una acusación', () => {
    expect(presentarEstado('descartado')).toEqual({ tono: 'neutral', etiqueta: 'No verificable' });
    expect(presentarEstado('duplicado').tono).toBe('neutral');
    expect(presentarEstado('purgado').tono).toBe('neutral');
  });

  it('mapea las familias de color del documento de diseño', () => {
    expect(presentarEstado('recibido').tono).toBe('info');
    expect(presentarEstado('en_analisis').tono).toBe('info');
    expect(presentarEstado('en_revision').tono).toBe('warning');
    expect(presentarEstado('devuelto').tono).toBe('warning');
    expect(presentarEstado('aprobado').tono).toBe('success');
    expect(presentarEstado('rechazado').tono).toBe('danger');
    expect(presentarEstado('error_analisis').tono).toBe('danger');
  });

  it('un estado desconocido o nulo se presenta neutro y sin romper', () => {
    expect(presentarEstado(null)).toEqual({ tono: 'neutral', etiqueta: 'Sin estado' });
    expect(presentarEstado(undefined).tono).toBe('neutral');
    expect(presentarEstado('inventado').tono).toBe('neutral');
  });
});

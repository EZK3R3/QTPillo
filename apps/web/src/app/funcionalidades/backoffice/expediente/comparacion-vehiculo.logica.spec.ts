import {
  atributosDiscrepantes,
  ETIQUETA_FICHA_SIMULADA,
  leerComparacionVehiculo,
  presentarComparacion,
  type ComparacionVehiculo,
} from './comparacion-vehiculo.logica';

/**
 * CA-runt-comparador-alerta · presentación pura del comparador. El servidor ya
 * decidió; el front solo presenta. La ficha registral se etiqueta `(registral, simulado)`.
 */

const COMPARACION: ComparacionVehiculo = {
  color: { observado: 'rojo', registral: 'ROJO', resultado: 'coincide', confianzas: { observado: 0.9, registral: null } },
  marca: { observado: 'mazda', registral: 'TOYOTA', resultado: 'discrepa', confianzas: { observado: 0.8, registral: null } },
  clase: { observado: 'automovil', registral: 'AUTOMOVIL', resultado: 'coincide', confianzas: { observado: 0.9, registral: null } },
  fuente_ficha: 'mock',
};

describe('comparacion-vehiculo.logica', () => {
  it('lee la forma de comparacion_vehiculo.v1 y descarta lo que no la cumple', () => {
    expect(leerComparacionVehiculo(COMPARACION)).toEqual(COMPARACION);
    expect(leerComparacionVehiculo(null)).toBeNull();
    expect(leerComparacionVehiculo({ color: { resultado: 'no_coincide' }, marca: {}, fuente_ficha: 'mock' })).toBeNull();
    expect(leerComparacionVehiculo({ color: {}, marca: {} })).toBeNull();
  });

  it('presenta registral vs observado por atributo con la etiqueta simulada', () => {
    const filas = presentarComparacion(COMPARACION);
    expect(filas.map((f) => f.atributo)).toEqual(['color', 'marca', 'clase']);
    expect(filas[0].registral).toBe('ROJO');
    expect(filas[0].observado).toBe('rojo');
    expect(filas[1].resultado).toBe('discrepa');
    expect(filas[0].confianzaObservado).not.toBeNull();
    expect(ETIQUETA_FICHA_SIMULADA).toBe('(registral, simulado)');
  });

  it('lista los atributos discrepantes en orden fijo', () => {
    expect(atributosDiscrepantes(COMPARACION)).toEqual(['marca']);
    expect(atributosDiscrepantes(null)).toEqual([]);
  });

  it('sin discrepancia no devuelve atributos', () => {
    const soloCoincide: ComparacionVehiculo = {
      ...COMPARACION,
      marca: { observado: 'toyota', registral: 'TOYOTA', resultado: 'coincide', confianzas: null },
    };
    expect(atributosDiscrepantes(soloCoincide)).toEqual([]);
  });
});

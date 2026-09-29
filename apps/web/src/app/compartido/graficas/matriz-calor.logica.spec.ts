import {
  MAXIMO_CLASES_CALOR,
  TEXTO_SUPRIMIDO,
  clasificarMatriz,
  cortesCalor,
  repartirPasos,
  textoCelda,
  valoresMatriz,
  type EjeMatriz,
} from './matriz-calor.logica';

const eje = (...claves: string[]): EjeMatriz[] => claves.map((clave) => ({ clave, etiqueta: clave.toUpperCase() }));

describe('cortesCalor y repartirPasos', () => {
  it('cuantiles de igual número de celdas solo sobre valores > 0, como mucho 6 y sin repetir', () => {
    expect(MAXIMO_CLASES_CALOR).toBe(6);
    expect(cortesCalor([])).toEqual([]);
    expect(cortesCalor([0, 0, Number.NaN, -3])).toEqual([]);
    expect(cortesCalor([5, 5, 5])).toEqual([5]);
    expect(cortesCalor([1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12])).toEqual([2, 4, 6, 8, 10, 12]);
    // Tres valores distintos piden tres clases, pero dos cuantiles caen en el mismo 1: se funden.
    expect(cortesCalor([1, 1, 1, 1, 2, 9])).toEqual([1, 9]);
    expect(cortesCalor([1, 2, 3, 4], 2)).toEqual([2, 4]);
  });

  it('reparte los pasos de la rampa a lo ancho: 1 clase = paso medio-alto; 6 clases = los seis', () => {
    expect(repartirPasos(0)).toEqual([]);
    expect(repartirPasos(1)).toEqual([4]);
    expect(repartirPasos(2)).toEqual([1, 6]);
    expect(repartirPasos(3)).toEqual([1, 4, 6]);
    expect(repartirPasos(6)).toEqual([1, 2, 3, 4, 5, 6]);
  });
});

describe('textoCelda', () => {
  it('entero con punto de miles, tasa en porcentaje, oculto y sin dato en texto', () => {
    expect(textoCelda(1240, 'entero')).toBe('1.240');
    expect(textoCelda(0.5, 'porcentaje')).toBe('50,0 %');
    expect(textoCelda(0, 'entero')).toBe('0');
    expect(textoCelda('suprimido', 'entero')).toBe(TEXTO_SUPRIMIDO);
    expect(textoCelda(null, 'entero')).toBe('—');
    expect(textoCelda(Number.NaN, 'entero')).toBe('—');
  });
});

describe('valoresMatriz', () => {
  it('alinea conteos sueltos con filas × columnas; un par ausente toma el faltante (0 por defecto)', () => {
    const conteos = [
      { fila: 'C.02', columna: 'C.02', valor: 7 },
      { fila: 'C.02', columna: 'C.14', valor: 1 },
      { fila: 'C.14', columna: 'C.14', valor: 'suprimido' as const },
    ];
    expect(valoresMatriz(conteos, eje('C.02', 'C.14'), eje('C.02', 'C.14'))).toEqual([
      [7, 1],
      [0, 'suprimido'],
    ]);
    expect(valoresMatriz(conteos, eje('C.02', 'C.14'), eje('C.02', 'C.14'), null)[1]![0]).toBeNull();
  });
});

describe('clasificarMatriz (GR-06)', () => {
  it('las clases salen de los valores > 0; el 0 va aparte, lo oculto con su tipo y lo que falta es sin dato', () => {
    const filas = eje('a', 'b');
    const columnas = eje('x', 'y', 'z');
    const m = clasificarMatriz(filas, columnas, [
      [0, 3, 'suprimido'],
      [12, null],
    ]);
    expect(m.clases).toEqual([
      { paso: 1, min: 3, max: 3, etiqueta: '3' },
      { paso: 6, min: 12, max: 12, etiqueta: '12' },
    ]);
    expect(m.celdas.map((fila) => fila.map((c) => [c.tipo, c.paso, c.texto]))).toEqual([
      [
        ['cero', null, '0'],
        ['clase', 1, '3'],
        ['suprimida', null, 'Oculto'],
      ],
      [
        ['clase', 6, '12'],
        ['sin_dato', null, '—'],
        ['sin_dato', null, '—'],
      ],
    ]);
    expect([m.ceros, m.suprimidas, m.sinDato]).toEqual([1, 1, 2]);
    expect(m.celdas[1]![0]).toMatchObject({ fila: 'b', columna: 'x', valor: 12 });
  });

  it('con muchos valores usa los seis pasos y cada clase declara su rango para la leyenda', () => {
    const valores = [Array.from({ length: 12 }, (_, i) => i + 1)];
    const m = clasificarMatriz(eje('f'), eje(...valores[0]!.map(String)), valores);
    expect(m.clases.map((k) => [k.paso, k.etiqueta])).toEqual([
      [1, '1–2'],
      [2, '3–4'],
      [3, '5–6'],
      [4, '7–8'],
      [5, '9–10'],
      [6, '11–12'],
    ]);
    expect(m.celdas[0]!.map((c) => c.paso)).toEqual([1, 1, 2, 2, 3, 3, 4, 4, 5, 5, 6, 6]);
  });

  it('en porcentaje, un negativo no es calor (sin dato) y sin filas no hay clases', () => {
    const m = clasificarMatriz(eje('f'), eje('a', 'b', 'c'), [[0.25, 0.5, -1]], 'porcentaje');
    expect(m.clases.map((k) => k.etiqueta)).toEqual(['25,0 %', '50,0 %']);
    expect(m.celdas[0]![2]!.tipo).toBe('sin_dato');
    expect(clasificarMatriz([], eje('a'), [])).toEqual({ celdas: [], clases: [], ceros: 0, suprimidas: 0, sinDato: 0 });
  });
});

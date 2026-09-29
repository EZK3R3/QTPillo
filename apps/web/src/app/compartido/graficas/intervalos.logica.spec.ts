import {
  MARCAS_LOG_MS,
  ROTULO_IC,
  atributoSerie,
  dibujarFilas,
  dominioIntervalos,
  formatearMs,
  formatearValor,
  marcasEje,
  posicion,
  textoMarca,
  type FilaIntervalos,
} from './intervalos.logica';

const tasa = (clave: string, punto: number | null, desde: number | null, hasta: number | null): FilaIntervalos => ({
  clave,
  etiqueta: clave,
  marcas: [{ serie: 0, punto, desde, hasta }],
});

const etapa = (clave: string, p50: number, p95: number): FilaIntervalos => ({
  clave,
  etiqueta: clave,
  marcas: [
    { serie: 0, punto: p50, desde: p50, hasta: p95 },
    { serie: 0, punto: p95, hueco: true },
  ],
});

describe('dominioIntervalos', () => {
  it('lineal en porcentaje: 0..1 salvo que los datos se salgan; fijo manda', () => {
    expect(dominioIntervalos([tasa('a', 0.4, 0.2, 0.6)], 'lineal', 'porcentaje')).toEqual({ min: 0, max: 1 });
    expect(dominioIntervalos([], 'lineal', 'porcentaje')).toEqual({ min: 0, max: 1 });
    expect(dominioIntervalos([tasa('a', 1.3, 1.1, 1.4)], 'lineal', 'porcentaje')).toEqual({ min: 0, max: 2 });
    expect(dominioIntervalos([tasa('a', 0.4, 0.2, 0.6)], 'lineal', 'porcentaje', { min: 0.2, max: 0.8 })).toEqual({ min: 0.2, max: 0.8 });
  });

  it('lineal en número: techo redondo, incluye negativos y nunca queda vacío', () => {
    expect(dominioIntervalos([tasa('a', 37, 20, 43)], 'lineal', 'numero')).toEqual({ min: 0, max: 50 });
    expect(dominioIntervalos([tasa('a', 0.37, 0.2, 0.37)], 'lineal', 'numero')).toEqual({ min: 0, max: 0.5 });
    expect(dominioIntervalos([tasa('a', 1000, null, null)], 'lineal', 'numero')).toEqual({ min: 0, max: 1000 });
    expect(dominioIntervalos([tasa('a', -5, -8, -1)], 'lineal', 'numero')).toEqual({ min: -8, max: 1 });
    expect(dominioIntervalos([], 'lineal', 'numero')).toEqual({ min: 0, max: 1 });
    expect(dominioIntervalos([], 'lineal', 'numero', { min: 5, max: 5 })).toEqual({ min: 5, max: 6 });
  });

  it('log de latencias: se ajusta a las marcas 10 ms…10 min que contienen los datos; fuera de ellas, potencias de 10', () => {
    expect(MARCAS_LOG_MS).toEqual([10, 100, 1000, 10000, 60000, 600000]);
    expect(dominioIntervalos([etapa('a', 120, 850), etapa('b', 1500, 4200)], 'log', 'ms')).toEqual({ min: 100, max: 10000 });
    expect(dominioIntervalos([etapa('a', 3, 40)], 'log', 'ms')).toEqual({ min: 1, max: 100 });
    expect(dominioIntervalos([etapa('a', 50_000, 900_000)], 'log', 'ms')).toEqual({ min: 10000, max: 1_000_000 });
    expect(dominioIntervalos([], 'log', 'ms')).toEqual({ min: 10, max: 600000 });
    expect(dominioIntervalos([etapa('a', 100, 100)], 'log', 'ms')).toEqual({ min: 100, max: 1000 });
    // Los no positivos no caben en log y un mínimo fijo ≤ 0 se corrige.
    expect(dominioIntervalos([tasa('a', 0, -1, 200)], 'log', 'ms', { min: 0 })).toEqual({ min: 10, max: 1000 });
  });
});

describe('posicion y marcasEje', () => {
  it('lineal y log en % del ancho, recortados a los bordes; null si no es finito o no cabe en log', () => {
    expect(posicion(0.25, { min: 0, max: 1 }, 'lineal')).toBe(25);
    expect(posicion(2, { min: 0, max: 1 }, 'lineal')).toBe(100);
    expect(posicion(-1, { min: 0, max: 1 }, 'lineal')).toBe(0);
    expect(posicion(1000, { min: 10, max: 100_000 }, 'log')).toBeCloseTo(50, 10);
    expect(posicion(0, { min: 10, max: 1000 }, 'log')).toBeNull();
    expect(posicion(null, { min: 0, max: 1 }, 'lineal')).toBeNull();
    expect(posicion(undefined, { min: 0, max: 1 }, 'lineal')).toBeNull();
    expect(posicion(Number.NaN, { min: 0, max: 1 }, 'lineal')).toBeNull();
  });

  it('eje lineal con cinco marcas y eje log con las marcas de latencia del dominio', () => {
    expect(marcasEje({ min: 0, max: 1 }, 'lineal', 'porcentaje').map((m) => [m.posicion, m.etiqueta])).toEqual([
      [0, '0,0 %'],
      [25, '25,0 %'],
      [50, '50,0 %'],
      [75, '75,0 %'],
      [100, '100,0 %'],
    ]);
    expect(marcasEje({ min: 10, max: 600_000 }, 'log', 'ms').map((m) => m.etiqueta)).toEqual(['10 ms', '100 ms', '1 s', '10 s', '1 min', '10 min']);
    // Sin marcas de latencia dentro del dominio quedan los dos extremos.
    expect(marcasEje({ min: 1_000_000, max: 10_000_000 }, 'log', 'ms').map((m) => m.posicion)).toEqual([0, 100]);
  });
});

describe('formatos y texto', () => {
  it('milisegundos legibles en es-CO', () => {
    expect(formatearMs(850.4)).toBe('850 ms');
    expect(formatearMs(1000)).toBe('1 s');
    expect(formatearMs(2500)).toBe('2,5 s');
    expect(formatearMs(60_000)).toBe('1 min');
    expect(formatearMs(90_000)).toBe('1,5 min');
  });

  it('valor por formato; no finito → «—»', () => {
    expect(formatearValor(0.8421, 'porcentaje')).toBe('84,2 %');
    expect(formatearValor(1240, 'ms')).toBe('1,2 s');
    expect(formatearValor(12, 'numero')).toBe('12');
    expect(formatearValor(0.875, 'numero')).toBe('0,88');
    expect(formatearValor(null, 'numero')).toBe('—');
  });

  it('textoMarca con IC, sin IC y sin dato', () => {
    expect(textoMarca({ serie: 0, punto: 0.82, desde: 0.71, hasta: 0.9 }, 'porcentaje')).toBe('82,0 % (IC 95 %: 71,0 %–90,0 %)');
    expect(textoMarca({ serie: 1, punto: 1500 }, 'ms')).toBe('1,5 s');
    expect(textoMarca({ serie: 0, punto: null, desde: 0.1, hasta: 0.2 }, 'porcentaje')).toBe('Sin dato');
  });

  it('el rótulo del intervalo se cambia, se deja sin nombre o se omite (una mancuerna p50–p95 no es un IC)', () => {
    const marca = { serie: 0, punto: 0.82, desde: 0.71, hasta: 0.9 } as const;
    expect(ROTULO_IC).toBe('IC 95 %');
    expect(textoMarca(marca, 'porcentaje', 'IC 99 %')).toBe('82,0 % (IC 99 %: 71,0 %–90,0 %)');
    expect(textoMarca(marca, 'porcentaje', '')).toBe('82,0 % (71,0 %–90,0 %)');
    expect(textoMarca(marca, 'porcentaje', null)).toBe('82,0 %');
    const [fila] = dibujarFilas([etapa('vlm', 100, 1000)], { min: 10, max: 10_000 }, 'log', 'ms', null);
    expect(fila!.texto).toBe('100 ms · 1 s');
  });

  it('atributoSerie: 0..4 y c para el contexto', () => {
    expect(atributoSerie(3)).toBe('3');
    expect(atributoSerie('contexto')).toBe('c');
  });
});

describe('dibujarFilas', () => {
  it('posiciona punto e intervalo (ordenado aunque llegue al revés) y arma el texto si la fila no lo trae', () => {
    const [fila] = dibujarFilas([tasa('recaptura', 0.5, 0.75, 0.25)], { min: 0, max: 1 }, 'lineal', 'porcentaje');
    expect(fila).toEqual({
      clave: 'recaptura',
      etiqueta: 'recaptura',
      texto: '50,0 % (IC 95 %: 75,0 %–25,0 %)',
      marcas: [{ serie: 0, hueco: false, x: 50, inicio: 25, ancho: 50 }],
    });
  });

  it('mancuerna p50–p95: línea entre ambos, p50 relleno y p95 hueco; el texto propio manda', () => {
    const filas = dibujarFilas([{ ...etapa('vlm', 100, 1000), texto: 'p50 100 ms · p95 1 s' }], { min: 10, max: 10_000 }, 'log', 'ms');
    expect(filas[0]!.texto).toBe('p50 100 ms · p95 1 s');
    const [p50, p95] = filas[0]!.marcas;
    expect(p50).toMatchObject({ hueco: false, x: expect.closeTo(33.33, 1), inicio: expect.closeTo(33.33, 1), ancho: expect.closeTo(33.33, 1) });
    expect(p95).toMatchObject({ hueco: true, x: expect.closeTo(66.67, 1), inicio: null, ancho: null });
  });

  it('sin punto ni intervalo no dibuja nada y dice «Sin dato»', () => {
    const [fila] = dibujarFilas([tasa('ia', null, null, null)], { min: 0, max: 1 }, 'lineal', 'porcentaje');
    expect(fila!.marcas).toEqual([{ serie: 0, hueco: false, x: null, inicio: null, ancho: null }]);
    expect(fila!.texto).toBe('Sin dato');
  });
});

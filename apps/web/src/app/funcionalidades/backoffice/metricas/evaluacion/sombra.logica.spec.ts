import { fraccion } from '../estadistica.logica';
import { IA, RECAPTURA, RECAPTURA_VARIADA, SOMBRA_COMPLETA, SOMBRA_VACIA, SPLICING } from './sombra.fixtures';
import {
  COLUMNAS_CURVA,
  DETECTORES_SOMBRA,
  columnaFiltroSombra,
  corteMasCercano,
  detectoresEvaluados,
  etiquetaCategoria,
  excluidosUnicos,
  filasCandidatos,
  filasCurva,
  filasIntervalosCandidatos,
  filasMarcadas,
  filasSegmentos,
  formatearCorte,
  localizacion,
  matrizCategorias,
  matrizConfusion,
  muestrasEvaluadas,
  opcionCurvaRecaptura,
  puntoEn,
  puntosCorte,
  rangoF1,
  seleccionSombra,
  textoCausa,
  textoFraccion,
  textoLatencias,
} from './sombra.logica';

const ESTILO = { referencia: 'gris', texto: 'texto', fondo: 'blanco' };

describe('sombra.logica — lectura', () => {
  it('pide solo el bloque del detector (y los excluidos con splicing) y filtra con ->> para descartar ausentes y null', () => {
    expect(DETECTORES_SOMBRA).toEqual(['recaptura', 'ia_generada', 'splicing']);
    expect(seleccionSombra('recaptura')).toMatch(/,bloque:payload->resultados->recaptura_shadow$/);
    expect(seleccionSombra('splicing')).toContain('excluidos:payload->resultados->candidatos_excluidos');
    expect(seleccionSombra('ia_generada')).not.toContain('excluidos');
    expect(columnaFiltroSombra('ia_generada')).toBe('payload->resultados->>ia_generada_shadow');
  });

  it('cuenta los detectores evaluados', () => {
    expect(detectoresEvaluados(SOMBRA_COMPLETA)).toBe(3);
    expect(detectoresEvaluados(SOMBRA_VACIA)).toBe(0);
    expect(detectoresEvaluados({ ...SOMBRA_VACIA, recaptura: { estado: 'error', codigo: 'MET-ROL', mensaje: 'x' } })).toBe(0);
  });

  it('causas de no oficialidad y de exclusión en palabras; una desconocida sin guiones bajos', () => {
    expect(textoCausa('origen_no_real')).toBe('el origen de los datos no es real');
    expect(textoCausa('causa_nueva')).toBe('causa nueva');
    expect(excluidosUnicos(SPLICING.candidatos_excluidos, SOMBRA_COMPLETA.excluidos, undefined)).toEqual([
      { candidato: 'splicing-trufor', causa: 'licencia_no_aprobada' },
      { candidato: 'turbolens', causa: 'terminos_no_verificados' },
    ]);
  });
});

describe('sombra.logica — recaptura', () => {
  it('puntos por corte ordenados con P/R/F1 desde los conteos', () => {
    const puntos = puntosCorte({ ...RECAPTURA_VARIADA, cortes: [...RECAPTURA_VARIADA.cortes].reverse() });
    expect(puntos.map((p) => p.corte)).toEqual([0.3, 0.5, 0.7]);
    const medio = puntos[1]!;
    expect(medio.precision.texto).toBe('3 de 4');
    expect(medio.recall.texto).toBe('3 de 5');
    expect(medio.f1).toBeCloseTo(6 / 9, 10);
    expect(medio).toMatchObject({ cobertura: 0.9, abstenciones: 1, noEvaluables: 0, fallos: 0, vn: 24 });
  });

  it('el corte más cercano al pedido y el punto en ese corte', () => {
    expect(corteMasCercano(RECAPTURA_VARIADA, 0.5)).toBe(0.5);
    expect(corteMasCercano(RECAPTURA_VARIADA, 0.62)).toBe(0.7);
    expect(corteMasCercano(RECAPTURA_VARIADA, 0)).toBe(0.3);
    expect(puntoEn(RECAPTURA_VARIADA, 0.69).corte).toBe(0.7);
  });

  it('formatearCorte usa coma decimal sin ceros sobrantes', () => {
    expect(formatearCorte(0.5)).toBe('0,5');
    expect(formatearCorte(0.05)).toBe('0,05');
    expect(formatearCorte(1)).toBe('1');
  });

  it('curva: cuatro líneas en % (null se conserva) y la línea del corte declarado; el elegido distinto va discontinuo', () => {
    const opcion = opcionCurvaRecaptura(RECAPTURA_VARIADA, 0.7, ESTILO) as {
      xAxis: { data: string[] };
      series: { name: string; data: (number | null)[]; markLine?: { data: { xAxis: string; lineStyle: { type: string; color: string } }[] } }[];
    };
    expect(opcion.xAxis.data).toEqual(['0,3', '0,5', '0,7']);
    expect(opcion.series.map((s) => s.name)).toEqual(['Precisión', 'Recall', 'F1', 'Cobertura']);
    expect(opcion.series[0]!.data).toEqual([60, 75, 100]);
    expect(opcion.series[3]!.data).toEqual([100, 90, 80]);
    const referencias = opcion.series[0]!.markLine!.data;
    expect(referencias.map((m) => [m.xAxis, m.lineStyle.type])).toEqual([
      ['0,5', 'solid'],
      ['0,7', 'dashed'],
    ]);
    expect(referencias[0]!.lineStyle.color).toBe('gris');
    expect(opcion.series[1]!.markLine).toBeUndefined();
    expect(opcion.series[2]).toMatchObject({ lineStyle: { width: 2 }, symbolSize: 8, itemStyle: { borderColor: 'blanco' } });

    const mismo = opcionCurvaRecaptura(RECAPTURA_VARIADA, 0.5, ESTILO) as { series: { markLine?: { data: { name: string }[] } }[] };
    expect(mismo.series[0]!.markLine!.data.map((m) => m.name)).toEqual(['Corte declarado y elegido 0,5']);

    const sinPositivos = opcionCurvaRecaptura({ ...RECAPTURA_VARIADA, cortes: [{ ...RECAPTURA_VARIADA.cortes[0]!, tp: 0, fp: 0, cobertura: null }] }, 0.3, ESTILO) as {
      series: { data: (number | null)[] }[];
    };
    expect(sinPositivos.series[0]!.data).toEqual([null]);
    expect(sinPositivos.series[3]!.data).toEqual([null]);
  });

  it('tabla de la curva con las mismas cifras', () => {
    expect(COLUMNAS_CURVA.map((c) => c.clave)).toContain('f1');
    expect(filasCurva(RECAPTURA_VARIADA)[1]).toMatchObject({ corte: '0,5', precision: 0.75, recall: 0.6, vp: 3, fp: 1, fn: 2, vn: 24, cobertura: 0.9 });
  });

  it('matriz 2×2: filas = verdad, columnas = detector, diagonal = aciertos', () => {
    const m = matrizConfusion(puntoEn(RECAPTURA_VARIADA, 0.7));
    expect(m.filas.map((f) => f.clave)).toEqual(['positivo', 'negativo']);
    expect(m.columnas.map((c) => c.etiqueta)).toEqual(['Detector: recaptura', 'Detector: auténtica']);
    expect(m.valores).toEqual([
      [2, 3],
      [0, 25],
    ]);
  });

  it('latencias, segmentos y muestras evaluadas', () => {
    expect(textoLatencias(RECAPTURA.latencias_ms)).toBe('p50 10 ms · p95 20 ms · max 20 ms');
    expect(textoLatencias({ p50: 2.5, p95: undefined })).toBe('p50 2,5 ms');
    expect(textoLatencias({})).toBe('Sin latencias');
    expect(filasSegmentos(RECAPTURA.segmentos)).toEqual([{ eje: 'tipo pantalla', valor: 'lcd', muestras: 2, evaluadas: 2, cobertura: 1 }]);
    expect(muestrasEvaluadas(RECAPTURA)).toMatchObject({ x: 2, n: 2 });
  });
});

describe('sombra.logica — candidatos', () => {
  it('intervalos por candidato: precisión (serie 0) y recall (serie 1) con IC, en el orden del bloque', () => {
    const filas = filasIntervalosCandidatos(IA.resultados);
    expect(filas.map((f) => f.clave)).toEqual(['modelo-a', 'modelo-b']);
    const [precision, recall] = filas[0]!.marcas;
    expect(precision).toMatchObject({ serie: 0, punto: 0.75 });
    expect(recall).toMatchObject({ serie: 1, punto: 0.6 });
    expect(precision!.desde).toBeLessThan(0.75);
    expect(filas[0]!.texto).toContain('Precisión 75,0 % (6 de 8; IC 95 %:');
    expect(filas[0]!.texto).toMatch(/ · n pequeño$/);
    expect(filasIntervalosCandidatos([{ ...IA.resultados[0]!, tp: 30, fp: 0, fn: 0 }])[0]!.texto).not.toContain('n pequeño');
    const sinPositivos = filasIntervalosCandidatos([{ ...IA.resultados[0]!, tp: 0, fp: 0 }]);
    expect(sinPositivos[0]!.marcas[0]).toMatchObject({ punto: null, desde: null, hasta: null });
  });

  it('textoFraccion con valor e IC, o el texto de no calculable', () => {
    expect(textoFraccion(fraccion(3, 4))).toBe('75,0 % (3 de 4; IC 95 %: 30,1–95,4 %)');
    expect(textoFraccion(fraccion(0, 0))).toBe('No calculable (n = 0)');
  });

  it('tabla de candidatos con conteos, tipo y latencias', () => {
    const filas = filasCandidatos(IA.resultados);
    expect(filas[0]).toMatchObject({ candidato: 'modelo-a', tipo: 'Local', precision: 0.75, recall: 0.6, vp: 6, vn: 8, latencias: 'p50 120 ms · p95 300 ms' });
    expect(filas[1]).toMatchObject({ tipo: 'Remoto', abstenciones: 1, fallos: 1, cobertura: 0.95 });
  });

  it('rango de F1 entre candidatos (nunca «el mejor») y null si ninguno es calculable', () => {
    const rango = rangoF1(IA.resultados)!;
    expect(rango.candidatos).toBe(2);
    expect(rango.min).toBeCloseTo(12 / 18, 10);
    expect(rango.max).toBeCloseTo(0.8, 10);
    expect(rangoF1([{ ...IA.resultados[0]!, tp: 0, fp: 0, fn: 0 }])).toBeNull();
  });

  it('matriz categoría × resultado sin omitir las categorías no medidas', () => {
    const m = matrizCategorias(SPLICING.resultados[0]!);
    expect(m.filas.map((f) => f.etiqueta)).toEqual(['Auténtica', 'Empalme (splicing)', 'Edición en sitio (placa repintada)']);
    expect(m.columnas.map((c) => c.etiqueta)).toEqual(['VP', 'FN', 'FP', 'VN', 'Abstenciones', 'No evaluables', 'Fallos']);
    expect(m.valores[1]).toEqual([3, 2, 0, 0, 0, 0, 0]);
    expect(etiquetaCategoria('otra')).toBe('otra');
  });

  it('tasa marcada por categoría: VP + FP de las decididas, con Wilson; sin decididas no es calculable', () => {
    const filas = filasMarcadas(SPLICING.resultados[0]!);
    expect(filas[1]).toMatchObject({ clave: 'splicing', marcas: [{ serie: 0, punto: 0.6 }] });
    expect(filas[2]!.marcas[0]).toMatchObject({ punto: null, desde: null, hasta: null });
    expect(filas[2]!.texto).toBe('No calculable (n = 0)');
    expect(filas[1]!.texto).toMatch(/ · n pequeño$/);
  });

  it('localización de splicing: cobertura del mapa como x de n e IoU', () => {
    expect(localizacion(SPLICING.localizacion)).toMatchObject({ cobertura: { x: 4, n: 5, valor: 0.8 }, iouMedia: 0.42, iouP50: 0.4 });
  });
});

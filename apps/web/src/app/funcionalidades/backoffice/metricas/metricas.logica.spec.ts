import metasValidas from '@contratos/examples/metas_reto.v1.valido.json';
import type { MetasRetoV1 } from '@contratos/generated/ts/metas_reto.v1';

import { dibujarFilas, dominioIntervalos } from '../../../compartido/graficas/intervalos.logica';

import {
  AVISO_SIMULADO,
  COLUMNAS_CLASIFICACION,
  COLUMNAS_FRAUDE,
  COLUMNAS_LATENCIAS,
  ETIQUETA_ESTADO_META,
  FAMILIAS,
  METRICAS_POR_FAMILIA,
  SELECCION_SERIE_INICIAL,
  VISTAS_EN_VIVO,
  VISTAS_METRICAS,
  aFilaTabla,
  agruparPorFamilia,
  columnasSerie,
  compararMeta,
  corridasDeSerie,
  dimensionesDe,
  esTasa,
  etiquetaDimensionValor,
  etiquetaOrigen,
  evaluarMeta,
  evaluarMetasFamilia,
  filasTablaClasificacion,
  filasTablaFraude,
  filasTablaLatencias,
  filasTablaSerie,
  filasVista,
  formatearObjetivo,
  formatearValor,
  intervalosLatencias,
  metaDe,
  metasDuplicadas,
  normalizarFilas,
  opcionClasificacion,
  opcionFraude,
  opcionSerie,
  ordenColorDimensiones,
  procedenciaDe,
  seleccionarFamilia,
  sufijoOrigen,
  tarjetasEscalares,
  testidMeta,
  textoLatencia,
  traducirErrorMetricas,
  valorGrafica,
  vistaLatencias,
  vistaMetricas,
  type FilaEvaluacion,
  type Meta,
} from './metricas.logica';

/**
 * E1 — tablero de métricas: filas de `evaluaciones_ultima`/`evaluaciones_serie` agregadas por familia,
 * cada % con su n, comparación con `metas_reto` (cumple / no cumple / sin dato / sin meta), etiqueta de
 * origen simulado y estado vacío sin ceros. Datos sintéticos.
 */

const CORRIDA = 'c0000000-0000-4000-8000-000000000001';
const CORRIDA_2 = 'c0000000-0000-4000-8000-000000000002';
/** Paleta falsa: cada token es su nombre corto, para comprobar qué color recibe cada serie. */
const PALETA_SERIE = { categorica: ['g1', 'g2', 'g3', 'g4', 'g5'], contexto: 'ctx' };

function fila(parcial: Partial<FilaEvaluacion> & Pick<FilaEvaluacion, 'familia' | 'metrica' | 'dimension_tipo' | 'dimension_valor'>): FilaEvaluacion {
  return {
    corrida_id: CORRIDA,
    ejecutada_en: '2026-09-15T14:00:00Z',
    origen_dato: 'simulado',
    particion: 'test',
    mvp: true,
    estado_corrida: 'completo',
    perfil_ejecucion_id: '0c7d3f2a-5b1e-4a9c-8d6f-2e4b1a3c5d7e',
    perfil_clave: 'perfil-2026-09-v1',
    prompt_version: 'clasificacion-cnt.v1',
    dataset_version: 'ds-2026-09-v1',
    dataset_hash: '4f1a2b3c4d5e6f708192a3b4c5d6e7f8091a2b3c4d5e6f708192a3b4c5d6e7f8',
    valor: 0.5,
    n: 100,
    ...parcial,
  };
}

const FILAS: FilaEvaluacion[] = [
  fila({ familia: 'fraude', metrica: 'precision', dimension_tipo: 'categoria', dimension_valor: 'recaptura', valor: 0.8, n: 100 }),
  fila({ familia: 'fraude', metrica: 'recall', dimension_tipo: 'categoria', dimension_valor: 'recaptura', valor: 0.888889, n: 100 }),
  fila({ familia: 'fraude', metrica: 'f1', dimension_tipo: 'categoria', dimension_valor: 'recaptura', valor: 0.842105, n: 100 }),
  fila({ familia: 'fraude', metrica: 'precision', dimension_tipo: 'categoria', dimension_valor: 'ia_generada', valor: null, n: 100 }),
  fila({ familia: 'fraude', metrica: 'recall', dimension_tipo: 'categoria', dimension_valor: 'ia_generada', valor: 0, n: 100 }),
  fila({ familia: 'fraude', metrica: 'f1', dimension_tipo: 'categoria', dimension_valor: 'ia_generada', valor: 0, n: 100 }),
  fila({ familia: 'clasificacion', metrica: 'accuracy', dimension_tipo: 'codigo', dimension_valor: 'C.14', valor: 0.9, n: 10 }),
  fila({ familia: 'clasificacion', metrica: 'accuracy', dimension_tipo: 'codigo', dimension_valor: 'C.02', valor: 0.85, n: 20 }),
  fila({ familia: 'ocr', metrica: 'exactitud', dimension_tipo: 'total', dimension_valor: 'total', valor: 0.8, n: 30 }),
  fila({ familia: 'latencia', metrica: 'p50_ms', dimension_tipo: 'etapa', dimension_valor: 'recaptura', valor: 120, n: 45 }),
  fila({ familia: 'latencia', metrica: 'p95_ms', dimension_tipo: 'etapa', dimension_valor: 'recaptura', valor: 310, n: 45 }),
  fila({ familia: 'latencia', metrica: 'p50_ms', dimension_tipo: 'etapa', dimension_valor: 'clasificacion_vlm', valor: 900, n: 45 }),
  fila({ familia: 'latencia', metrica: 'p95_ms', dimension_tipo: 'etapa', dimension_valor: 'clasificacion_vlm', valor: 2500, n: 45 }),
  fila({ familia: 'latencia', metrica: 'p50_ms', dimension_tipo: 'total', dimension_valor: 'total', valor: 1800, n: 45 }),
  fila({ familia: 'latencia', metrica: 'p95_ms', dimension_tipo: 'total', dimension_valor: 'total', valor: 4200, n: 45 }),
  fila({ familia: 'integridad', metrica: 'tasa_integridad', dimension_tipo: 'total', dimension_valor: 'total', valor: 1, n: 45 }),
  fila({ familia: 'guardrails', metrica: 'tasa_deteccion', dimension_tipo: 'total', dimension_valor: 'total', valor: 0.95, n: 20 }),
  fila({ familia: 'guardrails', metrica: 'tasa_desviacion', dimension_tipo: 'total', dimension_valor: 'total', valor: 0.05, n: 20 }),
  fila({ familia: 'cobertura', metrica: 'tasa_real', dimension_tipo: 'total', dimension_valor: 'total', valor: 0, n: 45 }),
];

const METAS = metasValidas.value as MetasRetoV1;

const meta = (parcial: Partial<Meta>): Meta => ({
  familia: 'fraude',
  metrica: 'f1',
  dimension_tipo: 'categoria',
  dimension_valor: 'recaptura',
  objetivo: 0.8,
  sentido: 'mayor_mejor',
  fuente: null,
  ...parcial,
});

describe('normalizarFilas', () => {
  it('acepta filas de PostgREST con valor numérico, en texto o null y descarta las incompletas o con origen inválido', () => {
    const crudas: unknown = [
      { ...FILAS[0], valor: '0.8' },
      { ...FILAS[1], valor: null, perfil_clave: null, prompt_version: null, mvp: 'no' },
      { ...FILAS[2], origen_dato: 'mixto' },
      { ...FILAS[3], familia: undefined },
      { ...FILAS[4], n: 'muchos' },
      null,
      'texto',
    ];
    const filas = normalizarFilas(crudas);
    expect(filas).toHaveLength(2);
    expect(filas[0].valor).toBe(0.8);
    expect(filas[1]).toMatchObject({ valor: null, perfil_clave: null, prompt_version: null, mvp: false });
  });

  it('rellena con vacío los textos opcionales ausentes y devuelve [] si la respuesta no es una lista', () => {
    const [fila] = normalizarFilas([{ corrida_id: CORRIDA, ejecutada_en: '2026-09-15T14:00:00Z', origen_dato: 'real', familia: 'ocr', metrica: 'exactitud', dimension_tipo: 'total', dimension_valor: 'total', n: 3, valor: Number.NaN }]);
    expect(fila).toMatchObject({ particion: '', estado_corrida: '', perfil_ejecucion_id: '', dataset_version: '', dataset_hash: '', valor: null, n: 3 });
    expect(normalizarFilas(null)).toEqual([]);
    expect(normalizarFilas({ filas: [] })).toEqual([]);
  });
});

describe('formato de valores', () => {
  it('cada porcentaje lleva su n; los milisegundos van enteros; null es «No calculable»', () => {
    expect(formatearValor('f1', 0.833333, 60)).toBe('83,3 % (n = 60)');
    expect(formatearValor('p95_ms', 1240.4, 1580)).toBe('1.240 ms (n = 1.580)');
    expect(formatearValor('precision', null, 0)).toBe('No calculable (n = 0)');
    expect(formatearValor('precision', Number.NaN, 4)).toBe('No calculable (n = 4)');
  });

  it('valorGrafica lleva las tasas a 0..100 con un decimal, redondea ms y conserva null', () => {
    expect(valorGrafica('f1', 0.842105)).toBe(84.2);
    expect(valorGrafica('p50_ms', 119.6)).toBe(120);
    expect(valorGrafica('f1', null)).toBeNull();
    expect(valorGrafica('f1', Number.POSITIVE_INFINITY)).toBeNull();
    expect(esTasa('p50_ms')).toBe(false);
    expect(esTasa('tasa_real')).toBe(true);
  });

  it('etiqueta el origen y añade el sufijo «(simulado)» solo a lo simulado', () => {
    expect(etiquetaOrigen('real')).toBe('Real');
    expect(etiquetaOrigen('simulado')).toBe('Simulado');
    expect(sufijoOrigen('simulado')).toBe(' (simulado)');
    expect(sufijoOrigen('real')).toBe('');
    expect(AVISO_SIMULADO).toMatch(/simulad/i);
  });

  it('traduce las dimensiones: categorías con nombre, total y el resto tal cual', () => {
    expect(etiquetaDimensionValor('categoria', 'ia_generada')).toBe('Generada por IA');
    expect(etiquetaDimensionValor('categoria', 'otra')).toBe('otra');
    expect(etiquetaDimensionValor('total', 'total')).toBe('Total');
    expect(etiquetaDimensionValor('etapa', 'total')).toBe('Total');
    expect(etiquetaDimensionValor('codigo', 'C.02')).toBe('C.02');
  });
});

describe('procedencia y agrupación', () => {
  it('la procedencia sale de la primera fila y es null sin filas', () => {
    expect(procedenciaDe(FILAS)).toEqual({
      corridaId: CORRIDA,
      ejecutadaEn: '2026-09-15T14:00:00Z',
      origen: 'simulado',
      particion: 'test',
      mvp: true,
      estado: 'completo',
      perfilEjecucionId: '0c7d3f2a-5b1e-4a9c-8d6f-2e4b1a3c5d7e',
      perfilClave: 'perfil-2026-09-v1',
      promptVersion: 'clasificacion-cnt.v1',
      datasetVersion: 'ds-2026-09-v1',
      datasetHash: '4f1a2b3c4d5e6f708192a3b4c5d6e7f8091a2b3c4d5e6f708192a3b4c5d6e7f8',
    });
    expect(procedenciaDe([])).toBeNull();
  });

  it('agrupa por las siete familias e ignora una familia fuera del dominio', () => {
    const grupos = agruparPorFamilia([...FILAS, fila({ familia: 'velocidad', metrica: 'x', dimension_tipo: 'total', dimension_valor: 'total' })]);
    expect(Object.keys(grupos).sort()).toEqual([...FAMILIAS].sort());
    expect(grupos.fraude).toHaveLength(6);
    expect(grupos.latencia).toHaveLength(6);
    expect(grupos.cobertura).toHaveLength(1);
    for (const familia of FAMILIAS) expect(METRICAS_POR_FAMILIA[familia].length).toBeGreaterThan(0);
  });
});

describe('metas', () => {
  it('metaDe encuentra la meta exacta y formatearObjetivo respeta el sentido y la unidad', () => {
    const integridad = metaDe(METAS, 'integridad', 'tasa_integridad', 'total', 'total');
    expect(integridad?.objetivo).toBe(1);
    expect(formatearObjetivo(integridad!)).toBe('≥ 100,0 %');
    const latencia = metaDe(METAS, 'latencia', 'p95_ms', 'etapa', 'clasificacion_vlm');
    expect(formatearObjetivo(latencia!)).toBe('≤ 5.000 ms');
    expect(metaDe(METAS, 'fraude', 'f1', 'categoria', 'recaptura')).toBeNull();
    expect(metaDe(null, 'fraude', 'f1', 'categoria', 'recaptura')).toBeNull();
  });

  it('compararMeta: mayor_mejor con ≥, menor_mejor con ≤, null → sin_dato', () => {
    expect(compararMeta(0.8, meta({ objetivo: 0.8 }))).toBe('cumple');
    expect(compararMeta(0.79, meta({ objetivo: 0.8 }))).toBe('no_cumple');
    expect(compararMeta(4200, meta({ metrica: 'p95_ms', objetivo: 5000, sentido: 'menor_mejor' }))).toBe('cumple');
    expect(compararMeta(5001, meta({ metrica: 'p95_ms', objetivo: 5000, sentido: 'menor_mejor' }))).toBe('no_cumple');
    expect(compararMeta(null, meta({}))).toBe('sin_dato');
  });

  it('evaluarMeta describe la meta con su dimensión; sin meta → sin_meta; meta sin fila → sin_dato', () => {
    const conFila = evaluarMeta(FILAS[2], meta({ objetivo: 0.8 }));
    expect(conFila).toMatchObject({ estado: 'cumple', etiqueta: 'F1 · Recaptura', objetivo: '≥ 80,0 %' });
    expect(evaluarMeta(FILAS[2], null)).toMatchObject({ estado: 'sin_meta', meta: null, etiqueta: '', objetivo: '' });
    expect(evaluarMeta(null, meta({ familia: 'integridad', metrica: 'tasa_integridad', dimension_tipo: 'total', dimension_valor: 'total', objetivo: 1 }))).toMatchObject({
      estado: 'sin_dato',
      etiqueta: 'Reportes íntegros',
    });
    expect(testidMeta('cumple')).toBe('meta-cumple');
    expect(testidMeta('no_cumple')).toBe('meta-no-cumple');
    expect(testidMeta('sin_dato')).toBe('meta-sin-dato');
    expect(testidMeta('sin_meta')).toBe('sin-meta');
    expect(Object.keys(ETIQUETA_ESTADO_META)).toHaveLength(4);
  });

  it('evaluarMetasFamilia compara cada meta de la familia con su fila (o sin dato) y nada sin metas', () => {
    const metas: MetasRetoV1 = {
      version: 1,
      metas: [
        meta({ objetivo: 0.8 }),
        meta({ metrica: 'precision', dimension_valor: 'ia_generada', objetivo: 0.5 }),
        meta({ metrica: 'recall', dimension_valor: 'editada', objetivo: 0.5 }),
        meta({ familia: 'latencia', metrica: 'p95_ms', dimension_tipo: 'etapa', dimension_valor: 'clasificacion_vlm', objetivo: 2000, sentido: 'menor_mejor' }),
      ],
    };
    expect(evaluarMetasFamilia(FILAS, metas, 'fraude').map((m) => m.estado)).toEqual(['cumple', 'sin_dato', 'sin_dato']);
    expect(evaluarMetasFamilia(FILAS, metas, 'latencia').map((m) => m.estado)).toEqual(['no_cumple']);
    expect(evaluarMetasFamilia(FILAS, metas, 'ocr')).toEqual([]);
    expect(evaluarMetasFamilia(FILAS, null, 'fraude')).toEqual([]);
  });

  it('metasDuplicadas detecta la combinación repetida como la base', () => {
    expect(metasDuplicadas(METAS)).toEqual([]);
    expect(metasDuplicadas({ version: 1, metas: [meta({}), meta({ objetivo: 0.9 }), meta({ dimension_valor: 'editada' })] })).toEqual(['fraude/f1/categoria/recaptura']);
  });
});

describe('tarjetas escalares', () => {
  it('una tarjeta por métrica total de integridad, OCR, guardrails, cobertura y latencia total, con su n y su meta', () => {
    const tarjetas = tarjetasEscalares(FILAS, METAS);
    expect(tarjetas.map((t) => t.testid)).toEqual([
      'tarjeta-metrica-integridad-tasa_integridad',
      'tarjeta-metrica-ocr-exactitud',
      'tarjeta-metrica-guardrails-tasa_deteccion',
      'tarjeta-metrica-guardrails-tasa_desviacion',
      'tarjeta-metrica-cobertura-tasa_real',
      'tarjeta-metrica-latencia-p50_ms',
      'tarjeta-metrica-latencia-p95_ms',
    ]);
    const integridad = tarjetas[0];
    expect(integridad.texto).toBe('100,0 % (n = 45)');
    expect(integridad.meta.estado).toBe('cumple');
    expect(tarjetas[1].meta.estado).toBe('sin_meta');
    expect(tarjetas[5].texto).toBe('1.800 ms (n = 45)');
    expect(tarjetas[5].titulo).toBe('Latencia total p50');
    expect(tarjetas[4].texto).toBe('0,0 % (n = 45)');
  });

  it('sin filas no hay tarjetas: nunca un cero de relleno', () => {
    expect(tarjetasEscalares([], METAS)).toEqual([]);
    expect(tarjetasEscalares(FILAS.filter((f) => f.familia === 'fraude'), null)).toEqual([]);
  });
});

describe('gráficas y tablas', () => {
  const fraude = FILAS.filter((f) => f.familia === 'fraude');
  const clasificacion = FILAS.filter((f) => f.familia === 'clasificacion');
  const latencias = FILAS.filter((f) => f.familia === 'latencia');

  it('dimensionesDe ordena las categorías por catálogo y lo demás alfabéticamente', () => {
    expect(dimensionesDe(fraude)).toEqual(['recaptura', 'ia_generada']);
    expect(dimensionesDe(clasificacion)).toEqual(['C.02', 'C.14']);
    expect(dimensionesDe([])).toEqual([]);
  });

  it('opcionFraude: barras de precisión, recall y F1 en % por categoría; null se conserva como hueco', () => {
    const opcion = opcionFraude(fraude) as {
      xAxis: { data: string[] };
      yAxis: { max: number };
      series: { name: string; type: string; data: (number | null)[] }[];
      legend: { show: boolean; top?: number };
      grid: { top?: number };
    };
    // Multi-serie: leyenda visible con banda propia que no pisa el área de datos.
    expect(opcion.legend).toEqual({ show: true, top: 0 });
    expect(opcion.grid.top).toBe(56);
    expect(opcion.xAxis.data).toEqual(['Recaptura', 'Generada por IA']);
    expect(opcion.yAxis.max).toBe(100);
    expect(opcion.series.map((s) => s.name)).toEqual(['Precisión', 'Recall', 'F1']);
    expect(opcion.series[0].data).toEqual([80, null]);
    expect(opcion.series[2].data).toEqual([84.2, 0]);
    expect(opcion.series.every((s) => s.type === 'bar')).toBe(true);
    expect(filasTablaFraude(fraude)).toEqual([
      { categoria: 'Recaptura', precision: 0.8, recall: 0.888889, f1: 0.842105, n: 100 },
      { categoria: 'Generada por IA', precision: null, recall: 0, f1: 0, n: 100 },
    ]);
    expect(COLUMNAS_FRAUDE.map((c) => c.clave)).toEqual(['categoria', 'precision', 'recall', 'f1', 'n']);
  });

  it('opcionClasificacion: una barra por código con su n en la tabla y sin leyenda (serie única)', () => {
    const opcion = opcionClasificacion(clasificacion) as { xAxis: { data: string[] }; series: { data: (number | null)[] }[]; legend: { show: boolean } };
    expect(opcion.legend).toEqual({ show: false });
    expect(opcion.xAxis.data).toEqual(['C.02', 'C.14']);
    expect(opcion.series[0].data).toEqual([85, 90]);
    expect(filasTablaClasificacion(clasificacion)).toEqual([
      { codigo: 'C.02', accuracy: 0.85, n: 20 },
      { codigo: 'C.14', accuracy: 0.9, n: 10 },
    ]);
    expect(COLUMNAS_CLASIFICACION).toHaveLength(3);
  });

  it('vistaLatencias: una fila por etapa (el total va en tarjeta) con cifras explícitas; intervalosLatencias las dibuja como mancuernas', () => {
    const vista = vistaLatencias(latencias);
    expect(vista.map((v) => v.etapa)).toEqual(['clasificacion_vlm', 'recaptura']);
    expect(vista.map((v) => v.clave)).toEqual(['clasificacion_vlm', 'recaptura']);
    expect(vista.map((v) => [v.p50, v.p95, v.n])).toEqual([
      [900, 2500, 45],
      [120, 310, 45],
    ]);
    // Mancuerna de una sola entidad: p50 lleno con su línea hasta el p95 y p95 hueco, ambos en la serie 0.
    const intervalos = intervalosLatencias(latencias);
    expect(intervalos[0]).toEqual({
      clave: 'clasificacion_vlm',
      etiqueta: 'clasificacion_vlm',
      marcas: [
        { serie: 0, punto: 900, desde: 900, hasta: 2500 },
        { serie: 0, punto: 2500, hueco: true },
      ],
      texto: 'p50 900 ms · p95 2.500 ms · n 45',
    });
    expect(intervalos[1]?.texto).toBe('p50 120 ms · p95 310 ms · n 45');
    expect(filasTablaLatencias(latencias)).toEqual([
      { etapa: 'clasificacion_vlm', p50_ms: 900, p95_ms: 2500, n: 45 },
      { etapa: 'recaptura', p50_ms: 120, p95_ms: 310, n: 45 },
      { etapa: 'Total', p50_ms: 1800, p95_ms: 4200, n: 45 },
    ]);
    expect(COLUMNAS_LATENCIAS.map((c) => c.formato)).toEqual([undefined, 'ms', 'ms', 'entero']);
  });

  it('vistaLatencias resiste outliers y no pinta ceros: null y no finito son «No calculable»', () => {
    const outlier = [
      fila({ familia: 'latencia', metrica: 'p50_ms', dimension_tipo: 'etapa', dimension_valor: 'rapida', valor: 120, n: 45 }),
      fila({ familia: 'latencia', metrica: 'p95_ms', dimension_tipo: 'etapa', dimension_valor: 'rapida', valor: 310, n: 45 }),
      fila({ familia: 'latencia', metrica: 'p50_ms', dimension_tipo: 'etapa', dimension_valor: 'lenta', valor: 900, n: 45 }),
      fila({ familia: 'latencia', metrica: 'p95_ms', dimension_tipo: 'etapa', dimension_valor: 'lenta', valor: 140000, n: 45 }),
      fila({ familia: 'latencia', metrica: 'p50_ms', dimension_tipo: 'etapa', dimension_valor: 'sin_dato', valor: null, n: 0 }),
      fila({ familia: 'latencia', metrica: 'p95_ms', dimension_tipo: 'etapa', dimension_valor: 'sin_dato', valor: null, n: 0 }),
    ];
    const vista = vistaLatencias(outlier);
    const rapida = vista.find((v) => v.etapa === 'rapida')!;
    const sinDato = vista.find((v) => v.etapa === 'sin_dato')!;
    // Escala logarítmica: el outlier de «lenta» (p95 140000) no aplasta la mancuerna de «rapida» (120–310 ms).
    const filas = intervalosLatencias(outlier);
    const dominio = dominioIntervalos(filas, 'log', 'ms');
    const dibujadas = dibujarFilas(filas, dominio, 'log', 'ms', null);
    const dRapida = dibujadas.find((d) => d.clave === 'rapida');
    const dSinDato = dibujadas.find((d) => d.clave === 'sin_dato');
    expect(dRapida!.marcas[0]!.ancho).toBeGreaterThan(5);
    expect(dRapida!.marcas[1]!.x).toBeGreaterThan(dRapida!.marcas[0]!.x!);
    // Sin dato: nada que dibujar y la cifra lo dice.
    expect(dSinDato!.marcas.every((m) => m.x === null && m.inicio === null)).toBe(true);
    expect(filas.find((f) => f.clave === 'sin_dato')?.texto).toBe('p50 No calculable · p95 No calculable · n 0');
    expect(textoLatencia(sinDato.p50)).toBe('No calculable');
    expect(textoLatencia(rapida.p50)).toBe('120 ms');
    expect(textoLatencia(null)).toBe('No calculable');
    expect(textoLatencia(Number.NaN)).toBe('No calculable');
  });

  it('opcionSerie: una línea por dimensión sobre las corridas en orden cronológico, con la meta como línea de referencia', () => {
    const serie = [
      ...fraude.map((f) => ({ ...f, corrida_id: CORRIDA_2, ejecutada_en: '2026-09-16T14:00:00Z', valor: f.valor === null ? null : Math.min(1, f.valor + 0.05) })),
      ...fraude,
    ];
    const metas: MetasRetoV1 = { version: 1, metas: [meta({ objetivo: 0.8 })] };
    const opcion = opcionSerie(serie, SELECCION_SERIE_INICIAL, metas, PALETA_SERIE) as {
      xAxis: { data: string[] };
      series: { name: string; type: string; data: (number | null)[]; lineStyle: { color: string }; markLine?: { data: { yAxis: number; name: string }[] } }[];
      legend: { show: boolean; top?: number };
      grid: { top?: number };
    };
    // Multi-serie: leyenda visible con banda propia que no pisa el área de datos.
    expect(opcion.legend).toEqual({ show: true, top: 0 });
    expect(opcion.grid.top).toBe(56);
    expect(opcion.xAxis.data).toHaveLength(2);
    expect(opcion.series.map((s) => s.name)).toEqual(['Recaptura', 'Generada por IA']);
    expect(opcion.series[0].type).toBe('line');
    expect(opcion.series[0].data).toEqual([84.2, 89.2]);
    expect(opcion.series[0].markLine?.data[0]).toEqual({ yAxis: 80, name: 'Meta ≥ 80,0 %' });
    expect(opcion.series[1].markLine).toBeUndefined();

    // Color por entidad (DA-81): recaptura y generada por IA conservan su color del catálogo de categorías.
    expect(opcion.series.map((s) => s.lineStyle.color)).toEqual(['g2', 'g4']);
    const soloIa = opcionSerie(serie, { ...SELECCION_SERIE_INICIAL, dimensionValor: 'ia_generada' }, null, PALETA_SERIE) as {
      series: { name: string; lineStyle: { color: string }; itemStyle: { color: string } }[];
    };
    expect(soloIa.series.map((s) => s.name)).toEqual(['Generada por IA']);
    // Elegir una dimensión no la repinta.
    expect(soloIa.series[0]!.lineStyle.color).toBe('g4');
    expect(soloIa.series[0]!.itemStyle.color).toBe('g4');

    expect(corridasDeSerie(serie).map((c) => c.id)).toEqual([CORRIDA, CORRIDA_2]);
    expect(corridasDeSerie([])).toEqual([]);
  });

  it('ordenColorDimensiones: catálogo de categorías; el resto por dimensionesDe; más de cinco etapas → el resto en el contexto', () => {
    expect(ordenColorDimensiones(fraude)).toEqual(['autentica', 'recaptura', 'editada', 'ia_generada', 'duplicada']);
    expect(ordenColorDimensiones(clasificacion)).toEqual(['C.02', 'C.14']);
    const etapas = ['a', 'b', 'c', 'd', 'e', 'f', 'g'].map((etapa) => ({ ...latencias[0]!, dimension_tipo: 'etapa', dimension_valor: etapa, metrica: 'p95_ms' as const }));
    const opcion = opcionSerie(etapas, { familia: 'latencia', metrica: 'p95_ms', dimensionValor: null }, null, PALETA_SERIE) as { series: { lineStyle: { color: string } }[] };
    expect(opcion.series.map((s) => s.lineStyle.color)).toEqual(['g1', 'g2', 'g3', 'g4', 'g5', 'ctx', 'ctx']);
  });

  it('filasTablaSerie y columnasSerie respetan la métrica y el filtro de dimensión', () => {
    const filas = filasTablaSerie(fraude, { familia: 'fraude', metrica: 'precision', dimensionValor: 'ia_generada' });
    expect(filas).toEqual([{ corrida: filas[0]['corrida'], dimension: 'Generada por IA', valor: null, n: 100 }]);
    expect(filasTablaSerie(latencias, { familia: 'latencia', metrica: 'p95_ms', dimensionValor: null })).toHaveLength(3);
    expect(columnasSerie('p95_ms')[2]).toEqual({ clave: 'valor', etiqueta: 'p95', formato: 'ms' });
    expect(columnasSerie('recall')[2].formato).toBe('porcentaje');
  });

  it('seleccionarFamilia cambia a la primera métrica de la familia y quita la dimensión; la misma familia no cambia nada', () => {
    const actual = { familia: 'fraude' as const, metrica: 'recall' as const, dimensionValor: 'recaptura' };
    expect(seleccionarFamilia(actual, 'fraude')).toBe(actual);
    expect(seleccionarFamilia(actual, 'latencia')).toEqual({ familia: 'latencia', metrica: 'p50_ms', dimensionValor: null });
  });

  it('una serie sin metas no dibuja líneas de referencia y una gráfica sin filas no tiene barras', () => {
    const sinMetas = opcionSerie(fraude, SELECCION_SERIE_INICIAL, null, PALETA_SERIE) as { series: { markLine?: unknown }[] };
    expect(sinMetas.series.every((s) => s.markLine === undefined)).toBe(true);
    expect((opcionFraude([]) as { series: { data: unknown[] }[] }).series.every((s) => s.data.length === 0)).toBe(true);
    expect(vistaLatencias([])).toEqual([]);
  });
});

describe('vistas en vivo', () => {
  it('define las siete vistas del lote 39 con columnas y aFilaTabla traduce booleanos y objetos', () => {
    expect(VISTAS_EN_VIVO.map((v) => v.vista)).toEqual([
      'v_metricas_fraude',
      'v_metricas_clasificacion',
      'v_metricas_ocr',
      'v_metricas_guardrails',
      'v_latencias_etapas',
      'v_integridad_cadena',
      'v_cobertura_metricas',
    ]);
    for (const v of VISTAS_EN_VIVO) {
      expect(v.columnas.length, v.vista).toBeGreaterThan(0);
      // Cabeceras únicas por tabla: dos columnas con el mismo nombre no se distinguen al leerlas.
      expect(new Set(v.columnas.map((c) => c.etiqueta)).size, v.vista).toBe(v.columnas.length);
    }
    const cobertura = VISTAS_EN_VIVO.find((v) => v.vista === 'v_cobertura_metricas');
    expect(cobertura?.columnas.find((c) => c.clave === 'corridas_reales')?.etiqueta).toBe('Reales');
    expect(cobertura?.columnas.find((c) => c.clave === 'pct_real')?.etiqueta).toBe('% reales');
    // pct_real y pct_integros llegan en 0..100 desde la base: nunca se multiplican otra vez.
    expect(cobertura?.columnas.find((c) => c.clave === 'pct_real')?.formato).toBe('porcentaje_100');
    const integridad = VISTAS_EN_VIVO.find((v) => v.vista === 'v_integridad_cadena');
    expect(integridad).toMatchObject({ seleccion: 'pct_integros', limite: 1, conteo: 'expedientes' });
    expect(integridad?.columnas).toEqual([
      { clave: 'expedientes', etiqueta: 'Expedientes con cadena', formato: 'entero' },
      { clave: 'pct_integros', etiqueta: 'Íntegros', formato: 'porcentaje_100' },
    ]);
    expect(VISTAS_EN_VIVO.flatMap((v) => v.columnas).filter((c) => c.clave.startsWith('pct_')).every((c) => c.formato === 'porcentaje_100')).toBe(true);
    expect(aFilaTabla({ integra: true, eventos: 4, reporte_id: 'x', primera_ruptura: null, extra: { a: 1 }, nada: undefined })).toEqual({
      integra: 'Sí',
      eventos: 4,
      reporte_id: 'x',
      primera_ruptura: null,
      extra: '{"a":1}',
      nada: null,
    });
    expect(aFilaTabla({ integra: false })).toEqual({ integra: 'No' });
  });

  it('filasVista añade el conteo exacto a la fila de la ventana global y descarta lo que no es una fila', () => {
    const integridad = VISTAS_EN_VIVO.find((v) => v.vista === 'v_integridad_cadena')!;
    const fraude = VISTAS_EN_VIVO.find((v) => v.vista === 'v_metricas_fraude')!;
    expect(filasVista(integridad, [{ pct_integros: 100 }], 148)).toEqual([{ pct_integros: 100, expedientes: 148 }]);
    expect(filasVista(integridad, [{ pct_integros: 100 }], null)).toEqual([{ pct_integros: 100, expedientes: null }]);
    expect(filasVista(integridad, [], 0)).toEqual([]);
    expect(filasVista(fraude, [{ categoria: 'recaptura', vp: 3 }, null, 'x', [1]], 9)).toEqual([{ categoria: 'recaptura', vp: 3 }]);
    expect(filasVista(fraude, null, null)).toEqual([]);
  });
});

describe('vistas del tablero', () => {
  it('evaluacion por defecto; la URL solo elige entre evaluacion, operacion y uso', () => {
    expect(VISTAS_METRICAS.map((v) => v.id)).toEqual(['evaluacion', 'operacion', 'impacto', 'uso']);
    expect(VISTAS_METRICAS.map((v) => v.etiqueta)).toEqual(['Evaluación', 'Operación', 'Infracciones y ciudadanía', 'Uso de la app']);
    expect(vistaMetricas(null)).toBe('evaluacion');
    expect(vistaMetricas(undefined)).toBe('evaluacion');
    expect(vistaMetricas('')).toBe('evaluacion');
    expect(vistaMetricas('operacion')).toBe('operacion');
    expect(vistaMetricas('uso')).toBe('uso');
    expect(vistaMetricas('impacto')).toBe('impacto');
    expect(vistaMetricas('corridas')).toBe('evaluacion');
    expect(vistaMetricas('toString')).toBe('evaluacion');
  });
});

describe('traducirErrorMetricas', () => {
  const casos: [unknown, string][] = [
    [{ code: '42501', message: 'evaluacion_origen_no_permitido: qtpillo_simulador solo registra corridas simuladas' }, 'MET-ORIGEN'],
    [{ code: '42501', message: 'evaluacion_no_autorizada: registran corridas el worker, el simulador y la administracion' }, 'MET-ROL'],
    [{ code: '42501', message: 'retirar_evaluacion_corrida_no_autorizado: solo la administracion retira corridas' }, 'MET-ROL'],
    [{ code: '42501', message: 'permission denied for function registrar_evaluacion_corrida' }, 'MET-ROL'],
    [{ code: '22023', message: 'evaluacion_contrato_invalido: dataset.hash invalido; estado invalido' }, 'MET-CONTRATO'],
    [{ code: '22023', message: 'evaluacion_incoherente: fraude.recaptura.f1 no sale de vp/fp/fn' }, 'MET-INCOHERENTE'],
    [{ code: '22023', message: 'evaluacion_ya_retirada: la corrida ya fue retirada' }, 'MET-RETIRADA'],
    [{ code: '22023', message: 'motivo_invalido: el retiro exige un motivo de 1 a 200 caracteres' }, 'MET-MOTIVO'],
    [{ code: '22023', message: 'origen_requerido: las lecturas de evaluaciones exigen el origen de los datos' }, 'MET-FILTRO'],
    [{ code: '22023', message: 'particion_requerida' }, 'MET-FILTRO'],
    [{ code: 'P0002', message: 'evaluacion_inexistente: c0000000-0000-4000-8000-000000000009' }, 'MET-INEXISTENTE'],
    [{ code: 'P0002', message: 'no existe' }, 'MET-INEXISTENTE'],
    [new TypeError('Failed to fetch'), 'MET-RED'],
    [{ message: 'NetworkError when attempting to fetch resource.' }, 'MET-RED'],
    [{ code: '23514', message: 'violates check constraint' }, 'MET-DESC'],
    [{ code: '42501', message: 'metricas_no_autorizadas: las metricas son de validacion y administracion' }, 'MET-ROL'],
    [{ code: 'PGRST202', message: 'Could not find the function public.metricas_operacion' }, 'MET-NO-DISPONIBLE'],
    [{ code: 'QX-SIN-RPC', message: 'rpc_no_disponible: metricas_uso' }, 'MET-NO-DISPONIBLE'],
    [{ code: 'P0001', message: 'rango_fechas_invalido: desde <= hasta y como maximo 366 dias' }, 'MET-RANGO'],
    [{ code: '22007', message: 'invalid input syntax for type date' }, 'MET-RANGO'],
    [{ code: '22008', message: 'date/time field value out of range' }, 'MET-RANGO'],
    [{ code: 'P0001', message: 'origen_invalido: el origen es real o simulado' }, 'MET-FILTRO'],
    [{ code: 'P0001', message: 'ciudad_invalida: la ciudad es un codigo DANE de 5 digitos' }, 'MET-FILTRO'],
    [null, 'MET-DESC'],
    [undefined, 'MET-DESC'],
  ];

  it.each(casos)('%o → %s', (error, codigo) => {
    const t = traducirErrorMetricas(error);
    expect(t.codigo).toBe(codigo);
    expect(t.mensaje.length).toBeGreaterThan(10);
  });

  it('conserva el detalle de la base (claves y métricas, sin PII) en contrato e incoherencia y lo acota', () => {
    expect(traducirErrorMetricas({ code: '22023', message: 'evaluacion_incoherente: fraude.recaptura.f1 no sale de vp/fp/fn' }).mensaje).toContain('Detalle: fraude.recaptura.f1 no sale de vp/fp/fn');
    expect(traducirErrorMetricas({ code: '22023', message: `evaluacion_contrato_invalido: ${'x'.repeat(400)}` }).mensaje.length).toBeLessThan(420);
    expect(traducirErrorMetricas({ code: '22023', message: 'evaluacion_contrato_invalido:' }).mensaje).not.toContain('Detalle');
    expect(traducirErrorMetricas({ code: '22023', message: 'x', details: 'evaluacion_ya_retirada', hint: 'nada' }).codigo).toBe('MET-RETIRADA');
  });
});

import publicasValidas from '@contratos/examples/estadisticas_publicas.v1.valido.json';
import type { EstadisticasPublicasV1 } from '@contratos/generated/ts/estadisticas_publicas.v1';

import {
  CITA_DATOS,
  COLUMNAS_CSV,
  CONDICIONES_REUTILIZACION,
  ETIQUETA_CODIGO,
  FUENTE_DATOS,
  NOTA_DATOS_ABIERTOS,
  barrasPorCodigo,
  campoCsv,
  csvCifras,
  jsonCifras,
  mesLegible,
  mesesCifras,
  nombreArchivo,
  tarjetasCifras,
  textoMedianaDecision,
} from './cifras-publicas.logica';

/** Formato real de la base: el ejemplo válido del contrato (k = 5, C.14 y «otros» suprimidos, julio y agosto suprimidos). */
const D = publicasValidas.value as EstadisticasPublicasV1;
const SUPRIMIDA = { n: null, suprimido: true } as const;
const con = (cambios: Partial<EstadisticasPublicasV1>): EstadisticasPublicasV1 => ({ ...D, ...cambios });

/**
 * Formato de la base (lote 99): cada cifra publicada redondeada al múltiplo de 5 más cercano, k múltiplo de 5, partes
 * que no suman su total y `decididos_por_persona` oculta por supresión complementaria aunque haya muchas decisiones.
 */
const COMO_LA_BASE: EstadisticasPublicasV1 = {
  ...D,
  k: 5,
  totales: {
    recibidos: { n: 150, suprimido: false },
    en_proceso: { n: 20, suprimido: false },
    decididos_por_persona: { n: null, suprimido: true },
    aprobados: { n: 70, suprimido: false },
    rechazados: { n: 25, suprimido: false },
    no_verificables: { n: 30, suprimido: false },
  },
  integridad: { expedientes: { n: 150, suprimido: false }, integros: { n: 150, suprimido: false } },
};

describe('«QTPillo en cifras»', () => {
  it('con el formato de la base: múltiplos de 5 y decididos por una persona oculta aunque las partes no sumen su total', () => {
    const tarjetas = tarjetasCifras(COMO_LA_BASE);
    expect(tarjetas.map((t) => t.valor)).toEqual(['150', 'Oculta por privacidad', '70', '25', '30', '20']);
    expect(tarjetas[1]).toMatchObject({ testid: 'cifra-decididos-por-persona', suprimida: true });
    expect(tarjetas.some((t) => /menos de/.test(`${t.valor} ${t.detalle}`))).toBe(false);
  });

  it('tarjetas del piloto con el dato de los últimos 30 días', () => {
    const tarjetas = tarjetasCifras(D);
    expect(tarjetas.map((t) => t.testid)).toEqual([
      'cifra-recibidos',
      'cifra-decididos-por-persona',
      'cifra-aprobados',
      'cifra-rechazados',
      'cifra-no-verificables',
      'cifra-en-proceso',
    ]);
    expect(tarjetas.map((t) => t.valor)).toEqual(['148', '96', '71', '25', '31', '21']);
    expect(tarjetas[0]?.detalle).toContain('Últimos 30 días: 95.');
    // Quien revisa aprueba el reporte como evidencia; la infracción la establece la autoridad (Ley 769, art. 129).
    expect(tarjetas[2]?.detalle).toMatch(/^Una persona aprobó el reporte\. Últimos 30 días: /);
    expect(tarjetas[3]?.detalle).toMatch(/^Una persona revisó el reporte y decidió que no sigue adelante\. Últimos 30 días: /);
    expect(tarjetas.some((t) => /confirm\S* la infracci/i.test(t.detalle))).toBe(false);
    const conSuprimida = tarjetasCifras(con({ totales: { ...D.totales, rechazados: SUPRIMIDA } }));
    expect(conSuprimida[3]).toMatchObject({ valor: 'Oculta por privacidad', suprimida: true });
  });

  it('mediana hasta la decisión en horas o una frase honesta con menos de k decisiones', () => {
    expect(textoMedianaDecision(D)).toBe('18,5 horas');
    expect(textoMedianaDecision(con({ mediana_horas_decision_90d: 1 }))).toBe('1,0 hora');
    expect(textoMedianaDecision(con({ mediana_horas_decision_90d: null }))).toMatch(/Aún no hay suficientes decisiones/);
  });

  it('barras por código: proporción sobre la mayor publicada; la suprimida sin barra y «oculta por privacidad»', () => {
    const barras = barrasPorCodigo(D);
    expect(barras.map((b) => b.testid)).toEqual(['codigo-c02', 'codigo-c03', 'codigo-c14', 'codigo-c24', 'codigo-b03', 'codigo-otros']);
    expect(barras[0]).toMatchObject({ texto: '40', proporcion: 1, suprimida: false });
    expect(barras[1]?.proporcion).toBeCloseTo(7 / 40);
    expect(barras[2]).toMatchObject({ texto: 'oculta por privacidad', proporcion: null, suprimida: true });
    expect(barras[0]?.etiqueta).toBe(`C.02 · ${ETIQUETA_CODIGO['C.02']}`);
    expect(barras[5]?.etiqueta).toBe('Otros códigos');
    // Todo suprimido: ninguna barra.
    const todoSuprimido = barrasPorCodigo(con({ por_codigo: [{ codigo: 'C.02', n: null, suprimido: true }] }));
    expect(todoSuprimido[0]?.proporcion).toBeNull();
  });

  it('meses con recibidos y aprobados; los suprimidos sin barra', () => {
    const meses = mesesCifras(D);
    expect(meses.map((m) => m.etiqueta)).toEqual(['julio de 2026', 'agosto de 2026', 'septiembre de 2026']);
    expect(meses[0]?.recibidos).toMatchObject({ texto: 'oculta por privacidad', proporcion: null });
    expect(meses[2]?.recibidos).toMatchObject({ texto: '87', proporcion: 1 });
    expect(meses[2]?.aprobados).toMatchObject({ texto: '41', proporcion: 1 });
    expect(mesLegible('2026-13')).toBe('2026-13');
    expect(mesLegible('sin mes')).toBe('sin mes');
  });
});

describe('datos abiertos', () => {
  it('campoCsv sigue RFC 4180: comillas si hay coma, comillas o salto de línea; las comillas se duplican', () => {
    expect(campoCsv('recibidos')).toBe('recibidos');
    expect(campoCsv(12)).toBe('12');
    expect(campoCsv(true)).toBe('true');
    expect(campoCsv(null)).toBe('');
    expect(campoCsv('QTPillo, piloto')).toBe('"QTPillo, piloto"');
    expect(campoCsv('dijo "hola"')).toBe('"dijo ""hola"""');
    expect(campoCsv('dos\r\nlíneas')).toBe('"dos\r\nlíneas"');
  });

  it('CSV con cabecera, CRLF, una fila por cifra, n vacío y suprimido=true en las suprimidas, fecha y fuente', () => {
    const csv = csvCifras(D);
    expect(csv.endsWith('\r\n')).toBe(true);
    const lineas = csv.split('\r\n').slice(0, -1);
    expect(lineas[0]).toBe(COLUMNAS_CSV.join(','));
    // 6 + 6 por periodo, 2 de integridad, 1 mediana, 6 códigos y 2 por cada uno de los 3 meses.
    expect(lineas).toHaveLength(1 + 12 + 2 + 1 + 6 + 6);
    const fuente = `"${FUENTE_DATOS}"`;
    expect(lineas[1]).toBe(`totales,piloto,recibidos,148,false,${D.generado_en},${fuente}`);
    expect(lineas).toContain(`aprobados_por_codigo,piloto,C.14,,true,${D.generado_en},${fuente}`);
    expect(lineas).toContain(`por_mes,2026-07,recibidos,,true,${D.generado_en},${fuente}`);
    expect(lineas).toContain(`mediana_horas_decision,ultimos_90_dias,horas,18.5,false,${D.generado_en},${fuente}`);
    const sinMediana = csvCifras(con({ mediana_horas_decision_90d: null }));
    expect(sinMediana).toContain(`mediana_horas_decision,ultimos_90_dias,horas,,true,`);
    // Cada registro tiene exactamente las siete columnas (la fuente lleva una coma y va entre comillas).
    for (const linea of lineas) expect(linea.replace(fuente, 'F').split(',')).toHaveLength(COLUMNAS_CSV.length);
  });

  it('JSON con la cita, las condiciones, la fecha de cálculo, la de consulta y la instantánea completa', () => {
    const documento = JSON.parse(jsonCifras(D, new Date('2026-09-27T20:00:00Z'))) as Record<string, unknown>;
    expect(documento).toMatchObject({
      fuente: FUENTE_DATOS,
      cita: CITA_DATOS,
      condiciones: CONDICIONES_REUTILIZACION,
      nota: NOTA_DATOS_ABIERTOS,
      politica: '/derechos-de-autor',
      contrato: 'estadisticas_publicas.v1',
      generado_en: D.generado_en,
      consultado_en: '2026-09-27T20:00:00.000Z',
    });
    expect(documento['cifras']).toEqual(D);
    expect(CONDICIONES_REUTILIZACION).toContain('«Fuente: QTPillo, piloto operado por Quipux»');
    expect(NOTA_DATOS_ABIERTOS).toContain('redondeada al múltiplo de 5');
  });

  it('nombre del archivo con la fecha de cálculo', () => {
    expect(nombreArchivo(D, 'csv')).toBe('cifras-publicas-qtpillo-2026-09-27.csv');
    expect(nombreArchivo(con({ generado_en: 'sin fecha' }), 'json')).toBe('cifras-publicas-qtpillo-sin-fecha.json');
  });
});

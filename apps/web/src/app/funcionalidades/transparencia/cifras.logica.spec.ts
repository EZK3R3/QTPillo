import publicasValidas from '@contratos/examples/estadisticas_publicas.v1.valido.json';
import type { EstadisticasPublicasV1 } from '@contratos/generated/ts/estadisticas_publicas.v1';

import { PORCENTAJE, VOCABULARIO_MOTOR, problemasDeVocabulario } from '../../compartido/institucional/vocabulario.fixtures';
import {
  CITA_DATOS,
  NOTA_DATOS_ABIERTOS,
  NOTA_REDONDEO,
  TEXTO_OCULTA,
  COLUMNAS_CSV,
  CONDICIONES_REUTILIZACION,
  ETIQUETA_CODIGO,
  FUENTE_DATOS,
  barrasPorCodigo,
  campoCsv,
  cifrasPortada,
  csvCifras,
  esSuprimida,
  estadoCifras,
  formatearMomento,
  jsonCifras,
  mesLegible,
  mesesCifras,
  nombreArchivo,
  tarjetasCifras,
  textoCifra,
  textoDeTotal,
  textoIntegridad,
  textoMedianaDecision,
  traducirErrorTransparencia,
  valorSolo,
} from './cifras.logica';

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

describe('cifras públicas', () => {
  it('una cifra suprimida se muestra como «oculta por privacidad», nunca como cero ni como «menos de k»', () => {
    expect(textoCifra({ n: 150, suprimido: false })).toBe('150');
    expect(textoCifra({ n: 1240, suprimido: false })).toBe('1.240');
    expect(textoCifra(SUPRIMIDA)).toBe(TEXTO_OCULTA);
    expect(TEXTO_OCULTA).toBe('oculta por privacidad');
    expect(valorSolo(TEXTO_OCULTA)).toBe('Oculta por privacidad');
    expect(valorSolo('')).toBe('');
    expect(esSuprimida(SUPRIMIDA)).toBe(true);
    expect(esSuprimida({ n: 7, suprimido: false })).toBe(false);
  });

  it('con el formato de la base: múltiplos de 5 y decididos por una persona oculta aunque las partes no sumen su total', () => {
    const tarjetas = tarjetasCifras(COMO_LA_BASE);
    expect(tarjetas.map((t) => t.valor)).toEqual(['150', 'Oculta por privacidad', '70', '25', '30', '20']);
    expect(tarjetas[1]).toMatchObject({ testid: 'cifra-decididos-por-persona', suprimida: true });
    expect(tarjetas.some((t) => /menos de/.test(`${t.valor} ${t.detalle}`))).toBe(false);
    expect(textoIntegridad(COMO_LA_BASE)).toBe('150 de 150');
    expect(cifrasPortada(COMO_LA_BASE).map((c) => [c.valor, c.oculta])).toEqual([
      ['150', false],
      ['Oculta por privacidad', true],
      ['150 de 150', false],
    ]);
    expect(NOTA_REDONDEO).toBe('Cifras aproximadas, redondeadas a múltiplos de 5.');
  });

  it('«X de Y» solo con las dos cifras publicadas', () => {
    expect(textoDeTotal({ n: 140, suprimido: false }, { n: 148, suprimido: false })).toBe('140 de 148');
    expect(textoDeTotal(SUPRIMIDA, { n: 148, suprimido: false })).toBeNull();
    expect(textoDeTotal({ n: 140, suprimido: false }, SUPRIMIDA)).toBeNull();
    expect(textoIntegridad(D)).toBe('148 de 148');
  });

  it('estado: sin instantánea, suprimida (aún no hay suficientes reportes) o lista', () => {
    expect(estadoCifras(null)).toBe('sin_datos');
    expect(estadoCifras(D)).toBe('lista');
    expect(estadoCifras(con({ totales: { ...D.totales, recibidos: SUPRIMIDA } }))).toBe('suprimida');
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

  it('formatearMomento en la hora de Bogotá; sin fecha, «—»', () => {
    expect(formatearMomento('2026-09-27T14:07:00.412958+00:00')).toMatch(/27 de septiembre de 2026.*9:07/);
    expect(formatearMomento(null)).toBe('—');
    expect(formatearMomento('no es fecha')).toBe('—');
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

describe('resumen de la portada', () => {
  it('tres conteos sin porcentajes ni vocabulario del motor; la integridad como «X de Y»', () => {
    const cifras = cifrasPortada(D);
    expect(cifras).toEqual([
      { testid: 'portada-cifra-recibidos', titulo: 'reportes recibidos', valor: '148', oculta: false },
      { testid: 'portada-cifra-decididos', titulo: 'decididos por una persona', valor: '96', oculta: false },
      { testid: 'portada-cifra-integros', titulo: 'expedientes íntegros', valor: '148 de 148', oculta: false },
    ]);
    const texto = [...cifras.map((c) => `${c.testid} ${c.valor} ${c.titulo}`), NOTA_REDONDEO, TEXTO_OCULTA].join('\n');
    expect(texto).not.toMatch(VOCABULARIO_MOTOR);
    expect(texto).not.toMatch(PORCENTAJE);
    expect(problemasDeVocabulario(texto)).toEqual([]);
  });

  it('suprimidas: «Oculta por privacidad», también la integridad', () => {
    const suprimidas = cifrasPortada(con({ totales: { ...D.totales, recibidos: SUPRIMIDA }, integridad: { expedientes: SUPRIMIDA, integros: SUPRIMIDA } }));
    expect(suprimidas.map((c) => c.valor)).toEqual(['Oculta por privacidad', '96', 'Oculta por privacidad']);
    expect(suprimidas.map((c) => c.oculta)).toEqual([true, false, true]);
  });
});

describe('traducirErrorTransparencia', () => {
  it.each([
    [{ code: 'PGRST202', message: 'Could not find the function public.estadisticas_publicas' }, 'TRA-NO-DISPONIBLE'],
    [{ message: 'rpc_no_disponible: estadisticas_publicas' }, 'TRA-NO-DISPONIBLE'],
    [new TypeError('Failed to fetch'), 'TRA-RED'],
    [{ code: 'XX000', message: 'internal error' }, 'TRA-DESC'],
    [null, 'TRA-DESC'],
  ])('%o → %s, sin el texto de la base', (error, codigo) => {
    const t = traducirErrorTransparencia(error);
    expect(t.codigo).toBe(codigo);
    expect(t.mensaje).not.toMatch(/function|internal|fetch/i);
  });
});

import ejemplo from '@contratos/examples/metricas_impacto.v1.valido.json';

import { fraccion, wilson } from '../estadistica.logica';
import { formatearDia } from '../periodo.logica';
import { IMPACTO, conCambios } from './impacto.fixtures';
import {
  ANCHO_ESTRECHO_SANKEY,
  BANDAS,
  COLOR_RESULTADO,
  COLUMNAS_INFRACCIONES,
  COLUMNAS_TRAMOS,
  DIAS_IMPACTO,
  NODO_RECIBIDOS,
  OPACIDAD_ENLACE,
  RESULTADOS,
  SERIES_INFRACCIONES,
  alcanceLectura,
  altoInfracciones,
  aprobacion,
  codigosOrdenados,
  colorResultado,
  concordanciaVehiculos,
  ejesDecisiones,
  ejesVehiculos,
  etiquetaNodo,
  filasAvisos,
  filasFlujo,
  filasInfracciones,
  filasReincidencia,
  filasTramos,
  filasVias,
  flujoOrdenado,
  impactoVacio,
  intervalosTramos,
  kpisImpacto,
  mensajeErrorImpacto,
  metadatosImpacto,
  nodoBanda,
  nombreCsv,
  opcionFlujo,
  opcionInfracciones,
  otrosResultados,
  repartoCuentas,
  repartoNuevos,
  repartoRelato,
  resumenFlujo,
  resumenInfracciones,
  resumenPeriodoImpacto,
  textoA14,
  textoAprobacionIc,
  textoIc,
  totalDecisiones,
  totalesPorBanda,
  totalesPorResultado,
  valorFraccion,
  valoresDecisiones,
  valoresVehiculos,
  type MetricasImpacto,
} from './impacto.logica';

/**
 * IM-02..IM-08 con el ejemplo válido de `metricas_impacto.v1` (el formato real de la base) y variantes sintéticas:
 * Sankey de tres niveles con el color de su banda, barras apiladas ordenadas por propuestos, matrices, tramos con Wilson,
 * repartos y placas solo como cantidades. La aprobación nunca cuenta los devueltos.
 */

interface Serie {
  readonly name: string;
  readonly stack: string;
  readonly barMaxWidth: number;
  readonly itemStyle: { readonly color: string };
  readonly data: readonly (number | { readonly value: number; readonly itemStyle: { readonly borderRadius: readonly number[] } })[];
}

const PALETA = { categorica: ['#g1', '#g2', '#g3', '#g4', '#g5'], contexto: '#ctx', texto: '#txt', fondo: '#bg' };
const PLACA = /[A-Z]{3}[0-9]{2}[0-9A-Z]/;
const UUID = /[0-9a-f]{8}-[0-9a-f]{4}-/i;

describe('impacto.logica — universo, periodo y CSV', () => {
  it('el fixture es el ejemplo válido del contrato', () => {
    expect(IMPACTO).toEqual(ejemplo.value);
    expect(DIAS_IMPACTO).toBe(90);
  });

  it('vacío solo sin reportes del origen ni reportes sin origen', () => {
    expect(impactoVacio(IMPACTO)).toBe(false);
    expect(impactoVacio(conCambios({ universo: { reportes: 0, decididos: 0, sin_origen: 2 } }))).toBe(false);
    expect(impactoVacio(conCambios({ universo: { reportes: 0, decididos: 0, sin_origen: 0 } }))).toBe(true);
  });

  it('periodo, metadatos y nombre de los CSV sin datos personales', () => {
    expect(resumenPeriodoImpacto(IMPACTO, 'Medellín')).toBe(`Del ${formatearDia('2026-09-01')} al ${formatearDia('2026-09-29')} · Medellín`);
    expect(resumenPeriodoImpacto(IMPACTO, null)).toContain('· 05001');
    expect(resumenPeriodoImpacto(conCambios({ ciudad_id: null }), 'Medellín')).toContain('todas las ciudades');
    expect(metadatosImpacto(IMPACTO, 'Medellín')).toEqual([
      'Origen: Real',
      'Periodo: 2026-09-01 a 2026-09-29 (días de Bogotá, ambos incluidos)',
      'Ciudad: Medellín (05001)',
      'Calculado por la base: 2026-09-29T15:42:11.037520+00:00',
    ]);
    expect(metadatosImpacto(IMPACTO, null)[2]).toBe('Ciudad: 05001 (05001)');
    expect(metadatosImpacto(conCambios({ ciudad_id: null, origen: 'simulado' }), null).slice(0, 3)).toEqual([
      'Origen: Simulado',
      'Periodo: 2026-09-01 a 2026-09-29 (días de Bogotá, ambos incluidos)',
      'Ciudad: Todas las ciudades',
    ]);
    expect(nombreCsv('flujo', IMPACTO)).toBe('impacto-flujo-real-2026-09-01-2026-09-29');
  });
});

describe('impacto.logica — recorrido (Sankey)', () => {
  it('totales por banda y por resultado; el flujo en orden fijo', () => {
    expect(totalesPorBanda(IMPACTO)).toEqual({ descartar: 4, revisar: 8, aceptar: 6 });
    expect(totalesPorResultado(IMPACTO)).toEqual({
      aprobado: 6,
      rechazado: 3,
      devuelto: 1,
      duplicado_humano: 1,
      duplicado_ia: 1,
      descartado_ia: 3,
      en_espera: 3,
      en_proceso: 0,
    });
    expect(flujoOrdenado(IMPACTO).map((f) => `${f.banda}/${f.resultado}`)).toEqual([
      'descartar/duplicado_ia',
      'descartar/descartado_ia',
      'revisar/aprobado',
      'revisar/rechazado',
      'revisar/devuelto',
      'revisar/en_espera',
      'aceptar/aprobado',
      'aceptar/duplicado_humano',
      'aceptar/en_espera',
    ]);
    expect(BANDAS).toEqual(['descartar', 'revisar', 'aceptar']);
    expect(RESULTADOS).toHaveLength(8);
  });

  it('tres niveles: Recibidos → banda (contexto) → resultado con su color de la vista; enlaces del color del resultado al 35 %', () => {
    interface Opcion {
      series: [
        {
          type: string;
          data: { name: string; itemStyle: { color: string } }[];
          links: { source: string; target: string; value: number; lineStyle: { color: string; opacity: number } }[];
          layoutIterations: number;
          right: number;
          label: { color: string; textBorderColor: string };
        },
      ];
      media: { query: { maxWidth: number }; option: { series: { left: number; right: number; levels: { depth: number; label: { position: unknown } }[] }[] } }[];
    }
    const opcion = opcionFlujo(IMPACTO, PALETA) as unknown as Opcion;
    const serie = opcion.series[0];
    expect(serie.type).toBe('sankey');
    expect(serie.layoutIterations).toBe(0);
    expect(serie.label).toMatchObject({ color: '#txt', textBorderColor: '#bg' });
    // A-09: el color significa lo mismo en toda la vista — aprobado g1, rechazado g2 y en espera g4, como en las infracciones.
    expect(serie.data.map((n) => [n.name, n.itemStyle.color])).toEqual([
      [NODO_RECIBIDOS, '#ctx'],
      ['IA: descartar', '#ctx'],
      ['IA: revisar', '#ctx'],
      ['IA: aceptar', '#ctx'],
      ['Aprobado', '#g1'],
      ['Rechazado', '#g2'],
      ['Devuelto', '#ctx'],
      ['Duplicado (persona)', '#ctx'],
      ['Duplicado (IA)', '#ctx'],
      ['Descartado por la IA', '#ctx'],
      ['En espera de revisión', '#g4'],
    ]);
    const colorInfraccion = new Map(SERIES_INFRACCIONES.map((x) => [x.clave, x.color]));
    expect([colorInfraccion.get('aprobados'), colorInfraccion.get('rechazados'), colorInfraccion.get('en_espera')]).toEqual([
      COLOR_RESULTADO.aprobado,
      COLOR_RESULTADO.rechazado,
      COLOR_RESULTADO.en_espera,
    ]);
    expect(serie.links.slice(0, 3)).toEqual([
      { source: 'Recibidos', target: 'IA: descartar', value: 4, lineStyle: { color: '#ctx', opacity: OPACIDAD_ENLACE } },
      { source: 'Recibidos', target: 'IA: revisar', value: 8, lineStyle: { color: '#ctx', opacity: 0.35 } },
      { source: 'Recibidos', target: 'IA: aceptar', value: 6, lineStyle: { color: '#ctx', opacity: 0.35 } },
    ]);
    expect(serie.links).toHaveLength(12);
    expect(serie.links.at(-1)).toEqual({ source: 'IA: aceptar', target: 'En espera de revisión', value: 1, lineStyle: { color: '#g4', opacity: 0.35 } });
    // A-18: en un lienzo estrecho los rótulos van dentro del diagrama, sin la reserva de 184 px.
    expect(serie.right).toBe(184);
    expect(opcion.media[0]!.query.maxWidth).toBe(ANCHO_ESTRECHO_SANKEY);
    expect(opcion.media[0]!.option.series[0]).toMatchObject({ left: 8, right: 8 });
    expect(opcion.media[0]!.option.series[0]!.levels.map((l) => [l.depth, l.label.position])).toEqual([
      [0, [0, -20]],
      [1, 'left'],
      [2, 'left'],
    ]);
    // Una banda sin reportes no tiene nodo; un resultado sin color categórico cae al contexto.
    const soloRevisar = opcionFlujo(conCambios({ flujo: [{ banda: 'revisar', resultado: 'aprobado', n: 2 }] }), { ...PALETA, categorica: [] }) as unknown as Opcion;
    expect(soloRevisar.series[0].data.map((n) => [n.name, n.itemStyle.color])).toEqual([
      ['Recibidos', '#ctx'],
      ['IA: revisar', '#ctx'],
      ['Aprobado', '#ctx'],
    ]);
    expect(colorResultado('en_proceso', PALETA)).toBe('#ctx');
  });

  it('rótulos directos con la cifra en es-CO y un resumen en texto', () => {
    expect(nodoBanda('aceptar')).toBe('IA: aceptar');
    expect(etiquetaNodo({ name: 'IA: revisar', value: 1240 })).toBe('IA: revisar: 1.240');
    expect(etiquetaNodo({ name: 'Recibidos' })).toBe('Recibidos');
    expect(etiquetaNodo({ value: 3 })).toBe(': 3');
    expect(resumenFlujo(IMPACTO)).toBe(
      '18 reportes recibidos. Banda sugerida por la IA: descartar 4, revisar 8, aceptar 6. Resultado: aprobado 6, rechazado 3, devuelto 1, duplicado (persona) 1, duplicado (ia) 1, descartado por la ia 3, en espera de revisión 3.',
    );
    expect(resumenFlujo(conCambios({ universo: { reportes: 1, decididos: 0, sin_origen: 0 }, flujo: [] }))).toBe(
      '1 reporte recibido. Banda sugerida por la IA: ninguna. Resultado: ninguno.',
    );
  });

  it('tabla del flujo: banda, resultado, reportes y proporción sobre la banda', () => {
    const filas = filasFlujo(IMPACTO);
    expect(filas[0]).toEqual({ banda: 'Descartar', resultado: 'Duplicado (IA)', n: 1, proporcion: 0.25 });
    expect(filas[2]).toEqual({ banda: 'Revisar', resultado: 'Aprobado', n: 2, proporcion: 0.25 });
    expect(filas).toHaveLength(9);
  });
});

describe('impacto.logica — aprobación e indicadores', () => {
  it('la aprobación es aprobados / (aprobados + rechazados): los devueltos no entran', () => {
    const tasa = aprobacion(IMPACTO);
    const esperado = wilson(6, 9)!;
    expect(tasa).toMatchObject({ x: 6, n: 9, valor: 6 / 9, nPequeno: true, devueltos: 1, texto: '6 de 9' });
    expect(tasa.ic95?.bajo).toBeCloseTo(esperado.bajo, 10);
    expect(valorFraccion(tasa)).toBe('66,7 %');
    expect(textoIc(tasa)).toMatch(/^IC 95 %: \d+,\d %–\d+,\d %$/);
    const sinDecisiones = aprobacion(conCambios({ flujo: [{ banda: 'revisar', resultado: 'devuelto', n: 2 }] }));
    expect(valorFraccion(sinDecisiones)).toBe('No calculable (n = 0)');
    expect(textoIc(sinDecisiones)).toBe('');
  });

  it('cinco indicadores con el ejemplo: reportes, personas, aprobación, infracción y placas', () => {
    const kpis = kpisImpacto(IMPACTO, new Map([['C.02', 'Estacionar en sitio prohibido']]));
    expect(kpis.map((k) => k.testid)).toEqual(['kpi-im-reportes', 'kpi-im-autores', 'kpi-im-aprobacion', 'kpi-im-infraccion', 'kpi-im-placas']);
    expect(kpis[0]).toMatchObject({ valor: '18', detalle: '11 con decisión humana', nPequeno: false });
    expect(kpis[1]).toMatchObject({ valor: '12', detalle: '9 nuevas · 3 recurrentes' });
    expect(kpis[2]!.valor).toBe('66,7 %');
    expect(kpis[2]!.detalle).toMatch(/^6 de 9 decididos · IC 95 %: .+ · sin contar 1 devuelto \(no es decisión final\)$/);
    expect(kpis[2]!.nPequeno).toBe(true);
    expect(kpis[3]).toMatchObject({ valor: 'C.02', detalle: 'Estacionar en sitio prohibido · 9 de 16 reportes con propuesta de la IA' });
    expect(kpis[4]).toMatchObject({
      etiqueta: 'Placas legibles',
      valor: '76,5 %',
      detalle: '13 de 17 vehículos objetivo con placa leída · IC 95 %: 52,7 %–90,4 % · 11 placas distintas',
      nPequeno: true,
    });
    for (const k of kpis) {
      expect(k.valor + k.detalle).not.toMatch(PLACA);
      expect(k.valor + k.detalle).not.toMatch(UUID);
    }
  });

  it('sin decisiones, sin propuestas y sin vehículos: lo no calculable se dice, sin ceros de relleno', () => {
    const d = conCambios({
      universo: { reportes: 1, decididos: 0, sin_origen: 0 },
      flujo: [{ banda: 'aceptar', resultado: 'devuelto', n: 2 }],
      infracciones: { sin_propuesta: 1, codigos: [] },
      ciudadania: { ...IMPACTO.ciudadania, nuevos: 1, recurrentes: 1 },
      placas: { vehiculos_objetivo: 0, con_placa: 0, distintas: 1, reincidencia: IMPACTO.placas.reincidencia, pares_autor_placa_repetidos: 0 },
    });
    const kpis = kpisImpacto(d, new Map());
    expect(kpis[1]!.detalle).toBe('1 nueva · 1 recurrente');
    expect(kpis[2]).toMatchObject({ valor: 'No calculable (n = 0)', detalle: 'Ningún reporte aprobado ni rechazado en el periodo', nPequeno: false });
    expect(kpis[3]).toMatchObject({ valor: 'Sin propuestas', detalle: '1 reporte sin propuesta de código de la IA' });
    expect(kpis[4]).toMatchObject({ valor: 'No calculable (n = 0)', detalle: 'Ningún vehículo objetivo detectado' });
    expect(kpisImpacto(conCambios({ infracciones: { sin_propuesta: 3, codigos: [] } }), new Map())[3]!.detalle).toBe('3 reportes sin propuesta de código de la IA');
    // Sin devueltos, el detalle no los menciona; sin descripción del catálogo, solo la cifra.
    const sinDevueltos = kpisImpacto(conCambios({ flujo: [{ banda: 'aceptar', resultado: 'aprobado', n: 40 }] }), new Map());
    expect(sinDevueltos[2]!.detalle).not.toContain('devuelto');
    expect(sinDevueltos[2]!.nPequeno).toBe(false);
    expect(sinDevueltos[3]!.detalle).toBe('9 de 16 reportes con propuesta de la IA');
  });
});

describe('impacto.logica — infracciones', () => {
  it('ordenadas por propuestos y, a igualdad, por código; otros = el resto de resultados', () => {
    expect(codigosOrdenados(IMPACTO).map((c) => c.codigo)).toEqual(['C.02', 'C.14', 'C.03', 'B.03', 'C.24']);
    expect(codigosOrdenados(IMPACTO).map(otrosResultados)).toEqual([1, 1, 1, 1, 1]);
    expect(otrosResultados({ codigo: 'C.02', propuestos: 1, aprobados: 1, rechazados: 1, en_espera: 0, confirmados: 0 })).toBe(0);
  });

  it('barras horizontales apiladas: g1 aprobados, g2 rechazados, g4 en espera, contexto otros; ≤ 24 px y esquina solo en el último tramo', () => {
    const opcion = opcionInfracciones(IMPACTO, PALETA) as { yAxis: { data: string[]; inverse: boolean }; series: Serie[] };
    expect(opcion.yAxis).toMatchObject({ type: 'category', inverse: true, data: ['C.02', 'C.14', 'C.03', 'B.03', 'C.24'] });
    expect(opcion.series.map((s) => [s.name, s.itemStyle.color, s.stack, s.barMaxWidth])).toEqual([
      ['Aprobados', '#g1', 'propuestos', 24],
      ['Rechazados', '#g2', 'propuestos', 24],
      ['En espera', '#g4', 'propuestos', 24],
      ['Otros resultados', '#ctx', 'propuestos', 24],
    ]);
    expect(opcion.series[0]!.data).toEqual([4, 1, 0, 0, 0]);
    expect(opcion.series[3]!.data[0]).toEqual({ value: 1, itemStyle: { borderRadius: [0, 4, 4, 0] } });
    expect(SERIES_INFRACCIONES.map((s) => s.clave)).toEqual(['aprobados', 'rechazados', 'en_espera', 'otros']);

    // El último tramo no nulo lleva la esquina; un código sin reportes no la lleva en ningún tramo.
    const variantes = conCambios({
      infracciones: {
        sin_propuesta: 0,
        codigos: [
          { codigo: 'C.14', propuestos: 3, aprobados: 1, rechazados: 0, en_espera: 2, confirmados: 1 },
          { codigo: 'C.03', propuestos: 0, aprobados: 0, rechazados: 0, en_espera: 0, confirmados: 0 },
        ],
      },
    });
    const otra = opcionInfracciones(variantes, { ...PALETA, categorica: [] }) as { series: Serie[] };
    expect(otra.series[2]!.data).toEqual([{ value: 2, itemStyle: { borderRadius: [0, 4, 4, 0] } }, 0]);
    expect(otra.series[3]!.data).toEqual([0, 0]);
    expect(otra.series.map((s) => s.itemStyle.color)).toEqual(['#ctx', '#ctx', '#ctx', '#ctx']);
  });

  it('alto por número de códigos, resumen y tabla con la descripción del catálogo si se leyó', () => {
    expect(altoInfracciones(IMPACTO)).toBe(96 + 5 * 36);
    expect(altoInfracciones(conCambios({ infracciones: { sin_propuesta: 0, codigos: [] } }))).toBe(160);
    expect(resumenInfracciones(IMPACTO)).toBe(
      'Reportes por código propuesto por la IA, de más a menos: C.02 9 (4 aprobados), C.14 3 (1 aprobado), C.03 2 (0 aprobados), B.03 1 (0 aprobados), C.24 1 (0 aprobados). 2 reportes sin propuesta.',
    );
    const filas = filasInfracciones(IMPACTO, new Map([['C.02', 'Estacionar en sitio prohibido']]));
    expect(filas[0]).toEqual({
      codigo: 'C.02',
      descripcion: 'Estacionar en sitio prohibido',
      propuestos: 9,
      aprobados: 4,
      rechazados: 2,
      en_espera: 2,
      otros: 1,
      confirmados: 3,
      aprobacion: 4 / 6,
      aprobacion_ic: '4 de 6 · IC 95 %: 30,0 %–90,3 % · n pequeño',
    });
    expect(filas[2]).toMatchObject({ codigo: 'C.03', descripcion: null, aprobacion: 0, aprobacion_ic: '0 de 1 · IC 95 %: 0,0 %–79,3 % · n pequeño' });
    expect(filas[3]).toMatchObject({ codigo: 'B.03', aprobacion: null, aprobacion_ic: 'No calculable (n = 0)' });
    expect(COLUMNAS_INFRACCIONES.at(-1)).toEqual({ clave: 'aprobacion_ic', etiqueta: 'Aprobados de decididos · IC 95 % (Wilson)' });
    expect(textoAprobacionIc(fraccion(30, 40))).toBe('30 de 40 · IC 95 %: 59,8 %–85,8 %');
  });
});

describe('impacto.logica — vehículos', () => {
  it('ejes con los tipos que aparecen en el mismo orden en filas y columnas, y la diagonal de coincidencias', () => {
    const ejes = ejesVehiculos(IMPACTO);
    expect(ejes.filas.map((e) => e.clave)).toEqual(['carro', 'moto', 'taxi', 'bus', 'no_declarado']);
    expect(ejes.columnas.map((e) => e.clave)).toEqual(['carro', 'moto', 'taxi', 'bus', 'no_detectado']);
    expect(ejes.filas.at(-1)!.etiqueta).toBe('No declarado');
    expect(valoresVehiculos(IMPACTO, ejes)).toEqual([
      [8, 0, 1, 0, 0],
      [0, 4, 0, 0, 1],
      [0, 0, 0, 0, 0],
      [0, 0, 0, 1, 0],
      [2, 0, 0, 1, 0],
    ]);
    const conc = concordanciaVehiculos(IMPACTO);
    expect(conc).toMatchObject({ x: 13, n: 14, texto: '13 de 14' });
    const sinNoDeclarados = ejesVehiculos(conCambios({ vehiculos: [{ declarado: 'camion', detectado: 'camion', n: 1 }] }));
    expect(sinNoDeclarados.filas.map((e) => e.etiqueta)).toEqual(['Camión']);
    expect(sinNoDeclarados.columnas.map((e) => e.etiqueta)).toEqual(['Camión']);
    expect(concordanciaVehiculos(conCambios({ vehiculos: [] })).valor).toBeNull();
  });
});

describe('impacto.logica — ciudadanía', () => {
  it('tramos en orden con autores, reportes y aprobación con Wilson; sin decisiones, no calculable', () => {
    const filas = filasTramos(IMPACTO);
    expect(filas.map((f) => f['tramo'])).toEqual(['1 reporte', '2 a 3 reportes', '4 a 9 reportes', '10 o más reportes']);
    expect(filas[0]).toMatchObject({ autores: 9, reportes: 9, aprobados: 3, rechazados: 2, aprobacion: 0.6 });
    expect(filas[0]!['ic95']).toBe('23,1 %–88,2 % · n pequeño');
    expect(filas[3]).toMatchObject({ autores: 0, reportes: 0, aprobacion: null, ic95: null });
    expect(COLUMNAS_TRAMOS.map((c) => c.clave)).toEqual(['tramo', 'autores', 'reportes', 'aprobados', 'rechazados', 'aprobacion', 'ic95']);

    const intervalos = intervalosTramos(IMPACTO);
    expect(intervalos.map((f) => f.clave)).toEqual(['1', '2-3', '4-9', '10+']);
    expect(intervalos[0]!.marcas[0]).toMatchObject({ serie: 0, punto: 0.6 });
    expect(intervalos[0]!.texto).toMatch(/^60,0 % \(IC 95 %: .+\) · 3 de 5 · n pequeño$/);
    expect(intervalos[3]).toMatchObject({ etiqueta: '10 o más reportes', texto: 'No calculable (n = 0) · 0 autores' });
    expect(intervalos[3]!.marcas[0]).toMatchObject({ punto: null, desde: null, hasta: null });
    const grande = intervalosTramos(conCambios({ ciudadania: { ...IMPACTO.ciudadania, tramos: [{ tramo: '1', autores: 1, reportes: 40, aprobados: 30, rechazados: 10 }, ...IMPACTO.ciudadania.tramos.slice(1)] } }));
    expect(grande[0]!.texto).toMatch(/· 30 de 40$/);
    expect(grande[3]!.texto).toBe('No calculable (n = 0) · 0 autores');
    const unAutor = intervalosTramos(conCambios({ ciudadania: { ...IMPACTO.ciudadania, tramos: [{ tramo: '1', autores: 1, reportes: 1, aprobados: 0, rechazados: 0 }, ...IMPACTO.ciudadania.tramos.slice(1)] } }));
    expect(unAutor[0]!.texto).toBe('No calculable (n = 0) · 1 autor');
  });

  it('repartos de cuentas, nuevas y relato con cifras exactas y su proporción', () => {
    expect(repartoCuentas(IMPACTO)).toEqual([
      { etiqueta: 'Cuentas anónimas', n: 4, texto: '4 (33,3 %)' },
      { etiqueta: 'Cuentas registradas', n: 8, texto: '8 (66,7 %)' },
    ]);
    expect(repartoNuevos(IMPACTO).map((p) => p.texto)).toEqual(['9 (75,0 %)', '3 (25,0 %)']);
    expect(repartoRelato(IMPACTO).map((p) => [p.etiqueta, p.texto])).toEqual([
      ['Con relato del ciudadano', '7 (38,9 %)'],
      ['Con tipo de vehículo declarado', '15 (83,3 %)'],
    ]);
    const sinAutores = conCambios({ universo: { reportes: 0, decididos: 0, sin_origen: 1 }, ciudadania: { ...IMPACTO.ciudadania, autores: 0, anonimas: 0, registradas: 0 } });
    expect(repartoCuentas(sinAutores).map((p) => p.texto)).toEqual(['0', '0']);
    expect(filasAvisos(IMPACTO)).toEqual([
      { version: '2026-09-v2', reportes: 5, proporcion: 5 / 18 },
      { version: '2026-09-v3', reportes: 13, proporcion: 13 / 18 },
    ]);
    expect(filasAvisos(conCambios({ universo: { reportes: 0, decididos: 0, sin_origen: 0 } }))[0]!['proporcion']).toBeNull();
  });
});

describe('impacto.logica — placas (solo cantidades)', () => {
  it('reincidencia por tramo sobre las placas distintas y A14 como conteo con su explicación', () => {
    expect(filasReincidencia(IMPACTO)).toEqual([
      { tramo: 'Placas con 1 reporte', placas: 10, proporcion: 10 / 11 },
      { tramo: 'Placas con 2 reportes', placas: 0, proporcion: 0 },
      { tramo: 'Placas con 3 o más reportes', placas: 1, proporcion: 1 / 11 },
    ]);
    expect(filasReincidencia(conCambios({ placas: { ...IMPACTO.placas, distintas: 0 } }))[0]!['proporcion']).toBeNull();
    expect(textoA14(0)).toBe('Ninguna persona reportó la misma placa dos o más veces en el periodo.');
    expect(textoA14(1)).toMatch(/^1 par de persona y placa con dos o más reportes .*hostigamiento.*bandeja/);
    expect(textoA14(3)).toMatch(/^3 pares de persona/);
    expect(alcanceLectura(IMPACTO)).toBe(
      '13 de 17 vehículos objetivo con placa leída (76,5 %; IC 95 %: 52,7 %–90,4 % · n pequeño); 11 placas distintas. La purga anula la placa, así que estas cifras bajan con la retención.',
    );
    // A-19: una respuesta incoherente (más placas leídas que vehículos) no pinta «NaN %».
    const incoherente = alcanceLectura(conCambios({ placas: { ...IMPACTO.placas, vehiculos_objetivo: 2, con_placa: 5 } }));
    expect(incoherente).toMatch(/^5 de 2 vehículos objetivo con placa leída \(no calculable\)/);
    expect(incoherente).not.toContain('NaN');
    expect(alcanceLectura(conCambios({ placas: { ...IMPACTO.placas, vehiculos_objetivo: 0, con_placa: 0, distintas: 0 } }))).toMatch(/^Ningún reporte del periodo/);
  });
});

describe('impacto.logica — decisiones', () => {
  it('acción × motivo sumado sobre las vías, con las cuatro acciones y solo los motivos presentes', () => {
    const ejes = ejesDecisiones(IMPACTO);
    expect(ejes.filas.map((e) => e.etiqueta)).toEqual(['Aprobar', 'Rechazar', 'Devolver', 'Marcar duplicado']);
    expect(ejes.columnas.map((e) => e.clave)).toEqual(['evidencia_insuficiente', 'fraude_sospechado', 'no_es_infraccion', 'sin_motivo']);
    expect(valoresDecisiones(IMPACTO, ejes)).toEqual([
      [0, 0, 0, 6],
      [0, 2, 1, 0],
      [1, 0, 0, 0],
      [0, 0, 0, 1],
    ]);
    expect(totalDecisiones(IMPACTO)).toBe(11);
    expect(filasVias(IMPACTO)).toEqual([
      { via: 'Backoffice', decisiones: 10, proporcion: 10 / 11 },
      { via: 'Integración MCP', decisiones: 1, proporcion: 1 / 11 },
    ]);
    const soloRechazos = conCambios({ decisiones: [{ accion: 'rechazar', categoria_motivo: 'otro', via: 'api', n: 2 }] });
    expect(ejesDecisiones(soloRechazos).columnas.map((e) => e.etiqueta)).toEqual(['Otro']);
    expect(filasVias(soloRechazos)).toEqual([{ via: 'API de integración', decisiones: 2, proporcion: 1 }]);
    expect(filasVias(conCambios({ decisiones: [] }))).toEqual([]);
  });

  it('nada de lo que produce la lógica lleva placas ni identificadores', () => {
    const d: MetricasImpacto = IMPACTO;
    const textos = JSON.stringify([
      filasFlujo(d),
      filasInfracciones(d, new Map()),
      filasTramos(d),
      filasAvisos(d),
      filasReincidencia(d),
      filasVias(d),
      resumenFlujo(d),
      resumenInfracciones(d),
      alcanceLectura(d),
      textoA14(d.placas.pares_autor_placa_repetidos),
    ]);
    expect(textos).not.toMatch(PLACA);
    expect(textos).not.toMatch(UUID);
  });
});

describe('impacto.logica — errores', () => {
  it('un mensaje humano por código MET-*, nunca el texto de la base', () => {
    const codigos = ['MET-NO-DISPONIBLE', 'MET-ROL', 'MET-CONTRATO', 'MET-RANGO', 'MET-FILTRO', 'MET-RED', 'MET-DESC', 'otro'];
    const mensajes = codigos.map(mensajeErrorImpacto);
    expect(new Set(mensajes).size).toBe(7);
    expect(mensajes[0]).toContain('metricas_impacto');
    expect(mensajes[6]).toBe(mensajes[7]);
  });
});

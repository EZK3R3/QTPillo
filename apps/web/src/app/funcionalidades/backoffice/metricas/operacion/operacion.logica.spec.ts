import operacionValida from '@contratos/examples/metricas_operacion.v1.valido.json';
import type { MetricasOperacionV1 } from '@contratos/generated/ts/metricas_operacion.v1';

import { formatearCelda } from '../../../../compartido/graficas/tabla-datos.component';
import { fraccion } from '../estadistica.logica';
import {
  ACCIONES,
  BANDAS,
  COLUMNAS_MAPA_HORARIO,
  COLUMNAS_VOLUMEN,
  ESTADOS,
  ETIQUETA_ACCION,
  ETIQUETA_BANDA,
  ETIQUETA_CONSUMIDOR,
  ETIQUETA_ESTADO,
  ETIQUETA_PLATAFORMA,
  ETIQUETA_VIA,
  PASOS_EMBUDO,
  PLATAFORMAS,
  VIAS,
  expedientesAlterados,
  filasBandas,
  filasConcordancia,
  filasCustodia,
  filasEmbudo,
  filasMapaHorario,
  filasPlataformas,
  filasTiempos,
  filasVolumen,
  matrizHoraria,
  opcionEmbudo,
  opcionMapaHorario,
  opcionVolumen,
  operacionVacia,
  pasosEmbudo,
  problemaFiltro,
  resumenPeriodo,
  salidasEmbudo,
  tarjetasOperacion,
  textoConversion,
  textoDeTotal,
} from './operacion.logica';

/** Formato real de la base: el ejemplo válido del contrato (una semana de Medellín, origen real). */
const D = operacionValida.value as MetricasOperacionV1;
const con = (cambios: Partial<MetricasOperacionV1>): MetricasOperacionV1 => ({ ...D, ...cambios });
type Opcion = Record<string, unknown> & { series: { data: unknown[]; type: string }[] };

describe('operación: filtro y estado vacío', () => {
  it('problemaFiltro: ciudad DANE de 5 dígitos o todas; el rango de 1 a 366 días', () => {
    const rango = { desde: '2026-09-21', hasta: '2026-09-27' };
    expect(problemaFiltro({ origen: 'real', rango, ciudadId: null })).toBeNull();
    expect(problemaFiltro({ origen: 'simulado', rango, ciudadId: '05001' })).toBeNull();
    expect(problemaFiltro({ origen: 'real', rango, ciudadId: 'Medellin' })).toBe('ciudad');
    expect(problemaFiltro({ origen: 'real', rango: { desde: '2026-09-28', hasta: '2026-09-27' }, ciudadId: null })).toBe('orden');
    expect(problemaFiltro({ origen: 'real', rango: { desde: '', hasta: '2026-09-27' }, ciudadId: null })).toBe('formato');
  });

  it('vacía solo sin reportes del origen y sin reportes sin origen', () => {
    expect(operacionVacia(D)).toBe(false);
    const sinNada = con({ embudo: { ...D.embudo, recibidos: 0 }, sin_origen: { reportes: 0 } });
    expect(operacionVacia(sinNada)).toBe(true);
    expect(operacionVacia({ ...sinNada, sin_origen: { reportes: 2 } })).toBe(false);
  });
});

describe('operación: tarjetas y cifras', () => {
  it('tarjetas con cada cifra y su contexto; integridad como «X de Y», sin porcentajes sueltos', () => {
    const tarjetas = tarjetasOperacion(D);
    expect(tarjetas.map((t) => t.testid)).toEqual(['op-recibidos', 'op-en-revision', 'op-aprobados', 'op-descartados', 'op-cola', 'op-integridad']);
    expect(tarjetas.map((t) => t.valor)).toEqual(['24', '9', '7', '4', '2', '24 de 24']);
    expect(tarjetas[0]?.detalle).toBe('24 analizados');
    expect(tarjetas[1]?.detalle).toBe('11 ya decididos');
    expect(tarjetas[2]?.detalle).toBe('2 rechazados · 1 devueltos');
    expect(tarjetas[3]?.detalle).toBe('1 duplicados · 0 con error de análisis');
    expect(tarjetas[4]?.detalle).toBe('1 en proceso · la más antigua espera 42,5 s');
    expect(tarjetas.every((t) => !/%/.test(`${t.valor} ${t.detalle}`))).toBe(true);
    expect(textoDeTotal(1240, 1300)).toBe('1.240 de 1.300');
  });

  it('expedientes alterados: cualquier diferencia entre verificados e íntegros', () => {
    expect(expedientesAlterados(D)).toBe(0);
    expect(expedientesAlterados(con({ integridad: { expedientes: 24, integros: 22 } }))).toBe(2);
    expect(expedientesAlterados(con({ integridad: { expedientes: 0, integros: 0 } }))).toBe(0);
  });

  it('resumen del periodo con la ciudad por su nombre, o todas', () => {
    expect(resumenPeriodo(D, 'Medellín')).toMatch(/^Del 21 (de )?sept?\.? al 27 (de )?sept?\.? · Medellín$/);
    expect(resumenPeriodo(D, null)).toContain('· 05001');
    expect(resumenPeriodo(con({ ciudad_id: null }), null)).toContain('· todas las ciudades');
  });
});

describe('operación: volumen, embudo y tiempos', () => {
  it('volumen por día con todos los días (también los vacíos) y su reparto por estado', () => {
    const filas = filasVolumen(D);
    expect(filas).toHaveLength(7);
    expect(filas[0]).toMatchObject({ total: 3, aprobado: 2, rechazado: 1, purgado: 0 });
    expect(filas[2]).toMatchObject({ total: 0 });
    expect(COLUMNAS_VOLUMEN.map((c) => c.clave)).toEqual(['dia', 'total', ...ESTADOS]);
    const opcion = opcionVolumen(D) as Opcion;
    expect(opcion['legend']).toEqual({ show: false });
    expect(opcion.series[0]?.data).toEqual([3, 5, 0, 4, 6, 2, 4]);
    expect((opcion['xAxis'] as { data: unknown[] }).data).toHaveLength(7);
  });

  it('embudo en pasos sucesivos con la conversión desde el anterior y la proporción sobre los recibidos', () => {
    // Ejemplo: 24 recibidos y analizados; llegan a una persona 9 en revisión + 7 aprobados + 2 rechazados + 1 devuelto = 19;
    // con decisión 10. Los 4 no verificables, el duplicado y los errores salen antes de una persona.
    expect(PASOS_EMBUDO.map((p) => p.etiqueta)).toEqual(['Recibidos', 'Analizados', 'Llegan a una persona', 'Con decisión (sin duplicados)']);
    const pasos = pasosEmbudo(D);
    expect(pasos.map((p) => p.n)).toEqual([24, 24, 19, 10]);
    expect(pasos.map((p) => p.conversion)).toEqual([null, 1, 19 / 24, 10 / 19]);
    const filas = filasEmbudo(D);
    expect(filas[0]).toMatchObject({ paso: 'Recibidos', n: 24, conversion: null, proporcion: 1 });
    expect(formatearCelda(filas[2]?.['conversion'], 'porcentaje')).toBe('79,2 %');
    expect(formatearCelda(filas[3]?.['proporcion'], 'porcentaje')).toBe('41,7 %');
    // A-03: la conversión con su x de n, el IC de Wilson y el chip «n pequeño» en texto.
    expect(filas.map((f) => f['conversion_ic'])).toEqual([
      null,
      '24 de 24 · IC 95 %: 86,2 %–100,0 % · n pequeño',
      '19 de 24 · IC 95 %: 59,5 %–90,8 % · n pequeño',
      '10 de 19 · IC 95 %: 31,7 %–72,7 % · n pequeño',
    ]);
    expect(pasosEmbudo(D)[2]!.conversionFraccion).toMatchObject({ x: 19, n: 24, nPequeno: true });
    expect(textoConversion(fraccion(30, 40))).toBe('30 de 40 · IC 95 %: 59,8 %–85,8 %');
    expect(textoConversion(fraccion(0, 0))).toBe('No calculable (n = 0)');
    expect(salidasEmbudo(D)).toBe(
      'Salen antes de una persona: 4 no verificables, 1 duplicados (por la IA o por una persona: esta fuente no lo distingue) y 0 con error de análisis. 9 siguen esperando una decisión.',
    );
  });

  it('sin recibidos no hay proporción y un paso anterior en 0 no da conversión', () => {
    const vacio = con({ embudo: { ...D.embudo, recibidos: 0, analizados: 0 } });
    expect(filasEmbudo(vacio)[0]?.['proporcion']).toBeNull();
    expect(pasosEmbudo(vacio)[2]?.conversion).toBeNull();
    expect(filasEmbudo(vacio)[1]?.['conversion_ic']).toBe('No calculable (n = 0)');
  });

  it('gráfica del embudo: barras horizontales en orden, rampa de un tono y la conversión como etiqueta directa en el color del texto', () => {
    const paleta = { secuencial: ['s1', 's2', 's3', 's4', 's5', 's6'], texto: 'texto' };
    const opcion = opcionEmbudo(D, paleta) as Opcion & { yAxis: { type: string; inverse: boolean; data: string[] } };
    expect(opcion['legend']).toEqual({ show: false });
    expect(opcion.yAxis).toMatchObject({ type: 'category', inverse: true, data: PASOS_EMBUDO.map((p) => p.etiqueta) });
    const serie = opcion.series[0] as unknown as { label: { color: string }; data: { value: number; itemStyle: { color: string }; label: { formatter: string } }[] };
    expect(serie.data.map((d) => d.value)).toEqual([24, 24, 19, 10]);
    expect(serie.data.map((d) => d.itemStyle.color)).toEqual(['s6', 's5', 's4', 's3']);
    expect(serie.data.map((d) => d.label.formatter)).toEqual([
      '24',
      '24 de 24 · 100,0 % del anterior · n pequeño',
      '19 de 24 · 79,2 % del anterior · n pequeño',
      '10 de 19 · 52,6 % del anterior · n pequeño',
    ]);
    expect(serie.label.color).toBe('texto');
  });

  it('tiempos p50 y p95 legibles, con los pares medidos; sin pares, «—»', () => {
    expect(filasTiempos(D)).toEqual([
      { tramo: 'De la captura a la recepción', p50: '4,2 s', p95: '38,7 s', n: 23 },
      { tramo: 'De la recepción al análisis', p50: '21,5 s', p95: '1,1 min', n: 24 },
      { tramo: 'De la recepción a la primera decisión', p50: '4,4 h', p95: '1,0 días', n: 11 },
    ]);
    const sinDecisiones = con({ tiempos: { ...D.tiempos, recepcion_decision: { p50_s: null, p95_s: null, n: 0 } } });
    expect(filasTiempos(sinDecisiones)[2]).toMatchObject({ p50: '—', p95: '—', n: 0 });
  });
});

describe('operación: mapa día × hora', () => {
  const paleta = { secuencial: ['#s1', '#s2', '#s3'], textoSecundario: '#t' };

  it('matriz 7×24 con ceros donde no hay reportes; la tabla suma por día', () => {
    const matriz = matrizHoraria(D);
    expect(matriz).toHaveLength(7);
    expect(matriz.every((fila) => fila.length === 24)).toBe(true);
    expect(matriz[0]?.[7]).toBe(1);
    expect(matriz[4]?.[18]).toBe(6);
    expect(matriz.flat().reduce((a, b) => a + b, 0)).toBe(24);
    const filas = filasMapaHorario(D);
    expect(filas[0]).toMatchObject({ dia: 'Lunes', h7: 1, h8: 2, h0: 0, total: 3 });
    expect(filas[2]?.['total']).toBe(0);
    expect(COLUMNAS_MAPA_HORARIO).toHaveLength(26);
    // Celdas fuera de rango (no las admite el contrato) se ignoran.
    expect(matrizHoraria(con({ mapa_horario: [{ dia_semana: 8, hora: 3, n: 9 }, { dia_semana: 1, hora: 24, n: 9 }] })).flat().every((n) => n === 0)).toBe(true);
  });

  it('heatmap con visualMap continuo sobre la paleta secuencial de tokens y sin decal', () => {
    const opcion = opcionMapaHorario(D, paleta) as Opcion;
    expect(opcion.series[0]).toMatchObject({ type: 'heatmap' });
    expect(opcion.series[0]?.data).toHaveLength(168);
    expect(opcion.series[0]?.data).toContainEqual([18, 4, 6]);
    expect(opcion['visualMap']).toMatchObject({ type: 'continuous', min: 0, max: 6, inRange: { color: ['#s1', '#s2', '#s3'] } });
    expect(opcion['aria']).toEqual({ enabled: true, decal: { show: false } });
    expect((opcionMapaHorario(con({ mapa_horario: [] }), paleta) as Opcion)['visualMap']).toMatchObject({ max: 1 });
  });
});

describe('operación: bandas, concordancia, plataformas y custodia', () => {
  it('bandas × acción con cero donde no hay pares y total por banda', () => {
    const filas = filasBandas(D);
    expect(filas.map((f) => f['banda'])).toEqual(BANDAS.map((b) => ETIQUETA_BANDA[b]));
    expect(filas[0]).toMatchObject({ aprobar: 6, rechazar: 0, total: 6 });
    expect(filas[1]).toMatchObject({ aprobar: 1, rechazar: 2, devolver: 1, marcar_duplicado: 1, sin_decision: 9, total: 14 });
    expect(filas[2]).toMatchObject({ sin_decision: 4, total: 4 });
    expect(filas[3]).toMatchObject({ total: 0 });
    expect(ACCIONES.every((a) => ETIQUETA_ACCION[a])).toBe(true);
  });

  it('concordancia con su proporción; sin aprobaciones no hay proporción', () => {
    const filas = filasConcordancia(D);
    expect(filas.map((f) => f['n'])).toEqual([5, 1, 1, 7]);
    expect(formatearCelda(filas[0]?.['proporcion'], 'porcentaje')).toBe('71,4 %');
    expect(filas[3]?.['proporcion']).toBe(1);
    const vacia = filasConcordancia(con({ concordancia: { n: 0, coincide: 0, corregido: 0, sin_propuesta: 0 } }));
    expect(vacia.every((f) => f['proporcion'] === null)).toBe(true);
  });

  it('plataformas por vía de captura, sin filas vacías', () => {
    const filas = filasPlataformas(D);
    expect(filas.map((f) => f['plataforma'])).toEqual(['Android', 'iOS', 'Escritorio', 'Sin dato']);
    expect(filas[0]).toMatchObject({ live: 15, galeria: 0, total: 15 });
    expect(filas[2]).toMatchObject({ galeria: 1, total: 1 });
    expect(filas[3]).toMatchObject({ desconocido: 2, total: 2 });
    expect(PLATAFORMAS.every((p) => ETIQUETA_PLATAFORMA[p]) && VIAS.every((v) => ETIQUETA_VIA[v])).toBe(true);
  });

  it('sellos y firmas de la custodia; etiquetas de estados y del consumidor de la cola', () => {
    expect(filasCustodia(D).map((f) => f['n'])).toEqual([20, 3, 0, 10, 1]);
    expect(ESTADOS.every((e) => ETIQUETA_ESTADO[e])).toBe(true);
    expect(ETIQUETA_ESTADO.descartado).toBe('No verificable');
    expect(ETIQUETA_CONSUMIDOR.worker).toContain('reales');
    expect(ETIQUETA_CONSUMIDOR.simulador).toContain('simulados');
  });
});

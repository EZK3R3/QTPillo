import type { PaletaGraficas } from '../../../compartido/graficas/tema-graficas';
import { SERIE_SINTETICA } from './mapa-calor.fixtures';
import {
  ETIQUETA_AGRUPACION,
  ETIQUETA_GRANULARIDAD,
  SIN_CLASIFICAR,
  agruparSerie,
  argumentosSerie,
  columnasTablaSerie,
  esAgrupacion,
  esFilaSerie,
  esGranularidad,
  esSerieRespuesta,
  etiquetaPeriodo,
  filasTablaSerie,
  opcionSerieReportes,
  seriesColoreadas,
  resumenSerie,
} from './serie-reportes.logica';

const PALETA: PaletaGraficas = {
  categorica: ['c1', 'c2', 'c3', 'c4', 'c5'],
  contexto: 'contexto',
  secuencial: ['s1', 's2', 's3'],
  texto: 'texto',
  textoSecundario: 'texto-2',
  borde: 'borde',
  fondo: 'fondo',
  fuente: 'Lato',
};

describe('granularidad, agrupación y argumentos', () => {
  it('esGranularidad y esAgrupacion aceptan solo los valores del contrato', () => {
    expect(esGranularidad('dia')).toBe(true);
    expect(esGranularidad('semana')).toBe(true);
    expect(esGranularidad('mes')).toBe(false);
    expect(esGranularidad(1)).toBe(false);
    expect(esAgrupacion('estado')).toBe(true);
    expect(esAgrupacion('codigo')).toBe(true);
    expect(esAgrupacion('ciudad')).toBe(false);
    expect(ETIQUETA_GRANULARIDAD.semana).toBe('Semana');
    expect(ETIQUETA_AGRUPACION.codigo).toBe('Código de infracción');
  });

  it('argumentosSerie reutiliza los filtros del mapa y añade la granularidad', () => {
    expect(argumentosSerie({ p_ciudad_id: '05001', p_desde: '2026-08-17', p_hasta: '2026-09-15', p_tamano_celda_m: 500 }, 'dia')).toEqual({
      p_desde: '2026-08-17',
      p_hasta: '2026-09-15',
      p_granularidad: 'dia',
      p_ciudad_id: '05001',
    });
    const estados = ['aprobado'] as const;
    const conFiltros = argumentosSerie(
      { p_ciudad_id: '05001', p_desde: '2026-08-17', p_hasta: '2026-09-15', p_tamano_celda_m: 500, p_estados: [...estados], p_codigos: ['C.02'] },
      'semana',
    );
    expect(conFiltros.p_granularidad).toBe('semana');
    expect(conFiltros.p_estados).toEqual(['aprobado']);
    expect(conFiltros.p_codigos).toEqual(['C.02']);
    expect('p_tamano_celda_m' in conFiltros).toBe(false);
  });
});

describe('esFilaSerie / esSerieRespuesta (fallo cerrado)', () => {
  it('acepta las filas del fixture, incluida la de código null', () => {
    expect(SERIE_SINTETICA.every(esFilaSerie)).toBe(true);
    expect(esSerieRespuesta(SERIE_SINTETICA)).toBe(true);
    expect(esSerieRespuesta([])).toBe(true);
  });

  it.each([
    ['clave extra', { ...SERIE_SINTETICA[0]!, autor_id: 'x' }],
    ['clave faltante', { periodo: '2026-09-13', estado: 'aprobado', n: 1 }],
    ['periodo no ISO', { ...SERIE_SINTETICA[0]!, periodo: '13/09/2026' }],
    ['estado fuera del enum', { ...SERIE_SINTETICA[0]!, estado: 'pendiente' }],
    ['estado no texto', { ...SERIE_SINTETICA[0]!, estado: 3 }],
    ['código numérico', { ...SERIE_SINTETICA[0]!, codigo_infraccion: 2 }],
    ['n negativo', { ...SERIE_SINTETICA[0]!, n: -1 }],
    ['n decimal', { ...SERIE_SINTETICA[0]!, n: 1.5 }],
    ['n texto', { ...SERIE_SINTETICA[0]!, n: '4' }],
    ['no objeto', 'fila'],
    ['arreglo', [SERIE_SINTETICA[0]]],
  ])('rechaza una fila con %s', (_nombre, fila) => {
    expect(esFilaSerie(fila)).toBe(false);
    expect(esSerieRespuesta([SERIE_SINTETICA[0], fila])).toBe(false);
  });

  it('rechaza lo que no es un arreglo', () => {
    expect(esSerieRespuesta(null)).toBe(false);
    expect(esSerieRespuesta({ periodo: '2026-09-13' })).toBe(false);
  });
});

describe('agruparSerie', () => {
  it('por estado: periodos ascendentes, grupos en el orden del enum con etiqueta §5.1 y totales por periodo', () => {
    const agrupada = agruparSerie(SERIE_SINTETICA, 'estado');
    expect(agrupada.agruparPor).toBe('estado');
    expect(agrupada.periodos).toEqual(['2026-09-13', '2026-09-14', '2026-09-15']);
    expect(agrupada.grupos).toEqual([
      { clave: 'recibido', etiqueta: 'Recibido' },
      { clave: 'en_revision', etiqueta: 'En revisión' },
      { clave: 'aprobado', etiqueta: 'Aprobado' },
      { clave: 'rechazado', etiqueta: 'No procede' },
    ]);
    expect(agrupada.valores.get('aprobado')).toEqual([4, 3, 2]);
    expect(agrupada.valores.get('en_revision')).toEqual([2, 0, 5]);
    expect(agrupada.valores.get('recibido')).toEqual([1, 0, 0]);
    expect(agrupada.valores.get('rechazado')).toEqual([0, 1, 0]);
    expect(agrupada.totales).toEqual([7, 4, 7]);
    expect(agrupada.total).toBe(18);
  });

  it('por código: alfabético, «Sin clasificar» al final y suma de estados dentro del mismo código', () => {
    const agrupada = agruparSerie(SERIE_SINTETICA, 'codigo');
    expect(agrupada.grupos.map((g) => g.clave)).toEqual(['C.02', 'C.14', 'C.24', SIN_CLASIFICAR]);
    expect(agrupada.grupos.map((g) => g.etiqueta)).toEqual(['C.02', 'C.14', 'C.24', SIN_CLASIFICAR]);
    expect(agrupada.valores.get('C.02')).toEqual([6, 1, 2]);
    expect(agrupada.valores.get(SIN_CLASIFICAR)).toEqual([1, 0, 0]);
    expect(agrupada.totales).toEqual([7, 4, 7]);
  });

  it('con filas desordenadas y solo «Sin clasificar» mantiene el orden y el grupo único', () => {
    const filas = [
      { periodo: '2026-09-15', estado: 'recibido', codigo_infraccion: null, n: 2 },
      { periodo: '2026-09-13', estado: 'recibido', codigo_infraccion: null, n: 1 },
    ] as const;
    const agrupada = agruparSerie(filas, 'codigo');
    expect(agrupada.periodos).toEqual(['2026-09-13', '2026-09-15']);
    expect(agrupada.grupos).toEqual([{ clave: SIN_CLASIFICAR, etiqueta: SIN_CLASIFICAR }]);
    expect(agrupada.valores.get(SIN_CLASIFICAR)).toEqual([1, 2]);
  });

  it('sin filas devuelve una agrupación vacía', () => {
    const agrupada = agruparSerie([], 'estado');
    expect(agrupada.periodos).toEqual([]);
    expect(agrupada.grupos).toEqual([]);
    expect(agrupada.totales).toEqual([]);
    expect(agrupada.total).toBe(0);
  });
});

describe('etiquetas, opciones y tabla', () => {
  it('etiquetaPeriodo escribe la fecha en es-CO sin desplazar el día y antepone «Semana del»', () => {
    // Los datos de Intl varían entre motores («14 sept 2026», «14 de sept de 2026»): se exige día, mes y año, no la partícula.
    const dia = etiquetaPeriodo('2026-09-14', 'dia');
    expect(dia).toMatch(/^14 (de )?sept?\.? (de )?2026$/);
    expect(etiquetaPeriodo('2026-09-14', 'semana')).toBe(`Semana del ${dia}`);
    expect(etiquetaPeriodo('2026-01-01', 'dia')).toMatch(/^01 (de )?ene\.? (de )?2026$/);
    expect(etiquetaPeriodo('2026-12-31', 'dia')).toMatch(/^31 (de )?dic\.? (de )?2026$/);
  });

  it('opcionSerieReportes apila una barra por grupo con los periodos en el eje x y colores de la paleta', () => {
    const agrupada = agruparSerie(SERIE_SINTETICA, 'estado');
    const opcion = opcionSerieReportes(agrupada, 'dia', PALETA) as Record<string, unknown>;
    const ejeX = opcion['xAxis'] as Record<string, unknown>;
    expect(ejeX['type']).toBe('category');
    expect(ejeX['data']).toEqual(agrupada.periodos.map((p) => etiquetaPeriodo(p, 'dia')));
    expect((ejeX['axisLabel'] as Record<string, unknown>)['color']).toBe('texto-2');
    expect(((opcion['yAxis'] as Record<string, unknown>)['splitLine'] as Record<string, Record<string, unknown>>)['lineStyle']!['color']).toBe('borde');
    const series = opcion['series'] as Record<string, unknown>[];
    expect(series).toHaveLength(4);
    // Color por clave (DA-81): aprobado g1, rechazado g2, en revisión g4; «Recibido» no tiene color propio y va al final en el contexto.
    expect(series.map((s) => s['name'])).toEqual(['En revisión', 'Aprobado', 'No procede', 'Recibido']);
    expect(series.map((s) => (s['itemStyle'] as Record<string, unknown>)['color'])).toEqual(['c4', 'c1', 'c2', 'contexto']);
    expect(series.every((s) => s['type'] === 'bar' && s['stack'] === 'reportes')).toBe(true);
    expect(series[1]!['data']).toEqual([4, 3, 2]);
    expect(JSON.stringify(opcion)).not.toMatch(/#[0-9a-f]{3,8}\b/i);
  });

  it('un filtro que deja un solo estado o código no lo repinta; varios sin color propio se suman en «Otros»', () => {
    const soloRechazados = seriesColoreadas(agruparSerie(SERIE_SINTETICA.filter((f) => f.estado === 'rechazado'), 'estado'), PALETA);
    expect(soloRechazados).toEqual([{ nombre: 'No procede', color: 'c2', datos: [1] }]);
    const soloC14 = seriesColoreadas(agruparSerie(SERIE_SINTETICA.filter((f) => f.codigo_infraccion === 'C.14'), 'codigo'), PALETA);
    expect(soloC14).toEqual([{ nombre: 'C.14', color: 'c3', datos: [3] }]);
    const conOtros = seriesColoreadas(
      agruparSerie(
        [
          ...SERIE_SINTETICA,
          { periodo: '2026-09-13', estado: 'aprobado', codigo_infraccion: 'C.99', n: 2 },
          { periodo: '2026-09-15', estado: 'aprobado', codigo_infraccion: 'D.01', n: 1 },
        ],
        'codigo',
      ),
      PALETA,
    );
    expect(conOtros.map((s) => [s.nombre, s.color])).toEqual([
      ['C.02', 'c1'],
      ['C.14', 'c3'],
      ['C.24', 'c4'],
      ['Otros', 'contexto'],
    ]);
    // Otros = C.99 + D.01 + Sin clasificar, periodo a periodo.
    expect(conOtros[3]!.datos).toEqual([3, 0, 1]);
  });

  it('columnasTablaSerie y filasTablaSerie: periodo, un grupo por columna y total', () => {
    const agrupada = agruparSerie(SERIE_SINTETICA, 'codigo');
    expect(columnasTablaSerie(agrupada)).toEqual([
      { clave: 'periodo', etiqueta: 'Periodo' },
      { clave: 'C.02', etiqueta: 'C.02', formato: 'entero' },
      { clave: 'C.14', etiqueta: 'C.14', formato: 'entero' },
      { clave: 'C.24', etiqueta: 'C.24', formato: 'entero' },
      { clave: SIN_CLASIFICAR, etiqueta: SIN_CLASIFICAR, formato: 'entero' },
      { clave: '__total__', etiqueta: 'Total', formato: 'entero' },
    ]);
    const filas = filasTablaSerie(agrupada, 'semana');
    expect(filas).toHaveLength(3);
    expect(filas[0]).toEqual({
      periodo: etiquetaPeriodo('2026-09-13', 'semana'),
      'C.02': 6,
      'C.14': 0,
      'C.24': 0,
      [SIN_CLASIFICAR]: 1,
      __total__: 7,
    });
  });

  it('resumenSerie describe unidad, agrupación, total, periodos y grupos', () => {
    expect(resumenSerie(agruparSerie(SERIE_SINTETICA, 'estado'), 'dia')).toBe(
      'Reportes por día apilados por estado: 18 reportes en 3 periodos y 4 grupos.',
    );
    const unPeriodo = agruparSerie(SERIE_SINTETICA.filter((f) => f.periodo === '2026-09-15'), 'codigo');
    expect(resumenSerie(unPeriodo, 'semana')).toBe('Reportes por semana apilados por código de infracción: 7 reportes en 1 periodo y 2 grupos.');
  });
});

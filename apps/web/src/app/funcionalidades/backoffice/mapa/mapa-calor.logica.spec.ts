import type { PaletaGraficas } from '../../../compartido/graficas/tema-graficas';
import { CIUDAD_SINTETICA, LIMITE_CON_CRS, MAPA_CALOR_SINTETICO, MAPA_CALOR_VACIO, META_SINTETICA } from './mapa-calor.fixtures';
import {
  ErrorFormaMapa,
  ESTADOS_FILTRO,
  MAXIMO_DIAS_RANGO,
  NOMBRE_LIMITE,
  NOMBRE_SERIE_MAPA,
  avisoSupresion,
  construirGeoJsonMapa,
  diasEntre,
  esFechaIso,
  esGeometriaArea,
  esMapaCalorRespuesta,
  esMultiPoligono,
  esPoligono,
  esTamanoCelda,
  etiquetaCelda,
  filasTablaCeldas,
  formatearTooltipCelda,
  hoyEnBogota,
  latitudCentro,
  nombreMapa,
  opcionMapa,
  rangoPorDefecto,
  resumenMapa,
  sinCrs,
  sumarDias,
  textoKMinimo,
  traducirErrorMapa,
  validarFiltroMapa,
  type FiltroMapa,
  type RespuestaMapaCalor,
} from './mapa-calor.logica';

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

const FILTRO_VALIDO: FiltroMapa = {
  ciudadId: '05001',
  desde: '2026-08-17',
  hasta: '2026-09-15',
  tamanoCeldaM: 500,
  estados: [],
  codigos: [],
};

/** Copia profunda para mutar sin tocar el fixture. */
const clonar = <T>(valor: T): T => JSON.parse(JSON.stringify(valor)) as T;
type Mutable = Record<string, unknown>;

describe('fechas de calendario', () => {
  it('esFechaIso acepta solo AAAA-MM-DD existentes', () => {
    expect(esFechaIso('2026-09-15')).toBe(true);
    expect(esFechaIso('2026-02-30')).toBe(false);
    expect(esFechaIso('15/09/2026')).toBe(false);
    expect(esFechaIso('2026-9-5')).toBe(false);
    expect(esFechaIso(20260915)).toBe(false);
    expect(esFechaIso(null)).toBe(false);
  });

  it('diasEntre y sumarDias trabajan en días calendario UTC', () => {
    expect(diasEntre('2026-08-17', '2026-09-15')).toBe(29);
    expect(diasEntre('2026-09-15', '2026-09-15')).toBe(0);
    expect(diasEntre('2026-09-15', '2026-09-14')).toBe(-1);
    expect(sumarDias('2026-09-15', -29)).toBe('2026-08-17');
    expect(sumarDias('2026-12-31', 1)).toBe('2027-01-01');
  });

  it('hoyEnBogota corta el día en America/Bogota (UTC−5)', () => {
    expect(hoyEnBogota(new Date('2026-09-16T03:30:00Z'))).toBe('2026-09-15');
    expect(hoyEnBogota(new Date('2026-09-16T05:00:00Z'))).toBe('2026-09-16');
  });

  it('rangoPorDefecto son los últimos 30 días incluidos ambos extremos', () => {
    const rango = rangoPorDefecto(new Date('2026-09-15T18:00:00Z'));
    expect(rango).toEqual({ desde: '2026-08-17', hasta: '2026-09-15' });
    expect(diasEntre(rango.desde, rango.hasta) + 1).toBe(30);
    expect(rangoPorDefecto().hasta).toBe(hoyEnBogota());
  });
});

describe('validarFiltroMapa', () => {
  it('con filtros válidos y sin estados ni códigos produce los argumentos exactos de la RPC, sin claves vacías', () => {
    const resultado = validarFiltroMapa(FILTRO_VALIDO, ['05001']);
    expect(resultado).toEqual({
      valido: true,
      argumentos: { p_ciudad_id: '05001', p_desde: '2026-08-17', p_hasta: '2026-09-15', p_tamano_celda_m: 500 },
    });
    if (resultado.valido) {
      expect('p_estados' in resultado.argumentos).toBe(false);
      expect('p_codigos' in resultado.argumentos).toBe(false);
    }
  });

  it('propaga estados y códigos elegidos como arreglos nuevos', () => {
    const estados = ['en_revision', 'aprobado'] as const;
    const resultado = validarFiltroMapa({ ...FILTRO_VALIDO, estados, codigos: ['C.02', 'C.14'] });
    expect(resultado.valido).toBe(true);
    if (resultado.valido) {
      expect(resultado.argumentos.p_estados).toEqual(['en_revision', 'aprobado']);
      expect(resultado.argumentos.p_estados).not.toBe(estados);
      expect(resultado.argumentos.p_codigos).toEqual(['C.02', 'C.14']);
    }
  });

  it('acepta exactamente 366 días de diferencia y rechaza 367', () => {
    expect(validarFiltroMapa({ ...FILTRO_VALIDO, desde: '2025-09-14', hasta: '2026-09-15' }).valido).toBe(true);
    const resultado = validarFiltroMapa({ ...FILTRO_VALIDO, desde: '2025-09-13', hasta: '2026-09-15' });
    expect(resultado.valido).toBe(false);
    if (!resultado.valido) expect(resultado.errores).toEqual([{ campo: 'rango', mensaje: `El rango no puede superar ${MAXIMO_DIAS_RANGO} días.` }]);
  });

  it('rechaza hasta anterior a desde', () => {
    const resultado = validarFiltroMapa({ ...FILTRO_VALIDO, desde: '2026-09-15', hasta: '2026-09-14' });
    expect(resultado.valido).toBe(false);
    if (!resultado.valido) expect(resultado.errores.map((e) => e.campo)).toEqual(['rango']);
  });

  it('rechaza fechas inválidas sin evaluar el rango', () => {
    const resultado = validarFiltroMapa({ ...FILTRO_VALIDO, desde: '2026-02-30', hasta: 'ayer' });
    expect(resultado.valido).toBe(false);
    if (!resultado.valido) expect(resultado.errores.map((e) => e.campo)).toEqual(['desde', 'hasta']);
  });

  it('rechaza la ciudad sin forma DANE o fuera de las permitidas', () => {
    const sinForma = validarFiltroMapa({ ...FILTRO_VALIDO, ciudadId: 'medellin' });
    expect(sinForma.valido).toBe(false);
    if (!sinForma.valido) expect(sinForma.errores.map((e) => e.campo)).toEqual(['ciudad']);
    const fuera = validarFiltroMapa(FILTRO_VALIDO, ['11001']);
    expect(fuera.valido).toBe(false);
    if (!fuera.valido) expect(fuera.errores[0]!.mensaje).toBe('Elige una ciudad con límite publicado.');
  });

  it('rechaza el tamaño de celda, los estados y los códigos fuera de catálogo', () => {
    const resultado = validarFiltroMapa({
      ...FILTRO_VALIDO,
      tamanoCeldaM: 300,
      estados: ['purgado'],
      codigos: ['C.02', 'x'],
    });
    expect(resultado.valido).toBe(false);
    if (!resultado.valido) expect(resultado.errores.map((e) => e.campo)).toEqual(['celda', 'estados', 'codigos']);
  });

  it('ESTADOS_FILTRO sale del enum generado sin purgado', () => {
    expect(ESTADOS_FILTRO).toHaveLength(9);
    expect(ESTADOS_FILTRO).not.toContain('purgado');
    expect(ESTADOS_FILTRO).toContain('en_revision');
  });

  it('esTamanoCelda y etiquetaCelda', () => {
    expect([250, 500, 1000, 2000].every(esTamanoCelda)).toBe(true);
    expect(esTamanoCelda(300)).toBe(false);
    expect(esTamanoCelda('500')).toBe(false);
    expect(etiquetaCelda(1000)).toBe('1.000 m');
    expect(etiquetaCelda(250)).toBe('250 m');
  });
});

describe('geometrías GeoJSON', () => {
  const poligono = MAPA_CALOR_SINTETICO.features[0]!.geometry;

  it('reconoce Polygon y MultiPolygon, con o sin crs, y nada más', () => {
    expect(esPoligono(poligono)).toBe(true);
    expect(esMultiPoligono(CIUDAD_SINTETICA.limite)).toBe(true);
    expect(esMultiPoligono(LIMITE_CON_CRS)).toBe(true);
    expect(esGeometriaArea(poligono)).toBe(true);
    expect(esGeometriaArea(LIMITE_CON_CRS)).toBe(true);
    expect(esPoligono(CIUDAD_SINTETICA.limite)).toBe(false);
    expect(esMultiPoligono(poligono)).toBe(false);
    expect(esGeometriaArea({ type: 'Point', coordinates: [-75.5, 6.2] })).toBe(false);
    expect(esGeometriaArea('{"type":"Polygon"}')).toBe(false);
    expect(esGeometriaArea(null)).toBe(false);
  });

  it('rechaza claves ajenas, anillos cortos, posiciones no numéricas y coordenadas vacías', () => {
    expect(esPoligono({ ...poligono, id: 7 })).toBe(false);
    expect(esPoligono({ type: 'Polygon', coordinates: [[[0, 0], [1, 1], [0, 0]]] })).toBe(false);
    expect(esPoligono({ type: 'Polygon', coordinates: [[[0, 0], [1, 'a'], [1, 1], [0, 0]]] })).toBe(false);
    expect(esPoligono({ type: 'Polygon', coordinates: [[[0, 0], [1, Number.NaN], [1, 1], [0, 0]]] })).toBe(false);
    expect(esPoligono({ type: 'Polygon', coordinates: [] })).toBe(false);
    expect(esMultiPoligono({ type: 'MultiPolygon', coordinates: [] })).toBe(false);
    expect(esPoligono({ type: 'Polygon' })).toBe(false);
  });

  it('sinCrs deja solo type y coordinates', () => {
    const limpio = sinCrs(LIMITE_CON_CRS as unknown as typeof CIUDAD_SINTETICA.limite);
    expect(Object.keys(limpio)).toEqual(['type', 'coordinates']);
    expect(limpio.coordinates).toBe(CIUDAD_SINTETICA.limite.coordinates);
  });
});

describe('esMapaCalorRespuesta (fallo cerrado)', () => {
  it('acepta el fixture y la respuesta vacía', () => {
    expect(esMapaCalorRespuesta(MAPA_CALOR_SINTETICO)).toBe(true);
    expect(esMapaCalorRespuesta(MAPA_CALOR_VACIO)).toBe(true);
  });

  it('acepta celdas cuya geometría trae crs', () => {
    const copia = clonar(MAPA_CALOR_SINTETICO) as unknown as { features: Mutable[] };
    (copia.features[0]!['geometry'] as Mutable)['crs'] = { type: 'name', properties: { name: 'EPSG:4326' } };
    expect(esMapaCalorRespuesta(copia)).toBe(true);
  });

  it('rechaza lo que no es una colección con claves exactas', () => {
    expect(esMapaCalorRespuesta(null)).toBe(false);
    expect(esMapaCalorRespuesta('{"type":"FeatureCollection"}')).toBe(false);
    expect(esMapaCalorRespuesta([])).toBe(false);
    expect(esMapaCalorRespuesta({ ...MAPA_CALOR_SINTETICO, extra: 1 })).toBe(false);
    expect(esMapaCalorRespuesta({ ...MAPA_CALOR_SINTETICO, type: 'Feature' })).toBe(false);
    expect(esMapaCalorRespuesta({ type: 'FeatureCollection', meta: META_SINTETICA, features: 'x' })).toBe(false);
  });

  it.each<[string, (meta: Mutable) => void]>([
    ['clave extra', (m) => (m['puntos'] = [])],
    ['clave faltante', (m) => delete m['celdas_suprimidas']],
    ['ciudad_id faltante', (m) => delete m['ciudad_id']],
    ['ciudad_id sin forma DANE', (m) => (m['ciudad_id'] = 'MDE')],
    ['desde inválida', (m) => (m['desde'] = '2026-13-01')],
    ['hasta anterior a desde', (m) => (m['hasta'] = '2026-08-01')],
    ['tamaño de celda no permitido', (m) => (m['tamano_celda_m'] = 300)],
    ['k_minimo por debajo del piso', (m) => (m['k_minimo'] = 4)],
    ['reportes_filtrados negativo', (m) => (m['reportes_filtrados'] = -1)],
    ['publicadas no entero', (m) => (m['reportes_en_celdas_publicadas'] = 33.5)],
    ['suprimidas texto', (m) => (m['celdas_suprimidas'] = '3')],
    ['publicadas mayores que filtrados', (m) => ((m['reportes_filtrados'] = 10), (m['reportes_en_celdas_publicadas'] = 33))],
  ])('rechaza meta con %s', (_nombre, mutar) => {
    const copia = clonar(MAPA_CALOR_SINTETICO) as unknown as { meta: Mutable; features: Mutable[] };
    mutar(copia.meta);
    expect(esMapaCalorRespuesta(copia)).toBe(false);
  });

  it('rechaza meta que no es un objeto', () => {
    expect(esMapaCalorRespuesta({ type: 'FeatureCollection', features: [], meta: null })).toBe(false);
  });

  it.each<[string, (feature: Mutable) => void]>([
    ['clave extra en la celda', (f) => (f['id'] = 'r-1')],
    ['type distinto de Feature', (f) => (f['type'] = 'Celda')],
    ['geometría puntual', (f) => (f['geometry'] = { type: 'Point', coordinates: [-75.5, 6.2] })],
    ['propiedades con clave extra', (f) => ((f['properties'] as Mutable)['reporte_id'] = 'x')],
    ['propiedades sin n', (f) => delete (f['properties'] as Mutable)['n']],
    ['identificador de celda sin forma i:j', (f) => ((f['properties'] as Mutable)['celda'] = 'A1')],
    ['celda por debajo de k_minimo', (f) => ((f['properties'] as Mutable)['n'] = 4)],
    ['propiedades no objeto', (f) => (f['properties'] = null)],
    ['geometría faltante', (f) => delete f['geometry']],
  ])('rechaza una celda con %s', (_nombre, mutar) => {
    const copia = clonar(MAPA_CALOR_SINTETICO) as unknown as { features: Mutable[] };
    mutar(copia.features[1]!);
    expect(esMapaCalorRespuesta(copia)).toBe(false);
  });

  it('rechaza celdas repetidas y sumas que no cuadran con la meta', () => {
    const repetida = clonar(MAPA_CALOR_SINTETICO) as unknown as { features: Mutable[] };
    (repetida.features[1]!['properties'] as Mutable)['celda'] = (repetida.features[0]!['properties'] as Mutable)['celda'];
    expect(esMapaCalorRespuesta(repetida)).toBe(false);

    const descuadrada = clonar(MAPA_CALOR_SINTETICO) as unknown as { features: Mutable[] };
    (descuadrada.features[0]!['properties'] as Mutable)['n'] = 13;
    expect(esMapaCalorRespuesta(descuadrada)).toBe(false);
  });

  it('ErrorFormaMapa lleva el código MAP-FORMA y el origen', () => {
    const error = new ErrorFormaMapa('mapa_calor_reportes');
    expect(error.code).toBe('MAP-FORMA');
    expect(error.name).toBe('ErrorFormaMapa');
    expect(error.message).toBe('forma_inesperada: mapa_calor_reportes');
    expect(error).toBeInstanceOf(Error);
  });
});

describe('GeoJSON para ECharts', () => {
  it('construirGeoJsonMapa pone el límite primero y una región por celda, solo con name', () => {
    const geo = construirGeoJsonMapa(LIMITE_CON_CRS as unknown as typeof CIUDAD_SINTETICA.limite, MAPA_CALOR_SINTETICO);
    expect(geo.type).toBe('FeatureCollection');
    expect(geo.features).toHaveLength(1 + MAPA_CALOR_SINTETICO.features.length);
    expect(geo.features[0]!.properties).toEqual({ name: NOMBRE_LIMITE });
    expect(Object.keys(geo.features[0]!.geometry)).toEqual(['type', 'coordinates']);
    expect(geo.features.slice(1).map((f) => f.properties.name)).toEqual(MAPA_CALOR_SINTETICO.features.map((f) => f.properties.celda));
    for (const f of geo.features) expect(Object.keys(f.properties)).toEqual(['name']);
    expect(typeof geo).toBe('object');
  });

  it('nombreMapa es único por versión', () => {
    expect(nombreMapa(META_SINTETICA, 1)).toBe('mapa-calor-99999-500-1');
    expect(nombreMapa(META_SINTETICA, 2)).not.toBe(nombreMapa(META_SINTETICA, 1));
  });

  it('latitudCentro promedia la caja del límite (MultiPolygon) o de una celda (Polygon)', () => {
    expect(latitudCentro(CIUDAD_SINTETICA.limite)).toBeCloseTo(6.25, 6);
    expect(latitudCentro(MAPA_CALOR_SINTETICO.features[0]!.geometry)).toBeCloseTo(6.22, 3);
  });
});

describe('opciones, textos y tabla', () => {
  it('formatearTooltipCelda nombra la celda y su conteo; el límite y lo sin valor no muestran nada', () => {
    expect(formatearTooltipCelda({ name: '-1684:1382', value: 12 })).toBe('Celda -1684:1382 · 12 reportes');
    expect(formatearTooltipCelda({ name: '3:4', value: 1 })).toBe('Celda 3:4 · 1 reporte');
    expect(formatearTooltipCelda({ name: NOMBRE_LIMITE, value: Number.NaN })).toBe('');
    expect(formatearTooltipCelda({ name: '3:4' })).toBe('');
    expect(formatearTooltipCelda({ value: 2 })).toBe('');
    expect(formatearTooltipCelda({ name: '3:4', value: Number.POSITIVE_INFINITY })).toBe('');
  });

  it('opcionMapa dibuja una serie map sobre el mapa registrado con visualMap desde k_minimo y la paleta secuencial', () => {
    const opcion = opcionMapa('mapa-calor-99999-500-1', MAPA_CALOR_SINTETICO, PALETA, 6.25) as Record<string, unknown>;
    const visual = opcion['visualMap'] as Record<string, unknown>;
    expect(visual['min']).toBe(5);
    expect(visual['max']).toBe(12);
    expect(visual['inRange']).toEqual({ color: ['s1', 's2', 's3'] });
    expect(visual['outOfRange']).toEqual({ color: 'fondo' });
    expect(visual['text']).toEqual(['Más reportes', '5 reportes']);
    expect(opcion['legend']).toEqual({ show: false });
    expect(opcion['aria']).toEqual({ enabled: true, decal: { show: false } });
    const serie = (opcion['series'] as Record<string, unknown>[])[0]!;
    expect(serie['type']).toBe('map');
    expect(serie['name']).toBe(NOMBRE_SERIE_MAPA);
    expect(serie['map']).toBe('mapa-calor-99999-500-1');
    expect(serie['roam']).toBe(false);
    expect(serie['selectedMode']).toBe(false);
    expect(serie['aspectScale']).toBeCloseTo(Math.cos((6.25 * Math.PI) / 180), 10);
    const datos = serie['data'] as Record<string, unknown>[];
    expect(datos).toHaveLength(1 + MAPA_CALOR_SINTETICO.features.length);
    expect(datos[0]).toMatchObject({ name: NOMBRE_LIMITE, silent: true });
    expect('value' in datos[0]!).toBe(false);
    expect(datos.slice(1)).toEqual(MAPA_CALOR_SINTETICO.features.map((f) => ({ name: f.properties.celda, value: f.properties.n })));
    expect(JSON.stringify(opcion)).not.toMatch(/#[0-9a-f]{3,8}\b/i);
    expect((opcion['tooltip'] as Record<string, unknown>)['formatter']).toBe(formatearTooltipCelda);
  });

  it('opcionMapa garantiza max > min aunque todas las celdas tengan exactamente k_minimo', () => {
    const iguales: RespuestaMapaCalor = {
      ...MAPA_CALOR_SINTETICO,
      features: MAPA_CALOR_SINTETICO.features.slice(0, 1).map((f) => ({ ...f, properties: { ...f.properties, n: 5 } })),
      meta: { ...META_SINTETICA, reportes_en_celdas_publicadas: 5 },
    };
    const visual = (opcionMapa('m', iguales, PALETA, 6) as Record<string, Record<string, unknown>>)['visualMap']!;
    expect(visual['min']).toBe(5);
    expect(visual['max']).toBe(6);
  });

  it('textoKMinimo y avisoSupresion usan el k efectivo de meta', () => {
    expect(textoKMinimo(META_SINTETICA)).toBe('Celdas con al menos 5 reportes');
    expect(textoKMinimo({ ...META_SINTETICA, k_minimo: 1000 })).toBe('Celdas con al menos 1.000 reportes');
    expect(avisoSupresion({ ...META_SINTETICA, celdas_suprimidas: 0 })).toBeNull();
    expect(avisoSupresion(META_SINTETICA)).toBe(
      '3 celdas suprimidas por tener menos de 5 reportes: no se muestran para proteger la ubicación de quienes reportan. 8 de 41 reportes quedan fuera del mapa.',
    );
    expect(avisoSupresion({ ...META_SINTETICA, celdas_suprimidas: 1, reportes_filtrados: 1200, reportes_en_celdas_publicadas: 1196 })).toBe(
      '1 celda suprimida por tener menos de 5 reportes: no se muestran para proteger la ubicación de quienes reportan. 4 de 1.200 reportes quedan fuera del mapa.',
    );
  });

  it('filasTablaCeldas ordena de más a menos reportes y resumenMapa describe el resultado', () => {
    expect(filasTablaCeldas(MAPA_CALOR_SINTETICO)).toEqual([
      { celda: '-1684:1382', n: 12 },
      { celda: '-1683:1385', n: 8 },
      { celda: '-1681:1388', n: 7 },
      { celda: '-1679:1391', n: 6 },
    ]);
    const empate: RespuestaMapaCalor = {
      ...MAPA_CALOR_SINTETICO,
      features: [
        { ...MAPA_CALOR_SINTETICO.features[0]!, properties: { celda: '2:2', n: 6 } },
        { ...MAPA_CALOR_SINTETICO.features[1]!, properties: { celda: '1:1', n: 6 } },
      ],
    };
    expect(filasTablaCeldas(empate).map((f) => f['celda'])).toEqual(['1:1', '2:2']);
    expect(resumenMapa(MAPA_CALOR_SINTETICO)).toBe(
      'Mapa de calor con 4 celdas de 500 m y al menos 5 reportes, del 2026-08-17 al 2026-09-15: 33 de 41 reportes en celdas publicadas.',
    );
    expect(resumenMapa({ ...MAPA_CALOR_SINTETICO, features: MAPA_CALOR_SINTETICO.features.slice(0, 1) })).toContain('con 1 celda de');
  });
});

describe('traducirErrorMapa', () => {
  it.each([
    [{ code: '42501', message: 'mapa_calor_no_autorizado: el mapa es de validacion' }, 'MAP-ROL'],
    [{ code: '42501', message: 'serie_no_autorizada: las series son de validacion' }, 'MAP-ROL'],
    [{ code: '22023', message: 'rango_fechas_invalido: desde <= hasta' }, 'MAP-RANGO'],
    [{ code: '22023', message: 'tamano_celda_no_permitido: 250, 500, 1000 o 2000 metros' }, 'MAP-CELDA'],
    [{ code: '22023', message: 'ciudad_sin_limite: 11001 no tiene poligono' }, 'MAP-SIN-LIMITE'],
    [{ code: 'P0002', message: 'ciudad_inexistente: 00000' }, 'MAP-CIUDAD'],
    [{ code: '22023', message: 'granularidad_no_permitida: dia o semana' }, 'MAP-GRANULARIDAD'],
    [new ErrorFormaMapa('serie_reportes'), 'MAP-FORMA'],
    [{ message: 'forma_inesperada: x' }, 'MAP-FORMA'],
    [new TypeError('Failed to fetch'), 'MAP-RED'],
    [{ code: '08006', message: 'algo raro', details: 'sin pista' }, 'MAP-DESC'],
    [null, 'MAP-DESC'],
    ['texto plano', 'MAP-DESC'],
  ])('traduce %j a %s', (error, codigo) => {
    const humano = traducirErrorMapa(error);
    expect(humano.codigo).toBe(codigo);
    expect(humano.mensaje.length).toBeGreaterThan(10);
    expect(humano.mensaje).not.toMatch(/no_autorizad|invalido:|_no_permitid|inexistente:|forma_inesperada/);
  });
});

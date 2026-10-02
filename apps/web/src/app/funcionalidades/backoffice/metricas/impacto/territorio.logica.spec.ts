import { padreValido } from '../../mapa/territorial/estado-url';
import {
  ErrorFormaTerritorial,
  NOTA_MODIFICACIONES,
} from '../../mapa/territorial/mapa-territorial.logica';
import { GEOJSON_COMUNAS, mapaComunas, mapaComunasPocosReales } from '../../mapa/territorial/mapa-territorial.fixtures';
import {
  COLUMNAS_TERRITORIO,
  LIMITE_RANKING,
  NIVEL_COMUNAS,
  aplicaTerritorio,
  argumentosTerritorio,
  codigoErrorTerritorio,
  construirTerritorio,
  metadatosTerritorio,
  nombresDesdeGeojson,
  parametrosMapaTerritorial,
  resumenRanking,
  textoCuentasTerritorio,
  textoPrivacidad,
} from './territorio.logica';

/**
 * IM-09: ranking de las comunas y corregimientos de Medellín con `mapa_territorial_reportes` (nivel 2, un solo origen),
 * con los datos SINTÉTICOS del mapa territorial. Lo oculto por k se dice y nunca es 0; los nombres y la atribución salen
 * del GeoJSON, sin ninguna coordenada.
 */

const RANGO = { desde: '2026-08-29', hasta: '2026-09-27' };

describe('territorio.logica — alcance y argumentos', () => {
  it('solo aplica con Medellín o con todas las ciudades', () => {
    expect(aplicaTerritorio(null)).toBe(true);
    expect(aplicaTerritorio('05001')).toBe(true);
    expect(aplicaTerritorio('11001')).toBe(false);
  });

  it('nivel 2 de Medellín, el periodo y un solo origen; el GeoJSON sin padre', () => {
    expect(NIVEL_COMUNAS).toBe(2);
    expect(argumentosTerritorio('simulado', RANGO)).toEqual({
      geojson: { p_ciudad_id: '05001', p_nivel: 2 },
      agregados: { p_ciudad_id: '05001', p_nivel: 2, p_desde: '2026-08-29', p_hasta: '2026-09-27', p_origenes: ['simulado'] },
    });
  });

  it('el enlace al mapa territorial abre las comunas de Medellín con el periodo y el origen de la vista', () => {
    expect(parametrosMapaTerritorial('real', RANGO)).toEqual({ nivel: '2', padre: 'M05001', desde: '2026-08-29', hasta: '2026-09-27', origenes: 'real' });
    // El mapa acepta ese padre para el nivel 2 (un municipio es de nivel 1).
    expect(padreValido(parametrosMapaTerritorial('simulado', RANGO).padre, 2)).toBe(true);
  });
});

describe('territorio.logica — ranking, tabla y cuentas', () => {
  it('ranking de los valores publicados > 0, tabla completa con lo oculto al final y cuentas', () => {
    const t = construirTerritorio(mapaComunas(), GEOJSON_COMUNAS);
    expect(nombresDesdeGeojson(GEOJSON_COMUNAS).get('M05001-C08')).toBe('Comuna sintética 8');
    expect(t.ranking.map((f) => [f.nombre, f.texto, f.barra])).toEqual([
      ['Comuna sintética 8', '60', 1],
      ['Comuna sintética 1', '45', 0.75],
      ['Comuna sintética 6', '25', 25 / 60],
      ['Comuna sintética 2', '12', 0.2],
      ['Comuna sintética 5', '7', 7 / 60],
    ]);
    expect(t.filas).toEqual([
      { territorio: 'Comuna sintética 8', reportes: 60 },
      { territorio: 'Comuna sintética 1', reportes: 45 },
      { territorio: 'Comuna sintética 6', reportes: 25 },
      { territorio: 'Comuna sintética 2', reportes: 12 },
      { territorio: 'Comuna sintética 5', reportes: 7 },
      { territorio: 'Comuna sintética 3', reportes: 0 },
      { territorio: 'Comuna sintética 4', reportes: 'No publicado' },
      { territorio: 'Comuna sintética 7', reportes: 'No publicado' },
    ]);
    expect(t).toMatchObject({ k: 5, total: 8, conReportes: 5, sinReportes: 1, ocultos: 2, alcance: '163', licencia: 'CC BY-SA 4.0' });
    expect(t.fuentes.map((f) => f.licencia)).toEqual(['CC BY 4.0', 'CC BY-SA 4.0', 'CC BY-SA 4.0']);
    expect(LIMITE_RANKING).toBe(10);
    expect(COLUMNAS_TERRITORIO.map((c) => c.clave)).toEqual(['territorio', 'reportes']);
    expect(textoCuentasTerritorio(t)).toBe('Medellín: 163 reportes en el periodo · 5 de 8 comunas y corregimientos con reportes · 1 sin reportes.');
    expect(textoPrivacidad(t)).toBe(
      'La base no publica las cifras de 1 a 4 reportes (k = 5), ni la que permitiría deducirlas. En este periodo: 2 comunas o corregimientos sin cifra publicada.',
    );
    // Con k = 1 (DA-97) ninguna cifra queda sin publicar: no hay nota.
    expect(textoPrivacidad({ ...t, k: 1, ocultos: 0 })).toBeNull();
    expect(resumenRanking(t.ranking)).toBe(
      'Comunas y corregimientos con más reportes: Comuna sintética 8 60, Comuna sintética 1 45, Comuna sintética 6 25, Comuna sintética 2 12, Comuna sintética 5 7.',
    );
  });

  it('con casi todo oculto: el total oculto se dice, un solo oculto en singular y un ranking vacío explicado', () => {
    const t = construirTerritorio(mapaComunasPocosReales(), GEOJSON_COMUNAS);
    expect(t.alcance).toBe('No publicado');
    expect(t.ranking.map((f) => f.nombre)).toEqual(['Comuna sintética 2']);
    expect(t.ocultos).toBe(6);
    expect(resumenRanking([])).toBe('Ninguna comuna o corregimiento tiene reportes en el periodo.');
    expect(textoPrivacidad({ ...t, ocultos: 1 })).toMatch(/En este periodo: 1 comuna o corregimiento sin cifra publicada\.$/);
    // Un territorio sin nombre en el GeoJSON se nombra desde su id, nunca como el id crudo de Medellín.
    const sinNombres = construirTerritorio(mapaComunas(), { ...GEOJSON_COMUNAS, features: [] });
    expect(sinNombres.filas[0]).toEqual({ territorio: 'Territorio M05001-C08', reportes: 60 });
  });

  it('metadatos del CSV con el umbral de publicación (solo si k > 1) y la atribución de cada fuente con su licencia', () => {
    const t = construirTerritorio(mapaComunas(), GEOJSON_COMUNAS);
    const meta = metadatosTerritorio(t, 'real', RANGO);
    expect(meta.slice(0, 3)).toEqual([
      'Origen: Real',
      'Periodo: 2026-08-29 a 2026-09-27 (días de Bogotá, ambos incluidos)',
      'Umbral de publicación: k = 5; toda cifra entre 1 y 4, y la que la revelaría, sale como «No publicado»',
    ]);
    expect(metadatosTerritorio({ ...t, k: 1 }, 'real', RANGO).some((l) => l.startsWith('Umbral'))).toBe(false);
    expect(meta[3]).toBe(
      'Fuente: DANE, Marco Geoestadistico Nacional 2024 (CC BY 4.0) · Marco Geoestadistico Nacional 2024: municipios. Licencia CC BY 4.0 (https://creativecommons.org/licenses/by/4.0/deed.es). https://geoportal.dane.gov.co/ (consultado el 2026-09-28)',
    );
    expect(meta).toContain(NOTA_MODIFICACIONES);
    expect(meta.at(-1)).toBe('Licencia del conjunto derivado: CC BY-SA 4.0 (https://creativecommons.org/licenses/by-sa/4.0/deed.es)');
    expect(metadatosTerritorio({ ...t, licencia: 'Otra' }, 'simulado', RANGO).at(-1)).toBe('Licencia del conjunto derivado: Otra');
    expect(JSON.stringify([t.filas, meta])).not.toMatch(/-75\.|6\.2\d/);
  });
});

describe('territorio.logica — errores', () => {
  it('traduce los errores del mapa y de PostgREST a MET-*', () => {
    expect(codigoErrorTerritorio(new ErrorFormaTerritorial('mapa_territorial.v1'))).toBe('MET-CONTRATO');
    expect(codigoErrorTerritorio({ code: '42501', message: 'mapa_territorial_no_autorizado' })).toBe('MET-ROL');
    expect(codigoErrorTerritorio({ code: '22023', message: 'origen_invalido' })).toBe('MET-FILTRO');
    expect(codigoErrorTerritorio({ code: '22023', message: 'rango_fechas_invalido' })).toBe('MET-RANGO');
    expect(codigoErrorTerritorio({ code: 'P0002', message: 'ciudad_inexistente' })).toBe('MET-INEXISTENTE');
    expect(codigoErrorTerritorio({ code: 'PGRST202', message: 'Could not find the function' })).toBe('MET-NO-DISPONIBLE');
    expect(codigoErrorTerritorio(new TypeError('Failed to fetch'))).toBe('MET-RED');
    expect(codigoErrorTerritorio({ code: 'XX000', message: 'algo' })).toBe('MET-DESC');
    expect(codigoErrorTerritorio(null)).toBe('MET-DESC');
  });
});

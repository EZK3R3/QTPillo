import type { MetaMapaCalor, MultiPoligonoGeoJson, RespuestaMapaCalor } from './mapa-calor.logica';
import type { FilaSerie } from './serie-reportes.logica';

/**
 * Datos SINTÉTICOS del mapa de calor y la serie para specs y e2e interceptados. La «ciudad» es un
 * cuadrado en el océano (lon −75, lat 6, cerca de nada) y las celdas son hexágonos regulares de
 * ~500 m dibujados a mano: ningún dato real, ninguna coordenada de un reporte. Los conteos respetan
 * el contrato (`n ≥ k_minimo`, Σ n = `reportes_en_celdas_publicadas`).
 */

export const CIUDAD_SINTETICA = {
  codigo_dane: '99999',
  nombre: 'Ciudad Sintética',
  limite: {
    type: 'MultiPolygon',
    coordinates: [
      [
        [
          [-75.62, 6.18],
          [-75.5, 6.18],
          [-75.5, 6.32],
          [-75.62, 6.32],
          [-75.62, 6.18],
        ],
      ],
    ],
  } satisfies MultiPoligonoGeoJson,
} as const;

/** Igual que `limite` pero como lo serializa PostgREST: con `crs`, que el cliente elimina. */
export const LIMITE_CON_CRS = {
  ...CIUDAD_SINTETICA.limite,
  crs: { type: 'name', properties: { name: 'EPSG:4326' } },
};

/** Hexágono «plano» de radio ~0,0025° centrado en (lon, lat). */
function hexagono(lon: number, lat: number, radio = 0.0025): number[][][] {
  const anillo: number[][] = [];
  for (let k = 0; k < 6; k++) {
    const angulo = (Math.PI / 3) * k;
    anillo.push([Number((lon + radio * Math.cos(angulo)).toFixed(6)), Number((lat + radio * Math.sin(angulo)).toFixed(6))]);
  }
  anillo.push(anillo[0]);
  return [anillo];
}

export const META_SINTETICA: MetaMapaCalor = {
  ciudad_id: CIUDAD_SINTETICA.codigo_dane,
  desde: '2026-08-17',
  hasta: '2026-09-15',
  tamano_celda_m: 500,
  k_minimo: 5,
  reportes_filtrados: 41,
  reportes_en_celdas_publicadas: 33,
  celdas_suprimidas: 3,
};

export const MAPA_CALOR_SINTETICO: RespuestaMapaCalor = {
  type: 'FeatureCollection',
  features: [
    { type: 'Feature', geometry: { type: 'Polygon', coordinates: hexagono(-75.58, 6.22) }, properties: { celda: '-1684:1382', n: 12 } },
    { type: 'Feature', geometry: { type: 'Polygon', coordinates: hexagono(-75.565, 6.245) }, properties: { celda: '-1683:1385', n: 8 } },
    { type: 'Feature', geometry: { type: 'Polygon', coordinates: hexagono(-75.54, 6.27) }, properties: { celda: '-1681:1388', n: 7 } },
    { type: 'Feature', geometry: { type: 'Polygon', coordinates: hexagono(-75.52, 6.3) }, properties: { celda: '-1679:1391', n: 6 } },
  ],
  meta: META_SINTETICA,
};

/** Respuesta sin celdas publicables: todas quedaron bajo el mínimo. */
export const MAPA_CALOR_VACIO: RespuestaMapaCalor = {
  type: 'FeatureCollection',
  features: [],
  meta: { ...META_SINTETICA, reportes_filtrados: 7, reportes_en_celdas_publicadas: 0, celdas_suprimidas: 2 },
};

export const SERIE_SINTETICA: readonly FilaSerie[] = [
  { periodo: '2026-09-13', estado: 'aprobado', codigo_infraccion: 'C.02', n: 4 },
  { periodo: '2026-09-13', estado: 'en_revision', codigo_infraccion: 'C.02', n: 2 },
  { periodo: '2026-09-13', estado: 'recibido', codigo_infraccion: null, n: 1 },
  { periodo: '2026-09-14', estado: 'aprobado', codigo_infraccion: 'C.14', n: 3 },
  { periodo: '2026-09-14', estado: 'rechazado', codigo_infraccion: 'C.02', n: 1 },
  { periodo: '2026-09-15', estado: 'en_revision', codigo_infraccion: 'C.24', n: 5 },
  { periodo: '2026-09-15', estado: 'aprobado', codigo_infraccion: 'C.02', n: 2 },
];

export const INFRACCIONES_SINTETICAS = [
  { codigo: 'C.02', descripcion: 'Estacionar en sitios prohibidos (sintético)' },
  { codigo: 'C.14', descripcion: 'Transitar en pico y placa (sintético)' },
  { codigo: 'C.24', descripcion: 'Conducir motocicleta sin casco (sintético)' },
] as const;

import type { MapaTerritorialV1 } from '@contratos/generated/ts/mapa_territorial.v1';
import type { Fuente, TerritoriosGeojsonV1 } from '@contratos/generated/ts/territorios_geojson.v1';

import type { ColumnaTabla, FilaTabla } from '../../../../compartido/graficas/tabla-datos.component';
import { formatearNumero } from '../../../../compartido/ui/formato-es-co';
import {
  CIUDAD_TERRITORIAL,
  ID_CIUDAD_TERRITORIAL,
  NOMBRE_CIUDAD_TERRITORIAL,
  NOTA_MODIFICACIONES,
  TEXTO_OCULTO,
  URL_LICENCIA,
  argumentosGeojson,
  clasificar,
  nombreTerritorio,
  rankingTerritorios,
  textoCifra,
  traducirErrorTerritorial,
  type ArgumentosAgregados,
  type ArgumentosGeojson,
  type FilaRanking,
} from '../../mapa/territorial/mapa-territorial.logica';
import { ETIQUETA_ORIGEN, traducirErrorMetricas, type OrigenDato } from '../metricas.logica';
import type { RangoFechas } from '../periodo.logica';

/**
 * Lógica pura del bloque territorial de «Infracciones y ciudadanía» (IM-09): el ranking de las comunas y corregimientos
 * de Medellín (nivel 2 del mapa territorial) con `mapa_territorial_reportes` para un solo origen, el elegido en la vista.
 * Si la base aplica un umbral de publicación mayor que 1 (`meta.k_minimo`), lo no publicado se dice con su umbral y nunca
 * se presenta como 0; con k = 1 no hay nota. Los nombres y la atribución de las fuentes (GeoMedellín CC BY-SA 4.0, DANE CC BY 4.0) salen de
 * `territorios_geojson`; de ese GeoJSON no se muestra ninguna coordenada.
 */

/** Nivel del mapa territorial con las comunas y corregimientos de Medellín. */
export const NIVEL_COMUNAS = 2;
/** Territorios del ranking (los de mayor número de reportes publicados). */
export const LIMITE_RANKING = 10;

/** El mapa territorial solo existe para Medellín: aplica con esa ciudad o con todas. */
export function aplicaTerritorio(ciudadId: string | null): boolean {
  return ciudadId === null || ciudadId === CIUDAD_TERRITORIAL;
}

export interface ArgumentosTerritorio {
  readonly geojson: ArgumentosGeojson;
  readonly agregados: ArgumentosAgregados;
}

/** Argumentos exactos de las dos RPC: nivel 2 de Medellín, el periodo de la vista y un solo origen (nunca mezclados). */
export function argumentosTerritorio(origen: OrigenDato, rango: RangoFechas): ArgumentosTerritorio {
  return {
    geojson: argumentosGeojson(NIVEL_COMUNAS, null),
    agregados: { p_ciudad_id: CIUDAD_TERRITORIAL, p_nivel: NIVEL_COMUNAS, p_desde: rango.desde, p_hasta: rango.hasta, p_origenes: [origen] },
  };
}

/**
 * Parámetros de `enlace-mapa-territorial` (los de `mapa/territorial/estado-url.ts`): el mapa abre en el mismo nivel
 * (comunas y corregimientos) con Medellín como territorio de la vista, el periodo y el origen de la vista.
 */
export function parametrosMapaTerritorial(origen: OrigenDato, rango: RangoFechas): Readonly<Record<'nivel' | 'padre' | 'desde' | 'hasta' | 'origenes', string>> {
  return { nivel: String(NIVEL_COMUNAS), padre: ID_CIUDAD_TERRITORIAL, desde: rango.desde, hasta: rango.hasta, origenes: origen };
}

/** Nombre de cada territorio del GeoJSON (solo `properties.nombre`; la geometría no se usa). */
export function nombresDesdeGeojson(geo: TerritoriosGeojsonV1): ReadonlyMap<string, string> {
  return new Map(geo.features.map((f) => [f.id, f.properties.nombre]));
}

export interface TerritorioImpacto {
  readonly ranking: readonly FilaRanking[];
  /** Todas las comunas y corregimientos: publicados de mayor a menor, luego los que tienen 0 y al final lo no publicado. */
  readonly filas: readonly FilaTabla[];
  readonly k: number;
  readonly total: number;
  readonly conReportes: number;
  readonly sinReportes: number;
  readonly ocultos: number;
  /** Reportes del origen en Medellín en el periodo («No publicado» si la base no publica la cifra). */
  readonly alcance: string;
  readonly fuentes: readonly Fuente[];
  readonly licencia: string;
}

/** Ranking, tabla y cuentas del bloque desde las dos respuestas ya verificadas (contrato y coherencia con k). */
export function construirTerritorio(mapa: MapaTerritorialV1, geo: TerritoriosGeojsonV1): TerritorioImpacto {
  const nombres = nombresDesdeGeojson(geo);
  const ranking = rankingTerritorios(clasificar(mapa, 'reportes'), nombres, LIMITE_RANKING);
  const conNombre = mapa.territorios.map((t) => ({ nombre: nombreTerritorio(t.id, nombres), n: t.suprimido ? null : t.n }));
  const orden = (n: number | null): number => (n === null ? -1 : n);
  conNombre.sort((a, b) => orden(b.n) - orden(a.n) || a.nombre.localeCompare(b.nombre, 'es'));
  const ocultos = conNombre.filter((t) => t.n === null).length;
  const sinReportes = conNombre.filter((t) => t.n === 0).length;
  return {
    ranking,
    filas: conNombre.map((t) => ({ territorio: t.nombre, reportes: t.n ?? TEXTO_OCULTO })),
    k: mapa.meta.k_minimo,
    total: conNombre.length,
    conReportes: conNombre.length - ocultos - sinReportes,
    sinReportes,
    ocultos,
    alcance: textoCifra(mapa.meta.reportes_alcance),
    fuentes: geo.meta.fuentes,
    licencia: geo.meta.licencia_conjunto,
  };
}

export const COLUMNAS_TERRITORIO: readonly ColumnaTabla[] = [
  { clave: 'territorio', etiqueta: 'Comuna o corregimiento' },
  { clave: 'reportes', etiqueta: 'Reportes', formato: 'entero' },
];

/**
 * Nota del umbral de publicación de la base, solo si es mayor que 1 (`meta.k_minimo`): qué cifras no se publican y
 * cuántas comunas quedaron así. Con k = 1 ninguna cifra queda sin publicar y no hay nota (`null`).
 */
export function textoPrivacidad(t: TerritorioImpacto): string | null {
  if (t.k <= 1) return null;
  const ocultos = t.ocultos === 1 ? '1 comuna o corregimiento sin cifra publicada' : `${formatearNumero(t.ocultos, 0)} comunas o corregimientos sin cifra publicada`;
  return `La base no publica las cifras de 1 a ${formatearNumero(t.k - 1, 0)} reportes (k = ${formatearNumero(t.k, 0)}), ni la que permitiría deducirlas. En este periodo: ${ocultos}.`;
}

/** Cuentas del bloque en una línea. */
export function textoCuentasTerritorio(t: TerritorioImpacto): string {
  return `${NOMBRE_CIUDAD_TERRITORIAL}: ${t.alcance} reportes en el periodo · ${formatearNumero(t.conReportes, 0)} de ${formatearNumero(t.total, 0)} comunas y corregimientos con reportes · ${formatearNumero(t.sinReportes, 0)} sin reportes.`;
}

/** Resumen en texto del ranking (etiqueta accesible de la lista). */
export function resumenRanking(ranking: readonly FilaRanking[]): string {
  if (!ranking.length) return 'Ninguna comuna o corregimiento tiene reportes en el periodo.';
  return `Comunas y corregimientos con más reportes: ${ranking.map((f) => `${f.nombre} ${f.texto}`).join(', ')}.`;
}

/** Metadatos del CSV del bloque: origen, periodo, umbral de publicación (si es mayor que 1) y la atribución de las fuentes. */
export function metadatosTerritorio(t: TerritorioImpacto, origen: OrigenDato, rango: RangoFechas): string[] {
  const licencia = (l: string) => (URL_LICENCIA[l] ? `${l} (${URL_LICENCIA[l]})` : l);
  return [
    `Origen: ${ETIQUETA_ORIGEN[origen]}`,
    `Periodo: ${rango.desde} a ${rango.hasta} (días de Bogotá, ambos incluidos)`,
    ...(t.k > 1 ? [`Umbral de publicación: k = ${t.k}; toda cifra entre 1 y ${t.k - 1}, y la que la revelaría, sale como «${TEXTO_OCULTO}»`] : []),
    ...t.fuentes.map((f) => `Fuente: ${f.atribucion} · ${f.conjunto}. Licencia ${licencia(f.licencia)}. ${f.url} (consultado el ${f.consultado_en})`),
    NOTA_MODIFICACIONES,
    `Licencia del conjunto derivado: ${licencia(t.licencia)}`,
  ];
}

/** Código `MET-*` de un error del bloque (las RPC del mapa y la verificación de su contrato). */
export function codigoErrorTerritorio(error: unknown): string {
  const general = traducirErrorMetricas(error).codigo;
  if (general === 'MET-NO-DISPONIBLE' || general === 'MET-RED' || general === 'MET-RANGO') return general;
  switch (traducirErrorTerritorial(error).codigo) {
    case 'MAPT-FORMA':
      return 'MET-CONTRATO';
    case 'MAPT-AUT':
      return 'MET-ROL';
    case 'MAPT-FILTRO':
      return 'MET-FILTRO';
    case 'MAPT-NOEX':
      return 'MET-INEXISTENTE';
    default:
      return 'MET-DESC';
  }
}

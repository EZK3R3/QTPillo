import detalleEjemplo from '@contratos/examples/detalle_territorial.v1.valido.json';
import mapaEjemplo from '@contratos/examples/mapa_territorial.v1.valido.json';
import resumenEjemplo from '@contratos/examples/resumen_territorial.v1.valido.json';
import geojsonEjemplo from '@contratos/examples/territorios_geojson.v1.valido.json';
import type { DetallePublicado, DetalleSuprimido, DetalleTerritorialV1 } from '@contratos/generated/ts/detalle_territorial.v1';
import type { Cifra, FilaTerritorio, MapaTerritorialV1 } from '@contratos/generated/ts/mapa_territorial.v1';
import type { ResumenTerritorialV1 } from '@contratos/generated/ts/resumen_territorial.v1';
import type { Feature, TerritoriosGeojsonV1 } from '@contratos/generated/ts/territorios_geojson.v1';

import type { OrigenTerritorial } from './mapa-territorial.logica';

/**
 * Datos SINTÉTICOS del mapa territorial para Vitest (y e2e): los cuatro ejemplos válidos de `packages/contracts/examples`
 * tal cual (barrios de la comuna 14; `DETALLE_EJEMPLO` es el detalle publicado del ejemplo y `RESUMEN_EJEMPLO` el
 * resumen del mismo alcance), un alcance mayor con comunas y municipios en cuadrículas de 0,01° y resúmenes coherentes
 * con cada agregado (`resumenDeMapa`). Las cifras del agregado incluyen casos sin publicar (`suprimido`, que el contrato
 * admite) para probar que nunca se presentan como 0. Ningún dato real.
 */

export const GEOJSON_BARRIOS_C14 = geojsonEjemplo.value as TerritoriosGeojsonV1;
export const MAPA_BARRIOS_C14 = mapaEjemplo.value as MapaTerritorialV1;
export const DETALLE_EJEMPLO = detalleEjemplo.value as DetallePublicado;
export const RESUMEN_EJEMPLO = resumenEjemplo.value as ResumenTerritorialV1;

/** Catálogo SINTÉTICO de códigos vigentes con descripción (lo que devuelve `infracciones` en las pruebas). */
export const CATALOGO_SINTETICO = [
  { codigo: 'C.02', descripcion: 'Estacionar en sitios prohibidos (sintético)' },
  { codigo: 'C.03', descripcion: 'Bloquear una calzada o intersección (sintético)' },
  { codigo: 'C.14', descripcion: 'Transitar en pico y placa (sintético)' },
  { codigo: 'C.24', descripcion: 'Conducir motocicleta sin casco (sintético)' },
] as const;

const FUENTES = GEOJSON_BARRIOS_C14.meta.fuentes;

function cuadrado(columna: number, fila: number, lado = 0.01): number[][][][] {
  const x = -75.62 + columna * lado;
  const y = 6.2 + fila * lado;
  return [[[[x, y], [x + lado, y], [x + lado, y + lado], [x, y + lado], [x, y]]]];
}

function feature(id: string, nombre: string, tipo: Feature['properties']['tipo'], padre: string | null, columna: number, fila: number, tieneHijos: boolean): Feature {
  const nivel = 1 + Number(id.includes('-C')) + Number(id.includes('-B'));
  return {
    type: 'Feature',
    id,
    geometry: { type: 'MultiPolygon', coordinates: cuadrado(columna, fila) },
    properties: { id, nombre, tipo, nivel, padre_id: padre, area_km2: 1.2345, cp: [-75.62 + columna * 0.01 + 0.005, 6.2 + fila * 0.01 + 0.005], tiene_hijos: tieneHijos },
  };
}

/** Ocho comunas sintéticas de Medellín en una cuadrícula 4 × 2. */
export const GEOJSON_COMUNAS: TerritoriosGeojsonV1 = {
  type: 'FeatureCollection',
  version: 1,
  meta: { ciudad_id: '05001', nivel: 2, padre_id: null, licencia_conjunto: 'CC BY-SA 4.0', fuentes: FUENTES },
  features: Array.from({ length: 8 }, (_, i) => {
    const codigo = String(i + 1).padStart(2, '0');
    return feature(`M05001-C${codigo}`, `Comuna sintética ${i + 1}`, 'comuna', 'M05001', i % 4, Math.floor(i / 4), true);
  }),
};

/** Tres municipios sintéticos: Medellín (con comunas) y dos vecinos. */
export const GEOJSON_MUNICIPIOS: TerritoriosGeojsonV1 = {
  type: 'FeatureCollection',
  version: 1,
  meta: { ciudad_id: '05001', nivel: 1, padre_id: null, licencia_conjunto: 'CC BY-SA 4.0', fuentes: FUENTES },
  features: [
    feature('M05001', 'Medellín', 'municipio', null, 1, 1, true),
    feature('M05088', 'Bello (sintético)', 'municipio', null, 1, 2, false),
    feature('M05360', 'Itagüí (sintético)', 'municipio', null, 0, 0, false),
  ],
};

const publicada = (n: number): Cifra => ({ n, suprimido: false });
const OCULTA: Cifra = { n: null, suprimido: true };

function fila(id: string, n: number | null, anterior: number | null, extra: Partial<FilaTerritorio> = {}): FilaTerritorio {
  const variacion = n !== null && anterior !== null && anterior > 0 ? Math.round(((n - anterior) / anterior) * 10000) / 10000 : null;
  return {
    id,
    n,
    suprimido: n === null,
    n_anterior: anterior,
    suprimido_anterior: anterior === null,
    densidad_km2: n === null ? null : Math.round((n / 1.2345) * 10000) / 10000,
    variacion,
    tasa_aprobacion: null,
    tasa_descarte: n === null ? null : n === 0 ? null : 0,
    codigo_principal: null,
    participacion_principal: null,
    ...extra,
  };
}

/** Cifras de las comunas: [actual, anterior]; `null` = oculta (primaria o complementaria). */
const FILAS_COMUNAS: readonly FilaTerritorio[] = [
  fila('M05001-C01', 45, 30, { tasa_aprobacion: 0.8, tasa_descarte: 0.1111, codigo_principal: 'C.02', participacion_principal: 0.4444 }),
  fila('M05001-C02', 12, 12, { tasa_aprobacion: 0.5, codigo_principal: 'C.14', participacion_principal: 0.5 }),
  fila('M05001-C03', 0, 0),
  fila('M05001-C04', null, 5),
  fila('M05001-C05', 7, null, { codigo_principal: 'C.02', participacion_principal: 1 }),
  fila('M05001-C06', 25, 40, { tasa_aprobacion: 0.6, tasa_descarte: 0.2, codigo_principal: 'C.24', participacion_principal: 0.4 }),
  fila('M05001-C07', null, null),
  fila('M05001-C08', 60, 50, { tasa_aprobacion: 0.75, tasa_descarte: 0.05, codigo_principal: 'C.02', participacion_principal: 0.5 }),
];

/** Reparto del total (163) entre los orígenes marcados, con supresión k en el orden canónico. */
function porOrigen(origenes: readonly OrigenTerritorial[]): MapaTerritorialV1['meta']['por_origen'] {
  const reparto: Record<OrigenTerritorial, number> = { real: 120, simulado: 38, sin_origen: 5 };
  const seleccion = { real: null, simulado: null, sin_origen: null } as Record<OrigenTerritorial, Cifra | null>;
  // Lo de los orígenes no marcados se suma al primero marcado: las marcadas siempre suman el total (163).
  const resto = (['real', 'simulado', 'sin_origen'] as const).filter((o) => !origenes.includes(o)).reduce((s, o) => s + reparto[o], 0);
  origenes.forEach((o, i) => (seleccion[o] = publicada(reparto[o] + (i === 0 ? resto : 0))));
  return seleccion;
}

/** Agregados de las ocho comunas sintéticas (nivel 2, sin padre) con los orígenes pedidos (por defecto solo reales). */
export function mapaComunas(origenes: readonly OrigenTerritorial[] = ['real']): MapaTerritorialV1 {
  return {
    version: 1,
    meta: {
      ciudad_id: '05001',
      nivel: 2,
      padre_id: null,
      alcance_id: 'M05001',
      desde: '2026-08-29',
      hasta: '2026-09-27',
      anterior_desde: '2026-07-30',
      anterior_hasta: '2026-08-28',
      origenes: [...origenes],
      por_origen: porOrigen(origenes),
      k_minimo: 5,
      filtros: { estados: null, codigos: null, tipos_vehiculo: null },
      reportes_filtrados: publicada(186),
      reportes_dentro: publicada(180),
      reportes_fuera: publicada(6),
      reportes_alcance: publicada(163),
      reportes_filtrados_anterior: publicada(170),
      reportes_alcance_anterior: publicada(150),
      territorios_total: 8,
      territorios_con_reportes: 5,
      territorios_suprimidos: 2,
    },
    territorios: [...FILAS_COMUNAS],
  };
}

/** Caso defensivo: 6 de 8 comunas y el total sin publicar. */
export function mapaComunasPocosReales(): MapaTerritorialV1 {
  const base = mapaComunas(['real']);
  const territorios = base.territorios.map((t, i) => (i === 1 || i === 2 ? fila(t.id, i === 1 ? 5 : 0, 0) : fila(t.id, null, null)));
  return {
    ...base,
    meta: {
      ...base.meta,
      por_origen: { real: OCULTA, simulado: null, sin_origen: null },
      reportes_filtrados: OCULTA,
      reportes_dentro: publicada(9),
      reportes_fuera: OCULTA,
      reportes_alcance: OCULTA,
      reportes_filtrados_anterior: OCULTA,
      reportes_alcance_anterior: OCULTA,
      territorios_con_reportes: 1,
      territorios_suprimidos: 6,
    },
    territorios,
  };
}

/** Agregados de los municipios sintéticos (nivel 1). */
export function mapaMunicipios(): MapaTerritorialV1 {
  const base = mapaComunas(['real']);
  return {
    ...base,
    meta: { ...base.meta, nivel: 1, alcance_id: null, reportes_alcance: publicada(180), reportes_alcance_anterior: publicada(160), territorios_total: 3, territorios_con_reportes: 2, territorios_suprimidos: 1 },
    territorios: [fila('M05001', 163, 150), fila('M05088', null, null), fila('M05360', 12, 5)],
  };
}

/**
 * Partición raíz (nivel 1 sin padre) con supresión solo primaria y un municipio oculto: la base oculta el total del
 * alcance (= dentro), su reparto por origen y los reportes filtrados de la ciudad; los de fuera del área siguen
 * publicados, pero sin total no hay porcentaje.
 */
export function mapaMunicipiosRaizOculta(origenes: readonly OrigenTerritorial[] = ['real', 'simulado']): MapaTerritorialV1 {
  const base = mapaMunicipios();
  const porOrigen = { real: null, simulado: null, sin_origen: null } as Record<OrigenTerritorial, Cifra | null>;
  for (const o of origenes) porOrigen[o] = OCULTA;
  return {
    ...base,
    meta: {
      ...base.meta,
      origenes: [...origenes],
      por_origen: porOrigen,
      reportes_filtrados: OCULTA,
      reportes_dentro: OCULTA,
      reportes_fuera: publicada(6),
      reportes_alcance: OCULTA,
      reportes_filtrados_anterior: OCULTA,
      reportes_alcance_anterior: OCULTA,
    },
  };
}

/** Barrios de una comuna oculta: el ancestro oculto oculta a todos sus descendientes, también los que tenían 0. */
export function mapaBarriosPadreOculto(): MapaTerritorialV1 {
  const base = MAPA_BARRIOS_C14;
  return {
    ...base,
    meta: {
      ...base.meta,
      por_origen: { real: OCULTA, simulado: null, sin_origen: OCULTA },
      reportes_alcance: OCULTA,
      reportes_alcance_anterior: OCULTA,
      territorios_con_reportes: 0,
      territorios_suprimidos: base.territorios.length,
    },
    territorios: base.territorios.map((t) => fila(t.id, null, null)),
  };
}

const orden = <T extends string>(claves: readonly T[], valores: readonly (number | null)[]) =>
  claves.map((clave, i) => (valores[i] === null ? { clave, n: null, suprimido: true as const } : { clave, n: valores[i] as number, suprimido: false as const }));

/** Detalle publicado de la comuna sintética 1 (n 45) con todas las particiones coherentes. */
export function detalleComuna1(origenes: readonly OrigenTerritorial[] = ['real']): DetallePublicado {
  const codigos = ['C.02', 'C.03', 'C.14', 'C.24', 'B.03', 'otros', 'sin_clasificar'] as const;
  const rejilla: (number | null)[] = [0, 8, 6, null, 0, 5, 7, 0, 0, 0, 5, null, 0, 0, 0, 0, 0, 9, 0, 0, 0, 0, 0, 0, 0, 5, 0, 0];
  const origen: DetallePublicado['por_origen'] = { real: null, simulado: null, sin_origen: null };
  if (origenes.length === 1) origen[origenes[0]!] = publicada(45);
  else origenes.forEach((o, i) => (origen[o] = publicada(i === 0 ? 40 : i === 1 ? 5 : 0)));
  return {
    version: 1,
    territorio: { id: 'M05001-C01', nombre: 'Comuna sintética 1', tipo: 'comuna', nivel: 2, padre_id: 'M05001', area_km2: 1.2345 },
    suprimido: false,
    meta: { desde: '2026-08-29', hasta: '2026-09-27', origenes: [...origenes], k_minimo: 5, filtros: { estados: null, codigos: null, tipos_vehiculo: null } },
    n: 45,
    por_origen: origen,
    por_codigo: orden(codigos, [20, 5, 10, 0, 0, 5, 5]),
    por_estado: orden(['recibido', 'en_analisis', 'error_analisis', 'descartado', 'en_revision', 'aprobado', 'rechazado', 'devuelto', 'duplicado'] as const, [0, 0, 0, 5, 10, 24, 6, 0, 0]),
    por_tipo_vehiculo: orden(['carro', 'moto', 'taxi', 'bus', 'camion', 'bicicleta', 'otro', 'no_declarado'] as const, [20, 15, 5, 0, 0, 0, 0, 5]),
    por_dia_franja: rejilla.map((n, i) => {
      const dia = Math.floor(i / 4) + 1;
      const franja = i % 4;
      return n === null ? { dia, franja, n: null, suprimido: true as const } : { dia, franja, n, suprimido: false as const };
    }),
    serie_semanal: [
      { semana: '2026-08-24', n: 8, suprimido: false },
      { semana: '2026-08-31', n: null, suprimido: true },
      { semana: '2026-09-07', n: 12, suprimido: false },
      { semana: '2026-09-14', n: 15, suprimido: false },
      { semana: '2026-09-21', n: 5, suprimido: false },
    ],
    ciudad_n: publicada(180),
    ciudad_por_codigo: orden(codigos, [60, 20, 40, 25, 5, 15, 15]),
    mediana_horas_decision: 18.4,
  };
}

/** Detalle de un territorio suprimido en su grupo: solo identidad y meta. */
export const DETALLE_SUPRIMIDO: DetalleSuprimido = {
  version: 1,
  territorio: { id: 'M05001-C04', nombre: 'Comuna sintética 4', tipo: 'comuna', nivel: 2, padre_id: 'M05001', area_km2: 1.2345 },
  suprimido: true,
  meta: { desde: '2026-08-29', hasta: '2026-09-27', origenes: ['real'], k_minimo: 5, filtros: { estados: null, codigos: null, tipos_vehiculo: null } },
};

/** Todos los fixtures de detalle para validar su forma en un solo sitio. */
export const DETALLES: readonly DetalleTerritorialV1[] = [DETALLE_EJEMPLO, DETALLE_SUPRIMIDO];

// ── Resúmenes del alcance (resumen_territorial.v1) ──────────────────────────────────────

/** Reparte `n` entre las claves según sus pesos (enteros que suman `n`; el resto, por mayor fracción). */
export function repartirEntero(n: number, pesos: readonly number[]): number[] {
  const total = pesos.reduce((s, p) => s + p, 0);
  const exactos = pesos.map((p) => (n * p) / total);
  const enteros = exactos.map(Math.floor);
  const orden = exactos.map((v, i) => [v - Math.floor(v), i] as const).sort((a, b) => b[0] - a[0] || a[1] - b[1]);
  for (let falta = n - enteros.reduce((s, v) => s + v, 0), j = 0; falta > 0; falta--, j++) enteros[orden[j % orden.length]![1]]!++;
  return enteros;
}

const CODIGOS_RESUMEN = ['C.02', 'C.14', 'C.24', 'C.03', 'sin_clasificar'] as const;
const ESTADOS_RESUMEN = ['recibido', 'en_analisis', 'error_analisis', 'descartado', 'en_revision', 'aprobado', 'rechazado', 'devuelto', 'duplicado'] as const;
const VEHICULOS_RESUMEN = ['carro', 'moto', 'taxi', 'bus', 'camion', 'bicicleta', 'otro', 'no_declarado'] as const;
/** Horas de Bogotá en que caen los reportes sintéticos, en orden (la de las 18 se repite: es la hora pico). */
const HORAS_RESUMEN = [7, 8, 12, 13, 17, 18, 18, 19] as const;

/**
 * Resumen coherente con un alcance: `n` y `n_anterior`, códigos ordenados por n, nueve estados, ocho vehículos y 168
 * celdas día × hora que suman `n`, y la decisión de los aprobados, rechazados y duplicados.
 */
export function resumenSintetico(meta: ResumenTerritorialV1['meta'], n: number, nAnterior: number): ResumenTerritorialV1 {
  const actuales = repartirEntero(n, [40, 15, 25, 10, 10]);
  const anteriores = repartirEntero(nAnterior, [45, 20, 15, 10, 10]);
  const por_codigo = CODIGOS_RESUMEN.map((codigo, i) => ({ codigo, n: actuales[i]!, n_anterior: anteriores[i]! }))
    .filter((f) => f.n > 0 || f.n_anterior > 0)
    .sort((a, b) => b.n - a.n || b.n_anterior - a.n_anterior || a.codigo.localeCompare(b.codigo));
  const estados = repartirEntero(n, [5, 3, 1, 10, 15, 40, 15, 6, 5]);
  const vehiculos = repartirEntero(n, [35, 40, 8, 4, 3, 2, 3, 5]);
  const celdas = Array.from({ length: 168 }, (_, i) => ({ dia: Math.floor(i / 24) + 1, hora: i % 24, n: 0 }));
  for (let i = 0; i < n; i++) celdas[(i % 7) * 24 + HORAS_RESUMEN[i % HORAS_RESUMEN.length]!]!.n++;
  const aprobados = estados[5]!;
  const rechazados = estados[6]!;
  const decididos = aprobados + rechazados + estados[8]!;
  return {
    version: 1,
    meta,
    n,
    n_anterior: nAnterior,
    por_codigo,
    por_estado: ESTADOS_RESUMEN.map((estado, i) => ({ estado, n: estados[i]! })),
    por_tipo_vehiculo: VEHICULOS_RESUMEN.map((tipo, i) => ({ tipo, n: vehiculos[i]! })),
    por_dia_hora: celdas,
    decision: { decididos, aprobados, rechazados, mediana_horas: decididos ? 9.5 : null, p90_horas: decididos ? 30.2 : null },
  };
}

/** Meta del resumen con el mismo corte que un agregado (ciudad, nivel, padre, periodo, orígenes y filtros). */
export function metaResumenDe(meta: MapaTerritorialV1['meta']): ResumenTerritorialV1['meta'] {
  const { ciudad_id, nivel, padre_id, alcance_id, desde, hasta, anterior_desde, anterior_hasta, origenes, filtros } = meta;
  return { ciudad_id, nivel, padre_id, alcance_id, desde, hasta, anterior_desde, anterior_hasta, origenes: [...origenes], filtros };
}

/** Resumen coherente con un agregado: su corte y su total del alcance (0 si no está publicado). */
export function resumenDeMapa(mapa: MapaTerritorialV1): ResumenTerritorialV1 {
  return resumenSintetico(metaResumenDe(mapa.meta), mapa.meta.reportes_alcance.n ?? 0, mapa.meta.reportes_alcance_anterior.n ?? 0);
}

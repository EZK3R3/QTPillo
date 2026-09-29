import type {
  ClaveCodigo,
  ClaveEstado,
  ClaveVehiculo,
  DetallePublicado,
  DetalleTerritorialV1,
  FilaCodigo,
} from '@contratos/generated/ts/detalle_territorial.v1';
import type { Cifra, FilaTerritorio, MapaTerritorialV1, Origen } from '@contratos/generated/ts/mapa_territorial.v1';
import type { Fuente, TerritoriosGeojsonV1 } from '@contratos/generated/ts/territorios_geojson.v1';
import { Constants, type Database } from '@contratos/generated/database.types';
import type { EChartsCoreOption } from 'echarts/core';

import { validarContraEsquema, type NombreEsquema } from '../../../../compartido/contratos/validador-esquema';
import type { ColumnaTabla, FilaTabla } from '../../../../compartido/graficas/tabla-datos.component';
import type { EstiloTokens } from '../../../../compartido/graficas/tema-graficas';
import { presentarEstado, type EstadoReporte } from '../../../../compartido/ui/estados';
import { formatearNumero } from '../../../../compartido/ui/formato-es-co';
import type { ErrorHumano } from '../../decision.logica';
import { MAXIMO_DIAS_RANGO, diasEntre, esFechaIso } from '../mapa-calor.logica';

/**
 * Lógica pura del mapa territorial (`/backoffice/mapa`, pestaña «Territorios»; DA-13, DA-15, DA-73). Reportes
 * agregados por municipio, comuna o barrio: nunca llega ni sale un reporte individual. Aquí se decide todo lo que la
 * pantalla muestra: filtros y argumentos exactos de las tres RPC, verificación de las respuestas (JSON Schema más la
 * coherencia de privacidad: una cifra publicada es 0 o al menos k; si no, fallo cerrado), métricas, clases por
 * cuantiles (secuencial ≤ 6) o simétricas (divergente 3 + 1 + 3), leyenda, ranking, KPIs, concentración, cociente de
 * localización, opciones de ECharts, migas, insignias de origen, CSV y errores `MAPT-*`. Lo oculto por privacidad
 * nunca se presenta como 0.
 */

// ── Dominio ─────────────────────────────────────────────────────────────────────────────

export type OrigenTerritorial = Origen;
export type NivelTerritorial = 1 | 2 | 3;
export type MetricaTerritorial = 'reportes' | 'densidad' | 'variacion' | 'aprobacion' | 'descarte';
/** Estados que admite el filtro: los del enum menos `purgado`, que la base nunca cuenta. */
export type EstadoFiltro = Exclude<EstadoReporte, 'purgado'>;
export type TipoVehiculoFiltro = Database['public']['Enums']['tipo_vehiculo'];
export type ClaveFranja = 0 | 1 | 2 | 3;

/** La única ciudad con territorios cargados (lote 112): Medellín y su área metropolitana. */
export const CIUDAD_TERRITORIAL = '05001';
export const ID_CIUDAD_TERRITORIAL = `M${CIUDAD_TERRITORIAL}`;
export const NOMBRE_CIUDAD_TERRITORIAL = 'Medellín';
export const NOMBRE_REGION = 'Valle de Aburrá';

/** Orden canónico (el de la base): real, simulado, sin_origen. */
export const ORIGENES_TERRITORIALES: readonly OrigenTerritorial[] = ['real', 'simulado', 'sin_origen'];
export const ORIGENES_POR_DEFECTO: readonly OrigenTerritorial[] = ['real'];
export const ETIQUETA_ORIGEN: Readonly<Record<OrigenTerritorial, string>> = { real: 'Reales', simulado: 'Simulados', sin_origen: 'Sin origen' };
export const AYUDA_ORIGEN: Readonly<Record<OrigenTerritorial, string>> = {
  real: 'Reportes ciudadanos del piloto',
  simulado: 'Generados por el simulador de carga',
  sin_origen: 'Aún sin análisis vigente',
};
export const AVISO_MEZCLA = 'Mezcla de orígenes: no son métricas oficiales';
export const AVISO_SOLO_REALES =
  'Solo reportes reales. Con pocos datos reales casi todos los territorios quedan ocultos por privacidad: marca otros orígenes para explorar, sabiendo que no son cifras oficiales.';

export const NIVELES: readonly NivelTerritorial[] = [1, 2, 3];
export const NIVEL_POR_DEFECTO: NivelTerritorial = 2;
export const ETIQUETA_NIVEL: Readonly<Record<NivelTerritorial, string>> = {
  1: 'Municipios',
  2: 'Comunas y corregimientos',
  3: 'Barrios y veredas',
};
/** Singular para frases («1 comuna oculta»); el plural es `ETIQUETA_NIVEL` en minúscula. */
const UNIDAD_NIVEL: Readonly<Record<NivelTerritorial, readonly [string, string]>> = {
  1: ['municipio', 'municipios'],
  2: ['comuna o corregimiento', 'comunas y corregimientos'],
  3: ['barrio o vereda', 'barrios y veredas'],
};

export const METRICAS: readonly MetricaTerritorial[] = ['reportes', 'densidad', 'variacion', 'aprobacion', 'descarte'];
export const METRICA_POR_DEFECTO: MetricaTerritorial = 'reportes';
export const ETIQUETA_METRICA: Readonly<Record<MetricaTerritorial, string>> = {
  reportes: 'Reportes',
  densidad: 'Densidad por km²',
  variacion: 'Variación vs periodo anterior',
  aprobacion: 'Tasa de aprobación',
  descarte: 'Descarte por IA',
};
export const AYUDA_METRICA: Readonly<Record<MetricaTerritorial, string>> = {
  reportes: 'Cuántos reportes cayeron en cada territorio.',
  densidad: 'Reportes por kilómetro cuadrado: compara territorios de tamaño distinto.',
  variacion: 'Cambio frente al periodo inmediatamente anterior de igual duración.',
  aprobacion: 'Aprobados sobre decididos (aprobados más rechazados).',
  descarte: 'Proporción de reportes que el análisis descartó por no verificables.',
};

export const ESTADOS_FILTRO_TERRITORIAL: readonly EstadoFiltro[] = Constants.public.Enums.estado_reporte.filter(
  (e): e is EstadoFiltro => e !== 'purgado',
);
export const TIPOS_VEHICULO_FILTRO: readonly TipoVehiculoFiltro[] = Constants.public.Enums.tipo_vehiculo;
export const ETIQUETA_VEHICULO: Readonly<Record<ClaveVehiculo, string>> = {
  carro: 'Carro',
  moto: 'Moto',
  taxi: 'Taxi',
  bus: 'Bus',
  camion: 'Camión',
  bicicleta: 'Bicicleta',
  otro: 'Otro',
  no_declarado: 'No declarado',
};

/** Códigos del reto con su propia fila en la composición; el resto va en «otros». */
export const CODIGOS_PRINCIPALES = ['C.02', 'C.03', 'C.14', 'C.24', 'B.03'] as const;
export const CLAVE_SIN_CLASIFICAR = 'sin_clasificar';
export const ETIQUETA_CODIGO: Readonly<Record<ClaveCodigo, string>> = {
  'C.02': 'C.02 · Estacionar en sitio prohibido',
  'C.03': 'C.03 · Bloquear calzada o intersección',
  'C.14': 'C.14 · Pico y placa',
  'C.24': 'C.24 · Motocicleta sin casco',
  'B.03': 'B.03 · Placa ilegible o sin placa',
  otros: 'Otros códigos',
  sin_clasificar: 'Sin clasificar',
};
export const ETIQUETA_DIA: readonly string[] = ['Lunes', 'Martes', 'Miércoles', 'Jueves', 'Viernes', 'Sábado', 'Domingo'];
export const ETIQUETA_DIA_CORTA: readonly string[] = ['Lun', 'Mar', 'Mié', 'Jue', 'Vie', 'Sáb', 'Dom'];
export const ETIQUETA_FRANJA: readonly string[] = ['00–06 h', '06–12 h', '12–18 h', '18–24 h'];

export const TEXTO_OCULTO = 'Oculto por privacidad';
export const TEXTO_OCULTO_CSV = 'oculto por privacidad';

const PATRON_TERRITORIO = /^M[0-9]{5}(-C[0-9A-Z]{2,4}(-B[0-9A-Z]{1,8})?)?$/;
const PATRON_CODIGO = /^[A-Z]\.\d{2}$/;

export function esIdTerritorio(valor: unknown): valor is string {
  return typeof valor === 'string' && PATRON_TERRITORIO.test(valor);
}

/** Nivel de un id jerárquico: M05001 → 1, M05001-C14 → 2, M05001-C14-B1401 → 3. */
export function nivelDeId(id: string): NivelTerritorial {
  return (1 + Number(id.includes('-C')) + Number(id.includes('-B'))) as NivelTerritorial;
}

export function esCodigoFiltro(valor: unknown): valor is string {
  return typeof valor === 'string' && (valor === CLAVE_SIN_CLASIFICAR || PATRON_CODIGO.test(valor));
}

/** Subconjunto en el orden canónico, sin repetidos. */
export function origenesCanonicos(origenes: readonly OrigenTerritorial[]): OrigenTerritorial[] {
  return ORIGENES_TERRITORIALES.filter((o) => origenes.includes(o));
}

// ── Filtros y argumentos de las RPC ─────────────────────────────────────────────────────

export interface FiltrosTerritoriales {
  readonly desde: string;
  readonly hasta: string;
  /** Subconjunto no vacío de real, simulado y sin_origen. */
  readonly origenes: readonly OrigenTerritorial[];
  /** Vacío = todos (la base recibe `null`). */
  readonly estados: readonly EstadoFiltro[];
  readonly codigos: readonly string[];
  readonly vehiculos: readonly TipoVehiculoFiltro[];
}

export type CampoFiltroTerritorial = 'desde' | 'hasta' | 'rango' | 'origenes' | 'estados' | 'codigos' | 'vehiculos';

export interface ErrorFiltroTerritorial {
  readonly campo: CampoFiltroTerritorial;
  readonly mensaje: string;
}

/**
 * Espejo de las reglas de la base (que decide): fechas válidas con desde ≤ hasta y como máximo 366 días de diferencia,
 * orígenes = subconjunto no vacío y sin repetidos, estados del enum sin `purgado`, códigos con forma o `sin_clasificar`,
 * tipos de vehículo del enum. Devuelve los errores (vacío = válido).
 */
export function validarFiltros(filtros: FiltrosTerritoriales): ErrorFiltroTerritorial[] {
  const errores: ErrorFiltroTerritorial[] = [];
  const desdeValida = esFechaIso(filtros.desde);
  const hastaValida = esFechaIso(filtros.hasta);
  if (!desdeValida) errores.push({ campo: 'desde', mensaje: 'La fecha inicial no es válida.' });
  if (!hastaValida) errores.push({ campo: 'hasta', mensaje: 'La fecha final no es válida.' });
  if (desdeValida && hastaValida) {
    const dias = diasEntre(filtros.desde, filtros.hasta);
    if (dias < 0) errores.push({ campo: 'rango', mensaje: 'La fecha inicial debe ser igual o anterior a la final.' });
    else if (dias > MAXIMO_DIAS_RANGO) errores.push({ campo: 'rango', mensaje: `El rango no puede superar ${MAXIMO_DIAS_RANGO} días.` });
  }
  const origenes = filtros.origenes;
  if (origenes.length === 0 || new Set(origenes).size !== origenes.length || origenes.some((o) => !ORIGENES_TERRITORIALES.includes(o))) {
    errores.push({ campo: 'origenes', mensaje: 'Marca al menos un origen de los datos.' });
  }
  if (filtros.estados.some((e) => !ESTADOS_FILTRO_TERRITORIAL.includes(e))) errores.push({ campo: 'estados', mensaje: 'Hay un estado fuera del catálogo.' });
  if (filtros.codigos.some((c) => !esCodigoFiltro(c))) errores.push({ campo: 'codigos', mensaje: 'Hay un código de infracción con forma inválida.' });
  if (filtros.vehiculos.some((v) => !TIPOS_VEHICULO_FILTRO.includes(v))) errores.push({ campo: 'vehiculos', mensaje: 'Hay un tipo de vehículo fuera del catálogo.' });
  return errores;
}

type FuncionesPublicas = Database['public']['Functions'];

/** Argumentos exactos de las tres RPC, tal como los genera `supabase gen types` (p_nivel smallint → number). */
export type ArgumentosGeojson = FuncionesPublicas['territorios_geojson']['Args'];
export type ArgumentosAgregados = FuncionesPublicas['mapa_territorial_reportes']['Args'];
export type ArgumentosDetalle = FuncionesPublicas['detalle_territorial_reportes']['Args'];

type ArgumentosFiltro = Pick<ArgumentosDetalle, 'p_desde' | 'p_hasta' | 'p_origenes' | 'p_estados' | 'p_codigos' | 'p_tipos_vehiculo'>;

/** `territorios_geojson(p_ciudad_id, p_nivel, p_padre_id default null)`: el padre no viaja si es nulo. */
export function argumentosGeojson(nivel: NivelTerritorial, padre: string | null, ciudad = CIUDAD_TERRITORIAL): ArgumentosGeojson {
  return { p_ciudad_id: ciudad, p_nivel: nivel, ...(padre ? { p_padre_id: padre } : {}) };
}

/** Filtros vacíos no viajan (la base aplica su `default null`); los orígenes siempre, en orden canónico. */
function argumentosFiltro(filtros: FiltrosTerritoriales): ArgumentosFiltro {
  return {
    p_desde: filtros.desde,
    p_hasta: filtros.hasta,
    p_origenes: origenesCanonicos(filtros.origenes),
    ...(filtros.estados.length ? { p_estados: [...filtros.estados] } : {}),
    ...(filtros.codigos.length ? { p_codigos: [...filtros.codigos] } : {}),
    ...(filtros.vehiculos.length ? { p_tipos_vehiculo: [...filtros.vehiculos] } : {}),
  };
}

export function argumentosAgregados(
  nivel: NivelTerritorial,
  padre: string | null,
  filtros: FiltrosTerritoriales,
  ciudad = CIUDAD_TERRITORIAL,
): ArgumentosAgregados {
  return { p_ciudad_id: ciudad, p_nivel: nivel, ...(padre ? { p_padre_id: padre } : {}), ...argumentosFiltro(filtros) };
}

export function argumentosDetalle(territorioId: string, filtros: FiltrosTerritoriales): ArgumentosDetalle {
  return { p_territorio_id: territorioId, ...argumentosFiltro(filtros) };
}

// ── Verificación de las respuestas (fallo cerrado) ──────────────────────────────────────

/** La respuesta no es la del contrato o viola la privacidad: se traduce a `MAPT-FORMA` y no se dibuja nada. */
export class ErrorFormaTerritorial extends Error {
  readonly code = 'MAPT-FORMA';

  constructor(origen: string) {
    super(`forma_inesperada: ${origen}`);
    this.name = 'ErrorFormaTerritorial';
  }
}

/** Una cifra publicada es 0 o al menos k (la base suprime 1..k-1); cualquier otra cosa es una fuga y se rechaza. */
export function cifraRespetaK(n: number | null, k: number): boolean {
  return n === null || n === 0 || n >= k;
}

function cifraValida(cifra: Cifra | null, k: number): boolean {
  return cifra === null || cifraRespetaK(cifra.n, k);
}

function origenesCoherentes(origenes: readonly OrigenTerritorial[], porOrigen: Readonly<Record<OrigenTerritorial, Cifra | null>>, k: number): boolean {
  const canonicos = origenesCanonicos(origenes);
  if (canonicos.length !== origenes.length || canonicos.some((o, i) => o !== origenes[i])) return false;
  return ORIGENES_TERRITORIALES.every((o) => (origenes.includes(o) ? porOrigen[o] !== null && cifraValida(porOrigen[o], k) : porOrigen[o] === null));
}

/** Ids únicos, del nivel pedido, descendientes del padre si lo hay, y `id` igual a `properties.id`. */
export function geojsonCoherente(geo: TerritoriosGeojsonV1): boolean {
  const vistos = new Set<string>();
  const { nivel, padre_id: padre } = geo.meta;
  for (const f of geo.features) {
    if (f.id !== f.properties.id || vistos.has(f.id) || nivelDeId(f.id) !== nivel || f.properties.nivel !== nivel) return false;
    if (padre && !f.id.startsWith(`${padre}-`)) return false;
    vistos.add(f.id);
  }
  return true;
}

/**
 * Una fila suprimida lleva `n` nulo y ninguna derivada; una con el periodo anterior suprimido, `n_anterior` nulo y sin
 * variación. Así una derivada nunca deja deducir la cifra oculta.
 */
export function filaCoherente(fila: FilaTerritorio): boolean {
  if (fila.suprimido !== (fila.n === null) || fila.suprimido_anterior !== (fila.n_anterior === null)) return false;
  if (fila.suprimido_anterior && fila.variacion !== null) return false;
  if (!fila.suprimido) return true;
  return [fila.densidad_km2, fila.variacion, fila.tasa_aprobacion, fila.tasa_descarte, fila.codigo_principal, fila.participacion_principal].every((v) => v === null);
}

/**
 * Toda cifra publicada respeta k, los orígenes son canónicos y coinciden con `por_origen`, filas únicas del nivel y
 * coherentes con su supresión (`filaCoherente`).
 */
export function mapaCoherente(mapa: MapaTerritorialV1): boolean {
  const { meta } = mapa;
  const k = meta.k_minimo;
  const cifras = [
    meta.reportes_filtrados,
    meta.reportes_dentro,
    meta.reportes_fuera,
    meta.reportes_alcance,
    meta.reportes_filtrados_anterior,
    meta.reportes_alcance_anterior,
  ];
  if (!cifras.every((c) => cifraValida(c, k)) || !origenesCoherentes(meta.origenes, meta.por_origen, k)) return false;
  if (meta.territorios_total !== mapa.territorios.length) return false;
  const vistos = new Set<string>();
  for (const t of mapa.territorios) {
    if (vistos.has(t.id) || nivelDeId(t.id) !== meta.nivel || !cifraRespetaK(t.n, k) || !cifraRespetaK(t.n_anterior, k) || !filaCoherente(t)) return false;
    if (meta.padre_id && !t.id.startsWith(`${meta.padre_id}-`)) return false;
    vistos.add(t.id);
  }
  return true;
}

const CLAVES_CODIGO: readonly ClaveCodigo[] = [...CODIGOS_PRINCIPALES, 'otros', CLAVE_SIN_CLASIFICAR];
const CLAVES_ESTADO: readonly ClaveEstado[] = ESTADOS_FILTRO_TERRITORIAL;
const CLAVES_VEHICULO: readonly ClaveVehiculo[] = [...TIPOS_VEHICULO_FILTRO, 'no_declarado'];

function particionEnOrden(filas: readonly { readonly clave: string; readonly n: number | null }[], claves: readonly string[], k: number): boolean {
  return filas.length === claves.length && filas.every((f, i) => f.clave === claves[i] && cifraRespetaK(f.n, k));
}

/** Particiones completas en su orden fijo, cifras que respetan k y orígenes coherentes. */
export function detalleCoherente(detalle: DetalleTerritorialV1): boolean {
  const k = detalle.meta.k_minimo;
  const canonicos = origenesCanonicos(detalle.meta.origenes);
  if (canonicos.length !== detalle.meta.origenes.length || canonicos.some((o, i) => o !== detalle.meta.origenes[i])) return false;
  if (detalle.suprimido) return true;
  if (!cifraRespetaK(detalle.n, k) || !cifraValida(detalle.ciudad_n, k) || !origenesCoherentes(detalle.meta.origenes, detalle.por_origen, k)) return false;
  if (!particionEnOrden(detalle.por_codigo, CLAVES_CODIGO, k) || !particionEnOrden(detalle.ciudad_por_codigo, CLAVES_CODIGO, k)) return false;
  if (!particionEnOrden(detalle.por_estado, CLAVES_ESTADO, k) || !particionEnOrden(detalle.por_tipo_vehiculo, CLAVES_VEHICULO, k)) return false;
  const rejilla = detalle.por_dia_franja;
  if (rejilla.length !== 28 || !rejilla.every((c, i) => c.dia === Math.floor(i / 4) + 1 && c.franja === i % 4 && cifraRespetaK(c.n, k))) return false;
  return detalle.serie_semanal.every((s, i, lista) => cifraRespetaK(s.n, k) && (i === 0 || s.semana > lista[i - 1]!.semana));
}

async function verificar<T>(nombre: NombreEsquema, json: unknown, coherente: (valor: T) => boolean): Promise<T> {
  const resultado = await validarContraEsquema(nombre, json);
  if (!resultado.valido || !coherente(json as T)) throw new ErrorFormaTerritorial(nombre);
  return json as T;
}

export const verificarGeojson = (json: unknown): Promise<TerritoriosGeojsonV1> => verificar('territorios_geojson.v1', json, geojsonCoherente);
export const verificarMapa = (json: unknown): Promise<MapaTerritorialV1> => verificar('mapa_territorial.v1', json, mapaCoherente);
export const verificarDetalle = (json: unknown): Promise<DetalleTerritorialV1> => verificar('detalle_territorial.v1', json, detalleCoherente);

// ── Métricas y clases ──────────────────────────────────────────────────────────────────

export type LecturaMetrica =
  | { readonly tipo: 'valor'; readonly valor: number }
  | { readonly tipo: 'cero' }
  | { readonly tipo: 'suprimido' }
  | { readonly tipo: 'sin_dato'; readonly motivo: string };

/**
 * Valor de la métrica en una fila. Lo suprimido gana siempre (una derivada de una cifra oculta no existe); un 0 publicado
 * es «Sin reportes» (fuera de la rampa de calor) salvo en la variación, donde cuenta la diferencia con el periodo
 * anterior; una derivada nula es «sin dato» con su motivo, nunca 0.
 */
export function lecturaMetrica(fila: FilaTerritorio, metrica: MetricaTerritorial, k: number): LecturaMetrica {
  if (fila.suprimido || fila.n === null) return { tipo: 'suprimido' };
  if (fila.n === 0 && metrica !== 'variacion') return { tipo: 'cero' };
  const sinDato = (motivo: string): LecturaMetrica => ({ tipo: 'sin_dato', motivo });
  switch (metrica) {
    case 'reportes':
      return { tipo: 'valor', valor: fila.n };
    case 'densidad':
      return fila.densidad_km2 === null ? sinDato('Sin área publicada') : { tipo: 'valor', valor: fila.densidad_km2 };
    case 'variacion':
      if (fila.variacion !== null) return { tipo: 'valor', valor: fila.variacion };
      if (fila.suprimido_anterior) return sinDato('Periodo anterior oculto por privacidad');
      return sinDato(fila.n_anterior === 0 ? 'Sin reportes en el periodo anterior' : 'Sin dato del periodo anterior');
    case 'aprobacion':
      return fila.tasa_aprobacion === null ? sinDato(`Menos de ${k} decisiones publicadas`) : { tipo: 'valor', valor: fila.tasa_aprobacion };
    case 'descarte':
      return fila.tasa_descarte === null ? sinDato('Descartes ocultos por privacidad') : { tipo: 'valor', valor: fila.tasa_descarte };
  }
}

export type TokenMapa =
  | '--qx-mapa-sec-1'
  | '--qx-mapa-sec-2'
  | '--qx-mapa-sec-3'
  | '--qx-mapa-sec-4'
  | '--qx-mapa-sec-5'
  | '--qx-mapa-sec-6'
  | '--qx-mapa-div-neg-3'
  | '--qx-mapa-div-neg-2'
  | '--qx-mapa-div-neg-1'
  | '--qx-mapa-div-cero'
  | '--qx-mapa-div-pos-1'
  | '--qx-mapa-div-pos-2'
  | '--qx-mapa-div-pos-3'
  | '--qx-mapa-suprimido'
  | '--qx-mapa-suprimido-trama'
  | '--qx-mapa-sin-datos'
  | '--qx-mapa-cero'
  | '--qx-mapa-borde'
  | '--qx-mapa-borde-seleccion'
  | '--qx-mapa-resalte';

export const TOKENS_SECUENCIALES: readonly TokenMapa[] = [
  '--qx-mapa-sec-1',
  '--qx-mapa-sec-2',
  '--qx-mapa-sec-3',
  '--qx-mapa-sec-4',
  '--qx-mapa-sec-5',
  '--qx-mapa-sec-6',
];
/** Por brazo, de la clase más cercana al centro (1) a la más extrema (3). */
export const TOKENS_BAJA: readonly TokenMapa[] = ['--qx-mapa-div-neg-1', '--qx-mapa-div-neg-2', '--qx-mapa-div-neg-3'];
export const TOKENS_SUBE: readonly TokenMapa[] = ['--qx-mapa-div-pos-1', '--qx-mapa-div-pos-2', '--qx-mapa-div-pos-3'];
export const TOKENS_MAPA: readonly TokenMapa[] = [
  ...TOKENS_SECUENCIALES,
  ...[...TOKENS_BAJA].reverse(),
  '--qx-mapa-div-cero',
  ...TOKENS_SUBE,
  '--qx-mapa-suprimido',
  '--qx-mapa-suprimido-trama',
  '--qx-mapa-sin-datos',
  '--qx-mapa-cero',
  '--qx-mapa-borde',
  '--qx-mapa-borde-seleccion',
  '--qx-mapa-resalte',
];

export interface ClaseMapa {
  readonly id: string;
  readonly token: TokenMapa;
  /** Extremos de los valores que caen en la clase (con signo en la variación). */
  readonly min: number;
  readonly max: number;
  readonly etiqueta: string;
  readonly territorios: number;
}

export type Asignacion =
  | { readonly tipo: 'clase'; readonly clase: string; readonly valor: number }
  | { readonly tipo: 'cero' }
  | { readonly tipo: 'suprimido' }
  | { readonly tipo: 'sin_dato'; readonly motivo: string };

export interface Clasificacion {
  readonly metrica: MetricaTerritorial;
  readonly escala: 'secuencial' | 'divergente';
  readonly clases: readonly ClaseMapa[];
  readonly asignaciones: ReadonlyMap<string, Asignacion>;
  /** Territorios con 0 publicado: «Sin reportes», fuera de las clases de calor. */
  readonly ceros: number;
  readonly suprimidos: number;
  readonly sinDato: number;
}

export const MAXIMO_CLASES = 6;
/** Variación dentro de ±5 % = «sin cambio» (el gris del centro de la escala divergente). */
export const BANDA_SIN_CAMBIO = 0.05;

/** Rango del valor en `ordenados` (ascendentes) por el método del rango más cercano. */
function cuantil(ordenados: readonly number[], p: number): number {
  return ordenados[Math.max(0, Math.ceil(p * ordenados.length) - 1)]!;
}

export interface Corte {
  readonly min: number;
  readonly max: number;
}

/**
 * Clases por cuantiles (como máximo `maxClases`): un 0 que llega aquí (una tasa del 0 % en un territorio con reportes;
 * los territorios sin reportes no entran, son «Sin reportes») tiene su propia clase, la más cercana al fondo, y los
 * valores positivos se reparten en cuantiles de igual número de territorios. Cortes que se repiten se funden: nunca hay
 * dos clases con el mismo valor ni una clase vacía.
 */
export function cortesCuantiles(valores: readonly number[], maxClases = MAXIMO_CLASES): Corte[] {
  const ordenados = valores.filter((v) => Number.isFinite(v) && v >= 0).sort((a, b) => a - b);
  const cortes: Corte[] = [];
  if (ordenados.length && ordenados[0] === 0) cortes.push({ min: 0, max: 0 });
  const positivos = ordenados.filter((v) => v > 0);
  if (!positivos.length) return cortes;
  const distintos = new Set(positivos).size;
  const clases = Math.max(1, Math.min(maxClases - cortes.length, distintos));
  const superiores = [...new Set(Array.from({ length: clases }, (_, i) => cuantil(positivos, (i + 1) / clases)))];
  let anterior = 0;
  for (const superior of superiores) {
    const miembros = positivos.filter((v) => v > anterior && v <= superior);
    if (miembros.length) cortes.push({ min: miembros[0]!, max: superior });
    anterior = superior;
  }
  return cortes;
}

/** Pasos de `disponibles` repartidos a lo ancho para `cuantas` clases (1 clase = un paso medio-alto). */
function repartir<T>(disponibles: readonly T[], cuantas: number): T[] {
  if (cuantas <= 0) return [];
  if (cuantas === 1) return [disponibles[Math.ceil((disponibles.length - 1) / 2)]!];
  return Array.from({ length: cuantas }, (_, i) => disponibles[Math.round((i * (disponibles.length - 1)) / (cuantas - 1))]!);
}

/**
 * Umbrales de magnitud (ascendentes) de cada brazo de la escala divergente: terciles de |variación| fuera de la banda
 * «sin cambio», el último es el mayor valor. Los dos brazos usan los mismos umbrales: una misma magnitud tiene la misma
 * intensidad al subir y al bajar.
 */
export function umbralesDivergentes(valores: readonly number[], banda = BANDA_SIN_CAMBIO): number[] {
  const magnitudes = valores
    .filter((v) => Number.isFinite(v) && Math.abs(v) > banda)
    .map(Math.abs)
    .sort((a, b) => a - b);
  if (!magnitudes.length) return [];
  return [...new Set([cuantil(magnitudes, 1 / 3), cuantil(magnitudes, 2 / 3), magnitudes.at(-1)!])];
}

const formatoEntero = (v: number): string => formatearNumero(v, 0);
const formatoDensidad = (v: number): string => formatearNumero(v, v > 0 && v < 10 ? 1 : 0);
const formatoPorcentaje = (v: number): string => `${formatearNumero(v * 100, 0)} %`;

/** Valor de la métrica en texto es-CO: «12», «3,4», «45 %» o, con signo, «+12 %» / «−8 %». */
export function formatearMetrica(valor: number, metrica: MetricaTerritorial): string {
  switch (metrica) {
    case 'reportes':
      return formatoEntero(valor);
    case 'densidad':
      return formatoDensidad(valor);
    case 'variacion': {
      const signo = valor > 0 ? '+' : valor < 0 ? '−' : '';
      return `${signo}${formatearNumero(Math.abs(valor) * 100, 0)} %`;
    }
    default:
      return formatoPorcentaje(valor);
  }
}

/** Valor con su unidad para frases y tooltips: «12 reportes», «3,4 reportes por km²», «45 % aprobados». */
export function textoValorMetrica(valor: number, metrica: MetricaTerritorial): string {
  switch (metrica) {
    case 'reportes':
      return `${formatoEntero(valor)} ${valor === 1 ? 'reporte' : 'reportes'}`;
    case 'densidad':
      return `${formatoDensidad(valor)} reportes por km²`;
    case 'variacion':
      return `${formatearMetrica(valor, metrica)} vs periodo anterior`;
    case 'aprobacion':
      return `${formatoPorcentaje(valor)} aprobados`;
    case 'descarte':
      return `${formatoPorcentaje(valor)} descartados`;
  }
}

function etiquetaRango(min: number, max: number, formato: (v: number) => string): string {
  return min === max ? formato(min) : `${formato(min)}–${formato(max)}`;
}

function formatoClase(metrica: MetricaTerritorial): (v: number) => string {
  if (metrica === 'reportes') return formatoEntero;
  if (metrica === 'densidad') return formatoDensidad;
  return formatoPorcentaje;
}

/**
 * Clasifica las filas por la métrica: secuencial (reportes, densidad, tasas) en ≤ 6 clases de calor por cuantiles
 * calculados solo sobre los territorios con reportes (n > 0), o divergente 3 + 1 + 3 (variación) con umbrales
 * simétricos. Los territorios con 0 publicado («Sin reportes»), lo suprimido y lo sin dato quedan fuera de las clases.
 */
export function clasificar(respuesta: MapaTerritorialV1, metrica: MetricaTerritorial): Clasificacion {
  const k = respuesta.meta.k_minimo;
  const lecturas = respuesta.territorios.map((fila) => [fila.id, lecturaMetrica(fila, metrica, k)] as const);
  const valores = lecturas.flatMap(([, l]) => (l.tipo === 'valor' ? [l.valor] : []));
  const asignaciones = new Map<string, Asignacion>();
  const cuentas = new Map<string, number>();
  let ceros = 0;
  let suprimidos = 0;
  let sinDato = 0;
  const asignar = (id: string, clase: string, valor: number) => {
    asignaciones.set(id, { tipo: 'clase', clase, valor });
    cuentas.set(clase, (cuentas.get(clase) ?? 0) + 1);
  };

  let clases: Omit<ClaseMapa, 'territorios'>[];
  let claseDe: (valor: number) => string;
  let escala: Clasificacion['escala'];
  if (metrica === 'variacion') {
    escala = 'divergente';
    const umbrales = umbralesDivergentes(valores);
    const tokens = repartir([0, 1, 2], umbrales.length);
    const brazo = (signo: -1 | 1) =>
      umbrales.map((superior, i) => {
        const inferior = i === 0 ? BANDA_SIN_CAMBIO : umbrales[i - 1]!;
        const texto = `${formatearNumero(inferior * 100, 0)}–${formatearNumero(superior * 100, 0)} %`;
        return {
          id: `${signo < 0 ? 'baja' : 'sube'}-${i + 1}`,
          token: (signo < 0 ? TOKENS_BAJA : TOKENS_SUBE)[tokens[i]!]!,
          min: signo < 0 ? -superior : inferior,
          max: signo < 0 ? -inferior : superior,
          etiqueta: `${signo < 0 ? 'Baja' : 'Sube'} ${texto}`,
        };
      });
    const cero = { id: 'cero', token: '--qx-mapa-div-cero' as TokenMapa, min: -BANDA_SIN_CAMBIO, max: BANDA_SIN_CAMBIO, etiqueta: `Sin cambio (±${formatearNumero(BANDA_SIN_CAMBIO * 100, 0)} %)` };
    clases = [...brazo(-1).reverse(), cero, ...brazo(1)];
    claseDe = (valor) => {
      const magnitud = Math.abs(valor);
      if (magnitud <= BANDA_SIN_CAMBIO) return 'cero';
      const i = umbrales.findIndex((u) => magnitud <= u);
      return `${valor < 0 ? 'baja' : 'sube'}-${i + 1}`;
    };
  } else {
    escala = 'secuencial';
    const cortes = cortesCuantiles(valores);
    const conCero = cortes[0]?.max === 0;
    const positivos = cortes.length - Number(conCero);
    const tokens = [...(conCero ? [TOKENS_SECUENCIALES[0]!] : []), ...repartir(TOKENS_SECUENCIALES.slice(conCero ? 1 : 0), positivos)];
    const formato = formatoClase(metrica);
    clases = cortes.map((c, i) => ({ id: `clase-${i + 1}`, token: tokens[i]!, min: c.min, max: c.max, etiqueta: etiquetaRango(c.min, c.max, formato) }));
    claseDe = (valor) => clases.find((c) => valor <= c.max)!.id;
  }

  for (const [id, lectura] of lecturas) {
    if (lectura.tipo === 'valor') asignar(id, claseDe(lectura.valor), lectura.valor);
    else {
      asignaciones.set(id, lectura);
      if (lectura.tipo === 'cero') ceros++;
      else if (lectura.tipo === 'suprimido') suprimidos++;
      else sinDato++;
    }
  }
  return {
    metrica,
    escala,
    clases: clases.map((c) => ({ ...c, territorios: cuentas.get(c.id) ?? 0 })),
    asignaciones,
    ceros,
    suprimidos,
    sinDato,
  };
}

// ── Leyenda ────────────────────────────────────────────────────────────────────────────

export interface EntradaLeyenda {
  readonly id: string;
  readonly token: TokenMapa;
  readonly etiqueta: string;
  readonly cuenta: number;
  /** Lo oculto lleva trama además del color. */
  readonly trama: boolean;
  /** `escala`: una clase de la rampa; `estado`: «Sin reportes», lo oculto o lo sin dato, que se leen aparte. */
  readonly grupo: 'escala' | 'estado';
}

export const TEXTO_SIN_REPORTES = 'Sin reportes';

/** «Oculto por privacidad (n < 5)»: el k efectivo de la respuesta, nunca un literal. */
export function etiquetaOculto(k: number): string {
  return `${TEXTO_OCULTO} (n < ${formatearNumero(k, 0)})`;
}

/**
 * Clases de calor de la escala y, aparte y solo si los hay, «Sin reportes» (0 publicado), lo oculto (con trama) y lo
 * sin dato, cada uno con su cuenta de territorios.
 */
export function leyendaMapa(clasificacion: Clasificacion, k: number): EntradaLeyenda[] {
  const entradas: EntradaLeyenda[] = clasificacion.clases.map((c) => ({ id: c.id, token: c.token, etiqueta: c.etiqueta, cuenta: c.territorios, trama: false, grupo: 'escala' }));
  if (clasificacion.ceros) entradas.push({ id: 'sin-reportes', token: '--qx-mapa-cero', etiqueta: TEXTO_SIN_REPORTES, cuenta: clasificacion.ceros, trama: false, grupo: 'estado' });
  if (clasificacion.suprimidos) entradas.push({ id: 'suprimido', token: '--qx-mapa-suprimido', etiqueta: etiquetaOculto(k), cuenta: clasificacion.suprimidos, trama: true, grupo: 'estado' });
  if (clasificacion.sinDato) entradas.push({ id: 'sin-dato', token: '--qx-mapa-sin-datos', etiqueta: 'Sin dato', cuenta: clasificacion.sinDato, trama: false, grupo: 'estado' });
  return entradas;
}

/** Título de la leyenda con la unidad de la métrica. */
export function tituloLeyenda(metrica: MetricaTerritorial): string {
  switch (metrica) {
    case 'reportes':
      return 'Reportes por territorio';
    case 'densidad':
      return 'Reportes por km²';
    case 'variacion':
      return 'Variación frente al periodo anterior';
    case 'aprobacion':
      return 'Aprobados sobre decididos';
    case 'descarte':
      return 'Descartados sobre recibidos';
  }
}

// ── Nombres, migas y profundizar ───────────────────────────────────────────────────────

export type NombresTerritorio = ReadonlyMap<string, string>;

/** Nombre del territorio; si no se conoce todavía, uno legible derivado del id (nunca el id crudo para Medellín). */
export function nombreTerritorio(id: string, nombres: NombresTerritorio): string {
  const conocido = nombres.get(id);
  if (conocido) return conocido;
  if (id === ID_CIUDAD_TERRITORIAL) return NOMBRE_CIUDAD_TERRITORIAL;
  return `Territorio ${id}`;
}

export interface Miga {
  readonly etiqueta: string;
  readonly nivel: NivelTerritorial;
  readonly padre: string | null;
  readonly actual: boolean;
}

/** Valle de Aburrá › Medellín › comuna (o «Todos los barrios»); la última es la vista actual. */
export function migasDePan(nivel: NivelTerritorial, padre: string | null, nombres: NombresTerritorio): Miga[] {
  const migas: Omit<Miga, 'actual'>[] = [{ etiqueta: NOMBRE_REGION, nivel: 1, padre: null }];
  if (nivel >= 2) migas.push({ etiqueta: nombreTerritorio(ID_CIUDAD_TERRITORIAL, nombres), nivel: 2, padre: null });
  if (nivel === 3) {
    const comuna = padre && nivelDeId(padre) === 2 ? padre : null;
    migas.push({ etiqueta: comuna ? nombreTerritorio(comuna, nombres) : 'Todos los barrios y veredas', nivel: 3, padre: comuna });
  }
  return migas.map((m, i) => ({ ...m, actual: i === migas.length - 1 }));
}

/** A dónde lleva «Ver comunas / barrios» de un territorio con hijos; `null` si no tiene. */
export function destinoProfundizar(id: string, tieneHijos: boolean): { readonly nivel: NivelTerritorial; readonly padre: string | null } | null {
  if (!tieneHijos) return null;
  const nivel = nivelDeId(id);
  if (nivel >= 3) return null;
  // Medellín es la única ciudad con comunas: su vista sin padre es la misma y deja la URL más limpia.
  return nivel === 1 ? { nivel: 2, padre: id === ID_CIUDAD_TERRITORIAL ? null : id } : { nivel: 3, padre: id };
}

/** Texto del botón para profundizar según el nivel del territorio. */
export function textoProfundizar(id: string): string {
  return nivelDeId(id) === 1 ? 'Ver comunas y corregimientos' : 'Ver barrios y veredas';
}

/** «las 23 comunas y corregimientos de Medellín», «los barrios y veredas de El Poblado». */
export function describirAlcance(nivel: NivelTerritorial, padre: string | null, nombres: NombresTerritorio): string {
  if (nivel === 1) return `los municipios del ${NOMBRE_REGION}`;
  const dentro = padre && nivelDeId(padre) === 2 ? nombreTerritorio(padre, nombres) : nombreTerritorio(ID_CIUDAD_TERRITORIAL, nombres);
  return `${nivel === 2 ? 'las comunas y corregimientos' : 'los barrios y veredas'} de ${dentro}`;
}

// ── Orígenes ───────────────────────────────────────────────────────────────────────────

export interface InsigniasOrigen {
  /** Algún origen seleccionado no es real: la insignia de origen va en mapa, KPIs, tabla, detalle y CSV. */
  readonly noReal: boolean;
  /** Más de un origen: «Mezcla de orígenes: no son métricas oficiales». */
  readonly mezcla: boolean;
  /** «Origen: Reales + Simulados»; `null` si solo son reales. */
  readonly texto: string | null;
}

export function insigniasOrigen(origenes: readonly OrigenTerritorial[]): InsigniasOrigen {
  const canonicos = origenesCanonicos(origenes);
  const noReal = canonicos.some((o) => o !== 'real');
  return { noReal, mezcla: canonicos.length > 1, texto: noReal ? `Origen: ${canonicos.map((o) => ETIQUETA_ORIGEN[o]).join(' + ')}` : null };
}

/** Cifra de un origen junto a su casilla: «17», «oculto» o nada si el origen no está seleccionado. */
export function textoCifraOrigen(cifra: Cifra | null): string | null {
  if (cifra === null) return null;
  return cifra.suprimido ? 'oculto' : formatoEntero(cifra.n);
}

// ── Cifras, KPIs, ranking ──────────────────────────────────────────────────────────────

/** «150» o «Oculto por privacidad»: lo suprimido nunca se escribe como 0. */
export function textoCifra(cifra: Cifra): string {
  return cifra.suprimido ? TEXTO_OCULTO : formatoEntero(cifra.n);
}

/** (actual − anterior) / anterior con las dos publicadas y anterior > 0; `null` en otro caso. */
export function variacionCifras(actual: Cifra, anterior: Cifra): number | null {
  if (actual.suprimido || anterior.suprimido || anterior.n === 0) return null;
  return (actual.n - anterior.n) / anterior.n;
}

export interface KpiTerritorial {
  readonly testid: string;
  readonly titulo: string;
  readonly valor: string;
  readonly detalle: string;
  /** Dirección del cambio frente al periodo anterior (solo el total); `null` si no se puede calcular. */
  readonly tendencia: 'sube' | 'baja' | 'igual' | null;
}

/**
 * Proporción del alcance que se llevan los tres territorios con más reportes publicados; `null` sin total publicado
 * mayor que 0 (con cifras ocultas el denominador no se puede reconstruir).
 */
export function concentracionTop3(respuesta: MapaTerritorialV1): number | null {
  const total = respuesta.meta.reportes_alcance;
  if (total.suprimido || total.n === 0) return null;
  const publicados = respuesta.territorios.flatMap((t) => (t.suprimido || t.n === null ? [] : [t.n])).sort((a, b) => b - a);
  return Math.min(1, publicados.slice(0, 3).reduce((suma, n) => suma + n, 0) / total.n);
}

function tendenciaDe(variacion: number | null): KpiTerritorial['tendencia'] {
  if (variacion === null) return null;
  if (Math.abs(variacion) <= BANDA_SIN_CAMBIO) return 'igual';
  return variacion > 0 ? 'sube' : 'baja';
}

/** Tarjetas del alcance: total con Δ, territorios con reportes, concentración, fuera del área y reparto por origen. */
export function kpisTerritoriales(respuesta: MapaTerritorialV1, nombreAlcance: string): KpiTerritorial[] {
  const { meta } = respuesta;
  const variacion = variacionCifras(meta.reportes_alcance, meta.reportes_alcance_anterior);
  let detalleTotal: string;
  if (variacion !== null) detalleTotal = `${formatearMetrica(variacion, 'variacion')} frente a los ${formatoEntero(meta.reportes_alcance_anterior.n ?? 0)} del periodo anterior`;
  else if (meta.reportes_alcance_anterior.suprimido) detalleTotal = 'Periodo anterior oculto por privacidad';
  else if (meta.reportes_alcance.suprimido) detalleTotal = 'Variación no disponible: el total está oculto';
  else detalleTotal = 'Sin reportes en el periodo anterior';

  const concentracion = concentracionTop3(respuesta);
  const fuera = meta.reportes_fuera;
  const filtrados = meta.reportes_filtrados;
  const proporcionFuera = !fuera.suprimido && !filtrados.suprimido && filtrados.n > 0 ? fuera.n / filtrados.n : null;
  const cifrasOrigen = meta.origenes.map((o) => `${ETIQUETA_ORIGEN[o]} ${textoCifraOrigen(meta.por_origen[o]) ?? TEXTO_OCULTO.toLowerCase()}`);
  const origenesOcultos = meta.origenes.every((o) => meta.por_origen[o]?.suprimido !== false);
  const totalOculto = meta.reportes_alcance.suprimido;
  const unidad = UNIDAD_NIVEL[meta.nivel as NivelTerritorial];

  return [
    { testid: 'kpi-total', titulo: `Reportes en ${nombreAlcance}`, valor: textoCifra(meta.reportes_alcance), detalle: detalleTotal, tendencia: tendenciaDe(variacion) },
    {
      testid: 'kpi-con-reportes',
      titulo: 'Territorios con reportes',
      valor: `${formatoEntero(meta.territorios_con_reportes)} de ${formatoEntero(meta.territorios_total)}`,
      detalle: meta.territorios_suprimidos
        ? `${formatoEntero(meta.territorios_suprimidos)} ${meta.territorios_suprimidos === 1 ? unidad[0] : unidad[1]} con la cifra oculta por privacidad`
        : 'Ninguno oculto por privacidad',
      tendencia: null,
    },
    {
      testid: 'kpi-concentracion',
      titulo: 'Concentración en los 3 primeros',
      valor: concentracion !== null ? formatoPorcentaje(concentracion) : totalOculto ? TEXTO_OCULTO : 'Sin reportes',
      detalle:
        concentracion !== null
          ? 'de los reportes del alcance caen en 3 territorios'
          : totalOculto
            ? 'El total del alcance está oculto: la concentración no se calcula'
            : 'No hay reportes en el alcance',
      tendencia: null,
    },
    {
      testid: 'kpi-fuera',
      titulo: 'Fuera del área mapeada',
      valor: textoCifra(fuera),
      detalle:
        proporcionFuera !== null
          ? `${formatearNumero(proporcionFuera * 100, 1)} % de los ${formatoEntero(filtrados.n ?? 0)} reportes filtrados de la ciudad`
          : fuera.suprimido
            ? 'Oculto para no revelar un territorio con pocos reportes'
            : filtrados.suprimido
              ? 'Sin porcentaje: el total de la ciudad está oculto'
            : 'Reportes de la ciudad sin territorio que los cubra',
      tendencia: null,
    },
    {
      testid: 'kpi-origenes',
      titulo: 'Por origen',
      valor: origenesOcultos ? TEXTO_OCULTO : cifrasOrigen.join(' · '),
      detalle: origenesOcultos ? 'El reparto por origen del alcance está oculto' : 'Reparto del total del alcance entre los orígenes marcados',
      tendencia: null,
    },
  ];
}

export interface FilaRanking {
  readonly id: string;
  readonly posicion: number;
  readonly nombre: string;
  readonly valor: number;
  readonly texto: string;
  /** Largo de la barra (0..1 del mayor); `null` en la variación, que tiene signo. */
  readonly barra: number | null;
}

/**
 * Los `limite` territorios con mayor valor publicado de la métrica, solo los que tienen un valor mayor que 0 (en la
 * variación, los que subieron): si hay menos, la lista es más corta. Empate por nombre. Nunca lo oculto ni un 0.
 */
export function rankingTerritorios(clasificacion: Clasificacion, nombres: NombresTerritorio, limite = 10): FilaRanking[] {
  const filas = [...clasificacion.asignaciones].flatMap(([id, a]) => (a.tipo === 'clase' && a.valor > 0 ? [{ id, valor: a.valor, nombre: nombreTerritorio(id, nombres) }] : []));
  filas.sort((a, b) => b.valor - a.valor || a.nombre.localeCompare(b.nombre, 'es'));
  const top = filas.slice(0, limite);
  // Ordenados de mayor a menor y todos > 0: el primero es el máximo de las barras.
  const maximo = top[0]?.valor ?? 1;
  return top.map((f, i) => ({
    ...f,
    posicion: i + 1,
    texto: formatearMetrica(f.valor, clasificacion.metrica),
    barra: clasificacion.metrica === 'variacion' ? null : f.valor / maximo,
  }));
}

/** Estado vacío honesto del ranking: por qué no hay ningún territorio que listar con esta métrica. */
export function textoRankingVacio(metrica: MetricaTerritorial): string {
  switch (metrica) {
    case 'reportes':
    case 'densidad':
      return 'Ningún territorio tiene reportes publicados con estos filtros: los demás tienen 0 o la cifra oculta por privacidad.';
    case 'variacion':
      return 'Ningún territorio con cifras publicadas subió frente al periodo anterior.';
    case 'aprobacion':
      return 'Ningún territorio tiene una tasa de aprobación publicada mayor que 0 %.';
    case 'descarte':
      return 'Ningún territorio tiene una tasa de descarte publicada mayor que 0 %.';
  }
}

// ── Detalle ────────────────────────────────────────────────────────────────────────────

/**
 * El detalle y el agregado responden al mismo corte (periodo, orígenes y filtros): solo entonces tiene sentido «X % del
 * alcance». Mientras llega el detalle nuevo tras un cambio de filtros, el viejo no se compara con el total nuevo.
 */
export function mismoCorte(detalle: DetalleTerritorialV1['meta'], mapa: MapaTerritorialV1['meta']): boolean {
  return (
    detalle.desde === mapa.desde &&
    detalle.hasta === mapa.hasta &&
    detalle.k_minimo === mapa.k_minimo &&
    JSON.stringify(detalle.origenes) === JSON.stringify(mapa.origenes) &&
    JSON.stringify(detalle.filtros) === JSON.stringify(mapa.filtros)
  );
}

/**
 * Cociente de localización: (n_c / n) / (ciudad_c / ciudad_n) solo con las cuatro cifras publicadas y denominadores > 0.
 * Un código ausente en el territorio (n_c = 0) no lleva cociente: «×0,0» no dice nada que la cifra no diga ya.
 */
export function cocienteLocalizacion(nCodigo: Cifra, n: number, ciudadCodigo: Cifra, ciudadN: Cifra): number | null {
  if (nCodigo.suprimido || ciudadCodigo.suprimido || ciudadN.suprimido || nCodigo.n <= 0 || n <= 0 || ciudadCodigo.n <= 0 || ciudadN.n <= 0) return null;
  return nCodigo.n / n / (ciudadCodigo.n / ciudadN.n);
}

/** «×1,8 vs ciudad». */
export function textoLq(lq: number): string {
  return `×${formatearNumero(lq, 1)} vs ciudad`;
}

export interface FilaParticion {
  readonly clave: string;
  readonly etiqueta: string;
  readonly n: number | null;
  readonly suprimido: boolean;
  /** «12», «Oculto por privacidad». */
  readonly texto: string;
  /** Proporción sobre el total del territorio (0..1) con la cifra publicada; `null` si está oculta. */
  readonly proporcion: number | null;
  readonly lq: number | null;
  readonly textoLq: string | null;
}

const cifraDe = (fila: { readonly n: number | null; readonly suprimido: boolean }): Cifra =>
  fila.suprimido || fila.n === null ? { n: null, suprimido: true } : { n: fila.n, suprimido: false };

function filaParticion(clave: string, etiqueta: string, fila: { readonly n: number | null; readonly suprimido: boolean }, total: number, lq: number | null = null): FilaParticion {
  const cifra = cifraDe(fila);
  return {
    clave,
    etiqueta,
    n: cifra.n,
    suprimido: cifra.suprimido,
    texto: textoCifra(cifra),
    proporcion: cifra.suprimido || total <= 0 ? null : cifra.n / total,
    lq,
    textoLq: lq === null ? null : textoLq(lq),
  };
}

/** Composición por infracción con su cociente de localización frente a la ciudad. */
export function filasComposicion(detalle: DetallePublicado): FilaParticion[] {
  return detalle.por_codigo.map((fila, i) => {
    const ciudad: FilaCodigo = detalle.ciudad_por_codigo[i]!;
    const lq = cocienteLocalizacion(cifraDe(fila), detalle.n, cifraDe(ciudad), detalle.ciudad_n);
    return filaParticion(fila.clave, ETIQUETA_CODIGO[fila.clave], fila, detalle.n, lq);
  });
}

export function filasEstados(detalle: DetallePublicado): FilaParticion[] {
  return detalle.por_estado.map((fila) => filaParticion(fila.clave, presentarEstado(fila.clave).etiqueta, fila, detalle.n));
}

export function filasVehiculos(detalle: DetallePublicado): FilaParticion[] {
  return detalle.por_tipo_vehiculo.map((fila) => filaParticion(fila.clave, ETIQUETA_VEHICULO[fila.clave], fila, detalle.n));
}

export function filasOrigenDetalle(detalle: DetallePublicado): FilaParticion[] {
  return detalle.meta.origenes.map((o) => filaParticion(o, ETIQUETA_ORIGEN[o], detalle.por_origen[o]!, detalle.n));
}

export interface CeldaRejilla {
  readonly texto: string;
  readonly suprimido: boolean;
  /** 0..1 respecto a la celda publicada mayor (para el sombreado); 0 si está oculta o es 0. */
  readonly intensidad: number;
  /** «Martes de 06 a 12 h: 5 reportes» para el lector de pantalla. */
  readonly descripcion: string;
}

export interface RejillaDiaFranja {
  readonly dias: readonly string[];
  readonly franjas: readonly string[];
  /** 7 filas (lunes a domingo) × 4 franjas. */
  readonly filas: readonly (readonly CeldaRejilla[])[];
}

/** Rejilla día × franja (hora de recepción del servidor en Bogotá) en el orden de la base. */
export function rejillaDiaFranja(detalle: DetallePublicado): RejillaDiaFranja {
  const maximo = Math.max(0, ...detalle.por_dia_franja.map((c) => (c.suprimido ? 0 : (c.n ?? 0))));
  const filas = ETIQUETA_DIA.map((dia, d) =>
    ETIQUETA_FRANJA.map((franja, f) => {
      const celda = detalle.por_dia_franja[d * 4 + f]!;
      const cifra = cifraDe(celda);
      const texto = cifra.suprimido ? 'Oculto' : formatoEntero(cifra.n);
      return {
        texto,
        suprimido: cifra.suprimido,
        intensidad: cifra.suprimido || maximo === 0 ? 0 : cifra.n / maximo,
        descripcion: `${dia} de ${franja.replace(' h', '')} h: ${cifra.suprimido ? TEXTO_OCULTO.toLowerCase() : textoValorMetrica(cifra.n, 'reportes')}`,
      };
    }),
  );
  return { dias: ETIQUETA_DIA_CORTA, franjas: ETIQUETA_FRANJA, filas };
}

/** «18,4 h» o, con menos de k decididos, `null`. */
export function textoMediana(horas: number | null): string | null {
  if (horas === null) return null;
  return horas >= 48 ? `${formatearNumero(horas / 24, 1)} días` : `${formatearNumero(horas, 1)} h`;
}

const diaCorto = new Intl.DateTimeFormat('es-CO', { timeZone: 'UTC', day: 'numeric', month: 'short' });

/** «14 sept.» de un día `AAAA-MM-DD` (sin conversión de zona: ya es día de Bogotá). */
export function formatearDiaCorto(dia: string): string {
  return esFechaIso(dia) ? diaCorto.format(new Date(`${dia}T00:00:00Z`)).replace(' de ', ' ') : dia;
}

/** Barras por semana (lunes ISO) con lo oculto como hueco; el tooltip lo nombra. */
export interface ColoresSerie {
  readonly barra: string;
  readonly eje: string;
  readonly texto: string;
  /** Relleno y trama de lo oculto por privacidad (los del mapa). */
  readonly oculto: string;
  readonly trama: string;
}

/**
 * Barras por semana (lunes ISO). Una semana oculta no es un hueco (que se leería como 0): lleva una columna a toda
 * altura con la trama de lo oculto y el rótulo «Oculto», en una serie aparte que se superpone a la de reportes.
 */
export function opcionSerieSemanal(detalle: DetallePublicado, colores: ColoresSerie): EChartsCoreOption {
  const semanas = detalle.serie_semanal;
  const alto = Math.max(1, ...semanas.map((s) => (s.suprimido ? 0 : (s.n ?? 0))));
  return {
    legend: { show: false },
    // Sin trama automática: en esta pantalla la trama significa «oculto por privacidad» y solo la lleva esa serie.
    aria: { enabled: true, decal: { show: false } },
    grid: { left: 8, right: 8, top: 16, bottom: 8, containLabel: true },
    tooltip: {
      trigger: 'axis',
      axisPointer: { type: 'shadow' },
      formatter: (parametros: unknown) => {
        const lista = Array.isArray(parametros) ? parametros : [parametros];
        const indice = (lista[0] as { dataIndex?: number } | undefined)?.dataIndex ?? -1;
        const semana = semanas[indice];
        if (!semana) return '';
        const cifra = cifraDe(semana);
        return `<strong>${cifra.suprimido ? TEXTO_OCULTO : textoValorMetrica(cifra.n, 'reportes')}</strong><br>Semana del ${formatearDiaCorto(semana.semana)}`;
      },
    },
    xAxis: {
      type: 'category',
      data: semanas.map((s) => formatearDiaCorto(s.semana)),
      axisLine: { lineStyle: { color: colores.eje } },
      axisTick: { show: false },
      axisLabel: { color: colores.texto, hideOverlap: true },
    },
    yAxis: { type: 'value', minInterval: 1, splitLine: { lineStyle: { color: colores.eje } }, axisLabel: { color: colores.texto } },
    series: [
      {
        type: 'bar',
        name: 'Reportes por semana',
        barMaxWidth: 24,
        itemStyle: { color: colores.barra, borderRadius: [4, 4, 0, 0] },
        data: semanas.map((s) => (s.suprimido ? null : s.n)),
      },
      {
        type: 'bar',
        name: TEXTO_OCULTO,
        barMaxWidth: 24,
        barGap: '-100%',
        itemStyle: {
          color: colores.oculto,
          borderRadius: [4, 4, 0, 0],
          decal: { symbol: 'rect', symbolSize: 1, color: colores.trama, dashArrayX: [1, 0], dashArrayY: [2, 4], rotation: -Math.PI / 4 },
        },
        label: { show: true, position: 'insideBottom', formatter: 'Oculto', color: colores.texto, fontSize: 10 },
        data: semanas.map((s) => (s.suprimido ? alto : null)),
      },
    ],
  };
}

export const COLUMNAS_SERIE: readonly ColumnaTabla[] = [
  { clave: 'semana', etiqueta: 'Semana (lunes)' },
  { clave: 'n', etiqueta: 'Reportes', formato: 'entero' },
];

export function filasSerieSemanal(detalle: DetallePublicado): FilaTabla[] {
  return detalle.serie_semanal.map((s) => ({ semana: formatearDiaCorto(s.semana), n: s.suprimido ? TEXTO_OCULTO : s.n }));
}

// ── Paleta y opciones del mapa ─────────────────────────────────────────────────────────

export interface PaletaMapa {
  readonly colores: Readonly<Record<TokenMapa, string>>;
  readonly texto: string;
  readonly fondo: string;
}

/** Lee los 19 tokens `--qx-mapa-*` (y texto y fondo) del estilo calculado de `<html>`; sin colores propios. */
export function leerPaletaMapa(estilo: EstiloTokens): PaletaMapa {
  const leer = (token: string) => estilo.getPropertyValue(token).trim();
  return {
    colores: Object.fromEntries(TOKENS_MAPA.map((t) => [t, leer(t)])) as Record<TokenMapa, string>,
    texto: leer('--qx-text'),
    fondo: leer('--qx-bg'),
  };
}

/** Lo que se registra en ECharts: `name` = id del territorio y `cp` = punto de la etiqueta; nada más. */
export interface GeoJsonTerritorial {
  readonly type: 'FeatureCollection';
  readonly features: readonly {
    readonly type: 'Feature';
    readonly properties: { readonly name: string; readonly cp: readonly number[] };
    readonly geometry: { readonly type: 'MultiPolygon'; readonly coordinates: number[][][][] };
  }[];
}

export function geoJsonRegistrable(geo: TerritoriosGeojsonV1): GeoJsonTerritorial {
  return {
    type: 'FeatureCollection',
    features: geo.features.map((f) => ({
      type: 'Feature',
      properties: { name: f.id, cp: [...f.properties.cp] },
      geometry: { type: 'MultiPolygon', coordinates: f.geometry.coordinates },
    })),
  };
}

/** Clave estable del mapa registrado: ECharts lo guarda por nombre y cada alcance tiene su geometría. */
export function nombreRegistro(geo: TerritoriosGeojsonV1): string {
  return `territorios:${geo.meta.ciudad_id}:${geo.meta.nivel}:${geo.meta.padre_id ?? '*'}`;
}

/** Latitud del centro de la caja de todas las geometrías: fija `aspectScale` para no deformar el mapa. */
export function latitudMedia(geo: TerritoriosGeojsonV1): number {
  let minima = Number.POSITIVE_INFINITY;
  let maxima = Number.NEGATIVE_INFINITY;
  for (const f of geo.features) {
    for (const poligono of f.geometry.coordinates) {
      for (const anillo of poligono) {
        for (const [, latitud] of anillo) {
          minima = Math.min(minima, latitud!);
          maxima = Math.max(maxima, latitud!);
        }
      }
    }
  }
  return Number.isFinite(minima) ? (minima + maxima) / 2 : 0;
}

const ENTIDADES: Readonly<Record<string, string>> = { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' };

/** Texto seguro dentro del HTML del tooltip (los nombres vienen de un conjunto externo). */
export function escaparHtml(texto: string): string {
  return texto.replace(/[&<>"']/g, (c) => ENTIDADES[c]!);
}

const ETIQUETA_TIPO: Readonly<Record<string, string>> = {
  municipio: 'Municipio',
  comuna: 'Comuna',
  corregimiento: 'Corregimiento',
  barrio: 'Barrio',
  vereda: 'Vereda',
  area_institucional: 'Área institucional',
  area_especial: 'Área especial',
};

export function etiquetaTipo(tipo: string): string {
  return ETIQUETA_TIPO[tipo] ?? tipo;
}

/** Datos de una región en la serie: nombre, textos ya formateados y estilos por estado; nada de un reporte. */
export interface ItemMapa {
  readonly name: string;
  readonly value: number | null;
  readonly nombre: string;
  readonly tipo: string;
  readonly valorTexto: string;
  readonly nota: string;
}

/** Tooltip de una región: el valor manda, el nombre y el tipo acompañan. */
export function formatearTooltipTerritorio(parametros: unknown): string {
  const dato = (parametros as { data?: Partial<ItemMapa> } | null)?.data;
  if (!dato || typeof dato.nombre !== 'string') return '';
  const nota = dato.nota ? `<br><span>${escaparHtml(dato.nota)}</span>` : '';
  return `<strong>${escaparHtml(dato.valorTexto ?? '')}</strong><br>${escaparHtml(dato.nombre)} · ${escaparHtml(dato.tipo ?? '')}${nota}`;
}

export interface EntradaOpcionMapa {
  readonly nombreMapa: string;
  readonly geo: TerritoriosGeojsonV1;
  readonly respuesta: MapaTerritorialV1;
  readonly clasificacion: Clasificacion;
  readonly paleta: PaletaMapa;
  /** Lado del cuadrado donde se encaja el mapa, en píxeles (para estimar los rótulos que caben). */
  readonly ladoPx?: number;
}

/**
 * Rótulos directos selectivos: solo los territorios con los mayores valores publicados (> 0: el ranking) llevan su nombre
 * sobre el mapa; un territorio sin reportes nunca se rotula. Los demás lo muestran al pasar el puntero o al
 * seleccionarlos (y siempre en el tooltip y la tabla).
 */
export const ETIQUETAS_DESTACADAS = 5;

/** Nombre corto para el rótulo: sin «Corregimiento de» y cortado a 22 caracteres. */
export function etiquetaCorta(nombre: string): string {
  const corto = nombre.replace(/^Corregimiento de /i, '');
  return corto.length > 22 ? `${corto.slice(0, 21)}…` : corto;
}

/** Lado en píxeles del cuadrado donde ECharts encaja el mapa (`layoutSize` sobre el menor lado del lienzo). */
export const LADO_MAPA_POR_DEFECTO = 520;
/** Caja aproximada de un rótulo de 11 px en negrita con su halo: ancho por carácter, relleno y alto. */
const ANCHO_CARACTER_PX = 6.6;
const RELLENO_ROTULO_PX = 8;
const ALTO_ROTULO_PX = 16;

interface Candidato {
  readonly id: string;
  readonly texto: string;
  readonly cp: readonly number[];
}

/**
 * Rótulos que caben sin tocarse con el encuadre inicial: se prueban en orden de valor (el primero siempre entra) y se
 * descarta el que choca con uno ya puesto. Las cajas se estiman proyectando `cp` como lo hace ECharts (longitud escalada
 * por `aspectScale`, el mapa encajado en `ladoPx`). Los descartados muestran su nombre al pasar el puntero o al
 * seleccionarlos; al acercar el mapa los puestos se separan y nunca se solapan.
 */
export function rotulosSinSolape(candidatos: readonly Candidato[], geo: TerritoriosGeojsonV1, ladoPx = LADO_MAPA_POR_DEFECTO): Set<string> {
  let lonMin = Number.POSITIVE_INFINITY;
  let lonMax = Number.NEGATIVE_INFINITY;
  let latMin = Number.POSITIVE_INFINITY;
  let latMax = Number.NEGATIVE_INFINITY;
  for (const f of geo.features) {
    for (const poligono of f.geometry.coordinates) {
      for (const anillo of poligono) {
        for (const [lon, lat] of anillo) {
          lonMin = Math.min(lonMin, lon!);
          lonMax = Math.max(lonMax, lon!);
          latMin = Math.min(latMin, lat!);
          latMax = Math.max(latMax, lat!);
        }
      }
    }
  }
  const aspecto = Math.cos((((latMin + latMax) / 2) * Math.PI) / 180);
  const escala = ladoPx / Math.max((lonMax - lonMin) * aspecto, latMax - latMin, 1e-9);
  const puestas: { x0: number; x1: number; y0: number; y1: number }[] = [];
  const elegidos = new Set<string>();
  for (const c of candidatos) {
    const x = (c.cp[0]! - lonMin) * aspecto * escala;
    const y = (latMax - c.cp[1]!) * escala;
    const medioAncho = (c.texto.length * ANCHO_CARACTER_PX + RELLENO_ROTULO_PX) / 2;
    const caja = { x0: x - medioAncho, x1: x + medioAncho, y0: y - ALTO_ROTULO_PX / 2, y1: y + ALTO_ROTULO_PX / 2 };
    if (puestas.some((p) => caja.x0 < p.x1 && caja.x1 > p.x0 && caja.y0 < p.y1 && caja.y1 > p.y0)) continue;
    puestas.push(caja);
    elegidos.add(c.id);
  }
  return elegidos;
}

/**
 * Serie `map` sobre el GeoJSON registrado: color por clase, trama diagonal en lo oculto, hueco de superficie entre
 * territorios, zoom y arrastre (`roam`), selección única con anillo doble (núcleo + halo) y rótulos con tinta de texto y
 * halo del fondo solo en los destacados. Sin símbolos de leyenda sobre las regiones; el `decal` automático de `aria` se
 * apaga: solo lo oculto lleva trama.
 */
export function opcionMapaTerritorial({ nombreMapa, geo, respuesta, clasificacion, paleta, ladoPx }: EntradaOpcionMapa): EChartsCoreOption {
  const { colores } = paleta;
  const k = respuesta.meta.k_minimo;
  const tipos = new Map(geo.features.map((f) => [f.id, f.properties] as const));
  const colorDe = new Map(clasificacion.clases.map((c) => [c.id, colores[c.token]] as const));
  const nombres = new Map(geo.features.map((f) => [f.id, f.properties.nombre] as const));
  const candidatos = rankingTerritorios(clasificacion, nombres, ETIQUETAS_DESTACADAS).flatMap((f) => {
    const propiedades = tipos.get(f.id);
    return propiedades ? [{ id: f.id, texto: etiquetaCorta(propiedades.nombre), cp: propiedades.cp }] : [];
  });
  const destacados = rotulosSinSolape(candidatos, geo, ladoPx);
  const trama = {
    symbol: 'rect',
    symbolSize: 1,
    color: colores['--qx-mapa-suprimido-trama'],
    dashArrayX: [1, 0],
    dashArrayY: [2, 4],
    rotation: -Math.PI / 4,
  };

  const data = respuesta.territorios.map((fila) => {
    const propiedades = tipos.get(fila.id);
    const asignacion = clasificacion.asignaciones.get(fila.id)!;
    let area: string;
    let valorTexto: string;
    let nota = '';
    let value: number | null = null;
    if (asignacion.tipo === 'clase') {
      area = colorDe.get(asignacion.clase)!;
      value = asignacion.valor;
      valorTexto = textoValorMetrica(asignacion.valor, clasificacion.metrica);
    } else if (asignacion.tipo === 'cero') {
      // 0 publicado: neutro fuera de la rampa, para que el calor resalte donde sí hay reportes.
      area = colores['--qx-mapa-cero'];
      value = 0;
      valorTexto = TEXTO_SIN_REPORTES;
      nota = '0 reportes publicados en el periodo';
    } else if (asignacion.tipo === 'suprimido') {
      area = colores['--qx-mapa-suprimido'];
      valorTexto = etiquetaOculto(k);
      nota = `Menos de ${formatearNumero(k, 0)} reportes, o una cifra protegida para no revelar otra`;
    } else {
      area = colores['--qx-mapa-sin-datos'];
      valorTexto = 'Sin dato';
      nota = asignacion.motivo;
    }
    const nombre = propiedades?.nombre ?? fila.id;
    return {
      name: fila.id,
      value,
      nombre,
      tipo: etiquetaTipo(propiedades?.tipo ?? ''),
      valorTexto,
      nota,
      itemStyle: { areaColor: area, ...(asignacion.tipo === 'suprimido' ? { decal: trama } : {}) },
      emphasis: { itemStyle: { areaColor: area } },
      select: { itemStyle: { areaColor: area } },
      label: { show: destacados.has(fila.id), formatter: etiquetaCorta(nombre) },
    };
  });

  return {
    legend: { show: false },
    aria: { enabled: true, decal: { show: false } },
    tooltip: { trigger: 'item', confine: true, formatter: formatearTooltipTerritorio },
    series: [
      {
        type: 'map',
        name: 'Territorios',
        map: nombreMapa,
        nameProperty: 'name',
        aspectScale: Math.cos((latitudMedia(geo) * Math.PI) / 180),
        roam: true,
        scaleLimit: { min: 1, max: 12 },
        selectedMode: 'single',
        showLegendSymbol: false,
        layoutCenter: ['50%', '50%'],
        layoutSize: '96%',
        itemStyle: { areaColor: colores['--qx-mapa-sin-datos'], borderColor: colores['--qx-mapa-borde'], borderWidth: 1 },
        label: {
          show: false,
          color: paleta.texto,
          fontSize: 11,
          fontWeight: 'bold',
          textBorderColor: paleta.fondo,
          textBorderWidth: 3,
        },
        labelLayout: { hideOverlap: true },
        emphasis: {
          label: { show: true, color: paleta.texto, textBorderColor: paleta.fondo, textBorderWidth: 3 },
          itemStyle: { borderColor: colores['--qx-mapa-borde-seleccion'], borderWidth: 2 },
        },
        select: {
          label: { show: true, color: paleta.texto, textBorderColor: paleta.fondo, textBorderWidth: 3 },
          itemStyle: {
            borderColor: colores['--qx-mapa-borde-seleccion'],
            borderWidth: 3,
            shadowColor: colores['--qx-mapa-resalte'],
            shadowBlur: 8,
          },
        },
        data,
      },
    ],
  };
}

/** Resumen del mapa en texto (el `aria-label` de la figura). */
export function resumenMapaTerritorial(respuesta: MapaTerritorialV1, clasificacion: Clasificacion, nombres: NombresTerritorio, alcance: string): string {
  const { meta } = respuesta;
  const [primero] = rankingTerritorios(clasificacion, nombres, 1);
  const mayor = primero ? ` Mayor valor: ${primero.nombre}, ${textoValorMetrica(primero.valor, clasificacion.metrica)}.` : '';
  const sinReportes = clasificacion.ceros ? ` ${formatoEntero(clasificacion.ceros)} sin reportes.` : '';
  const ocultos = clasificacion.suprimidos ? ` ${formatoEntero(clasificacion.suprimidos)} con la cifra oculta por privacidad.` : '';
  return (
    `Mapa de ${alcance} coloreado por ${ETIQUETA_METRICA[clasificacion.metrica].toLowerCase()}, del ${meta.desde} al ${meta.hasta}, ` +
    `con orígenes ${meta.origenes.map((o) => ETIQUETA_ORIGEN[o].toLowerCase()).join(', ')}: ${formatoEntero(meta.territorios_total)} territorios.${sinReportes}${ocultos}${mayor}`
  );
}

// ── Tabla y CSV ─────────────────────────────────────────────────────────────────────────

export const COLUMNAS_TERRITORIOS: readonly ColumnaTabla[] = [
  { clave: 'territorio', etiqueta: 'Territorio' },
  { clave: 'reportes', etiqueta: 'Reportes', formato: 'entero' },
  { clave: 'anterior', etiqueta: 'Periodo anterior', formato: 'entero' },
  { clave: 'variacion', etiqueta: 'Variación' },
  { clave: 'densidad', etiqueta: 'Por km²' },
  { clave: 'aprobacion', etiqueta: 'Aprobación', formato: 'porcentaje' },
  { clave: 'descarte', etiqueta: 'Descarte', formato: 'porcentaje' },
  { clave: 'codigo', etiqueta: 'Código principal' },
];

/** Una fila por territorio, de más a menos reportes publicados; lo oculto dice «Oculto por privacidad», nunca 0. */
export function filasTablaTerritorios(respuesta: MapaTerritorialV1, nombres: NombresTerritorio): FilaTabla[] {
  const orden = [...respuesta.territorios].sort(
    (a, b) => (b.n ?? -1) - (a.n ?? -1) || nombreTerritorio(a.id, nombres).localeCompare(nombreTerritorio(b.id, nombres), 'es'),
  );
  return orden.map((t) => ({
    territorio: nombreTerritorio(t.id, nombres),
    reportes: t.suprimido ? TEXTO_OCULTO : t.n,
    anterior: t.suprimido_anterior ? TEXTO_OCULTO : t.n_anterior,
    variacion: t.suprimido || t.variacion === null ? null : formatearMetrica(t.variacion, 'variacion'),
    densidad: t.suprimido || t.densidad_km2 === null ? null : formatoDensidad(t.densidad_km2),
    aprobacion: t.suprimido ? null : t.tasa_aprobacion,
    descarte: t.suprimido ? null : t.tasa_descarte,
    codigo: t.suprimido || t.codigo_principal === null ? null : `${t.codigo_principal} (${formatoPorcentaje(t.participacion_principal ?? 0)})`,
  }));
}

/** Texto legal de cada licencia Creative Commons que puede traer el conjunto (versión en español). */
export const URL_LICENCIA: Readonly<Record<string, string>> = {
  'CC BY-SA 4.0': 'https://creativecommons.org/licenses/by-sa/4.0/deed.es',
  'CC BY 4.0': 'https://creativecommons.org/licenses/by/4.0/deed.es',
};

/** Qué se cambió de los datos originales (CC BY y BY-SA exigen indicarlo): va al pie del mapa y en el CSV. */
export const NOTA_MODIFICACIONES =
  'Modificaciones: geometrías simplificadas (10 m en Medellín, 20 m en los municipios vecinos), comunas y Medellín disueltos desde sus barrios y veredas, y municipios vecinos recortados donde se solapan con Medellín; no son límites jurídicos.';

export interface MetadatosCsv {
  readonly alcance: string;
  readonly fuentes: readonly Fuente[];
  readonly licenciaConjunto: string;
  readonly generadoEn: Date;
}

/** Celda CSV (RFC 4180) a salvo de fórmulas: `=`, `+`, `-`, `@` al inicio de un texto se neutralizan. */
export function celdaCsv(valor: string | number | null): string {
  if (valor === null) return '';
  if (typeof valor === 'number') return String(valor);
  const seguro = /^[=+\-@\t\r]/.test(valor) ? `'${valor}` : valor;
  return /[",\n\r]/.test(seguro) ? `"${seguro.replace(/"/g, '""')}"` : seguro;
}

const cifraCsv = (n: number | null, suprimido: boolean): string | number | null => (suprimido ? TEXTO_OCULTO_CSV : n);

/**
 * CSV con solo agregados publicados: cabecera de metadatos (periodo, orígenes con la insignia y el aviso de mezcla si
 * aplican, filtros, k, fuentes con su licencia y la del conjunto derivado) y una fila por territorio. Lo oculto sale
 * como «oculto por privacidad»; una derivada nula, vacía. BOM UTF-8 para que las hojas de cálculo lean las tildes.
 */
export function construirCsv(respuesta: MapaTerritorialV1, nombres: NombresTerritorio, metadatos: MetadatosCsv): string {
  const { meta } = respuesta;
  const insignias = insigniasOrigen(meta.origenes);
  const lista = (valores: readonly string[] | null) => (valores?.length ? valores.join(' | ') : 'todos');
  const comentarios = [
    'Mapa territorial QTPillo: reportes agregados por territorio',
    `Alcance: ${metadatos.alcance}`,
    `Periodo: ${meta.desde} a ${meta.hasta} (anterior: ${meta.anterior_desde} a ${meta.anterior_hasta}), días de America/Bogota por hora de recepción`,
    `Orígenes: ${meta.origenes.map((o) => ETIQUETA_ORIGEN[o]).join(', ')}`,
    ...(insignias.texto ? [`Insignia: ${insignias.texto}`] : []),
    ...(insignias.mezcla ? [`AVISO: ${AVISO_MEZCLA}`] : []),
    `Filtros: estados ${lista(meta.filtros.estados)}; códigos ${lista(meta.filtros.codigos)}; vehículos ${lista(meta.filtros.tipos_vehiculo)}`,
    `Privacidad: k = ${meta.k_minimo}; toda cifra entre 1 y ${meta.k_minimo - 1}, y la que la revelaría, sale como «${TEXTO_OCULTO_CSV}»`,
    ...metadatos.fuentes.map((f) => `Fuente: ${f.atribucion} · ${f.conjunto}. Licencia ${f.licencia}${URL_LICENCIA[f.licencia] ? ` (${URL_LICENCIA[f.licencia]})` : ''}. ${f.url} (consultado el ${f.consultado_en})`),
    NOTA_MODIFICACIONES,
    `Licencia del conjunto derivado: ${metadatos.licenciaConjunto}${URL_LICENCIA[metadatos.licenciaConjunto] ? ` (${URL_LICENCIA[metadatos.licenciaConjunto]})` : ''}`,
    `Generado: ${metadatos.generadoEn.toISOString()}`,
  ].map((linea) => `# ${linea.replace(/[\r\n]+/g, ' ')}`);
  const cabecera = ['id', 'territorio', 'reportes', 'reportes_periodo_anterior', 'variacion', 'densidad_km2', 'tasa_aprobacion', 'tasa_descarte', 'codigo_principal', 'participacion_principal', 'origenes'];
  const origenes = meta.origenes.join('+');
  const filas = respuesta.territorios.map((t) =>
    [
      t.id,
      nombreTerritorio(t.id, nombres),
      cifraCsv(t.n, t.suprimido),
      cifraCsv(t.n_anterior, t.suprimido_anterior),
      t.suprimido ? null : t.variacion,
      t.suprimido ? null : t.densidad_km2,
      t.suprimido ? null : t.tasa_aprobacion,
      t.suprimido ? null : t.tasa_descarte,
      t.suprimido ? null : t.codigo_principal,
      t.suprimido ? null : t.participacion_principal,
      origenes,
    ]
      .map(celdaCsv)
      .join(','),
  );
  return `\uFEFF${[...comentarios, cabecera.join(','), ...filas].join('\r\n')}\r\n`;
}

/** `mapa-territorial_05001_n2_2026-08-29_2026-09-27.csv`. */
export function nombreArchivoCsv(respuesta: MapaTerritorialV1): string {
  const { meta } = respuesta;
  const padre = meta.padre_id ? `_${meta.padre_id}` : '';
  return `mapa-territorial_${meta.ciudad_id}_n${meta.nivel}${padre}_${meta.desde}_${meta.hasta}.csv`;
}

// ── Errores ────────────────────────────────────────────────────────────────────────────

/**
 * Traduce el error de la base, la red o la forma a un mensaje humano con código `MAPT-*` (nunca el texto crudo):
 * MAPT-AUT (42501), MAPT-FILTRO (22023), MAPT-NOEX (P0002), MAPT-FORMA (esquema o privacidad) y MAPT-RED (lo demás).
 */
export function traducirErrorTerritorial(error: unknown): ErrorHumano {
  const e = (error ?? {}) as { message?: unknown; code?: unknown; details?: unknown };
  const texto = `${typeof e.message === 'string' ? e.message : ''} ${typeof e.details === 'string' ? e.details : ''}`;
  const codigo = typeof e.code === 'string' ? e.code : '';
  if (codigo === 'MAPT-FORMA' || /forma_inesperada/.test(texto)) {
    return { codigo: 'MAPT-FORMA', mensaje: 'La respuesta del servidor no tiene la forma esperada y no se dibuja nada por seguridad.' };
  }
  if (codigo === '42501' || /mapa_territorial_no_autorizado/.test(texto)) {
    return { codigo: 'MAPT-AUT', mensaje: 'Tu cuenta no tiene rol de validación para consultar el mapa territorial.' };
  }
  if (codigo === '22023') {
    if (/rango_fechas_invalido/.test(texto)) {
      return { codigo: 'MAPT-FILTRO', mensaje: `El rango de fechas no es válido: la fecha inicial va antes de la final y como máximo ${MAXIMO_DIAS_RANGO} días.` };
    }
    if (/origen_invalido/.test(texto)) return { codigo: 'MAPT-FILTRO', mensaje: 'Marca al menos un origen de los datos, sin repetirlo.' };
    if (/codigo_invalido/.test(texto)) return { codigo: 'MAPT-FILTRO', mensaje: 'Hay un código de infracción con forma inválida.' };
    if (/estado_invalido/.test(texto)) return { codigo: 'MAPT-FILTRO', mensaje: 'Hay un estado fuera del catálogo.' };
    if (/tipo_vehiculo_invalido/.test(texto)) return { codigo: 'MAPT-FILTRO', mensaje: 'Hay un tipo de vehículo fuera del catálogo.' };
    if (/nivel_invalido|padre_no_corresponde/.test(texto)) {
      return { codigo: 'MAPT-FILTRO', mensaje: 'El nivel o el territorio elegidos no corresponden. Vuelve a la vista de la ciudad.' };
    }
    return { codigo: 'MAPT-FILTRO', mensaje: 'Algún filtro del mapa no es válido. Revisa el periodo, los orígenes y los demás filtros.' };
  }
  if (codigo === 'P0002') return { codigo: 'MAPT-NOEX', mensaje: 'El territorio o la ciudad elegidos no existen en el catálogo.' };
  return { codigo: 'MAPT-RED', mensaje: 'No pudimos consultar el mapa territorial. Inténtalo de nuevo; si persiste, informa el código.' };
}

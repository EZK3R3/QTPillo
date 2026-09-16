import { Constants, type Database } from '@contratos/generated/database.types';
import type { EChartsCoreOption } from 'echarts/core';

import type { ColumnaTabla, FilaTabla } from '../../../compartido/graficas/tabla-datos.component';
import type { PaletaGraficas } from '../../../compartido/graficas/tema-graficas';
import type { EstadoReporte } from '../../../compartido/ui/estados';
import { formatearNumero } from '../../../compartido/ui/formato-es-co';
import type { ErrorHumano } from '../decision.logica';

/**
 * Lógica pura del mapa de calor (DA-13 a DA-15): validación de filtros antes de llamar a la base,
 * verificación estricta de la forma que devuelve `mapa_calor_reportes` (fallo cerrado), construcción
 * del GeoJSON que se registra en ECharts como objeto y textos del `k_minimo` y la supresión.
 * Ninguna coordenada individual entra ni sale de aquí: solo celdas agregadas con su conteo.
 */

export type ArgumentosMapaCalor = Database['public']['Functions']['mapa_calor_reportes']['Args'];

export const TAMANOS_CELDA_M = [250, 500, 1000, 2000] as const;
export type TamanoCeldaM = (typeof TAMANOS_CELDA_M)[number];
export const TAMANO_CELDA_POR_DEFECTO: TamanoCeldaM = 500;
/** `p_hasta - p_desde > 366` es error en la base: 366 días de diferencia todavía se aceptan. */
export const MAXIMO_DIAS_RANGO = 366;
/** Rango inicial de la pantalla: los últimos 30 días de America/Bogota, ambos extremos incluidos. */
export const DIAS_RANGO_POR_DEFECTO = 30;
/** Piso que la base impone con `greatest(5, k_minimo)`: un `meta.k_minimo` menor es forma inesperada. */
export const K_MINIMO_PISO = 5;
export const ZONA_HORARIA = 'America/Bogota';

/** Estados que se ofrecen como filtro: el enum generado menos `purgado`, que la base nunca cuenta. */
export const ESTADOS_FILTRO: readonly EstadoReporte[] = Constants.public.Enums.estado_reporte.filter((e) => e !== 'purgado');

const CODIGO_INFRACCION = /^[A-Z]\.\d{2}$/;
const CODIGO_DANE = /^\d{5}$/;
const FECHA_ISO = /^\d{4}-\d{2}-\d{2}$/;
const DIA_MS = 86_400_000;

// ── Fechas (solo días calendario, sin horas) ──────────────────────────────────────────────

/** `AAAA-MM-DD` que además existe en el calendario (rechaza `2026-02-30`). */
export function esFechaIso(texto: unknown): texto is string {
  if (typeof texto !== 'string' || !FECHA_ISO.test(texto)) return false;
  const [anio, mes, dia] = texto.split('-').map(Number);
  const fecha = new Date(Date.UTC(anio, mes - 1, dia));
  return fecha.getUTCFullYear() === anio && fecha.getUTCMonth() === mes - 1 && fecha.getUTCDate() === dia;
}

function aUtc(iso: string): number {
  const [anio, mes, dia] = iso.split('-').map(Number);
  return Date.UTC(anio, mes - 1, dia);
}

/** Días calendario entre dos fechas ISO válidas (negativo si `hasta` es anterior). */
export function diasEntre(desde: string, hasta: string): number {
  return Math.round((aUtc(hasta) - aUtc(desde)) / DIA_MS);
}

export function sumarDias(iso: string, dias: number): string {
  return new Date(aUtc(iso) + dias * DIA_MS).toISOString().slice(0, 10);
}

const partesBogota = new Intl.DateTimeFormat('en-CA', { timeZone: ZONA_HORARIA, year: 'numeric', month: '2-digit', day: '2-digit' });

/** Fecha de hoy en America/Bogota como `AAAA-MM-DD` (la base corta los días en esa zona). */
export function hoyEnBogota(ahora: Date = new Date()): string {
  const partes = partesBogota.formatToParts(ahora);
  const leer = (tipo: Intl.DateTimeFormatPartTypes) => partes.find((p) => p.type === tipo)?.value ?? '';
  return `${leer('year')}-${leer('month')}-${leer('day')}`;
}

export interface RangoFechas {
  readonly desde: string;
  readonly hasta: string;
}

export function rangoPorDefecto(ahora: Date = new Date()): RangoFechas {
  const hasta = hoyEnBogota(ahora);
  return { desde: sumarDias(hasta, -(DIAS_RANGO_POR_DEFECTO - 1)), hasta };
}

// ── Filtros ───────────────────────────────────────────────────────────────────────────────

export interface FiltroMapa {
  readonly ciudadId: string;
  readonly desde: string;
  readonly hasta: string;
  readonly tamanoCeldaM: number;
  /** Vacío = todos los estados (la base recibe `null`). */
  readonly estados: readonly EstadoReporte[];
  /** Vacío = todos los códigos. */
  readonly codigos: readonly string[];
}

export type CampoFiltro = 'ciudad' | 'desde' | 'hasta' | 'rango' | 'celda' | 'estados' | 'codigos';

export interface ErrorFiltro {
  readonly campo: CampoFiltro;
  readonly mensaje: string;
}

export type ValidacionFiltro =
  | { readonly valido: true; readonly argumentos: ArgumentosMapaCalor }
  | { readonly valido: false; readonly errores: readonly ErrorFiltro[] };

export function esTamanoCelda(valor: unknown): valor is TamanoCeldaM {
  return typeof valor === 'number' && (TAMANOS_CELDA_M as readonly number[]).includes(valor);
}

/** «250 m», «1.000 m». */
export function etiquetaCelda(metros: number): string {
  return `${formatearNumero(metros, 0)} m`;
}

/**
 * Espejo de las reglas de la base (que decide): ciudad con límite, fechas válidas con desde ≤ hasta y
 * como máximo 366 días, tamaño de celda permitido, estados del enum y códigos con forma de catálogo.
 * Si se pasa `ciudadesPermitidas`, la ciudad debe estar en la lista (las que tienen límite publicado).
 * Solo con todo en orden devuelve los argumentos exactos de `mapa_calor_reportes`; los filtros vacíos
 * no viajan para que la base aplique su `default null`.
 */
export function validarFiltroMapa(filtro: FiltroMapa, ciudadesPermitidas?: readonly string[]): ValidacionFiltro {
  const errores: ErrorFiltro[] = [];
  const ciudadConForma = CODIGO_DANE.test(filtro.ciudadId);
  if (!ciudadConForma || (ciudadesPermitidas && !ciudadesPermitidas.includes(filtro.ciudadId))) {
    errores.push({ campo: 'ciudad', mensaje: 'Elige una ciudad con límite publicado.' });
  }
  const desdeValida = esFechaIso(filtro.desde);
  const hastaValida = esFechaIso(filtro.hasta);
  if (!desdeValida) errores.push({ campo: 'desde', mensaje: 'La fecha inicial no es válida.' });
  if (!hastaValida) errores.push({ campo: 'hasta', mensaje: 'La fecha final no es válida.' });
  if (desdeValida && hastaValida) {
    const dias = diasEntre(filtro.desde, filtro.hasta);
    if (dias < 0) errores.push({ campo: 'rango', mensaje: 'La fecha inicial debe ser igual o anterior a la final.' });
    else if (dias > MAXIMO_DIAS_RANGO) errores.push({ campo: 'rango', mensaje: `El rango no puede superar ${MAXIMO_DIAS_RANGO} días.` });
  }
  if (!esTamanoCelda(filtro.tamanoCeldaM)) {
    errores.push({ campo: 'celda', mensaje: 'El tamaño de celda debe ser 250 m, 500 m, 1.000 m o 2.000 m.' });
  }
  if (filtro.estados.some((e) => !ESTADOS_FILTRO.includes(e))) {
    errores.push({ campo: 'estados', mensaje: 'Hay un estado fuera del catálogo.' });
  }
  if (filtro.codigos.some((c) => !CODIGO_INFRACCION.test(c))) {
    errores.push({ campo: 'codigos', mensaje: 'Hay un código de infracción con forma inválida.' });
  }
  if (errores.length) return { valido: false, errores };
  return {
    valido: true,
    argumentos: {
      p_ciudad_id: filtro.ciudadId,
      p_desde: filtro.desde,
      p_hasta: filtro.hasta,
      p_tamano_celda_m: filtro.tamanoCeldaM,
      ...(filtro.estados.length ? { p_estados: [...filtro.estados] } : {}),
      ...(filtro.codigos.length ? { p_codigos: [...filtro.codigos] } : {}),
    },
  };
}

// ── GeoJSON: límite de la ciudad y celdas ─────────────────────────────────────────────────

export interface PoligonoGeoJson {
  readonly type: 'Polygon';
  readonly coordinates: number[][][];
}

export interface MultiPoligonoGeoJson {
  readonly type: 'MultiPolygon';
  readonly coordinates: number[][][][];
}

export type GeometriaArea = PoligonoGeoJson | MultiPoligonoGeoJson;

function esRegistro(valor: unknown): valor is Record<string, unknown> {
  return typeof valor === 'object' && valor !== null && !Array.isArray(valor);
}

function esEntero(valor: unknown, minimo = 0): valor is number {
  return typeof valor === 'number' && Number.isInteger(valor) && valor >= minimo;
}

/** Las claves del objeto son exactamente las esperadas (ni una más, ni una menos). */
function clavesExactas(objeto: Record<string, unknown>, esperadas: readonly string[]): boolean {
  const claves = Object.keys(objeto);
  return claves.length === esperadas.length && esperadas.every((c) => c in objeto);
}

/** Como `clavesExactas`, pero admite además las claves de `opcionales`. */
function clavesPermitidas(objeto: Record<string, unknown>, requeridas: readonly string[], opcionales: readonly string[]): boolean {
  const claves = Object.keys(objeto);
  return requeridas.every((c) => c in objeto) && claves.every((c) => requeridas.includes(c) || opcionales.includes(c));
}

const esPosicion = (valor: unknown): boolean =>
  Array.isArray(valor) && valor.length >= 2 && valor.length <= 3 && valor.every((n) => typeof n === 'number' && Number.isFinite(n));
const esAnillo = (valor: unknown): boolean => Array.isArray(valor) && valor.length >= 4 && valor.every(esPosicion);
const esPoligonoCoordenadas = (valor: unknown): boolean => Array.isArray(valor) && valor.length >= 1 && valor.every(esAnillo);
const esMultiPoligonoCoordenadas = (valor: unknown): boolean => Array.isArray(valor) && valor.length >= 1 && valor.every(esPoligonoCoordenadas);

const CLAVES_GEOMETRIA = ['type', 'coordinates'] as const;
/** PostgREST serializa `geometry` con `crs`; la base lo omite en las celdas. Se admite y se elimina. */
const CLAVES_GEOMETRIA_OPCIONALES = ['crs'] as const;

export function esPoligono(valor: unknown): valor is PoligonoGeoJson {
  return (
    esRegistro(valor) &&
    clavesPermitidas(valor, CLAVES_GEOMETRIA, CLAVES_GEOMETRIA_OPCIONALES) &&
    valor['type'] === 'Polygon' &&
    esPoligonoCoordenadas(valor['coordinates'])
  );
}

export function esMultiPoligono(valor: unknown): valor is MultiPoligonoGeoJson {
  return (
    esRegistro(valor) &&
    clavesPermitidas(valor, CLAVES_GEOMETRIA, CLAVES_GEOMETRIA_OPCIONALES) &&
    valor['type'] === 'MultiPolygon' &&
    esMultiPoligonoCoordenadas(valor['coordinates'])
  );
}

export function esGeometriaArea(valor: unknown): valor is GeometriaArea {
  return esPoligono(valor) || esMultiPoligono(valor);
}

/** Copia con solo `type` y `coordinates`: ECharts recibe un objeto limpio, sin `crs` ni claves ajenas. */
export function sinCrs<G extends GeometriaArea>(geometria: G): G {
  return { type: geometria.type, coordinates: geometria.coordinates } as G;
}

// ── Respuesta de `mapa_calor_reportes` ────────────────────────────────────────────────────

export interface PropiedadesCelda {
  /** Índices `i:j` de la malla hexagonal; identifican la celda, nunca un reporte. */
  readonly celda: string;
  readonly n: number;
}

export interface CeldaMapa {
  readonly type: 'Feature';
  readonly geometry: GeometriaArea;
  readonly properties: PropiedadesCelda;
}

export interface MetaMapaCalor {
  readonly ciudad_id: string;
  readonly desde: string;
  readonly hasta: string;
  readonly tamano_celda_m: number;
  /** Mínimo efectivo (`greatest(5, configuración)`); nunca un literal del cliente (DA-13). */
  readonly k_minimo: number;
  readonly reportes_filtrados: number;
  readonly reportes_en_celdas_publicadas: number;
  readonly celdas_suprimidas: number;
}

export interface RespuestaMapaCalor {
  readonly type: 'FeatureCollection';
  readonly features: readonly CeldaMapa[];
  readonly meta: MetaMapaCalor;
}

const CLAVES_RESPUESTA = ['type', 'features', 'meta'] as const;
const CLAVES_CELDA = ['type', 'geometry', 'properties'] as const;
const CLAVES_PROPIEDADES = ['celda', 'n'] as const;
const CLAVES_META = [
  'ciudad_id',
  'desde',
  'hasta',
  'tamano_celda_m',
  'k_minimo',
  'reportes_filtrados',
  'reportes_en_celdas_publicadas',
  'celdas_suprimidas',
] as const;
const IDENTIFICADOR_CELDA = /^-?\d+:-?\d+$/;

function esMeta(valor: unknown): valor is MetaMapaCalor {
  if (!esRegistro(valor) || !clavesExactas(valor, CLAVES_META)) return false;
  if (typeof valor['ciudad_id'] !== 'string' || !CODIGO_DANE.test(valor['ciudad_id'])) return false;
  if (!esFechaIso(valor['desde']) || !esFechaIso(valor['hasta']) || diasEntre(valor['desde'], valor['hasta']) < 0) return false;
  if (!esTamanoCelda(valor['tamano_celda_m'])) return false;
  if (!esEntero(valor['k_minimo'], K_MINIMO_PISO)) return false;
  if (!esEntero(valor['reportes_filtrados']) || !esEntero(valor['reportes_en_celdas_publicadas']) || !esEntero(valor['celdas_suprimidas'])) {
    return false;
  }
  return valor['reportes_en_celdas_publicadas'] <= valor['reportes_filtrados'];
}

function esCelda(valor: unknown, kMinimo: number): valor is CeldaMapa {
  if (!esRegistro(valor) || !clavesExactas(valor, CLAVES_CELDA) || valor['type'] !== 'Feature') return false;
  if (!esGeometriaArea(valor['geometry'])) return false;
  const propiedades = valor['properties'];
  if (!esRegistro(propiedades) || !clavesExactas(propiedades, CLAVES_PROPIEDADES)) return false;
  const celda = propiedades['celda'];
  return typeof celda === 'string' && IDENTIFICADOR_CELDA.test(celda) && esEntero(propiedades['n'], kMinimo);
}

/**
 * Fallo cerrado: solo pasa la forma exacta del contrato (claves exactas en la colección, cada celda y
 * `meta`; geometrías de área; `k_minimo ≥ 5`; cada celda publicada con `n ≥ k_minimo` y sin repetirse;
 * Σ n = `reportes_en_celdas_publicadas`). Cualquier otra cosa no se dibuja.
 */
export function esMapaCalorRespuesta(json: unknown): json is RespuestaMapaCalor {
  if (!esRegistro(json) || !clavesExactas(json, CLAVES_RESPUESTA) || json['type'] !== 'FeatureCollection') return false;
  const meta = json['meta'];
  if (!esMeta(meta)) return false;
  const features = json['features'];
  if (!Array.isArray(features)) return false;
  const vistas = new Set<string>();
  let suma = 0;
  for (const feature of features) {
    if (!esCelda(feature, meta.k_minimo) || vistas.has(feature.properties.celda)) return false;
    vistas.add(feature.properties.celda);
    suma += feature.properties.n;
  }
  return suma === meta.reportes_en_celdas_publicadas;
}

/** La forma de la respuesta no es la del contrato: se lanza desde el servicio y se traduce a `MAP-FORMA`. */
export class ErrorFormaMapa extends Error {
  readonly code = 'MAP-FORMA';

  constructor(origen: string) {
    super(`forma_inesperada: ${origen}`);
    this.name = 'ErrorFormaMapa';
  }
}

// ── GeoJSON para ECharts ──────────────────────────────────────────────────────────────────

/** Nombre de la región del límite de la ciudad dentro del mapa registrado. */
export const NOMBRE_LIMITE = '__limite__';

export interface RegionMapa {
  type: 'Feature';
  properties: { name: string };
  geometry: GeometriaArea;
}

/** FeatureCollection que se entrega a `registerMap` como OBJETO (nunca texto): sin `unsafe-eval`. */
export interface GeoJsonMapa {
  type: 'FeatureCollection';
  features: RegionMapa[];
}

/** Primera región el límite (queda debajo), después una por celda con `name = celda`. Solo `name` en `properties`. */
export function construirGeoJsonMapa(limite: MultiPoligonoGeoJson, respuesta: RespuestaMapaCalor): GeoJsonMapa {
  return {
    type: 'FeatureCollection',
    features: [
      { type: 'Feature', properties: { name: NOMBRE_LIMITE }, geometry: sinCrs(limite) },
      ...respuesta.features.map((f): RegionMapa => ({ type: 'Feature', properties: { name: f.properties.celda }, geometry: sinCrs(f.geometry) })),
    ],
  };
}

/** Nombre único por consulta: ECharts cachea el mapa registrado por nombre y cada respuesta trae celdas distintas. */
export function nombreMapa(meta: MetaMapaCalor, version: number): string {
  return `mapa-calor-${meta.ciudad_id}-${meta.tamano_celda_m}-${version}`;
}

function recorrerPosiciones(geometria: GeometriaArea, visitar: (posicion: number[]) => void): void {
  const poligonos = geometria.type === 'Polygon' ? [geometria.coordinates] : geometria.coordinates;
  for (const poligono of poligonos) for (const anillo of poligono) for (const posicion of anillo) visitar(posicion);
}

/** Latitud del centro de la caja del límite: fija `aspectScale` para que las celdas no se deformen. */
export function latitudCentro(geometria: GeometriaArea): number {
  let minima = Number.POSITIVE_INFINITY;
  let maxima = Number.NEGATIVE_INFINITY;
  recorrerPosiciones(geometria, ([, latitud]) => {
    minima = Math.min(minima, latitud);
    maxima = Math.max(maxima, latitud);
  });
  return (minima + maxima) / 2;
}

// ── Opciones de ECharts, textos y tabla ───────────────────────────────────────────────────

export const NOMBRE_SERIE_MAPA = 'Reportes por celda';

/** Tooltip de una celda: «Celda i:j · 12 reportes». El límite y las regiones sin valor no muestran nada. */
export function formatearTooltipCelda(parametros: { readonly name?: unknown; readonly value?: unknown }): string {
  const { name, value } = parametros;
  if (typeof name !== 'string' || name === NOMBRE_LIMITE || typeof value !== 'number' || !Number.isFinite(value)) return '';
  return `Celda ${name} · ${formatearNumero(value, 0)} ${value === 1 ? 'reporte' : 'reportes'}`;
}

/**
 * Serie `map` sobre el GeoJSON registrado con `nombre`: `visualMap` continuo desde `meta.k_minimo` hasta el
 * máximo publicado con la paleta secuencial de tokens; el límite es una región silenciosa (sin tooltip ni
 * énfasis) con el fondo y el borde de la paleta. Sin `roam`, sin selección, sin etiquetas. El `decal` de
 * `aria` se apaga porque una sola serie continua no gana nada con un patrón encima del color.
 */
export function opcionMapa(nombre: string, respuesta: RespuestaMapaCalor, paleta: PaletaGraficas, latitud: number): EChartsCoreOption {
  const kMinimo = respuesta.meta.k_minimo;
  const maximo = respuesta.features.reduce((acumulado, f) => Math.max(acumulado, f.properties.n), kMinimo);
  return {
    legend: { show: false },
    aria: { enabled: true, decal: { show: false } },
    tooltip: { trigger: 'item', formatter: formatearTooltipCelda },
    visualMap: {
      type: 'continuous',
      min: kMinimo,
      max: Math.max(maximo, kMinimo + 1),
      calculable: false,
      inRange: { color: [...paleta.secuencial] },
      outOfRange: { color: paleta.fondo },
      text: ['Más reportes', `${formatearNumero(kMinimo, 0)} reportes`],
      orient: 'horizontal',
      left: 'center',
      bottom: 0,
      textStyle: { color: paleta.textoSecundario },
      seriesIndex: 0,
    },
    series: [
      {
        type: 'map',
        name: NOMBRE_SERIE_MAPA,
        map: nombre,
        nameProperty: 'name',
        aspectScale: Math.cos((latitud * Math.PI) / 180),
        roam: false,
        selectedMode: false,
        label: { show: false },
        itemStyle: { areaColor: paleta.fondo, borderColor: paleta.borde, borderWidth: 1 },
        emphasis: { label: { show: false }, itemStyle: { borderColor: paleta.texto, borderWidth: 1.5 } },
        data: [
          { name: NOMBRE_LIMITE, silent: true, itemStyle: { areaColor: paleta.fondo, borderColor: paleta.borde, borderWidth: 1.5 } },
          ...respuesta.features.map((f) => ({ name: f.properties.celda, value: f.properties.n })),
        ],
      },
    ],
  };
}

/** «Celdas con al menos 5 reportes» (el k efectivo de `meta`, siempre visible con un resultado). */
export function textoKMinimo(meta: MetaMapaCalor): string {
  return `Celdas con al menos ${formatearNumero(meta.k_minimo, 0)} reportes`;
}

/**
 * Aviso de supresión, o `null` si no se suprimió ninguna celda. Cuenta también los reportes que quedan
 * fuera del mapa por caer en celdas suprimidas: la persona sabe qué parte del total está viendo.
 */
export function avisoSupresion(meta: MetaMapaCalor): string | null {
  if (meta.celdas_suprimidas === 0) return null;
  const celdas = meta.celdas_suprimidas === 1 ? '1 celda suprimida' : `${formatearNumero(meta.celdas_suprimidas, 0)} celdas suprimidas`;
  const fuera = meta.reportes_filtrados - meta.reportes_en_celdas_publicadas;
  return (
    `${celdas} por tener menos de ${formatearNumero(meta.k_minimo, 0)} reportes: no se muestran para proteger la ubicación ` +
    `de quienes reportan. ${formatearNumero(fuera, 0)} de ${formatearNumero(meta.reportes_filtrados, 0)} reportes quedan fuera del mapa.`
  );
}

export const COLUMNAS_CELDAS: readonly ColumnaTabla[] = [
  { clave: 'celda', etiqueta: 'Celda' },
  { clave: 'n', etiqueta: 'Reportes', formato: 'entero' },
];

/** Filas de la tabla accesible: celda y n, de más a menos reportes (empate por identificador). */
export function filasTablaCeldas(respuesta: RespuestaMapaCalor): FilaTabla[] {
  return [...respuesta.features]
    .sort((a, b) => b.properties.n - a.properties.n || a.properties.celda.localeCompare(b.properties.celda))
    .map((f) => ({ celda: f.properties.celda, n: f.properties.n }));
}

/** Resumen en texto para el `aria-label` del gráfico. */
export function resumenMapa(respuesta: RespuestaMapaCalor): string {
  const { meta, features } = respuesta;
  const celdas = features.length === 1 ? '1 celda' : `${formatearNumero(features.length, 0)} celdas`;
  return (
    `Mapa de calor con ${celdas} de ${etiquetaCelda(meta.tamano_celda_m)} y al menos ${formatearNumero(meta.k_minimo, 0)} reportes, ` +
    `del ${meta.desde} al ${meta.hasta}: ${formatearNumero(meta.reportes_en_celdas_publicadas, 0)} de ` +
    `${formatearNumero(meta.reportes_filtrados, 0)} reportes en celdas publicadas.`
  );
}

// ── Errores ───────────────────────────────────────────────────────────────────────────────

/** Traduce el error de la base, la red o la forma a un mensaje humano con código corto (nunca el texto crudo). */
export function traducirErrorMapa(error: unknown): ErrorHumano {
  const e = (error ?? {}) as { message?: unknown; code?: unknown; details?: unknown };
  const texto = `${typeof e.message === 'string' ? e.message : ''} ${typeof e.details === 'string' ? e.details : ''}`;
  const codigo = typeof e.code === 'string' ? e.code : '';

  if (codigo === 'MAP-FORMA' || /forma_inesperada/.test(texto)) {
    return { codigo: 'MAP-FORMA', mensaje: 'La respuesta del servidor no tiene la forma esperada y no se dibuja nada por seguridad.' };
  }
  if (/mapa_calor_no_autorizado|serie_no_autorizada/.test(texto) || codigo === '42501') {
    return { codigo: 'MAP-ROL', mensaje: 'Tu cuenta no tiene rol de validación para consultar el mapa ni las series.' };
  }
  if (/rango_fechas_invalido/.test(texto)) {
    return { codigo: 'MAP-RANGO', mensaje: `El rango de fechas no es válido: la fecha inicial va antes de la final y como máximo ${MAXIMO_DIAS_RANGO} días.` };
  }
  if (/tamano_celda_no_permitido/.test(texto)) {
    return { codigo: 'MAP-CELDA', mensaje: 'El tamaño de celda debe ser 250 m, 500 m, 1.000 m o 2.000 m.' };
  }
  if (/ciudad_sin_limite/.test(texto)) {
    return { codigo: 'MAP-SIN-LIMITE', mensaje: 'La ciudad no tiene un límite publicado; el mapa no puede calcularse.' };
  }
  if (/ciudad_inexistente/.test(texto) || codigo === 'P0002') {
    return { codigo: 'MAP-CIUDAD', mensaje: 'La ciudad elegida no existe en el catálogo.' };
  }
  if (/granularidad_no_permitida/.test(texto)) {
    return { codigo: 'MAP-GRANULARIDAD', mensaje: 'La serie solo se agrupa por día o por semana.' };
  }
  if (/failed to fetch|networkerror|network request failed/i.test(texto)) {
    return { codigo: 'MAP-RED', mensaje: 'No pudimos conectar con el servidor. Inténtalo de nuevo.' };
  }
  return { codigo: 'MAP-DESC', mensaje: 'No pudimos consultar el mapa. Inténtalo de nuevo; si persiste, informa el código.' };
}

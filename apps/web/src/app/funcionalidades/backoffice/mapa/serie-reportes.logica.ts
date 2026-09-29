import { Constants, type Database } from '@contratos/generated/database.types';
import type { EChartsCoreOption } from 'echarts/core';

import type { ColumnaTabla, FilaTabla } from '../../../compartido/graficas/tabla-datos.component';
import { NOMBRE_OTROS, colorEntidad, indiceColorEntidad, type PaletaGraficas } from '../../../compartido/graficas/tema-graficas';
import { presentarEstado, type EstadoReporte } from '../../../compartido/ui/estados';
import { formatearNumero } from '../../../compartido/ui/formato-es-co';
import { esFechaIso, type ArgumentosMapaCalor } from './mapa-calor.logica';
import { CODIGOS_PRINCIPALES } from './territorial/mapa-territorial.logica';

/**
 * Lógica pura de la serie de reportes (`serie_reportes`): argumentos a partir de los filtros del mapa,
 * verificación de la forma de las filas (fallo cerrado), agrupación periodo × estado × código para la
 * gráfica de barras apiladas y la tabla accesible. Es un agregado temporal sin ubicación.
 */

export type ArgumentosSerie = Database['public']['Functions']['serie_reportes']['Args'];

type FilaSerieGenerada = Database['public']['Functions']['serie_reportes']['Returns'][number];

/** Fila de `serie_reportes`; `codigo_infraccion` es `null` cuando el reporte no tiene clasificación vigente. */
export type FilaSerie = Omit<FilaSerieGenerada, 'codigo_infraccion'> & { readonly codigo_infraccion: string | null };

export const GRANULARIDADES = ['dia', 'semana'] as const;
export type Granularidad = (typeof GRANULARIDADES)[number];
export const GRANULARIDAD_POR_DEFECTO: Granularidad = 'dia';

export const AGRUPACIONES = ['estado', 'codigo'] as const;
export type AgruparSerie = (typeof AGRUPACIONES)[number];
export const AGRUPACION_POR_DEFECTO: AgruparSerie = 'estado';

export const SIN_CLASIFICAR = 'Sin clasificar';

const ESTADOS: readonly string[] = Constants.public.Enums.estado_reporte;
const CLAVES_FILA = ['periodo', 'estado', 'codigo_infraccion', 'n'] as const;

export function esGranularidad(valor: unknown): valor is Granularidad {
  return typeof valor === 'string' && (GRANULARIDADES as readonly string[]).includes(valor);
}

export function esAgrupacion(valor: unknown): valor is AgruparSerie {
  return typeof valor === 'string' && (AGRUPACIONES as readonly string[]).includes(valor);
}

/** Los mismos filtros validados del mapa más la granularidad; la ciudad viaja siempre (la serie es por ciudad). */
export function argumentosSerie(mapa: ArgumentosMapaCalor, granularidad: Granularidad): ArgumentosSerie {
  return {
    p_desde: mapa.p_desde,
    p_hasta: mapa.p_hasta,
    p_granularidad: granularidad,
    p_ciudad_id: mapa.p_ciudad_id,
    ...(mapa.p_estados ? { p_estados: [...mapa.p_estados] } : {}),
    ...(mapa.p_codigos ? { p_codigos: [...mapa.p_codigos] } : {}),
  };
}

function esRegistro(valor: unknown): valor is Record<string, unknown> {
  return typeof valor === 'object' && valor !== null && !Array.isArray(valor);
}

/** Claves exactas, `periodo` fecha ISO, `estado` del enum generado, código texto o `null`, `n` entero ≥ 0. */
export function esFilaSerie(valor: unknown): valor is FilaSerie {
  if (!esRegistro(valor)) return false;
  const claves = Object.keys(valor);
  if (claves.length !== CLAVES_FILA.length || !CLAVES_FILA.every((c) => c in valor)) return false;
  if (!esFechaIso(valor['periodo'])) return false;
  if (typeof valor['estado'] !== 'string' || !ESTADOS.includes(valor['estado'])) return false;
  const codigo = valor['codigo_infraccion'];
  if (codigo !== null && typeof codigo !== 'string') return false;
  const n = valor['n'];
  return typeof n === 'number' && Number.isInteger(n) && n >= 0;
}

/** Fallo cerrado: la respuesta es un arreglo y cada fila cumple `esFilaSerie`. */
export function esSerieRespuesta(valor: unknown): valor is FilaSerie[] {
  return Array.isArray(valor) && valor.every(esFilaSerie);
}

export interface GrupoSerie {
  /** Valor crudo (estado del enum o código; `SIN_CLASIFICAR` para `null`). */
  readonly clave: string;
  /** Lo que se muestra en leyenda y tabla. */
  readonly etiqueta: string;
}

export interface SerieAgrupada {
  readonly agruparPor: AgruparSerie;
  /** Periodos ISO en orden ascendente, sin repetir. */
  readonly periodos: readonly string[];
  readonly grupos: readonly GrupoSerie[];
  /** Por grupo, un conteo por periodo (0 si no hubo reportes). */
  readonly valores: ReadonlyMap<string, readonly number[]>;
  readonly totales: readonly number[];
  readonly total: number;
}

function claveGrupo(fila: FilaSerie, agruparPor: AgruparSerie): string {
  return agruparPor === 'estado' ? fila.estado : (fila.codigo_infraccion ?? SIN_CLASIFICAR);
}

function ordenarGrupos(claves: Iterable<string>, agruparPor: AgruparSerie): GrupoSerie[] {
  const lista = [...claves];
  if (agruparPor === 'estado') {
    lista.sort((a, b) => ESTADOS.indexOf(a) - ESTADOS.indexOf(b));
    return lista.map((clave) => ({ clave, etiqueta: presentarEstado(clave as EstadoReporte).etiqueta }));
  }
  lista.sort((a, b) => (a === SIN_CLASIFICAR ? 1 : b === SIN_CLASIFICAR ? -1 : a.localeCompare(b)));
  return lista.map((clave) => ({ clave, etiqueta: clave }));
}

/**
 * Agrupa las filas por periodo y por estado o código (sumando la otra dimensión). Los estados van en el
 * orden del enum con su etiqueta de §5.1; los códigos en orden alfabético con «Sin clasificar» al final.
 */
export function agruparSerie(filas: readonly FilaSerie[], agruparPor: AgruparSerie): SerieAgrupada {
  const periodos = [...new Set(filas.map((f) => f.periodo))].sort();
  const indice = new Map(periodos.map((p, i) => [p, i] as const));
  const acumulado = new Map<string, number[]>();
  for (const fila of filas) {
    const clave = claveGrupo(fila, agruparPor);
    let valores = acumulado.get(clave);
    if (!valores) {
      valores = new Array<number>(periodos.length).fill(0);
      acumulado.set(clave, valores);
    }
    valores[indice.get(fila.periodo)!] += fila.n;
  }
  const grupos = ordenarGrupos(acumulado.keys(), agruparPor);
  const totales = periodos.map((_, i) => grupos.reduce((suma, g) => suma + acumulado.get(g.clave)![i], 0));
  return {
    agruparPor,
    periodos,
    grupos,
    valores: new Map(grupos.map((g) => [g.clave, acumulado.get(g.clave)!] as const)),
    totales,
    total: totales.reduce((suma, n) => suma + n, 0),
  };
}

const fechaPeriodo = new Intl.DateTimeFormat('es-CO', { timeZone: 'UTC', day: '2-digit', month: 'short', year: 'numeric' });

/** «14 sept 2026» o «Semana del 14 sept 2026» (el periodo ya viene cortado en America/Bogota por la base). */
export function etiquetaPeriodo(periodo: string, granularidad: Granularidad): string {
  const texto = fechaPeriodo.format(new Date(`${periodo}T00:00:00Z`));
  return granularidad === 'semana' ? `Semana del ${texto}` : texto;
}

export const ETIQUETA_GRANULARIDAD: Readonly<Record<Granularidad, string>> = { dia: 'Día', semana: 'Semana' };
export const ETIQUETA_AGRUPACION: Readonly<Record<AgruparSerie, string>> = { estado: 'Estado', codigo: 'Código de infracción' };

/**
 * Orden canónico de color de los estados (DA-81): el color sigue al estado, no a su posición entre los que se ven.
 * Aprobado, rechazado y en revisión coinciden con «Infracciones y ciudadanía» (g1, g2 y g4).
 */
export const ORDEN_COLOR_ESTADOS: readonly string[] = ['aprobado', 'rechazado', 'descartado', 'en_revision', 'devuelto'];
/** Orden canónico de color de los códigos: los cinco del reto; los demás y «Sin clasificar» van en el gris de contexto. */
export const ORDEN_COLOR_CODIGOS: readonly string[] = CODIGOS_PRINCIPALES;

interface SerieColoreada {
  readonly nombre: string;
  readonly color: string;
  readonly datos: readonly number[];
}

/**
 * Series de la gráfica con el color de su clave (`colorEntidad`): primero los grupos con color propio, en su orden; los que
 * no lo tienen van al final en el gris de contexto, con su nombre si es uno solo y sumados en «Otros» si son varios.
 */
export function seriesColoreadas(agrupada: SerieAgrupada, paleta: Pick<PaletaGraficas, 'categorica' | 'contexto'>): SerieColoreada[] {
  const orden = agrupada.agruparPor === 'estado' ? ORDEN_COLOR_ESTADOS : ORDEN_COLOR_CODIGOS;
  const datos = (g: GrupoSerie) => agrupada.valores.get(g.clave)!;
  const conColor = agrupada.grupos.filter((g) => indiceColorEntidad(g.clave, orden) !== null);
  const sinColor = agrupada.grupos.filter((g) => indiceColorEntidad(g.clave, orden) === null);
  const otros: SerieColoreada[] =
    sinColor.length === 1
      ? [{ nombre: sinColor[0]!.etiqueta, color: paleta.contexto, datos: datos(sinColor[0]!) }]
      : sinColor.length > 1
        ? [{ nombre: NOMBRE_OTROS, color: paleta.contexto, datos: agrupada.periodos.map((_, i) => sinColor.reduce((s, g) => s + datos(g)[i]!, 0)) }]
        : [];
  return [...conColor.map((g) => ({ nombre: g.etiqueta, color: colorEntidad(g.clave, orden, paleta), datos: datos(g) })), ...otros];
}

/**
 * Barras apiladas por periodo, una serie por grupo con el color de su clave (`seriesColoreadas`); el `decal` lo pone la
 * base de `qx-grafica`. La tabla conserva todos los grupos por separado.
 */
export function opcionSerieReportes(agrupada: SerieAgrupada, granularidad: Granularidad, paleta: PaletaGraficas): EChartsCoreOption {
  return {
    tooltip: { trigger: 'axis', axisPointer: { type: 'shadow' } },
    xAxis: {
      type: 'category',
      data: agrupada.periodos.map((p) => etiquetaPeriodo(p, granularidad)),
      axisLabel: { color: paleta.textoSecundario, hideOverlap: true },
      axisLine: { lineStyle: { color: paleta.borde } },
    },
    yAxis: {
      type: 'value',
      minInterval: 1,
      axisLabel: { color: paleta.textoSecundario },
      splitLine: { lineStyle: { color: paleta.borde } },
    },
    series: seriesColoreadas(agrupada, paleta).map((s) => ({
      type: 'bar',
      name: s.nombre,
      stack: 'reportes',
      itemStyle: { color: s.color },
      emphasis: { focus: 'series' },
      data: [...s.datos],
    })),
  };
}

/** Periodo, una columna por grupo y el total. */
export function columnasTablaSerie(agrupada: SerieAgrupada): ColumnaTabla[] {
  return [
    { clave: 'periodo', etiqueta: 'Periodo' },
    ...agrupada.grupos.map((g): ColumnaTabla => ({ clave: g.clave, etiqueta: g.etiqueta, formato: 'entero' })),
    { clave: '__total__', etiqueta: 'Total', formato: 'entero' },
  ];
}

export function filasTablaSerie(agrupada: SerieAgrupada, granularidad: Granularidad): FilaTabla[] {
  return agrupada.periodos.map((periodo, i) => {
    const fila: Record<string, string | number> = { periodo: etiquetaPeriodo(periodo, granularidad) };
    for (const g of agrupada.grupos) fila[g.clave] = agrupada.valores.get(g.clave)![i];
    fila['__total__'] = agrupada.totales[i];
    return fila;
  });
}

/** Resumen en texto para el `aria-label` del gráfico. */
export function resumenSerie(agrupada: SerieAgrupada, granularidad: Granularidad): string {
  const periodos = agrupada.periodos.length === 1 ? '1 periodo' : `${formatearNumero(agrupada.periodos.length, 0)} periodos`;
  const unidad = granularidad === 'semana' ? 'semana' : 'día';
  return (
    `Reportes por ${unidad} apilados por ${ETIQUETA_AGRUPACION[agrupada.agruparPor].toLowerCase()}: ` +
    `${formatearNumero(agrupada.total, 0)} reportes en ${periodos} y ${formatearNumero(agrupada.grupos.length, 0)} grupos.`
  );
}

import type { MetricasImpactoV1 } from '@contratos/generated/ts/metricas_impacto.v1';
import type { EChartsCoreOption } from 'echarts/core';

import { textoMarca, type FilaIntervalos } from '../../../../compartido/graficas/intervalos.logica';
import { valoresMatriz, type EjeMatriz, type ValorMatriz } from '../../../../compartido/graficas/matriz-calor.logica';
import type { ColumnaTabla, FilaTabla } from '../../../../compartido/graficas/tabla-datos.component';
import { MARCAS, type PaletaGraficas } from '../../../../compartido/graficas/tema-graficas';
import { formatearNumero } from '../../../../compartido/ui/formato-es-co';
import { ACCIONES, CATEGORIAS_MOTIVO, ETIQUETA_ACCION, ETIQUETA_CATEGORIA } from '../../decision.logica';
import { fraccion, sufijoNPequeno, type Fraccion } from '../estadistica.logica';
import { ETIQUETA_ORIGEN } from '../metricas.logica';
import { formatearDia } from '../periodo.logica';

/**
 * Lógica pura de la vista «Infracciones y ciudadanía» (`?vista=impacto`, IM-01..IM-08, DA-80): recibe
 * `metricas_impacto.v1` ya validado y decide lo que se muestra. Cifras exactas y agregadas; nunca una placa, un
 * identificador, una coordenada ni un texto libre (el contrato no los trae y aquí no se inventan). Toda proporción lleva su
 * intervalo de Wilson (`fraccion`); lo no calculable se dice, nunca se pinta un cero de relleno. La aprobación se calcula
 * entre aprobados y rechazados: un devuelto no es una decisión final y no entra en el denominador.
 */

export type MetricasImpacto = MetricasImpactoV1;
type FilaFlujo = MetricasImpactoV1['flujo'][number];
export type Banda = FilaFlujo['banda'];
export type Resultado = FilaFlujo['resultado'];
export type FilaCodigo = MetricasImpactoV1['infracciones']['codigos'][number];
type FilaVehiculo = MetricasImpactoV1['vehiculos'][number];
export type Declarado = FilaVehiculo['declarado'];
export type Detectado = FilaVehiculo['detectado'];
type FilaTramo = MetricasImpactoV1['ciudadania']['tramos'][number];
export type TramoAutor = FilaTramo['tramo'];
export type TramoPlaca = MetricasImpactoV1['placas']['reincidencia'][number]['tramo'];
type FilaDecision = MetricasImpactoV1['decisiones'][number];
export type Via = FilaDecision['via'];

/** Periodo inicial de la vista: los últimos 90 días de Bogotá (como Evaluación; Operación conserva 30). */
export const DIAS_IMPACTO = 90;

const pct = (valor: number): string => `${formatearNumero(valor * 100, 1)} %`;
const entero = (valor: number): string => formatearNumero(valor, 0);
const plural = (n: number, uno: string, varios: string): string => `${entero(n)} ${n === 1 ? uno : varios}`;

/** Sin reportes del origen ni reportes sin origen: la vista muestra un estado vacío honesto, nunca ceros. */
export function impactoVacio(d: MetricasImpacto): boolean {
  return d.universo.reportes === 0 && d.universo.sin_origen === 0;
}

/** «Del 01 sept al 29 sept · Medellín» (o «todas las ciudades»). */
export function resumenPeriodoImpacto(d: MetricasImpacto, nombreCiudad: string | null): string {
  const ciudad = d.ciudad_id === null ? 'todas las ciudades' : (nombreCiudad ?? d.ciudad_id);
  return `Del ${formatearDia(d.desde)} al ${formatearDia(d.hasta)} · ${ciudad}`;
}

/** Líneas de metadatos de cada CSV de la vista: origen, periodo, ciudad y hora de cálculo de la base. */
export function metadatosImpacto(d: MetricasImpacto, nombreCiudad: string | null): string[] {
  const ciudad = d.ciudad_id === null ? 'Todas las ciudades' : `${nombreCiudad ?? d.ciudad_id} (${d.ciudad_id})`;
  return [
    `Origen: ${ETIQUETA_ORIGEN[d.origen]}`,
    `Periodo: ${d.desde} a ${d.hasta} (días de Bogotá, ambos incluidos)`,
    `Ciudad: ${ciudad}`,
    `Calculado por la base: ${d.generado_en}`,
  ];
}

/** Nombre del archivo CSV de una tabla: `impacto-<tabla>-<origen>-<desde>-<hasta>`. */
export function nombreCsv(tabla: string, d: MetricasImpacto): string {
  return `impacto-${tabla}-${d.origen}-${d.desde}-${d.hasta}`;
}

// ── Recorrido (Sankey) ───────────────────────────────────────────────────────────────────────

export const BANDAS: readonly Banda[] = ['descartar', 'revisar', 'aceptar'];
export const RESULTADOS: readonly Resultado[] = ['aprobado', 'rechazado', 'devuelto', 'duplicado_humano', 'duplicado_ia', 'descartado_ia', 'en_espera', 'en_proceso'];

export const ETIQUETA_BANDA: Readonly<Record<Banda, string>> = { descartar: 'Descartar', revisar: 'Revisar', aceptar: 'Aceptar' };
export const ETIQUETA_RESULTADO: Readonly<Record<Resultado, string>> = {
  aprobado: 'Aprobado',
  rechazado: 'Rechazado',
  devuelto: 'Devuelto',
  duplicado_humano: 'Duplicado (persona)',
  duplicado_ia: 'Duplicado (IA)',
  descartado_ia: 'Descartado por la IA',
  en_espera: 'En espera de revisión',
  en_proceso: 'En proceso',
};

/** Orden fijo de las bandas (descartar, revisar, aceptar). */
const INDICE_BANDA: Readonly<Record<Banda, number>> = { descartar: 0, revisar: 1, aceptar: 2 };
/**
 * Color de cada resultado en TODA la vista (DA-81): el mismo en el recorrido (Sankey) y en las infracciones por código,
 * así un color significa una sola cosa: aprobado g1, rechazado g2 y en espera g4; el resto de resultados, las bandas y
 * «Recibidos» van en el gris de contexto con su rótulo.
 */
export const COLOR_RESULTADO: Readonly<Partial<Record<Resultado, number>>> = { aprobado: 0, rechazado: 1, en_espera: 3 };
/** Opacidad de los enlaces del Sankey: el color de su resultado al 35 %. */
export const OPACIDAD_ENLACE = 0.35;
/** Por debajo de este ancho del lienzo (móvil, 320–480 px) los rótulos del Sankey van dentro del diagrama. */
export const ANCHO_ESTRECHO_SANKEY = 480;
export const NODO_RECIBIDOS = 'Recibidos';

export function nodoBanda(banda: Banda): string {
  return `IA: ${ETIQUETA_BANDA[banda].toLowerCase()}`;
}

/** Reportes por banda (todas las bandas, 0 si no aparece). */
export function totalesPorBanda(d: MetricasImpacto): Record<Banda, number> {
  const totales: Record<Banda, number> = { descartar: 0, revisar: 0, aceptar: 0 };
  for (const f of d.flujo) totales[f.banda] += f.n;
  return totales;
}

/** Reportes por resultado (todos los resultados, 0 si no aparece). */
export function totalesPorResultado(d: MetricasImpacto): Record<Resultado, number> {
  const totales = Object.fromEntries(RESULTADOS.map((r) => [r, 0])) as Record<Resultado, number>;
  for (const f of d.flujo) totales[f.resultado] += f.n;
  return totales;
}

/** Filas del flujo en orden fijo: banda (descartar, revisar, aceptar) y resultado. */
export function flujoOrdenado(d: MetricasImpacto): FilaFlujo[] {
  return [...d.flujo].sort((a, b) => INDICE_BANDA[a.banda] - INDICE_BANDA[b.banda] || RESULTADOS.indexOf(a.resultado) - RESULTADOS.indexOf(b.resultado));
}

/** Rótulo directo de un nodo del Sankey: «Revisar: 8» con la cifra en es-CO. */
export function etiquetaNodo(parametros: { readonly name?: unknown; readonly value?: unknown }): string {
  const nombre = typeof parametros.name === 'string' ? parametros.name : '';
  return typeof parametros.value === 'number' ? `${nombre}: ${entero(parametros.value)}` : nombre;
}

/** Color de un resultado en la vista (`COLOR_RESULTADO`); sin color propio, el gris de contexto. */
export function colorResultado(r: Resultado, paleta: Pick<PaletaGraficas, 'categorica' | 'contexto'>): string {
  const i = COLOR_RESULTADO[r];
  return i === undefined ? paleta.contexto : (paleta.categorica[i] ?? paleta.contexto);
}

/**
 * Sankey de tres niveles (IM-03): Recibidos → banda sugerida por la IA → resultado. Cada resultado lleva el color que
 * tiene en toda la vista (`COLOR_RESULTADO`) y sus enlaces ese color al 35 %; Recibidos, las bandas y lo que llega a
 * ellas van en el gris de contexto: la banda se lee en su rótulo. Orden fijo (`layoutIterations: 0`), rótulos directos
 * con la cifra en el color del texto (nunca el de la serie), con un halo del color de la superficie, y sin arrastre. En un
 * lienzo estrecho (`media`, ≤ 480 px) el margen de los rótulos desaparece y van dentro del diagrama: Recibidos encima de
 * su nodo y bandas y resultados a la izquierda del suyo.
 */
export function opcionFlujo(d: MetricasImpacto, paleta: Pick<PaletaGraficas, 'categorica' | 'contexto' | 'texto' | 'fondo'>): EChartsCoreOption {
  const porBanda = totalesPorBanda(d);
  const porResultado = totalesPorResultado(d);
  const bandas = BANDAS.filter((b) => porBanda[b] > 0);
  const resultados = RESULTADOS.filter((r) => porResultado[r] > 0);
  const enlace = (color: string) => ({ color, opacity: OPACIDAD_ENLACE });
  return {
    tooltip: { trigger: 'item' },
    series: [
      {
        type: 'sankey',
        name: 'Recorrido de los reportes',
        left: 8,
        right: 184,
        top: 8,
        bottom: 8,
        nodeWidth: 16,
        nodeGap: 12,
        nodeAlign: 'justify',
        layoutIterations: 0,
        draggable: false,
        emphasis: { focus: 'adjacency', lineStyle: { opacity: 0.6 } },
        label: { color: paleta.texto, formatter: etiquetaNodo, textBorderColor: paleta.fondo, textBorderWidth: 3 },
        lineStyle: { curveness: 0.5 },
        data: [
          { name: NODO_RECIBIDOS, itemStyle: { color: paleta.contexto } },
          ...bandas.map((b) => ({ name: nodoBanda(b), itemStyle: { color: paleta.contexto } })),
          ...resultados.map((r) => ({ name: ETIQUETA_RESULTADO[r], itemStyle: { color: colorResultado(r, paleta) } })),
        ],
        links: [
          ...bandas.map((b) => ({ source: NODO_RECIBIDOS, target: nodoBanda(b), value: porBanda[b], lineStyle: enlace(paleta.contexto) })),
          ...flujoOrdenado(d).map((f) => ({
            source: nodoBanda(f.banda),
            target: ETIQUETA_RESULTADO[f.resultado],
            value: f.n,
            lineStyle: enlace(colorResultado(f.resultado, paleta)),
          })),
        ],
      },
    ],
    media: [
      {
        query: { maxWidth: ANCHO_ESTRECHO_SANKEY },
        option: {
          series: [
            {
              left: 8,
              right: 8,
              top: 28,
              levels: [
                { depth: 0, label: { position: [0, -20], align: 'left' } },
                { depth: 1, label: { position: 'left' } },
                { depth: 2, label: { position: 'left' } },
              ],
            },
          ],
        },
      },
    ],
  };
}

/** Resumen en texto del Sankey (`aria-label` de la gráfica). */
export function resumenFlujo(d: MetricasImpacto): string {
  const porBanda = totalesPorBanda(d);
  const porResultado = totalesPorResultado(d);
  const bandas = BANDAS.filter((b) => porBanda[b] > 0).map((b) => `${ETIQUETA_BANDA[b].toLowerCase()} ${entero(porBanda[b])}`);
  const resultados = RESULTADOS.filter((r) => porResultado[r] > 0).map((r) => `${ETIQUETA_RESULTADO[r].toLowerCase()} ${entero(porResultado[r])}`);
  return `${plural(d.universo.reportes, 'reporte recibido', 'reportes recibidos')}. Banda sugerida por la IA: ${bandas.join(', ') || 'ninguna'}. Resultado: ${resultados.join(', ') || 'ninguno'}.`;
}

export const COLUMNAS_FLUJO: readonly ColumnaTabla[] = [
  { clave: 'banda', etiqueta: 'Banda sugerida por la IA' },
  { clave: 'resultado', etiqueta: 'Resultado' },
  { clave: 'n', etiqueta: 'Reportes', formato: 'entero' },
  { clave: 'proporcion', etiqueta: 'Sobre la banda', formato: 'porcentaje' },
];

export function filasFlujo(d: MetricasImpacto): FilaTabla[] {
  const porBanda = totalesPorBanda(d);
  return flujoOrdenado(d).map((f) => ({ banda: ETIQUETA_BANDA[f.banda], resultado: ETIQUETA_RESULTADO[f.resultado], n: f.n, proporcion: f.n / porBanda[f.banda] }));
}

// ── Aprobación e indicadores ─────────────────────────────────────────────────────────────────

export interface AprobacionImpacto extends Fraccion {
  /** Devueltos del periodo: no son decisión final y quedan fuera del denominador. */
  readonly devueltos: number;
}

/** Aprobados / (aprobados + rechazados) del flujo con su IC de Wilson; los devueltos no cuentan. */
export function aprobacion(d: MetricasImpacto): AprobacionImpacto {
  const t = totalesPorResultado(d);
  return { ...fraccion(t.aprobado, t.aprobado + t.rechazado), devueltos: t.devuelto };
}

/** «66,7 %» o el texto de lo no calculable («No calculable (n = 0)»). */
export function valorFraccion(f: Fraccion): string {
  return f.valor === null ? f.texto : pct(f.valor);
}

/** «IC 95 %: 35,4 %–87,9 %» o vacío si no hay intervalo. */
export function textoIc(f: Fraccion): string {
  return f.ic95 ? `IC 95 %: ${pct(f.ic95.bajo)}–${pct(f.ic95.alto)}` : '';
}

/** Códigos por propuestos (de más a menos) y, a igualdad, por código. */
export function codigosOrdenados(d: MetricasImpacto): FilaCodigo[] {
  return [...d.infracciones.codigos].sort((a, b) => b.propuestos - a.propuestos || a.codigo.localeCompare(b.codigo));
}

export interface KpiImpacto {
  readonly testid: string;
  readonly etiqueta: string;
  readonly valor: string;
  readonly detalle: string;
  /** 0 < n < 30: la tarjeta lleva el chip «n pequeño». */
  readonly nPequeno: boolean;
}

/** Fila de indicadores (IM-02): reportes, autores, aprobación entre decididos, infracción más propuesta y placas legibles. */
export function kpisImpacto(d: MetricasImpacto, descripciones: ReadonlyMap<string, string>): KpiImpacto[] {
  const { universo, ciudadania, placas } = d;
  const tasa = aprobacion(d);
  const detalleTasa =
    tasa.valor === null
      ? 'Ningún reporte aprobado ni rechazado en el periodo'
      : [`${tasa.texto} decididos`, textoIc(tasa), tasa.devueltos ? `sin contar ${plural(tasa.devueltos, 'devuelto', 'devueltos')} (no es decisión final)` : ''].filter(Boolean).join(' · ');
  const principal = codigosOrdenados(d)[0];
  const conPropuesta = d.infracciones.codigos.reduce((s, c) => s + c.propuestos, 0);
  const lectura = fraccion(placas.con_placa, placas.vehiculos_objetivo);
  return [
    {
      testid: 'kpi-im-reportes',
      etiqueta: 'Reportes del periodo',
      valor: entero(universo.reportes),
      detalle: `${entero(universo.decididos)} con decisión humana`,
      nPequeno: false,
    },
    {
      testid: 'kpi-im-autores',
      etiqueta: 'Personas que reportaron',
      valor: entero(ciudadania.autores),
      detalle: `${plural(ciudadania.nuevos, 'nueva', 'nuevas')} · ${plural(ciudadania.recurrentes, 'recurrente', 'recurrentes')}`,
      nPequeno: false,
    },
    { testid: 'kpi-im-aprobacion', etiqueta: 'Aprobación entre decididos', valor: valorFraccion(tasa), detalle: detalleTasa, nPequeno: tasa.nPequeno },
    principal
      ? {
          testid: 'kpi-im-infraccion',
          etiqueta: 'Infracción más propuesta',
          valor: principal.codigo,
          detalle: [descripciones.get(principal.codigo) ?? '', `${entero(principal.propuestos)} de ${entero(conPropuesta)} reportes con propuesta de la IA`].filter(Boolean).join(' · '),
          nPequeno: false,
        }
      : {
          testid: 'kpi-im-infraccion',
          etiqueta: 'Infracción más propuesta',
          valor: 'Sin propuestas',
          detalle: `${plural(d.infracciones.sin_propuesta, 'reporte sin propuesta', 'reportes sin propuesta')} de código de la IA`,
          nPequeno: false,
        },
    {
      testid: 'kpi-im-placas',
      etiqueta: 'Placas legibles',
      valor: valorFraccion(lectura),
      detalle:
        lectura.valor === null
          ? 'Ningún vehículo objetivo detectado'
          : `${lectura.texto} vehículos objetivo con placa leída · ${textoIc(lectura)} · ${plural(placas.distintas, 'placa distinta', 'placas distintas')}`,
      nPequeno: lectura.nPequeno,
    },
  ];
}

// ── Infracciones ─────────────────────────────────────────────────────────────────────────────

/** Reportes del código con otro resultado (devuelto, duplicado, descartado o en proceso). */
export function otrosResultados(c: FilaCodigo): number {
  return Math.max(0, c.propuestos - c.aprobados - c.rechazados - c.en_espera);
}

type ClaveSerieInfraccion = 'aprobados' | 'rechazados' | 'en_espera' | 'otros';

interface SerieInfraccion {
  readonly clave: ClaveSerieInfraccion;
  readonly etiqueta: string;
  /** Índice de `--qx-grafica-N` (0..4) o `contexto`. */
  readonly color: number | 'contexto';
}

/** Series apiladas en orden fijo con el color de su resultado en la vista (`COLOR_RESULTADO`): g1, g2, g4 y contexto. */
export const SERIES_INFRACCIONES: readonly SerieInfraccion[] = [
  { clave: 'aprobados', etiqueta: 'Aprobados', color: COLOR_RESULTADO.aprobado! },
  { clave: 'rechazados', etiqueta: 'Rechazados', color: COLOR_RESULTADO.rechazado! },
  { clave: 'en_espera', etiqueta: 'En espera', color: COLOR_RESULTADO.en_espera! },
  { clave: 'otros', etiqueta: 'Otros resultados', color: 'contexto' },
];

const valorSerie = (c: FilaCodigo, clave: ClaveSerieInfraccion): number => (clave === 'otros' ? otrosResultados(c) : c[clave]);

/** Alto de la gráfica de infracciones: una fila de 36 px por código más ejes y leyenda. */
export function altoInfracciones(d: MetricasImpacto): number {
  return Math.max(160, 96 + d.infracciones.codigos.length * 36);
}

/**
 * Barras horizontales apiladas por código (IM-04), ordenadas por propuestos de arriba abajo. Barras ≤ 24 px con la
 * esquina de 4 px solo en el último tramo no nulo de cada código; tooltip del eje y la tabla con las cifras exactas.
 */
export function opcionInfracciones(d: MetricasImpacto, paleta: Pick<PaletaGraficas, 'categorica' | 'contexto'>): EChartsCoreOption {
  const codigos = codigosOrdenados(d);
  const radio = MARCAS.radioBarra;
  const clavesAlReves = SERIES_INFRACCIONES.map((s) => s.clave).reverse();
  const ultimaSerie = codigos.map((c) => clavesAlReves.find((clave) => valorSerie(c, clave) > 0) ?? null);
  return {
    tooltip: { trigger: 'axis', axisPointer: { type: 'shadow' } },
    grid: { left: 8, right: 16, top: 40, bottom: 8, containLabel: true },
    xAxis: { type: 'value', minInterval: 1, name: 'Reportes', nameLocation: 'end' },
    yAxis: { type: 'category', inverse: true, data: codigos.map((c) => c.codigo) },
    series: SERIES_INFRACCIONES.map((s) => ({
      name: s.etiqueta,
      type: 'bar',
      stack: 'propuestos',
      barMaxWidth: MARCAS.anchoBarraMax,
      itemStyle: { color: s.color === 'contexto' ? paleta.contexto : (paleta.categorica[s.color] ?? paleta.contexto) },
      data: codigos.map((c, i) => {
        const valor = valorSerie(c, s.clave);
        return ultimaSerie[i] === s.clave ? { value: valor, itemStyle: { borderRadius: [0, radio, radio, 0] } } : valor;
      }),
    })),
  };
}

export function resumenInfracciones(d: MetricasImpacto): string {
  const codigos = codigosOrdenados(d).map((c) => `${c.codigo} ${entero(c.propuestos)} (${plural(c.aprobados, 'aprobado', 'aprobados')})`);
  return `Reportes por código propuesto por la IA, de más a menos: ${codigos.join(', ')}. ${plural(d.infracciones.sin_propuesta, 'reporte sin propuesta', 'reportes sin propuesta')}.`;
}

export const COLUMNAS_INFRACCIONES: readonly ColumnaTabla[] = [
  { clave: 'codigo', etiqueta: 'Código' },
  { clave: 'descripcion', etiqueta: 'Descripción del catálogo' },
  { clave: 'propuestos', etiqueta: 'Propuestos por la IA', formato: 'entero' },
  { clave: 'aprobados', etiqueta: 'Aprobados', formato: 'entero' },
  { clave: 'rechazados', etiqueta: 'Rechazados', formato: 'entero' },
  { clave: 'en_espera', etiqueta: 'En espera', formato: 'entero' },
  { clave: 'otros', etiqueta: 'Otros resultados', formato: 'entero' },
  { clave: 'confirmados', etiqueta: 'Aprobados con este código', formato: 'entero' },
  { clave: 'aprobacion', etiqueta: 'Aprobación entre decididos', formato: 'porcentaje' },
  { clave: 'aprobacion_ic', etiqueta: 'Aprobados de decididos · IC 95 % (Wilson)' },
];

/** «3 de 4 · IC 95 %: 30,1 %–95,4 % · n pequeño»; sin decididos, «No calculable (n = 0)». */
export function textoAprobacionIc(f: Fraccion): string {
  return f.valor === null ? f.texto : `${f.texto} · ${textoIc(f)}${sufijoNPequeno(f)}`;
}

export function filasInfracciones(d: MetricasImpacto, descripciones: ReadonlyMap<string, string>): FilaTabla[] {
  return codigosOrdenados(d).map((c) => ({
    codigo: c.codigo,
    descripcion: descripciones.get(c.codigo) ?? null,
    propuestos: c.propuestos,
    aprobados: c.aprobados,
    rechazados: c.rechazados,
    en_espera: c.en_espera,
    otros: otrosResultados(c),
    confirmados: c.confirmados,
    aprobacion: fraccion(c.aprobados, c.aprobados + c.rechazados).valor,
    aprobacion_ic: textoAprobacionIc(fraccion(c.aprobados, c.aprobados + c.rechazados)),
  }));
}

// ── Vehículos ────────────────────────────────────────────────────────────────────────────────

const TIPOS_VEHICULO = ['carro', 'moto', 'taxi', 'bus', 'camion', 'bicicleta', 'otro'] as const;

export const ETIQUETA_TIPO_VEHICULO: Readonly<Record<Declarado | Detectado, string>> = {
  carro: 'Carro',
  moto: 'Moto',
  taxi: 'Taxi',
  bus: 'Bus',
  camion: 'Camión',
  bicicleta: 'Bicicleta',
  otro: 'Otro',
  no_declarado: 'No declarado',
  no_detectado: 'No detectado',
};

export interface EjesMatriz {
  readonly filas: readonly EjeMatriz[];
  readonly columnas: readonly EjeMatriz[];
}

/**
 * Ejes de la matriz declarado × detectado (IM-05): los tipos que aparecen en cualquiera de los dos lados, en el mismo
 * orden en filas y columnas (la diagonal son las coincidencias), más «No declarado» / «No detectado» si aparecen.
 */
export function ejesVehiculos(d: MetricasImpacto): EjesMatriz {
  const tipos = TIPOS_VEHICULO.filter((t) => d.vehiculos.some((v) => v.declarado === t || v.detectado === t));
  const eje = (clave: Declarado | Detectado): EjeMatriz => ({ clave, etiqueta: ETIQUETA_TIPO_VEHICULO[clave] });
  return {
    filas: [...tipos, ...(d.vehiculos.some((v) => v.declarado === 'no_declarado') ? (['no_declarado'] as const) : [])].map(eje),
    columnas: [...tipos, ...(d.vehiculos.some((v) => v.detectado === 'no_detectado') ? (['no_detectado'] as const) : [])].map(eje),
  };
}

export function valoresVehiculos(d: MetricasImpacto, ejes: EjesMatriz): ValorMatriz[][] {
  return valoresMatriz(
    d.vehiculos.map((v) => ({ fila: v.declarado, columna: v.detectado, valor: v.n })),
    ejes.filas,
    ejes.columnas,
  );
}

/** Coincidencia del tipo declarado con el detectado, solo entre los reportes que tienen los dos. */
export function concordanciaVehiculos(d: MetricasImpacto): Fraccion {
  const comparables = d.vehiculos.filter((v) => v.declarado !== 'no_declarado' && v.detectado !== 'no_detectado');
  const coinciden = comparables.filter((v) => v.declarado === v.detectado).reduce((s, v) => s + v.n, 0);
  return fraccion(
    coinciden,
    comparables.reduce((s, v) => s + v.n, 0),
  );
}

// ── Ciudadanía ───────────────────────────────────────────────────────────────────────────────

export const ETIQUETA_TRAMO_AUTOR: Readonly<Record<TramoAutor, string>> = {
  '1': '1 reporte',
  '2-3': '2 a 3 reportes',
  '4-9': '4 a 9 reportes',
  '10+': '10 o más reportes',
};

/** Aprobación del tramo: aprobados / (aprobados + rechazados). */
export function aprobacionTramo(t: FilaTramo): Fraccion {
  return fraccion(t.aprobados, t.aprobados + t.rechazados);
}

/**
 * Intervalos de la aprobación por tramo de actividad (¿quien más reporta tiene más aprobaciones?): punto e IC de Wilson,
 * «x de n» y, sin decisiones, lo no calculable en texto (sin punto).
 */
export function intervalosTramos(d: MetricasImpacto): FilaIntervalos[] {
  return d.ciudadania.tramos.map((t) => {
    const f = aprobacionTramo(t);
    const marca = { serie: 0 as const, punto: f.valor, desde: f.ic95?.bajo ?? null, hasta: f.ic95?.alto ?? null };
    const texto = f.valor === null ? `${f.texto} · ${plural(t.autores, 'autor', 'autores')}` : `${textoMarca(marca, 'porcentaje')} · ${f.texto}${f.nPequeno ? ' · n pequeño' : ''}`;
    return { clave: t.tramo, etiqueta: ETIQUETA_TRAMO_AUTOR[t.tramo], marcas: [marca], texto };
  });
}

export const COLUMNAS_TRAMOS: readonly ColumnaTabla[] = [
  { clave: 'tramo', etiqueta: 'Reportes por persona en el periodo' },
  { clave: 'autores', etiqueta: 'Personas', formato: 'entero' },
  { clave: 'reportes', etiqueta: 'Reportes', formato: 'entero' },
  { clave: 'aprobados', etiqueta: 'Aprobados', formato: 'entero' },
  { clave: 'rechazados', etiqueta: 'Rechazados', formato: 'entero' },
  { clave: 'aprobacion', etiqueta: 'Aprobación', formato: 'porcentaje' },
  { clave: 'ic95', etiqueta: 'IC 95 % (Wilson)' },
];

export function filasTramos(d: MetricasImpacto): FilaTabla[] {
  return d.ciudadania.tramos.map((t) => {
    const f = aprobacionTramo(t);
    return {
      tramo: ETIQUETA_TRAMO_AUTOR[t.tramo],
      autores: t.autores,
      reportes: t.reportes,
      aprobados: t.aprobados,
      rechazados: t.rechazados,
      aprobacion: f.valor,
      ic95: f.ic95 ? `${pct(f.ic95.bajo)}–${pct(f.ic95.alto)}${sufijoNPequeno(f)}` : null,
    };
  });
}

export interface ParteReparto {
  readonly etiqueta: string;
  readonly n: number;
  /** «4 (33,3 %)», o solo la cifra si el total es 0. */
  readonly texto: string;
}

function parte(etiqueta: string, n: number, total: number): ParteReparto {
  return { etiqueta, n, texto: total > 0 ? `${entero(n)} (${pct(n / total)})` : entero(n) };
}

/** Cuentas anónimas y registradas de los autores, según el estado actual de su cuenta. */
export function repartoCuentas(d: MetricasImpacto): ParteReparto[] {
  const { autores, anonimas, registradas } = d.ciudadania;
  return [parte('Cuentas anónimas', anonimas, autores), parte('Cuentas registradas', registradas, autores)];
}

/** Personas nuevas y recurrentes (con algún reporte antes del periodo, de cualquier origen y ciudad). */
export function repartoNuevos(d: MetricasImpacto): ParteReparto[] {
  const { autores, nuevos, recurrentes } = d.ciudadania;
  return [parte('Nuevas en el periodo', nuevos, autores), parte('Recurrentes', recurrentes, autores)];
}

/** Reportes con relato del ciudadano y con tipo de vehículo declarado, sobre los reportes del periodo. */
export function repartoRelato(d: MetricasImpacto): ParteReparto[] {
  const { con_relato, con_tipo_declarado } = d.ciudadania;
  return [parte('Con relato del ciudadano', con_relato, d.universo.reportes), parte('Con tipo de vehículo declarado', con_tipo_declarado, d.universo.reportes)];
}

export const COLUMNAS_AVISOS: readonly ColumnaTabla[] = [
  { clave: 'version', etiqueta: 'Versión del aviso legal aceptado' },
  { clave: 'reportes', etiqueta: 'Reportes', formato: 'entero' },
  { clave: 'proporcion', etiqueta: 'Sobre los reportes del periodo', formato: 'porcentaje' },
];

export function filasAvisos(d: MetricasImpacto): FilaTabla[] {
  const total = d.universo.reportes;
  return d.ciudadania.avisos.map((a) => ({ version: a.version, reportes: a.reportes, proporcion: total > 0 ? a.reportes / total : null }));
}

// ── Placas (solo cantidades) ─────────────────────────────────────────────────────────────────

export const ETIQUETA_TRAMO_PLACA: Readonly<Record<TramoPlaca, string>> = {
  '1': 'Placas con 1 reporte',
  '2': 'Placas con 2 reportes',
  '3+': 'Placas con 3 o más reportes',
};

export const COLUMNAS_REINCIDENCIA: readonly ColumnaTabla[] = [
  { clave: 'tramo', etiqueta: 'Reportes de la misma placa' },
  { clave: 'placas', etiqueta: 'Placas', formato: 'entero' },
  { clave: 'proporcion', etiqueta: 'Sobre las placas distintas', formato: 'porcentaje' },
];

export function filasReincidencia(d: MetricasImpacto): FilaTabla[] {
  const distintas = d.placas.distintas;
  return d.placas.reincidencia.map((r) => ({ tramo: ETIQUETA_TRAMO_PLACA[r.tramo], placas: r.placas, proporcion: distintas > 0 ? r.placas / distintas : null }));
}

/** A14: pares de autor y placa con dos o más reportes, solo como conteo y con lo que puede significar. */
export function textoA14(n: number): string {
  if (n === 0) return 'Ninguna persona reportó la misma placa dos o más veces en el periodo.';
  return `${plural(n, 'par', 'pares')} de persona y placa con dos o más reportes en el periodo. Puede ser el seguimiento legítimo de un mismo vehículo o un posible hostigamiento a ese vehículo: revisa esos reportes en la bandeja antes de decidir.`;
}

/** Alcance de la lectura de placas del vehículo objetivo. */
export function alcanceLectura(d: MetricasImpacto): string {
  const { vehiculos_objetivo, con_placa, distintas } = d.placas;
  if (vehiculos_objetivo === 0) return 'Ningún reporte del periodo tiene un vehículo objetivo detectado: no hay placas que leer.';
  const f = fraccion(con_placa, vehiculos_objetivo);
  const tasa = f.valor === null ? 'no calculable' : `${pct(f.valor)}; ${textoIc(f)}${sufijoNPequeno(f)}`;
  return `${entero(con_placa)} de ${entero(vehiculos_objetivo)} vehículos objetivo con placa leída (${tasa}); ${plural(distintas, 'placa distinta', 'placas distintas')}. La purga anula la placa, así que estas cifras bajan con la retención.`;
}

// ── Decisiones ───────────────────────────────────────────────────────────────────────────────

export const CLAVE_SIN_MOTIVO = 'sin_motivo';

export const ETIQUETA_VIA: Readonly<Record<Via, string>> = { backoffice: 'Backoffice', mcp: 'Integración MCP', api: 'API de integración' };
const VIAS: readonly Via[] = ['backoffice', 'mcp', 'api'];

/** Acción × categoría de motivo (IM-08): las cuatro acciones y las categorías que aparecen, más «Sin motivo» si lo hay. */
export function ejesDecisiones(d: MetricasImpacto): EjesMatriz {
  const motivos = CATEGORIAS_MOTIVO.filter((m) => d.decisiones.some((x) => x.categoria_motivo === m)).map((m) => ({ clave: m, etiqueta: ETIQUETA_CATEGORIA[m] }));
  const sinMotivo = d.decisiones.some((x) => x.categoria_motivo === null) ? [{ clave: CLAVE_SIN_MOTIVO, etiqueta: 'Sin motivo (no se exige)' }] : [];
  return { filas: ACCIONES.map((a) => ({ clave: a, etiqueta: ETIQUETA_ACCION[a] })), columnas: [...motivos, ...sinMotivo] };
}

/** Decisiones por acción y motivo, sumadas sobre las vías. */
export function valoresDecisiones(d: MetricasImpacto, ejes: EjesMatriz): ValorMatriz[][] {
  const suma = new Map<string, number>();
  for (const x of d.decisiones) {
    const clave = JSON.stringify([x.accion, x.categoria_motivo ?? CLAVE_SIN_MOTIVO]);
    suma.set(clave, (suma.get(clave) ?? 0) + x.n);
  }
  const conteos = [...suma].map(([clave, valor]) => {
    const [fila, columna] = JSON.parse(clave) as [string, string];
    return { fila, columna, valor };
  });
  return valoresMatriz(conteos, ejes.filas, ejes.columnas);
}

export function totalDecisiones(d: MetricasImpacto): number {
  return d.decisiones.reduce((s, x) => s + x.n, 0);
}

export const COLUMNAS_VIAS: readonly ColumnaTabla[] = [
  { clave: 'via', etiqueta: 'Vía de la decisión' },
  { clave: 'decisiones', etiqueta: 'Decisiones', formato: 'entero' },
  { clave: 'proporcion', etiqueta: 'Sobre todas las decisiones', formato: 'porcentaje' },
];

/** Reparto de las decisiones por vía (solo las vías usadas). */
export function filasVias(d: MetricasImpacto): FilaTabla[] {
  const total = totalDecisiones(d);
  return VIAS.flatMap((v) => {
    const n = d.decisiones.filter((x) => x.via === v).reduce((s, x) => s + x.n, 0);
    return n > 0 ? [{ via: ETIQUETA_VIA[v], decisiones: n, proporcion: n / total }] : [];
  });
}

// ── Errores ──────────────────────────────────────────────────────────────────────────────────

/** Mensaje de un error de lectura por su código `MET-*` (nunca el texto de la base). */
export function mensajeErrorImpacto(codigo: string): string {
  switch (codigo) {
    case 'MET-NO-DISPONIBLE':
      return 'Esta vista necesita la función metricas_impacto de la base, que aún no está disponible en este entorno.';
    case 'MET-ROL':
      return 'Tu cuenta no tiene permiso para ver estas métricas: son de validación y administración.';
    case 'MET-CONTRATO':
      return 'La respuesta de la base no cumple el contrato metricas_impacto.v1 o no corresponde a lo pedido: no se muestra.';
    case 'MET-RANGO':
      return 'Revisa el periodo: de 1 a 366 días y la fecha inicial igual o anterior a la final.';
    case 'MET-FILTRO':
      return 'Revisa los filtros: el origen es real o simulado y la ciudad, una de la lista.';
    case 'MET-RED':
      return 'No pudimos conectar con el servidor. Inténtalo de nuevo.';
    default:
      return 'No pudimos leer las métricas de impacto. Inténtalo de nuevo; si persiste, informa el código.';
  }
}

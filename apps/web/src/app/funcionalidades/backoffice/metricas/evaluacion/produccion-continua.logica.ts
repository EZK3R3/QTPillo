import type { MetricasEvaluacionContinuaV1 } from '@contratos/generated/ts/metricas_evaluacion_continua.v1';
import type { EChartsCoreOption } from 'echarts/core';

import { formatearMs, formatearValor, type FilaIntervalos } from '../../../../compartido/graficas/intervalos.logica';
import type { EjeMatriz } from '../../../../compartido/graficas/matriz-calor.logica';
import type { ColumnaTabla, FilaTabla } from '../../../../compartido/graficas/tabla-datos.component';
import { MARCAS } from '../../../../compartido/graficas/tema-graficas';
import { ETIQUETA_FAMILIA } from '../../../../compartido/ui/score-card.logica';
import { formatearNumero } from '../../../../compartido/ui/formato-es-co';
import { ETIQUETA_ETAPA } from '../../expediente/trazabilidad.logica';
import { ETIQUETA_FUENTE } from '../../propuestas.logica';
import { fraccion, sufijoNPequeno, textoFraccion, type Fraccion } from '../estadistica.logica';
import { esRechazoPorFraude, type SospechaProduccion } from './produccion.logica';
import type { UmbralesSimulados, UmbralesVigentes } from './simulador.logica';

/**
 * Presentación de la evaluación continua (`metricas_evaluacion_continua.v1`) en la subpestaña Producción: histograma del
 * score por resultado con los umbrales (vigente sólido, simulado discontinuo, zona de descarte), intervalos de la sospecha,
 * matriz propuesto × confirmado, latencias por etapa, salud de las señales, guardrails, costo y lectura de placa. Cada
 * gráfica tiene sus filas de tabla; los colores salen de los tokens (`--qx-grafica-*`), nunca de un literal. Funciones
 * puras.
 */

export type ContinuaV1 = MetricasEvaluacionContinuaV1;
type BinTriage = ContinuaV1['triage'][number];

// ── Triage ──────────────────────────────────────────────────────────────────────────────────

/** Grupo del histograma: el color sigue al grupo en orden fijo (g1..g4 y el gris de contexto). */
export type GrupoTriage = 'aprobado' | 'rechazo_fraude' | 'otra_decision' | 'pendiente' | 'automatico';

export const GRUPOS_TRIAGE: readonly { readonly id: GrupoTriage; readonly etiqueta: string }[] = [
  { id: 'aprobado', etiqueta: 'Aprobado' },
  { id: 'rechazo_fraude', etiqueta: 'Rechazado por manipulación' },
  { id: 'otra_decision', etiqueta: 'Otra decisión humana' },
  { id: 'pendiente', etiqueta: 'En espera o en proceso' },
  { id: 'automatico', etiqueta: 'Descartado o duplicado por la IA' },
];

export function grupoTriage(b: Pick<BinTriage, 'resultado' | 'motivo'>): GrupoTriage {
  switch (b.resultado) {
    case 'aprobado':
      return 'aprobado';
    case 'rechazado':
      return esRechazoPorFraude(b) ? 'rechazo_fraude' : 'otra_decision';
    case 'devuelto':
    case 'duplicado_humano':
      return 'otra_decision';
    case 'en_espera':
    case 'en_proceso':
      return 'pendiente';
    default:
      return 'automatico';
  }
}

/** Tramos de 5 puntos sobre 0..100; el último (95–100) incluye el 100. */
export const ANCHO_TRAMO = 5;
export const TRAMOS_TRIAGE = 20;

export function tramoDe(score: number): number {
  return Math.min(TRAMOS_TRIAGE - 1, Math.max(0, Math.floor(score / ANCHO_TRAMO)));
}

export function etiquetaTramo(indice: number): string {
  const desde = indice * ANCHO_TRAMO;
  return `${desde}–${indice === TRAMOS_TRIAGE - 1 ? 100 : desde + ANCHO_TRAMO - 1}`;
}

export interface TramoTriage {
  readonly indice: number;
  readonly etiqueta: string;
  readonly porGrupo: Readonly<Record<GrupoTriage, number>>;
  readonly total: number;
}

const ceroPorGrupo = (): Record<GrupoTriage, number> => ({ aprobado: 0, rechazo_fraude: 0, otra_decision: 0, pendiente: 0, automatico: 0 });

/** Los 20 tramos con los reportes de cada grupo (una combinación ausente vale 0, como dice el contrato). */
export function tramosTriage(triage: readonly BinTriage[]): TramoTriage[] {
  const conteos = Array.from({ length: TRAMOS_TRIAGE }, ceroPorGrupo);
  for (const b of triage) conteos[tramoDe(b.score)]![grupoTriage(b)] += b.n;
  return conteos.map((porGrupo, indice) => ({
    indice,
    etiqueta: etiquetaTramo(indice),
    porGrupo,
    total: Object.values(porGrupo).reduce((s, n) => s + n, 0),
  }));
}

export const COLUMNAS_TRIAGE: readonly ColumnaTabla[] = [
  { clave: 'tramo', etiqueta: 'Tramo de score' },
  ...GRUPOS_TRIAGE.map((g): ColumnaTabla => ({ clave: g.id, etiqueta: g.etiqueta, formato: 'entero' })),
  { clave: 'total', etiqueta: 'Total', formato: 'entero' },
];

/** Filas de la tabla del histograma: solo los tramos con reportes (sin filas de ceros). */
export function filasTriage(triage: readonly BinTriage[]): FilaTabla[] {
  return tramosTriage(triage)
    .filter((t) => t.total > 0)
    .map((t) => ({ tramo: t.etiqueta, ...t.porGrupo, total: t.total }));
}

export interface EstiloTriage {
  /** `--qx-grafica-contexto`: la serie automática y las líneas de umbral. */
  readonly contexto: string;
  /** `--qx-text-muted`: etiquetas de las líneas y de la zona. */
  readonly texto: string;
  /** `--qx-bg-sunken`: la zona de descarte, a opacidad baja. */
  readonly zona: string;
}

/** Umbral en es-CO: entero sin decimales («40») y con uno si el perfil no es entero («40,5»). */
export function textoUmbral(valor: number): string {
  return formatearNumero(valor, Number.isInteger(valor) ? 0 : 1);
}

/** Opacidad de la zona de descarte: queda cerca de la superficie y las barras conservan su contraste. */
export const OPACIDAD_ZONA_DESCARTE = 0.55;

/**
 * Histograma apilado por resultado en tramos de 5 sobre un eje numérico 0..100, con la zona de descarte (bajo simulado)
 * en `--qx-bg-sunken`, los umbrales vigentes con línea continua y los simulados, si difieren, discontinua. `conZona`
 * falso omite la zona (su `markArea` aún no está registrado en ECharts). Barras de hasta 24 px con la esquina de 4 px
 * solo en el extremo de cada pila (el último grupo no nulo del tramo), nunca entre tramos apilados.
 */
export function opcionTriage(
  triage: readonly BinTriage[],
  vigente: UmbralesVigentes | null,
  simulado: UmbralesSimulados | null,
  estilo: EstiloTriage,
  conZona = true,
): EChartsCoreOption {
  const tramos = tramosTriage(triage);
  const radio = MARCAS.radioBarra;
  const gruposAlReves = [...GRUPOS_TRIAGE].reverse();
  const tope = tramos.map((t) => gruposAlReves.find((g) => t.porGrupo[g.id] > 0)?.id ?? null);
  const linea = (nombre: string, valor: number, tipo: 'solid' | 'dashed') => ({
    xAxis: valor,
    name: nombre,
    lineStyle: { color: estilo.contexto, type: tipo, width: tipo === 'solid' ? 2 : 1.5 },
    label: { formatter: nombre, color: estilo.texto, position: 'insideEndTop' },
  });
  const lineas = [
    ...(vigente ? [linea(`Bajo vigente ${textoUmbral(vigente.bajoPerfil)}`, vigente.bajoPerfil, 'solid'), linea(`Alto vigente ${textoUmbral(vigente.altoPerfil)}`, vigente.altoPerfil, 'solid')] : []),
    ...(simulado && simulado.bajo !== vigente?.bajo ? [linea(`Bajo simulado ${simulado.bajo}`, simulado.bajo, 'dashed')] : []),
    ...(simulado && simulado.alto !== vigente?.alto ? [linea(`Alto simulado ${simulado.alto}`, simulado.alto, 'dashed')] : []),
  ];
  const bajoZona = simulado?.bajo ?? vigente?.bajo ?? null;
  const marcas = {
    ...(lineas.length ? { markLine: { symbol: 'none', silent: true, data: lineas } } : {}),
    ...(conZona && bajoZona !== null && bajoZona > 0
      ? {
          markArea: {
            silent: true,
            itemStyle: { color: estilo.zona, opacity: OPACIDAD_ZONA_DESCARTE },
            label: { color: estilo.texto, position: 'insideTop' },
            data: [[{ xAxis: 0, name: 'Descarte automático' }, { xAxis: bajoZona }]],
          },
        }
      : {}),
  };
  return {
    tooltip: { trigger: 'axis' },
    xAxis: { type: 'value', min: 0, max: 100, interval: 10, name: 'Score' },
    yAxis: { type: 'value', minInterval: 1, name: 'Reportes' },
    series: GRUPOS_TRIAGE.map((g, i) => ({
      name: g.etiqueta,
      type: 'bar',
      stack: 'triage',
      barMaxWidth: MARCAS.anchoBarraMax,
      ...(g.id === 'automatico' ? { itemStyle: { color: estilo.contexto } } : {}),
      data: tramos.map((t, j) => {
        const punto = [t.indice * ANCHO_TRAMO + ANCHO_TRAMO / 2, t.porGrupo[g.id]];
        return tope[j] === g.id ? { value: punto, itemStyle: { borderRadius: [radio, radio, 0, 0] } } : punto;
      }),
      ...(i === 0 ? marcas : {}),
    })),
  };
}

/** Resumen en texto del histograma (etiqueta accesible de la gráfica). */
export function resumenTriage(triage: readonly BinTriage[], vigente: UmbralesVigentes | null, simulado: UmbralesSimulados | null): string {
  const total = triage.reduce((s, b) => s + b.n, 0);
  const umbrales = vigente ? `; umbrales vigentes: bajo ${textoUmbral(vigente.bajoPerfil)} y alto ${textoUmbral(vigente.altoPerfil)}` : '';
  const sim = simulado ? `; simulados: bajo ${simulado.bajo} y alto ${simulado.alto}` : '';
  return `Histograma del score vigente de ${formatearNumero(total, 0)} reportes en tramos de 5 puntos, apilado por resultado${umbrales}${sim}.`;
}

// ── Sospecha ─────────────────────────────────────────────────────────────────────────────────

/** «66,7 % (IC 95 %: 20,8 %–93,9 %) · 2 de 3 · n pequeño»: valor, IC de Wilson, x de n y el chip en texto. */
const pctTexto = (f: Fraccion): string =>
  f.valor === null || !f.ic95
    ? f.texto
    : `${formatearValor(f.valor, 'porcentaje')} (IC 95 %: ${formatearValor(f.ic95.bajo, 'porcentaje')}–${formatearValor(f.ic95.alto, 'porcentaje')}) · ${f.texto}${sufijoNPequeno(f)}`;

/** Precisión y recall de la sospecha como intervalos (punto + IC de Wilson); precisión g1, recall g2. */
export function filasSospecha(s: SospechaProduccion): FilaIntervalos[] {
  const fila = (clave: string, etiqueta: string, f: Fraccion, serie: 0 | 1): FilaIntervalos => ({
    clave,
    etiqueta,
    marcas: [{ serie, punto: f.valor, desde: f.ic95?.bajo ?? null, hasta: f.ic95?.alto ?? null }],
    texto: pctTexto(f),
  });
  return [fila('precision', 'Precisión', s.precision, 0), fila('recall', 'Recall', s.recall, 1)];
}

// ── Código ──────────────────────────────────────────────────────────────────────────────────

export interface MatrizCodigos {
  readonly filas: readonly EjeMatriz[];
  readonly columnas: readonly EjeMatriz[];
  readonly valores: readonly (readonly number[])[];
}

const SIN_PROPUESTA = 'sin-propuesta';

/**
 * Matriz propuesto (filas, con «Sin propuesta» al final) × confirmado (columnas), sumando las fuentes; la diagonal son
 * los aciertos. `null` sin aprobaciones con código.
 */
export function matrizCodigos(c: ContinuaV1['clasificacion']): MatrizCodigos | null {
  if (!c.pares.length) return null;
  const ordenar = (valores: Iterable<string>) => [...new Set(valores)].sort();
  const propuestos = ordenar(c.pares.flatMap((p) => (p.propuesto === null ? [] : [p.propuesto])));
  const confirmados = ordenar(c.pares.map((p) => p.confirmado));
  const sinPropuesta = c.pares.some((p) => p.propuesto === null);
  const filas: EjeMatriz[] = [...propuestos.map((k) => ({ clave: k, etiqueta: k })), ...(sinPropuesta ? [{ clave: SIN_PROPUESTA, etiqueta: 'Sin propuesta' }] : [])];
  const valores = filas.map((f) =>
    confirmados.map((k) => c.pares.filter((p) => (p.propuesto ?? SIN_PROPUESTA) === f.clave && p.confirmado === k).reduce((s, p) => s + p.n, 0)),
  );
  return { filas, columnas: confirmados.map((k) => ({ clave: k, etiqueta: k })), valores };
}

export const COLUMNAS_CODIGO_FUENTE: readonly ColumnaTabla[] = [
  { clave: 'fuente', etiqueta: 'Fuente de la propuesta' },
  { clave: 'aprobaciones', etiqueta: 'Aprobaciones', formato: 'entero' },
  { clave: 'coinciden', etiqueta: 'Coincide el código', formato: 'entero' },
  { clave: 'exactitud', etiqueta: 'Exactitud' },
];

/** Exactitud del código por fuente de la propuesta que tuvo a la vista la decisión («Sin propuesta» sin exactitud). */
export function filasCodigoPorFuente(c: ContinuaV1['clasificacion']): FilaTabla[] {
  const grupos = new Map<string, { aprobaciones: number; coinciden: number }>();
  for (const p of c.pares) {
    const clave = p.fuente ?? SIN_PROPUESTA;
    const g = grupos.get(clave) ?? { aprobaciones: 0, coinciden: 0 };
    grupos.set(clave, { aprobaciones: g.aprobaciones + p.n, coinciden: g.coinciden + (p.propuesto !== null && p.propuesto === p.confirmado ? p.n : 0) });
  }
  return [...grupos.entries()]
    .sort(([a], [b]) => (a === SIN_PROPUESTA ? 1 : b === SIN_PROPUESTA ? -1 : a.localeCompare(b)))
    .map(([clave, g]) => ({
      fuente: clave === SIN_PROPUESTA ? 'Sin propuesta a la vista' : ETIQUETA_FUENTE[clave as keyof typeof ETIQUETA_FUENTE],
      aprobaciones: g.aprobaciones,
      coinciden: clave === SIN_PROPUESTA ? null : g.coinciden,
      exactitud: clave === SIN_PROPUESTA ? 'No aplica' : pctTexto(fraccion(g.coinciden, g.aprobaciones)),
    }));
}

// ── Etapas ──────────────────────────────────────────────────────────────────────────────────

export const ETIQUETA_OMISION_ETAPA: Readonly<Record<ContinuaV1['etapas'][number]['omisiones'][number]['motivo'], string>> = {
  sin_sospecha_previa: 'Sin sospecha previa',
  fuente_externa_no_disponible: 'Fuente externa no disponible',
  dato_ausente: 'Dato ausente',
  no_aplica: 'No aplica',
  desactivada_por_configuracion: 'Desactivada por configuración',
  senal_bloqueante_no_calculable: 'Señal bloqueante no calculable',
  recurso_no_accesible: 'Recurso no accesible',
};

const ordenarEtapas = (etapas: ContinuaV1['etapas']) => [...etapas].sort((a, b) => a.orden - b.orden || a.etapa.localeCompare(b.etapa));

function textoMancuerna(p50: number | null, p95: number | null): string {
  if (p50 === null) return 'Sin ejecuciones correctas';
  return p95 === null ? `p50 ${formatearMs(p50)}` : `p50 ${formatearMs(p50)} · p95 ${formatearMs(p95)}`;
}

/** Mancuernas p50 (relleno) – p95 (hueco) por etapa en su orden típico, y al final el análisis completo. */
export function filasIntervalosEtapas(etapas: ContinuaV1['etapas'], total: ContinuaV1['total']): FilaIntervalos[] {
  const fila = (clave: string, etiqueta: string, p50: number | null, p95: number | null, nota: string): FilaIntervalos => ({
    clave,
    etiqueta,
    marcas: p50 === null ? [] : [{ serie: 0, punto: p50, desde: p50, hasta: p95 ?? p50 }, ...(p95 === null ? [] : [{ serie: 0 as const, punto: p95, hueco: true }])],
    texto: `${textoMancuerna(p50, p95)} · ${nota}`,
  });
  return [
    ...ordenarEtapas(etapas).map((e) => fila(e.etapa, ETIQUETA_ETAPA[e.etapa], e.p50_ms, e.p95_ms, `${formatearNumero(e.ok, 0)} de ${formatearNumero(e.corridas, 0)} correctas`)),
    ...(total.corridas > 0 ? [fila('total', 'Análisis completo', total.p50_ms, total.p95_ms, `${formatearNumero(total.corridas, 0)} análisis`)] : []),
  ];
}

export const COLUMNAS_ETAPAS: readonly ColumnaTabla[] = [
  { clave: 'etapa', etiqueta: 'Etapa' },
  { clave: 'orden', etiqueta: 'Orden', formato: 'entero' },
  { clave: 'corridas', etiqueta: 'Corridas', formato: 'entero' },
  { clave: 'ok', etiqueta: 'Correctas', formato: 'entero' },
  { clave: 'omitidas', etiqueta: 'Omitidas', formato: 'entero' },
  { clave: 'fallidas', etiqueta: 'Fallidas', formato: 'entero' },
  { clave: 'p50', etiqueta: 'p50', formato: 'ms' },
  { clave: 'p95', etiqueta: 'p95', formato: 'ms' },
  { clave: 'omisiones', etiqueta: 'Omisiones por motivo' },
];

export function filasEtapas(etapas: ContinuaV1['etapas']): FilaTabla[] {
  return ordenarEtapas(etapas).map((e) => ({
    etapa: ETIQUETA_ETAPA[e.etapa],
    orden: e.orden,
    corridas: e.corridas,
    ok: e.ok,
    omitidas: e.omitidas,
    fallidas: e.fallidas,
    p50: e.p50_ms === null ? null : Math.round(e.p50_ms),
    p95: e.p95_ms === null ? null : Math.round(e.p95_ms),
    omisiones: e.omisiones.length ? e.omisiones.map((o) => `${ETIQUETA_OMISION_ETAPA[o.motivo]}: ${formatearNumero(o.n, 0)}`).join('; ') : '—',
  }));
}

// ── Señales ─────────────────────────────────────────────────────────────────────────────────

export const ETIQUETA_POLITICA: Readonly<Record<ContinuaV1['senales'][number]['politica'], string>> = {
  bloqueante: 'Bloqueante',
  degradante: 'Degradante',
  informativa: 'Informativa',
};

export const COLUMNAS_SENALES: readonly ColumnaTabla[] = [
  { clave: 'familia', etiqueta: 'Familia' },
  { clave: 'clave', etiqueta: 'Señal' },
  { clave: 'politica', etiqueta: 'Política efectiva' },
  { clave: 'mediciones', etiqueta: 'Mediciones', formato: 'entero' },
  { clave: 'evaluadas', etiqueta: 'Evaluadas', formato: 'entero' },
  { clave: 'omitidas', etiqueta: 'Omitidas', formato: 'entero' },
  { clave: 'fallidas', etiqueta: 'Fallidas', formato: 'entero' },
  { clave: 'sombra', etiqueta: 'En sombra', formato: 'entero' },
  { clave: 'vetos', etiqueta: 'Vetos (evidencias)', formato: 'entero' },
  { clave: 'p50', etiqueta: 'Puntaje p50' },
  { clave: 'aprobados', etiqueta: 'Aprobados: reportes · p50' },
  { clave: 'rechazados', etiqueta: 'Rechazados por manipulación: reportes · p50' },
];

const puntaje = (v: number | null): string => (v === null ? '—' : formatearNumero(v, 1));

/**
 * Salud de las señales: política efectiva del perfil más reciente, mediciones (las que no son evaluadas, omitidas ni
 * fallidas son mediciones en sombra), vetos por evidencia y el puntaje p50 general, de los aprobados y de los rechazados
 * por manipulación (mínimo por reporte). Orden: familia y clave.
 */
export function filasSenales(senales: ContinuaV1['senales']): FilaTabla[] {
  return [...senales]
    .sort((a, b) => ETIQUETA_FAMILIA[a.familia].localeCompare(ETIQUETA_FAMILIA[b.familia], 'es') || a.clave.localeCompare(b.clave))
    .map((s) => ({
      familia: ETIQUETA_FAMILIA[s.familia],
      clave: s.clave,
      politica: ETIQUETA_POLITICA[s.politica],
      mediciones: s.mediciones,
      evaluadas: s.evaluadas,
      omitidas: s.omitidas,
      fallidas: s.fallidas,
      sombra: Math.max(0, s.mediciones - s.evaluadas - s.omitidas - s.fallidas),
      vetos: s.vetos,
      p50: puntaje(s.puntaje_p50),
      aprobados: `${formatearNumero(s.aprobados.reportes, 0)} · ${puntaje(s.aprobados.puntaje_p50)}`,
      rechazados: `${formatearNumero(s.rechazados_fraude.reportes, 0)} · ${puntaje(s.rechazados_fraude.puntaje_p50)}`,
    }));
}

// ── Guardrails, costo y placa ───────────────────────────────────────────────────────────────

/** Proporción con su IC de Wilson: «21,4 % (3 de 14; IC 95 %: 7,6–47,6 %)»; sin denominador, «0 de 0». */
export function textoConTasa(x: number, n: number): string {
  const f = fraccion(x, n);
  return f.valor === null ? `${formatearNumero(x, 0)} de ${formatearNumero(n, 0)}` : textoFraccion(f);
}

/** `textoConTasa` para una celda de tabla, con el chip «n pequeño» en texto (« · n pequeño») si 0 < n < 30. */
export function celdaConTasa(x: number, n: number): string {
  return `${textoConTasa(x, n)}${sufijoNPequeno(fraccion(x, n))}`;
}

export const COLUMNAS_GUARDRAILS: readonly ColumnaTabla[] = [
  { clave: 'fuente', etiqueta: 'Fuente' },
  { clave: 'clasificaciones', etiqueta: 'Clasificaciones', formato: 'entero' },
  { clave: 'esquema', etiqueta: 'Esquema válido' },
  { clave: 'texto', etiqueta: 'Texto en la imagen' },
  { clave: 'inyeccion', etiqueta: 'Inyección sospechada' },
  { clave: 'truncada', etiqueta: 'Salida truncada' },
  { clave: 'catalogo', etiqueta: 'Fuera del catálogo' },
];

export function filasGuardrails(g: ContinuaV1['guardrails']): FilaTabla[] {
  return g.map((f) => ({
    fuente: ETIQUETA_FUENTE[f.fuente],
    clasificaciones: f.clasificaciones,
    esquema: celdaConTasa(f.esquema_valido, f.clasificaciones),
    texto: celdaConTasa(f.texto_en_imagen, f.clasificaciones),
    inyeccion: celdaConTasa(f.inyeccion_sospechosa, f.clasificaciones),
    truncada: celdaConTasa(f.salida_truncada, f.clasificaciones),
    catalogo: celdaConTasa(f.fuera_de_catalogo, f.clasificaciones),
  }));
}

export const ETIQUETA_COMPONENTE: Readonly<Record<ContinuaV1['costo']['componentes'][number]['componente'], string>> = {
  clasificacion_vlm: 'Análisis de imagen (VLM)',
  neurocnt_extraccion: 'Análisis visual adicional: extracción',
  neurocnt_evaluacion: 'Análisis visual adicional: evaluación',
};

export const SIN_COSTO = 'Sin costo registrado';

export function textoUsd(valor: number | null): string {
  return valor === null ? SIN_COSTO : `US$ ${formatearNumero(valor, 4)}`;
}

export const COLUMNAS_COSTO: readonly ColumnaTabla[] = [
  { clave: 'componente', etiqueta: 'Componente' },
  { clave: 'llamadas', etiqueta: 'Llamadas', formato: 'entero' },
  { clave: 'conCosto', etiqueta: 'Con costo registrado', formato: 'entero' },
  { clave: 'entrada', etiqueta: 'Tokens de entrada', formato: 'entero' },
  { clave: 'salida', etiqueta: 'Tokens de salida', formato: 'entero' },
  { clave: 'usd', etiqueta: 'Costo' },
];

export function filasCosto(c: ContinuaV1['costo']): FilaTabla[] {
  return c.componentes.map((k) => ({
    componente: ETIQUETA_COMPONENTE[k.componente],
    llamadas: k.llamadas,
    conCosto: k.con_costo,
    entrada: k.tokens_entrada,
    salida: k.tokens_salida,
    usd: textoUsd(k.costo_usd),
  }));
}

/** Suma de los costos registrados; `null` si ningún componente registra costo. */
export function costoTotal(c: ContinuaV1['costo']): number | null {
  const conCosto = c.componentes.filter((k) => k.costo_usd !== null);
  return conCosto.length ? conCosto.reduce((s, k) => s + (k.costo_usd ?? 0), 0) : null;
}

export interface DatoPlaca {
  readonly clave: string;
  readonly etiqueta: string;
  readonly valor: string;
  /** Una tasa con 0 < n < 30: la cifra lleva el chip «n pequeño». */
  readonly nPequeno?: boolean;
}

/**
 * Lectura de placa del vehículo objetivo (conteos; nunca la placa): la tasa de lectura no es exactitud. Las dos tasas
 * llevan su x de n, el IC de Wilson y el chip «n pequeño».
 */
export function datosPlaca(p: ContinuaV1['placa']): DatoPlaca[] {
  const entero = (n: number) => formatearNumero(n, 0);
  const tasa = (clave: string, etiqueta: string, x: number, n: number): DatoPlaca => ({ clave, etiqueta, valor: textoConTasa(x, n), nPequeno: fraccion(x, n).nPequeno });
  return [
    { clave: 'objetivo', etiqueta: 'Vehículos objetivo', valor: entero(p.vehiculos_objetivo) },
    tasa('intentadas', 'Lectura intentada', p.intentadas, p.vehiculos_objetivo),
    tasa('obtenidas', 'Lectura obtenida (de las intentadas)', p.obtenidas, p.intentadas),
    { clave: 'sin-resultado', etiqueta: 'Sin resultado · en curso', valor: `${entero(p.sin_resultado)} · ${entero(p.en_curso)}` },
    { clave: 'con-placa', etiqueta: 'Con placa hoy · legibles', valor: `${entero(p.con_placa)} · ${entero(p.legibles)}` },
    { clave: 'consulta-fallida', etiqueta: 'Consulta fallida', valor: entero(p.consulta_fallida) },
    {
      clave: 'confianza',
      etiqueta: 'Confianza de la lectura (p50)',
      valor: p.confianza_p50 === null ? 'Sin lecturas con confianza' : `${formatearNumero(p.confianza_p50, 2)} · ${entero(p.con_confianza)} lecturas`,
    },
  ];
}

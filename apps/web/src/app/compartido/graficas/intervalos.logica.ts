import { formatearNumero } from '../ui/formato-es-co';

/**
 * Lógica pura de `qx-grafica-intervalos` (GR-05): filas con un punto y su intervalo (IC 95 % o p50–p95) sobre un eje
 * lineal o logarítmico, en porcentaje, milisegundos o número. Las posiciones van en % del ancho de la pista (0..100),
 * así el componente las pinta con CSS dentro de una tabla, sin ECharts.
 */

export type EscalaIntervalos = 'lineal' | 'log';
export type FormatoIntervalos = 'porcentaje' | 'ms' | 'numero';
/** Índice 0..4 de la paleta categórica (`--qx-grafica-1..5`) o el gris de contexto. */
export type SerieIntervalo = 0 | 1 | 2 | 3 | 4 | 'contexto';

export interface MarcaIntervalo {
  readonly serie: SerieIntervalo;
  /** Estimación puntual; `null` = no calculable (no se dibuja). */
  readonly punto: number | null;
  /** Extremos del intervalo; sin los dos no se dibuja la línea. */
  readonly desde?: number | null;
  readonly hasta?: number | null;
  /** Marcador hueco (p. ej. el p95 de una mancuerna p50–p95). */
  readonly hueco?: boolean;
}

export interface FilaIntervalos {
  readonly clave: string;
  readonly etiqueta: string;
  readonly marcas: readonly MarcaIntervalo[];
  /** Texto de la columna de cifras; sin él se arma con `textoMarca` de cada marca. */
  readonly texto?: string;
}

export interface Dominio {
  readonly min: number;
  readonly max: number;
}

export interface MarcaEje {
  readonly valor: number;
  readonly posicion: number;
  readonly etiqueta: string;
}

export interface MarcaDibujada {
  readonly serie: SerieIntervalo;
  readonly hueco: boolean;
  /** Posición del punto (0..100) o `null` si no se dibuja. */
  readonly x: number | null;
  /** Inicio y ancho de la línea del intervalo (0..100) o `null`. */
  readonly inicio: number | null;
  readonly ancho: number | null;
}

export interface FilaDibujada {
  readonly clave: string;
  readonly etiqueta: string;
  readonly texto: string;
  readonly marcas: readonly MarcaDibujada[];
}

/** Marcas del eje logarítmico de latencias: 10 ms, 100 ms, 1 s, 10 s, 1 min y 10 min. */
export const MARCAS_LOG_MS: readonly number[] = [10, 100, 1_000, 10_000, 60_000, 600_000];

/** Divisiones del eje lineal (5 marcas: 0, 25, 50, 75 y 100 % del dominio). */
const DIVISIONES_LINEAL = 4;

const finito = (v: number | null | undefined): v is number => typeof v === 'number' && Number.isFinite(v);

/** Todos los valores finitos de las filas (puntos y extremos). */
function valoresDe(filas: readonly FilaIntervalos[]): number[] {
  return filas.flatMap((f) => f.marcas.flatMap((m) => [m.punto, m.desde, m.hasta].filter(finito)));
}

/** Techo «redondo» de un máximo lineal: 1, 2, 2,5 o 5 por potencia de 10. */
function techoRedondo(valor: number): number {
  const potencia = 10 ** Math.floor(Math.log10(valor));
  const paso = [1, 2, 2.5, 5, 10].find((p) => p * potencia >= valor - 1e-12)!;
  return paso * potencia;
}

/**
 * Dominio del eje. Lineal: desde el menor de 0 y los datos hasta un techo redondo (porcentajes: 0..1). Logarítmico: solo
 * valores > 0, ajustado a las marcas de latencia que lo contienen (o a potencias de 10 fuera de ellas). `fijo` impone
 * uno o los dos extremos. Sin datos: 0..1 (lineal) o 10 ms..10 min (log).
 */
export function dominioIntervalos(
  filas: readonly FilaIntervalos[],
  escala: EscalaIntervalos,
  formato: FormatoIntervalos,
  fijo: Partial<Dominio> | null = null,
): Dominio {
  const valores = valoresDe(filas);
  let min: number;
  let max: number;
  if (escala === 'log') {
    const positivos = valores.filter((v) => v > 0);
    const menor = positivos.length ? Math.min(...positivos) : MARCAS_LOG_MS[0]!;
    const mayor = positivos.length ? Math.max(...positivos) : MARCAS_LOG_MS.at(-1)!;
    min = fijo?.min ?? [...MARCAS_LOG_MS].reverse().find((m) => m <= menor) ?? 10 ** Math.floor(Math.log10(menor));
    max = fijo?.max ?? MARCAS_LOG_MS.find((m) => m >= mayor) ?? 10 ** Math.ceil(Math.log10(mayor));
    if (min <= 0) min = MARCAS_LOG_MS[0]!;
    if (max <= min) max = min * 10;
  } else {
    const techo = formato === 'porcentaje' ? 1 : 0;
    const mayor = Math.max(techo, ...valores);
    min = fijo?.min ?? Math.min(0, ...valores);
    max = fijo?.max ?? (formato === 'porcentaje' && mayor <= 1 ? 1 : mayor > 0 ? techoRedondo(mayor) : 1);
    if (max <= min) max = min + 1;
  }
  return { min, max };
}

/** Posición 0..100 de `valor` en el dominio (recortada a los bordes); `null` si no es finito o no cabe en log (≤ 0). */
export function posicion(valor: number | null | undefined, dominio: Dominio, escala: EscalaIntervalos): number | null {
  if (!finito(valor)) return null;
  let t: number;
  if (escala === 'log') {
    if (valor <= 0) return null;
    t = (Math.log10(valor) - Math.log10(dominio.min)) / (Math.log10(dominio.max) - Math.log10(dominio.min));
  } else {
    t = (valor - dominio.min) / (dominio.max - dominio.min);
  }
  return Math.min(100, Math.max(0, t * 100));
}

/** Milisegundos legibles: «850 ms», «1 s», «2,5 s», «1 min», «10 min». */
export function formatearMs(ms: number): string {
  if (ms < 1_000) return `${formatearNumero(Math.round(ms), 0)} ms`;
  const [valor, unidad] = ms < 60_000 ? [ms / 1_000, 's'] : [ms / 60_000, 'min'];
  const redondeado = Math.round(valor * 10) / 10;
  return `${formatearNumero(redondeado, Number.isInteger(redondeado) ? 0 : 1)} ${unidad}`;
}

/** Valor en es-CO según el formato; no finito → «—». */
export function formatearValor(valor: number | null | undefined, formato: FormatoIntervalos): string {
  if (!finito(valor)) return '—';
  if (formato === 'porcentaje') return `${formatearNumero(valor * 100, 1)} %`;
  if (formato === 'ms') return formatearMs(valor);
  return formatearNumero(valor, Number.isInteger(valor) ? 0 : 2);
}

/** Marcas del eje: las de latencia dentro del dominio (log) o cinco divisiones iguales (lineal). */
export function marcasEje(dominio: Dominio, escala: EscalaIntervalos, formato: FormatoIntervalos): MarcaEje[] {
  const valores =
    escala === 'log'
      ? MARCAS_LOG_MS.filter((m) => m >= dominio.min && m <= dominio.max)
      : Array.from({ length: DIVISIONES_LINEAL + 1 }, (_, i) => dominio.min + (i * (dominio.max - dominio.min)) / DIVISIONES_LINEAL);
  const conExtremos = valores.length >= 2 ? valores : [dominio.min, dominio.max];
  return conExtremos.map((valor) => ({ valor, posicion: posicion(valor, dominio, escala)!, etiqueta: formatearValor(valor, formato) }));
}

/** Rótulo del intervalo en el texto de cifras por defecto. */
export const ROTULO_IC = 'IC 95 %';

/**
 * «82,0 % (IC 95 %: 71,0 %–90,0 %)», «1,2 s» o «Sin dato». `rotulo` nombra el intervalo; `''` lo deja sin nombre
 * («82,0 % (71,0 %–90,0 %)») y `null` omite el intervalo (una mancuerna p50–p95 no es un IC).
 */
export function textoMarca(marca: MarcaIntervalo, formato: FormatoIntervalos, rotulo: string | null = ROTULO_IC): string {
  if (!finito(marca.punto)) return 'Sin dato';
  const punto = formatearValor(marca.punto, formato);
  if (rotulo === null || !finito(marca.desde) || !finito(marca.hasta)) return punto;
  return `${punto} (${rotulo ? `${rotulo}: ` : ''}${formatearValor(marca.desde, formato)}–${formatearValor(marca.hasta, formato)})`;
}

/** Filas con las posiciones de cada punto y la línea de su intervalo, y el texto de cifras (`rotulo` como en `textoMarca`). */
export function dibujarFilas(
  filas: readonly FilaIntervalos[],
  dominio: Dominio,
  escala: EscalaIntervalos,
  formato: FormatoIntervalos,
  rotulo: string | null = ROTULO_IC,
): FilaDibujada[] {
  return filas.map((fila) => ({
    clave: fila.clave,
    etiqueta: fila.etiqueta,
    texto: fila.texto ?? fila.marcas.map((m) => textoMarca(m, formato, rotulo)).join(' · '),
    marcas: fila.marcas.map((m) => {
      const a = posicion(m.desde, dominio, escala);
      const b = posicion(m.hasta, dominio, escala);
      const conLinea = a !== null && b !== null;
      return {
        serie: m.serie,
        hueco: m.hueco === true,
        x: posicion(m.punto, dominio, escala),
        inicio: conLinea ? Math.min(a, b) : null,
        ancho: conLinea ? Math.abs(b - a) : null,
      };
    }),
  }));
}

/** Valor del atributo `data-serie`: `0`..`4` o `c` (contexto). */
export function atributoSerie(serie: SerieIntervalo): string {
  return serie === 'contexto' ? 'c' : String(serie);
}

import { formatearNumero } from '../ui/formato-es-co';

/**
 * Lógica pura de `qx-matriz-calor` (GR-06, DD-8): una tabla filas × columnas cuyas celdas se sombrean con la rampa de
 * calor de §3.4 (`--qx-mapa-sec-1..6`). Las clases se calculan por cuantiles solo sobre los valores > 0 (como mucho 6,
 * sin clases vacías ni repetidas); el 0 va en el neutro `--qx-mapa-cero`, lo oculto por privacidad con trama y lo sin
 * dato sin relleno. La cifra se dibuja sobre una pastilla del color de la superficie: su contraste no depende de la clase.
 */

export type ValorMatriz = number | null | 'suprimido';
export type FormatoMatriz = 'entero' | 'porcentaje';
export type TipoCelda = 'clase' | 'cero' | 'suprimida' | 'sin_dato';

export interface EjeMatriz {
  readonly clave: string;
  readonly etiqueta: string;
}

/** Una celda con su valor por fila y columna (los pares ausentes toman `faltante`). */
export interface ConteoMatriz {
  readonly fila: string;
  readonly columna: string;
  readonly valor: ValorMatriz;
}

export interface ClaseCalor {
  /** Paso de la rampa (1..6) que pinta la clase. */
  readonly paso: number;
  readonly min: number;
  readonly max: number;
  readonly etiqueta: string;
}

export interface CeldaMatriz {
  readonly fila: string;
  readonly columna: string;
  readonly valor: ValorMatriz;
  readonly tipo: TipoCelda;
  /** Paso de la rampa (1..6) de una celda `clase`; `null` en las demás. */
  readonly paso: number | null;
  readonly texto: string;
}

export interface MatrizClasificada {
  readonly celdas: readonly (readonly CeldaMatriz[])[];
  readonly clases: readonly ClaseCalor[];
  readonly ceros: number;
  readonly suprimidas: number;
  readonly sinDato: number;
}

export const MAXIMO_CLASES_CALOR = 6;
/** Pasos de la rampa `--qx-mapa-sec-N`. */
const PASOS = [1, 2, 3, 4, 5, 6] as const;

export const TEXTO_SUPRIMIDO = 'Oculto';

/** Valor de la celda en es-CO: entero con punto de miles o porcentaje de una tasa 0..1; oculto y sin dato en texto. */
export function textoCelda(valor: ValorMatriz, formato: FormatoMatriz): string {
  if (valor === 'suprimido') return TEXTO_SUPRIMIDO;
  if (valor === null || !Number.isFinite(valor)) return '—';
  return formato === 'porcentaje' ? `${formatearNumero(valor * 100, 1)} %` : formatearNumero(valor, 0);
}

function cuantil(ordenados: readonly number[], p: number): number {
  return ordenados[Math.max(0, Math.ceil(p * ordenados.length) - 1)]!;
}

/** Límites superiores de las clases de calor: cuantiles de igual número de celdas sobre los valores > 0, sin repetir. */
export function cortesCalor(valores: readonly number[], maxClases = MAXIMO_CLASES_CALOR): number[] {
  const positivos = valores.filter((v) => Number.isFinite(v) && v > 0).sort((a, b) => a - b);
  if (!positivos.length) return [];
  const clases = Math.min(maxClases, new Set(positivos).size);
  return [...new Set(Array.from({ length: clases }, (_, i) => cuantil(positivos, (i + 1) / clases)))];
}

/** Pasos de la rampa repartidos a lo ancho para `cuantas` clases (una sola clase = un paso medio-alto). */
export function repartirPasos(cuantas: number): number[] {
  if (cuantas <= 0) return [];
  if (cuantas === 1) return [PASOS[Math.ceil((PASOS.length - 1) / 2)]!];
  return Array.from({ length: cuantas }, (_, i) => PASOS[Math.round((i * (PASOS.length - 1)) / (cuantas - 1))]!);
}

/** Matriz de valores filas × columnas desde conteos sueltos; un par sin conteo toma `faltante` (0 por defecto). */
export function valoresMatriz(
  conteos: readonly ConteoMatriz[],
  filas: readonly EjeMatriz[],
  columnas: readonly EjeMatriz[],
  faltante: ValorMatriz = 0,
): ValorMatriz[][] {
  const clave = (fila: string, columna: string) => JSON.stringify([fila, columna]);
  const mapa = new Map(conteos.map((c) => [clave(c.fila, c.columna), c.valor]));
  return filas.map((f) => columnas.map((c) => mapa.get(clave(f.clave, c.clave)) ?? faltante));
}

/**
 * Clasifica la matriz: cada celda con su tipo, su paso de la rampa y su texto; las clases (paso y rango) para la
 * leyenda, y cuántas celdas son 0, ocultas o sin dato. `valores` va alineado con `filas` × `columnas`; lo que falte
 * cuenta como sin dato.
 */
export function clasificarMatriz(
  filas: readonly EjeMatriz[],
  columnas: readonly EjeMatriz[],
  valores: readonly (readonly ValorMatriz[])[],
  formato: FormatoMatriz = 'entero',
): MatrizClasificada {
  const leer = (i: number, j: number): ValorMatriz => valores[i]?.[j] ?? null;
  const numeros = filas.flatMap((_, i) => columnas.map((_, j) => leer(i, j))).filter((v): v is number => typeof v === 'number');
  const cortes = cortesCalor(numeros);
  const pasos = repartirPasos(cortes.length);
  const positivos = numeros.filter((v) => Number.isFinite(v) && v > 0);
  const clases = cortes.map((max, k) => {
    const min = k === 0 ? Math.min(...positivos) : positivos.filter((v) => v > cortes[k - 1]!).reduce((a, b) => Math.min(a, b), max);
    const etiqueta = min === max ? textoCelda(max, formato) : `${textoCelda(min, formato)}–${textoCelda(max, formato)}`;
    return { paso: pasos[k]!, min, max, etiqueta };
  });
  let ceros = 0;
  let suprimidas = 0;
  let sinDato = 0;
  const celdas = filas.map((f, i) =>
    columnas.map((c, j): CeldaMatriz => {
      const valor = leer(i, j);
      const base = { fila: f.clave, columna: c.clave, valor, texto: textoCelda(valor, formato) };
      if (valor === 'suprimido') {
        suprimidas++;
        return { ...base, tipo: 'suprimida', paso: null };
      }
      if (valor === null || !Number.isFinite(valor) || valor < 0) {
        sinDato++;
        return { ...base, tipo: 'sin_dato', paso: null };
      }
      if (valor === 0) {
        ceros++;
        return { ...base, tipo: 'cero', paso: null };
      }
      return { ...base, tipo: 'clase', paso: clases.find((k) => valor <= k.max)!.paso };
    }),
  );
  return { celdas, clases, ceros, suprimidas, sinDato };
}

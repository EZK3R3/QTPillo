import { formatearNumero } from '../../../compartido/ui/formato-es-co';

/**
 * Estadística de las pestañas de métricas (DD-6): la base entrega conteos y aquí se calculan proporciones con su
 * intervalo de Wilson al 95 %, el AUC de Mann-Whitney desde conteos por bin de score y su intervalo de Hanley-McNeil.
 * Funciones puras; una entrada no calculable devuelve `null`, nunca un cero de relleno (EV-14).
 */

/** Cuantil 0,975 de la normal estándar (IC bilateral al 95 %). */
export const Z_95 = 1.959964;

/** Por debajo de este tamaño de muestra la cifra lleva el chip «n pequeño» y se muestra como «x de n». */
export const N_PEQUENO = 30;

export interface IntervaloConfianza {
  readonly bajo: number;
  readonly alto: number;
}

export interface ProporcionWilson extends IntervaloConfianza {
  /** Proporción observada x / n. */
  readonly p: number;
}

const enteroNoNegativo = (v: number): boolean => Number.isInteger(v) && v >= 0;

/**
 * Intervalo de puntuación de Wilson (sin corrección de continuidad) de x éxitos en n pruebas, con z = 1,959964.
 * `null` si n = 0 o si x y n no son enteros con 0 ≤ x ≤ n. Los extremos quedan dentro de [0, 1] (con x = 0 el bajo es 0
 * y con x = n el alto es 1).
 */
export function wilson(x: number, n: number, z = Z_95): ProporcionWilson | null {
  if (!enteroNoNegativo(x) || !enteroNoNegativo(n) || n === 0 || x > n) return null;
  const p = x / n;
  const z2 = z * z;
  const denominador = 1 + z2 / n;
  const centro = (p + z2 / (2 * n)) / denominador;
  const radio = (z / denominador) * Math.sqrt((p * (1 - p)) / n + z2 / (4 * n * n));
  return { p, bajo: x === 0 ? 0 : Math.max(0, centro - radio), alto: x === n ? 1 : Math.min(1, centro + radio) };
}

export interface Fraccion {
  readonly x: number;
  readonly n: number;
  /** x / n, o `null` si n = 0 o la entrada no es válida. */
  readonly valor: number | null;
  readonly ic95: IntervaloConfianza | null;
  /** 0 < n < N_PEQUENO: la cifra lleva el chip «n pequeño». */
  readonly nPequeno: boolean;
  /** «3 de 4», «No calculable (n = 0)» o «No calculable». */
  readonly texto: string;
}

/** Proporción lista para mostrar: valor, IC de Wilson, chip de n pequeño y el texto «x de n» (EV-14). */
export function fraccion(x: number, n: number): Fraccion {
  const intervalo = wilson(x, n);
  if (!intervalo) {
    const texto = n === 0 && enteroNoNegativo(x) && x === 0 ? 'No calculable (n = 0)' : 'No calculable';
    return { x, n, valor: null, ic95: null, nPequeno: false, texto };
  }
  return {
    x,
    n,
    valor: intervalo.p,
    ic95: { bajo: intervalo.bajo, alto: intervalo.alto },
    nPequeno: n < N_PEQUENO,
    texto: `${formatearNumero(x, 0)} de ${formatearNumero(n, 0)}`,
  };
}

/** Texto del chip «n pequeño» (n < `N_PEQUENO`). */
export const N_PEQUENO_TEXTO = 'n pequeño';

/** « · n pequeño» si alguna proporción tiene 0 < n < 30 (EV-14): el chip en texto, para celdas de tabla; vacío si no. */
export function sufijoNPequeno(...fracciones: readonly Fraccion[]): string {
  return fracciones.some((f) => f.nPequeno) ? ` · ${N_PEQUENO_TEXTO}` : '';
}

/** «75,0 % (3 de 4; IC 95 %: 30,1–95,4 %)» o, si no es calculable, «No calculable (n = 0)». */
export function textoFraccion(f: Fraccion): string {
  if (f.valor === null || !f.ic95) return f.texto;
  const pct = (v: number) => formatearNumero(v * 100, 1);
  return `${pct(f.valor)} % (${f.texto}; IC 95 %: ${pct(f.ic95.bajo)}–${pct(f.ic95.alto)} %)`;
}

/** Conteos de un bin de score: cuántos positivos y negativos cayeron en él. */
export interface BinAuc {
  readonly valor: number;
  readonly positivos: number;
  readonly negativos: number;
}

export interface ResultadoAuc {
  /** P(score de un positivo > score de un negativo) + ½ P(empate). */
  readonly auc: number;
  readonly positivos: number;
  readonly negativos: number;
}

/**
 * AUC de Mann-Whitney desde conteos por bin (DD-4): un positivo gana a los negativos de bins menores y empata (½) con
 * los de su mismo bin. Bins repetidos se suman. `null` si no hay positivos o no hay negativos, o si algún conteo no es
 * un entero ≥ 0.
 */
export function aucMannWhitney(bins: readonly BinAuc[]): ResultadoAuc | null {
  if (bins.some((b) => !Number.isFinite(b.valor) || !enteroNoNegativo(b.positivos) || !enteroNoNegativo(b.negativos))) return null;
  const porValor = new Map<number, { positivos: number; negativos: number }>();
  for (const b of bins) {
    const previo = porValor.get(b.valor) ?? { positivos: 0, negativos: 0 };
    porValor.set(b.valor, { positivos: previo.positivos + b.positivos, negativos: previo.negativos + b.negativos });
  }
  const ordenados = [...porValor.entries()].sort(([a], [b]) => a - b).map(([, c]) => c);
  const positivos = ordenados.reduce((s, c) => s + c.positivos, 0);
  const negativos = ordenados.reduce((s, c) => s + c.negativos, 0);
  if (positivos === 0 || negativos === 0) return null;
  let negativosDebajo = 0;
  let suma = 0;
  for (const c of ordenados) {
    suma += c.positivos * (negativosDebajo + c.negativos / 2);
    negativosDebajo += c.negativos;
  }
  return { auc: suma / (positivos * negativos), positivos, negativos };
}

export interface AucConIntervalo extends IntervaloConfianza {
  readonly auc: number;
  /** Error estándar de Hanley y McNeil (1982). */
  readonly ee: number;
}

/**
 * Intervalo al 95 % del AUC con el error estándar de Hanley y McNeil (1982):
 * EE² = [A(1−A) + (n₁−1)(Q₁−A²) + (n₂−1)(Q₂−A²)] / (n₁ n₂), con Q₁ = A/(2−A) y Q₂ = 2A²/(1+A); n₁ = positivos y
 * n₂ = negativos. Extremos recortados a [0, 1]. `null` si el AUC no está en [0, 1] o algún tamaño no es un entero ≥ 1.
 */
export function hanleyMcNeil(auc: number, positivos: number, negativos: number, z = Z_95): AucConIntervalo | null {
  if (!Number.isFinite(auc) || auc < 0 || auc > 1 || !enteroNoNegativo(positivos) || !enteroNoNegativo(negativos) || positivos < 1 || negativos < 1) {
    return null;
  }
  const a2 = auc * auc;
  const q1 = auc / (2 - auc);
  const q2 = (2 * a2) / (1 + auc);
  const varianza = (auc * (1 - auc) + (positivos - 1) * (q1 - a2) + (negativos - 1) * (q2 - a2)) / (positivos * negativos);
  const ee = Math.sqrt(Math.max(0, varianza));
  return { auc, ee, bajo: Math.max(0, auc - z * ee), alto: Math.min(1, auc + z * ee) };
}

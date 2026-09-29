import { formatearCop, formatearNumero as numeroCatalogo } from '../../infracciones/valores';
import type { FuenteClasificacion, PropuestaClasificacion } from '../propuestas.logica';
import type { HechoVisual, InfraccionCatalogo } from './modelo';

/**
 * Ficha de la infracción propuesta (T14): una ficha por código propuesto con la descripción oficial del catálogo
 * (Res. 3027/2010), el artículo del CNT, la categoría, si inmoviliza, la multa del año y las propuestas que lo
 * sustentan con sus hechos visuales. Es el «¿por qué se propone?»: nunca la decisión.
 */

export interface FichaInfraccion {
  /** `null` agrupa las propuestas «no clasificar». */
  readonly codigo: string | null;
  /** Literales propuestos para el código (distintos, en orden). */
  readonly literales: readonly string[];
  readonly catalogo: InfraccionCatalogo | null;
  readonly propuestas: readonly PropuestaClasificacion[];
  readonly hechos: readonly HechoVisual[];
  readonly confianzaMaxima: number;
  readonly fuentes: readonly FuenteClasificacion[];
  /** Clasificación humana (la decisión «aprobar»), no una propuesta. */
  readonly confirmada: boolean;
}

const PRIORIDAD: Readonly<Record<FuenteClasificacion, number>> = { neurocnt: 0, vlm: 1, motor_reglas: 2, humano: 3 };

/**
 * Agrupa las propuestas por código. La clasificación humana (la decisión «aprobar») va en su propia ficha
 * «confirmada», primero, y nunca se mezcla con las propuestas de la IA. Después, mayor confianza primero; «sin código»
 * al final.
 */
export function fichasInfraccion(
  propuestas: readonly PropuestaClasificacion[],
  catalogo: Readonly<Record<string, InfraccionCatalogo>>,
  hechos: readonly HechoVisual[],
): FichaInfraccion[] {
  const grupos = new Map<string, PropuestaClasificacion[]>();
  for (const p of propuestas) {
    const clave = `${p.fuente === 'humano' ? 'h' : 'p'}:${p.codigo ?? ''}`;
    grupos.set(clave, [...(grupos.get(clave) ?? []), p]);
  }
  const fichas = [...grupos.entries()].map(([clave, lista]): FichaInfraccion => {
    const codigo = lista[0]?.codigo ?? null;
    const ordenadas = [...lista].sort((a, b) => b.confianza - a.confianza || PRIORIDAD[a.fuente] - PRIORIDAD[b.fuente]);
    const ids = new Set(ordenadas.map((p) => p.id));
    return {
      codigo,
      literales: [...new Set(ordenadas.map((p) => p.literal).filter((l): l is string => !!l))].sort(),
      catalogo: codigo ? (catalogo[codigo] ?? null) : null,
      propuestas: ordenadas,
      hechos: hechos.filter((h) => h.clasificaciones.some((c) => ids.has(c))),
      confianzaMaxima: Math.max(...ordenadas.map((p) => p.confianza)),
      fuentes: [...new Set(ordenadas.map((p) => p.fuente))],
      confirmada: clave.startsWith('h:'),
    };
  });
  return fichas.sort(
    (a, b) =>
      Number(b.confirmada) - Number(a.confirmada) ||
      Number(a.codigo === null) - Number(b.codigo === null) ||
      b.confianzaMaxima - a.confianzaMaxima,
  );
}

export interface MultaVista {
  readonly smldv: string;
  readonly cop: string | null;
  readonly anio: number | null;
  /** El valor no está verificado contra la fuente oficial (o se calculó a partir del SMLDV). */
  readonly pendiente: boolean;
  readonly calculado: boolean;
  readonly fuente: string | null;
}

export function multa(ficha: InfraccionCatalogo | null): MultaVista | null {
  if (!ficha || ficha.cuantiaSmldv === null) return null;
  const v = ficha.valor;
  return {
    smldv: `${numeroCatalogo(ficha.cuantiaSmldv)} salarios mínimos diarios (SMLDV)`,
    cop: v?.cop !== null && v?.cop !== undefined ? formatearCop(v.cop) : null,
    anio: v?.anio ?? null,
    pendiente: !v || !v.verificado,
    calculado: v?.calculado ?? false,
    fuente: v?.fuente ?? null,
  };
}

export interface ReferenciaVista {
  /** Referencia legible (norma + entidad) sin los identificadores ni las URL de cotejo. */
  readonly corta: string;
  /** Referencia almacenada completa, siempre sin mutilar. */
  readonly completa: string;
  /** `true` solo si la corta es una derivación útil de la completa (hay algo que revelar). */
  readonly tieneDetalle: boolean;
}

/** Marcadores que separan la referencia legible de los identificadores o enlaces de cotejo. */
const MARCADORES_REFERENCIA: readonly string[] = ['SISJUR', 'SUIN', 'sisinjur', 'suin', 'https://', 'http://', 'Ver en', 'Consulta en', 'Portal', ' | '];

/**
 * Referencia normativa en dos niveles: primero la parte legible (norma + entidad) y, a demanda, la referencia
 * almacenada completa. Nunca inventa ni mutila: si no hay separador confiable (o la derivación es degenerada) devuelve
 * la completa con `tieneDetalle:false`. `null` o blanco → `null`.
 */
export function referenciaCorta(fuente: string | null): ReferenciaVista | null {
  if (fuente === null) return null;
  const completa = fuente.trim();
  if (!completa) return null;
  let corte = -1;
  for (const marcador of MARCADORES_REFERENCIA) {
    const indice = completa.indexOf(marcador);
    if (indice > 0 && (corte === -1 || indice < corte)) corte = indice;
  }
  if (corte === -1) return { corta: completa, completa, tieneDetalle: false };
  const corta = completa.slice(0, corte).replace(/[·|;,:,\-–—\s]+$/u, '').trim();
  if (corta.length < 15 || corta.length >= completa.length * 0.95) return { corta: completa, completa, tieneDetalle: false };
  return { corta, completa, tieneDetalle: true };
}

/** Descripción del literal propuesto dentro de la ficha oficial, si existe. */
export function descripcionLiteral(ficha: InfraccionCatalogo | null, literal: string): string | null {
  return ficha?.literales.find((l) => l.literal.toLowerCase() === literal.toLowerCase())?.descripcion ?? null;
}

export const ETIQUETA_CATEGORIA_INFRACCION: Readonly<Record<string, string>> = {
  A: 'Categoría A',
  B: 'Categoría B',
  C: 'Categoría C',
  D: 'Categoría D',
  E: 'Categoría E',
  F: 'Categoría F',
};

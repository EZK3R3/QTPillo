/**
 * Geometría del medidor del score (semicírculo de 0 a 100): tres tramos según los umbrales del score card que pinta
 * (`umbral_bajo` y `umbral_alto`, nunca constantes) y la aguja en el valor. Coordenadas en el `viewBox` 0 0 100 56;
 * el centro está en (50, 50) y el radio es 40. Sin umbrales válidos no se dibujan tramos: solo la pista y la aguja.
 */

export const CENTRO_X = 50;
export const CENTRO_Y = 50;
export const RADIO = 40;

export type TramoMedidor = 'bajo' | 'medio' | 'alto';

export interface ArcoMedidor {
  readonly tramo: TramoMedidor;
  /** Atributo `d` del trazo. */
  readonly d: string;
}

export interface GeometriaMedidor {
  /** Valor acotado a 0..100 y redondeado. */
  readonly valor: number;
  /** Pista completa (fondo). */
  readonly pista: string;
  /** Tramos de los umbrales; vacío si los umbrales no son válidos. */
  readonly tramos: readonly ArcoMedidor[];
  /** Aguja del centro al valor. */
  readonly aguja: { readonly x1: number; readonly y1: number; readonly x2: number; readonly y2: number };
}

const redondear = (v: number) => Math.round(v * 100) / 100;

/** Acota a 0..100; un valor no finito es 0. */
export function acotar(valor: number): number {
  return Number.isFinite(valor) ? Math.min(100, Math.max(0, valor)) : 0;
}

/** Punto del arco para un porcentaje: 0 a la izquierda, 50 arriba y 100 a la derecha. */
export function puntoDelArco(porcentaje: number, radio = RADIO): { x: number; y: number } {
  const angulo = Math.PI * (1 - acotar(porcentaje) / 100);
  return { x: redondear(CENTRO_X + radio * Math.cos(angulo)), y: redondear(CENTRO_Y - radio * Math.sin(angulo)) };
}

/** Trazo del arco entre dos porcentajes (de izquierda a derecha por arriba). */
export function arco(desde: number, hasta: number): string {
  const a = puntoDelArco(desde);
  const b = puntoDelArco(hasta);
  return `M ${a.x} ${a.y} A ${RADIO} ${RADIO} 0 0 1 ${b.x} ${b.y}`;
}

/** Umbrales utilizables: números en 0..100 y el bajo no mayor que el alto. */
export function umbralesValidos(bajo: number | null | undefined, alto: number | null | undefined): boolean {
  return (
    typeof bajo === 'number' && typeof alto === 'number' && Number.isFinite(bajo) && Number.isFinite(alto) &&
    bajo >= 0 && alto <= 100 && bajo <= alto
  );
}

export function geometriaMedidor(valor: number, umbralBajo: number | null | undefined, umbralAlto: number | null | undefined): GeometriaMedidor {
  const v = Math.round(acotar(valor));
  const tramos: ArcoMedidor[] = [];
  if (umbralesValidos(umbralBajo, umbralAlto)) {
    const bajo = umbralBajo as number;
    const alto = umbralAlto as number;
    if (bajo > 0) tramos.push({ tramo: 'bajo', d: arco(0, bajo) });
    if (alto > bajo) tramos.push({ tramo: 'medio', d: arco(bajo, alto) });
    if (alto < 100) tramos.push({ tramo: 'alto', d: arco(alto, 100) });
  }
  const punta = puntoDelArco(v, RADIO - 6);
  return { valor: v, pista: arco(0, 100), tramos, aguja: { x1: CENTRO_X, y1: CENTRO_Y, x2: punta.x, y2: punta.y } };
}

/** `aria-valuetext`: «62 de 100: Revisión media». */
export function textoMedidor(valor: number, etiqueta: string): string {
  const v = Math.round(acotar(valor));
  return etiqueta ? `${v} de 100: ${etiqueta}` : `${v} de 100`;
}

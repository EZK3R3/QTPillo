import type { Caja, Deteccion } from '../deteccion/deteccion';

export interface Punto {
  readonly x: number;
  readonly y: number;
}

export interface Tamano {
  readonly ancho: number;
  readonly alto: number;
}

/**
 * Cómo se pinta el fotograma dentro del elemento: `cover` (visor en vivo: escala hasta cubrir y recorta el lado
 * sobrante) o `contain` (imagen completa con franjas: escala hasta caber y deja bandas vacías).
 */
export type Ajuste = 'cover' | 'contain';

const limitar = (v: number) => Math.min(1, Math.max(0, v));
const redondear = (v: number) => Math.round(v * 10_000) / 10_000;

interface Encuadre {
  readonly escala: number;
  readonly anchoVisible: number;
  readonly altoVisible: number;
  readonly desplX: number;
  readonly desplY: number;
}

/** Escala y desplazamiento (px del elemento) con que el fotograma se pinta en el elemento; null si algún tamaño es 0. */
function encuadre(elemento: Tamano, fotograma: Tamano, ajuste: Ajuste): Encuadre | null {
  if (elemento.ancho <= 0 || elemento.alto <= 0 || fotograma.ancho <= 0 || fotograma.alto <= 0) return null;
  const sx = elemento.ancho / fotograma.ancho;
  const sy = elemento.alto / fotograma.alto;
  const escala = ajuste === 'cover' ? Math.max(sx, sy) : Math.min(sx, sy);
  const anchoVisible = fotograma.ancho * escala;
  const altoVisible = fotograma.alto * escala;
  return { escala, anchoVisible, altoVisible, desplX: (elemento.ancho - anchoVisible) / 2, desplY: (elemento.alto - altoVisible) / 2 };
}

/**
 * Convierte el punto tocado en el elemento (fracción 0..1 del elemento) en coordenadas normalizadas del FOTOGRAMA,
 * con 4 decimales. Con `cover` (por defecto, el visor en vivo) deshace la escala y el recorte; con `contain` deshace
 * la escala y las franjas: un toque sobre una franja se lleva al borde más cercano de la imagen.
 */
export function tapAFotograma(fraccion: Punto, elemento: Tamano, fotograma: Tamano, ajuste: Ajuste = 'cover'): Punto {
  const e = encuadre(elemento, fotograma, ajuste);
  if (!e) return { x: redondear(limitar(fraccion.x)), y: redondear(limitar(fraccion.y)) };
  const px = fraccion.x * elemento.ancho;
  const py = fraccion.y * elemento.alto;
  return {
    x: redondear(limitar((px - e.desplX) / e.anchoVisible)),
    y: redondear(limitar((py - e.desplY) / e.altoVisible)),
  };
}

/** Inversa de `tapAFotograma`: punto del fotograma (0..1) → fracción del elemento (puede salir de 0..1 con `cover`). */
export function fotogramaAElemento(punto: Punto, elemento: Tamano, fotograma: Tamano, ajuste: Ajuste = 'cover'): Punto {
  const e = encuadre(elemento, fotograma, ajuste);
  if (!e) return punto;
  return {
    x: (e.desplX + punto.x * e.anchoVisible) / elemento.ancho,
    y: (e.desplY + punto.y * e.altoVisible) / elemento.alto,
  };
}

/**
 * Caja del fotograma → caja en fracciones del elemento, recortada a la parte visible (con `cover` una caja puede
 * quedar parcialmente fuera). null si no queda nada visible.
 */
export function cajaEnElemento(bbox: Caja, elemento: Tamano, fotograma: Tamano, ajuste: Ajuste = 'cover'): Caja | null {
  const a = fotogramaAElemento({ x: bbox[0], y: bbox[1] }, elemento, fotograma, ajuste);
  const b = fotogramaAElemento({ x: bbox[0] + bbox[2], y: bbox[1] + bbox[3] }, elemento, fotograma, ajuste);
  const x0 = limitar(a.x);
  const y0 = limitar(a.y);
  const x1 = limitar(b.x);
  const y1 = limitar(b.y);
  return x1 - x0 > 0 && y1 - y0 > 0 ? [x0, y0, x1 - x0, y1 - y0] : null;
}

/** Distancia (en unidades normalizadas del fotograma) del punto al borde de la caja; 0 si está dentro. */
export function distanciaACaja(punto: Punto, bbox: Caja): number {
  const dx = Math.max(bbox[0] - punto.x, 0, punto.x - (bbox[0] + bbox[2]));
  const dy = Math.max(bbox[1] - punto.y, 0, punto.y - (bbox[1] + bbox[3]));
  return Math.hypot(dx, dy);
}

/**
 * La detección que el ciudadano señaló con `punto` (coordenadas del fotograma):
 * 1. Si el punto cae dentro de una o varias cajas, la de menor área (la más específica: una moto delante de un bus),
 *    y a igual área la de mayor confianza.
 * 2. Si no cae en ninguna, la más cercana cuyo borde esté a ≤ `radio` (un dedo impreciso junto al vehículo), y a
 *    igual distancia la de mayor confianza.
 * 3. Si ninguna está a ese radio, null: modo tap clásico.
 */
export function cajaEnPunto<T extends Pick<Deteccion, 'bbox' | 'confianza'>>(detecciones: readonly T[], punto: Punto, radio = 0.06): T | null {
  let mejor: T | null = null;
  let claveMejor: readonly [number, number, number] | null = null;
  for (const d of detecciones) {
    const distancia = distanciaACaja(punto, d.bbox);
    if (distancia > radio) continue;
    const dentro = distancia === 0 ? 0 : 1;
    // Orden lexicográfico: dentro antes que cerca; luego área (dentro) o distancia (cerca); luego confianza.
    const clave = [dentro, dentro === 0 ? d.bbox[2] * d.bbox[3] : distancia, -d.confianza] as const;
    if (!claveMejor || menor(clave, claveMejor)) {
      mejor = d;
      claveMejor = clave;
    }
  }
  return mejor;
}

function menor(a: readonly number[], b: readonly number[]): boolean {
  for (let i = 0; i < a.length; i++) {
    if (a[i]! < b[i]!) return true;
    if (a[i]! > b[i]!) return false;
  }
  return false;
}

/** Rectángulo en píxeles del fotograma. */
export interface Region {
  readonly sx: number;
  readonly sy: number;
  readonly sw: number;
  readonly sh: number;
}

/**
 * Región cuadrada del fotograma (píxeles) que la lupa amplía `aumento` veces en un círculo de `diametro` px CSS,
 * centrada en `punto` (fotograma 0..1) y desplazada para no salirse del fotograma. null si algún tamaño es 0.
 */
export function regionLupa(punto: Punto, elemento: Tamano, fotograma: Tamano, ajuste: Ajuste, diametro: number, aumento = 2): Region | null {
  const e = encuadre(elemento, fotograma, ajuste);
  if (!e || diametro <= 0 || aumento <= 0) return null;
  const lado = Math.min(diametro / (e.escala * aumento), fotograma.ancho, fotograma.alto);
  const sx = Math.min(Math.max(punto.x * fotograma.ancho - lado / 2, 0), fotograma.ancho - lado);
  const sy = Math.min(Math.max(punto.y * fotograma.alto - lado / 2, 0), fotograma.alto - lado);
  return { sx, sy, sw: lado, sh: lado };
}

/** Punto dentro de una caja: `anclaje` (0..1 de la caja) → fotograma, 4 decimales. */
export function puntoEnCaja(bbox: Caja, anclaje: Punto): Punto {
  return { x: redondear(limitar(bbox[0] + anclaje.x * bbox[2])), y: redondear(limitar(bbox[1] + anclaje.y * bbox[3])) };
}

/** Posición relativa (0..1) de `punto` dentro de `bbox`; el centro si la caja es degenerada. */
export function anclajeEnCaja(bbox: Caja, punto: Punto): Punto {
  if (bbox[2] <= 0 || bbox[3] <= 0) return { x: 0.5, y: 0.5 };
  return { x: limitar((punto.x - bbox[0]) / bbox[2]), y: limitar((punto.y - bbox[1]) / bbox[3]) };
}

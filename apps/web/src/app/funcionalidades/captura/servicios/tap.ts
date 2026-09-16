export interface Punto {
  readonly x: number;
  readonly y: number;
}

export interface Tamano {
  readonly ancho: number;
  readonly alto: number;
}

const limitar = (v: number) => Math.min(1, Math.max(0, v));
const redondear = (v: number) => Math.round(v * 10_000) / 10_000;

/**
 * Convierte el punto tocado en el visor (fracción 0..1 del elemento) en coordenadas normalizadas
 * del FOTOGRAMA. El visor usa `object-fit: cover`: el vídeo se escala hasta cubrir el elemento y
 * se recorta por el lado sobrante, así que la misma fracción del elemento no es la misma del
 * fotograma. Se deshace esa escala y ese desplazamiento.
 */
export function tapAFotograma(fraccion: Punto, elemento: Tamano, fotograma: Tamano): Punto {
  if (elemento.ancho <= 0 || elemento.alto <= 0 || fotograma.ancho <= 0 || fotograma.alto <= 0) {
    return { x: redondear(limitar(fraccion.x)), y: redondear(limitar(fraccion.y)) };
  }
  const escala = Math.max(elemento.ancho / fotograma.ancho, elemento.alto / fotograma.alto);
  const anchoVisible = fotograma.ancho * escala;
  const altoVisible = fotograma.alto * escala;
  const desplX = (elemento.ancho - anchoVisible) / 2;
  const desplY = (elemento.alto - altoVisible) / 2;
  const px = fraccion.x * elemento.ancho;
  const py = fraccion.y * elemento.alto;
  return {
    x: redondear(limitar((px - desplX) / anchoVisible)),
    y: redondear(limitar((py - desplY) / altoVisible)),
  };
}

import type { Punto, Tamano } from '../../funcionalidades/captura/servicios/tap';

/** Rectángulo en píxeles CSS del visor (origen arriba a la izquierda). */
export interface Rect {
  readonly x: number;
  readonly y: number;
  readonly ancho: number;
  readonly alto: number;
}

/**
 * Métricas del rótulo del objetivo fijado (`.fijada .rotulo`): 14 px con interlineado 1,4 y relleno 2 × 6 px → 24 px
 * de alto. El ancho se estima por carácter con holgura (0,6 em; Lato negrita mide ≈ 0,5 em): sobrestimar solo aleja
 * la lupa un poco más, subestimar la dejaría encima del texto.
 */
export const ROTULO_ALTO = 24;
const ROTULO_PX_CARACTER = 8.4;
const ROTULO_RELLENO_X = 12;
/** `bottom: calc(100% + 4px)` fuera de la caja; `top: 4px; left: 4px` dentro. */
const ROTULO_SEPARACION = 4;

/** Dónde queda el rótulo de la caja fijada, recortado al visor (la capa tiene `overflow: hidden`). */
export function rectRotulo(caja: Rect, texto: string, dentro: boolean, visor: Tamano): Rect {
  const x = dentro ? caja.x + ROTULO_SEPARACION : caja.x;
  const y = dentro ? caja.y + ROTULO_SEPARACION : caja.y - ROTULO_SEPARACION - ROTULO_ALTO;
  const ancho = Math.max(0, Math.min(texto.length * ROTULO_PX_CARACTER + ROTULO_RELLENO_X, visor.ancho - x));
  return { x, y, ancho, alto: ROTULO_ALTO };
}

/** Área común de dos rectángulos (0 si no se tocan). */
export function solape(a: Rect, b: Rect): number {
  const ancho = Math.min(a.x + a.ancho, b.x + b.ancho) - Math.max(a.x, b.x);
  const alto = Math.min(a.y + a.alto, b.y + b.alto) - Math.max(a.y, b.y);
  return ancho > 0 && alto > 0 ? ancho * alto : 0;
}

const centro = (r: Rect): Punto => ({ x: r.x + r.ancho / 2, y: r.y + r.alto / 2 });

/**
 * Esquina superior izquierda (px del visor) de la lupa circular de `diametro`, para que confirme la zona sin tapar el
 * rótulo ni la caja del objetivo. El rótulo va siempre en la parte de arriba (encima de la caja, o dentro de ella si la
 * caja toca el borde superior), así que la preferencia es:
 * 1. Debajo de la caja, centrada en el toque.
 * 2. A un lado de la caja (primero el de más sitio), a la altura del toque o, si ahí pisa el rótulo, bajo su línea.
 * 3. Una esquina del visor, la más alejada del rótulo.
 * Gana el primer candidato que cabe en el visor sin pisar rótulo ni caja. Si ninguno lo logra (la caja llena el visor),
 * el que menos pise el rótulo y, a igualdad, la caja. El resultado siempre queda dentro del visor con `margen`.
 */
export function posicionLupa(visor: Tamano, caja: Rect, rotulo: Rect | null, toque: Punto, diametro: number, margen = 8): Punto {
  const maxX = Math.max(margen, visor.ancho - diametro - margen);
  const maxY = Math.max(margen, visor.alto - diametro - margen);
  const enX = (x: number) => Math.min(Math.max(x, margen), maxX);
  const enY = (y: number) => Math.min(Math.max(y, margen), maxY);
  const radio = diametro / 2;

  const candidatos: Punto[] = [{ x: enX(toque.x - radio), y: caja.y + caja.alto + margen }];
  const derecha = caja.x + caja.ancho + margen;
  const izquierda = caja.x - margen - diametro;
  const lados = visor.ancho - (caja.x + caja.ancho) >= caja.x ? [derecha, izquierda] : [izquierda, derecha];
  const alturas = rotulo ? [enY(toque.y - radio), enY(rotulo.y + rotulo.alto + margen)] : [enY(toque.y - radio)];
  for (const x of lados) for (const y of alturas) candidatos.push({ x, y });
  const referencia = centro(rotulo ?? caja);
  const esquinas: Punto[] = [
    { x: margen, y: margen },
    { x: maxX, y: margen },
    { x: margen, y: maxY },
    { x: maxX, y: maxY },
  ];
  const distancia = (p: Punto) => Math.hypot(p.x + radio - referencia.x, p.y + radio - referencia.y);
  candidatos.push(...esquinas.sort((a, b) => distancia(b) - distancia(a)));

  const huella = (p: Punto): Rect => ({ x: p.x, y: p.y, ancho: diametro, alto: diametro });
  const pisaRotulo = (p: Punto) => (rotulo ? solape(huella(p), rotulo) : 0);
  const pisaCaja = (p: Punto) => solape(huella(p), caja);
  const cabe = (p: Punto) => p.x >= margen && p.x <= maxX && p.y >= margen && p.y <= maxY;

  // Píxeles enteros: el margen de 8 px absorbe el redondeo.
  const entero = (p: Punto): Punto => ({ x: Math.round(p.x), y: Math.round(p.y) });
  const libre = candidatos.find((p) => cabe(p) && pisaRotulo(p) === 0 && pisaCaja(p) === 0);
  if (libre) return entero(libre);
  let mejor = { x: enX(candidatos[0]!.x), y: enY(candidatos[0]!.y) };
  for (const c of candidatos) {
    const p = { x: enX(c.x), y: enY(c.y) };
    if (pisaRotulo(p) < pisaRotulo(mejor) || (pisaRotulo(p) === pisaRotulo(mejor) && pisaCaja(p) < pisaCaja(mejor))) mejor = p;
  }
  return entero(mejor);
}

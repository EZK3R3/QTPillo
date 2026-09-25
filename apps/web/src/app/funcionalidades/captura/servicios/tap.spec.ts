import type { Deteccion } from '../deteccion/deteccion';
import {
  anclajeEnCaja,
  cajaEnElemento,
  cajaEnPunto,
  distanciaACaja,
  fotogramaAElemento,
  puntoEnCaja,
  regionLupa,
  tapAFotograma,
} from './tap';

/** Geometría de la selección (T12): cover/contain, caja bajo el tap, inversa para dibujar y región de la lupa. */

const det = (bbox: [number, number, number, number], confianza = 0.8, clase: Deteccion['clase'] = 'car'): Deteccion => ({ bbox, clase, confianza });

describe('tapAFotograma con ajuste', () => {
  it('cover es el ajuste por defecto: mismo resultado con y sin el cuarto argumento', () => {
    const e = { ancho: 300, alto: 400 };
    const f = { ancho: 1920, alto: 1080 };
    for (const p of [{ x: 0, y: 0 }, { x: 0.5, y: 0.5 }, { x: 0.9, y: 0.2 }]) {
      expect(tapAFotograma(p, e, f, 'cover')).toEqual(tapAFotograma(p, e, f));
    }
  });

  it('contain con franjas arriba y abajo: el centro es el centro y la franja se lleva al borde', () => {
    // Imagen 4:3 (800×600) en un elemento 400×400: se escala a 400×300 con franjas de 50 px arriba y abajo.
    const e = { ancho: 400, alto: 400 };
    const f = { ancho: 800, alto: 600 };
    expect(tapAFotograma({ x: 0.5, y: 0.5 }, e, f, 'contain')).toEqual({ x: 0.5, y: 0.5 });
    expect(tapAFotograma({ x: 0.25, y: 0.125 }, e, f, 'contain')).toEqual({ x: 0.25, y: 0 });
    expect(tapAFotograma({ x: 0.75, y: 0.875 }, e, f, 'contain')).toEqual({ x: 0.75, y: 1 });
    expect(tapAFotograma({ x: 0.5, y: 0.02 }, e, f, 'contain')).toEqual({ x: 0.5, y: 0 });
    // 100 px desde arriba = 50 px dentro de la imagen de 300 → 1/6.
    expect(tapAFotograma({ x: 0.5, y: 0.25 }, e, f, 'contain').y).toBe(0.1667);
  });

  it('contain con franjas a los lados (imagen vertical en elemento apaisado)', () => {
    const e = { ancho: 800, alto: 400 };
    const f = { ancho: 300, alto: 400 };
    // Escala 1 → imagen 300×400 centrada con franjas de 250 px.
    expect(tapAFotograma({ x: 250 / 800, y: 0 }, e, f, 'contain')).toEqual({ x: 0, y: 0 });
    expect(tapAFotograma({ x: 550 / 800, y: 1 }, e, f, 'contain')).toEqual({ x: 1, y: 1 });
    expect(tapAFotograma({ x: 0.05, y: 0.5 }, e, f, 'contain')).toEqual({ x: 0, y: 0.5 });
  });

  it('tamaños en 0: devuelve la fracción recortada, también con contain', () => {
    expect(tapAFotograma({ x: 1.4, y: -0.2 }, { ancho: 0, alto: 0 }, { ancho: 640, alto: 480 }, 'contain')).toEqual({ x: 1, y: 0 });
  });
});

describe('fotogramaAElemento y cajaEnElemento', () => {
  it('son la inversa de tapAFotograma (dentro de lo visible)', () => {
    for (const ajuste of ['cover', 'contain'] as const) {
      const e = { ancho: 360, alto: 600 };
      const f = { ancho: 1920, alto: 1080 };
      const fr = fotogramaAElemento({ x: 0.5, y: 0.4 }, e, f, ajuste);
      const vuelta = tapAFotograma(fr, e, f, ajuste);
      expect(vuelta.x).toBeCloseTo(0.5, 3);
      expect(vuelta.y).toBeCloseTo(0.4, 3);
    }
  });

  it('cover: una caja en el lado recortado queda recortada a lo visible o desaparece', () => {
    // 1920×1080 en 300×400 (vertical): se ve solo la franja central del ancho.
    const e = { ancho: 300, alto: 400 };
    const f = { ancho: 1920, alto: 1080 };
    expect(cajaEnElemento([0, 0.1, 0.1, 0.1], e, f, 'cover')).toBeNull();
    const centro = cajaEnElemento([0.45, 0.45, 0.1, 0.1], e, f, 'cover')!;
    expect(centro[0]).toBeGreaterThan(0);
    expect(centro[2]).toBeGreaterThan(0.1); // se ve ampliada
    const parcial = cajaEnElemento([0.2, 0.2, 0.2, 0.2], e, f, 'cover')!;
    expect(parcial[0]).toBe(0);
  });

  it('contain: la caja completa se desplaza a la zona de la imagen', () => {
    const caja = cajaEnElemento([0, 0, 1, 1], { ancho: 400, alto: 400 }, { ancho: 800, alto: 600 }, 'contain')!;
    expect(caja).toEqual([0, 0.125, 1, 0.75]);
  });

  it('sin tamaños devuelve el punto tal cual', () => {
    expect(fotogramaAElemento({ x: 0.3, y: 0.7 }, { ancho: 0, alto: 0 }, { ancho: 10, alto: 10 })).toEqual({ x: 0.3, y: 0.7 });
  });
});

describe('cajaEnPunto', () => {
  const carro = det([0.1, 0.4, 0.3, 0.3], 0.9);
  const bus = det([0.5, 0.2, 0.4, 0.6], 0.7, 'bus');
  const moto = det([0.6, 0.5, 0.1, 0.2], 0.6, 'motorcycle');

  it('elige la caja que contiene el punto', () => {
    expect(cajaEnPunto([carro, bus], { x: 0.2, y: 0.5 })).toBe(carro);
    expect(cajaEnPunto([carro, bus], { x: 0.7, y: 0.3 })).toBe(bus);
  });

  it('bordes y esquinas cuentan como dentro', () => {
    expect(cajaEnPunto([carro], { x: 0.1, y: 0.4 })).toBe(carro);
    expect(cajaEnPunto([carro], { x: 0.4, y: 0.7 })).toBe(carro);
  });

  it('con cajas anidadas gana la de menor área (la moto delante del bus)', () => {
    expect(cajaEnPunto([bus, moto], { x: 0.65, y: 0.6 })).toBe(moto);
    expect(cajaEnPunto([moto, bus], { x: 0.65, y: 0.6 })).toBe(moto);
  });

  it('empate de área: gana la de mayor confianza sin importar el orden', () => {
    const a = det([0.2, 0.2, 0.2, 0.2], 0.5);
    const b = det([0.25, 0.25, 0.2, 0.2], 0.8);
    expect(cajaEnPunto([a, b], { x: 0.3, y: 0.3 })).toBe(b);
    expect(cajaEnPunto([b, a], { x: 0.3, y: 0.3 })).toBe(b);
  });

  it('fuera de todas: la más cercana dentro del radio; fuera del radio, null', () => {
    expect(cajaEnPunto([carro, bus], { x: 0.44, y: 0.5 })).toBe(carro); // a 0,04 del carro, 0,06 del bus
    expect(cajaEnPunto([carro, bus], { x: 0.45, y: 0.95 }, 0.06)).toBeNull();
    expect(cajaEnPunto([carro], { x: 0.45, y: 0.5 }, 0.1)).toBe(carro);
  });

  it('dentro de una gana a cerca de otra más confiable', () => {
    const cerca = det([0.5, 0.5, 0.1, 0.1], 0.99);
    const dentro = det([0.2, 0.4, 0.28, 0.3], 0.41);
    expect(cajaEnPunto([cerca, dentro], { x: 0.47, y: 0.55 })).toBe(dentro);
  });

  it('sin detecciones, null', () => {
    expect(cajaEnPunto([], { x: 0.5, y: 0.5 })).toBeNull();
  });

  it('distanciaACaja: 0 dentro, euclídea desde la esquina fuera', () => {
    expect(distanciaACaja({ x: 0.2, y: 0.5 }, carro.bbox)).toBe(0);
    expect(distanciaACaja({ x: 0.43, y: 0.74 }, carro.bbox)).toBeCloseTo(0.05, 6);
  });
});

describe('anclaje y lupa', () => {
  it('puntoEnCaja y anclajeEnCaja son inversas y la caja degenerada ancla al centro', () => {
    const bbox = [0.2, 0.3, 0.4, 0.2] as const;
    const anclaje = anclajeEnCaja(bbox, { x: 0.3, y: 0.35 });
    expect(anclaje.x).toBeCloseTo(0.25, 9);
    expect(anclaje.y).toBeCloseTo(0.25, 9);
    expect(puntoEnCaja(bbox, anclaje)).toEqual({ x: 0.3, y: 0.35 });
    expect(puntoEnCaja([0.5, 0.5, 0.2, 0.2], { x: 0.5, y: 0.5 })).toEqual({ x: 0.6, y: 0.6 });
    expect(anclajeEnCaja([0.1, 0.1, 0, 0.2], { x: 0.3, y: 0.3 })).toEqual({ x: 0.5, y: 0.5 });
  });

  it('regionLupa: lado = diámetro / (escala × aumento), centrada y dentro del fotograma', () => {
    // cover 1920×1080 en 480×270 → escala 0,25; diámetro 112, aumento 2 → lado 224 px del fotograma.
    const r = regionLupa({ x: 0.5, y: 0.5 }, { ancho: 480, alto: 270 }, { ancho: 1920, alto: 1080 }, 'cover', 112, 2)!;
    expect(r.sw).toBe(224);
    expect(r.sx).toBe(960 - 112);
    expect(r.sy).toBe(540 - 112);
    const esquina = regionLupa({ x: 1, y: 0 }, { ancho: 480, alto: 270 }, { ancho: 1920, alto: 1080 }, 'cover', 112, 2)!;
    expect(esquina.sx).toBe(1920 - 224);
    expect(esquina.sy).toBe(0);
    expect(regionLupa({ x: 0.5, y: 0.5 }, { ancho: 0, alto: 0 }, { ancho: 10, alto: 10 }, 'cover', 112)).toBeNull();
    const pequeno = regionLupa({ x: 0.5, y: 0.5 }, { ancho: 1000, alto: 1000 }, { ancho: 40, alto: 40 }, 'contain', 112, 0.001)!;
    expect(pequeno.sw).toBe(40);
  });
});

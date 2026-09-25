import { ROTULO_ALTO, posicionLupa, rectRotulo, solape, type Rect } from './seleccion-vehiculo.logica';

/**
 * Geometría de la lupa del lock-on: nunca sobre el rótulo «Vehículo marcado · Carro 78 %» ni sobre la caja fijada si hay
 * sitio, siempre dentro del visor. Visor de referencia: el de la captura e2e en un teléfono de 412 px (≈ 380 × 518).
 */
const VISOR = { ancho: 380, alto: 518 };
const D = 112;
const TEXTO = 'Vehículo marcado · Carro 78 %';
const lupa = (p: { x: number; y: number }): Rect => ({ x: p.x, y: p.y, ancho: D, alto: D });

describe('rectRotulo', () => {
  it('fuera de la caja va encima, pegado a su borde izquierdo, con el alto del rótulo', () => {
    const r = rectRotulo({ x: 75, y: 343, ancho: 166, alto: 80 }, TEXTO, false, VISOR);
    expect(r).toEqual({ x: 75, y: 343 - 4 - ROTULO_ALTO, ancho: expect.any(Number), alto: ROTULO_ALTO });
    // Holgado: el texto real mide ≈ 200 px; se estima por encima para no quedarse corto.
    expect(r.ancho).toBeGreaterThan(200);
  });

  it('dentro de la caja va arriba a la izquierda y se recorta al borde del visor', () => {
    const r = rectRotulo({ x: 300, y: 2, ancho: 80, alto: 60 }, TEXTO, true, VISOR);
    expect(r).toEqual({ x: 304, y: 6, ancho: 76, alto: ROTULO_ALTO });
  });
});

describe('posicionLupa', () => {
  it('caja con sitio debajo: la lupa va debajo, centrada en el toque', () => {
    const caja = { x: 100, y: 150, ancho: 160, alto: 100 };
    const rotulo = rectRotulo(caja, TEXTO, false, VISOR);
    const p = posicionLupa(VISOR, caja, rotulo, { x: 180, y: 200 }, D);
    expect(p).toEqual({ x: 124, y: 258 });
    expect(solape(lupa(p), rotulo)).toBe(0);
    expect(solape(lupa(p), caja)).toBe(0);
  });

  it('caja baja (la de la captura e2e): a un lado, bajo la línea del rótulo que se extiende hacia ese lado', () => {
    const caja = { x: 75, y: 343, ancho: 166, alto: 80 };
    const rotulo = rectRotulo(caja, TEXTO, false, VISOR);
    const p = posicionLupa(VISOR, caja, rotulo, { x: 158, y: 383 }, D);
    expect(p).toEqual({ x: 249, y: 347 });
    expect(solape(lupa(p), rotulo)).toBe(0);
    expect(solape(lupa(p), caja)).toBe(0);
  });

  it('caja pegada arriba con el rótulo dentro: la lupa va debajo', () => {
    const caja = { x: 120, y: 4, ancho: 180, alto: 120 };
    const rotulo = rectRotulo(caja, TEXTO, true, VISOR);
    const p = posicionLupa(VISOR, caja, rotulo, { x: 210, y: 64 }, D);
    expect(p).toEqual({ x: 154, y: 132 });
    expect(solape(lupa(p), rotulo)).toBe(0);
  });

  it('caja en la esquina superior izquierda: debajo, sin salirse por la izquierda', () => {
    const caja = { x: 0, y: 0, ancho: 150, alto: 140 };
    const rotulo = rectRotulo(caja, TEXTO, true, VISOR);
    expect(posicionLupa(VISOR, caja, rotulo, { x: 20, y: 70 }, D)).toEqual({ x: 8, y: 148 });
  });

  it('caja en la esquina inferior derecha: al lado izquierdo, que es el que tiene sitio', () => {
    const caja = { x: 250, y: 400, ancho: 125, alto: 110 };
    const rotulo = rectRotulo(caja, TEXTO, false, VISOR);
    const p = posicionLupa(VISOR, caja, rotulo, { x: 312, y: 455 }, D);
    expect(p).toEqual({ x: 130, y: 398 });
    expect(solape(lupa(p), rotulo)).toBe(0);
    expect(solape(lupa(p), caja)).toBe(0);
  });

  it('caja que llena el visor: pisa la caja lo imprescindible pero nunca el rótulo', () => {
    const caja = { x: 10, y: 40, ancho: 360, alto: 470 };
    const rotulo = rectRotulo(caja, TEXTO, false, VISOR);
    const p = posicionLupa(VISOR, caja, rotulo, { x: 190, y: 275 }, D);
    expect(p).toEqual({ x: 260, y: 219 });
    expect(solape(lupa(p), rotulo)).toBe(0);
  });

  it('sin rótulo (null) también la saca de la caja', () => {
    const caja = { x: 100, y: 100, ancho: 100, alto: 100 };
    expect(posicionLupa(VISOR, caja, null, { x: 150, y: 150 }, D)).toEqual({ x: 94, y: 208 });
  });

  it('visor más pequeño que la lupa: se queda en el margen, sin coordenadas negativas (la capa recorta el resto)', () => {
    const caja = { x: 20, y: 20, ancho: 60, alto: 50 };
    const p = posicionLupa({ ancho: 100, alto: 90 }, caja, rectRotulo(caja, TEXTO, false, { ancho: 100, alto: 90 }), { x: 50, y: 45 }, D);
    expect(p).toEqual({ x: 8, y: 8 });
  });

  it('barrido de cajas por todo el visor: siempre dentro del visor y nunca sobre el rótulo', () => {
    for (let x = 0; x <= 300; x += 20) {
      for (let y = 0; y <= 440; y += 20) {
        for (const [ancho, alto] of [
          [60, 50],
          [120, 90],
          [200, 160],
          [360, 300],
        ] as const) {
          const caja = { x, y, ancho: Math.min(ancho, VISOR.ancho - x), alto: Math.min(alto, VISOR.alto - y) };
          const dentro = caja.y / VISOR.alto < 0.08;
          const rotulo = rectRotulo(caja, TEXTO, dentro, VISOR);
          const toque = { x: caja.x + caja.ancho / 2, y: caja.y + caja.alto / 2 };
          const p = posicionLupa(VISOR, caja, rotulo, toque, D);
          const caso = JSON.stringify({ caja, p });
          expect(p.x, caso).toBeGreaterThanOrEqual(8);
          expect(p.y, caso).toBeGreaterThanOrEqual(8);
          expect(p.x + D, caso).toBeLessThanOrEqual(VISOR.ancho - 8);
          expect(p.y + D, caso).toBeLessThanOrEqual(VISOR.alto - 8);
          expect(solape(lupa(p), rotulo), caso).toBe(0);
        }
      }
    }
  });
});

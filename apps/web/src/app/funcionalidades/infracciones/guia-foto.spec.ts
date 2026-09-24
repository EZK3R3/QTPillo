import { GUIA_FOTO } from './guia-foto';

/**
 * La guía orienta la foto sin salirse del código: cada pista remite a un literal vigente del corpus CNT
 * (lote 91, Res. 3027/2010 art. 1). Las ciclorrutas son C.14 lit. c (motos transitando por ellas), no C.02.
 */
describe('GUIA_FOTO', () => {
  it('C.02 (estacionar en sitio prohibido) remite a sus literales y no menciona ciclorrutas', () => {
    const texto = GUIA_FOTO['C.02']?.debeVerse.join(' ') ?? '';
    expect(texto).not.toMatch(/ciclo(rruta|vía)/i);
    // a: andén · e: zona reservada · g: distancia a la acera o a la intersección · h: doble fila.
    for (const pista of ['andén', 'zona reservada', 'acera', 'doble fila']) expect(texto).toContain(pista);
  });

  it('cada guía tiene al menos una pista y solo C.24 fija literal', () => {
    for (const [codigo, guia] of Object.entries(GUIA_FOTO)) {
      expect(guia.debeVerse.length, codigo).toBeGreaterThan(0);
      expect(guia.literal === undefined || codigo === 'C.24', codigo).toBe(true);
    }
  });
});

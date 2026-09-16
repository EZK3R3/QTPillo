import { sha256Hex } from './hash.service';
import { calcularHuella } from './huella.service';

describe('sha256Hex (WebCrypto)', () => {
  it('coincide con los vectores conocidos de SHA-256', async () => {
    expect(await sha256Hex('')).toBe('e3b0c44298fc1c149afbf4c8996fb92427ae41e4649b934ca495991b7852b855');
    expect(await sha256Hex('abc')).toBe('ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad');
  });

  it('hashea exactamente los bytes de un Blob o un buffer', async () => {
    const bytes = new TextEncoder().encode('abc');
    const esperado = 'ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad';
    expect(await sha256Hex(bytes)).toBe(esperado);
    expect(await sha256Hex(bytes.buffer.slice(0))).toBe(esperado);
    expect(await sha256Hex(new Blob([bytes], { type: 'image/jpeg' }))).toBe(esperado);
  });

  it('usa UTF-8 para el texto (igual que digest(text) en la base)', async () => {
    const utf8 = await sha256Hex(new TextEncoder().encode('Autorización'));
    expect(await sha256Hex('Autorización')).toBe(utf8);
  });
});

describe('calcularHuella', () => {
  const datos = {
    userAgent: 'Mozilla/5.0 (Linux; Android 14) Sintetico',
    plataforma: 'Linux armv8l',
    idioma: 'es-CO',
    zonaHoraria: 'America/Bogota',
    resolucion: '412x915@2.625',
  };

  it('es hex de 32 caracteres, cumple el CHECK de la base y es estable', async () => {
    const h = await calcularHuella(datos);
    expect(h).toMatch(/^[0-9a-f]{32}$/);
    expect(h).toMatch(/^[0-9a-f]{16,64}$/);
    expect(await calcularHuella(datos)).toBe(h);
  });

  it('cambia si cambia cualquiera de los cinco datos', async () => {
    const base = await calcularHuella(datos);
    expect(await calcularHuella({ ...datos, zonaHoraria: 'UTC' })).not.toBe(base);
    expect(await calcularHuella({ ...datos, resolucion: '390x844@3' })).not.toBe(base);
  });
});

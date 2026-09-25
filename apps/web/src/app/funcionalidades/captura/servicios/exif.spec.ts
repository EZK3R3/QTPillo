import { vi } from 'vitest';

import { SOFTWARE_PWA, desdeCadenaBinaria, escribirExif, espejoExif, formatearDesfase, formatearFechaExif } from './exif-escritura';
import { interpretarExif, leerExif } from './exif-lectura.service';
import { RESERVA_EXIF_BYTES, codificarConExif, type ImagenCodificada, type LimitesCaptura } from './imagen.service';

/**
 * T10 — EXIF del original: la lista blanca se escribe en el JPEG final y se lee de vuelta con exifr (ida y vuelta), el
 * espejo del contrato nunca lleva coordenadas y el JPEG final sigue cabiendo en `max_bytes`.
 */

/** JPEG sintético mínimo (1×1, gris) sin EXIF. */
const JPEG_1X1 =
  '/9j/4AAQSkZJRgABAQEASABIAAD/2wBDAP//////////////////////////////////////////////////////////////////////////////////////wgALCAABAAEBAREA/8QAFBABAAAAAAAAAAAAAAAAAAAAAP/aAAgBAQABPxA=';

const bytesJpeg = () => desdeCadenaBinaria(atob(JPEG_1X1));
const jpeg = () => new Blob([bytesJpeg().buffer as ArrayBuffer], { type: 'image/jpeg' });

async function aBytes(blob: Blob): Promise<Uint8Array> {
  return new Uint8Array(typeof blob.arrayBuffer === 'function' ? await blob.arrayBuffer() : await new Response(blob).arrayBuffer());
}

// 2026-09-14 08:42:07 en la hora local del proceso de pruebas.
const FECHA = new Date(2026, 8, 14, 8, 42, 7);

describe('exif-escritura — formato', () => {
  it('DateTimeOriginal en hora local con el formato EXIF y OffsetTimeOriginal ±HH:MM', () => {
    expect(formatearFechaExif(FECHA)).toBe('2026:09:14 08:42:07');
    expect(formatearDesfase(FECHA)).toMatch(/^[+-]\d{2}:\d{2}$/);
    const bogota = { getTimezoneOffset: () => 300 } as Date;
    expect(formatearDesfase(bogota)).toBe('-05:00');
  });

  it('con desfase explícito (galería, America/Bogota) escribe la hora de pared de Bogotá sea cual sea la zona del proceso', () => {
    // 2026-09-14 13:42:07 UTC = 08:42:07 en Bogotá (-05:00).
    const instante = new Date(Date.UTC(2026, 8, 14, 13, 42, 7));
    expect(formatearFechaExif(instante, -300)).toBe('2026:09:14 08:42:07');
    expect(formatearDesfase(instante, -300)).toBe('-05:00');
    expect(formatearDesfase(instante, 330)).toBe('+05:30');
    // Un desfase fuera de ±14 h o no entero se ignora: vuelve a la hora local.
    expect(formatearFechaExif(FECHA, 9999)).toBe(formatearFechaExif(FECHA));
    expect(espejoExif({ fecha: instante, desfase_min: -300 }).datetime_original).toBe('2026:09:14 08:42:07');
  });

  it('el espejo del contrato recorta a 60 ASCII, fija orientation = 1 y dice gps como booleano, sin coordenadas', () => {
    const espejo = espejoExif({ make: 'Google', model: `Pixel ${'9'.repeat(80)}`, fecha: FECHA, gps: { lat: 6.2442, lon: -75.5812, altitud_m: 1495, precision_m: 12.3 } });
    expect(espejo).toEqual({
      make: 'Google',
      model: `Pixel ${'9'.repeat(54)}`,
      datetime_original: '2026:09:14 08:42:07',
      orientation: 1,
      software: SOFTWARE_PWA,
      gps: true,
    });
    expect(JSON.stringify(espejo)).not.toMatch(/6\.24|75\.58|1495|12\.3/);
    expect(espejoExif({ fecha: FECHA })).toEqual({ datetime_original: '2026:09:14 08:42:07', orientation: 1, software: SOFTWARE_PWA, gps: false });
    expect(espejoExif({ fecha: FECHA, gps: { lat: 91, lon: 0 } }).gps).toBe(false);
  });
});

describe('exif — ida y vuelta (escribir con piexifjs → leer con exifr)', () => {
  it('la lista blanca vuelve igual: Make, Model, DateTimeOriginal, Offset, GPS, Orientation y Software', async () => {
    const final = await escribirExif(jpeg(), {
      make: 'Google',
      model: 'Pixel 8',
      fecha: FECHA,
      gps: { lat: 6.2442, lon: -75.5812, altitud_m: 1495.4, precision_m: 12.3 },
    });
    expect(final.type).toBe('image/jpeg');
    const bytes = await aBytes(final);
    expect([bytes[0], bytes[1]]).toEqual([0xff, 0xd8]);
    expect(bytes.length).toBeGreaterThan(bytesJpeg().length);

    const leido = await leerExif(final);
    expect(leido).toMatchObject({
      presente: true,
      make: 'Google',
      model: 'Pixel 8',
      datetime_original: '2026:09:14 08:42:07',
      offset: formatearDesfase(FECHA),
      orientation: 1,
      software: SOFTWARE_PWA,
    });
    expect(leido.gps?.lat).toBeCloseTo(6.2442, 4);
    expect(leido.gps?.lon).toBeCloseTo(-75.5812, 4);
    expect(leido.gps?.alt).toBeCloseTo(1495.4, 1);
    expect(leido.gps?.error_m).toBeCloseTo(12.3, 1);
  });

  it('con desfase explícito el JPEG lleva la hora de Bogotá y OffsetTimeOriginal -05:00', async () => {
    const instante = new Date(Date.UTC(2026, 8, 14, 13, 42, 7));
    const leido = await leerExif(await escribirExif(jpeg(), { fecha: instante, desfase_min: -300 }));
    expect(leido).toMatchObject({ datetime_original: '2026:09:14 08:42:07', offset: '-05:00' });
  });

  it('interpretarExif lee el error horizontal (GPSHPositioningError) y el DOP del GPS', () => {
    expect(interpretarExif({ latitude: 6.25, longitude: -75.56, GPSHPositioningError: 8.5, GPSDOP: 1.2 }).gps).toEqual({ lat: 6.25, lon: -75.56, error_m: 8.5, dop: 1.2 });
    expect(interpretarExif({ latitude: 6.25, longitude: -75.56, GPSHPositioningError: -1, GPSDOP: 0 }).gps).toEqual({ lat: 6.25, lon: -75.56 });
  });

  it('sin GPS no escribe el bloque GPS; escribir dos veces no duplica el EXIF', async () => {
    const una = await escribirExif(jpeg(), { make: 'Apple', model: 'iPhone', fecha: FECHA });
    const dos = await escribirExif(una, { make: 'Apple', model: 'iPhone', fecha: FECHA });
    expect(dos.size).toBe(una.size);
    const leido = await leerExif(dos);
    expect(leido.make).toBe('Apple');
    expect(leido.gps).toBeUndefined();
  });

  it('un archivo sin EXIF o que no es imagen se lee como «sin EXIF», sin lanzar', async () => {
    expect(await leerExif(jpeg())).toEqual({ presente: false });
    expect(await leerExif(new Blob(['no soy una imagen']))).toEqual({ presente: false });
    await expect(escribirExif(new Blob(['x']), { fecha: FECHA })).rejects.toThrow('exif_no_jpeg');
  });

  it('interpretarExif descarta valores de otro tipo y lee la exposición solo para la UI', () => {
    expect(
      interpretarExif({
        Make: 'Canon\0',
        Orientation: 9,
        DateTimeOriginal: '2026-09-14 08:42',
        ExposureTime: 0.004,
        FNumber: 1.8,
        ISO: 100,
        FocalLength: 4.2,
        LensModel: 'Lente sintético',
        latitude: 200,
        longitude: 10,
      }),
    ).toEqual({ presente: true, make: 'Canon', exposicion: { tiempo_s: 0.004, numero_f: 1.8, iso: 100, focal_mm: 4.2, lente: 'Lente sintético' } });
  });
});

describe('codificarConExif — el JPEG final cabe en max_bytes', () => {
  const limites: LimitesCaptura = { max_bytes: 1_572_864, max_px_lado: 2048, max_fotos: 3, mime: ['image/jpeg'] };
  const imagen = (tamano: number): ImagenCodificada => ({ blob: new Blob([new Uint8Array(tamano)], { type: 'image/jpeg' }), ancho: 2048, alto: 1536, calidad: 0.85 });

  it('recodifica con la reserva del EXIF y devuelve el Blob con EXIF', async () => {
    const recodificar = vi.fn(async (l: LimitesCaptura) => imagen(l.max_bytes));
    const escribir = vi.fn(async (b: Blob) => new Blob([b, new Uint8Array(600)], { type: 'image/jpeg' }));
    const final = await codificarConExif(recodificar, limites, { fecha: FECHA }, escribir);
    expect(recodificar).toHaveBeenCalledTimes(1);
    expect(recodificar.mock.calls[0]?.[0].max_bytes).toBe(limites.max_bytes - RESERVA_EXIF_BYTES);
    expect(final.blob.size).toBeLessThanOrEqual(limites.max_bytes);
    expect(final.blob.size).toBe(limites.max_bytes - RESERVA_EXIF_BYTES + 600);
    expect(final).toMatchObject({ ancho: 2048, alto: 1536 });
  });

  it('si el EXIF no cabe, vuelve a recodificar con un tope más bajo; si nunca cabe, falla', async () => {
    const recodificar = vi.fn(async (l: LimitesCaptura) => imagen(l.max_bytes));
    const escribir = vi.fn(async (b: Blob) => new Blob([b, new Uint8Array(RESERVA_EXIF_BYTES + 500)], { type: 'image/jpeg' }));
    const final = await codificarConExif(recodificar, limites, { fecha: FECHA }, escribir);
    expect(recodificar).toHaveBeenCalledTimes(2);
    expect(final.blob.size).toBeLessThanOrEqual(limites.max_bytes);

    const enorme = vi.fn(async (b: Blob) => new Blob([b, new Uint8Array(limites.max_bytes)], { type: 'image/jpeg' }));
    await expect(codificarConExif(recodificar, limites, { fecha: FECHA }, enorme)).rejects.toThrow('imagen_demasiado_grande');
  });
});

import { MAX_DESCRIPCION, VERSION_CLIENTE, construirPayload, type FotoCapturada } from './modelo';

const UID = '5e8d1c2b-7a6f-4e3d-9c1b-0a2f3e4d5c6b';
const REPORTE = '2f3a9c1e-8b47-4d2a-9f31-6c0e5a7b8d90';

function foto(id: string, lat: number, tap = { x: 0.48, y: 0.61 }): FotoCapturada {
  return {
    evidencia_id: id,
    sha256: 'e3b0c44298fc1c149afbf4c8996fb92427ae41e4649b934ca495991b7852b855',
    url: 'blob:sintetico',
    imagen: { blob: new Blob([new Uint8Array(1234)], { type: 'image/jpeg' }), ancho: 2048, alto: 1536, calidad: 0.85 },
    tap,
    posicion: { lat, lon: -75.58123456789, precision_m: 12.345 },
    capturada_en: `2026-09-14T13:42:0${id.length}.000Z`,
  };
}

describe('construirPayload', () => {
  const fotos = [foto('7c1e2d3f-4a5b-4c6d-8e9f-0a1b2c3d4e5f', 6.24420123456), foto('8d2f3e4a-5b6c-4d7e-9f0a-1b2c3d4e5f60', 6.3, { x: 0.1, y: 0.1 })];
  const entrada = {
    reporte_id: REPORTE,
    uid: UID,
    fotos,
    consentimiento: { aviso_legal_id: '0b1c2d3e-4f50-4a6b-8c7d-9e0f1a2b3c4d', sha256: 'f'.repeat(64) },
    fingerprint: '3a7f9c1d2e4b6a8f0c1d2e3f4a5b6c7d',
    revision: { tipo_vehiculo: 'moto' as const, descripcion: '  e2e sintético  ' },
  };

  it('arma rutas <uid>/<reporte_id>/<evidencia_id>.jpg y el payload del contrato', () => {
    const { payload, blobs } = construirPayload(entrada);
    expect(blobs.map((b) => b.ruta_storage)).toEqual(fotos.map((f) => `${UID}/${REPORTE}/${f.evidencia_id}.jpg`));
    expect(blobs.every((b) => !b.subido && b.mime === 'image/jpeg')).toBe(true);
    for (const b of blobs) {
      expect(b.ruta_storage).toMatch(/^[0-9a-f-]{36}\/[0-9a-f-]{36}\/[0-9a-f-]{36}\.(jpg|jpeg|png|webp|heic)$/);
    }
    expect(payload).toMatchObject({
      reporte_id: REPORTE,
      ubicacion: { lat: 6.2442012, lon: -75.5812346 },
      precision_gps_m: 12.3,
      capturado_en: fotos[0]?.capturada_en,
      tap: { x: 0.48, y: 0.61 },
      tipo_vehiculo: 'moto',
      descripcion: 'e2e sintético',
      origen_captura: 'live',
      cliente_version: VERSION_CLIENTE,
    });
    expect(payload.evidencias).toEqual([
      expect.objectContaining({ orden: 1, mime: 'image/jpeg', tamano_bytes: 1234, ancho_px: 2048, alto_px: 1536 }),
      expect.objectContaining({ orden: 2 }),
    ]);
    expect(VERSION_CLIENTE.length).toBeLessThanOrEqual(40);
  });

  it('omite opcionales vacíos y recorta la descripción a 500', () => {
    const { payload } = construirPayload({ ...entrada, revision: { tipo_vehiculo: null, descripcion: '   ' } });
    expect('tipo_vehiculo' in payload).toBe(false);
    expect('descripcion' in payload).toBe(false);
    const largo = construirPayload({ ...entrada, revision: { tipo_vehiculo: null, descripcion: 'x'.repeat(900) } });
    expect(largo.payload.descripcion).toHaveLength(MAX_DESCRIPCION);
  });

  it('sin fotos no hay payload', () => {
    expect(() => construirPayload({ ...entrada, fotos: [] })).toThrow('sin_fotos');
  });
});

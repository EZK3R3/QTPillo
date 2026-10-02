import { version } from '../../../../package.json';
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
    revision: { tipo_vehiculo: 'moto' as const, descripcion: '  e2e sintético  ', excluir_fotos_entrenamiento: false },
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
    const { payload } = construirPayload({ ...entrada, revision: { tipo_vehiculo: null, descripcion: '   ', excluir_fotos_entrenamiento: false } });
    expect(payload).not.toHaveProperty('excluir_fotos_entrenamiento');
    expect(construirPayload({ ...entrada, revision: { ...entrada.revision, excluir_fotos_entrenamiento: true } }).payload.excluir_fotos_entrenamiento).toBe(true);
    expect('tipo_vehiculo' in payload).toBe(false);
    expect('descripcion' in payload).toBe(false);
    const largo = construirPayload({ ...entrada, revision: { tipo_vehiculo: null, descripcion: 'x'.repeat(900), excluir_fotos_entrenamiento: false } });
    expect(largo.payload.descripcion).toHaveLength(MAX_DESCRIPCION);
  });

  it('cliente_version es qtpillo-pwa/<versión de package.json> (T06, sensible a mayúsculas)', () => {
    expect(VERSION_CLIENTE).toBe(`qtpillo-pwa/${version}`);
    expect(VERSION_CLIENTE).toMatch(/^qtpillo-pwa\/[0-9A-Za-z.+-]+$/);
    expect(construirPayload(entrada).payload.cliente_version).toBe(VERSION_CLIENTE);
  });

  it('T10 — metadatos_captura de la foto principal con su objetivo; origen_captura coherente con la vía; sin nulls', () => {
    const metadatos = {
      version: 1 as const,
      via: 'camara' as const,
      dispositivo: { plataforma: 'Android' },
      camara: { ancho_px: 2048, alto_px: 1536 },
      exif_escrito: { datetime_original: '2026:09:14 08:42:07', orientation: 1, gps: true },
      campos: { capturado_en: 'camara' as const, ubicacion: 'gps_dispositivo' as const },
      campos_completados: [],
    };
    const objetivo = { bbox: [0.1, 0.2, 0.3, 0.4], clase: 'car', confianza: 0.9, detector: 'efficientdet-lite0', seleccion: 'detector' } as const;
    const [primera, segunda] = fotos;
    const conMetadatos = [{ ...primera!, metadatos, objetivo: objetivo as never }, { ...segunda!, metadatos: { ...metadatos, dispositivo: { plataforma: 'otra' } } }];
    const { payload } = construirPayload({ ...entrada, fotos: conMetadatos });
    expect(payload.origen_captura).toBe('live');
    expect(payload.metadatos_captura).toEqual({ ...metadatos, objetivo });
    expect(JSON.stringify(payload.metadatos_captura)).not.toContain('null');
    // Sin metadatos (foto sin ellos o entrada antigua de la cola) la clave se omite y el payload sigue siendo válido.
    expect('metadatos_captura' in construirPayload(entrada).payload).toBe(false);
  });

  it('sin fotos no hay payload', () => {
    expect(() => construirPayload({ ...entrada, fotos: [] })).toThrow('sin_fotos');
  });
});

import { Validator, type Schema } from '@cfworker/json-schema';
import esquema from '@contratos/schemas/ingesta_clip.v1.json';
import { describe, expect, it } from 'vitest';

import { construirPayloadClip, rutaStorageClip, type EntradaPayloadClip } from './payload-clip.logica';

/**
 * T4 — payload `ingesta_clip.v1`: rutas `<uid>/<reporte_id>/<uuid>.<ext>`, límites, hashes y 1–3 evidencias.
 * El payload válido se contrasta con el JSON Schema real del contrato.
 */

const validador = new Validator(esquema as unknown as Schema, '2020-12', false);
const UUID = '11111111-2222-4333-8444-555555555555';
const UID = '5e8d1c2b-7a6f-4e3d-9c1b-0a2f3e4d5c6b';
const hash = (c = 'a') => c.repeat(64);

function entrada(extra: Partial<EntradaPayloadClip> = {}): EntradaPayloadClip {
  return {
    reporte_id: UUID,
    uid: UID,
    clip: { evidencia_id: UUID, mime: 'video/webm', tamanoBytes: 5 * 1024 * 1024, duracionS: 10, sha256: hash('b') },
    fotogramas: [
      { evidencia_id: '22222222-2222-4222-8222-222222222222', mime: 'image/jpeg', tamanoBytes: 100_000, ancho: 1280, alto: 720, hash: hash('c'), orden: 1 },
      { evidencia_id: '33333333-3333-4333-8333-333333333333', mime: 'image/jpeg', tamanoBytes: 100_000, ancho: 1280, alto: 720, hash: hash('d'), orden: 2 },
      { evidencia_id: '44444444-4444-4444-8444-444444444444', mime: 'image/jpeg', tamanoBytes: 100_000, ancho: 1280, alto: 720, hash: hash('e'), orden: 3 },
    ],
    ubicacion: { lat: 6.2442012345, lon: -75.5812345678 },
    precision_m: 12.34,
    capturado_en: '2026-10-01T12:00:00.000Z',
    aviso_legal_id: '66666666-6666-4666-8666-666666666666',
    consentimiento_hash: hash('f'),
    cliente_version: 'qtpillo-pwa/0.0.0',
    origen_captura: 'live',
    ...extra,
  };
}

describe('payload-clip.logica — rutas', () => {
  it('arma <uid>/<reporte_id>/<uuid>.<ext>', () => {
    expect(rutaStorageClip(UID, UUID, UUID, 'webm')).toBe(`${UID}/${UUID}/${UUID}.webm`);
  });
});

describe('payload-clip.logica — construirPayloadClip', () => {
  it('la exclusión de fotos del entrenamiento viaja solo como true (válida contra el contrato); false o ausente no añade el campo', () => {
    const excluido = construirPayloadClip(entrada({ excluir_fotos_entrenamiento: true })).payload;
    expect(excluido?.excluir_fotos_entrenamiento).toBe(true);
    expect(validador.validate(excluido).valid).toBe(true);
    for (const valor of [false, undefined]) {
      const payload = construirPayloadClip(entrada({ excluir_fotos_entrenamiento: valor })).payload;
      expect(payload && 'excluir_fotos_entrenamiento' in payload).toBe(false);
    }
  });

  it('un clip de 10 s con 3 fotogramas produce un payload válido contra el contrato', () => {
    const { payload, errores } = construirPayloadClip(entrada());
    expect(errores).toEqual([]);
    expect(payload).not.toBeNull();
    expect(validador.validate(payload).valid).toBe(true);
    expect(payload!.clip.duracion_s).toBe(10);
    expect(payload!.clip.ruta_storage).toBe(`${UID}/${UUID}/${UUID}.webm`);
    expect(payload!.evidencias.map((e) => e.orden)).toEqual([1, 2, 3]);
    expect(payload!.evidencias[0]?.ruta_storage.endsWith('.jpg')).toBe(true);
    expect(payload!.ubicacion).toEqual({ lat: 6.2442012, lon: -75.5812346 });
  });

  it('acepta un solo fotograma', () => {
    const { payload, errores } = construirPayloadClip(entrada({ fotogramas: [entrada().fotogramas[0]!] }));
    expect(errores).toEqual([]);
    expect(validador.validate(payload).valid).toBe(true);
  });

  it('rechaza 0 y 4 fotogramas con CLI-EVIDENCIAS y sin payload', () => {
    const cero = construirPayloadClip(entrada({ fotogramas: [] }));
    expect(cero.payload).toBeNull();
    expect(cero.errores).toContain('CLI-EVIDENCIAS');
    const cuatro = construirPayloadClip(entrada({ fotogramas: [...entrada().fotogramas, { ...entrada().fotogramas[0]!, evidencia_id: '55555555-5555-4555-8555-555555555555', orden: 4 }] }));
    expect(cuatro.payload).toBeNull();
    expect(cuatro.errores).toContain('CLI-EVIDENCIAS');
  });

  it('rechaza duración fuera de 1–23 s, hash inválido, mime no enviable y ubicación inválida', () => {
    expect(construirPayloadClip(entrada({ clip: { ...entrada().clip, duracionS: 0.5 } })).errores).toContain('CLI-DURACION');
    expect(construirPayloadClip(entrada({ clip: { ...entrada().clip, sha256: 'zz' } })).errores).toContain('CLI-HASH');
    expect(construirPayloadClip(entrada({ clip: { ...entrada().clip, mime: 'video/quicktime' } })).errores).toContain('CLI-FORMATO');
    expect(construirPayloadClip(entrada({ ubicacion: { lat: 200, lon: 0 } })).errores).toContain('CLI-UBICACION');
  });

  it('recorta la descripción a 500 caracteres y refleja el origen de la vía', () => {
    const { payload } = construirPayloadClip(entrada({ descripcion: 'x'.repeat(600), origen_captura: 'galeria' }));
    expect(payload!.descripcion).toHaveLength(500);
    expect(payload!.origen_captura).toBe('galeria');
  });
});

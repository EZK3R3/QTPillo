import { describe, expect, it } from 'vitest';

import {
  AlmacenClipsMemoria,
  crearAlmacenClips,
  nombresFotos,
  nombresFotosDe,
  prepararEsquemaClips,
  type EntradaClipCola,
} from './almacen-clips';

/**
 * T6 — almacén de la cola de clips: store separado del de fotos, nombres derivados de las rutas y creación
 * del esquema IndexedDB sin migrar `qtpillo-cola`.
 */

const UID = '5e8d1c2b-7a6f-4e3d-9c1b-0a2f3e4d5c6b';
const REPO = '11111111-2222-4333-8444-555555555555';

function entrada(extra: Partial<EntradaClipCola> = {}): EntradaClipCola {
  return {
    reporte_id: REPO,
    uid: UID,
    clipBlob: new Blob(['clip'], { type: 'video/webm' }),
    clipMime: 'video/webm',
    clipDuracionS: 10,
    clipSha256: 'a'.repeat(64),
    fotogramas: [],
    payload: {
      reporte_id: REPO,
      ubicacion: { lat: 6.24, lon: -75.58 },
      aviso_legal_id: '66666666-6666-4666-8666-666666666666',
      consentimiento_hash: 'f'.repeat(64),
      origen_captura: 'live',
      clip: { ruta_storage: `${UID}/${REPO}/c.webm`, mime: 'video/webm', tamano_bytes: 4, duracion_s: 10, hash_cliente: 'a'.repeat(64) },
      evidencias: [],
    },
    estado: 'en_cola',
    intentos: 0,
    ultimo_codigo: null,
    ultimo_mensaje: null,
    proximo_intento_en: 0,
    creado_en: '2026-10-01T12:00:00Z',
    ...extra,
  };
}

describe('almacen-clips — nombres de fotogramas', () => {
  it('deriva el último segmento de cada ruta en orden', () => {
    const payload = { evidencias: [{ ruta_storage: `${UID}/${REPO}/a.jpg` }, { ruta_storage: `${UID}/${REPO}/b.jpg` }] } as unknown as EntradaClipCola['payload'];
    expect(nombresFotosDe(payload)).toEqual(['a.jpg', 'b.jpg']);
    expect(nombresFotosDe({ evidencias: [] } as unknown as EntradaClipCola['payload'])).toEqual([]);
  });

  it('nombresFotos usa los guardados si cuadran; si no, los deriva', () => {
    const payload = { evidencias: [{ ruta_storage: `${UID}/${REPO}/a.jpg` }] } as unknown as EntradaClipCola['payload'];
    expect(nombresFotos({ payload, nombres_fotos: ['x.jpg'] })).toEqual(['x.jpg']);
    expect(nombresFotos({ payload, nombres_fotos: [] })).toEqual(['a.jpg']);
    expect(nombresFotos({ payload })).toEqual(['a.jpg']);
  });
});

describe('almacen-clips — memoria e IndexedDB', () => {
  it('guarda, lista por antigüedad, obtiene y borra', async () => {
    const almacen = new AlmacenClipsMemoria();
    await almacen.guardar(entrada({ reporte_id: REPO, creado_en: '2026-10-01T12:00:02Z' }));
    await almacen.guardar(entrada({ reporte_id: '22222222-2222-4222-8222-222222222222', creado_en: '2026-10-01T12:00:01Z' }));
    const lista = await almacen.listar();
    expect(lista.map((e) => e.creado_en)).toEqual(['2026-10-01T12:00:01Z', '2026-10-01T12:00:02Z']);
    expect((await almacen.obtener(REPO))?.reporte_id).toBe(REPO);
    await almacen.borrar(REPO);
    expect(await almacen.obtener(REPO)).toBeUndefined();
  });

  it('prepararEsquemaClips crea el store entradas solo si falta', () => {
    const creados: string[] = [];
    const bd = {
      objectStoreNames: { contains: (n: string) => n === 'entradas' },
      createObjectStore: (n: string) => {
        creados.push(n);
      },
    };
    prepararEsquemaClips(bd as never);
    expect(creados).toEqual([]);
    prepararEsquemaClips({ objectStoreNames: { contains: () => false }, createObjectStore: (n: string) => void creados.push(n) } as never);
    expect(creados).toEqual(['entradas']);
  });

  it('crearAlmacenClips cae a memoria cuando no hay IndexedDB', () => {
    const almacen = crearAlmacenClips();
    expect(almacen).toBeInstanceOf(AlmacenClipsMemoria);
  });
});

import { signal } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { vi } from 'vitest';

import { ExifLecturaService, type ExifLeido } from '../servicios/exif-lectura.service';
import { ImagenService, LIMITES_RESPALDO, RESERVA_EXIF_BYTES, type LienzoCaptura, type LimitesCaptura } from '../servicios/imagen.service';
import { DECODIFICAR_IMAGEN, ESCRIBIR_EXIF_GALERIA, ErrorGaleria, FABRICA_LIENZO, GaleriaService, type Decodificar } from './galeria.service';

/**
 * T13 — apertura y codificación de una foto de galería: formato por bytes, límite de tamaño, HEIC que el navegador no
 * decodifica, JPEG base recodificado a `limites_captura()` desde los píxeles orientados y JPEG final con EXIF.
 */

const CABECERA = { jpeg: [0xff, 0xd8, 0xff, 0xe0], png: [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a], gif: [...'GIF89a'].map((c) => c.charCodeAt(0)) };
const heic = () => [0, 0, 0, 0x18, ...[...'ftypheic'].map((c) => c.charCodeAt(0)), 0, 0, 0, 0];

const archivo = (bytes: number[], tipo = '', modificado = Date.UTC(2026, 8, 20, 13, 0)) => new File([new Uint8Array([...bytes, 0, 0, 0, 0])], 'IMG_0001.jpg', { type: tipo, lastModified: modificado });

function montar(opciones: { decodificar?: Decodificar; exif?: ExifLeido; limites?: LimitesCaptura } = {}) {
  const pintadas: { w: number; h: number }[] = [];
  const fabrica = vi.fn(
    (): LienzoCaptura => ({
      width: 0,
      height: 0,
      getContext: () => ({ drawImage: (_f: CanvasImageSource, _x: number, _y: number, w: number, h: number) => void pintadas.push({ w, h }) }),
      toBlob: (cb: (b: Blob | null) => void) => cb(new Blob([new Uint8Array([0xff, 0xd8, 0xff, 0xd9]), new Uint8Array(300_000)], { type: 'image/jpeg' })),
    }),
  );
  const cerrar = vi.fn();
  const decodificar = opciones.decodificar ?? vi.fn(async () => ({ fuente: {} as CanvasImageSource, ancho: 4000, alto: 3000, close: cerrar }));
  const escribir = vi.fn(async (b: Blob) => new Blob([b, new Uint8Array(512)], { type: 'image/jpeg' }));
  const limites = signal(opciones.limites ?? LIMITES_RESPALDO);
  TestBed.configureTestingModule({
    providers: [
      GaleriaService,
      { provide: ImagenService, useValue: { limites } },
      { provide: ExifLecturaService, useValue: { leer: vi.fn(async () => opciones.exif ?? { presente: false }) } },
      { provide: DECODIFICAR_IMAGEN, useValue: decodificar },
      { provide: FABRICA_LIENZO, useValue: fabrica },
      { provide: ESCRIBIR_EXIF_GALERIA, useValue: escribir },
    ],
  });
  return { servicio: TestBed.inject(GaleriaService), pintadas, cerrar, escribir, limites, decodificar };
}

async function codigoDe(promesa: Promise<unknown>): Promise<string> {
  try {
    await promesa;
    return 'sin_error';
  } catch (e) {
    return e instanceof ErrorGaleria ? e.codigo : String(e);
  }
}

describe('GaleriaService', () => {
  it('abre un JPEG: formato por bytes, EXIF, píxeles orientados recodificados a 2048 px con la reserva del EXIF', async () => {
    const exif: ExifLeido = { presente: true, make: 'Canon', orientation: 6 };
    const { servicio, pintadas } = montar({ exif });
    const foto = await servicio.abrir(archivo(CABECERA.jpeg, 'image/jpeg'));
    expect(foto.mime).toBe('image/jpeg');
    expect(foto.exif).toEqual(exif);
    expect(foto.ultimaModificacion).toBe(Date.UTC(2026, 8, 20, 13, 0));
    expect(foto.base).toMatchObject({ ancho: 2048, alto: 1536 });
    expect(pintadas).toEqual([{ w: 2048, h: 1536 }]);
    expect(foto.tope).toBe(LIMITES_RESPALDO.max_bytes - RESERVA_EXIF_BYTES);
    expect(foto.base.blob.size).toBeLessThanOrEqual(foto.tope);
  });

  it('el formato sale de los bytes: un PNG con extensión .jpg es PNG; un GIF se rechaza (GAL-FORMATO)', async () => {
    const { servicio } = montar();
    expect((await servicio.abrir(archivo(CABECERA.png, 'image/jpeg'))).mime).toBe('image/png');
    expect(await codigoDe(servicio.abrir(archivo(CABECERA.gif, 'image/gif')))).toBe('GAL-FORMATO');
  });

  it('más de 40 MB → GAL-TAMANO sin leer el archivo', async () => {
    const { servicio, decodificar } = montar();
    const grande = archivo(CABECERA.jpeg, 'image/jpeg');
    Object.defineProperty(grande, 'size', { value: 41 * 1024 * 1024 });
    expect(await codigoDe(servicio.abrir(grande))).toBe('GAL-TAMANO');
    expect(decodificar).not.toHaveBeenCalled();
  });

  it('HEIC que el navegador no decodifica → GAL-HEIC con el mensaje para exportar a JPEG; otro fallo → GAL-DECODIFICAR', async () => {
    const falla = vi.fn(async () => {
      throw new Error('InvalidStateError');
    });
    const { servicio } = montar({ decodificar: falla });
    try {
      await servicio.abrir(archivo(heic(), ''));
      expect.unreachable();
    } catch (e) {
      expect(e).toBeInstanceOf(ErrorGaleria);
      expect((e as ErrorGaleria).codigo).toBe('GAL-HEIC');
      expect((e as ErrorGaleria).mensajeHumano).toBe('Este formato no se puede abrir en este navegador; exporta la foto como JPEG.');
    }
    expect(await codigoDe(servicio.abrir(archivo(CABECERA.jpeg, 'image/jpeg')))).toBe('GAL-DECODIFICAR');
  });

  it('codificar: primer intento con el JPEG base (sin volver a pintar), EXIF escrito y ≤ max_bytes; con otros límites recodifica', async () => {
    const { servicio, pintadas, escribir, limites } = montar();
    const foto = await servicio.abrir(archivo(CABECERA.jpeg, 'image/jpeg'));
    const datos = { fecha: new Date(Date.UTC(2026, 8, 20, 13, 42, 7)), desfase_min: -300 };
    const final = await servicio.codificar(foto, datos);
    expect(pintadas).toHaveLength(1);
    expect(escribir).toHaveBeenCalledWith(foto.base.blob, datos);
    expect(final.blob.size).toBe(foto.base.blob.size + 512);
    expect(final.blob.size).toBeLessThanOrEqual(LIMITES_RESPALDO.max_bytes);
    expect(final).toMatchObject({ ancho: 2048, alto: 1536 });

    limites.set({ ...LIMITES_RESPALDO, max_px_lado: 1024 });
    const menor = await servicio.codificar(foto, datos);
    expect(pintadas.at(-1)).toEqual({ w: 1024, h: 768 });
    expect(menor).toMatchObject({ ancho: 1024, alto: 768 });
  });

  it('liberar cierra los píxeles decodificados una vez; null no hace nada', async () => {
    const { servicio, cerrar } = montar();
    const foto = await servicio.abrir(archivo(CABECERA.jpeg, 'image/jpeg'));
    servicio.liberar(foto);
    servicio.liberar(null);
    expect(cerrar).toHaveBeenCalledTimes(1);
  });
});

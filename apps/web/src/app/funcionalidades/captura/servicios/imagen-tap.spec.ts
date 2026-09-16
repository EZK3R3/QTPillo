import {
  CALIDADES_JPEG,
  LIMITES_RESPALDO,
  calcularDimensiones,
  normalizarLimites,
  recodificarJpeg,
  type LienzoCaptura,
} from './imagen.service';
import { tapAFotograma } from './tap';

describe('calcularDimensiones', () => {
  it('reduce el lado mayor a max_px_lado conservando la proporción', () => {
    expect(calcularDimensiones(4000, 3000, 2048)).toEqual({ ancho: 2048, alto: 1536 });
    expect(calcularDimensiones(1080, 1920, 2048)).toEqual({ ancho: 1080, alto: 1920 });
    expect(calcularDimensiones(3024, 4032, 2048)).toEqual({ ancho: 1536, alto: 2048 });
  });

  it('nunca amplía y rechaza dimensiones inválidas', () => {
    expect(calcularDimensiones(640, 480, 2048)).toEqual({ ancho: 640, alto: 480 });
    expect(() => calcularDimensiones(0, 480, 2048)).toThrow('dimensiones_invalidas');
  });
});

describe('normalizarLimites', () => {
  it('acepta el JSON de limites_captura() y cae al contrato campo a campo', () => {
    expect(normalizarLimites({ max_bytes: 1000, max_px_lado: 800, max_fotos: 2, mime: ['image/jpeg'] })).toEqual({
      max_bytes: 1000,
      max_px_lado: 800,
      max_fotos: 2,
      mime: ['image/jpeg'],
    });
    expect(normalizarLimites(null)).toEqual(LIMITES_RESPALDO);
    expect(normalizarLimites({ max_bytes: -1, max_fotos: 9, mime: [] })).toEqual(LIMITES_RESPALDO);
  });
});

/** Lienzo simulado: el tamaño del JPEG crece con el área y la calidad. */
function fabricaSimulada(bytesPorPixel: number, registro: { w: number; h: number; q: number }[]) {
  return (): LienzoCaptura => {
    const lienzo: LienzoCaptura = {
      width: 0,
      height: 0,
      getContext: () => ({ drawImage: () => undefined }),
      toBlob: (cb, tipo, calidad) => {
        registro.push({ w: lienzo.width, h: lienzo.height, q: calidad });
        const tamano = Math.round(lienzo.width * lienzo.height * bytesPorPixel * calidad);
        cb(new Blob([new Uint8Array(tamano)], { type: tipo }));
      },
    };
    return lienzo;
  };
}

describe('recodificarJpeg (canvas simulado)', () => {
  const fuente = {} as CanvasImageSource;
  const limites = { ...LIMITES_RESPALDO, max_bytes: 1_000_000, max_px_lado: 2048 };

  it('usa la primera calidad que cabe en max_bytes', async () => {
    const registro: { w: number; h: number; q: number }[] = [];
    // 2048×1536 = 3 145 728 px; con 0,4 B/px: 0,92→1,16 MB, 0,85→1,07 MB, 0,78→0,98 MB (cabe)
    const r = await recodificarJpeg(fuente, 4000, 3000, limites, fabricaSimulada(0.4, registro));
    expect(r).toMatchObject({ ancho: 2048, alto: 1536, calidad: 0.78 });
    expect(r.blob.size).toBeLessThanOrEqual(limites.max_bytes);
    expect(r.blob.type).toBe('image/jpeg');
    expect(registro.map((x) => x.q)).toEqual([0.92, 0.85, 0.78]);
  });

  it('si ni la calidad mínima cabe, reduce el lado y repite', async () => {
    const registro: { w: number; h: number; q: number }[] = [];
    const r = await recodificarJpeg(fuente, 2048, 1536, limites, fabricaSimulada(1.2, registro));
    expect(r.blob.size).toBeLessThanOrEqual(limites.max_bytes);
    expect(r.ancho).toBeLessThan(2048);
    expect(registro.filter((x) => x.w === 2048)).toHaveLength(CALIDADES_JPEG.length);
  });

  it('falla de forma explícita si nunca cabe', async () => {
    await expect(recodificarJpeg(fuente, 2048, 1536, { ...limites, max_bytes: 1 }, fabricaSimulada(5, []))).rejects.toThrow(
      'imagen_demasiado_grande',
    );
  });
});

describe('tapAFotograma (visor con object-fit: cover)', () => {
  it('sin recorte (misma proporción) la fracción se conserva', () => {
    expect(tapAFotograma({ x: 0.25, y: 0.75 }, { ancho: 400, alto: 300 }, { ancho: 1920, alto: 1440 })).toEqual({
      x: 0.25,
      y: 0.75,
    });
  });

  it('corrige el recorte lateral de un fotograma 16:9 en un visor 3:4', () => {
    // Visor 300×400; fotograma 1920×1080 escala ×0,3704 → 711×400, se recortan 205,6 px por lado.
    const centro = tapAFotograma({ x: 0.5, y: 0.5 }, { ancho: 300, alto: 400 }, { ancho: 1920, alto: 1080 });
    expect(centro).toEqual({ x: 0.5, y: 0.5 });
    const borde = tapAFotograma({ x: 0, y: 0 }, { ancho: 300, alto: 400 }, { ancho: 1920, alto: 1080 });
    expect(borde.x).toBeCloseTo(0.2891, 3);
    expect(borde.y).toBe(0);
  });

  it('corrige el recorte vertical y limita a 0..1', () => {
    // Visor 800×300; fotograma 640×480 escala ×1,25 → 800×600, se recortan 150 px arriba y abajo.
    const p = tapAFotograma({ x: 1, y: 1 }, { ancho: 800, alto: 300 }, { ancho: 640, alto: 480 });
    expect(p.x).toBe(1);
    expect(p.y).toBe(0.75);
    expect(tapAFotograma({ x: 0.5, y: 0 }, { ancho: 800, alto: 300 }, { ancho: 640, alto: 480 }).y).toBe(0.25);
    expect(tapAFotograma({ x: 2, y: -1 }, { ancho: 0, alto: 0 }, { ancho: 640, alto: 480 })).toEqual({ x: 1, y: 0 });
  });
});

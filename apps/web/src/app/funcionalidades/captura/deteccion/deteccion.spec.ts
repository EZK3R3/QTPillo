import { aObjetivo, etiquetaDeteccion, iou, normalizarDetecciones, seguirObjetivo, suavizarCajas, type Deteccion, type ResultadoCrudo } from './deteccion';

/** T11 — salida del detector normalizada al fotograma, seguimiento del objetivo y forma de metadatos_captura.v1.objetivo. */

const crudo = (...ds: [string, number, number, number, number, number][]): ResultadoCrudo => ({
  detections: ds.map(([categoryName, score, originX, originY, width, height]) => ({
    categories: [{ categoryName, score }],
    boundingBox: { originX, originY, width, height },
  })),
});

const det = (bbox: [number, number, number, number], clase: Deteccion['clase'] = 'car', confianza = 0.8): Deteccion => ({ bbox, clase, confianza });

describe('normalizarDetecciones', () => {
  const fotograma = { ancho: 1000, alto: 500 };

  it('pasa píxeles del fotograma a 0..1 con 4 decimales y ordena por confianza', () => {
    const r = normalizarDetecciones(crudo(['car', 0.61, 100, 50, 300, 150], ['bus', 0.93, 500, 0, 400, 400]), fotograma);
    expect(r).toEqual([
      { bbox: [0.5, 0, 0.4, 0.8], clase: 'bus', confianza: 0.93 },
      { bbox: [0.1, 0.1, 0.3, 0.3], clase: 'car', confianza: 0.61 },
    ]);
  });

  it('recorta al fotograma, descarta clases que no son vehículos, sin caja y degeneradas', () => {
    const r = normalizarDetecciones(
      {
        detections: [
          ...crudo(['truck', 0.8, -100, 400, 300, 200], ['person', 0.99, 0, 0, 10, 10], ['car', 0.7, 1200, 10, 50, 50]).detections,
          { categories: [{ categoryName: 'car', score: 0.9 }] },
          { categories: [], boundingBox: { originX: 0, originY: 0, width: 10, height: 10 } },
        ],
      },
      fotograma,
    );
    expect(r).toEqual([{ bbox: [0, 0.8, 0.2, 0.2], clase: 'truck', confianza: 0.8 }]);
  });

  it('respeta el máximo y un fotograma sin tamaño no produce cajas', () => {
    const muchas = crudo(...Array.from({ length: 9 }, (_, i) => ['car', 0.5 + i / 100, i * 10, 0, 10, 10] as [string, number, number, number, number, number]));
    expect(normalizarDetecciones(muchas, fotograma, 6)).toHaveLength(6);
    expect(normalizarDetecciones(muchas, fotograma, 6)[0]!.confianza).toBe(0.58);
    expect(normalizarDetecciones(muchas, { ancho: 0, alto: 0 })).toEqual([]);
  });
});

describe('seguimiento', () => {
  it('iou: idénticas 1, disjuntas 0, mitad solapada 1/3', () => {
    expect(iou([0, 0, 0.2, 0.2], [0, 0, 0.2, 0.2])).toBe(1);
    expect(iou([0, 0, 0.1, 0.1], [0.5, 0.5, 0.1, 0.1])).toBe(0);
    expect(iou([0, 0, 0.2, 0.2], [0.1, 0, 0.2, 0.2])).toBeCloseTo(1 / 3, 6);
    expect(iou([0, 0, 0, 0], [0, 0, 0, 0])).toBe(0);
  });

  it('seguirObjetivo: toma la caja que más se solapa y prefiere la misma clase; sin solape suficiente, null', () => {
    const objetivo = det([0.2, 0.2, 0.2, 0.2]);
    const movida = det([0.22, 0.21, 0.2, 0.2]);
    const lejos = det([0.7, 0.7, 0.2, 0.2]);
    expect(seguirObjetivo(objetivo, [lejos, movida])).toBe(movida);
    expect(seguirObjetivo(objetivo, [lejos])).toBeNull();
    const camion = det([0.22, 0.21, 0.2, 0.2], 'truck');
    expect(seguirObjetivo(objetivo, [camion, movida])).toBe(movida);
  });

  it('suavizarCajas: avanza el factor hacia la medida nueva y deja entrar las nuevas sin pareja', () => {
    const previa = det([0.2, 0.2, 0.2, 0.2]);
    const [movida, nueva] = suavizarCajas([previa], [det([0.24, 0.2, 0.2, 0.2]), det([0.7, 0.7, 0.1, 0.1], 'bus')], 0.5);
    expect(movida!.bbox).toEqual([0.22, 0.2, 0.2, 0.2]);
    expect(nueva!.bbox).toEqual([0.7, 0.7, 0.1, 0.1]);
  });
});

describe('presentación y contrato', () => {
  it('etiqueta en español con porcentaje entero', () => {
    expect(etiquetaDeteccion({ clase: 'car', confianza: 0.874 })).toBe('Carro · 87 %');
    expect(etiquetaDeteccion({ clase: 'motorcycle', confianza: 0.5 })).toBe('Moto · 50 %');
    expect(etiquetaDeteccion({ clase: 'truck', confianza: 1 })).toBe('Camión · 100 %');
  });

  it('aObjetivo: forma exacta de metadatos_captura.v1.objetivo', () => {
    expect(aObjetivo(det([0.123456, 0.2, 0.3, 0.4], 'bicycle', 0.912345), 'tap')).toEqual({
      bbox: [0.1235, 0.2, 0.3, 0.4],
      clase: 'bicycle',
      confianza: 0.9123,
      detector: 'efficientdet-lite0',
      seleccion: 'tap',
    });
  });
});

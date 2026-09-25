import { acotarZoom, bboxARect, capaDeCaja, construirCajas, indiceEnPunto, leerBbox, leerDetecciones, leerPunto } from './evidence-viewer.logica';

describe('bbox normalizada [x, y, ancho, alto] → lienzo', () => {
  it('escala a los píxeles del lienzo', () => {
    const r = bboxARect([0.1, 0.2, 0.3, 0.4], 1000, 500);
    expect(r?.x).toBeCloseTo(100);
    expect(r?.y).toBeCloseTo(100);
    expect(r?.ancho).toBeCloseTo(300);
    expect(r?.alto).toBeCloseTo(200);
  });

  it('recorta la caja que se sale del borde', () => {
    const r = bboxARect([0.8, 0.9, 0.5, 0.5], 1000, 1000);
    expect(r?.x).toBeCloseTo(800);
    expect(r?.ancho).toBeCloseTo(200);
    expect(r?.alto).toBeCloseTo(100);
  });

  it('rechaza bboxes inválidas y lienzos sin tamaño', () => {
    expect(bboxARect([0.1, 0.2, 0.3], 100, 100)).toBeNull();
    expect(bboxARect([0.1, 0.2, 1.3, 0.1], 100, 100)).toBeNull();
    expect(bboxARect([0.1, 0.2, 0, 0.1], 100, 100)).toBeNull();
    expect(bboxARect([0.1, 0.2, 0.2, 0.1], 0, 100)).toBeNull();
    expect(leerBbox('0.1,0.2,0.3,0.4')).toBeNull();
  });
});

describe('leerDetecciones (detecciones.v1)', () => {
  it('conserva las válidas y descarta las que no cumplen el contrato', () => {
    const detecciones = leerDetecciones([
      { clase: 'carro', bbox: [0.1, 0.1, 0.2, 0.2], confianza: 0.9, vehiculo_id: 'v1' },
      { clase: 'moto', bbox: [0.1, 0.1, 0.2], confianza: 0.8 },
      { clase: 'bus', bbox: [0.1, 0.1, 0.2, 0.2], confianza: 1.4 },
      'basura',
    ]);
    expect(detecciones).toEqual([{ clase: 'carro', bbox: [0.1, 0.1, 0.2, 0.2], confianza: 0.9, vehiculo_id: 'v1' }]);
    expect(leerDetecciones(null)).toEqual([]);
  });
});

describe('construirCajas', () => {
  it('pone primero el vehículo objetivo y no duplica detecciones ya listadas como vehículo', () => {
    const cajas = construirCajas(
      [
        { clase: 'carro', bbox: [0.5, 0.5, 0.2, 0.2], confianza: 0.7, vehiculo_id: 'v2' },
        { clase: 'persona', bbox: [0.0, 0.0, 0.1, 0.3], confianza: 0.6 },
      ],
      [
        { id: 'v2', bbox: [0.5, 0.5, 0.2, 0.2], esObjetivo: false, tipoVehiculo: 'carro' },
        { id: 'v1', bbox: [0.1, 0.1, 0.3, 0.3], esObjetivo: true, tipoVehiculo: 'moto' },
        { id: 'v3', bbox: 'mal', esObjetivo: false, tipoVehiculo: null },
      ],
    );
    expect(cajas.map((c) => [c.id, c.tipo])).toEqual([
      ['vehiculo:v1', 'objetivo'],
      ['vehiculo:v2', 'vehiculo'],
      ['deteccion:1', 'deteccion'],
    ]);
    expect(cajas[0]?.etiqueta).toBe('Vehículo objetivo · moto');
  });
});

describe('capas del visor (T14)', () => {
  it('añade la caja del dispositivo y las regiones de hechos entre los vehículos y las detecciones', () => {
    const cajas = construirCajas(
      [{ clase: 'persona', bbox: [0, 0, 0.1, 0.3], confianza: 0.6 }],
      [{ id: 'v1', bbox: [0.1, 0.1, 0.3, 0.3], esObjetivo: true, tipoVehiculo: 'moto' }],
      {
        dispositivo: { bbox: [0.2, 0.2, 0.4, 0.4], clase: 'motorcycle', confianza: 0.83 },
        hechos: [
          { id: 'h1', etiqueta: 'Casco: ausente', bbox: [0.3, 0.1, 0.1, 0.1], confianza: 0.9 },
          { id: 'h2', etiqueta: 'Sin región', bbox: null, confianza: 0.5 },
        ],
      },
    );
    expect(cajas.map((c) => [c.id, c.tipo, capaDeCaja(c.tipo)])).toEqual([
      ['vehiculo:v1', 'objetivo', 'analisis'],
      ['dispositivo', 'dispositivo', 'dispositivo'],
      ['hecho:h1', 'hecho', 'hechos'],
      ['deteccion:0', 'deteccion', 'analisis'],
    ]);
    expect(cajas[1]?.etiqueta).toBe('Vehículo elegido en el dispositivo · motorcycle');
    expect(cajas[1]?.confianza).toBe(0.83);
  });

  it('leerPunto: solo dos números en 0..1', () => {
    expect(leerPunto(0.5, 0.66)).toEqual({ x: 0.5, y: 0.66 });
    expect(leerPunto(1.2, 0.5)).toBeNull();
    expect(leerPunto(null, 0.5)).toBeNull();
  });
});

describe('indiceEnPunto y zoom', () => {
  const cajas = construirCajas([], [
    { id: 'grande', bbox: [0, 0, 1, 1], esObjetivo: false, tipoVehiculo: null },
    { id: 'chica', bbox: [0.4, 0.4, 0.2, 0.2], esObjetivo: false, tipoVehiculo: null },
  ]);

  it('elige la caja más específica bajo el puntero', () => {
    expect(indiceEnPunto(cajas, 0.5, 0.5)).toBe(1);
    expect(indiceEnPunto(cajas, 0.1, 0.1)).toBe(0);
    expect(indiceEnPunto([], 0.1, 0.1)).toBe(-1);
  });

  it('acota el zoom a [1, 4] en pasos de 0,25', () => {
    expect(acotarZoom(0.5)).toBe(1);
    expect(acotarZoom(1.3)).toBe(1.25);
    expect(acotarZoom(9)).toBe(4);
  });
});

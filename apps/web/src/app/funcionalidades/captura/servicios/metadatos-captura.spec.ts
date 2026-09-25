import { Validator, type Schema } from '@cfworker/json-schema';
import ejemploValido from '@contratos/examples/metadatos_captura.v1.valido.json';
import esquema from '@contratos/schemas/metadatos_captura.v1.json';

import { espejoExif } from './exif-escritura';
import {
  camaraDesdeAjustes,
  conObjetivo,
  construirMetadatosCamara,
  construirMetadatosGaleria,
  fabricanteProbable,
  leerDispositivo,
  marcaYModelo,
  type NavegadorDispositivo,
} from './metadatos-captura';

/**
 * T10 — `metadatos_captura.v1` de la vía cámara: válido contra el JSON Schema de packages/contracts (el mismo que copia
 * el CHECK de la base), sin coordenadas, sin User-Agent completo, sin nulls y con la procedencia de cada dato.
 */

const validador = new Validator(esquema as unknown as Schema, '2020-12', false);
const valido = (v: unknown) => validador.validate(v).valid;

const FECHA = new Date(2026, 8, 14, 8, 42, 7);
const GPS = { lat: 6.2442012, lon: -75.5812346, altitud_m: 1495, precision_m: 12.3 };

const OBJETIVO = { bbox: [0.31, 0.42, 0.28, 0.22], clase: 'motorcycle', confianza: 0.87, detector: 'efficientdet-lite0', seleccion: 'detector' } as const;

function navegador(alta: Record<string, unknown> | Error, baja: Partial<NavegadorDispositivo> = {}): NavegadorDispositivo {
  return {
    platform: 'Linux armv81',
    userAgentData: {
      platform: 'Android',
      mobile: true,
      getHighEntropyValues: async () => {
        if (alta instanceof Error) throw alta;
        return alta;
      },
    },
    ...baja,
  };
}

describe('metadatos-captura — dispositivo por UA Client Hints', () => {
  it('lee plataforma, modelo (≤ 60) y móvil; nunca el User-Agent', async () => {
    const d = await leerDispositivo(navegador({ model: `Pixel 8 ${'x'.repeat(80)}`, platform: 'Android', mobile: true }));
    expect(d.plataforma).toBe('Android');
    expect(d.modelo?.length).toBe(60);
    expect(d.movil).toBe(true);
    expect(Object.keys(d).sort()).toEqual(['modelo', 'movil', 'plataforma']);
  });

  it('sin UA-CH de alta entropía (Safari/Firefox o rechazo) queda solo la plataforma; modelo vacío se omite', async () => {
    expect(await leerDispositivo({ platform: 'iPhone' })).toEqual({ plataforma: 'iPhone' });
    expect(await leerDispositivo(navegador(new Error('sin permiso')))).toEqual({ plataforma: 'Android', movil: true });
    expect(await leerDispositivo(navegador({ model: '', platform: 'Windows', mobile: false }))).toEqual({ plataforma: 'Windows', movil: false });
    expect(await leerDispositivo(null)).toEqual({});
  });

  it('Make por prefijo del modelo o plataforma Apple; Model del dispositivo', () => {
    expect(fabricanteProbable({ modelo: 'Pixel 8' })).toBe('Google');
    expect(fabricanteProbable({ modelo: 'SM-S918B' })).toBe('samsung');
    expect(fabricanteProbable({ plataforma: 'iPhone' })).toBe('Apple');
    expect(fabricanteProbable({ modelo: 'Desconocido 3000' })).toBeUndefined();
    expect(marcaYModelo({ plataforma: 'Android', modelo: 'Pixel 8' })).toEqual({ make: 'Google', model: 'Pixel 8' });
    expect(marcaYModelo({ plataforma: 'iPhone' })).toEqual({ make: 'Apple', model: 'iPhone' });
    expect(marcaYModelo({ plataforma: 'Windows' })).toEqual({});
  });
});

describe('metadatos-captura — ajustes de la pista', () => {
  it('getSettings → camara con ancho/alto enteros y opcionales en rango; respaldo del fotograma', () => {
    expect(camaraDesdeAjustes({ width: 1920, height: 1080, frameRate: 29.97, facingMode: 'environment', zoom: 2, torch: false }, { ancho: 1, alto: 1 })).toEqual({
      ancho_px: 1920,
      alto_px: 1080,
      fps: 29.97,
      facing_mode: 'environment',
      zoom: 2,
      torch: false,
    });
    expect(camaraDesdeAjustes(null, { ancho: 1280, alto: 720 })).toEqual({ ancho_px: 1280, alto_px: 720 });
    expect(camaraDesdeAjustes({ width: 99999, facingMode: 'otra', frameRate: 999, zoom: -1 }, { ancho: 640, alto: 480 })).toEqual({ ancho_px: 640, alto_px: 480 });
  });
});

describe('metadatos-captura — construirMetadatosCamara contra el JSON Schema', () => {
  it('el ejemplo válido del contrato valida (control del validador)', () => {
    expect(valido(ejemploValido.value)).toBe(true);
  });

  it('con UA-CH completo: válido, make/model generados y completados, sin coordenadas ni UA', async () => {
    const dispositivo = await leerDispositivo(navegador({ model: 'Pixel 8', platform: 'Android', mobile: true }));
    const exif = espejoExif({ ...marcaYModelo(dispositivo), fecha: FECHA, gps: GPS });
    const m = conObjetivo(
      construirMetadatosCamara({ dispositivo, camara: camaraDesdeAjustes({ width: 1920, height: 1440, frameRate: 30, facingMode: 'environment' }, { ancho: 1, alto: 1 }), exif }),
      OBJETIVO as never,
    );
    expect(validador.validate(m).errors).toEqual([]);
    expect(m).toMatchObject({
      version: 1,
      via: 'camara',
      dispositivo: { plataforma: 'Android', modelo: 'Pixel 8', movil: true },
      exif_escrito: { make: 'Google', model: 'Pixel 8', datetime_original: '2026:09:14 08:42:07', orientation: 1, gps: true },
      campos: { capturado_en: 'camara', ubicacion: 'gps_dispositivo', make: 'generado', model: 'generado', orientacion: 'camara' },
      campos_completados: ['make', 'model'],
      objetivo: OBJETIVO,
    });
    expect('archivo' in m).toBe(false);
    const texto = JSON.stringify(m);
    expect(texto).not.toMatch(/6\.244|75\.581|1495|"lat"|"lon"|Mozilla|AppleWebKit/);
    expect(texto).not.toContain('null');
  });

  it('sin modelo ni fabricante (escritorio): válido, sin make/model ni su procedencia', async () => {
    const dispositivo = await leerDispositivo({ platform: 'Win32' });
    const exif = espejoExif({ ...marcaYModelo(dispositivo), fecha: FECHA });
    const m = construirMetadatosCamara({ dispositivo, camara: { ancho_px: 1280, alto_px: 720 }, exif });
    expect(valido(m)).toBe(true);
    expect(m.campos).toEqual({ capturado_en: 'camara', ubicacion: 'gps_dispositivo', orientacion: 'camara' });
    expect(m.campos_completados).toEqual([]);
    expect(m.exif_escrito.gps).toBe(false);
  });

  it('el esquema rechaza lo que la función nunca produce: coordenadas, archivo en vía cámara o cámara ausente', () => {
    const base = construirMetadatosCamara({ dispositivo: {}, camara: { ancho_px: 10, alto_px: 10 }, exif: espejoExif({ fecha: FECHA }) });
    expect(valido({ ...base, exif_escrito: { ...base.exif_escrito, lat: 6.2 } })).toBe(false);
    expect(valido({ ...base, archivo: { mime_origen: 'image/jpeg', exif_presente: false, convertido: false } })).toBe(false);
    const { camara: _camara, ...sinCamara } = base;
    expect(valido(sinCamara)).toBe(false);
  });

  it('escenario_demo solo si cumple el patrón', () => {
    const base = { dispositivo: {}, camara: { ancho_px: 10, alto_px: 10 }, exif: espejoExif({ fecha: FECHA }) };
    expect(construirMetadatosCamara({ ...base, escenario_demo: 'moto_andén' })).not.toHaveProperty('escenario_demo');
    const demo = construirMetadatosCamara({ ...base, escenario_demo: 'moto_anden' });
    expect(demo.escenario_demo).toBe('moto_anden');
    expect(valido(demo)).toBe(true);
  });
});

describe('metadatos-captura — construirMetadatosGaleria contra el JSON Schema (T13, modo demo)', () => {
  const INSTANTE = new Date(Date.UTC(2026, 8, 14, 13, 42, 7));
  const JPEG_CON_EXIF = { mime_origen: 'image/jpeg', exif_presente: true, convertido: false } as const;

  it('EXIF completo: todo exif_archivo, nada completado, archivo requerido y sin cámara ni coordenadas', async () => {
    const dispositivo = await leerDispositivo(navegador({ model: 'Pixel 8', platform: 'Android', mobile: true }));
    const exif = espejoExif({ make: 'Canon', model: 'EOS R6', fecha: INSTANTE, desfase_min: -300, gps: GPS });
    const m = conObjetivo(
      construirMetadatosGaleria({
        dispositivo,
        archivo: JPEG_CON_EXIF,
        exif,
        procedencia: { capturado_en: 'exif_archivo', ubicacion: 'exif_archivo', make: 'exif_archivo', model: 'exif_archivo', orientacion: 'exif_archivo' },
      }),
      OBJETIVO as never,
    );
    expect(validador.validate(m).errors).toEqual([]);
    expect(m).toMatchObject({
      version: 1,
      via: 'galeria',
      archivo: JPEG_CON_EXIF,
      exif_escrito: { make: 'Canon', model: 'EOS R6', datetime_original: '2026:09:14 08:42:07', orientation: 1, gps: true },
      campos: { capturado_en: 'exif_archivo', ubicacion: 'exif_archivo', make: 'exif_archivo', model: 'exif_archivo', orientacion: 'exif_archivo' },
      campos_completados: [],
      objetivo: OBJETIVO,
    });
    expect('camara' in m).toBe(false);
    const texto = JSON.stringify(m);
    expect(texto).not.toMatch(/6\.244|75\.581|1495|"lat"|"lon"|Mozilla|\.jpe?g"|nombre/);
    expect(texto).not.toContain('null');
  });

  it('PNG sin EXIF con escenario: fecha y ubicación generadas, sin make/model, orientación asumida y escenario_demo', () => {
    const m = construirMetadatosGaleria({
      dispositivo: { plataforma: 'Windows', movil: false },
      archivo: { mime_origen: 'image/png', exif_presente: false, convertido: true },
      exif: espejoExif({ fecha: INSTANTE, desfase_min: -300, gps: { lat: 6.25, lon: -75.568, precision_m: 8 } }),
      procedencia: { capturado_en: 'generado', ubicacion: 'generado', orientacion: 'generado' },
      escenario_demo: 'mde_centro_habil_pico',
    });
    expect(valido(m)).toBe(true);
    expect(m.campos).toEqual({ capturado_en: 'generado', ubicacion: 'generado', orientacion: 'generado' });
    expect(m.campos_completados).toEqual(['capturado_en', 'ubicacion', 'orientacion']);
    expect(m.escenario_demo).toBe('mde_centro_habil_pico');
    expect(m.archivo).toEqual({ mime_origen: 'image/png', exif_presente: false, convertido: true });
  });

  it('fecha escrita por la persona y GPS del dispositivo: manual y gps_dispositivo entran en campos_completados', () => {
    const m = construirMetadatosGaleria({
      dispositivo: {},
      archivo: { mime_origen: 'image/webp', exif_presente: false, convertido: true },
      exif: espejoExif({ fecha: INSTANTE, desfase_min: -300, gps: { lat: 6.25, lon: -75.568, precision_m: 14 } }),
      procedencia: { capturado_en: 'manual', ubicacion: 'gps_dispositivo' },
    });
    expect(valido(m)).toBe(true);
    // Sin procedencia explícita, la orientación del JPEG final (siempre 1) cuenta como asumida por la PWA.
    expect(m.campos).toEqual({ capturado_en: 'manual', ubicacion: 'gps_dispositivo', orientacion: 'generado' });
    expect(m.campos_completados).toEqual(['capturado_en', 'ubicacion', 'orientacion']);
    expect(m).not.toHaveProperty('escenario_demo');
  });

  it('marca y modelo solo si el JPEG final los lleva; el esquema rechaza cámara en la vía galería o archivo ausente', () => {
    const base = construirMetadatosGaleria({
      dispositivo: {},
      archivo: JPEG_CON_EXIF,
      exif: espejoExif({ fecha: INSTANTE }),
      procedencia: { capturado_en: 'exif_archivo', ubicacion: 'exif_archivo', make: 'exif_archivo', model: 'exif_archivo' },
    });
    expect(base.campos).not.toHaveProperty('make');
    expect(base.campos).not.toHaveProperty('model');
    expect(valido(base)).toBe(true);
    expect(valido({ ...base, camara: { ancho_px: 10, alto_px: 10 } })).toBe(false);
    const { archivo: _archivo, ...sinArchivo } = base;
    expect(valido(sinArchivo)).toBe(false);
    expect(valido({ ...base, archivo: { ...base.archivo, nombre: 'IMG_0001.jpg' } })).toBe(false);
    expect(valido({ ...base, archivo: { ...base.archivo, mime_origen: 'image/gif' } })).toBe(false);
  });
});

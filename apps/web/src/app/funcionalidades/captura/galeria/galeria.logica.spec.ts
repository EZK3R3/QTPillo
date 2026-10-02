import { Validator, type Schema } from '@cfworker/json-schema';
import esquema from '@contratos/schemas/metadatos_captura.v1.json';

import { espejoExif } from '../servicios/exif-escritura';
import type { ExifLeido } from '../servicios/exif-lectura.service';
import { construirMetadatosGaleria } from '../servicios/metadatos-captura';
import { CIUDADES_CATALOGO, ESCENARIOS_DEMO, PRECISION_CIUDAD_M } from './escenarios-demo';
import {
  ACEPTA_GALERIA,
  ACEPTA_TESTIMONIO_VIDEO,
  DESFASE_BOGOTA_MIN,
  MIMES_TESTIMONIO,
  PRECISION_EXIF_SIN_DATO_M,
  aLocalBogota,
  completo,
  datosDelArchivo,
  datosExifFinales,
  describirOrientacion,
  desdeLocalBogota,
  detectarMime,
  detectarMimeVideo,
  diaSemanaBogota,
  esVideoTestimonio,
  escenarioDe,
  esConvertido,
  fechaDesdeExif,
  fechaElegida,
  fechaInicial,
  filasInformativas,
  filasParidad,
  formatearCoordenadas,
  precisionDesdeExif,
  procedenciasFinales,
  resolverMomento,
  ubicacionDeCiudad,
  ubicacionDeDispositivo,
  ubicacionDeEscenario,
  ubicacionDeExif,
  validarFecha,
  type Completado,
} from './galeria.logica';

/**
 * T13 — lógica pura de la galería (modo demo): formato por bytes, fechas en la hora de Colombia (nunca posteriores a
 * ahora), precisión del GPS del EXIF, procedencia de cada dato y panel de paridad con EXIF completo, parcial y ausente.
 */

const validador = new Validator(esquema as unknown as Schema, '2020-12', false);

// Jueves 24 de septiembre de 2026, 10:15:30 en Bogotá (15:15:30 UTC).
const AHORA = new Date(Date.UTC(2026, 8, 24, 15, 15, 30));

const EXIF_COMPLETO: ExifLeido = {
  presente: true,
  make: 'Canon',
  model: 'EOS R6',
  datetime_original: '2026:09:20 08:42:07',
  offset: '-05:00',
  gps: { lat: 6.2502, lon: -75.5685, alt: 1495, error_m: 6.5 },
  orientation: 6,
  software: 'Adobe Lightroom 7.0',
  exposicion: { tiempo_s: 0.004, numero_f: 1.8, iso: 100, focal_mm: 4.2, lente: 'EF 24-70' },
};
const EXIF_PARCIAL: ExifLeido = { presente: true, make: 'samsung', datetime_original: '2026:09:21 17:00:00', orientation: 1 };
const SIN_EXIF: ExifLeido = { presente: false };

describe('galeria.logica — formato del archivo por sus bytes', () => {
  const bytes = (...v: number[]) => new Uint8Array(v);
  const texto = (s: string) => new Uint8Array([...s].map((c) => c.charCodeAt(0)));

  it('JPEG, PNG, WebP, HEIC y HEIF por la cabecera; lo demás es null', () => {
    expect(detectarMime(bytes(0xff, 0xd8, 0xff, 0xe1), '')).toBe('image/jpeg');
    expect(detectarMime(bytes(0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a), 'image/jpeg')).toBe('image/png');
    expect(detectarMime(texto('RIFF\0\0\0\0WEBPVP8 '), '')).toBe('image/webp');
    expect(detectarMime(texto('\0\0\0\x18ftypheic\0\0\0\0'), '')).toBe('image/heic');
    expect(detectarMime(texto('\0\0\0\x18ftypmif1\0\0\0\0'), '')).toBe('image/heif');
    expect(detectarMime(texto('\0\0\0\x18ftypmif1\0\0\0\0'), 'image/heic')).toBe('image/heic');
    expect(detectarMime(texto('\0\0\0\x18ftypavif\0\0\0\0'), 'image/avif')).toBeNull();
    expect(detectarMime(texto('GIF89a'), 'image/gif')).toBeNull();
    expect(detectarMime(texto('%PDF-1.7'), 'image/jpeg')).toBeNull();
    expect(detectarMime(bytes(), 'image/jpeg')).toBeNull();
  });

  it('accept del selector = los MIME del contrato; convierte todo lo que no es JPEG', () => {
    expect(ACEPTA_GALERIA.split(',')).toEqual((esquema as { properties: { archivo: { properties: { mime_origen: { enum: string[] } } } } }).properties.archivo.properties.mime_origen.enum);
    expect(esConvertido('image/jpeg')).toBe(false);
    for (const mime of ['image/png', 'image/webp', 'image/heic', 'image/heif'] as const) expect(esConvertido(mime)).toBe(true);
  });
});

describe('galeria.logica — video de Testimonio (galería unificada)', () => {
  const texto = (s: string) => new Uint8Array([...s].map((c) => c.charCodeAt(0)));

  it('detectarMimeVideo reconoce WebM/MP4/QuickTime por cabecera y no confunde imágenes', () => {
    expect(detectarMimeVideo(new Uint8Array([0x1a, 0x45, 0xdf, 0xa3, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0]))).toBe('video/webm');
    expect(detectarMimeVideo(texto('\0\0\0\x18ftypisom\0\0\0\0'))).toBe('video/mp4');
    expect(detectarMimeVideo(texto('\0\0\0\x14ftypqt  \0\0\0\0'))).toBe('video/quicktime');
    expect(detectarMimeVideo(texto('\0\0\0\x18ftypheic\0\0\0\0'))).toBeNull();
    expect(detectarMimeVideo(texto('\0\0\0\x18ftypmif1\0\0\0\0'))).toBeNull();
    expect(detectarMimeVideo(texto('%PDF-1.7'))).toBeNull();
  });

  it('esVideoTestimonio acepta los tres videos (con parámetros) y rechaza imágenes; el selector suma video', () => {
    expect(ACEPTA_TESTIMONIO_VIDEO).toBe('video/mp4,video/webm,video/quicktime');
    expect([...MIMES_TESTIMONIO]).toEqual(['video/mp4', 'video/webm']);
    expect(esVideoTestimonio('video/mp4')).toBe(true);
    expect(esVideoTestimonio('video/webm; codecs=vp9')).toBe(true);
    expect(esVideoTestimonio('video/quicktime')).toBe(true);
    expect(esVideoTestimonio('image/jpeg')).toBe(false);
  });
});

describe('galeria.logica — fechas en la hora de Colombia', () => {
  it('ida y vuelta local ↔ instante con −05:00 fijo, sin depender de la zona del proceso', () => {
    expect(DESFASE_BOGOTA_MIN).toBe(-300);
    expect(aLocalBogota(AHORA)).toBe('2026-09-24T10:15:30');
    expect(desdeLocalBogota('2026-09-24T10:15:30')?.toISOString()).toBe('2026-09-24T15:15:30.000Z');
    expect(desdeLocalBogota('2026-09-24T10:15')?.toISOString()).toBe('2026-09-24T15:15:00.000Z');
    expect(desdeLocalBogota('2026-09-24T10:15:30.000')?.toISOString()).toBe('2026-09-24T15:15:30.000Z');
    expect(desdeLocalBogota('2026-02-31T10:00')).toBeNull();
    expect(desdeLocalBogota('1999-12-31T23:59')).toBeNull();
    expect(desdeLocalBogota('24/09/2026 10:15')).toBeNull();
    expect(diaSemanaBogota(AHORA)).toBe(4);
    // 2026-09-25 03:00 UTC sigue siendo jueves 24 en Bogotá.
    expect(diaSemanaBogota(new Date(Date.UTC(2026, 8, 25, 3, 0)))).toBe(4);
  });

  it('DateTimeOriginal con y sin OffsetTimeOriginal; formato o desfase inválido', () => {
    expect(fechaDesdeExif('2026:09:20 08:42:07')?.toISOString()).toBe('2026-09-20T13:42:07.000Z');
    expect(fechaDesdeExif('2026:09:20 08:42:07', '-05:00')?.toISOString()).toBe('2026-09-20T13:42:07.000Z');
    expect(fechaDesdeExif('2026:09:20 08:42:07', '+02:00')?.toISOString()).toBe('2026-09-20T06:42:07.000Z');
    expect(fechaDesdeExif('2026:09:20 08:42:07', 'raro')?.toISOString()).toBe('2026-09-20T13:42:07.000Z');
    expect(fechaDesdeExif('2026-09-20 08:42')).toBeNull();
    expect(fechaDesdeExif('0000:00:00 00:00:00')).toBeNull();
  });

  it('validarFecha: vacía, inválida, posterior a ahora (máx = ahora) o válida', () => {
    expect(validarFecha('', AHORA)).toEqual({ error: 'vacia' });
    expect(validarFecha('2026-13-01T10:00', AHORA)).toEqual({ error: 'invalida' });
    expect(validarFecha('2026-09-24T10:15:31', AHORA)).toEqual({ error: 'futura' });
    expect(validarFecha('2026-09-24T10:15:30', AHORA)).toEqual({ instante: AHORA });
    expect(validarFecha('2026-09-01T07:00', AHORA)).toEqual({ instante: new Date('2026-09-01T12:00:00Z') });
  });

  it('fecha inicial: EXIF (exif_archivo) → fecha del archivo (generado) → ahora (generado); un EXIF futuro se descarta y se avisa', () => {
    expect(fechaInicial(EXIF_COMPLETO, null, AHORA)).toEqual({ fecha: { valor: '2026-09-20T08:42:07', origen: 'exif', procedencia: 'exif_archivo' }, exif_futura: false });
    const modificado = Date.UTC(2026, 8, 23, 22, 0, 0);
    expect(fechaInicial(SIN_EXIF, modificado, AHORA)).toEqual({ fecha: { valor: '2026-09-23T17:00:00', origen: 'archivo', procedencia: 'generado' }, exif_futura: false });
    expect(fechaInicial(SIN_EXIF, null, AHORA)).toEqual({ fecha: { valor: '2026-09-24T10:15:30', origen: 'ahora', procedencia: 'generado' }, exif_futura: false });
    expect(fechaInicial(SIN_EXIF, AHORA.getTime() + 60_000, AHORA).fecha.origen).toBe('ahora');
    const futura = fechaInicial({ presente: true, datetime_original: '2027:01:01 00:00:00' }, modificado, AHORA);
    expect(futura).toEqual({ fecha: { valor: '2026-09-23T17:00:00', origen: 'archivo', procedencia: 'generado' }, exif_futura: true });
    expect(fechaElegida('2026-09-24T09:00', 'persona')).toEqual({ valor: '2026-09-24T09:00', origen: 'persona', procedencia: 'manual' });
  });

  it('momento de un escenario: último día de la semana (hoy si ya pasó la hora), hace n días o fecha fija; nunca después de ahora', () => {
    // AHORA es jueves 10:15 en Bogotá.
    expect(aLocalBogota(resolverMomento({ tipo: 'ultimo_dia_semana', dia: 3, hora: '07:30' }, AHORA))).toBe('2026-09-23T07:30:00');
    expect(aLocalBogota(resolverMomento({ tipo: 'ultimo_dia_semana', dia: 4, hora: '07:30' }, AHORA))).toBe('2026-09-24T07:30:00');
    expect(aLocalBogota(resolverMomento({ tipo: 'ultimo_dia_semana', dia: 4, hora: '21:30' }, AHORA))).toBe('2026-09-17T21:30:00');
    expect(aLocalBogota(resolverMomento({ tipo: 'ultimo_dia_semana', dia: 7, hora: '11:00' }, AHORA))).toBe('2026-09-20T11:00:00');
    expect(aLocalBogota(resolverMomento({ tipo: 'hace_dias', dias: 3, hora: '17:45' }, AHORA))).toBe('2026-09-21T17:45:00');
    expect(aLocalBogota(resolverMomento({ tipo: 'fecha_fija', local: '2026-08-17T10:00:00' }, AHORA))).toBe('2026-08-17T10:00:00');
    expect(resolverMomento({ tipo: 'fecha_fija', local: '2030-01-01T00:00:00' }, AHORA)).toEqual(AHORA);
  });
});

describe('galeria.logica — ubicación y precisión', () => {
  it('precisión del EXIF: GPSHPositioningError (del archivo), DOP × 5 m o 30 m (generados)', () => {
    expect(precisionDesdeExif({ lat: 1, lon: 1, error_m: 6.54 })).toEqual({ precision_m: 6.5, procedencia: 'exif_archivo' });
    expect(precisionDesdeExif({ lat: 1, lon: 1, dop: 1.3 })).toEqual({ precision_m: 6.5, procedencia: 'generado' });
    expect(precisionDesdeExif({ lat: 1, lon: 1, dop: 0.1 })).toEqual({ precision_m: 1, procedencia: 'generado' });
    expect(precisionDesdeExif({ lat: 1, lon: 1 })).toEqual({ precision_m: PRECISION_EXIF_SIN_DATO_M, procedencia: 'generado' });
  });

  it('cada fuente con su procedencia: EXIF, dispositivo, escenario (generado) y ciudad (manual, ±5 km)', () => {
    expect(ubicacionDeExif(EXIF_COMPLETO.gps!)).toEqual({ fuente: 'exif', lat: 6.2502, lon: -75.5685, altitud_m: 1495, precision_m: 6.5, procedencia: 'exif_archivo', procedencia_precision: 'exif_archivo' });
    expect(ubicacionDeDispositivo({ lat: 6.21, lon: -75.57, precision_m: 12.34, altitud_m: 1500 })).toEqual({
      fuente: 'dispositivo',
      lat: 6.21,
      lon: -75.57,
      altitud_m: 1500,
      precision_m: 12.3,
      procedencia: 'gps_dispositivo',
      procedencia_precision: 'gps_dispositivo',
    });
    const escenario = ESCENARIOS_DEMO[0]!;
    expect(ubicacionDeEscenario(escenario)).toMatchObject({ fuente: 'escenario', procedencia: 'generado', procedencia_precision: 'generado', escenario: escenario.clave, etiqueta: escenario.titulo });
    expect(ubicacionDeCiudad(CIUDADES_CATALOGO[0]!)).toMatchObject({ fuente: 'ciudad', lat: 6.2442, lon: -75.5812, precision_m: PRECISION_CIUDAD_M, procedencia: 'manual', procedencia_precision: 'generado', etiqueta: 'Medellín' });
  });

  it('coordenadas legibles con hemisferio y coma decimal', () => {
    expect(formatearCoordenadas(6.2502, -75.5685)).toBe('6,2502° N · 75,5685° O');
    expect(formatearCoordenadas(-3.5, 10)).toBe('3,5000° S · 10,0000° E');
  });
});

describe('galeria.logica — panel «Lo que trae tu foto» (paridad)', () => {
  const completado = (c: Partial<Completado>): Completado => ({
    fecha: fechaElegida('2026-09-20T08:42:07', 'exif'),
    instante: new Date('2026-09-20T13:42:07Z'),
    error_fecha: null,
    ubicacion: ubicacionDeExif(EXIF_COMPLETO.gps!),
    ...c,
  });
  const procedencias = (filas: ReturnType<typeof filasParidad>) => Object.fromEntries(filas.map((f) => [f.clave, f.procedencia]));

  it('EXIF completo: los seis datos «Del archivo» y 6 de 6; la columna en vivo dice cómo los obtiene la cámara', () => {
    const filas = filasParidad(EXIF_COMPLETO, completado({}));
    expect(procedencias(filas)).toEqual({ capturado_en: 'exif_archivo', ubicacion: 'exif_archivo', precision: 'exif_archivo', make: 'exif_archivo', model: 'exif_archivo', orientacion: 'exif_archivo' });
    expect(Object.fromEntries(filas.map((f) => [f.clave, f.en_vivo]))).toEqual({ capturado_en: 'camara', ubicacion: 'gps_dispositivo', precision: 'gps_dispositivo', make: 'generado', model: 'generado', orientacion: 'camara' });
    expect(filas.find((f) => f.clave === 'orientacion')?.valor).toBe('Girada 90° a la derecha (corregida)');
    expect(filas.find((f) => f.clave === 'precision')?.valor).toBe('± 6,5 m');
    expect(datosDelArchivo(EXIF_COMPLETO)).toEqual({ presentes: 6, total: 6 });
  });

  it('EXIF parcial con GPS del dispositivo y fecha escrita: mezcla de procedencias y 3 de 6', () => {
    const c = completado({
      fecha: fechaElegida('2026-09-21T16:00:00', 'persona'),
      instante: new Date('2026-09-21T21:00:00Z'),
      ubicacion: ubicacionDeDispositivo({ lat: 6.2, lon: -75.57, precision_m: 14 }),
    });
    expect(procedencias(filasParidad(EXIF_PARCIAL, c))).toEqual({ capturado_en: 'manual', ubicacion: 'gps_dispositivo', precision: 'gps_dispositivo', make: 'exif_archivo', model: 'ausente', orientacion: 'exif_archivo' });
    expect(datosDelArchivo(EXIF_PARCIAL)).toEqual({ presentes: 3, total: 6 });
  });

  it('sin EXIF y sin completar: fecha y ubicación «No disponible», orientación asumida y 0 de 6; con escenario, generados', () => {
    const vacio = filasParidad(SIN_EXIF, completado({ instante: null, error_fecha: 'vacia', ubicacion: null }));
    expect(procedencias(vacio)).toEqual({ capturado_en: 'ausente', ubicacion: 'ausente', precision: 'ausente', make: 'ausente', model: 'ausente', orientacion: 'generado' });
    expect(vacio.find((f) => f.clave === 'orientacion')?.valor).toBe('Normal (asumida)');
    expect(vacio.find((f) => f.clave === 'ubicacion')?.valor).toBeNull();
    expect(datosDelArchivo(SIN_EXIF)).toEqual({ presentes: 0, total: 6 });
    expect(filasParidad(SIN_EXIF, null).every((f) => f.clave === 'orientacion' || f.procedencia === 'ausente')).toBe(true);

    const escenario = ESCENARIOS_DEMO[0]!;
    const conEscenario = completado({ fecha: fechaElegida('2026-09-23T07:30:00', 'escenario', escenario.clave), instante: new Date('2026-09-23T12:30:00Z'), ubicacion: ubicacionDeEscenario(escenario) });
    expect(procedencias(filasParidad(SIN_EXIF, conEscenario))).toMatchObject({ capturado_en: 'generado', ubicacion: 'generado', precision: 'generado' });
    expect(filasParidad(SIN_EXIF, conEscenario).find((f) => f.clave === 'ubicacion')?.valor).toContain(escenario.titulo);
  });

  it('datos informativos (exposición y software del archivo) solo para mostrar', () => {
    expect(filasInformativas(EXIF_COMPLETO)).toEqual([
      { etiqueta: 'Tiempo de exposición', valor: '1/250 s' },
      { etiqueta: 'Apertura', valor: 'f/1,8' },
      { etiqueta: 'ISO', valor: '100' },
      { etiqueta: 'Distancia focal', valor: '4,2 mm' },
      { etiqueta: 'Lente', valor: 'EF 24-70' },
      { etiqueta: 'Software del archivo', valor: 'Adobe Lightroom 7.0' },
    ]);
    expect(filasInformativas(SIN_EXIF)).toEqual([]);
    expect(describirOrientacion(1)).toBe('Normal');
    expect(describirOrientacion(3)).toBe('Girada 180° (corregida)');
  });
});

describe('galeria.logica — datos finales del JPEG y de metadatos_captura.v1', () => {
  it('EXIF completo: make/model del archivo, fecha en Bogotá, GPS elegido; metadatos válidos, sin coordenadas y sin completados', () => {
    const c: Completado = { fecha: fechaElegida('2026-09-20T08:42:07', 'exif'), instante: new Date('2026-09-20T13:42:07Z'), error_fecha: null, ubicacion: ubicacionDeExif(EXIF_COMPLETO.gps!) };
    expect(completo(c)).toBe(true);
    const datos = datosExifFinales(EXIF_COMPLETO, c.instante!, c.ubicacion!);
    expect(datos).toEqual({ make: 'Canon', model: 'EOS R6', fecha: c.instante, desfase_min: -300, gps: { lat: 6.2502, lon: -75.5685, precision_m: 6.5, altitud_m: 1495 } });
    const m = construirMetadatosGaleria({
      dispositivo: { plataforma: 'Android' },
      archivo: { mime_origen: 'image/jpeg', exif_presente: true, convertido: false },
      exif: espejoExif(datos),
      procedencia: procedenciasFinales(EXIF_COMPLETO, c, c.ubicacion!),
    });
    expect(validador.validate(m).errors).toEqual([]);
    expect(m.exif_escrito).toMatchObject({ make: 'Canon', model: 'EOS R6', datetime_original: '2026:09:20 08:42:07', orientation: 1, gps: true });
    expect(m.campos).toEqual({ capturado_en: 'exif_archivo', ubicacion: 'exif_archivo', make: 'exif_archivo', model: 'exif_archivo', orientacion: 'exif_archivo' });
    expect(m.campos_completados).toEqual([]);
    expect(JSON.stringify(m)).not.toMatch(/6\.2502|75\.5685|1495/);
  });

  it('sin EXIF: sin make/model (nunca inventados), escenario_demo de la ubicación o de la fecha', () => {
    const escenario = ESCENARIOS_DEMO[1]!;
    const c: Completado = { fecha: fechaElegida('2026-09-20T11:00:00', 'escenario', escenario.clave), instante: new Date('2026-09-20T16:00:00Z'), error_fecha: null, ubicacion: ubicacionDeCiudad(CIUDADES_CATALOGO[0]!) };
    const datos = datosExifFinales(SIN_EXIF, c.instante!, c.ubicacion!);
    expect(datos).not.toHaveProperty('make');
    expect(datos).not.toHaveProperty('model');
    expect(escenarioDe(c)).toBe(escenario.clave);
    expect(escenarioDe({ ...c, ubicacion: ubicacionDeEscenario(ESCENARIOS_DEMO[2]!) })).toBe(ESCENARIOS_DEMO[2]!.clave);
    expect(escenarioDe({ ...c, fecha: fechaElegida('2026-09-20T11:00:00', 'persona') })).toBeUndefined();
    const m = construirMetadatosGaleria({
      dispositivo: {},
      archivo: { mime_origen: 'image/png', exif_presente: false, convertido: true },
      exif: espejoExif(datos),
      procedencia: procedenciasFinales(SIN_EXIF, c, c.ubicacion!),
      escenario_demo: escenarioDe(c),
    });
    expect(validador.validate(m).errors).toEqual([]);
    expect(m.campos).toEqual({ capturado_en: 'generado', ubicacion: 'manual', orientacion: 'generado' });
    expect(m.campos_completados).toEqual(['capturado_en', 'ubicacion', 'orientacion']);
    expect(completo({ ...c, instante: null })).toBe(false);
    expect(completo({ ...c, ubicacion: null })).toBe(false);
  });
});

import { leerDetalleMotor, leerGuardrails, type PropuestaClasificacion } from '../propuestas.logica';
import type { ExpedienteCompleto } from '../servicios/expediente.service';
import type { ContextoHecho, DatosPicoPlaca, HechoVisual, InfraccionCatalogo, TrazaAnalisis } from './modelo';

/** Datos sintéticos de las secciones del expediente (T14). Nunca datos reales. */

export const REPORTE = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa';
export const ORIGINAL = '11111111-1111-4111-8111-111111111111';
export const REDACTADA = '22222222-2222-4222-8222-222222222222';
export const SCORE = 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb';

export function propuesta(parcial: Partial<PropuestaClasificacion> = {}): PropuestaClasificacion {
  return {
    id: 'p-neurocnt',
    fuente: 'neurocnt',
    codigo: 'C.02',
    literal: 'a',
    confianza: 0.84,
    razonamiento: 'Vehículo detenido sobre el andén peatonal (sintético).',
    esquemaValido: true,
    guardrails: leerGuardrails({}),
    motor: null,
    soportes: [{ titulo: 'Ley 769 art. 76', referencia: null, url: 'https://normativa.example.gov.co/ley-769', fragmento: 'Está prohibido estacionar sobre andenes (sintético).' }],
    creadoEn: '2026-09-14T15:00:00Z',
    ...parcial,
  };
}

export function motorPicoPlaca(): PropuestaClasificacion {
  return propuesta({
    id: 'p-motor',
    fuente: 'motor_reglas',
    codigo: 'C.14',
    literal: null,
    confianza: 1,
    razonamiento: 'Regla de pico y placa (sintético).',
    soportes: [],
    motor: leerDetalleMotor({
      regla_verificada: false,
      aplica: true,
      regla_id: 'r-mar',
      digito: 7,
      posicion_digito: 'ultimo',
      dia_semana: 2,
      hora_local: '08:42:07',
      es_dia_habil: true,
      exento: false,
    }),
  });
}

export const CATALOGO: Readonly<Record<string, InfraccionCatalogo>> = {
  'C.02': {
    codigo: 'C.02',
    descripcion: 'Estacionar un vehículo en sitios prohibidos (sintético).',
    articuloCnt: 'Ley 769/2002 art. 131 lit. C.2',
    categoria: 'C',
    cuantiaSmldv: 15,
    inmoviliza: false,
    fuenteNormativa: 'Res. 3027/2010',
    verificado: false,
    literales: [{ literal: 'a', descripcion: 'Sobre andenes o zonas verdes (sintético).', verificado: false }],
    valor: {
      anio: 2026,
      smldv: 15,
      cop: 875452.5,
      calculado: false,
      mediosElectronicos: null,
      descuento50: null,
      descuento25: null,
      fuente: 'Decreto sintético',
      verificado: true,
    },
  },
};

export const HECHOS: readonly HechoVisual[] = [
  {
    id: 'h-posicion',
    clave: 'vehiculo.posicion',
    valor: 'anden',
    indeterminado: false,
    confianza: 0.91,
    regiones: [{ evidenciaId: ORIGINAL, descripcion: 'Ruedas sobre el andén', bbox: [0.3, 0.55, 0.3, 0.2] }],
    clasificaciones: ['p-neurocnt'],
  },
  { id: 'h-tipo', clave: 'vehiculo.tipo', valor: 'automovil', indeterminado: false, confianza: 0.95, regiones: [], clasificaciones: ['p-neurocnt'] },
];

export const CONTEXTO: ContextoHecho = {
  direccion: 'Carrera 43A',
  barrio: 'La Candelaria',
  comuna: 'Medellín',
  horaLocal: '08:42:07',
  instante: '2026-09-15T13:42:07Z',
  esDiaHabil: true,
  esFestivo: false,
  posicionSol: 'dia',
  elevacionSolarDeg: 41.55,
  clima: { codigo: 2, nubosidad: 20, precipitacionMm: 0 },
  via: { nombre: 'Carrera 43A', tipo: 'tertiary', superficie: 'asphalt' },
  fuentes: [
    { nombre: 'solar', estado: 'real', proveedor: 'astral' },
    { nombre: 'calendario', estado: 'real', proveedor: 'qtpillo' },
    { nombre: 'open_meteo', estado: 'simulada', proveedor: 'fixture' },
    { nombre: 'osm_overpass', estado: 'simulada', proveedor: 'fixture' },
  ],
  origenDato: 'simulado',
  relatoCiudadano: null,
};

/** Relato sintético normal (≤500). */
export const RELATO_SIMPLE = 'Vi un carro gris parqueado sobre el andén frente al semáforo (sintético).';
/** Relato hostil: etiquetas, script y URL que el frontend debe leer como texto inerte. */
export const RELATO_HOSTIL = '<b>Hola</b> <script>alert(1)</script> https://ejemplo.com/x\nsegunda línea';
/** Relato de exactamente 500 caracteres (el máximo de la captura), con saltos de línea y una URL. */
const BASE_RELATO_500 = 'Relato sintético con salto de línea y una URL https://ejemplo.com/x\n';
export const RELATO_500 = BASE_RELATO_500.repeat(Math.ceil(500 / BASE_RELATO_500.length)).slice(0, 500);

export const TRAZA: TrazaAnalisis = {
  corridas: [
    {
      id: 'an-1',
      version: 1,
      intento: 1,
      maxIntentos: 3,
      estado: 'completado',
      duracionMs: 7303,
      pipelineVersion: 'v10',
      errorCodigo: null,
      origenDato: 'simulado',
      creadoEn: '2026-09-14T14:00:01Z',
      finalizadoEn: '2026-09-14T14:00:09Z',
    },
  ],
  etapas: [
    { orden: 1, etapa: 'integridad', estado: 'ok', duracionMs: 12, motivoOmision: null, error: null },
    { orden: 2, etapa: 'splicing', estado: 'omitida', duracionMs: 0, motivoOmision: 'sin_sospecha_previa', error: null },
    { orden: 3, etapa: 'deteccion', estado: 'fallido', duracionMs: 0, motivoOmision: null, error: 'fallo_productor: sin adaptador (sintético)' },
  ],
  neurocnt: {
    id: 'n-1',
    estado: 'completada_con_omisiones',
    intento: 1,
    errorCodigo: null,
    capacidadesOmitidas: [{ capacidad: 'casco', motivo: 'frontera_deshabilitada' }],
  },
};

export const PICO_PLACA: DatosPicoPlaca = {
  ciudadId: '05001',
  tipo: 'carro',
  tipoDeclarado: true,
  reglas: [1, 2, 3, 4, 5].map((dia) => ({
    ciudad_id: '05001',
    tipo_vehiculo: 'carro' as const,
    vigente_desde: '2026-01-01',
    vigente_hasta: null,
    dia_semana: dia,
    posicion_digito: 'ultimo' as const,
    digitos: [[1, 2], [7, 8], [3, 4], [5, 6], [9, 0]][dia - 1] ?? [],
    hora_inicio: '06:00:00',
    hora_fin: '20:00:00',
    aplica_dias_no_habiles: false,
    exenciones: [],
    fuente_normativa: 'Decreto sintético de pico y placa',
    verificado: false,
    aplica: true,
  })),
  diasNoHabiles: [],
};

/** Expediente completo con todas las secciones de T14. */
export function expedienteCompleto(parcial: Partial<ExpedienteCompleto> = {}): ExpedienteCompleto {
  return {
    reporte: {
      id: REPORTE,
      numeroExpediente: 'QTP-2026-000342',
      estado: 'en_revision',
      estadoCambiadoEn: '2026-09-14T15:00:00Z',
      recibidoEn: '2026-09-14T14:00:00Z',
      capturadoEn: '2026-09-14T13:57:00Z',
      ciudad: 'Medellín',
      ciudadId: '05001',
      tipoDeclarado: 'carro',
      origenCaptura: 'live',
      precisionGpsM: 12,
      scoreVigenteId: SCORE,
      duplicadoDe: null,
      esPropio: false,
      tapX: 0.5,
      tapY: 0.6,
      metadatos: {
        version: 1,
        via: 'camara',
        dispositivo: { plataforma: 'Android', movil: true },
        camara: { ancho_px: 1280, alto_px: 960, fps: 30, facing_mode: 'environment' },
        exif_escrito: { gps: true, make: 'Google', model: 'Pixel 8', software: 'QTPillo PWA 0.0.0', orientation: 1, datetime_original: '2026:09:14 08:57:00' },
        campos: { capturado_en: 'camara', ubicacion: 'gps_dispositivo', make: 'camara', model: 'camara', orientacion: 'camara' },
        campos_completados: [],
        objetivo: { bbox: [0.35, 0.45, 0.3, 0.3], clase: 'car', confianza: 0.88, detector: 'efficientdet-lite0', seleccion: 'detector' },
      },
    },
    originales: [
      {
        id: ORIGINAL,
        orden: 1,
        sha256: 'a'.repeat(64),
        hashCoincide: true,
        integridadVerificadaEn: '2026-09-14T14:01:00Z',
        hashCliente: 'a'.repeat(64),
        esPrincipal: true,
        mime: 'image/jpeg',
        anchoPx: 1280,
        altoPx: 960,
        tamanoBytes: 135361,
        exif: { make: 'Google', model: 'Pixel 8', datetimeOriginal: '2026:09:14 08:57:00', orientation: 1, software: 'QTPillo PWA 0.0.0', gps: true },
        distanciaExifM: 4,
        c2paPresente: false,
      },
    ],
    derivadas: [{ id: REDACTADA, tipo: 'redactada', derivadaDe: ORIGINAL, ruta: `${REPORTE}/${REDACTADA}.jpg`, anchoPx: 1280, altoPx: 960 }],
    detecciones: {},
    vehiculos: [],
    vehiculosConsultaFallida: false,
    score: null,
    propuestas: [propuesta(), motorPicoPlaca()],
    soportesDisponibles: true,
    custodia: [
      { secuencia: 1, accion: 'reporte_creado', actorTipo: 'ciudadano', ocurridoEn: '2026-09-14T14:00:00Z', hash: 'b'.repeat(64), firmado: false, payload: { origen_captura: 'live', ciudad_id: '05001' } },
      { secuencia: 2, accion: 'expediente_asignado', actorTipo: 'sistema', ocurridoEn: '2026-09-14T14:00:00Z', hash: 'c'.repeat(64), firmado: false, payload: { numero_expediente: 'QTP-2026-000342' } },
    ],
    auditoria: [],
    totalAuditoria: 0,
    integridad: { integra: true, eventos: 2, primeraRuptura: null, hashCabeza: 'c'.repeat(64) },
    sellos: [],
    decisiones: [],
    contexto: { datos: CONTEXTO, disponible: true },
    traza: { datos: TRAZA, disponible: true },
    hechos: { datos: HECHOS, disponible: true },
    catalogo: { datos: CATALOGO, disponible: true },
    claves: [],
    picoPlaca: PICO_PLACA,
    ...parcial,
  };
}

/** Expediente con el relato indicado dentro del contexto calculado (o `null` para ausencia honesta). */
export function expedienteConRelato(relato: string | null): ExpedienteCompleto {
  return expedienteCompleto({ contexto: { datos: { ...CONTEXTO, relatoCiudadano: relato }, disponible: true } });
}

/** Expediente con un relato de 500 caracteres (máximo de captura). */
export const EXPEDIENTE_CON_RELATO = expedienteConRelato(RELATO_500);
/** Expediente sin relato (nunca escrito o anulado por retención): copy neutro único. */
export const EXPEDIENTE_SIN_RELATO = expedienteConRelato(null);

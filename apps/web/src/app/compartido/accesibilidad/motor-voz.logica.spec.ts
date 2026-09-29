import type { MotorVoz } from './accesibilidad.logica';
import {
  ESPERA_MAXIMA_REINTENTO_S,
  MAXIMO_AUDIOS_EN_CURSO,
  MAXIMO_FRASE_QTPILLO,
  REINTENTOS_OCUPADA,
  RUTA_AUDIO_VOZ,
  RUTA_ESTADO_VOZ,
  VIGENCIA_ESTADO_VOZ_MS,
  codigoProblema,
  elegirMotor,
  esVozEstado,
  interpretarFallaVoz,
  mensajesProblema,
  segundosReintento,
  type AvisoLector,
  type MotorActivo,
  type SituacionMotores,
} from './motor-voz.logica';

interface Variante {
  preferencia?: MotorVoz;
  sintesis?: boolean;
  voz?: boolean;
  vocesCargadas?: boolean;
  esAndroid?: boolean;
  configurado?: boolean;
  audio?: boolean;
  enLinea?: boolean;
  disponible?: boolean | null;
  fallidos?: MotorActivo[];
  ultimoAviso?: AvisoLector | null;
  vocesEsperadas?: boolean;
}

/** Escritorio con voz local en español y la API configurada, en línea y sin estado conocido. */
function situacion(v: Variante = {}): SituacionMotores {
  return {
    preferencia: v.preferencia ?? 'automatica',
    dispositivo: { sintesis: v.sintesis ?? true, voz: v.voz ?? true, vocesCargadas: v.vocesCargadas ?? true, esAndroid: v.esAndroid ?? false },
    qtpillo: { configurado: v.configurado ?? true, audio: v.audio ?? true, enLinea: v.enLinea ?? true, disponible: v.disponible ?? null },
    fallidos: new Set(v.fallidos ?? []),
    ultimoAviso: v.ultimoAviso ?? null,
    vocesEsperadas: v.vocesEsperadas ?? false,
  };
}

const motor = (m: MotorActivo, aviso: AvisoLector | null = null) => ({ tipo: 'motor', motor: m, aviso });
const falla = (estado: string, aviso: AvisoLector) => ({ tipo: 'falla', estado, aviso });
const ESPERAR = { tipo: 'esperar_voces' };

describe('elegirMotor: automática (DA-75)', () => {
  it('escritorio con voz local es-*: la del dispositivo (el texto no sale del equipo)', () => {
    expect(elegirMotor(situacion())).toEqual(motor('dispositivo'));
    expect(elegirMotor(situacion({ configurado: false }))).toEqual(motor('dispositivo'));
  });

  it('Android con su lista engañosa: la voz de QTPillo; sin API, sin red o caída, la del dispositivo avisando', () => {
    expect(elegirMotor(situacion({ esAndroid: true }))).toEqual(motor('qtpillo'));
    expect(elegirMotor(situacion({ esAndroid: true, disponible: true }))).toEqual(motor('qtpillo'));
    expect(elegirMotor(situacion({ esAndroid: true, configurado: false }))).toEqual(motor('dispositivo'));
    expect(elegirMotor(situacion({ esAndroid: true, enLinea: false }))).toEqual(motor('dispositivo', 'cambio_a_dispositivo'));
    expect(elegirMotor(situacion({ esAndroid: true, disponible: false }))).toEqual(motor('dispositivo', 'cambio_a_dispositivo'));
    expect(elegirMotor(situacion({ esAndroid: true, audio: false }))).toEqual(motor('dispositivo', 'cambio_a_dispositivo'));
  });

  it('sin voz local en español (iOS con la voz mejorada escondida): la de QTPillo', () => {
    expect(elegirMotor(situacion({ voz: false }))).toEqual(motor('qtpillo'));
  });

  it('la lista de voces aún no llega: espera una vez (salvo en Android, que va a QTPillo)', () => {
    expect(elegirMotor(situacion({ voz: false, vocesCargadas: false }))).toEqual(ESPERAR);
    expect(elegirMotor(situacion({ voz: false, vocesCargadas: false, vocesEsperadas: true }))).toEqual(motor('qtpillo'));
    expect(elegirMotor(situacion({ voz: false, vocesCargadas: false, esAndroid: true }))).toEqual(motor('qtpillo'));
    expect(elegirMotor(situacion({ voz: false, vocesCargadas: false, esAndroid: true, configurado: false }))).toEqual(ESPERAR);
    expect(elegirMotor(situacion({ voz: false, vocesCargadas: false, sintesis: false }))).toEqual(motor('qtpillo'));
  });

  it('respaldo: el dispositivo falló → QTPillo avisando; QTPillo falló → dispositivo avisando', () => {
    expect(elegirMotor(situacion({ fallidos: ['dispositivo'] }))).toEqual(motor('qtpillo', 'cambio_a_qtpillo'));
    expect(elegirMotor(situacion({ esAndroid: true, fallidos: ['qtpillo'], ultimoAviso: 'qtpillo_ocupada' }))).toEqual(
      motor('dispositivo', 'cambio_a_dispositivo'),
    );
    expect(elegirMotor(situacion({ voz: false, fallidos: ['qtpillo'] }))).toEqual(falla('error', 'fallo_voz'));
  });

  it('los dos fallaron: error con el último aviso', () => {
    expect(elegirMotor(situacion({ fallidos: ['dispositivo', 'qtpillo'], ultimoAviso: 'qtpillo_limite' }))).toEqual(falla('error', 'qtpillo_limite'));
    expect(elegirMotor(situacion({ fallidos: ['dispositivo'], configurado: false }))).toEqual(falla('error', 'fallo_voz'));
  });

  it('nada con qué leer: sin_voz o no_disponible con el motivo de QTPillo si existe', () => {
    expect(elegirMotor(situacion({ voz: false, configurado: false }))).toEqual(falla('sin_voz', 'sin_voz_dispositivo'));
    expect(elegirMotor(situacion({ sintesis: false, voz: false, configurado: false }))).toEqual(falla('no_disponible', 'sin_sintesis'));
    expect(elegirMotor(situacion({ voz: false, enLinea: false }))).toEqual(falla('sin_voz', 'qtpillo_sin_conexion'));
    expect(elegirMotor(situacion({ voz: false, disponible: false }))).toEqual(falla('sin_voz', 'qtpillo_no_disponible'));
    expect(elegirMotor(situacion({ sintesis: false, voz: false, audio: false }))).toEqual(falla('no_disponible', 'qtpillo_no_disponible'));
  });
});

describe('elegirMotor: preferencias forzadas', () => {
  it('dispositivo: nunca QTPillo; espera las voces; sin voz, sin síntesis o fallida, lo dice', () => {
    const p = 'dispositivo' as const;
    expect(elegirMotor(situacion({ preferencia: p, esAndroid: true }))).toEqual(motor('dispositivo'));
    expect(elegirMotor(situacion({ preferencia: p, voz: false, vocesCargadas: false }))).toEqual(ESPERAR);
    expect(elegirMotor(situacion({ preferencia: p, voz: false }))).toEqual(falla('sin_voz', 'sin_voz_dispositivo'));
    expect(elegirMotor(situacion({ preferencia: p, sintesis: false, voz: false }))).toEqual(falla('no_disponible', 'sin_sintesis'));
    expect(elegirMotor(situacion({ preferencia: p, fallidos: ['dispositivo'] }))).toEqual(falla('error', 'fallo_voz'));
  });

  it('qtpillo: nunca el dispositivo; sin API o caída no_disponible; sin red o fallida, error con su motivo', () => {
    const p = 'qtpillo' as const;
    expect(elegirMotor(situacion({ preferencia: p }))).toEqual(motor('qtpillo'));
    expect(elegirMotor(situacion({ preferencia: p, configurado: false }))).toEqual(falla('no_disponible', 'qtpillo_no_disponible'));
    expect(elegirMotor(situacion({ preferencia: p, audio: false }))).toEqual(falla('no_disponible', 'qtpillo_no_disponible'));
    expect(elegirMotor(situacion({ preferencia: p, disponible: false }))).toEqual(falla('no_disponible', 'qtpillo_no_disponible'));
    expect(elegirMotor(situacion({ preferencia: p, enLinea: false }))).toEqual(falla('error', 'qtpillo_sin_conexion'));
    expect(elegirMotor(situacion({ preferencia: p, fallidos: ['qtpillo'], ultimoAviso: 'qtpillo_limite' }))).toEqual(falla('error', 'qtpillo_limite'));
    expect(elegirMotor(situacion({ preferencia: p, fallidos: ['qtpillo'] }))).toEqual(falla('error', 'fallo_voz'));
  });
});

describe('voz de QTPillo: contrato y respuestas', () => {
  const valido = { version: 1, disponible: true, voz: 'es_ES-carlfm-x_low', idioma: 'es-ES', max_caracteres: 300, velocidades: [0.75, 1, 1.25] };

  it('rutas sin service worker y vigencia de 5 minutos', () => {
    expect(RUTA_ESTADO_VOZ).toBe('/v1/voz?ngsw-bypass=1');
    expect(RUTA_AUDIO_VOZ).toBe('/v1/voz/audio?ngsw-bypass=1');
    expect(VIGENCIA_ESTADO_VOZ_MS).toBe(300_000);
    expect(ESPERA_MAXIMA_REINTENTO_S).toBe(5);
    expect(REINTENTOS_OCUPADA).toBe(3);
    expect(MAXIMO_AUDIOS_EN_CURSO).toBe(2);
    expect(MAXIMO_FRASE_QTPILLO).toBe(160);
  });

  it('esVozEstado acepta solo voz_estado.v1 exacto (fallo cerrado)', () => {
    expect(esVozEstado(valido)).toBe(true);
    expect(esVozEstado({ ...valido, disponible: false, velocidades: [1] })).toBe(true);
    for (const malo of [
      null,
      [],
      'texto',
      { ...valido, extra: 1 },
      { ...valido, version: 2 },
      { ...valido, disponible: 'si' },
      { ...valido, voz: 3 },
      { ...valido, idioma: null },
      { ...valido, max_caracteres: 0 },
      { ...valido, max_caracteres: 1001 },
      { ...valido, max_caracteres: 2.5 },
      { ...valido, velocidades: [] },
      { ...valido, velocidades: [2] },
      { ...valido, velocidades: '1' },
    ]) {
      expect(esVozEstado(malo), JSON.stringify(malo)).toBe(false);
    }
    const sinClave: Record<string, unknown> = { ...valido };
    delete sinClave['idioma'];
    expect(esVozEstado(sinClave)).toBe(false);
  });

  it('segundosReintento: solo enteros', () => {
    expect(segundosReintento('2')).toBe(2);
    expect(segundosReintento(' 3 ')).toBe(3);
    expect(segundosReintento(null)).toBeNull();
    expect(segundosReintento('1.5')).toBeNull();
    expect(segundosReintento('Wed, 21 Oct 2026 07:28:00 GMT')).toBeNull();
  });

  it('interpretarFallaVoz mapea cada problema a una acción o un aviso', () => {
    expect(interpretarFallaVoz(429, 'limite_voz', 30)).toEqual({ accion: 'fallar', aviso: 'qtpillo_limite' });
    expect(interpretarFallaVoz(422, 'contrato_invalido', null, ['sin_texto_pronunciable'])).toEqual({ accion: 'omitir' });
    expect(interpretarFallaVoz(422, 'contrato_invalido', null, ['lectura_demasiado_larga'])).toEqual({ accion: 'partir' });
    expect(interpretarFallaVoz(413, 'cuerpo_demasiado_grande', null)).toEqual({ accion: 'partir' });
    expect(interpretarFallaVoz(422, 'contrato_invalido', null)).toEqual({ accion: 'fallar', aviso: 'fallo_voz' });
    expect(interpretarFallaVoz(422, 'contrato_invalido', null, ["no cumple 'enum'"])).toEqual({ accion: 'fallar', aviso: 'fallo_voz' });
    expect(interpretarFallaVoz(503, 'voz_ocupada', 2)).toEqual({ accion: 'reintentar', esperaS: 2 });
    expect(interpretarFallaVoz(503, 'voz_ocupada', 5)).toEqual({ accion: 'reintentar', esperaS: 5 });
    expect(interpretarFallaVoz(503, 'voz_ocupada', 6)).toEqual({ accion: 'fallar', aviso: 'qtpillo_ocupada' });
    expect(interpretarFallaVoz(503, 'voz_ocupada', null)).toEqual({ accion: 'reintentar', esperaS: 2 });
    expect(interpretarFallaVoz(503, 'voz_no_disponible', null)).toEqual({ accion: 'fallar', aviso: 'qtpillo_no_disponible' });
    expect(interpretarFallaVoz(404, null, null)).toEqual({ accion: 'fallar', aviso: 'qtpillo_no_disponible' });
    expect(interpretarFallaVoz(500, null, null)).toEqual({ accion: 'fallar', aviso: 'qtpillo_no_disponible' });
    expect(interpretarFallaVoz(400, 'otro', null)).toEqual({ accion: 'fallar', aviso: 'fallo_voz' });
  });

  it('mensajesProblema lee errores[].mensaje de problem+json', () => {
    expect(mensajesProblema({ code: 'contrato_invalido', errores: [{ ruta: '$/texto', mensaje: 'lectura_demasiado_larga' }, { ruta: '$', mensaje: 3 }] })).toEqual([
      'lectura_demasiado_larga',
    ]);
    expect(mensajesProblema({ errores: 'no' })).toEqual([]);
    expect(mensajesProblema({ errores: [null, 'x'] })).toEqual([]);
    expect(mensajesProblema(null)).toEqual([]);
  });

  it('codigoProblema lee el code de problem+json', () => {
    expect(codigoProblema({ type: 'x', code: 'voz_ocupada' })).toBe('voz_ocupada');
    expect(codigoProblema({ code: 5 })).toBeNull();
    expect(codigoProblema(null)).toBeNull();
    expect(codigoProblema('texto')).toBeNull();
  });
});

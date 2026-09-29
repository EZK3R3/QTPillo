import {
  CLAVE_PRIVACIDAD,
  VERSION_POLITICA_PRIVACIDAD,
  decisionVigente,
  gpcActivo,
  leerDecision,
  medicionPermitida,
  pendiente,
  serializar,
  type DecisionPrivacidad,
} from './privacidad.logica';

const AHORA = new Date('2026-09-27T20:15:30.123Z');
const VALIDA = { esquema: 1, version_politica: '1.0', decidido_en: '2026-09-27T20:15:30.123Z', medicion: true };
const texto = (valor: unknown) => JSON.stringify(valor);

describe('privacidad.logica: clave y versión', () => {
  it('la clave es la declarada en el registro y la versión sigue la política publicada', () => {
    expect(CLAVE_PRIVACIDAD).toBe('qtpillo.privacidad');
    expect(VERSION_POLITICA_PRIVACIDAD).toBe('1.2');
  });
});

describe('leerDecision (fallo cerrado)', () => {
  it('devuelve la decisión con exactamente el esquema 1', () => {
    expect(leerDecision(texto(VALIDA))).toEqual(VALIDA);
    expect(leerDecision(texto({ ...VALIDA, medicion: false, decidido_en: '2026-09-27T20:15:30Z' }))).toEqual({
      ...VALIDA,
      medicion: false,
      decidido_en: '2026-09-27T20:15:30Z',
    });
  });

  it('sin texto no hay decisión', () => {
    expect(leerDecision(null)).toBeNull();
    expect(leerDecision(undefined)).toBeNull();
    expect(leerDecision('')).toBeNull();
  });

  it('JSON roto, valores sueltos o listas no son una decisión', () => {
    for (const crudo of ['{', 'true', '"permitida"', '1', 'null', '[]', texto([VALIDA])]) {
      expect(leerDecision(crudo), crudo).toBeNull();
    }
  });

  it('campos de más o de menos no son una decisión', () => {
    expect(leerDecision(texto({ ...VALIDA, extra: 1 }))).toBeNull();
    const { medicion: _medicion, ...sinMedicion } = VALIDA;
    expect(leerDecision(texto(sinMedicion))).toBeNull();
    expect(leerDecision(texto({ ...sinMedicion, otro: true }))).toBeNull();
  });

  it('solo vale la forma que escribe serializar: otro orden o espacios no son una decisión', () => {
    const { esquema, version_politica, decidido_en, medicion } = VALIDA;
    expect(leerDecision(texto({ medicion, esquema, version_politica, decidido_en }))).toBeNull();
    expect(leerDecision(JSON.stringify(VALIDA, null, 1))).toBeNull();
    expect(leerDecision(` ${texto(VALIDA)}`)).toBeNull();
  });

  it('cada campo exige su tipo y su forma', () => {
    const invalidos: Record<string, unknown>[] = [
      { esquema: 2 },
      { esquema: '1' },
      { medicion: 'true' },
      { medicion: 1 },
      { version_politica: 1 },
      { version_politica: '' },
      { version_politica: 'v1' },
      { version_politica: '1.0.0.0' },
      { decidido_en: 1727467200000 },
      { decidido_en: '27/09/2026' },
      { decidido_en: '2026-09-27T20:15:30-05:00' },
      { decidido_en: '2026-13-45T99:99:99Z' },
    ];
    for (const cambio of invalidos) {
      expect(leerDecision(texto({ ...VALIDA, ...cambio })), JSON.stringify(cambio)).toBeNull();
    }
  });
});

describe('decisionVigente', () => {
  const permitida: DecisionPrivacidad = { ...VALIDA, esquema: 1 };
  const rechazada: DecisionPrivacidad = { ...permitida, medicion: false };

  it('con la misma versión vale tal cual', () => {
    expect(decisionVigente(permitida, '1.0')).toBe(permitida);
    expect(decisionVigente(rechazada, '1.0')).toBe(rechazada);
  });

  it('permitir bajo otra versión de la política no vale: se vuelve a preguntar', () => {
    expect(decisionVigente(permitida, VERSION_POLITICA_PRIVACIDAD)).toBeNull();
  });

  it('quien permitió la medición con la política 1.1 vuelve a decidir con la vigente (E13.2)', () => {
    const permitidaCon11: DecisionPrivacidad = { ...permitida, version_politica: '1.1' };
    expect(decisionVigente(permitidaCon11, VERSION_POLITICA_PRIVACIDAD)).toBeNull();
    expect(decisionVigente({ ...permitidaCon11, medicion: false }, VERSION_POLITICA_PRIVACIDAD)?.medicion).toBe(false);
  });

  it('«Solo lo necesario» sigue valiendo aunque la política cambie', () => {
    expect(decisionVigente(rechazada, VERSION_POLITICA_PRIVACIDAD)).toBe(rechazada);
  });

  it('sin decisión no hay nada vigente', () => {
    expect(decisionVigente(null, '1.0')).toBeNull();
  });
});

describe('pendiente y medicionPermitida', () => {
  const permitida = leerDecision(texto(VALIDA));
  const rechazada = leerDecision(texto({ ...VALIDA, medicion: false }));

  it('sin decisión: pendiente y la medición apagada (el silencio no es autorización)', () => {
    expect(pendiente(null, false)).toBe(true);
    expect(medicionPermitida(null, false)).toBe(false);
  });

  it('decidida: ya no está pendiente y la medición sigue lo elegido', () => {
    expect(pendiente(permitida, false)).toBe(false);
    expect(medicionPermitida(permitida, false)).toBe(true);
    expect(pendiente(rechazada, false)).toBe(false);
    expect(medicionPermitida(rechazada, false)).toBe(false);
  });

  it('con GPC nunca se pregunta y la medición queda apagada, aunque se hubiera permitido', () => {
    for (const decision of [null, permitida, rechazada]) {
      expect(pendiente(decision, true)).toBe(false);
      expect(medicionPermitida(decision, true)).toBe(false);
    }
  });
});

describe('serializar', () => {
  it('escribe exactamente el esquema 1 y se vuelve a leer igual', () => {
    const guardado = serializar(true, '1.0', AHORA);
    expect(JSON.parse(guardado)).toEqual(VALIDA);
    expect(leerDecision(guardado)).toEqual(VALIDA);
    expect(leerDecision(serializar(false, VERSION_POLITICA_PRIVACIDAD, AHORA))?.medicion).toBe(false);
  });
});

describe('gpcActivo', () => {
  it('solo cuenta el valor true estricto', () => {
    expect(gpcActivo({ globalPrivacyControl: true })).toBe(true);
    for (const valor of [false, 'true', 1, undefined, null]) expect(gpcActivo({ globalPrivacyControl: valor })).toBe(false);
    expect(gpcActivo({})).toBe(false);
    expect(gpcActivo(null)).toBe(false);
    expect(gpcActivo(undefined)).toBe(false);
  });
});

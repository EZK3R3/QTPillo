import publicasValidas from '@contratos/examples/estadisticas_publicas.v1.valido.json';
import type { EstadisticasPublicasV1 } from '@contratos/generated/ts/estadisticas_publicas.v1';

import { PORCENTAJE, VOCABULARIO_MOTOR, problemasDeVocabulario } from '../institucional/vocabulario.fixtures';
import {
  NOTA_REDONDEO,
  TEXTO_OCULTA,
  cifrasResumen,
  esSuprimida,
  estadoCifras,
  formatearMomento,
  textoCifra,
  textoDeTotal,
  textoIntegridad,
  traducirErrorTransparencia,
  valorSolo,
} from './cifras.logica';

/** Formato real de la base: el ejemplo válido del contrato (k = 5, C.14 y «otros» suprimidos, julio y agosto suprimidos). */
const D = publicasValidas.value as EstadisticasPublicasV1;
const SUPRIMIDA = { n: null, suprimido: true } as const;
const con = (cambios: Partial<EstadisticasPublicasV1>): EstadisticasPublicasV1 => ({ ...D, ...cambios });

/**
 * Formato de la base (lote 99): cada cifra publicada redondeada al múltiplo de 5 más cercano, k múltiplo de 5, partes
 * que no suman su total y `decididos_por_persona` oculta por supresión complementaria aunque haya muchas decisiones.
 */
const COMO_LA_BASE: EstadisticasPublicasV1 = {
  ...D,
  k: 5,
  totales: {
    recibidos: { n: 150, suprimido: false },
    en_proceso: { n: 20, suprimido: false },
    decididos_por_persona: { n: null, suprimido: true },
    aprobados: { n: 70, suprimido: false },
    rechazados: { n: 25, suprimido: false },
    no_verificables: { n: 30, suprimido: false },
  },
  integridad: { expedientes: { n: 150, suprimido: false }, integros: { n: 150, suprimido: false } },
};

describe('cifras públicas: lo común', () => {
  it('una cifra suprimida se muestra como «oculta por privacidad», nunca como cero ni como «menos de k»', () => {
    expect(textoCifra({ n: 150, suprimido: false })).toBe('150');
    expect(textoCifra({ n: 1240, suprimido: false })).toBe('1.240');
    expect(textoCifra(SUPRIMIDA)).toBe(TEXTO_OCULTA);
    expect(TEXTO_OCULTA).toBe('oculta por privacidad');
    expect(valorSolo(TEXTO_OCULTA)).toBe('Oculta por privacidad');
    expect(valorSolo('')).toBe('');
    expect(esSuprimida(SUPRIMIDA)).toBe(true);
    expect(esSuprimida({ n: 7, suprimido: false })).toBe(false);
  });

  it('con el formato de la base: múltiplos de 5 y decididos por una persona oculta aunque las partes no sumen su total', () => {
    expect(textoIntegridad(COMO_LA_BASE)).toBe('150 de 150');
    expect(cifrasResumen(COMO_LA_BASE).map((c) => [c.valor, c.oculta])).toEqual([
      ['150', false],
      ['Oculta por privacidad', true],
      ['150 de 150', false],
    ]);
    expect(NOTA_REDONDEO).toBe('Cifras aproximadas, redondeadas a múltiplos de 5.');
  });

  it('«X de Y» solo con las dos cifras publicadas', () => {
    expect(textoDeTotal({ n: 140, suprimido: false }, { n: 148, suprimido: false })).toBe('140 de 148');
    expect(textoDeTotal(SUPRIMIDA, { n: 148, suprimido: false })).toBeNull();
    expect(textoDeTotal({ n: 140, suprimido: false }, SUPRIMIDA)).toBeNull();
    expect(textoIntegridad(D)).toBe('148 de 148');
  });

  it('estado: sin instantánea, suprimida (aún no hay suficientes reportes) o lista', () => {
    expect(estadoCifras(null)).toBe('sin_datos');
    expect(estadoCifras(D)).toBe('lista');
    expect(estadoCifras(con({ totales: { ...D.totales, recibidos: SUPRIMIDA } }))).toBe('suprimida');
  });

  it('formatearMomento en la hora de Bogotá; sin fecha, «—»', () => {
    expect(formatearMomento('2026-09-27T14:07:00.412958+00:00')).toMatch(/27 de septiembre de 2026.*9:07/);
    expect(formatearMomento(null)).toBe('—');
    expect(formatearMomento('no es fecha')).toBe('—');
  });
});

describe('resumen «El piloto en cifras»', () => {
  it('tres conteos sin porcentajes ni vocabulario del motor; la integridad como «X de Y»', () => {
    const cifras = cifrasResumen(D);
    expect(cifras).toEqual([
      { testid: 'resumen-cifra-recibidos', titulo: 'reportes recibidos', valor: '148', oculta: false },
      { testid: 'resumen-cifra-decididos', titulo: 'decididos por una persona', valor: '96', oculta: false },
      { testid: 'resumen-cifra-integros', titulo: 'expedientes íntegros', valor: '148 de 148', oculta: false },
    ]);
    const texto = [...cifras.map((c) => `${c.testid} ${c.valor} ${c.titulo}`), NOTA_REDONDEO, TEXTO_OCULTA].join('\n');
    expect(texto).not.toMatch(VOCABULARIO_MOTOR);
    expect(texto).not.toMatch(PORCENTAJE);
    expect(problemasDeVocabulario(texto)).toEqual([]);
  });

  it('suprimidas: «Oculta por privacidad», también la integridad', () => {
    const suprimidas = cifrasResumen(con({ totales: { ...D.totales, recibidos: SUPRIMIDA }, integridad: { expedientes: SUPRIMIDA, integros: SUPRIMIDA } }));
    expect(suprimidas.map((c) => c.valor)).toEqual(['Oculta por privacidad', '96', 'Oculta por privacidad']);
    expect(suprimidas.map((c) => c.oculta)).toEqual([true, false, true]);
  });
});

describe('traducirErrorTransparencia', () => {
  it.each([
    [{ code: 'PGRST202', message: 'Could not find the function public.estadisticas_publicas' }, 'TRA-NO-DISPONIBLE'],
    [{ message: 'rpc_no_disponible: estadisticas_publicas' }, 'TRA-NO-DISPONIBLE'],
    [new TypeError('Failed to fetch'), 'TRA-RED'],
    [{ code: 'XX000', message: 'internal error' }, 'TRA-DESC'],
    [null, 'TRA-DESC'],
  ])('%o → %s, sin el texto de la base', (error, codigo) => {
    const t = traducirErrorTransparencia(error);
    expect(t.codigo).toBe(codigo);
    expect(t.mensaje).not.toMatch(/function|internal|fetch/i);
  });
});

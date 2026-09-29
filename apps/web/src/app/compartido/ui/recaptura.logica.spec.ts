import { describe, expect, it } from 'vitest';

import type { Omitida, ScoreCardV3, Senal } from '@contratos/generated/ts/score_card.v3';

import {
  ACLARACION_FRENO,
  ACLARACION_NO_PESA,
  CATEGORIA_LEGIBLE,
  TEXTO_NEUTRO_SIN_REGISTRO,
  causaLegible,
  fotoRecapturaConfirmada,
  hayFrenoRecaptura,
  leerObservacionRecaptura,
  lineasRecapturaParaTraza,
  observacionesPorEvidencia,
  senalRecapturaDe,
} from './recaptura.logica';

type Evidencia = ScoreCardV3['evidencias'][number];

/** Señal `recaptura` con forma real de `score_card.v3` (modo sombra, peso 0). */
function senal(parcial: Partial<Senal> & Pick<Senal, 'clave'>): Senal {
  return {
    familia: 'recaptura',
    estado_evaluacion: 'shadow',
    motivo_omision: null,
    valor: null,
    valor_bool: null,
    puntaje: null,
    confianza: null,
    peso_nominal: 0,
    peso: 0,
    contribucion: 0,
    penalizacion: 0,
    umbral_aplicado: null,
    modelo_id: null,
    explicacion: 'Observación de recaptura en modo sombra.',
    evidencia_salida_id: null,
    ...parcial,
  };
}

function evidencia(orden: number, senales: readonly Senal[], omitidas: readonly Omitida[] = []): Evidencia {
  return {
    evidencia_id: `${'0'.repeat(7)}${orden}-1111-4111-8111-111111111111`,
    orden,
    score: 80,
    score_bruto: 80,
    decision_umbral: 'aceptar',
    probabilidad_plagio: null,
    senales_evaluadas: senales.filter((s) => s.estado_evaluacion === 'evaluada').length,
    confianza_media: null,
    senales: [...senales],
    vetos: [],
    omitidas: [...omitidas],
  };
}

function tarjeta(evidencias: readonly Evidencia[]): ScoreCardV3 {
  const score = Math.min(...evidencias.map((e) => e.score));
  return {
    version: 3,
    score,
    score_bruto: score,
    decision_umbral: 'aceptar',
    umbral_bajo: 40,
    umbral_alto: 70,
    perfil_id: '33333333-3333-4333-8333-333333333333',
    perfil_clave: 'perfil-2026-09-v1',
    calibrado: false,
    probabilidad_plagio: null,
    probabilidad_fraude: null,
    revision_sugerida: false,
    evidencia_determinante_id: evidencias[0]?.evidencia_id ?? null,
    evidencias: [...evidencias],
    agregacion: { metodo: 'minimo_con_consenso', promedio: score, divergencia: 0, revision_sugerida: false, evidencia_determinante_id: evidencias[0]?.evidencia_id ?? null },
    vetos: [],
    omitidas: [],
    senales_evaluadas: evidencias.flatMap((e) => e.senales).filter((s) => s.estado_evaluacion === 'evaluada').length,
    senales_catalogo: 17,
  };
}

/** Fixture con la forma real del expediente QTP-2026-001411 (HALLAZGO 3): shadow sin valor y timeout. */
const TIMEOUT_QTP = senal({
  clave: 'moire_fft',
  estado_evaluacion: 'shadow',
  detalle: { estado_detector: 'no_evaluable', causa: 'timeout', modo: 'shadow', vistas_validas: 0, duracion_ms: 0.008 },
});

describe('leerObservacionRecaptura — tabla de estados', () => {
  it('sin señal devuelve el texto neutro, sin estado fabricado', () => {
    for (const entrada of [null, undefined]) {
      const vista = leerObservacionRecaptura(entrada);
      expect(vista.estado).toBe('sin_registro');
      expect(vista.texto).toBe(TEXTO_NEUTRO_SIN_REGISTRO);
      expect(vista.categorias).toEqual([]);
      expect(vista.aclaracion).toBe(ACLARACION_NO_PESA);
    }
  });

  it('QTP-2026-001411: shadow con detalle timeout no_evaluable dice la causa en lenguaje claro', () => {
    const vista = leerObservacionRecaptura(TIMEOUT_QTP);
    expect(vista.estado).toBe('no_evaluable');
    expect(vista.texto).toBe('No se pudo evaluar: no alcanzó el tiempo disponible.');
    expect(vista.aclaracion).toBe(ACLARACION_NO_PESA);
    expect(vista.categorias).toEqual([]);
  });

  it('evaluada con categorías lista las categorías en es-CO', () => {
    const vista = leerObservacionRecaptura(
      senal({ clave: 'moire_fft', estado_evaluacion: 'shadow', detalle: { estado_detector: 'evaluada', categorias: ['moire', 'reflejos'], modo: 'shadow' } }),
    );
    expect(vista.estado).toBe('evaluada');
    expect(vista.categorias).toEqual(['muaré', 'reflejos']);
    expect(vista.texto).toBe('Se evaluó: indicios compatibles con fotografía de pantalla (muaré, reflejos).');
  });

  it('evaluada sin categorías no afirma autenticidad ni la presenta como resultado favorable', () => {
    const vista = leerObservacionRecaptura(
      senal({ clave: 'moire_fft', estado_evaluacion: 'shadow', detalle: { estado_detector: 'evaluada', categorias: [], modo: 'shadow' } }),
    );
    expect(vista.estado).toBe('evaluada');
    expect(vista.categorias).toEqual([]);
    expect(vista.texto).toBe('Se evaluó sin indicios compatibles con fotografía de pantalla. Esto no confirma autenticidad ni es un resultado favorable.');
    expect(vista.texto.toLowerCase()).not.toContain('auténtica ');
  });

  it('omitida por configuración o señal inactiva se declara desactivada', () => {
    for (const motivo of ['desactivada_por_configuracion', 'senal_inactiva'] as const) {
      const vista = leerObservacionRecaptura(senal({ clave: 'moire_fft', estado_evaluacion: 'omitida', motivo_omision: motivo }));
      expect(vista.estado).toBe('desactivada');
      expect(vista.texto).toBe('Desactivada: no se ejecuta por configuración en este análisis.');
    }
  });

  it('omitida por otro motivo es falta de resultado con la causa humanizada', () => {
    const vista = leerObservacionRecaptura(senal({ clave: 'moire_fft', estado_evaluacion: 'omitida', motivo_omision: 'recurso_no_accesible' }));
    expect(vista.estado).toBe('no_evaluable');
    expect(vista.texto).toBe('No se pudo evaluar: recurso no accesible.');
  });

  it('fallida se declara como fallo (ignora el detalle)', () => {
    const vista = leerObservacionRecaptura(senal({ clave: 'moire_fft', estado_evaluacion: 'fallida', motivo_omision: 'error_modelo', detalle: { estado_detector: 'evaluada', modo: 'shadow' } }));
    expect(vista.estado).toBe('fallo');
    expect(vista.texto).toBe('Falló: se intentó y terminó con error.');
  });

  it('abstención se declara sin resultado concluyente', () => {
    const vista = leerObservacionRecaptura(senal({ clave: 'moire_fft', estado_evaluacion: 'shadow', detalle: { estado_detector: 'abstencion', modo: 'shadow' } }));
    expect(vista.estado).toBe('abstencion');
    expect(vista.texto).toBe('Se abstuvo: el chequeo corrió sin un resultado concluyente.');
  });

  it('detalle.estado_detector desactivada se declara desactivada', () => {
    const vista = leerObservacionRecaptura(senal({ clave: 'moire_fft', estado_evaluacion: 'shadow', detalle: { estado_detector: 'desactivada', modo: 'desactivado' } }));
    expect(vista.estado).toBe('desactivada');
  });

  it('filas legacy: shadow sin detalle nunca se fabrica como evaluada', () => {
    const vista = leerObservacionRecaptura(senal({ clave: 'recaptura_moire', estado_evaluacion: 'shadow' }));
    expect(vista.estado).toBe('no_evaluable');
    expect(vista.texto).toBe('No se pudo evaluar: sin causa registrada.');
  });

  it('filas legacy: evaluada sin detalle es evaluada sin categorías', () => {
    const vista = leerObservacionRecaptura(senal({ clave: 'recaptura_moire', estado_evaluacion: 'evaluada', puntaje: 80 }));
    expect(vista.estado).toBe('evaluada');
    expect(vista.categorias).toEqual([]);
  });

  it('causa nula o vacía se humaniza como «sin causa registrada»', () => {
    expect(causaLegible(null)).toBe('sin causa registrada');
    expect(causaLegible('   ')).toBe('sin causa registrada');
    expect(causaLegible('timeout')).toBe('no alcanzó el tiempo disponible');
  });

  it('todos los estados llevan la aclaración de no-ponderación y ningún numérico', () => {
    const vistas = [
      leerObservacionRecaptura(null),
      leerObservacionRecaptura(TIMEOUT_QTP),
      leerObservacionRecaptura(senal({ clave: 'moire_fft', detalle: { estado_detector: 'evaluada', categorias: ['moire', 'cuadricula_pixeles'], modo: 'shadow' } })),
      leerObservacionRecaptura(senal({ clave: 'moire_fft', detalle: { estado_detector: 'evaluada', categorias: [] } })),
      leerObservacionRecaptura(senal({ clave: 'moire_fft', estado_evaluacion: 'omitida', motivo_omision: 'senal_inactiva' })),
      leerObservacionRecaptura(senal({ clave: 'moire_fft', estado_evaluacion: 'fallida' })),
      leerObservacionRecaptura(senal({ clave: 'moire_fft', detalle: { estado_detector: 'abstencion' } })),
    ];
    for (const vista of vistas) {
      expect(vista.aclaracion).toBe(ACLARACION_NO_PESA);
      expect(`${vista.texto} ${vista.aclaracion}`).not.toMatch(/\b0[.,]\d/);
      expect(vista.texto.toLowerCase()).not.toContain('probabilidad');
      expect(vista.texto.toLowerCase()).not.toContain('umbral');
    }
  });
});

describe('senalRecapturaDe — familia por encima de la clave', () => {
  it('prefiere moire_fft cuando hay varias señales de la familia', () => {
    const otra = senal({ clave: 'recaptura_moire', estado_evaluacion: 'shadow' });
    expect(senalRecapturaDe([otra, TIMEOUT_QTP], [])?.clave).toBe('moire_fft');
    expect(senalRecapturaDe([otra], [])?.clave).toBe('recaptura_moire');
  });

  it('usa la omitida conocida cuando no hay señal de la familia', () => {
    const senalResuelta = senalRecapturaDe([], [{ clave: 'recaptura_moire', motivo: 'desactivada_por_configuracion' }]);
    expect(senalResuelta?.estado_evaluacion).toBe('omitida');
    expect(leerObservacionRecaptura(senalResuelta).estado).toBe('desactivada');
  });

  it('devuelve null sin señal ni omitida de recaptura', () => {
    expect(senalRecapturaDe([senal({ clave: 'otra', familia: 'metadatos', estado_evaluacion: 'evaluada' })], [{ clave: 'otra', motivo: 'no_aplica' }])).toBeNull();
  });
});

describe('observacionesPorEvidencia y lineasRecapturaParaTraza', () => {
  it('una observación por evidencia, con la misma fuente que el detalle', () => {
    const card = tarjeta([
      evidencia(1, [senal({ clave: 'moire_fft', detalle: { estado_detector: 'evaluada', categorias: ['moire'], modo: 'shadow' } })]),
      evidencia(2, [TIMEOUT_QTP]),
    ]);
    const observaciones = observacionesPorEvidencia(card);
    expect(observaciones.map((o) => o.orden)).toEqual([1, 2]);
    expect(observaciones[0]?.observacion.estado).toBe('evaluada');
    expect(observaciones[1]?.observacion.texto).toBe('No se pudo evaluar: no alcanzó el tiempo disponible.');
  });

  it('sin card emite una línea neutra por foto sin fabricar estado', () => {
    const lineas = lineasRecapturaParaTraza(null, [1, 2]);
    expect(lineas).toHaveLength(2);
    expect(lineas.map((l) => l.orden)).toEqual([1, 2]);
    for (const linea of lineas) {
      expect(linea.tono).toBe('sin_registro');
      expect(linea.linea).toContain(TEXTO_NEUTRO_SIN_REGISTRO);
      expect(linea.linea).toContain(ACLARACION_NO_PESA);
    }
  });

  it('con card, cada línea corresponde a su foto y una foto sin registro queda neutra', () => {
    const card = tarjeta([evidencia(1, [TIMEOUT_QTP])]);
    const lineas = lineasRecapturaParaTraza(card, [1, 2]);
    expect(lineas[0]?.linea).toBe(`Evidencia 1: No se pudo evaluar: no alcanzó el tiempo disponible. ${ACLARACION_NO_PESA}`);
    expect(lineas[1]?.tono).toBe('sin_registro');
  });

  it('la tabla de categorías aprobadas cubre las cuatro del contrato', () => {
    expect(CATEGORIA_LEGIBLE['moire']).toBe('muaré');
    expect(CATEGORIA_LEGIBLE['cuadricula_pixeles']).toBe('cuadrícula de píxeles');
    expect(CATEGORIA_LEGIBLE['bandas_refresco']).toBe('bandas de refresco');
    expect(CATEGORIA_LEGIBLE['reflejos']).toBe('reflejos');
  });
});

describe('freno de recaptura confirmada', () => {
  /** Fixture QTP-2026-001430: shadow evaluada, confianza 0.96, categoría compatible, origen real. */
  const confirmada = () =>
    senal({
      clave: 'moire_fft',
      confianza: 0.96,
      detalle: { estado_detector: 'evaluada', categorias: ['moire'], origen_dato: 'real', modo: 'shadow' },
    });

  it('la foto confirmada usa la aclaración de freno', () => {
    const vista = leerObservacionRecaptura(confirmada());
    expect(vista.estado).toBe('evaluada');
    expect(vista.texto).toBe('Se evaluó: indicios compatibles con fotografía de pantalla (muaré).');
    expect(vista.aclaracion).toBe(ACLARACION_FRENO);
  });

  it('la foto no confirmada conserva la aclaración de no-ponderación', () => {
    const noConfirmadas = [
      senal({ clave: 'moire_fft', confianza: 0.5, detalle: { estado_detector: 'evaluada', categorias: ['moire'], origen_dato: 'real' } }),
      senal({ clave: 'moire_fft', confianza: 0.96, detalle: { estado_detector: 'evaluada', categorias: [], origen_dato: 'real' } }),
      senal({ clave: 'moire_fft', confianza: 0.96, detalle: { estado_detector: 'evaluada', categorias: ['moire'], origen_dato: 'simulado' } }),
      senal({ clave: 'moire_fft', confianza: 0.96, detalle: { estado_detector: 'evaluada', categorias: ['otra'], origen_dato: 'real' } as unknown as NonNullable<Senal['detalle']> }),
      TIMEOUT_QTP,
    ];
    for (const s of noConfirmadas) {
      expect(leerObservacionRecaptura(s).aclaracion).toBe(ACLARACION_NO_PESA);
    }
  });

  it('fotoRecapturaConfirmada espeja la conjunción D1–D4', () => {
    expect(fotoRecapturaConfirmada(confirmada())).toBe(true);
    expect(fotoRecapturaConfirmada(null)).toBe(false);
    expect(fotoRecapturaConfirmada(senal({ clave: 'moire_fft', confianza: 0.96, detalle: { estado_detector: 'no_evaluable', categorias: ['moire'] } }))).toBe(false);
    expect(fotoRecapturaConfirmada(senal({ clave: 'moire_fft', estado_evaluacion: 'omitida', confianza: 0.96, detalle: { estado_detector: 'evaluada', categorias: ['moire'] } }))).toBe(false);
    expect(fotoRecapturaConfirmada(senal({ clave: 'otra', familia: 'metadatos', estado_evaluacion: 'evaluada', confianza: 1, detalle: { estado_detector: 'evaluada', categorias: ['moire'] } }))).toBe(false);
  });

  it('hayFrenoRecaptura mira todas las evidencias del card', () => {
    expect(hayFrenoRecaptura(tarjeta([evidencia(1, [confirmada()])]))).toBe(true);
    expect(hayFrenoRecaptura(tarjeta([evidencia(1, [TIMEOUT_QTP]), evidencia(2, [confirmada()])]))).toBe(true);
    const sinFreno = tarjeta([
      evidencia(1, [senal({ clave: 'moire_fft', confianza: 0.5, detalle: { estado_detector: 'evaluada', categorias: ['moire'] } })]),
    ]);
    expect(hayFrenoRecaptura(sinFreno)).toBe(false);
  });

  it('la misma foto confirmada produce la misma línea en detalle y traza', () => {
    const card = tarjeta([evidencia(1, [confirmada()])]);
    const observacion = observacionesPorEvidencia(card)[0]?.observacion;
    const linea = lineasRecapturaParaTraza(card, [1])[0];
    expect(linea?.linea).toBe(`Evidencia 1: ${observacion?.texto} ${ACLARACION_FRENO}`);
    expect(linea?.linea).toContain('indicios compatibles con fotografía de pantalla (muaré)');
  });

  it('la aclaración de freno no interpola numéricos, umbrales ni confianzas', () => {
    const vista = leerObservacionRecaptura(confirmada());
    expect(vista.aclaracion).toBe(ACLARACION_FRENO);
    expect(`${vista.texto} ${vista.aclaracion}`).not.toMatch(/\b0[.,]\d/);
    expect(vista.aclaracion.toLowerCase()).not.toContain('umbral');
    expect(vista.aclaracion.toLowerCase()).not.toContain('confianza');
    expect(vista.aclaracion.toLowerCase()).not.toContain('probabilidad');
  });
});

// Misma tabla de 10 casos que `test_recaptura_freno.MATRIZ_CRUZADA` (D16).
// Divergencia esperada entre py y ts: cero.
describe('matriz cruzada py/ts (D16)', () => {
  const casos: readonly (readonly [string, Senal, boolean])[] = [
    ['confirma', senal({ clave: 'moire_fft', confianza: 0.96, detalle: { estado_detector: 'evaluada', categorias: ['moire'], origen_dato: 'real' } }), true],
    ['confianza_baja', senal({ clave: 'moire_fft', confianza: 0.89, detalle: { estado_detector: 'evaluada', categorias: ['moire'], origen_dato: 'real' } }), false],
    ['sin_categorias', senal({ clave: 'moire_fft', confianza: 0.96, detalle: { estado_detector: 'evaluada', categorias: [], origen_dato: 'real' } }), false],
    ['origen_simulado', senal({ clave: 'moire_fft', confianza: 0.96, detalle: { estado_detector: 'evaluada', categorias: ['moire'], origen_dato: 'simulado' } }), false],
    ['no_evaluable_timeout', senal({ clave: 'moire_fft', confianza: 0.96, detalle: { estado_detector: 'no_evaluable', causa: 'timeout', categorias: [] } }), false],
    ['abstencion', senal({ clave: 'moire_fft', confianza: 0.96, detalle: { estado_detector: 'abstencion', categorias: [] } }), false],
    ['omitida', senal({ clave: 'moire_fft', estado_evaluacion: 'omitida', confianza: 0.96, detalle: { estado_detector: 'evaluada', categorias: ['moire'] } }), false],
    ['fallida', senal({ clave: 'moire_fft', estado_evaluacion: 'fallida', confianza: 0.96, detalle: { estado_detector: 'evaluada', categorias: ['moire'] } }), false],
    ['confianza_ausente', senal({ clave: 'moire_fft', confianza: null, detalle: { estado_detector: 'evaluada', categorias: ['moire'] } }), false],
    ['categoria_rara', senal({ clave: 'moire_fft', confianza: 0.96, detalle: { estado_detector: 'evaluada', categorias: ['otra'], origen_dato: 'real' } as unknown as NonNullable<Senal['detalle']> }), false],
  ];

  it('la tabla tiene 10 casos', () => {
    expect(casos).toHaveLength(10);
  });

  it.each(casos)('%s coincide con la tabla py', (_id, s, esperado) => {
    expect(hayFrenoRecaptura(tarjeta([evidencia(1, [s])]))).toBe(esperado);
  });
});

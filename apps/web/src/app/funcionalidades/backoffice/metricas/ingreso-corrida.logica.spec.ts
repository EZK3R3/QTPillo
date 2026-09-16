import corridaInvalida from '@contratos/examples/evaluacion_corrida.v1.invalido.json';
import corridaValida from '@contratos/examples/evaluacion_corrida.v1.valido.json';
import type { EvaluacionCorridaV1 } from '@contratos/generated/ts/evaluacion_corrida.v1';

import {
  MOTIVO_RETIRO_MAXIMO,
  TAMANO_MAXIMO_CORRIDA,
  TOLERANCIA_COHERENCIA,
  difiere,
  familiasConDatos,
  leerArchivoCorrida,
  resumenCorrida,
  validarCorrida,
  validarMotivoRetiro,
  verificarCoherencia,
} from './ingreso-corrida.logica';

/**
 * E2 — ingreso de corridas: el archivo se valida en el navegador contra `evaluacion_corrida.v1` y la
 * coherencia aritmética que la base recalcula (espejo de `incoherencias_evaluacion` en
 * packages/contracts/backoffice_contracts.py). El ejemplo válido de los contratos pasa; cada regla de
 * coherencia tiene su caso. Datos sintéticos.
 */

const VALIDA = corridaValida.value as EvaluacionCorridaV1;

/** Copia profunda de la corrida válida para alterar un campo sin tocar el ejemplo. */
function corrida(alterar: (c: EvaluacionCorridaV1) => void): EvaluacionCorridaV1 {
  const copia = JSON.parse(JSON.stringify(VALIDA)) as EvaluacionCorridaV1;
  alterar(copia);
  return copia;
}

describe('leerArchivoCorrida', () => {
  it('acepta un objeto JSON dentro del tamaño', () => {
    const texto = JSON.stringify(VALIDA);
    expect(leerArchivoCorrida(texto, texto.length)).toEqual({ ok: true, valor: VALIDA });
  });

  it('rechaza archivos grandes, JSON inválido, listas y valores sueltos con MET-ARCHIVO', () => {
    const grande = leerArchivoCorrida('{}', TAMANO_MAXIMO_CORRIDA + 1);
    expect(grande.ok).toBe(false);
    if (!grande.ok) expect(grande.error).toMatchObject({ codigo: 'MET-ARCHIVO', mensaje: expect.stringMatching(/KiB/) });
    for (const texto of ['{ "version": ', '[1, 2]', '"texto"', 'null', '42']) {
      const lectura = leerArchivoCorrida(texto, texto.length);
      expect(lectura.ok, texto).toBe(false);
      if (!lectura.ok) expect(lectura.error.codigo).toBe('MET-ARCHIVO');
    }
  });
});

describe('difiere', () => {
  it('null solo coincide con null; los números se comparan con la tolerancia de la base', () => {
    expect(difiere(null, null)).toBe(false);
    expect(difiere(null, 0.5)).toBe(true);
    expect(difiere(0.5, null)).toBe(true);
    expect(difiere(0.8, 0.8 + TOLERANCIA_COHERENCIA)).toBe(false);
    expect(difiere(0.8, 0.8 + TOLERANCIA_COHERENCIA * 3)).toBe(true);
  });
});

describe('verificarCoherencia', () => {
  it('el ejemplo válido de packages/contracts es coherente', () => {
    expect(verificarCoherencia(VALIDA)).toEqual([]);
  });

  it('detecta categoría, código y etapa repetidos en su ruta', () => {
    const errores = verificarCoherencia(
      corrida((c) => {
        c.resultados.fraude.push({ ...c.resultados.fraude[1] });
        c.resultados.clasificacion.push({ ...c.resultados.clasificacion[0] });
        c.resultados.latencias.push({ ...c.resultados.latencias[2] });
      }),
    );
    expect(errores).toEqual(
      expect.arrayContaining([
        { ruta: '/resultados/fraude/1/categoria', mensaje: 'categoría repetida: recaptura' },
        { ruta: '/resultados/clasificacion/0/codigo', mensaje: 'código repetido: C.02' },
        { ruta: '/resultados/latencias/2/etapa', mensaje: 'etapa repetida: total' },
      ]),
    );
  });

  it('precisión, recall y F1 deben salir de vp, fp y fn; null exactamente cuando el denominador es 0', () => {
    const errores = verificarCoherencia(
      corrida((c) => {
        c.resultados.fraude[0].precision = 0.5;
        c.resultados.fraude[0].recall = null;
        c.resultados.fraude[3].precision = 0; // vp + fp = 0 → debe ser null
      }),
    );
    expect(errores.map((e) => e.ruta)).toEqual(['/resultados/fraude/0/precision', '/resultados/fraude/0/recall', '/resultados/fraude/3/precision']);
    expect(errores[0].mensaje).toBe('precision no sale de vp, fp y fn');
  });

  it('accuracy y exactitud salen de aciertos/muestras y los aciertos no superan las muestras', () => {
    const errores = verificarCoherencia(
      corrida((c) => {
        c.resultados.clasificacion[0].aciertos = 25; // muestras 20
        c.resultados.ocr = { muestras: 30, aciertos: 24, exactitud: 0.5 };
      }),
    );
    expect(errores).toEqual([
      { ruta: '/resultados/clasificacion/0/aciertos', mensaje: 'el conteo supera su total' },
      { ruta: '/resultados/clasificacion/0/accuracy', mensaje: 'la tasa no sale de sus conteos' },
      { ruta: '/resultados/ocr/exactitud', mensaje: 'la tasa no sale de sus conteos' },
    ]);
  });

  it('p50 no puede superar a p95', () => {
    const errores = verificarCoherencia(corrida((c) => (c.resultados.latencias[1].p50_ms = 3000)));
    expect(errores).toEqual([{ ruta: '/resultados/latencias/1/p50_ms', mensaje: 'p50_ms es mayor que p95_ms' }]);
  });

  it('integridad: íntegros y rupturas no superan los reportes y la tasa sale de sus conteos', () => {
    const errores = verificarCoherencia(corrida((c) => (c.resultados.integridad = { reportes: 10, integros: 11, rupturas: 12, tasa_integridad: 1 })));
    expect(errores.map((e) => e.ruta)).toEqual(['/resultados/integridad/integros', '/resultados/integridad/tasa_integridad', '/resultados/integridad/rupturas']);
  });

  it('guardrails: detección y desviación desde sus conteos; cobertura: tasa_real = reales / (reales + simuladas)', () => {
    const errores = verificarCoherencia(
      corrida((c) => {
        c.resultados.guardrails = { muestras: 20, detectadas: 19, desviadas: 21, tasa_deteccion: 0.9, tasa_desviacion: 0.05 };
        c.resultados.cobertura = { corridas_reales: 5, corridas_simuladas: 5, tasa_real: 0.4 };
      }),
    );
    expect(errores.map((e) => e.ruta)).toEqual([
      '/resultados/guardrails/tasa_deteccion',
      '/resultados/guardrails/desviadas',
      '/resultados/guardrails/tasa_desviacion',
      '/resultados/cobertura/tasa_real',
    ]);
  });

  it('las familias opcionales en null no se comprueban y una cobertura sin corridas exige tasa null', () => {
    const sinOpcionales = corrida((c) => {
      c.resultados.ocr = null;
      c.resultados.integridad = null;
      c.resultados.guardrails = null;
      c.resultados.cobertura = null;
    });
    expect(verificarCoherencia(sinOpcionales)).toEqual([]);
    expect(verificarCoherencia(corrida((c) => (c.resultados.cobertura = { corridas_reales: 0, corridas_simuladas: 0, tasa_real: null })))).toEqual([]);
    expect(verificarCoherencia(corrida((c) => (c.resultados.cobertura = { corridas_reales: 0, corridas_simuladas: 0, tasa_real: 0 })))).toHaveLength(1);
  });
});

describe('validarCorrida', () => {
  it('acepta el ejemplo válido y devuelve la corrida tipada', async () => {
    const resultado = await validarCorrida(VALIDA);
    expect(resultado.valido).toBe(true);
    expect(resultado.errores).toEqual([]);
    expect(resultado.corrida?.origen_dato).toBe('simulado');
  });

  it('con errores de esquema no evalúa la coherencia y no devuelve corrida', async () => {
    const resultado = await validarCorrida(corridaInvalida.value);
    expect(resultado.valido).toBe(false);
    expect(resultado.corrida).toBeNull();
    expect(resultado.errores.map((e) => e.ruta)).toEqual(expect.arrayContaining(['/version', '/origen_dato', '/reporte_id']));
  });

  it('con esquema válido pero cifras incoherentes devuelve los errores de coherencia', async () => {
    const resultado = await validarCorrida(corrida((c) => (c.resultados.fraude[1].f1 = 0.1)));
    expect(resultado.valido).toBe(false);
    expect(resultado.errores).toEqual([{ ruta: '/resultados/fraude/1/f1', mensaje: 'f1 no sale de vp, fp y fn' }]);
  });
});

describe('resumen y motivo', () => {
  it('familiasConDatos y resumenCorrida solo citan procedencia y conteos', () => {
    expect(familiasConDatos(VALIDA)).toEqual(['fraude (5)', 'clasificación (3)', 'OCR', 'latencias (3)', 'integridad', 'guardrails', 'cobertura']);
    const vacia = corrida((c) => {
      c.resultados = { fraude: [], clasificacion: [], ocr: null, latencias: [], integridad: null, guardrails: null, cobertura: null };
    });
    expect(familiasConDatos(vacia)).toEqual([]);

    const resumen = resumenCorrida(VALIDA);
    expect(resumen.map((f) => f.etiqueta)).toEqual([
      'Origen de los datos',
      'Ejecutada',
      'Dataset',
      'Hash del dataset',
      'Perfil de ejecución',
      'Versión del prompt',
      'Herramienta',
      'Estado',
      'Resultados',
    ]);
    expect(resumen[0].valor).toBe('Simulado');
    expect(resumen[2].valor).toBe('ds-2026-09-v1 · Prueba (test) · semilla 42');
    expect(resumen[6].valor).toBe('pixelguard-benchmark 0.1.0 (07a5d39)');
    expect(resumen[7].valor).toBe('completo · MVP (no calibrada)');
    expect(resumen[8].valor).toContain('fraude (5)');

    const sinExtras = resumenCorrida(
      corrida((c) => {
        c.prompt_version = null;
        c.herramienta.commit = null;
        c.dataset.semilla = null;
        c.mvp = false;
        c.resultados = { fraude: [], clasificacion: [], ocr: null, latencias: [], integridad: null, guardrails: null, cobertura: null };
      }),
    );
    expect(sinExtras[2].valor).toBe('ds-2026-09-v1 · Prueba (test)');
    expect(sinExtras[5].valor).toBe('Sin VLM');
    expect(sinExtras[6].valor).toBe('pixelguard-benchmark 0.1.0');
    expect(sinExtras[7].valor).toBe('completo');
    expect(sinExtras[8].valor).toBe('sin resultados');
  });

  it('el motivo de retiro es obligatorio y de hasta 200 caracteres', () => {
    expect(validarMotivoRetiro('')).toMatch(/motivo/);
    expect(validarMotivoRetiro('   ')).toMatch(/motivo/);
    expect(validarMotivoRetiro('Corrida registrada con el dataset equivocado.')).toBeNull();
    expect(validarMotivoRetiro('x'.repeat(MOTIVO_RETIRO_MAXIMO))).toBeNull();
    expect(validarMotivoRetiro('x'.repeat(MOTIVO_RETIRO_MAXIMO + 1))).toMatch(/200/);
  });
});

import type { ScoreCardV3, Senal } from '@contratos/generated/ts/score_card.v3';
import esquema from '@contratos/schemas/score_card.v3.json';

import { scoreCardSintetica } from './score-card.fixtures';
import {
  COMPROBACION_SIN_NOMBRE,
  ETIQUETA_MOTIVO_OMISION,
  NOMBRE_COMPROBACION,
  TOLERANCIA_SCORE_BRUTO,
  type EvidenciaScore,
  bandaDeScore,
  esScoreCardV3,
  evidenciaDeterminante,
  frasePrincipal,
  nombreComprobacion,
  ordenarPorPenalizacion,
  presentarBanda,
  presentarDecisionUmbral,
  resolverOmitidasEvidencia,
  resolverOmitidasGlobal,
  resumirFamilias,
  variableFamilia,
  verificarAritmetica,
} from './score-card.logica';

// ── Validador mínimo de JSON Schema (subconjunto usado por score_card.v3) ──────────────────
type Esquema = Record<string, unknown>;

function resolver(nodo: Esquema, raiz: Esquema): Esquema {
  const ref = nodo['$ref'];
  if (typeof ref === 'string' && ref.startsWith('#/$defs/')) {
    return resolver((raiz['$defs'] as Record<string, Esquema>)[ref.slice(8)] as Esquema, raiz);
  }
  return nodo;
}

function tipoDe(valor: unknown): string {
  if (valor === null) return 'null';
  if (Array.isArray(valor)) return 'array';
  if (typeof valor === 'number') return Number.isInteger(valor) ? 'integer' : 'number';
  return typeof valor;
}

function validar(valor: unknown, nodoCrudo: Esquema, raiz: Esquema, ruta = '$'): string[] {
  const nodo = resolver(nodoCrudo, raiz);
  const errores: string[] = [];
  if (Array.isArray(nodo['oneOf'])) {
    const ok = (nodo['oneOf'] as Esquema[]).filter((alt) => validar(valor, alt, raiz, ruta).length === 0);
    return ok.length === 1 ? [] : [`${ruta}: oneOf coincide ${ok.length} veces`];
  }
  if (nodo['const'] !== undefined && valor !== nodo['const']) errores.push(`${ruta}: const`);
  if (Array.isArray(nodo['enum']) && !(nodo['enum'] as unknown[]).includes(valor)) errores.push(`${ruta}: enum`);
  const tipo = nodo['type'];
  if (tipo !== undefined) {
    const tipos = Array.isArray(tipo) ? (tipo as string[]) : [tipo as string];
    const real = tipoDe(valor);
    if (!tipos.includes(real) && !(real === 'integer' && tipos.includes('number'))) errores.push(`${ruta}: tipo ${real}`);
  }
  if (typeof valor === 'number') {
    if (typeof nodo['minimum'] === 'number' && valor < nodo['minimum']) errores.push(`${ruta}: minimum`);
    if (typeof nodo['maximum'] === 'number' && valor > nodo['maximum']) errores.push(`${ruta}: maximum`);
  }
  if (typeof valor === 'string' && typeof nodo['pattern'] === 'string' && !new RegExp(nodo['pattern']).test(valor)) {
    errores.push(`${ruta}: pattern`);
  }
  if (Array.isArray(valor) && nodo['items']) {
    valor.forEach((v, i) => errores.push(...validar(v, nodo['items'] as Esquema, raiz, `${ruta}[${i}]`)));
  }
  if (tipoDe(valor) === 'object') {
    const objeto = valor as Record<string, unknown>;
    const propiedades = (nodo['properties'] ?? {}) as Record<string, Esquema>;
    for (const requerida of (nodo['required'] ?? []) as string[]) {
      if (!(requerida in objeto)) errores.push(`${ruta}.${requerida}: requerida`);
    }
    for (const [clave, v] of Object.entries(objeto)) {
      if (propiedades[clave]) errores.push(...validar(v, propiedades[clave], raiz, `${ruta}.${clave}`));
      else if (nodo['additionalProperties'] === false) errores.push(`${ruta}.${clave}: no permitida`);
    }
  }
  return errores;
}

// ── Fixtures sintéticos ────────────────────────────────────────────────────────────────────
const EV1 = '11111111-1111-4111-8111-111111111111';
const EV2 = '22222222-2222-4222-8222-222222222222';

function senal(parcial: Partial<Senal> & Pick<Senal, 'clave' | 'familia'>): Senal {
  return {
    estado_evaluacion: 'evaluada',
    motivo_omision: null,
    valor: 0.5,
    valor_bool: null,
    puntaje: 50,
    confianza: 0.9,
    peso_nominal: 0.1,
    peso: 0.1,
    contribucion: 5,
    penalizacion: 5,
    umbral_aplicado: 0.65,
    modelo_id: null,
    explicacion: 'Explicación sintética de la señal.',
    evidencia_salida_id: null,
    ...parcial,
  };
}

function fixture(): ScoreCardV3 {
  return {
    version: 3,
    score: 52.4,
    score_bruto: 52.4,
    decision_umbral: 'revisar',
    umbral_bajo: 40,
    umbral_alto: 70,
    perfil_id: '33333333-3333-4333-8333-333333333333',
    perfil_clave: 'perfil-2026-09-v1',
    calibrado: false,
    probabilidad_plagio: 0.1,
    probabilidad_fraude: null,
    revision_sugerida: false,
    evidencia_determinante_id: EV1,
    evidencias: [
      {
        evidencia_id: EV1,
        orden: 1,
        score: 52.4,
        score_bruto: 52.4,
        decision_umbral: 'revisar',
        probabilidad_plagio: 0.1,
        senales_evaluadas: 3,
        confianza_media: 0.85,
        senales: [
          senal({ clave: 'ia_generada_prob', familia: 'ia_generada', puntaje: 19, peso: 0.5, contribucion: 9.5, penalizacion: 40.5, explicacion: 'La probabilidad de imagen generada por IA es alta (0,81 sobre un umbral de 0,65).' }),
          senal({ clave: 'recaptura_moire', familia: 'recaptura', puntaje: 96, peso: 0.3, contribucion: 28.8, penalizacion: 1.2 }),
          senal({ clave: 'duplicado_phash', familia: 'duplicado', puntaje: 70.5, peso: 0.2, contribucion: 14.1, penalizacion: 5.9 }),
          senal({ clave: 'splicing_trufor', familia: 'splicing', estado_evaluacion: 'omitida', motivo_omision: 'sin_sospecha_previa', valor: null, puntaje: null, confianza: null, peso: 0, contribucion: 0, penalizacion: 0 }),
        ],
        vetos: [],
        omitidas: [{ clave: 'splicing_trufor', motivo: 'sin_sospecha_previa' }],
      },
      {
        evidencia_id: EV2,
        orden: 2,
        score: 60,
        score_bruto: 60,
        decision_umbral: 'revisar',
        probabilidad_plagio: null,
        senales_evaluadas: 2,
        confianza_media: null,
        senales: [
          senal({ clave: 'ia_generada_prob', familia: 'ia_generada', puntaje: 40, peso: 0.5, contribucion: 20, penalizacion: 30, confianza: null }),
          senal({ clave: 'recaptura_moire', familia: 'recaptura', puntaje: 80, peso: 0.5, contribucion: 40, penalizacion: 10, confianza: null }),
        ],
        vetos: [],
        omitidas: [],
      },
    ],
    agregacion: { metodo: 'minimo_con_consenso', promedio: 56.2, divergencia: 3.8, revision_sugerida: false, evidencia_determinante_id: EV1 },
    vetos: [],
    omitidas: [{ clave: 'splicing_trufor', motivo: 'sin_sospecha_previa' }],
    senales_evaluadas: 5,
    senales_catalogo: 17,
  };
}

function conBruto(card: ScoreCardV3, indice: number, bruto: number): ScoreCardV3 {
  const evidencias = card.evidencias.map((e, i) => (i === indice ? { ...e, score_bruto: bruto, score: bruto } : e));
  const minimo = Math.min(...evidencias.map((e) => e.score_bruto));
  return { ...card, evidencias, score_bruto: minimo, score: minimo };
}

describe('fixtures contra score_card.v3.json', () => {
  it('el fixture sintético cumple el esquema del contrato', () => {
    expect(validar(fixture(), esquema as Esquema, esquema as Esquema)).toEqual([]);
  });

  it('el validador del test detecta una clave fuera del contrato', () => {
    const invalido = { ...fixture(), placa: 'ABC123' };
    expect(validar(invalido, esquema as Esquema, esquema as Esquema)).toContain('$.placa: no permitida');
  });

  it('la tarjeta sintética de los e2e (score-card.fixtures.ts) cumple el esquema, cuadra y agrega por el mínimo', () => {
    const ids = ['0e2e0000-0000-4000-8000-000000000101', '0e2e0000-0000-4000-8000-000000000102'];
    const card = scoreCardSintetica(ids, [80, 74]);
    expect(validar(card, esquema as Esquema, esquema as Esquema)).toEqual([]);
    expect(esScoreCardV3(card)).toBe(true);
    const aritmetica = verificarAritmetica(card);
    expect(aritmetica.evidencias.every((e) => e.cuadra)).toBe(true);
    expect(aritmetica.agregado.cuadra).toBe(true);
    expect(aritmetica.cuadra).toBe(true);
    expect(card.score).toBe(74);
    expect(evidenciaDeterminante(card)?.evidencia_id).toBe(ids[1]);
  });
});

describe('verificarAritmetica (tolerancia del trigger scores_evidencia_coherente)', () => {
  it('cuadra cuando Σ contribución de las evaluadas = score bruto y el reporte es el mínimo', () => {
    const r = verificarAritmetica(fixture());
    expect(r.cuadra).toBe(true);
    expect(r.evidencias.map((e) => e.suma)).toEqual([52.4, 60]);
    expect(r.agregado.cuadra).toBe(true);
  });

  it('las omitidas no suman aunque traigan contribución distinta de cero por error', () => {
    const card = fixture();
    const ev = card.evidencias[1];
    if (!ev) throw new Error('fixture');
    ev.senales.push(senal({ clave: 'captura_en_vivo', familia: 'captura', estado_evaluacion: 'fallida', motivo_omision: 'error_modelo', contribucion: 99, peso: 0 }));
    expect(verificarAritmetica(card).evidencias[1]?.suma).toBe(60);
  });

  it('no cuadra cuando la suma difiere del bruto', () => {
    const r = verificarAritmetica(conBruto(fixture(), 1, 59.4));
    expect(r.evidencias[1]?.cuadra).toBe(false);
    expect(r.evidencias[1]?.diferencia).toBe(0.6);
    expect(r.cuadra).toBe(false);
  });

  it('en el borde: diferencia exactamente igual a la tolerancia cuadra; un centésimo más, no', () => {
    expect(TOLERANCIA_SCORE_BRUTO).toBe(0.05);
    expect(verificarAritmetica(conBruto(fixture(), 1, 60.05)).evidencias[1]?.cuadra).toBe(true);
    expect(verificarAritmetica(conBruto(fixture(), 1, 59.95)).evidencias[1]?.cuadra).toBe(true);
    expect(verificarAritmetica(conBruto(fixture(), 1, 60.06)).evidencias[1]?.cuadra).toBe(false);
  });

  it('no cuadra si el score del reporte no es el mínimo por evidencia', () => {
    const r = verificarAritmetica({ ...fixture(), score: 60, score_bruto: 60 });
    expect(r.agregado.cuadra).toBe(false);
    expect(r.cuadra).toBe(false);
  });
});

describe('verificarAritmetica — freno de recaptura confirmada', () => {
  function senalRecaptura(confirmada: boolean): Senal {
    return {
      clave: 'moire_fft', familia: 'recaptura', estado_evaluacion: 'shadow', motivo_omision: null,
      valor: null, valor_bool: null, puntaje: null, confianza: confirmada ? 0.96 : 0.5,
      peso_nominal: 0, peso: 0, contribucion: 0, penalizacion: 0, umbral_aplicado: null,
      modelo_id: null, explicacion: 'Heurística FFT en observación.', evidencia_salida_id: null,
      detalle: { estado_detector: 'evaluada', categorias: ['moire'], origen_dato: 'real', modo: 'shadow' },
    };
  }

  /** Card con el reporte capado a `scoreReporte` y la evidencia determinante en 92 (bruto intacto). */
  function cardFreno(scoreReporte: number, confirmada: boolean): ScoreCardV3 {
    const ev1: EvidenciaScore = {
      evidencia_id: EV1, orden: 1, score: 92, score_bruto: 92, decision_umbral: 'aceptar',
      probabilidad_plagio: null, senales_evaluadas: 1, confianza_media: 0.96,
      senales: [
        senal({ clave: 'hash_coincide', familia: 'hash_cliente', puntaje: 92, peso: 1, contribucion: 92, penalizacion: 8, confianza: 1 }),
        senalRecaptura(confirmada),
      ],
      vetos: [], omitidas: [],
    };
    const ev2: EvidenciaScore = {
      evidencia_id: EV2, orden: 2, score: 80, score_bruto: 80, decision_umbral: 'aceptar',
      probabilidad_plagio: null, senales_evaluadas: 1, confianza_media: 0.9,
      senales: [senal({ clave: 'hash_coincide', familia: 'hash_cliente', puntaje: 80, peso: 1, contribucion: 80, penalizacion: 20, confianza: 0.9 })],
      vetos: [], omitidas: [],
    };
    return {
      ...fixture(), score: scoreReporte, score_bruto: 80, revision_sugerida: true,
      evidencia_determinante_id: EV1, evidencias: [ev1, ev2],
    };
  }

  it('el freno confirmado cuadra aunque el reporte no sea el mínimo', () => {
    const r = verificarAritmetica(cardFreno(69, true));
    expect(r.agregado.cuadra).toBe(true);
    expect(r.cuadra).toBe(true);
  });

  it('un reporte capado sin recaptura confirmada NO cuadra', () => {
    const r = verificarAritmetica(cardFreno(69, false));
    expect(r.agregado.cuadra).toBe(false);
    expect(r.cuadra).toBe(false);
  });

  it('un reporte distinto del tope de revisión con confirmada tampoco cuadra', () => {
    const r = verificarAritmetica(cardFreno(68, true));
    expect(r.agregado.cuadra).toBe(false);
  });
});

describe('ordenarPorPenalizacion', () => {
  it('evaluadas por penalización descendente y luego omitidas/fallidas', () => {
    const orden = ordenarPorPenalizacion(fixture().evidencias[0]?.senales ?? []).map((s) => s.clave);
    expect(orden).toEqual(['ia_generada_prob', 'duplicado_phash', 'recaptura_moire', 'splicing_trufor']);
  });

  it('no muta la lista original', () => {
    const senales = fixture().evidencias[0]?.senales ?? [];
    const copia = senales.map((s) => s.clave);
    ordenarPorPenalizacion(senales);
    expect(senales.map((s) => s.clave)).toEqual(copia);
  });
});

describe('bandas (§5.2)', () => {
  it('sigue la regla de antifraude.banda_score con los umbrales del perfil', () => {
    expect(bandaDeScore(39.99, 40, 70)).toBe('baja');
    expect(bandaDeScore(40, 40, 70)).toBe('media');
    expect(bandaDeScore(69.99, 40, 70)).toBe('media');
    expect(bandaDeScore(70, 40, 70)).toBe('alta');
    expect(bandaDeScore(55, 30, 50)).toBe('alta');
  });

  it('la banda alta pide revisión (nunca autenticidad) y ninguna etiqueta dice «aprobado»', () => {
    expect(presentarBanda(85).etiqueta).toBe('Revisión alta');
    for (const score of [10, 50, 90]) {
      const p = presentarBanda(score);
      expect(`${p.etiqueta} ${p.detalle}`.toLowerCase()).not.toContain('aprobad');
      expect(`${p.etiqueta} ${p.detalle}`.toLowerCase()).not.toContain('auténtica');
    }
    expect(presentarDecisionUmbral('descartar').tono).toBe('danger');
    expect(presentarDecisionUmbral('revisar').tono).toBe('warning');
    expect(presentarDecisionUmbral('aceptar').tono).toBe('success');
  });
});

describe('familias, determinante y frase', () => {
  it('resume por familia ignorando omitidas y ordena por penalización', () => {
    const resumen = resumirFamilias(fixture().evidencias[0]?.senales ?? []);
    expect(resumen.map((f) => f.familia)).toEqual(['ia_generada', 'duplicado', 'recaptura']);
    expect(resumen[0]).toEqual({ familia: 'ia_generada', contribucion: 9.5, penalizacion: 40.5, senales: 1 });
    expect(variableFamilia('hash_cliente')).toBe('var(--qx-familia-hash-cliente)');
  });

  it('la evidencia determinante es la declarada o, si falta, la de menor score', () => {
    expect(evidenciaDeterminante(fixture())?.evidencia_id).toBe(EV1);
    expect(evidenciaDeterminante({ ...fixture(), evidencia_determinante_id: null })?.orden).toBe(1);
  });

  it('la frase explica la evaluación con la comprobación que más penaliza', () => {
    expect(frasePrincipal(fixture())).toBe(
      'Evaluación de la evidencia: 52/100: La probabilidad de imagen generada por IA es alta (0,81 sobre un umbral de 0,65).',
    );
  });

  it('con un límite del puntaje, la frase explica el tope aplicado sin claves técnicas', () => {
    const card = {
      ...fixture(),
      score: 39,
      vetos: [{ clave: 'duplicado_phash', evidencia_id: EV1, valor: 0.96, umbral_veto: 0.9, tope_score: 39, operador: 'gte' as const }],
    };
    const frase = frasePrincipal(card);
    expect(frase).toContain('un límite aplicado al puntaje lo redujo de 52 a 39');
    expect(frase).not.toContain('duplicado_phash');
  });

  it('esScoreCardV3 acepta el fixture y rechaza formas ajenas', () => {
    expect(esScoreCardV3(fixture())).toBe(true);
    expect(esScoreCardV3({ ...fixture(), version: 2 })).toBe(false);
    expect(esScoreCardV3({ version: 3, score: 1 })).toBe(false);
    expect(esScoreCardV3(null)).toBe(false);
  });
});

describe('comprobaciones no evaluadas (vocabulario y resolución)', () => {
  function evidencia(
    senales: Senal[],
    omitidas: EvidenciaScore['omitidas'],
    orden = 1,
  ): EvidenciaScore {
    return {
      evidencia_id: EV1,
      orden,
      score: 50,
      score_bruto: 50,
      decision_umbral: 'revisar',
      probabilidad_plagio: null,
      senales_evaluadas: senales.filter((s) => s.estado_evaluacion === 'evaluada').length,
      confianza_media: null,
      senales,
      vetos: [],
      omitidas,
    };
  }

  const noEvaluada = (
    clave: string,
    estado: 'omitida' | 'fallida',
    motivo: Senal['motivo_omision'],
  ): Senal =>
    senal({
      clave,
      familia: 'captura',
      estado_evaluacion: estado,
      motivo_omision: motivo,
      valor: null,
      valor_bool: null,
      puntaje: null,
      confianza: null,
      peso: 0,
      contribucion: 0,
      penalizacion: 0,
    });

  it('resuelve el nombre legible de las claves del catálogo y de los alias legacy, con fallback genérico', () => {
    expect(nombreComprobacion('moire_fft')).toBe('Recaptura de pantalla');
    expect(nombreComprobacion('recaptura_moire')).toBe('Recaptura de pantalla');
    expect(nombreComprobacion('splicing_trufor')).toBe('Manipulación local (ruido)');
    expect(nombreComprobacion('clave_inexistente_xyz')).toBe(COMPROBACION_SIN_NOMBRE);
    expect(NOMBRE_COMPROBACION).not.toHaveProperty('clave_inexistente_xyz');
  });

  it('cubre todas las claves del catálogo vigente y `sha256_dup` (lote 35)', () => {
    const catalogo = [
      'ia_generada_prob', 'moire_fft', 'trufor_prob', 'splicing_prob', 'embedding_near_dup',
      'phash_dup', 'sha256_dup', 'gps_en_ciudad', 'hora_vs_sol', 'exif_gps_desvio',
      'clima_coherente', 'osm_coherente', 'hash_coincide', 'captura_en_vivo', 'precision_gps',
      'exif_consistente', 'c2pa_valida', 'calidad_imagen',
    ];
    for (const clave of catalogo) expect(nombreComprobacion(clave)).not.toBe(COMPROBACION_SIN_NOMBRE);
    expect(nombreComprobacion('sha256_dup')).toBe('Coincidencia exacta');
  });

  it('por evidencia: junta el estado real de cada señal, traduce el motivo y ordena por nombre (es-CO)', () => {
    const ev = evidencia(
      [noEvaluada('moire_fft', 'omitida', 'dato_ausente'), noEvaluada('hash_coincide', 'fallida', 'recurso_no_accesible')],
      [{ clave: 'moire_fft', motivo: 'dato_ausente' }, { clave: 'hash_coincide', motivo: 'recurso_no_accesible' }],
    );
    expect(resolverOmitidasEvidencia(ev)).toEqual([
      { nombre: 'Integridad en tránsito', motivo: 'Recurso no accesible', estado: 'fallida', orden: 1 },
      { nombre: 'Recaptura de pantalla', motivo: 'Dato ausente', estado: 'omitida', orden: 1 },
    ]);
  });

  it('por evidencia: sin señal asociada cae a `omitida` con nombre genérico, sin exponer la clave', () => {
    const ev = evidencia(
      [senal({ clave: 'ia_generada_prob', familia: 'ia_generada' })],
      [{ clave: 'zz_nueva_99', motivo: 'dato_ausente' }],
    );
    const vistas = resolverOmitidasEvidencia(ev);
    expect(vistas).toEqual([
      { nombre: COMPROBACION_SIN_NOMBRE, motivo: ETIQUETA_MOTIVO_OMISION.dato_ausente, estado: 'omitida', orden: 1 },
    ]);
    expect(JSON.stringify(vistas)).not.toContain('zz_nueva_99');
  });

  it('global (GAP 1): si la misma clave está omitida en una evidencia y fallida en otra, prevalece Fallida', () => {
    const card = fixture();
    const ev1 = card.evidencias[0];
    const ev2 = card.evidencias[1];
    if (!ev1 || !ev2) throw new Error('fixture');
    card.omitidas = [{ clave: 'hash_coincide', motivo: 'dato_ausente' }];
    ev1.senales.push(noEvaluada('hash_coincide', 'omitida', 'dato_ausente'));
    ev2.senales.push(noEvaluada('hash_coincide', 'fallida', 'recurso_no_accesible'));
    expect(resolverOmitidasGlobal(card)).toEqual([
      { nombre: 'Integridad en tránsito', motivo: 'Dato ausente', estado: 'fallida', orden: null },
    ]);
  });

  it('global: cuatro omitidas con el mismo motivo no colapsan en un solo ítem', () => {
    const claves = ['moire_fft', 'trufor_prob', 'phash_dup', 'hash_coincide'];
    const card = fixture();
    card.omitidas = claves.map((clave) => ({ clave, motivo: 'dato_ausente' as const }));
    const vistas = resolverOmitidasGlobal(card);
    expect(vistas).toHaveLength(4);
    expect(new Set(vistas.map((v) => v.nombre)).size).toBe(4);
    expect(vistas.every((v) => v.motivo === ETIQUETA_MOTIVO_OMISION.dato_ausente && v.estado === 'omitida')).toBe(true);
    expect(JSON.stringify(vistas)).not.toContain('moire_fft');
  });
});

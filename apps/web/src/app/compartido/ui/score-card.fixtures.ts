import type { ScoreCardV3 } from '@contratos/generated/ts/score_card.v3';

/**
 * `score_card.v3` sintético y coherente para pruebas (e2e del expediente y specs): cada evidencia
 * lleva dos señales evaluadas cuya contribución suma su `score_bruto`, y el agregado es el mínimo
 * («mínimo con consenso») con su evidencia determinante. Sin datos reales.
 */
export function scoreCardSintetica(evidenciaIds: readonly string[], scores: readonly number[] = []): ScoreCardV3 {
  const evidencias = evidenciaIds.map((id, i) => {
    const score = scores[i] ?? 80 - i * 6;
    const puntajeRecaptura = score - 4;
    const puntajeMetadatos = score + 6;
    return {
      evidencia_id: id,
      orden: i + 1,
      score,
      score_bruto: score,
      decision_umbral: score >= 70 ? ('aceptar' as const) : score >= 40 ? ('revisar' as const) : ('descartar' as const),
      probabilidad_plagio: null,
      senales_evaluadas: 2,
      confianza_media: 0.88,
      senales: [
        {
          clave: 'recaptura_moire',
          familia: 'recaptura' as const,
          estado_evaluacion: 'evaluada' as const,
          motivo_omision: null,
          valor: 0.12,
          valor_bool: null,
          puntaje: puntajeRecaptura,
          confianza: 0.9,
          peso_nominal: 0.6,
          peso: 0.6,
          contribucion: Math.round(0.6 * puntajeRecaptura * 100) / 100,
          penalizacion: Math.round(0.6 * (100 - puntajeRecaptura) * 100) / 100,
          umbral_aplicado: null,
          modelo_id: null,
          explicacion: 'Sin patrón de muaré de pantalla (sintético).',
          evidencia_salida_id: null,
        },
        {
          clave: 'metadatos_coherencia',
          familia: 'metadatos' as const,
          estado_evaluacion: 'evaluada' as const,
          motivo_omision: null,
          valor: 0.9,
          valor_bool: null,
          puntaje: puntajeMetadatos,
          confianza: 0.86,
          peso_nominal: 0.4,
          peso: 0.4,
          contribucion: Math.round(0.4 * puntajeMetadatos * 100) / 100,
          penalizacion: Math.round(0.4 * (100 - puntajeMetadatos) * 100) / 100,
          umbral_aplicado: null,
          modelo_id: null,
          explicacion: 'Hora y ubicación del dispositivo coherentes con la recepción (sintético).',
          evidencia_salida_id: null,
        },
      ],
      vetos: [],
      omitidas: [],
    };
  });
  const minimo = evidencias.reduce((a, b) => (b.score < a.score ? b : a), evidencias[0] ?? { score: 0, evidencia_id: null as string | null, decision_umbral: 'revisar' as const });
  const valores = evidencias.map((e) => e.score);
  const promedio = valores.length ? Math.round((valores.reduce((a, b) => a + b, 0) / valores.length) * 100) / 100 : 0;
  const divergencia = valores.length ? Math.max(...valores) - Math.min(...valores) : 0;
  return {
    version: 3,
    score: minimo.score,
    score_bruto: minimo.score,
    decision_umbral: minimo.decision_umbral,
    umbral_bajo: 40,
    umbral_alto: 70,
    perfil_id: '33333333-3333-4333-8333-333333333333',
    perfil_clave: 'perfil-2026-09-v1',
    calibrado: false,
    probabilidad_plagio: null,
    probabilidad_fraude: null,
    revision_sugerida: false,
    evidencia_determinante_id: minimo.evidencia_id,
    evidencias,
    agregacion: {
      metodo: 'minimo_con_consenso',
      promedio,
      divergencia,
      revision_sugerida: false,
      evidencia_determinante_id: minimo.evidencia_id,
    },
    vetos: [],
    omitidas: [],
    senales_evaluadas: evidencias.length * 2,
    senales_catalogo: 17,
  };
}

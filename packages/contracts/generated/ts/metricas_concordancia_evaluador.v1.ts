/* eslint-disable */
/**
 * Archivo GENERADO por packages/contracts/scripts/generar_ts.mjs (pnpm contracts:ts).
 * No editar a mano: cambiar el JSON Schema en packages/contracts/schemas/ y regenerar.
 */

export type Dia = string;
export type Conteo = number;

/**
 * Concordancia del evaluador normativo NeuroCNT con la decisión humana, por versión del prompt: salida de public.metricas_concordancia_evaluador(p_origen, p_desde, p_hasta, p_ciudad_id), que solo ejecutan validación y administración (errores de metricas_guardas). Un solo origen por respuesta (DA-12, DA-67); días de America/Bogota sobre recibido_en, extremos incluidos, de 1 a 366 días; ciudad opcional. Cuenta los reportes del origen cuya última decisión es aprobar y que tienen una evaluación NeuroCNT cerrada del análisis del score vigente; cada uno cuenta en la prompt_version de esa evaluación. Solo conteos y versiones de catálogo: sin códigos por reporte, identificadores, placas, autores, validadores, coordenadas ni textos. La web calcula los intervalos de Wilson.
 */
export interface MetricasConcordanciaEvaluadorV1 {
  version: 1;
  origen: "real" | "simulado";
  desde: Dia;
  hasta: Dia;
  /**
   * Código DANE de la ciudad filtrada; null sin filtro.
   */
  ciudad_id: string | null;
  generado_en: string;
  /**
   * aprobados: reportes del origen en el rango cuya última decisión es aprobar; con_evaluacion: cuántos de ellos tienen una evaluación NeuroCNT cerrada; sin_origen: reportes del rango sin score vigente, fuera de los demás conteos.
   */
  universo: {
    aprobados: Conteo;
    con_evaluacion: Conteo;
    sin_origen: Conteo;
  };
  /**
   * Una fila por prompt_version presente, sin repetirla. n: aprobados evaluados con esa versión; coincide: la candidata principal (mayor confianza) propone el código confirmado; en_candidatas: el código confirmado aparece en alguna candidata; sin_candidatas: la evaluación no propuso candidatas. coincide ≤ en_candidatas ≤ n − sin_candidatas.
   *
   * @maxItems 20
   */
  por_prompt: {
    prompt_version: string;
    n: number;
    coincide: Conteo;
    en_candidatas: Conteo;
    sin_candidatas: Conteo;
  }[];
}

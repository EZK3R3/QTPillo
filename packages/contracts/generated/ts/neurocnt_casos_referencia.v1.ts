/* eslint-disable */
/**
 * Archivo GENERADO por packages/contracts/scripts/generar_ts.mjs (pnpm contracts:ts).
 * No editar a mano: cambiar el JSON Schema en packages/contracts/schemas/ y regenerar.
 */

/**
 * Interruptor de los casos de referencia del evaluador NeuroCNT: valor de la clave neurocnt_casos_referencia de public.configuraciones, publicado solo con public.publicar_configuracion y leído por el worker con public.neurocnt_casos_referencia_vigente(). Con habilitado true, la solicitud neurocnt_solicitud_evaluacion_normativa.v3 lleva el apartado casos_referencia con como máximo max_casos resultados de casos_parecidos; con false, o sin casos publicables, sale sin el apartado. Rige en la corrida siguiente, sin redespliegue.
 */
export interface NeurocntCasosReferenciaV1 {
  schema_version: "neurocnt_casos_referencia.v1";
  habilitado: boolean;
  /**
   * Máximo de resultados (grupos por decisión) que se entregan al evaluador; el resto se suma en otros.
   */
  max_casos: number;
}

/* eslint-disable */
/**
 * Archivo GENERADO por packages/contracts/scripts/generar_ts.mjs (pnpm contracts:ts).
 * No editar a mano: cambiar el JSON Schema en packages/contracts/schemas/ y regenerar.
 */

/**
 * Cajas y clases del detector de objetos. NO se guarda imagen anotada: los overlays se dibujan en el cliente desde este JSON, lo que ahorra ~20% de Storage y los hace interactivos. bbox va normalizada 0..1 para no depender de la resolucion.
 *
 * @maxItems 64
 */
export type DeteccionesV1 = {
  clase: string;
  /**
   * @minItems 4
   * @maxItems 4
   */
  bbox: number[];
  confianza: number;
  vehiculo_id?: string;
}[];

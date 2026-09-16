/* eslint-disable */
/**
 * Archivo GENERADO por packages/contracts/scripts/generar_ts.mjs (pnpm contracts:ts).
 * No editar a mano: cambiar el JSON Schema en packages/contracts/schemas/ y regenerar.
 */

/**
 * Error HTTP seguro con código estable, sin datos personales ni detalles internos.
 */
export interface ProblemaV1 {
  type: string;
  title: string;
  status: number;
  code: string;
  detail?: string;
  instance?: string;
  /**
   * @maxItems 20
   */
  errores?: {
    ruta: string;
    mensaje: string;
  }[];
}

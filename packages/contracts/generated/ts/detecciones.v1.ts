/* eslint-disable */
/**
 * Archivo GENERADO por packages/contracts/scripts/generar_ts.mjs (pnpm contracts:ts).
 * No editar a mano: cambiar el JSON Schema en packages/contracts/schemas/ y regenerar.
 */

/**
 * Cajas y clases del detector de objetos. NO se guarda imagen anotada: los overlays se dibujan en el cliente desde este JSON, lo que ahorra ~20% de Storage y los hace interactivos. bbox = [x, y, ancho, alto] desde la esquina superior izquierda de la imagen, normalizado en [0, 1] para no depender de la resolucion.
 *
 * @maxItems 64
 */
export type DeteccionesV1 = {
  clase: string;
  /**
   * [x, y, ancho, alto] desde la esquina superior izquierda de la imagen, normalizado en [0, 1]: x = borde izquierdo, y = borde superior, ancho y alto de la caja. Cuatro numeros con el mismo rango, expresados con items de un solo esquema para que pg_jsonschema los aplique.
   *
   * @minItems 4
   * @maxItems 4
   */
  bbox: number[];
  confianza: number;
  vehiculo_id?: string;
}[];

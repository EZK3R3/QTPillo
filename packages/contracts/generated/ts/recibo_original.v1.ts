/* eslint-disable */
/**
 * Archivo GENERADO por packages/contracts/scripts/generar_ts.mjs (pnpm contracts:ts).
 * No editar a mano: cambiar el JSON Schema en packages/contracts/schemas/ y regenerar.
 */

/**
 * Constancia de los bytes originales recibidos por la API; HMAC vigente siete días.
 */
export interface ReciboOriginalV1 {
  /**
   * Clave del objeto en evidencias-originales: <uid>/<reporte_id>/<evidencia_uuid>.<ext>. crear_reporte comprueba que cuelgue de auth.uid()/<reporte_id>/.
   */
  ruta_storage: string;
  sha256_servidor: string;
  tamano_bytes: number;
  mime: "image/jpeg" | "image/webp" | "image/png" | "image/heic";
  recibo: string;
  expira_en: string;
}

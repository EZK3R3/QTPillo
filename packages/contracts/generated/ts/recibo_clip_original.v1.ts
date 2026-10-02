/* eslint-disable */
/**
 * Archivo GENERADO por packages/contracts/scripts/generar_ts.mjs (pnpm contracts:ts).
 * No editar a mano: cambiar el JSON Schema en packages/contracts/schemas/ y regenerar.
 */

/**
 * Constancia de los bytes del clip original recibidos por la API en el bucket evidencias-clips-originales; HMAC vigente siete días. Espejo de recibo_original.v1 con los MIME de video y el tope de limites_clip.v1.
 */
export interface ReciboClipOriginalV1 {
  /**
   * Clave del objeto en evidencias-clips-originales: <uid>/<reporte_id>/<clip_uuid>.<ext>. crear_reporte_clip comprueba que cuelgue de auth.uid()/<reporte_id>/.
   */
  ruta_storage: string;
  sha256_servidor: string;
  tamano_bytes: number;
  mime: "video/mp4" | "video/webm";
  recibo: string;
  expira_en: string;
}

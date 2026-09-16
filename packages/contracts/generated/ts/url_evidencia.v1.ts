/* eslint-disable */
/**
 * Archivo GENERADO por packages/contracts/scripts/generar_ts.mjs (pnpm contracts:ts).
 * No editar a mano: cambiar el JSON Schema en packages/contracts/schemas/ y regenerar.
 */

/**
 * URL temporal emitida después de registrar el acceso autorizado.
 */
export interface UrlEvidenciaV1 {
  evidencia_id: string;
  original: boolean;
  url: string;
  ttl_segundos: 60 | 300;
  expira_en: string;
}

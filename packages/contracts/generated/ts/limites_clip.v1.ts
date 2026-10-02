/* eslint-disable */
/**
 * Archivo GENERADO por packages/contracts/scripts/generar_ts.mjs (pnpm contracts:ts).
 * No editar a mano: cambiar el JSON Schema en packages/contracts/schemas/ y regenerar.
 */

/**
 * Contrato unico del clip de video. La PWA reduce ANTES de subir: el original es exactamente el archivo subido y su sha256 cubre esos bytes, no una version recomprimida por el servidor. Debe coincidir con el file_size_limit y los MIME del bucket evidencias-clips-originales. No amplia los limites de limites_captura.v1 (fotos), que siguen intactos.
 */
export interface LimitesClipV1 {
  max_bytes: number;
  min_duracion_s: number;
  max_duracion_s: number;
  mime: ("video/mp4" | "video/webm")[];
}

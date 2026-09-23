/* eslint-disable */
/**
 * Archivo GENERADO por packages/contracts/scripts/generar_ts.mjs (pnpm contracts:ts).
 * No editar a mano: cambiar el JSON Schema en packages/contracts/schemas/ y regenerar.
 */

/**
 * Página de reportes con número de expediente, ordenada por recibido_en desc e id desc (tool listar_reportes y GET /v1/integracion/reportes). siguiente_cursor es opaco; null en la última página. Sin placa ni ubicación.
 */
export interface ListadoReportesV1 {
  /**
   * @maxItems 100
   */
  items: {
    numero_expediente: string;
    estado:
      | "recibido"
      | "en_analisis"
      | "error_analisis"
      | "descartado"
      | "en_revision"
      | "aprobado"
      | "rechazado"
      | "devuelto"
      | "duplicado"
      | "purgado";
    ciudad: string | null;
    recibido_en: string;
    codigo_infraccion: string | null;
    score: number | null;
    decision_umbral: ("descartar" | "revisar" | "aceptar") | null;
  }[];
  limite: number;
  siguiente_cursor: string | null;
}

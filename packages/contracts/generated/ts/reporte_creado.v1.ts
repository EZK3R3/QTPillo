/* eslint-disable */
/**
 * Archivo GENERADO por packages/contracts/scripts/generar_ts.mjs (pnpm contracts:ts).
 * No editar a mano: cambiar el JSON Schema en packages/contracts/schemas/ y regenerar.
 */

/**
 * Estado de recepción asignado por la base al reporte.
 */
export interface ReporteCreadoV1 {
  reporte_id: string;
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
  recibido_en: string;
  /**
   * Numero publico del expediente QTP-AAAA-NNNNNN, asignado por la base al crear el reporte; permite al ciudadano consultar /verificar sin esperar al seguimiento.
   */
  numero_expediente?: string;
  /**
   * True cuando la base reconocio el material ya registrado como el mismo envio (idempotencia verificada por sha256, no por un 409 a ciegas) y reemite la fila existente; ausente en la creacion.
   */
  ya_recibido?: boolean;
}

/* eslint-disable */
/**
 * Archivo GENERADO por packages/contracts/scripts/generar_ts.mjs (pnpm contracts:ts).
 * No editar a mano: cambiar el JSON Schema en packages/contracts/schemas/ y regenerar.
 */

/**
 * Decisión confirmada y estado independiente de firma y sello.
 */
export interface DecisionRegistradaV1 {
  decision_id: string;
  reporte_id: string;
  accion: "aprobar" | "rechazar" | "devolver" | "marcar_duplicado";
  estado_reporte:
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
  creado_en: string;
  custodia: {
    evento_id: number;
    secuencia: number;
    hash: string;
  };
  firma: {
    estado: "firmada" | "pendiente";
    motivo: null | "clave_no_configurada" | "clave_no_registrada" | "error_firma";
    clave_firma_id: string | null;
    huella: string | null;
  };
  sello: {
    estado: "pendiente" | "no_solicitado";
    sello_id: string | null;
    proveedor: null | "opentimestamps";
    enviado_a_calendario: boolean;
  };
}

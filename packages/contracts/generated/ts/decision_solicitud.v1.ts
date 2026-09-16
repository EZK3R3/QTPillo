/* eslint-disable */
/**
 * Archivo GENERADO por packages/contracts/scripts/generar_ts.mjs (pnpm contracts:ts).
 * No editar a mano: cambiar el JSON Schema en packages/contracts/schemas/ y regenerar.
 */

/**
 * Decisión humana; la identidad validadora procede del JWT y nunca del cuerpo.
 */
export type DecisionSolicitudV1 = {
  accion: "aprobar" | "rechazar" | "devolver" | "marcar_duplicado";
  motivo: string;
  categoria_motivo?:
    | (
        | "evidencia_insuficiente"
        | "fraude_sospechado"
        | "no_es_infraccion"
        | "duplicado"
        | "datos_incompletos"
        | "fuera_de_jurisdiccion"
        | "otro"
      )
    | null;
  codigo_confirmado?: string | null;
  literal_confirmado?: string | null;
  reporte_duplicado_de?: string | null;
  clasificacion_ia_id?: string | null;
  score_id?: string | null;
};

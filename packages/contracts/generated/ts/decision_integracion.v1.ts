/* eslint-disable */
/**
 * Archivo GENERADO por packages/contracts/scripts/generar_ts.mjs (pnpm contracts:ts).
 * No editar a mano: cambiar el JSON Schema en packages/contracts/schemas/ y regenerar.
 */

/**
 * Decisión registrada por un cliente de integración con el JWT de un validador humano (tools aprobar/rechazar y POST /v1/integracion/expedientes/{numero}/decisiones). Sin firma ni sello: el integrador los comprueba con verificar_integridad. repetida = true cuando la misma persona repitió la misma decisión.
 */
export interface DecisionIntegracionV1 {
  decision_id: string;
  reporte_id: string;
  numero_expediente: string;
  accion: "aprobar" | "rechazar";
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
  repetida: boolean;
}

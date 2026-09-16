/* eslint-disable */
/**
 * Archivo GENERADO por packages/contracts/scripts/generar_ts.mjs (pnpm contracts:ts).
 * No editar a mano: cambiar el JSON Schema en packages/contracts/schemas/ y regenerar.
 */

/**
 * Minimo de reportes que debe tener una celda del mapa de calor para publicarse. Lo lee public.mapa_calor_reportes() desde la configuracion vigente de la clave mapa_calor, que solo leen backoffice y worker. La base aplica greatest(5, k_minimo): un valor menor que 5 es valido aqui pero no baja el piso de 5.
 */
export interface MapaCalorV1 {
  version: 1;
  k_minimo: number;
}

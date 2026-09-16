/* eslint-disable */
/**
 * Archivo GENERADO por packages/contracts/scripts/generar_ts.mjs (pnpm contracts:ts).
 * No editar a mano: cambiar el JSON Schema en packages/contracts/schemas/ y regenerar.
 */

/**
 * Maximo de reportes por autor y por huella de dispositivo dentro de una ventana deslizante. Lo lee el trigger public.reportes_limite_ingesta() desde la configuracion vigente de la clave limites_ingesta; al superarlo la base rechaza la insercion con el mensaje limite_ingesta, sin datos personales. Se publica con public.publicar_configuracion y rige al instante.
 */
export interface LimitesIngestaV1 {
  version: 1;
  ventana_minutos: number;
  max_por_autor: number;
  max_por_dispositivo: number;
}

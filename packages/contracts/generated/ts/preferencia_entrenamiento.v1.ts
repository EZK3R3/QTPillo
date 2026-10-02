/* eslint-disable */
/**
 * Archivo GENERADO por packages/contracts/scripts/generar_ts.mjs (pnpm contracts:ts).
 * No editar a mano: cambiar el JSON Schema en packages/contracts/schemas/ y regenerar.
 */

/**
 * Uso de las fotos de un reporte en el entrenamiento, para su autor: salida de public.preferencia_entrenamiento(p_reporte_id) y de public.excluir_reporte_entrenamiento(p_reporte_id), que solo ejecuta el autor (también con su sesión anónima). fotos_excluidas solo pasa de false a true (via captura si se eligió al reportar, mis_reportes si se excluyó después). fotos_en_entrenamiento es true cuando el aviso aceptado declara la finalidad (2026-10-v4 o posterior) y las fotos no están excluidas. retiro_fotos dice si las fotos de un reporte ya exportado esperan su retiro del dataset o ya se retiraron; no_aplica si nunca se exportaron.
 */
export type PreferenciaEntrenamientoV1 = {
  version: 1;
  reporte_id: string;
  fotos_excluidas: boolean;
  excluidas_en: string | null;
  via: ("captura" | "mis_reportes") | null;
  fotos_en_entrenamiento: boolean;
  retiro_fotos: "no_aplica" | "pendiente" | "completado";
};

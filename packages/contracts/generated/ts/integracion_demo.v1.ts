/* eslint-disable */
/**
 * Archivo GENERADO por packages/contracts/scripts/generar_ts.mjs (pnpm contracts:ts).
 * No editar a mano: cambiar el JSON Schema en packages/contracts/schemas/ y regenerar.
 */

/**
 * Modo demo de la consola de integración del backoffice (DA-52): valor de la configuración integracion_demo, publicado por publicar_configuracion. Con activo = true la consola muestra los escenarios de un clic sobre expediente_demo con el cliente cliente_demo y oculta las opciones de ocultar; con activo = false los escenarios de un clic no se muestran. Sin claves ni JWT: la api key se introduce en la consola y vive solo en memoria de la pestaña.
 */
export interface IntegracionDemoV1 {
  version: 1;
  activo: boolean;
  /**
   * Nombre del cliente de integración de la demo (clientes_integracion.nombre); nunca su clave.
   */
  cliente_demo?: string;
  /**
   * Expediente designado para la demo: el único sobre el que los escenarios de un clic deciden.
   */
  expediente_demo?: string;
  /**
   * @maxItems 4
   */
  ocultar: ("rotar_clave" | "desactivar_cliente" | "rechazar" | "playground_libre")[];
}

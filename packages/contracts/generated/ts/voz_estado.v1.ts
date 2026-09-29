/* eslint-disable */
/**
 * Archivo GENERADO por packages/contracts/scripts/generar_ts.mjs (pnpm contracts:ts).
 * No editar a mano: cambiar el JSON Schema en packages/contracts/schemas/ y regenerar.
 */

/**
 * Respuesta de GET /v1/voz: si la voz de QTPillo está lista en este proceso de la API y con qué límites (DA-74). disponible es false mientras el modelo carga al arrancar, si falta, si no carga o si la voz está deshabilitada; entonces la web usa las voces del dispositivo. Sin rutas, versiones de bibliotecas ni datos de quien pregunta.
 */
export interface VozEstadoV1 {
  version: 1;
  /**
   * true solo cuando POST /v1/voz/audio puede sintetizar.
   */
  disponible: boolean;
  /**
   * Nombre de la voz configurada, por ejemplo es_ES-carlfm-x_low; se publica aunque no esté disponible.
   */
  voz: string;
  /**
   * Etiqueta BCP 47 del idioma de la voz, por ejemplo es-ES.
   */
  idioma: string;
  /**
   * Caracteres admitidos por petición en voz_solicitud.v1.texto.
   */
  max_caracteres: number;
  /**
   * Velocidades que admite voz_solicitud.v1.velocidad, de menor a mayor.
   *
   * @minItems 1
   * @maxItems 3
   */
  velocidades: (0.75 | 1 | 1.25)[];
}

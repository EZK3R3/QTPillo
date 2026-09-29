/* eslint-disable */
/**
 * Archivo GENERADO por packages/contracts/scripts/generar_ts.mjs (pnpm contracts:ts).
 * No editar a mano: cambiar el JSON Schema en packages/contracts/schemas/ y regenerar.
 */

/**
 * Cuerpo de POST /v1/voz/audio: un fragmento de texto de la pantalla que la web quiere oír con la voz de QTPillo (DA-74). La web parte la lectura en frases de hasta 300 caracteres y pide una a la vez. El texto es transitorio: el servidor lo sintetiza en memoria y no lo guarda ni lo registra, ni en logs ni en caché, y tampoco guarda el audio. La API puede exigir un tope menor (QTPILLO_VOZ_MAX_CARACTERES, publicado en voz_estado.v1.max_caracteres) y rechaza con 422 el texto sin nada pronunciable.
 */
export interface VozSolicitudV1 {
  version: 1;
  /**
   * Texto a leer, de 1 a 300 caracteres con al menos uno que no sea espacio.
   */
  texto: string;
  /**
   * Velocidad de lectura relativa a la natural de la voz: 0.75 más lenta, 1 natural, 1.25 más rápida.
   */
  velocidad: 0.75 | 1 | 1.25;
}

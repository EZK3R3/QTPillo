/* eslint-disable */
/**
 * Archivo GENERADO por packages/contracts/scripts/generar_ts.mjs (pnpm contracts:ts).
 * No editar a mano: cambiar el JSON Schema en packages/contracts/schemas/ y regenerar.
 */

export type MensajeAsistente = MensajeUsuario | MensajeRespuesta | MensajeHerramienta;
export type LlamadaId = string;
export type NombreHerramienta =
  "consultar_infracciones" | "consultar_pico_y_placa" | "verificar_expediente" | "consultar_cifras_publicas";

/**
 * Cuerpo de POST /v1/asistente/respuestas. El servidor no guarda conversaciones: la web envía en cada petición el historial reciente (hasta 24 mensajes) y el contexto de la pantalla. La web oculta antes de enviar placas ([PLACA_n], el mapa queda solo en el dispositivo), correos, teléfonos y documentos; el dominio vuelve a ocultarlos. Reglas que este esquema no expresa y valida el dominio antes de transmitir (422): el último mensaje es de rol usuario o herramienta, cada llamada_id corresponde a una llamada del mensaje de asistente anterior, como máximo 3 rondas de herramientas por turno, argumentos válidos para cada herramienta y resultado serializado de 4 KiB como máximo.
 */
export interface AsistenteConsultaV1 {
  /**
   * Historial en orden cronológico, de 1 a 24 mensajes; el último es de la persona o el resultado de una herramienta.
   *
   * @minItems 1
   * @maxItems 24
   */
  mensajes: MensajeAsistente[];
  contexto: ContextoAsistente;
}
/**
 * Pregunta de la persona, ya sin datos personales.
 */
export interface MensajeUsuario {
  rol: "usuario";
  texto: string;
}
/**
 * Respuesta anterior del asistente tal como la recibió la web, con las llamadas a herramientas que pidió en esa ronda.
 */
export interface MensajeRespuesta {
  rol: "asistente";
  texto: string;
  /**
   * @minItems 0
   * @maxItems 4
   */
  llamadas?: Llamada[];
}
/**
 * Llamada a una herramienta pedida por el modelo y validada por el dominio.
 */
export interface Llamada {
  id: LlamadaId;
  nombre: NombreHerramienta;
  /**
   * Argumentos escalares; el dominio los valida contra el esquema de cada herramienta.
   */
  argumentos: {
    [k: string]: string | number | boolean | undefined;
  };
}
/**
 * Resultado de una herramienta que la web ejecutó en el dispositivo con sus propios motores; sin placa ni datos personales.
 */
export interface MensajeHerramienta {
  rol: "herramienta";
  llamada_id: LlamadaId;
  nombre: NombreHerramienta;
  /**
   * Objeto con el resultado de la herramienta; el dominio exige como máximo 4 KiB serializado.
   */
  resultado: {
    [k: string]: unknown | undefined;
  };
}
/**
 * Dónde está la persona y qué puede ejecutar este build. superficie: build de la web; ruta: solo el camino, sin consulta ni fragmento; herramientas: las que la web sabe ejecutar en el dispositivo (el servidor ofrece al modelo la intersección con el catálogo de la audiencia y la superficie).
 */
export interface ContextoAsistente {
  superficie: "portal" | "backoffice" | "todo";
  ruta: string;
  /**
   * @minItems 0
   * @maxItems 4
   */
  herramientas: NombreHerramienta[];
}

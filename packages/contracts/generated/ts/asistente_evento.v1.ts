/* eslint-disable */
/**
 * Archivo GENERADO por packages/contracts/scripts/generar_ts.mjs (pnpm contracts:ts).
 * No editar a mano: cambiar el JSON Schema en packages/contracts/schemas/ y regenerar.
 */

/**
 * Evento de la respuesta en streaming de POST /v1/asistente/respuestas: el JSON de cada línea data: del text/event-stream. tipo decide los campos: texto (fragmento incremental de la respuesta en Markdown), herramientas (la web las ejecuta en el dispositivo y reenvía el historial con los resultados), fin (cierre con enlaces internos permitidos, sugerencias, fichas de conocimiento usadas y datos del motor) y error (cierre por falla después de empezar a transmitir). Cada respuesta termina con exactamente un evento fin o error. Sin datos personales, score, señales, pesos ni umbrales.
 */
export type AsistenteEventoV1 = {
  tipo: "texto" | "herramientas" | "fin" | "error";
  /**
   * Fragmento de la respuesta en Markdown, sin emojis.
   */
  texto?: string;
  /**
   * @minItems 1
   * @maxItems 4
   */
  llamadas?: Llamada[];
  /**
   * completo: respuesta terminada; herramientas: la web debe ejecutar las llamadas y reenviar; degradado: respuesta de la guía sin IA; limite_herramientas: se alcanzó el máximo de rondas y el modelo respondió sin herramientas.
   */
  motivo?: "completo" | "herramientas" | "degradado" | "limite_herramientas";
  /**
   * Rutas internas permitidas para la audiencia y la superficie, con la etiqueta del mapa del sitio.
   *
   * @minItems 0
   * @maxItems 4
   */
  enlaces?: Enlace[];
  /**
   * Preguntas de seguimiento deterministas tomadas de las fichas más afines.
   *
   * @minItems 0
   * @maxItems 3
   */
  sugerencias?: string[];
  /**
   * Fichas del conocimiento curado en que se apoya la respuesta.
   *
   * @minItems 0
   * @maxItems 3
   */
  fuentes?: Fuente[];
  motor?: Motor;
  /**
   * Código estable del error (por ejemplo motor_interrumpido).
   */
  code?: string;
  /**
   * Explicación para la persona, sin datos internos.
   */
  detail?: string;
};
export type NombreHerramienta =
  "consultar_infracciones" | "consultar_pico_y_placa" | "verificar_expediente" | "consultar_cifras_publicas";

/**
 * Llamada a una herramienta validada por el dominio: nombre ofrecido y argumentos que cumplen su esquema.
 */
export interface Llamada {
  id: string;
  nombre: NombreHerramienta;
  argumentos: {
    [k: string]: string | number | boolean | undefined;
  };
}
export interface Enlace {
  ruta: string;
  etiqueta: string;
}
export interface Fuente {
  id: string;
  titulo: string;
}
/**
 * modelo: identificador del modelo que respondió, null en la guía sin IA; prompt_version: 12 hexadecimales del prompt estable.
 */
export interface Motor {
  modelo: string | null;
  degradado: boolean;
  audiencia: "publico" | "personal";
  prompt_version: string;
}

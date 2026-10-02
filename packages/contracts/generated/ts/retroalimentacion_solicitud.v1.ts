/* eslint-disable */
/**
 * Archivo GENERADO por packages/contracts/scripts/generar_ts.mjs (pnpm contracts:ts).
 * No editar a mano: cambiar el JSON Schema en packages/contracts/schemas/ y regenerar.
 */

/**
 * Opinión de una persona de validación o administración sobre una sugerencia del sistema en un expediente: argumento p_solicitud de public.registrar_retroalimentacion(jsonb), que la valida con la copia literal de este esquema. Identifica el reporte, el campo, el objetivo (objetivo_tipo con objetivo_id, objetivo_clave y objetivo_evidencia_id según el tipo) y el veredicto; con incorrecto o parcial lleva el valor corregido (salvo senal y contexto, que no lo admiten), con correcto o no_evaluable el valor corregido es null. El valor del sistema, la fuente, el modelo, la versión del prompt y el análisis los copia el servidor del objetivo: la solicitud no los admite. La identidad de quien opina procede del JWT y nunca del cuerpo. Todas las propiedades son obligatorias; las que no aplican van en null.
 */
export type RetroalimentacionSolicitudV1 = {
  version: 1;
  reporte_id: Uuid;
  /**
   * Qué se evalúa: la placa leída por el OCR, el tipo de vehículo (del análisis, el declarado o el del dispositivo), el color o la marca (solo cuando el sistema los propone), cuál es el vehículo objetivo, la infracción propuesta, un hecho visual de NeuroCNT, la evaluación de autenticidad de PixelGuard, una señal, el contexto del hecho u otro asunto (solo con comentario).
   */
  campo:
    | "placa"
    | "tipo_vehiculo"
    | "color"
    | "marca"
    | "vehiculo_objetivo"
    | "infraccion"
    | "hecho_visual"
    | "evaluacion_autenticidad"
    | "senal"
    | "contexto"
    | "otro";
  /**
   * Fila sobre la que se opina: vehiculo (public.vehiculos_reporte), clasificacion (public.clasificaciones), hecho (public.hechos_visuales), score (antifraude.scores), senal (una señal de una evidencia dentro de un score) o reporte (un dato del propio reporte, nombrado por objetivo_clave).
   */
  objetivo_tipo: "vehiculo" | "reporte" | "clasificacion" | "hecho" | "score" | "senal";
  /**
   * Id de la fila objetivo; en senal, el id del score que contiene la señal; null cuando el objetivo es el reporte.
   */
  objetivo_id: Uuid | null;
  /**
   * En reporte: el dato del reporte (declarado o dispositivo para tipo_vehiculo; via, clima, luz o barrio para contexto; null para otro). En senal: la clave de la señal. null en el resto.
   */
  objetivo_clave: Clave | null;
  /**
   * Solo en senal: la evidencia cuya señal se evalúa. null en el resto.
   */
  objetivo_evidencia_id: Uuid | null;
  veredicto: "correcto" | "incorrecto" | "parcial" | "no_evaluable";
  /**
   * Lo que la persona afirma que debía ser; su forma depende del campo.
   */
  valor_corregido:
    | ValorPlaca
    | ValorIlegible
    | ValorTipo
    | ValorColor
    | ValorMarca
    | ValorVehiculo
    | ValorNinguno
    | ValorInfraccion
    | ValorHecho
    | ValorIndeterminado
    | ValorAutenticidad
    | null;
  /**
   * Nota opcional del equipo (obligatoria en otro). No se copia a la auditoría ni a la custodia y se anula al purgarse el reporte.
   */
  comentario: string | null;
  /**
   * Id de la retroalimentación vigente propia del mismo campo y objetivo que esta reemplaza; null si es la primera.
   */
  reemplaza_id: Uuid | null;
};
export type Uuid = string;
export type Clave = string;

/**
 * Placa corregida, normalizada en mayúsculas sin espacios ni guion.
 */
export interface ValorPlaca {
  placa: string;
}
/**
 * La placa no se puede leer en la evidencia.
 */
export interface ValorIlegible {
  ilegible: true;
}
export interface ValorTipo {
  tipo: "carro" | "moto" | "taxi" | "bus" | "camion" | "bicicleta" | "otro";
}
export interface ValorColor {
  color:
    | "blanco"
    | "negro"
    | "gris"
    | "plateado"
    | "rojo"
    | "azul"
    | "verde"
    | "amarillo"
    | "naranja"
    | "marron"
    | "beige"
    | "dorado"
    | "morado"
    | "otro";
}
export interface ValorMarca {
  marca: string;
}
/**
 * El vehículo objetivo correcto: otro vehículo detectado en el mismo reporte.
 */
export interface ValorVehiculo {
  vehiculo_id: Uuid;
}
/**
 * Ninguno de los vehículos detectados es el objetivo.
 */
export interface ValorNinguno {
  ninguno: true;
}
/**
 * Código y literal del catálogo vigente (Res. 3027/2010); literal null si el código no tiene literales.
 */
export interface ValorInfraccion {
  codigo: string;
  literal: string | null;
}
/**
 * Valor del hecho según public.hechos_catalogo (texto de valores_permitidos, número o booleano); la base comprueba el tipo y los valores permitidos de la clave.
 */
export interface ValorHecho {
  valor: string | number | boolean;
}
/**
 * El hecho no se puede determinar con la evidencia.
 */
export interface ValorIndeterminado {
  indeterminado: true;
}
export interface ValorAutenticidad {
  autenticidad: "autentica" | "manipulada" | "no_determinable";
}

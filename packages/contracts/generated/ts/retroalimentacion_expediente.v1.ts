/* eslint-disable */
/**
 * Archivo GENERADO por packages/contracts/scripts/generar_ts.mjs (pnpm contracts:ts).
 * No editar a mano: cambiar el JSON Schema en packages/contracts/schemas/ y regenerar.
 */

export type Uuid = string;
export type Item = {
  id: Uuid;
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
  objetivo_tipo: "vehiculo" | "reporte" | "clasificacion" | "hecho" | "score" | "senal";
  objetivo_id: Uuid | null;
  objetivo_clave: Clave | null;
  objetivo_evidencia_id: Uuid | null;
  /**
   * Quién hizo la sugerencia evaluada; la fija el servidor desde el objetivo.
   */
  fuente:
    | "ocr"
    | "analisis"
    | "declarado"
    | "dispositivo"
    | "vlm"
    | "motor_reglas"
    | "neurocnt"
    | "neurocnt_percepcion"
    | "pixelguard"
    | "contexto"
    | "sistema";
  veredicto: "correcto" | "incorrecto" | "parcial" | "no_evaluable";
  /**
   * Sugerencia del sistema copiada por el servidor al registrar; null en placa y cuando no había valor.
   */
  valor_sistema:
    | ValorTipo
    | ValorColor
    | ValorMarca
    | ValorVehiculo
    | ValorInfraccion
    | ValorDato
    | ValorIndeterminado
    | ValorAutenticidad
    | null;
  valor_corregido:
    | ValorPlaca
    | ValorIlegible
    | ValorTipo
    | ValorColor
    | ValorMarca
    | ValorVehiculo
    | ValorNinguno
    | ValorInfraccion
    | ValorDato
    | ValorIndeterminado
    | ValorAutenticidad
    | null;
  /**
   * Distancia de edición entre la placa leída por el OCR y la corregida (0 a 6); null fuera de placa o sin placa en alguno de los dos lados.
   */
  placa_distancia: number | null;
  /**
   * Si la placa leída por el OCR tenía la forma de una placa colombiana; null fuera de placa.
   */
  placa_forma_valida: boolean | null;
  comentario: string | null;
  es_propia: boolean;
  /**
   * false cuando otra retroalimentación la reemplazó.
   */
  vigente: boolean;
  reemplaza_id: Uuid | null;
  creado_en: string;
  anonimizada: boolean;
};
export type Clave = string;

/**
 * Retroalimentación del equipo sobre un expediente: salida de public.retroalimentaciones_reporte(p_reporte_id), que solo ejecutan validación y administración con cuenta. Incluye la de todo el equipo, vigente y reemplazada, sin identificar a la persona: es_propia distingue lo propio («Tú») de lo de otra persona del equipo. id solo sirve para reemplazar una retroalimentación propia (reemplaza_id de retroalimentacion_solicitud.v1). valor_sistema es la copia que el servidor tomó de la sugerencia al registrar y es null en placa (la placa del sistema no se copia; placa_distancia y placa_forma_valida resumen la diferencia). La placa corregida y el comentario quedan en null cuando la retención anonimiza el reporte (anonimizada). Esta salida lleva la placa corregida por el equipo: no se publica fuera del backoffice.
 */
export interface RetroalimentacionExpedienteV1 {
  version: 1;
  reporte_id: Uuid;
  generado_en: string;
  /**
   * Orden: creado_en ascendente e id ascendente.
   *
   * @maxItems 2000
   */
  items: Item[];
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
export interface ValorVehiculo {
  vehiculo_id: Uuid;
}
export interface ValorInfraccion {
  codigo: string;
  literal: string | null;
}
/**
 * Valor de un hecho visual, de una señal o de un dato del contexto (texto de catálogo, número o booleano).
 */
export interface ValorDato {
  valor: string | number | boolean;
}
export interface ValorIndeterminado {
  indeterminado: true;
}
export interface ValorAutenticidad {
  autenticidad: "autentica" | "manipulada" | "no_determinable";
}
export interface ValorPlaca {
  placa: string;
}
export interface ValorIlegible {
  ilegible: true;
}
export interface ValorNinguno {
  ninguno: true;
}

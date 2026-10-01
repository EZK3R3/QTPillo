/* eslint-disable */
/**
 * Archivo GENERADO por packages/contracts/scripts/generar_ts.mjs (pnpm contracts:ts).
 * No editar a mano: cambiar el JSON Schema en packages/contracts/schemas/ y regenerar.
 */

/**
 * Casos parecidos ya decididos por el equipo: salida de public.casos_parecidos(p_reporte_id, p_origen), que ejecutan validación y administración con cuenta y qtpillo_worker. Compara la firma estructurada de la propuesta vigente del reporte con los otros reportes del mismo origen (DA-67) cuya última decisión es aprobar o rechazar, nivel por nivel: 1 (código, literal, fuente, tipo de vehículo y hechos clave), 2 (código, literal y tipo de vehículo) y 3 (código), y responde con el primer nivel que reúne k casos, k = greatest(5, k_minimo de mapa_calor). Cada resultado agrupa los casos por la última decisión; los grupos con menos de k casos se suman en otros (casos = suma de resultados + otros). Sin propuesta o sin k casos en ningún nivel, la respuesta va suprimida. Es una referencia del equipo, no evidencia del caso: sin ids, placas, fechas, textos ni coordenadas.
 */
export type CasosParecidosV1 = {
  version: 1;
  origen: "real" | "simulado";
  /**
   * Mínimo de casos por nivel y por resultado publicado.
   */
  k: number;
  suprimido: boolean;
  /**
   * sin_propuesta: el reporte no tiene una propuesta con código; casos_insuficientes: ningún nivel reúne k casos. null si no está suprimida.
   */
  motivo_supresion: ("sin_propuesta" | "casos_insuficientes") | null;
  /**
   * Nivel de la firma que reunió k casos; null si está suprimida.
   */
  nivel: (1 | 2 | 3) | null;
  /**
   * Firma de la propuesta con la que se buscó, recortada al nivel: en 2 sin fuente ni hechos; en 3 solo el código. null si está suprimida.
   */
  firma: Firma | null;
  /**
   * Casos parecidos del nivel; null si está suprimida.
   */
  casos: number | null;
  /**
   * Grupos de al menos k casos por última decisión, de mayor a menor n: aprobar con el código y el literal confirmados, rechazar con la categoría del motivo.
   *
   * @maxItems 50
   */
  resultados: Resultado[];
  /**
   * Casos de los grupos con menos de k casos.
   */
  otros: number;
  generado_en: string;
};
export type Codigo = string;
export type Literal = string | null;
export type Resultado = {
  accion: "aprobar" | "rechazar";
  codigo: Codigo | null;
  literal: Literal;
  categoria_motivo:
    | (
        | "evidencia_insuficiente"
        | "fraude_sospechado"
        | "no_es_infraccion"
        | "duplicado"
        | "datos_incompletos"
        | "fuera_de_jurisdiccion"
        | "otro"
      )
    | null;
  n: number;
};

export interface Firma {
  codigo: Codigo;
  literal: Literal;
  fuente: ("vlm" | "motor_reglas" | "neurocnt") | null;
  tipo_vehiculo: ("carro" | "moto" | "taxi" | "bus" | "camion" | "bicicleta" | "otro") | null;
  /**
   * Hechos clave de la propuesta (clave de public.hechos_catalogo y su valor), sin repetir clave.
   *
   * @maxItems 5
   */
  hechos: {
    clave: string;
    valor: string | number | boolean;
  }[];
}

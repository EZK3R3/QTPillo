/* eslint-disable */
/**
 * Archivo GENERADO por packages/contracts/scripts/generar_ts.mjs (pnpm contracts:ts).
 * No editar a mano: cambiar el JSON Schema en packages/contracts/schemas/ y regenerar.
 */

/**
 * Metas del reto que el tablero compara con la ultima corrida de evaluacion. Cada meta nombra la misma familia, metrica y dimension que public.evaluacion_resultados, el objetivo y el sentido de mejora. La metrica debe pertenecer a su familia y el objetivo de una tasa no supera 1. La combinacion familia, metrica, dimension_tipo y dimension_valor no se repite; JSON Schema no puede expresarlo y lo comprueba quien publica. Se publica con public.publicar_configuracion bajo la clave metas_reto.
 */
export interface MetasRetoV1 {
  version: 1;
  /**
   * @minItems 1
   * @maxItems 64
   */
  metas: {
    familia: "fraude" | "clasificacion" | "ocr" | "latencia" | "integridad" | "guardrails" | "cobertura";
    metrica:
      | "precision"
      | "recall"
      | "f1"
      | "accuracy"
      | "exactitud"
      | "p50_ms"
      | "p95_ms"
      | "tasa_integridad"
      | "tasa_deteccion"
      | "tasa_desviacion"
      | "tasa_real";
    dimension_tipo: "total" | "categoria" | "codigo" | "etapa";
    dimension_valor: string;
    objetivo: number;
    sentido: "mayor_mejor" | "menor_mejor";
    /**
     * De donde sale el objetivo (documento o rubrica); null si no se declara.
     */
    fuente: string | null;
  }[];
}

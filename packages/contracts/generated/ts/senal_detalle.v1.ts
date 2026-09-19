/* eslint-disable */
/**
 * Archivo GENERADO por packages/contracts/scripts/generar_ts.mjs (pnpm contracts:ts).
 * No editar a mano: cambiar el JSON Schema en packages/contracts/schemas/ y regenerar.
 */

/**
 * Contexto estructurado y reproducible de una senal (antifraude.senales_antifraude.detalle). additionalProperties=false cierra el dominio: ninguna clave de datos personales puede colarse. El CHECK acota ademas el tamano a 4 KB. Incluye confianza de la medicion, origen_dato, distancia_estacion_km y no_evaluable.
 */
export interface SenalDetalleV1 {
  evidencia_similar_id?: string;
  reporte_similar_id?: string;
  hamming?: number;
  umbral?: number;
  similitud?: number;
  revision_modelo?: string;
  estado_detector?: "evaluada" | "no_evaluable" | "desactivada" | "abstencion" | "fallida";
  causa?: string | null;
  modo?: "shadow" | "desactivado";
  pipeline?: string;
  productor_id?: string;
  /**
   * @maxItems 4
   */
  categorias?: ("moire" | "cuadricula_pixeles" | "bandas_refresco" | "reflejos")[];
  duracion_ms?: number;
  vistas_validas?: number;
  /**
   * @maxItems 5
   */
  candidatos?: {
    evidencia_similar_id: string;
    reporte_similar_id: string;
    similitud: number;
  }[];
  modelo?: string;
  elevacion_solar_deg?: number;
  azimut_deg?: number;
  esperado?: string;
  observado?: string;
  lat_exif?: number;
  lon_exif?: number;
  distancia_m?: number;
  peak_strength?: number;
  periodicidad?: number;
  banding?: number;
  glare?: number;
  /**
   * @maxItems 5
   */
  features_top5?: unknown[][];
  score_global?: number;
  confiabilidad?: number;
  mapa_evidencia_id?: string;
  area_sospechosa_pct?: number;
  presente?: boolean;
  valida?: boolean;
  emisor?: string;
  claim_generator?: string;
  fuente?: string;
  nota?: string;
  /**
   * Cuanto vale la MEDICION que produjo la senal, en 0-1. Es un eje independiente del puntaje: puntaje dice cuanto sospecha la senal, confianza dice cuanto se puede fiar uno del dato con el que sospecha. Open-Meteo consultado a 40 km de la estacion mas cercana no vale lo mismo que a 2 km.
   */
  confianza?: number;
  /**
   * Si el valor vino de la fuente real o de un mock. Redundante con analisis.origen_dato cuando toda la corrida es igual, y necesario cuando no lo es.
   */
  origen_dato?: "real" | "simulado";
  /**
   * Distancia a la estacion meteorologica que respondio; es lo que justifica la confianza de clima_coherente.
   */
  distancia_estacion_km?: number;
  /**
   * La senal se intento y no se pudo determinar. Distinto de no haberla intentado, que se registra en scores.senales_omitidas.
   */
  no_evaluable?: boolean;
  /**
   * Identidad externa exacta del servicio remoto que produjo la senal (p. ej. innti-dev). No incluye URL, credenciales ni ruta.
   */
  servicio?: string;
  /**
   * Version del prompt fijo con el que se obtuvo la medicion. Cambiarla exige nueva revision del productor.
   */
  prompt_version?: string;
  /**
   * Categorias generales devueltas por el servicio remoto. No contiene texto libre del modelo.
   *
   * @maxItems 8
   */
  categorias_ia?: string[];
  /**
   * Vocabulario forense cerrado de la localizacion CAT-Net. Nunca texto libre del modelo.
   *
   * @maxItems 2
   */
  categorias_forenses?: ("splicing" | "copy_move")[];
  /**
   * Semantica fija con la que se resume el mapa por pixel en un unico indicador continuo.
   */
  indicador_agregacion?: "percentil_99";
  /**
   * Unico formato evaluable por CAT-Net: recomprimir otro formato fabricaria la huella medida.
   */
  formato_entrada?: "jpeg";
  /**
   * SHA-256 exacto de los pesos autorizados que produjeron la medicion.
   */
  revision_pesos_sha256?: string;
}

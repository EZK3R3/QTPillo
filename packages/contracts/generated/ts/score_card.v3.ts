/* eslint-disable */
/**
 * Archivo GENERADO por packages/contracts/scripts/generar_ts.mjs (pnpm contracts:ts).
 * No editar a mano: cambiar el JSON Schema en packages/contracts/schemas/ y regenerar.
 */

export type DecisionUmbral = "descartar" | "revisar" | "aceptar";
export type Uuid = string;
export type ProbabilidadONulo = null | number;
/**
 * Una fila de antifraude.senales_antifraude sin ids de fila. Si estado_evaluacion no es evaluada: puntaje, valor y valor_bool son null, peso es 0 y motivo_omision es obligatorio.
 */
export type Senal = {
  clave: ClaveSenal;
  familia: Familia;
  estado_evaluacion: "evaluada" | "shadow" | "omitida" | "fallida";
  motivo_omision: null | MotivoOmision;
  valor: number | null;
  valor_bool: boolean | null;
  puntaje: null | number;
  /**
   * Confianza de la MEDICION, eje independiente del puntaje.
   */
  confianza: null | number;
  /**
   * familia.peso x senal.peso de pesos_senales.
   */
  peso_nominal: number;
  /**
   * Peso efectivo tras renormalizar entre las senales evaluadas de la evidencia; 0 si no evaluada.
   */
  peso: number;
  /**
   * round(puntaje x peso, 2).
   */
  contribucion: number;
  /**
   * round((100 - puntaje) x peso, 2): cuanto le costo esta senal al score.
   */
  penalizacion: number;
  umbral_aplicado: number | null;
  modelo_id: string | null;
  explicacion: string;
  /**
   * Mapa forense generado por la senal, si lo hay.
   */
  evidencia_salida_id: null | string;
  detalle?: {
    evidencia_similar_id?: string;
    reporte_similar_id?: string;
    hamming?: number;
    umbral?: number;
    similitud?: number;
    estado_detector?: "evaluada" | "no_evaluable" | "desactivada" | "abstencion" | "fallida";
    causa?: string | null;
    modo?: "shadow" | "desactivado";
    pipeline?: string;
    productor_id?: string;
    revision_modelo?: string;
    origen_dato?: "real" | "simulado";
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
    /**
     * @maxItems 2
     */
    categorias_forenses?: ("splicing" | "copy_move")[];
    indicador_agregacion?: "percentil_99";
    formato_entrada?: "jpeg";
    revision_pesos_sha256?: string;
    presente?: boolean;
    valida?: boolean;
    emisor?: string;
    claim_generator?: string;
    fuente?: string;
    nota?: string;
    confianza?: number;
    distancia_estacion_km?: number;
    no_evaluable?: boolean;
  };
};
export type ClaveSenal = string;
export type Familia =
  | "metadatos"
  | "gps_hora"
  | "contexto"
  | "duplicado"
  | "recaptura"
  | "ia_generada"
  | "splicing"
  | "procedencia"
  | "hash_cliente"
  | "calidad"
  | "captura";
export type MotivoOmision =
  | "sin_sospecha_previa"
  | "fuente_externa_no_disponible"
  | "dato_ausente"
  | "no_aplica"
  | "observacion_visual_ausente"
  | "desactivada_por_configuracion"
  | "senal_inactiva"
  | "recurso_no_accesible"
  | "error_modelo";
export type UuidONulo = null | string;

/**
 * Snapshot congelado del desglose explicable del score de un reporte. Es redundante con antifraude.senales_antifraude y antifraude.scores_evidencia A PROPOSITO: esas tablas son la fuente auditable, este es la vista congelada y transportable que consumen la API, el backoffice y el MCP sin rehacer el join. Declara el perfil de ejecucion que lo produjo, un bloque por evidencia (cada foto con sus senales, vetos y omitidas) y el resumen de la agregacion que convierte los scores por evidencia en el score del reporte. Valida antifraude.scores.score_card.
 */
export interface ScoreCardV3 {
  version: 3;
  score: number;
  score_bruto: number;
  decision_umbral: DecisionUmbral;
  umbral_bajo: number;
  umbral_alto: number;
  /**
   * antifraude.perfiles_ejecucion.id con el que corrio el analisis.
   */
  perfil_id: string;
  perfil_clave: string;
  /**
   * true solo si el perfil tiene calibracion_id. Sin calibracion el score es una heuristica ordenada, no una probabilidad.
   */
  calibrado: boolean;
  /**
   * Maximo entre las evidencias; null si ninguna senal de la familia duplicado se evaluo.
   */
  probabilidad_plagio: null | number;
  /**
   * Null salvo que calibrado sea true.
   */
  probabilidad_fraude: null | number;
  /**
   * true cuando las evidencias no se ponen de acuerdo (promedio - minimo > divergencia_max_puntos del perfil). Siempre false con una sola evidencia.
   */
  revision_sugerida: boolean;
  /**
   * Evidencia cuyo score fijo el minimo.
   */
  evidencia_determinante_id: null | string;
  /**
   * @minItems 1
   * @maxItems 3
   */
  evidencias: {
    evidencia_id: Uuid;
    orden: number;
    score: number;
    /**
     * Suma de las contribuciones de las senales evaluadas de ESTA evidencia, con pesos renormalizados a 1,00.
     */
    score_bruto: number;
    decision_umbral: DecisionUmbral;
    probabilidad_plagio: ProbabilidadONulo;
    senales_evaluadas: number;
    /**
     * Media de confianza de las senales evaluadas que la declaran; null si ninguna.
     */
    confianza_media: null | number;
    /**
     * @minItems 1
     * @maxItems 32
     */
    senales: Senal[];
    /**
     * @maxItems 17
     */
    vetos: Veto[];
    /**
     * @maxItems 32
     */
    omitidas: Omitida[];
  }[];
  agregacion: {
    metodo: "minimo_con_consenso";
    /**
     * Promedio de los scores por evidencia.
     */
    promedio: number;
    /**
     * promedio - minimo. Se compara contra divergencia_max_puntos del perfil.
     */
    divergencia: number;
    revision_sugerida: boolean;
    evidencia_determinante_id: UuidONulo;
  };
  /**
   * Union de los vetos de todas las evidencias; cada elemento dice en cual evidencia se disparo.
   *
   * @maxItems 51
   */
  vetos: VetoReporte[];
  /**
   * Union sin repetir de las senales omitidas en alguna evidencia.
   *
   * @maxItems 32
   */
  omitidas: Omitida[];
  /**
   * Total de filas de senales evaluadas sumando todas las evidencias.
   */
  senales_evaluadas: number;
  /**
   * Senales activas del catalogo cuando corrio el analisis.
   */
  senales_catalogo: number;
}
export interface Veto {
  clave: ClaveSenal;
  valor: number;
  umbral_veto: number;
  tope_score: number;
  operador: "gte" | "lte";
}
export interface Omitida {
  clave: ClaveSenal;
  motivo: MotivoOmision;
}
export interface VetoReporte {
  clave: ClaveSenal;
  evidencia_id: Uuid;
  valor: number;
  umbral_veto: number;
  tope_score: number;
  operador: "gte" | "lte";
}

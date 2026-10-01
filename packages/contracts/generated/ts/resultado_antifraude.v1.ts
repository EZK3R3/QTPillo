/* eslint-disable */
/**
 * Archivo GENERADO por packages/contracts/scripts/generar_ts.mjs (pnpm contracts:ts).
 * No editar a mano: cambiar el JSON Schema en packages/contracts/schemas/ y regenerar.
 */

export type Uuid = string;
/**
 * Misma forma que score_card.v3 $defs/senal mas detalle (senal_detalle.v1). Se duplica en vez de referenciarse porque additionalProperties=false no admite extension por allOf. Si estado_evaluacion no es evaluada: puntaje, valor y valor_bool son null, peso es 0 y motivo_omision es obligatorio.
 */
export type Senal = {
  clave: ClaveSenal;
  familia: Familia;
  estado_evaluacion: "evaluada" | "shadow" | "omitida" | "fallida";
  motivo_omision: null | MotivoOmision;
  valor: number | null;
  valor_bool: boolean | null;
  puntaje: null | number;
  confianza: ProbabilidadONulo;
  peso_nominal: number;
  peso: number;
  contribucion: number;
  penalizacion: number;
  umbral_aplicado: number | null;
  modelo_id: string | null;
  explicacion: string;
  evidencia_salida_id: UuidONulo;
  detalle: SenalDetalleV1;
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
export type ProbabilidadONulo = null | number;
export type UuidONulo = null | string;
export type DecisionUmbral = "descartar" | "revisar" | "aceptar";
export type InstanteONulo = null | string;

/**
 * Contrato de salida del modulo anti-fraude (PixelGuard, packages/pixelguard): todo lo que una corrida del motor produce para un analisis, en un solo objeto puro y sin acceso a la base. El worker (services/worker) lo recibe y lo persiste tal cual: evidencias[].senales en antifraude.senales_antifraude (una fila por evidencia y senal, replicando por evidencia las de ambito reporte), evidencias[] en antifraude.scores_evidencia, la raiz en antifraude.scores, etapas en public.analisis_etapas, embeddings en antifraude.evidencia_embeddings y artefactos en public.evidencias derivadas. Los triggers de la base recomputan las sumas y el minimo: este contrato fija la FORMA, la base verifica la aritmetica. No lo valida ningun CHECK de Postgres; lo validan el modulo al emitirlo y el worker al recibirlo (Pydantic generado).
 */
export interface ResultadoAntifraudeV1 {
  version: 1;
  /**
   * Perfil de ejecucion con el que corrio el motor; debe ser el de analisis.perfil_ejecucion_id.
   */
  perfil_id: string;
  /**
   * real si todas las fuentes externas respondieron de verdad; simulado si alguna vino de un mock. Las vistas de metricas filtran por real.
   */
  origen_dato: "real" | "simulado";
  /**
   * @minItems 1
   * @maxItems 3
   */
  evidencias: {
    evidencia_id: Uuid;
    /**
     * @minItems 1
     * @maxItems 32
     */
    senales: Senal[];
    /**
     * Suma de contribucion de las senales evaluadas de esta evidencia (pesos renormalizados a 1,00).
     */
    score_bruto: number;
    /**
     * min(score_bruto, tope_score de los vetos aplicados).
     */
    score: number;
    decision_umbral: DecisionUmbral;
    probabilidad_plagio: ProbabilidadONulo;
    /**
     * @maxItems 17
     */
    vetos_aplicados: Veto[];
    /**
     * @maxItems 32
     */
    senales_omitidas: Omitida[];
    senales_evaluadas: number;
    confianza_media: ProbabilidadONulo;
  }[];
  agregacion: {
    metodo: "minimo_con_consenso";
    promedio: number;
    divergencia: number;
    revision_sugerida: boolean;
    evidencia_determinante_id: UuidONulo;
  };
  /**
   * Minimo de evidencias[].score.
   */
  score: number;
  /**
   * Minimo de evidencias[].score_bruto.
   */
  score_bruto: number;
  decision_umbral: DecisionUmbral;
  revision_sugerida: boolean;
  evidencia_determinante_id: UuidONulo;
  /**
   * Maximo de evidencias[].probabilidad_plagio; null si todas null.
   */
  probabilidad_plagio: null | number;
  /**
   * Null salvo que el perfil tenga calibracion. Score no es probabilidad sin calibracion.
   */
  probabilidad_fraude: null | number;
  /**
   * @minItems 1
   * @maxItems 17
   */
  etapas: {
    etapa:
      | "integridad"
      | "exif_gps"
      | "contexto"
      | "duplicados"
      | "recaptura"
      | "ia_generada"
      | "splicing"
      | "redaccion"
      | "deteccion"
      | "ocr_placa"
      | "runt"
      | "motor_reglas"
      | "clasificacion_vlm"
      | "embeddings"
      | "miniatura"
      | "score"
      | "comparador_vehiculo";
    /**
     * Posicion real en esta corrida; el enum no ordena.
     */
    orden: number;
    estado: "pendiente" | "ok" | "fallido" | "omitida";
    iniciado_en: InstanteONulo;
    finalizado_en: InstanteONulo;
    /**
     * Obligatorio si estado = omitida; null en cualquier otro estado.
     */
    motivo_omision:
      | null
      | (
          | "sin_sospecha_previa"
          | "fuente_externa_no_disponible"
          | "dato_ausente"
          | "no_aplica"
          | "desactivada_por_configuracion"
          | "senal_bloqueante_no_calculable"
          | "recurso_no_accesible"
        );
    /**
     * Mensaje tecnico sin datos personales ni rutas de archivo.
     */
    error: string | null;
    /**
     * Contadores y latencias de la etapa (por ejemplo candidatos_phash, latencia_modelo_ms). Solo escalares: nunca imagenes, placas ni texto libre largo.
     */
    metricas: {
      [k: string]: number | boolean | null | string | undefined;
    };
    /**
     * Claves de las senales que esta etapa no pudo producir.
     *
     * @maxItems 32
     */
    senales_omitidas: ClaveSenal[];
    /**
     * Claves de las Senales que esta etapa no pudo producir por fallo del productor (timeout, salida invalida, fallo del modelo o recurso inaccesible).
     *
     * @maxItems 32
     */
    senales_fallidas: ClaveSenal[];
    /**
     * Trazabilidad de cada productor ejecutado en esta etapa: identificador, modelo, categoria de fallo (null si exitoso), duracion e intento global.
     *
     * @maxItems 16
     */
    trazabilidad: {
      productor_id: string;
      modelo_id: UuidONulo;
      /**
       * null si el productor tuvo exito; uno de los valores del enum si fallo.
       */
      categoria_fallo: null | ("timeout" | "salida_invalida" | "fallo_productor" | "recurso_inaccesible");
      /**
       * Duracion de la invocacion del productor en milisegundos.
       */
      duracion_ms: number;
      /**
       * Numero de intento global (1..3) en el que se ejecuto el productor.
       */
      intento: number;
    }[];
  }[];
  /**
   * @maxItems 3
   */
  embeddings: {
    evidencia_id: Uuid;
    modelo_id: Uuid;
    revision_modelo: string;
    /**
     * @minItems 768
     * @maxItems 768
     */
    embedding: number[];
  }[];
  /**
   * Archivos derivados que el motor ya escribio en el bucket evidencias-derivadas y que el worker registra como public.evidencias con derivada_de = evidencia_id.
   *
   * @maxItems 12
   */
  artefactos: {
    /**
     * Evidencia original de la que deriva.
     */
    evidencia_id: string;
    tipo: "redactada" | "miniatura" | "mapa_forense";
    ruta_storage: string;
    sha256: string;
    mime: "image/jpeg" | "image/png" | "image/webp" | "image/heic";
    tamano_bytes: number;
    ancho_px: number;
    alto_px: number;
    /**
     * Modelo que genero el artefacto; null solo para miniatura.
     */
    modelo_id: null | string;
    /**
     * Regiones difuminadas en una redactada, en el formato canonico de regiones_redactadas.v1: objetos {tipo: rostro|placa, bbox normalizada 0..1 del formato NeuralMask [x,y,w,h]}; null en los demas tipos.
     */
    regiones_redactadas:
      | null
      | {
          tipo: "rostro" | "placa";
          /**
           * @minItems 4
           * @maxItems 4
           */
          bbox: number[];
        }[];
  }[];
}
/**
 * Contexto reproducible de la medicion; va a senales_antifraude.detalle (maximo 4 KB).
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

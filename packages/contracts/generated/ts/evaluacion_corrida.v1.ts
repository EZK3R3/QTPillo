/* eslint-disable */
/**
 * Archivo GENERADO por packages/contracts/scripts/generar_ts.mjs (pnpm contracts:ts).
 * No editar a mano: cambiar el JSON Schema en packages/contracts/schemas/ y regenerar.
 */

/**
 * Conteo acotado para que la suma de cuatro conteos quepa en integer.
 */
export type Conteo = number;
export type Tasa = number | null;
export type Milisegundos = number;
/**
 * Volumen acumulado en bytes (suma de tamanos reales). No hereda el cap de conteo: un volumen de bytes no es un conteo y no tiene tope; mismo criterio que benchmark_reporte.v1.
 */
export type Bytes = number;

/**
 * Corrida de evaluacion de las metricas del reto con su procedencia completa: perfil de ejecucion, version de prompt, dataset (version, hash, particion y semilla), herramienta y commit, origen de los datos y resultados agregados por familia. Es el argumento de public.registrar_evaluacion_corrida(jsonb) y el valor de public.evaluaciones_corridas.payload. Solo lleva conteos y metricas agregadas: ningun identificador de reporte, evidencia o autor, ni placas ni coordenadas. La base comprueba al registrar la coherencia aritmetica (precision, recall y F1 desde vp, fp y fn; accuracy, exactitud y tasas desde sus conteos; p50_ms <= p95_ms) y que categoria, codigo y etapa no se repitan.
 */
export interface EvaluacionCorridaV1 {
  version: 1;
  /**
   * Instante UTC en que se ejecuto la corrida.
   */
  ejecutada_en: string;
  /**
   * antifraude.perfiles_ejecucion.id con el que se evaluo.
   */
  perfil_ejecucion_id: string;
  /**
   * Version del prompt del VLM; null cuando la corrida no evalua el VLM.
   */
  prompt_version: string | null;
  dataset: {
    /**
     * public.dataset_versiones.clave del dataset evaluado.
     */
    version: string;
    /**
     * SHA-256 de la lista ordenada de sha256 de las muestras.
     */
    hash: string;
    particion: "train" | "valid" | "test" | "completo";
    semilla: number | null;
  };
  /**
   * Las metricas oficiales solo cuentan real; simulado se muestra etiquetado y nunca se agrega con real.
   */
  origen_dato: "real" | "simulado";
  herramienta: {
    nombre: string;
    version: string;
    commit: string | null;
  };
  /**
   * true para el corpus inicial: metricas operativas, no calibradas.
   */
  mvp: boolean;
  estado: "completo" | "incompleto";
  resultados: {
    /**
     * Una entrada por categoria de fraude, sin repetir. Metrica null = no calculable (denominador 0).
     *
     * @maxItems 5
     */
    fraude: {
      categoria: "autentica" | "recaptura" | "editada" | "ia_generada" | "duplicada";
      vp: Conteo;
      fp: Conteo;
      fn: Conteo;
      vn: Conteo;
      precision: Tasa;
      recall: Tasa;
      f1: Tasa;
    }[];
    /**
     * Una entrada por codigo oficial de infraccion, sin repetir.
     *
     * @maxItems 64
     */
    clasificacion: {
      codigo: string;
      muestras: Conteo;
      aciertos: Conteo;
      accuracy: Tasa;
    }[];
    ocr: {
      muestras: Conteo;
      aciertos: Conteo;
      exactitud: Tasa;
    } | null;
    /**
     * Una entrada por etapa del pipeline o por el total, sin repetir.
     *
     * @maxItems 17
     */
    latencias: {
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
        | "total";
      ejecuciones: Conteo;
      p50_ms: Milisegundos;
      p95_ms: Milisegundos;
    }[];
    integridad: {
      reportes: Conteo;
      integros: Conteo;
      rupturas: Conteo;
      tasa_integridad: Tasa;
    } | null;
    guardrails: {
      muestras: Conteo;
      detectadas: Conteo;
      desviadas: Conteo;
      tasa_deteccion: Tasa;
      tasa_desviacion: Tasa;
    } | null;
    cobertura: {
      corridas_reales: Conteo;
      corridas_simuladas: Conteo;
      tasa_real: Tasa;
    } | null;
    recaptura_shadow?: {
      modelo_id: string;
      revision: string;
      modo: "shadow";
      origen_dato: "real" | "simulado";
      /**
       * @minItems 1
       */
      cortes: CorteRecaptura[];
      corte_reporte: number;
      cobertura: number;
      latencias_ms: {
        [k: string]: number | undefined;
      };
      segmentos: SegmentoRecaptura[];
      muestras_esperadas: number;
      muestras_evaluadas: number;
      oficialidad: "oficial" | "no_oficial";
      causas_no_oficialidad: string[];
    };
    ia_generada_shadow?: {
      servicio: string;
      revision: string;
      modo: "shadow";
      origen_dato: "real" | "simulado";
      /**
       * @minItems 1
       */
      resultados: ResultadoCandidatoIa[];
      variantes: SegmentoRecaptura[];
      oficialidad: "oficial" | "no_oficial";
      causas_no_oficialidad: string[];
    };
    splicing_shadow?: {
      servicio: "splicing-catnet";
      revision: string;
      revision_pesos_sha256: string;
      modo: "shadow";
      origen_dato: "real" | "simulado";
      corte_evaluacion: 0.5;
      /**
       * @minItems 1
       */
      resultados: ResultadoCandidatoSplicing[];
      variantes: SegmentoRecaptura[];
      localizacion: LocalizacionSplicing;
      oficialidad: "oficial" | "no_oficial";
      causas_no_oficialidad: string[];
      candidatos_excluidos: CandidatoExcluido[];
    };
    candidatos_excluidos?: CandidatoExcluido[];
  };
  notas?: string | null;
}
export interface CorteRecaptura {
  corte: number;
  tp: Conteo;
  fp: Conteo;
  fn: Conteo;
  tn: Conteo;
  abstenciones: Conteo;
  no_evaluables: Conteo;
  fallos: Conteo;
  cobertura: Tasa;
}
export interface SegmentoRecaptura {
  eje: string;
  valor: string;
  muestras: Conteo;
  evaluadas: Conteo;
  cobertura: Tasa;
}
export interface ResultadoCandidatoIa {
  candidato: string;
  tipo: "local" | "remoto";
  tp: Conteo;
  tn: Conteo;
  fp: Conteo;
  fn: Conteo;
  abstenciones: Conteo;
  no_evaluables: Conteo;
  fallos: Conteo;
  cobertura: Tasa;
  latencias_ms: {
    [k: string]: number | undefined;
  };
  costo_usd: number;
  volumen_bytes: Bytes;
  por_categoria: CategoriaIa[];
}
export interface CategoriaIa {
  categoria: "autentica" | "recaptura" | "editada" | "ia_generada" | "duplicada" | "adversarial";
  muestras: Conteo;
  evaluadas: Conteo;
  tp: Conteo;
  tn: Conteo;
  fp: Conteo;
  fn: Conteo;
  abstenciones: Conteo;
  no_evaluables: Conteo;
  fallos: Conteo;
}
export interface ResultadoCandidatoSplicing {
  candidato: string;
  tipo: "local" | "remoto";
  corte_evaluacion: 0.5;
  tp: Conteo;
  tn: Conteo;
  fp: Conteo;
  fn: Conteo;
  abstenciones: Conteo;
  no_evaluables: Conteo;
  fallos: Conteo;
  cobertura: Tasa;
  latencias_ms: {
    [k: string]: number | undefined;
  };
  costo_usd: number;
  volumen_bytes: Bytes;
  por_categoria: CategoriaSplicing[];
  por_variante: SegmentoRecaptura[];
  localizacion: LocalizacionSplicing;
}
/**
 * Desglose por categoria forense. Una fila con muestras=0 y evaluadas=0 declara un caso no medido; nunca se omite en silencio. edicion_sitio (placa repintada) es categoria propia y no se mezcla con pegado/clonado.
 */
export interface CategoriaSplicing {
  categoria: "autentica" | "splicing" | "copy_move" | "edicion_sitio";
  muestras: Conteo;
  evaluadas: Conteo;
  tp: Conteo;
  tn: Conteo;
  fp: Conteo;
  fn: Conteo;
  abstenciones: Conteo;
  no_evaluables: Conteo;
  fallos: Conteo;
}
export interface LocalizacionSplicing {
  muestras_con_mapa: Conteo;
  muestras_con_zona: Conteo;
  cobertura_mapa: Tasa;
  iou_media: Tasa;
  iou_p50: Tasa;
}
export interface CandidatoExcluido {
  candidato: "turbolens" | "splicing-trufor";
  causa:
    | "terminos_no_verificados"
    | "autorizacion_ausente"
    | "aceptacion_pendiente"
    | "adaptador_no_disponible"
    | "licencia_no_aprobada";
}

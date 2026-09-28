/* eslint-disable */
/**
 * Archivo GENERADO por packages/contracts/scripts/generar_ts.mjs (pnpm contracts:ts).
 * No editar a mano: cambiar el JSON Schema en packages/contracts/schemas/ y regenerar.
 */

/**
 * Reporte canónico de una corrida de benchmark reproducible de PixelGuard. Describe QUÉ versión se midió, EN QUÉ partición, POR QUÉ candidato y CON QUÉ métricas. NO incluye imágenes, placas ni coordenadas: el reporte es el resumen AGREGADO, no el detalle reproducible (el detalle vive en antifraude.calibracion_senales y antifraude.scores_evidencia). additionalProperties=false cierra el dominio y evita que campos sensibles (rutas, ids de evidencia) se cuelen sin querer.
 */
export interface BenchmarkReporteV1 {
  version: 1;
  /**
   * Clave de dataset_versiones.clave sobre la que se corrió el benchmark.
   */
  dataset_version: string;
  /**
   * SHA-256 de la lista ORDENADA de sha256 de las muestras. Es lo que vuelve a este reporte REPRODUCIBLE: idéntico dataset_hash implica universo comparable.
   */
  dataset_hash: string;
  /**
   * Partición evaluada. Por contrato, las métricas entregadas siempre son sobre test; train/valid aparecen en reportes de calibración, no de resultados finales.
   */
  particion: "train" | "valid" | "test" | "completo";
  /**
   * Semilla del split, identica a dataset_version.semilla.
   */
  semilla: number | null;
  /**
   * Resultados por cada candidato evaluado. Una corrida típica incluye el modelo oficial + 1..2 baselines.
   */
  candidatos: {
    /**
     * Identificador del candidato (e.g. claude-haiku-4-5, baseline_recaptura_v2).
     */
    nombre: string;
    /**
     * Origen de ejecución del candidato. remoto implica registrar_transferencia() ANTES del procesamiento.
     */
    tipo: "local" | "remoto";
    resultados: {
      /**
       * Métricas por una de las 6 categorías. La suma de aciertosa + falsos positivos + falsos negativos DEBE ser la cantidad esperada por categoría.
       */
      por_categoria: {
        categoria: "autentica" | "recaptura" | "editada" | "ia_generada" | "duplicada" | "adversarial";
        muestras: number;
        aciertos: number;
        falsos_positivos: number;
        falsos_negativos: number;
        precision: number;
        recall: number;
        f1: number | null;
      }[];
    };
  }[];
  /**
   * Instante de la corrida (UTC). Es el sello de auditoría del reporte: dos reportes con dataset_hash + semilla idénticos pero fechas distintas son dos corridas comparables.
   */
  fecha: string;
  /**
   * completo solo si TODAS las categorías están representadas con muestras suficientes. incompleto si al menos una categoría quedó con 0 muestras o el agregado no se pudo calcular.
   */
  estado: "completo" | "incompleto";
  /**
   * true solo para el corpus inicial (45 imágenes MVP): indica que las métricas SON operativas, no estadísticas calibradas.
   */
  mvp: boolean;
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
  /**
   * Benchmark gobernado del indicador continuo no calibrado de imagen generada por IA. Describe candidatos, categorias y variantes; nunca declara ganador, umbral ni activacion.
   */
  ia_generada_shadow?: {
    servicio: string;
    revision: string;
    modo: "shadow";
    origen_dato: "real" | "simulado";
    /**
     * @minItems 1
     */
    resultados: ResultadoCandidatoIa[];
    variantes: SegmentoIa[];
    oficialidad: "oficial" | "no_oficial";
    causas_no_oficialidad: string[];
  };
  /**
   * Benchmark gobernado de CAT-Net local (splicing/copy-move) en shadow. Reporta aciertos, localizacion y candidatos excluidos; nunca elige ganador, umbral productivo ni activacion.
   */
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
    variantes: SegmentoSplicing[];
    localizacion: LocalizacionSplicing;
    oficialidad: "oficial" | "no_oficial";
    causas_no_oficialidad: string[];
    candidatos_excluidos: CandidatoExcluido[];
  };
  /**
   * Candidatos que no participaron por causa gobernada y estable.
   */
  candidatos_excluidos?: CandidatoExcluido[];
}
export interface CorteRecaptura {
  corte: number;
  tp: number;
  fp: number;
  fn: number;
  tn: number;
  abstenciones: number;
  no_evaluables: number;
  fallos: number;
  cobertura: number;
}
export interface SegmentoRecaptura {
  eje: string;
  valor: string;
  muestras: number;
  evaluadas: number;
  cobertura: number;
}
export interface ResultadoCandidatoIa {
  candidato: string;
  tipo: "local" | "remoto";
  tp: number;
  tn: number;
  fp: number;
  fn: number;
  abstenciones: number;
  no_evaluables: number;
  fallos: number;
  cobertura: number;
  latencias_ms: {
    [k: string]: number | undefined;
  };
  costo_usd: number;
  volumen_bytes: number;
  por_categoria: CategoriaIa[];
}
export interface CategoriaIa {
  categoria: "autentica" | "recaptura" | "editada" | "ia_generada" | "duplicada" | "adversarial";
  muestras: number;
  evaluadas: number;
  tp: number;
  tn: number;
  fp: number;
  fn: number;
  abstenciones: number;
  no_evaluables: number;
  fallos: number;
}
export interface SegmentoIa {
  eje: string;
  valor: string;
  muestras: number;
  evaluadas: number;
  cobertura: number;
}
export interface ResultadoCandidatoSplicing {
  candidato: string;
  tipo: "local" | "remoto";
  corte_evaluacion: 0.5;
  tp: number;
  tn: number;
  fp: number;
  fn: number;
  abstenciones: number;
  no_evaluables: number;
  fallos: number;
  cobertura: number;
  latencias_ms: {
    [k: string]: number | undefined;
  };
  costo_usd: number;
  volumen_bytes: number;
  por_categoria: CategoriaSplicing[];
  por_variante: SegmentoSplicing[];
  localizacion: LocalizacionSplicing;
}
/**
 * Desglose por categoria forense. Una fila con muestras=0 y evaluadas=0 declara un caso no medido; nunca se omite en silencio. edicion_sitio (placa repintada) es categoria propia y no se mezcla con pegado/clonado.
 */
export interface CategoriaSplicing {
  categoria: "autentica" | "splicing" | "copy_move" | "edicion_sitio";
  muestras: number;
  evaluadas: number;
  tp: number;
  tn: number;
  fp: number;
  fn: number;
  abstenciones: number;
  no_evaluables: number;
  fallos: number;
}
export interface SegmentoSplicing {
  eje: string;
  valor: string;
  muestras: number;
  evaluadas: number;
  cobertura: number;
}
export interface LocalizacionSplicing {
  muestras_con_mapa: number;
  muestras_con_zona: number;
  cobertura_mapa: number;
  iou_media: number | null;
  iou_p50: number | null;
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

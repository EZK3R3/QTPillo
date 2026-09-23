/* eslint-disable */
/**
 * Archivo GENERADO por packages/contracts/scripts/generar_ts.mjs (pnpm contracts:ts).
 * No editar a mano: cambiar el JSON Schema en packages/contracts/schemas/ y regenerar.
 */

/**
 * Orden de las 16 etapas, umbrales de duplicado, compuertas de las etapas condicionales y piso de senales. minimo_senales y familias_obligatorias son la garantia de que un score sobre dos senales NO se emita: seria silencioso y con apariencia de normalidad, que es el peor fallo posible del sistema.
 */
export type PipelineV1 = {
  version: string;
  /**
   * @minItems 1
   * @maxItems 16
   */
  etapas: string[];
  near_dup_umbral?: number;
  phash_hamming_max?: number;
  duplicados_ventana_dias?: number;
  duplicados_limite_candidatos?: number;
  compuertas?: {
    [k: string]: SenalCondicionV1 | undefined;
  };
  minimo_senales?: number;
  familias_obligatorias?: string[];
  /**
   * Configuración para señales determinísticas de captura (clientes compatibles y bandas GPS).
   */
  captura?: {
    /**
     * @minItems 1
     */
    clientes_compatibles: string[];
    /**
     * @minItems 1
     */
    bandas_precision_gps: {
      nombre: string;
      max_m: number;
    }[];
  };
  embeddings?: {
    generacion_timeout_ms: {
      desarrollo: number;
      produccion: number;
    };
    busqueda_timeout_ms: {
      desarrollo: number;
      produccion: number;
    };
  };
  contexto_geotemporal?: {
    version: 1;
    pipeline_version: "contexto-geotemporal.v1";
    precision_gps_max_m: 100;
    captura_futuro_tolerancia_s: 300;
    /**
     * @minItems 1
     */
    calendario_anios_confiables: number[];
    presupuesto_global_ms: {
      desarrollo: 7000;
      produccion: 7000;
    };
    reintento_espera_ms: 250;
    solar: {
      dia_min: 0;
      crepusculo_min: -6;
    };
    open_meteo: Proveedor;
    overpass: Proveedor;
    destinos_permitidos: {
      open_meteo: string[];
      overpass: string[];
    };
  };
  recaptura?: {
    modo: "shadow" | "desactivado";
    revision_autorizada: "recaptura_fft_cpu.v1";
    /**
     * @minItems 1
     * @maxItems 4
     */
    categorias_visibles: ("moire" | "cuadricula_pixeles" | "bandas_refresco" | "reflejos")[];
    timeout_ms_por_evidencia: 500;
    timeout_ms_corrida: 1500;
    licencia_aprobada: true;
  };
  /**
   * Productor remoto gobernado de indicios de imagen generada por IA. Solo shadow o desactivado: este contrato no habilita efecto productivo ni seleccion de reemplazo. La revision `ia-generada.v1` es historica (dada de baja) y `ia-generada.v2` es la vigente; el pin exacto por version de perfil vive en el runtime.
   */
  ia_generada?: {
    modo: "shadow" | "desactivado";
    servicio: "innti-dev";
    revision_autorizada: "innti-dev+prompt:ia-generada.v1" | "innti-dev+prompt:ia-generada.v2";
    prompt_version: "ia-generada.v1" | "ia-generada.v2";
    timeout_ms_por_evidencia: 10000;
    timeout_ms_corrida: 30000;
  };
  /**
   * Productor local CAT-Net v2 aislado de splicing/copy-move. Solo shadow o desactivado: la compuerta de este CA nunca se abre con senales shadow crudas y la activacion productiva queda para CA10.
   */
  splicing?: {
    modo: "shadow" | "desactivado";
    revision_autorizada: "331b8059c3f55efec1d9075de79dd153413f2061";
    pesos_clave: "CAT_full_v2";
    timeout_ms_por_evidencia: 150000;
    timeout_ms_corrida: 450000;
    indicador_agregacion: "percentil_99";
    corte_localizacion: 0.5;
    mapa_max_lado_px: 1024;
    /**
     * @minItems 1
     * @maxItems 2
     */
    categorias_visibles: ("splicing" | "copy_move")[];
  };
};
/**
 * @minItems 1
 * @maxItems 10
 */
export type Clausulas = {
  clave: string;
  operador: "gte" | "lte" | "gt" | "lt" | "eq";
  valor: number;
}[];

/**
 * Compuerta de activacion de una senal condicional. Valida senales_catalogo.condicion y cada entrada de configuraciones('pipeline').compuertas. Sin ella la compuerta viviria solo en el codigo del worker y dejaria de ser auditable: nadie podria responder por que no corrio el forense en un expediente concreto sin leer el fuente de la version desplegada.
 */
export interface SenalCondicionV1 {
  cualquiera?: Clausulas;
  todas?: Clausulas;
}
export interface Proveedor {
  timeout_ms: {
    desarrollo: number;
    produccion: number;
  };
  cache_ttl_s: number;
  cache_max_entries: 512;
  concurrencia_max: number;
  intervalo_minimo_ms: number;
}

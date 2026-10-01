/* eslint-disable */
/**
 * Archivo GENERADO por packages/contracts/scripts/generar_ts.mjs (pnpm contracts:ts).
 * No editar a mano: cambiar el JSON Schema en packages/contracts/schemas/ y regenerar.
 */

export type Dia = string;
export type Conteo = number;
export type Banda = "descartar" | "revisar" | "aceptar";
export type Resultado =
  | "aprobado"
  | "rechazado"
  | "devuelto"
  | "duplicado_humano"
  | "duplicado_ia"
  | "descartado_ia"
  | "en_espera"
  | "en_proceso";
export type CategoriaMotivo =
  | "evidencia_insuficiente"
  | "fraude_sospechado"
  | "no_es_infraccion"
  | "duplicado"
  | "datos_incompletos"
  | "fuera_de_jurisdiccion"
  | "otro";
export type ConteoPositivo = number;
export type Codigo = string;
export type Fuente = "vlm" | "motor_reglas" | "neurocnt";
export type Ms = number | null;
export type Puntaje = number | null;

/**
 * Evaluación continua del motor frente a la decisión humana para la subpestaña Producción de /backoffice/metricas: salida de public.metricas_evaluacion_continua(p_origen, p_desde, p_hasta, p_ciudad_id), que solo ejecutan validador y administrador. Un solo origen por respuesta, nunca mezclado: el origen de un reporte es el origen_dato del análisis de su score vigente y los reportes sin score vigente se cuentan únicamente en universo.sin_origen. Cada bloque se refiere a los reportes del origen recibidos en el rango (y de la ciudad, si se filtra); días en America/Bogota sobre recibido_en; el rango [desde, hasta] incluye ambos extremos y tiene de 1 a 366 días. Solo conteos, percentiles, umbrales y códigos de catálogo: sin placas, identificadores de reportes, autores o validadores, coordenadas ni textos. La estadística (Wilson, AUC, simulador de umbrales) se calcula en la web a partir de estos conteos.
 */
export interface MetricasEvaluacionContinuaV1 {
  version: 1;
  origen: "real" | "simulado";
  desde: Dia;
  hasta: Dia;
  /**
   * Código DANE de la ciudad filtrada; null sin filtro.
   */
  ciudad_id: string | null;
  generado_en: string;
  /**
   * reportes: reportes del origen en el rango; con_decision: cuántos de ellos tienen al menos una decisión humana, también los devueltos (una decisión no es necesariamente final); sin_origen: reportes del rango (y de la ciudad) sin score vigente, que no entran en ningún otro bloque y son los mismos para real y simulado.
   */
  universo: {
    reportes: Conteo;
    con_decision: Conteo;
    sin_origen: Conteo;
  };
  /**
   * Distribución del score vigente frente al resultado: una fila por combinación presente de score entero (floor del score, 100 como máximo), banda del score, resultado y motivo, con n reportes. resultado: aprobado, rechazado o devuelto por el estado del reporte; duplicado_humano si la última decisión fue marcar_duplicado y duplicado_ia si no; descartado_ia para el descarte automático; en_espera para en_revision; en_proceso para el resto. motivo es la categoria_motivo de la última decisión cuando el resultado es rechazado o devuelto, y null en cualquier otro resultado. Sin repetir la combinación; una combinación ausente vale 0.
   *
   * @maxItems 6060
   */
  triage: {
    score: number;
    banda: Banda;
    resultado: Resultado;
    motivo: CategoriaMotivo | null;
    n: ConteoPositivo;
  }[];
  /**
   * Umbrales de los perfiles de ejecución con los que se calcularon los scores vigentes del universo: una fila por perfil y par de umbrales, con los reportes que puntuó y el instante de su último cálculo. La web toma como umbral vigente el de ultimo_calculo más reciente.
   *
   * @maxItems 50
   */
  umbrales: {
    perfil_clave: string;
    umbral_bajo: number;
    umbral_alto: number;
    reportes: ConteoPositivo;
    ultimo_calculo: string;
  }[];
  /**
   * Concordancia de la clasificación de IA con el código que confirma la persona. aprobaciones: reportes cuya última decisión es aprobar. pares: una fila por combinación de código propuesto por la clasificación que la decisión tuvo a la vista (null si no hubo o no proponía código), su fuente (null si la decisión no tuvo clasificación a la vista), código confirmado y en_candidatas (el código confirmado aparece en alguna clasificación no humana del análisis vigente), con n aprobaciones.
   */
  clasificacion: {
    aprobaciones: Conteo;
    /**
     * @maxItems 4096
     */
    pares: {
      propuesto: Codigo | null;
      fuente: Fuente | null;
      confirmado: Codigo;
      en_candidatas: boolean;
      n: ConteoPositivo;
    }[];
  };
  /**
   * Alertas de los guardrails en las clasificaciones no humanas de los análisis vigentes, una fila por fuente presente: clasificaciones de esa fuente, cuántas tienen el esquema de salida válido y cuántas marcan cada alerta (texto en la imagen, inyección sospechada, salida truncada, código fuera del catálogo). No hay verdad de terreno: son tasas de alerta, no de acierto.
   *
   * @maxItems 3
   */
  guardrails: {
    fuente: Fuente;
    clasificaciones: Conteo;
    esquema_valido: Conteo;
    texto_en_imagen: Conteo;
    inyeccion_sospechosa: Conteo;
    salida_truncada: Conteo;
    fuera_de_catalogo: Conteo;
  }[];
  /**
   * Consumo de modelos en todas las corridas de análisis de los reportes del origen (también las no vigentes); una corrida pendiente sin origen declarado cuenta como simulado. corridas: corridas contadas. componentes: una fila por componente presente con llamadas, cuántas registran costo, tokens de entrada y salida y costo_usd sumado (null cuando ninguna llamada registra costo).
   */
  costo: {
    corridas: Conteo;
    /**
     * @maxItems 3
     */
    componentes: {
      componente: "clasificacion_vlm" | "neurocnt_extraccion" | "neurocnt_evaluacion";
      llamadas: Conteo;
      con_costo: Conteo;
      tokens_entrada: Conteo;
      tokens_salida: Conteo;
      costo_usd: number | null;
    }[];
  };
  /**
   * Etapas de los análisis vigentes, una fila por etapa presente: orden típico en la corrida (mediana de analisis_etapas.orden), corridas en que aparece, cuántas terminaron ok, omitidas o fallidas, p50_ms y p95_ms de duración de las ok (percentile_cont; null sin ninguna ok) y las omisiones por motivo.
   *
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
    orden: number;
    corridas: Conteo;
    ok: Conteo;
    omitidas: Conteo;
    fallidas: Conteo;
    p50_ms: Ms;
    p95_ms: Ms;
    /**
     * @maxItems 7
     */
    omisiones: {
      motivo:
        | "sin_sospecha_previa"
        | "fuente_externa_no_disponible"
        | "dato_ausente"
        | "no_aplica"
        | "desactivada_por_configuracion"
        | "senal_bloqueante_no_calculable"
        | "recurso_no_accesible";
      n: ConteoPositivo;
    }[];
  }[];
  /**
   * Duración total de los análisis vigentes completados: corridas medidas y sus percentiles 50 y 95 en milisegundos (null sin corridas).
   */
  total: {
    corridas: Conteo;
    p50_ms: Ms;
    p95_ms: Ms;
  };
  /**
   * Salud de las señales anti-fraude en los análisis vigentes, una fila por señal del catálogo presente: familia, clave y política; la política es la efectiva en el perfil del score vigente más reciente del universo (antifraude.politica_senal_perfil), no la del catálogo. mediciones (todas las filas de la señal; la diferencia con evaluadas + omitidas + fallidas son mediciones en sombra); vetos: una entrada por evidencia vetada por la señal en los scores vigentes, no reportes; puntaje_p50 de las evaluadas; aprobados y rechazados_fraude comparan el puntaje mínimo por reporte entre los reportes aprobados y los rechazados por fraude_sospechado.
   *
   * @maxItems 64
   */
  senales: {
    familia:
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
    clave: string;
    politica: "bloqueante" | "degradante" | "informativa";
    mediciones: Conteo;
    evaluadas: Conteo;
    omitidas: Conteo;
    fallidas: Conteo;
    vetos: Conteo;
    puntaje_p50: Puntaje;
    aprobados: GrupoDecision;
    rechazados_fraude: GrupoDecision;
  }[];
  /**
   * Lectura de placa del vehículo objetivo de cada reporte (conteos, nunca la placa). La lectura es la del reporte y puede provenir de una corrida anterior del mismo reporte, no necesariamente del análisis vigente. vehiculos_objetivo; intentadas (intento distinto de no_intentada), obtenidas, sin_resultado y en_curso por estado del intento; con_placa (lectura presente), legibles (hoy coincide con con_placa), consulta_fallida; confianza_p50 de la lectura (0 a 1, null sin lecturas con confianza) y con_confianza, las lecturas que la registran. La purga de un reporte anula su placa: con_placa baja con la retención mientras obtenidas se conserva.
   */
  placa: {
    vehiculos_objetivo: Conteo;
    intentadas: Conteo;
    obtenidas: Conteo;
    sin_resultado: Conteo;
    en_curso: Conteo;
    con_placa: Conteo;
    legibles: Conteo;
    consulta_fallida: Conteo;
    confianza_p50: number | null;
    con_confianza: Conteo;
  };
}
/**
 * Reportes del grupo con la señal evaluada y mediana de su puntaje mínimo por reporte (null sin reportes).
 */
export interface GrupoDecision {
  reportes: Conteo;
  puntaje_p50: Puntaje;
}

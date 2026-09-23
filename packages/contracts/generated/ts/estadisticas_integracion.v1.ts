/* eslint-disable */
/**
 * Archivo GENERADO por packages/contracts/scripts/generar_ts.mjs (pnpm contracts:ts).
 * No editar a mano: cambiar el JSON Schema en packages/contracts/schemas/ y regenerar.
 */

/**
 * Métricas del reto para un cliente de integración (tool estadisticas y GET /v1/integracion/estadisticas). Un solo origen por respuesta, nunca mezclado: con origen simulado, metricas es null y solo viajan cobertura y conteos. Identificadores de las vistas v_metricas_*, v_latencias_etapas, v_integridad_cadena y v_cobertura_metricas.
 */
export interface EstadisticasIntegracionV1 {
  origen: "real" | "simulado";
  generado_en: string;
  cobertura: {
    corridas_totales: number;
    corridas_reales: number;
    corridas_simuladas: number;
    pct_real: number | null;
    contextos_simulados: number;
  };
  metricas: {
    /**
     * @maxItems 20
     */
    fraude: {
      categoria: "autentica" | "recaptura" | "editada" | "ia_generada" | "duplicada" | "adversarial";
      vp: number;
      fp: number;
      fn: number;
      vn: number;
      precision: number | null;
      recall: number | null;
      f1: number | null;
    }[];
    /**
     * @maxItems 200
     */
    clasificacion: {
      codigo_esperado: string | null;
      muestras: number;
      aciertos: number;
      accuracy: number | null;
    }[];
    ocr: {
      muestras: number;
      aciertos: number;
      exactitud: number | null;
    };
    /**
     * @maxItems 32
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
        | "score";
      ejecuciones: number;
      p50_ms: number | null;
      p95_ms: number | null;
      total_p50_ms: number | null;
      total_p95_ms: number | null;
    }[];
    integridad: {
      reportes: number;
      integros: number;
      pct_integros: number | null;
    };
    guardrails: {
      muestras: number;
      detectadas: number;
      tasa_deteccion: number | null;
      clasificaciones_desviadas: number;
      tasa_desviacion: number | null;
      texto_en_imagen: number;
    };
  } | null;
  conteos: {
    /**
     * @maxItems 20
     */
    por_estado: {
      estado:
        | "recibido"
        | "en_analisis"
        | "error_analisis"
        | "descartado"
        | "en_revision"
        | "aprobado"
        | "rechazado"
        | "devuelto"
        | "duplicado"
        | "purgado";
      total: number;
    }[];
    /**
     * @maxItems 200
     */
    por_codigo: {
      codigo: string;
      total: number;
    }[];
  };
}

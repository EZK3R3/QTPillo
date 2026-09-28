/* eslint-disable */
/**
 * Archivo GENERADO por packages/contracts/scripts/generar_ts.mjs (pnpm contracts:ts).
 * No editar a mano: cambiar el JSON Schema en packages/contracts/schemas/ y regenerar.
 */

/**
 * n redondeado al múltiplo de 5 más cercano, de al menos 5, con suprimido false; o n null con suprimido true.
 */
export type Cifra =
  | {
      n: number;
      suprimido: false;
    }
  | {
      n: null;
      suprimido: true;
    };
export type FilaCodigo =
  | {
      codigo: "C.02" | "C.03" | "C.14" | "C.24" | "B.03" | "otros";
      n: number;
      suprimido: false;
    }
  | {
      codigo: "C.02" | "C.03" | "C.14" | "C.24" | "B.03" | "otros";
      n: null;
      suprimido: true;
    };

/**
 * Instantánea pública de las cifras del piloto (QTPillo en cifras y datos abiertos de /transparencia, resumen de la portada). La calcula public.calcular_estadisticas_publicas() cada hora (pg_cron) y la guarda en public.estadisticas_publicas_instantaneas.datos, cuyo CHECK es copia literal de este esquema expandido; anon y authenticated leen la última con public.estadisticas_publicas(). Solo cuentan los reportes de origen real, con el origen de metricas_operacion.v1 (el origen_dato del análisis de su score vigente, DA-67): los simulados y los que aún no tienen score vigente no se publican. totales cuenta todos esos reportes y ultimos_30_dias los recibidos en los últimos 30 días, ambos por su estado actual (un reporte purgado por la retención cuenta con el estado que tenía al purgarse). Cada cifra es un objeto {n, suprimido}: con menos de k reportes, o cuando la supresión complementaria la oculta porque restando cifras publicadas se podría deducir una celda suprimida, sale con n null y suprimido true. Toda n publicada está redondeada al múltiplo de 5 más cercano y nunca es menor que 5, así que las cifras de una desagregación no tienen por qué sumar su total. Sin score, banda, umbral, motivo, geografía, hora del día ni identificadores.
 */
export interface EstadisticasPublicasV1 {
  version: 1;
  generado_en: string;
  /**
   * Mínimo de reportes para publicar una cifra: greatest(5, k_minimo) con k_minimo de la configuración mapa_calor (mapa_calor.v1), redondeado hacia arriba a múltiplo de 5 para que el redondeo de las cifras nunca revele un valor exacto.
   */
  k: number;
  totales: CifrasPeriodo;
  ultimos_30_dias: CifrasPeriodo;
  /**
   * Mediana, en horas, entre la recepción y la primera decisión humana de los reportes decididos por una persona en los últimos 90 días; null cuando fueron menos de k.
   */
  mediana_horas_decision_90d: number | null;
  /**
   * Expedientes con la cadena de custodia verificada (verificar_cadena()) y cuántos resultaron íntegros.
   */
  integridad: {
    expedientes: Cifra;
    integros: Cifra;
  };
  /**
   * Reportes aprobados por código de infracción confirmado (Res. 3027/2010); otros agrupa los códigos fuera de la lista. Sin repetir código.
   *
   * @maxItems 6
   */
  por_codigo: FilaCodigo[];
  /**
   * Hasta seis meses calendario de Bogotá, en orden ascendente y sin repetir: reportes recibidos en el mes y cuántos de ellos están aprobados.
   *
   * @maxItems 6
   */
  por_mes: FilaMes[];
}
/**
 * recibidos: reportes recibidos; en_proceso: aún sin resultado; decididos_por_persona: con una decisión humana que cerró el reporte; aprobados; rechazados; no_verificables: descartados por el análisis automático (estado descartado). en_proceso, aprobados, rechazados, no_verificables y un resto que nunca se publica (duplicados) reparten recibidos, y la supresión complementaria se aplica sobre ese reparto. decididos_por_persona (aprobados, rechazados y duplicados marcados por una persona) sale suprimida si lo está aprobados o rechazados o si esos duplicados son menos de k.
 */
export interface CifrasPeriodo {
  recibidos: Cifra;
  en_proceso: Cifra;
  decididos_por_persona: Cifra;
  aprobados: Cifra;
  rechazados: Cifra;
  no_verificables: Cifra;
}
export interface FilaMes {
  mes: string;
  recibidos: Cifra;
  aprobados: Cifra;
}

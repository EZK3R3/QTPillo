/* eslint-disable */
/**
 * Archivo GENERADO por packages/contracts/scripts/generar_ts.mjs (pnpm contracts:ts).
 * No editar a mano: cambiar el JSON Schema en packages/contracts/schemas/ y regenerar.
 */

export type Dia = string;
export type Conteo = number;
export type Campo =
  | "placa"
  | "tipo_vehiculo"
  | "color"
  | "marca"
  | "vehiculo_objetivo"
  | "infraccion"
  | "hecho_visual"
  | "evaluacion_autenticidad"
  | "senal"
  | "contexto"
  | "otro";
export type Fuente =
  | "ocr"
  | "analisis"
  | "declarado"
  | "dispositivo"
  | "vlm"
  | "motor_reglas"
  | "neurocnt"
  | "neurocnt_percepcion"
  | "pixelguard"
  | "contexto"
  | "sistema";
export type ConteoPositivo = number;

/**
 * Acierto de las sugerencias del sistema según la retroalimentación del equipo: salida de public.metricas_retroalimentacion(p_origen, p_desde, p_hasta, p_ciudad_id), que solo ejecutan validación y administración (errores de metricas_guardas). Un solo origen por respuesta, el del análisis del score vigente de cada reporte (DA-12, DA-67); los reportes del rango sin score vigente solo cuentan en universo.sin_origen. Cuenta las retroalimentaciones vigentes (no reemplazadas) de los reportes del origen recibidos en el rango (días de America/Bogota, extremos incluidos, 1 a 366 días) y de la ciudad si se filtra. Mide solo lo que el equipo revisó y opinó: no es la exactitud global del motor (sesgo de verificación) y no repite la concordancia del código propuesto con el confirmado de metricas_evaluacion_continua.v1. Solo conteos y enums de catálogo: sin placas, identificadores, autores, validadores, coordenadas ni textos. Los intervalos de Wilson y el aviso de n pequeño los calcula la web.
 */
export interface MetricasRetroalimentacionV1 {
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
   * reportes: del origen en el rango; con_decision: con al menos una decisión humana; con_retroalimentacion: con al menos una retroalimentación vigente; sin_origen: del rango sin score vigente, fuera de todos los demás bloques.
   */
  universo: {
    reportes: Conteo;
    con_decision: Conteo;
    con_retroalimentacion: Conteo;
    sin_origen: Conteo;
  };
  /**
   * Una fila por combinación presente de campo y fuente de la sugerencia, con n retroalimentaciones vigentes (n = correctos + incorrectos + parciales + no_evaluables). Una combinación ausente vale 0; la combinación no se repite.
   *
   * @maxItems 15
   */
  por_campo: {
    campo: Campo;
    fuente: Fuente;
    n: ConteoPositivo;
    correctos: Conteo;
    incorrectos: Conteo;
    parciales: Conteo;
    no_evaluables: Conteo;
  }[];
  /**
   * Reportes del origen con decisión humana (revisados), cuántos de ellos tienen retroalimentación vigente y, por campo, cuántos reportes revisados tienen al menos una retroalimentación vigente de ese campo (los campos sin ninguna se omiten).
   */
  cobertura: {
    revisados: Conteo;
    con_retroalimentacion: Conteo;
    /**
     * @maxItems 11
     */
    por_campo: {
      campo: Campo;
      reportes: ConteoPositivo;
    }[];
  };
  /**
   * Auditoría de los descartes de la IA por muestreo: reportes del origen descartados por la IA en el rango, cuántos tienen retroalimentación vigente y el veredicto vigente sobre su evaluacion_autenticidad.
   */
  descartados: {
    reportes: Conteo;
    con_retroalimentacion: Conteo;
    correctos: Conteo;
    incorrectos: Conteo;
    no_evaluables: Conteo;
  };
  /**
   * Acuerdo entre personas por campo: objetivos con retroalimentación vigente de dos o más personas, pares de personas sobre el mismo objetivo y cuántos de esos pares dan el mismo veredicto. Los campos sin objetivos compartidos se omiten.
   *
   * @maxItems 11
   */
  acuerdo: {
    campo: Campo;
    objetivos: ConteoPositivo;
    pares: ConteoPositivo;
    coinciden: Conteo;
  }[];
}

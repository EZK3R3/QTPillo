/* eslint-disable */
/**
 * Archivo GENERADO por packages/contracts/scripts/generar_ts.mjs (pnpm contracts:ts).
 * No editar a mano: cambiar el JSON Schema en packages/contracts/schemas/ y regenerar.
 */

export type Dia = string;
export type Conteo = number;
export type Segundos = number | null;

/**
 * Métricas de operación del piloto para la pestaña Operación de /backoffice/metricas: salida de public.metricas_operacion(p_origen, p_desde, p_hasta, p_ciudad_id), que solo ejecutan validador y administrador. Un solo origen por respuesta, nunca mezclado (DA-12): el origen de un reporte es el origen_dato del análisis de su score vigente y los reportes sin score vigente se cuentan únicamente en sin_origen. Salvo cola, cada cifra se refiere a los reportes del origen recibidos en el rango (y de la ciudad, si se filtra); días y horas en America/Bogota sobre recibido_en; el rango [desde, hasta] incluye ambos extremos y tiene de 1 a 366 días. Solo conteos, percentiles y códigos de catálogo: sin identificadores de reportes ni datos personales.
 */
export interface MetricasOperacionV1 {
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
   * Un elemento por día del rango, en orden ascendente, también los días sin reportes: total recibido ese día y su reparto por estado actual.
   *
   * @minItems 1
   * @maxItems 366
   */
  volumen: {
    dia: Dia;
    total: Conteo;
    por_estado: PorEstado;
  }[];
  /**
   * Recorrido de los reportes del rango: recibidos; analizados (análisis vigente terminado); y, por estado actual, en_revision (esperan una decisión humana), aprobados, rechazados, devueltos, descartados (No verificable, automático), duplicados y error_analisis.
   */
  embudo: {
    recibidos: Conteo;
    analizados: Conteo;
    en_revision: Conteo;
    aprobados: Conteo;
    rechazados: Conteo;
    devueltos: Conteo;
    descartados: Conteo;
    duplicados: Conteo;
    error_analisis: Conteo;
  };
  /**
   * Percentiles 50 y 95 en segundos (percentile_cont) y pares medidos: captura_recepcion (capturado_en que declara el dispositivo hasta recibido_en; las diferencias negativas por reloj adelantado no se cuentan), recepcion_analisis (recibido_en hasta finalizado_en del análisis vigente) y recepcion_decision (recibido_en hasta la primera decisión humana).
   */
  tiempos: {
    captura_recepcion: Tiempo;
    recepcion_analisis: Tiempo;
    recepcion_decision: Tiempo;
  };
  /**
   * Estado actual de la cola (tabla analisis) del consumidor que produce el origen: worker para real, simulador para simulado. No depende del rango ni de la ciudad. mas_antigua_s: segundos desde creado_en de la corrida pendiente más antigua; null sin pendientes.
   */
  cola: {
    consumidor: "worker" | "simulador";
    pendientes: Conteo;
    en_proceso: Conteo;
    mas_antigua_s: Segundos;
  };
  /**
   * Cruce de la banda del score vigente (decision_umbral; sin_score si no hay) con la acción de la última decisión humana (sin_decision si no hay). Sin repetir el par; un par ausente vale 0.
   *
   * @maxItems 20
   */
  bandas_decision: {
    banda: "descartar" | "revisar" | "aceptar" | "sin_score";
    accion: "aprobar" | "rechazar" | "devolver" | "marcar_duplicado" | "sin_decision";
    n: Conteo;
  }[];
  /**
   * Aprobaciones del rango según el código de la clasificación de IA que la decisión tuvo a la vista (decisiones.clasificacion_ia_id) frente al código confirmado por la persona: n = coincide + corregido + sin_propuesta.
   */
  concordancia: {
    n: Conteo;
    coincide: Conteo;
    corregido: Conteo;
    sin_propuesta: Conteo;
  };
  /**
   * Reportes por día de la semana ISO (1 lunes, 7 domingo) y hora (0 a 23) de recibido_en en Bogotá. Sin repetir la celda; una celda ausente vale 0.
   *
   * @maxItems 168
   */
  mapa_horario: {
    dia_semana: number;
    hora: number;
    n: Conteo;
  }[];
  /**
   * Reportes por plataforma del dispositivo (metadatos_captura.dispositivo.plataforma agrupada en android, ios, escritorio u otra; desconocida sin ese dato) y vía de captura (reportes.origen_captura). Sin repetir el par; un par ausente vale 0.
   *
   * @maxItems 15
   */
  plataformas: {
    plataforma: "android" | "ios" | "escritorio" | "otra" | "desconocida";
    via: "live" | "galeria" | "desconocido";
    n: Conteo;
  }[];
  /**
   * Expedientes del rango con la cadena de custodia verificada por verificar_cadena() y cuántos resultaron íntegros (integros no supera expedientes).
   */
  integridad: {
    expedientes: Conteo;
    integros: Conteo;
  };
  /**
   * sellos: sellos de tiempo (sellos_tiempo) de los reportes del rango por estado; firmas: eventos decision_registrada firmados con Ed25519 o pendientes de firma.
   */
  custodia: {
    sellos: {
      pendiente: Conteo;
      confirmado: Conteo;
      fallido: Conteo;
    };
    firmas: {
      firmadas: Conteo;
      pendientes: Conteo;
    };
  };
  /**
   * Reportes del rango (y de la ciudad) sin score vigente y, por tanto, sin origen: no entran en ninguna otra cifra de la respuesta y son los mismos para real y simulado.
   */
  sin_origen: {
    reportes: Conteo;
  };
}
/**
 * Reportes por estado actual (enum estado_reporte); cada estado presente, con 0 si no hay.
 */
export interface PorEstado {
  recibido: Conteo;
  en_analisis: Conteo;
  error_analisis: Conteo;
  descartado: Conteo;
  en_revision: Conteo;
  aprobado: Conteo;
  rechazado: Conteo;
  devuelto: Conteo;
  duplicado: Conteo;
  purgado: Conteo;
}
/**
 * p50_s y p95_s en segundos, null cuando n es 0; n es el número de pares medidos.
 */
export interface Tiempo {
  p50_s: Segundos;
  p95_s: Segundos;
  n: Conteo;
}

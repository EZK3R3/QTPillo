/* eslint-disable */
/**
 * Archivo GENERADO por packages/contracts/scripts/generar_ts.mjs (pnpm contracts:ts).
 * No editar a mano: cambiar el JSON Schema en packages/contracts/schemas/ y regenerar.
 */

/**
 * Código DANE de la ciudad (public.ciudades.codigo_dane).
 */
export type CiudadId = string;
/**
 * Identificador jerárquico de public.territorios (territorios_geojson.v1).
 */
export type TerritorioId = string;
/**
 * Día calendario de America/Bogota (AAAA-MM-DD).
 */
export type Fecha = string;
export type Origen = "real" | "simulado" | "sin_origen";
/**
 * Orígenes seleccionados (p_origenes), sin repetir y en el orden real, simulado, sin_origen (la función lo garantiza; el esquema no puede exigir el orden).
 *
 * @minItems 1
 * @maxItems 3
 */
export type Origenes = Origen[];

/**
 * Lectura estratégica del alcance del mapa territorial del backoffice: salida de public.resumen_territorial_reportes(p_ciudad_id, p_desde, p_hasta, p_nivel, p_padre_id, p_origenes, p_estados, p_codigos, p_tipos_vehiculo) (validador y administrador), con los mismos argumentos, errores, periodo anterior y reglas de conteo que mapa_territorial.v1: cada reporte cuenta a lo sumo en una hoja (la que cubre su ubicación; empate por el menor id), días de America/Bogota sobre recibido_en, purgado nunca cuenta y el origen es el origen_dato del análisis de su score vigente o sin_origen. El alcance son los reportes de las hojas bajo alcance_id (todas las hojas de la ciudad si alcance_id es null), así que n es reportes_alcance de mapa_territorial.v1 con los mismos argumentos. Cifras exactas, sin supresión: es una vista interna del personal de validación y administración (DA-97). Sin identificadores, ubicaciones, placas ni textos de reportes.
 */
export interface ResumenTerritorialV1 {
  version: 1;
  meta: {
    ciudad_id: CiudadId;
    /**
     * Nivel de los territorios de la respuesta (1 municipio, 2 comuna o corregimiento, 3 barrio o vereda).
     */
    nivel: number;
    /**
     * Territorio cuyos descendientes del nivel pedido forman el alcance; null, el nivel completo de la ciudad.
     */
    padre_id: TerritorioId | null;
    /**
     * Territorio que forma el alcance: padre_id si se pidió; el municipio de la ciudad (M<DANE>) en los niveles 2 y 3 sin padre; null en el nivel 1 sin padre, donde el alcance es todo lo mapeado.
     */
    alcance_id: TerritorioId | null;
    desde: Fecha;
    hasta: Fecha;
    anterior_desde: Fecha;
    anterior_hasta: Fecha;
    origenes: Origenes;
    filtros: Filtros;
  };
  /**
   * Reportes del alcance en el periodo con los filtros y orígenes.
   */
  n: number;
  /**
   * Reportes del alcance en el periodo anterior de igual número de días.
   */
  n_anterior: number;
  /**
   * Una fila por código de infracción de la clasificación vigente con reportes en el periodo o en el anterior (sin_clasificar para los reportes sin clasificación), ordenadas por n descendente, luego n_anterior descendente y luego código. Las n suman n y las n_anterior suman n_anterior.
   *
   * @maxItems 201
   */
  por_codigo: FilaCodigo[];
  /**
   * Nueve filas en el orden del enum estado_reporte sin purgado; sus n suman n.
   *
   * @minItems 9
   * @maxItems 9
   */
  por_estado: FilaEstado[];
  /**
   * Ocho filas: los tipos del enum tipo_vehiculo en su orden y no_declarado al final; sus n suman n.
   *
   * @minItems 8
   * @maxItems 8
   */
  por_tipo_vehiculo: FilaVehiculo[];
  /**
   * Ciento sesenta y ocho filas (día ISO 1 lunes a 7 domingo × hora 0 a 23 de America/Bogota sobre recibido_en), en orden de día y hora; sus n suman n.
   *
   * @minItems 168
   * @maxItems 168
   */
  por_dia_hora: FilaDiaHora[];
  /**
   * Reportes del alcance en el periodo con decision_final_en: cuántos, cuántos aprobados y rechazados, y la mediana y el percentil 90 (continuo) de horas entre recibido_en y decision_final_en, con un decimal; null sin decididos.
   */
  decision: {
    decididos: number;
    aprobados: number;
    rechazados: number;
    mediana_horas: number | null;
    p90_horas: number | null;
  };
}
/**
 * Eco normalizado de los filtros aplicados; null significa sin filtro. sin_clasificar selecciona los reportes sin clasificación vigente.
 */
export interface Filtros {
  estados:
    | (
        | "recibido"
        | "en_analisis"
        | "error_analisis"
        | "descartado"
        | "en_revision"
        | "aprobado"
        | "rechazado"
        | "devuelto"
        | "duplicado"
        | "purgado"
      )[]
    | null;
  codigos: string[] | null;
  tipos_vehiculo: ("carro" | "moto" | "taxi" | "bus" | "camion" | "bicicleta" | "otro")[] | null;
}
export interface FilaCodigo {
  codigo: string;
  n: number;
  n_anterior: number;
}
export interface FilaEstado {
  estado:
    | "recibido"
    | "en_analisis"
    | "error_analisis"
    | "descartado"
    | "en_revision"
    | "aprobado"
    | "rechazado"
    | "devuelto"
    | "duplicado";
  n: number;
}
export interface FilaVehiculo {
  tipo: "carro" | "moto" | "taxi" | "bus" | "camion" | "bicicleta" | "otro" | "no_declarado";
  n: number;
}
export interface FilaDiaHora {
  dia: number;
  hora: number;
  n: number;
}

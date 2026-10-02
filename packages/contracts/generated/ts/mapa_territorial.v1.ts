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
 * Cifra de un origen seleccionado, o null si el origen no está seleccionado.
 */
export type CifraOrigen = Cifra | null;
/**
 * Cuenta publicada (n entero, 0 o al menos k) con suprimido false, o suprimida (entre 1 y k-1, complementaria, por un ancestro o por su total; también 0) con n null y suprimido true.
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
/**
 * k aplicado por la función: 1, cifras exactas (DA-97); el mapa territorial es una vista interna del personal de validación y administración. Con k = 1 ninguna cifra sale suprimida; las reglas de supresión del contrato valen para cualquier k.
 */
export type KMinimo = number;
/**
 * Cifras de un territorio. n y n_anterior siguen la regla de cifra (suprimida: null; también un 0 puede salir suprimido). densidad_km2 = n / area_km2 con n publicada; variacion = (n - n_anterior) / n_anterior con n y n_anterior publicadas y n_anterior mayor que 0; las demás exigen n publicada y mayor que 0: tasa_aprobacion = aprobados / (aprobados + rechazados) con ambas celdas publicadas en la partición por estado del territorio y al menos k decididos; tasa_descarte = descartados / n con la celda publicada; codigo_principal es el de mayor cuenta publicada entre C.02, C.03, C.14, C.24 y B.03 en la partición por código (empate: el primero en ese orden) y participacion_principal su proporción de n. Las particiones por estado y por código son las de detalle_territorial.v1. Proporciones en [0, 1] con 4 decimales.
 */
export type FilaTerritorio = {
  id: TerritorioId;
  n: number | null;
  suprimido: boolean;
  n_anterior: number | null;
  suprimido_anterior: boolean;
  densidad_km2: number | null;
  variacion: number | null;
  tasa_aprobacion: number | null;
  tasa_descarte: number | null;
  codigo_principal: ("C.02" | "C.03" | "C.14" | "C.24" | "B.03") | null;
  participacion_principal: number | null;
};

/**
 * Reportes agregados por división territorial para el mapa territorial del backoffice: salida de public.mapa_territorial_reportes(p_ciudad_id, p_desde, p_hasta, p_nivel, p_padre_id, p_origenes, p_estados, p_codigos, p_tipos_vehiculo) (validador y administrador). Cada reporte cuenta a lo sumo en una hoja (la que cubre su ubicación; empate por el menor id) y un territorio suma sus hojas. Trae una fila por territorio del alcance, también los de cero, ordenadas por id, y las cifras del periodo pedido y del inmediatamente anterior de igual número de días (días de America/Bogota sobre recibido_en; purgado nunca cuenta). Las cifras son exactas: la función aplica k = 1 (meta.k_minimo, DA-97), así que ninguna sale suprimida. El formato admite supresión por k-anonimato con cualquier k, para que ninguna cifra suprimida se despeje sumando o restando las que publican las tres funciones con los mismos periodo, filtros y orígenes: toda cuenta entre 1 y k-1 sale como {n: null, suprimido: true}, así que una cifra publicada es 0 o al menos k. La partición raíz (municipios de la ciudad y reportes fuera del área mapeada) solo lleva esa supresión primaria y, si suprime alguna celda, oculta los totales que la incluyen (reportes_dentro y reportes_filtrados). Toda otra partición (hijos de un territorio, orígenes) lleva además supresión complementaria en un orden fijo, nunca por valor (hermanos por id; orígenes real, simulado, sin_origen; DA-66, DA-73): se suprime una a una la primera celda positiva que siga publicada hasta que las suprimidas sumen al menos 2k e incluyan alguna no primaria, y si no se alcanza se suprimen todas, también los ceros. Un territorio con algún ancestro suprimido sale suprimido, y con reportes_alcance suprimido por_origen sale suprimido entero. Las métricas derivadas se calculan solo con cifras y celdas publicadas (tasas, código principal y participación, además, con la cifra del territorio mayor que 0) y son null en otro caso o con denominador 0. El origen de un reporte es el origen_dato del análisis de su score vigente, o sin_origen si no lo tiene; mezclar orígenes es una excepción acotada al mapa territorial del backoffice, que la web señala con una insignia. Sin identificadores, ubicaciones ni textos de reportes.
 */
export interface MapaTerritorialV1 {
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
     * Territorio cuya cifra es reportes_alcance: padre_id si se pidió; el municipio de la ciudad (M<DANE>) en los niveles 2 y 3 sin padre; null en el nivel 1 sin padre, donde el alcance es todo lo mapeado (reportes_dentro).
     */
    alcance_id: TerritorioId | null;
    desde: Fecha;
    hasta: Fecha;
    anterior_desde: Fecha;
    anterior_hasta: Fecha;
    origenes: Origenes;
    por_origen: PorOrigen;
    k_minimo: KMinimo;
    filtros: Filtros;
    /**
     * Cuenta publicada (n entero, 0 o al menos k) con suprimido false, o suprimida (entre 1 y k-1, complementaria, por un ancestro o por su total; también 0) con n null y suprimido true.
     */
    reportes_filtrados:
      | {
          n: number;
          suprimido: false;
        }
      | {
          n: null;
          suprimido: true;
        };
    /**
     * Cuenta publicada (n entero, 0 o al menos k) con suprimido false, o suprimida (entre 1 y k-1, complementaria, por un ancestro o por su total; también 0) con n null y suprimido true.
     */
    reportes_dentro:
      | {
          n: number;
          suprimido: false;
        }
      | {
          n: null;
          suprimido: true;
        };
    /**
     * Cuenta publicada (n entero, 0 o al menos k) con suprimido false, o suprimida (entre 1 y k-1, complementaria, por un ancestro o por su total; también 0) con n null y suprimido true.
     */
    reportes_fuera:
      | {
          n: number;
          suprimido: false;
        }
      | {
          n: null;
          suprimido: true;
        };
    /**
     * Cuenta publicada (n entero, 0 o al menos k) con suprimido false, o suprimida (entre 1 y k-1, complementaria, por un ancestro o por su total; también 0) con n null y suprimido true.
     */
    reportes_alcance:
      | {
          n: number;
          suprimido: false;
        }
      | {
          n: null;
          suprimido: true;
        };
    reportes_filtrados_anterior: Cifra;
    reportes_alcance_anterior: Cifra;
    /**
     * Filas de territorios (todos los del alcance).
     */
    territorios_total: number;
    /**
     * Territorios con n publicada mayor que 0.
     */
    territorios_con_reportes: number;
    /**
     * Territorios con n suprimida.
     */
    territorios_suprimidos: number;
  };
  /**
   * Una fila por territorio del alcance, en orden de id.
   *
   * @maxItems 400
   */
  territorios: FilaTerritorio[];
}
/**
 * Reparto de reportes_alcance entre los orígenes seleccionados.
 */
export interface PorOrigen {
  real: CifraOrigen;
  simulado: CifraOrigen;
  sin_origen: CifraOrigen;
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

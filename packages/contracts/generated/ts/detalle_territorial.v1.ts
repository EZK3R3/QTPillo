/* eslint-disable */
/**
 * Archivo GENERADO por packages/contracts/scripts/generar_ts.mjs (pnpm contracts:ts).
 * No editar a mano: cambiar el JSON Schema en packages/contracts/schemas/ y regenerar.
 */

/**
 * Detalle de un territorio para el panel del mapa territorial del backoffice: salida de public.detalle_territorial_reportes(p_territorio_id, p_desde, p_hasta, p_origenes, p_estados, p_codigos, p_tipos_vehiculo) (validador y administrador), con los mismos filtros, orígenes y k que mapa_territorial.v1. Si la cifra del territorio está suprimida (en su partición o porque lo está un ancestro), la respuesta es solo {version, territorio, suprimido: true, meta}: ninguna partición, para que no se pueda reconstruir lo que el agregado oculta. Si no, trae n y sus particiones, cada una con las categorías en un orden fijo: por origen (real, simulado, sin_origen), por código (C.02, C.03, C.14, C.24, B.03, otros, sin_clasificar), por estado (el orden del enum, sin purgado), por tipo de vehículo declarado (no_declarado al final), por día ISO × franja de seis horas de America/Bogota sobre recibido_en y por semana ISO; y las cifras de la ciudad para comparar (reportes_dentro y su reparto por código). Cada celda es {n, suprimido}: suprimida con n null. Las cifras son exactas: la función aplica k = 1 (meta.k_minimo, DA-97), así que ninguna sale suprimida. Con cualquier k, cada partición de n lleva supresión primaria (1 a k-1) y complementaria en el orden fijo de sus categorías, nunca por valor (DA-66, DA-73): una a una, la primera celda positiva que siga publicada, hasta que las suprimidas sumen al menos 2k e incluyan alguna no primaria; si no se alcanza, todas, también los ceros. Sin identificadores, ubicaciones ni textos de reportes.
 */
export type DetalleTerritorialV1 = DetallePublicado | DetalleSuprimido;
/**
 * Atributos del territorio consultado; el tipo, el formato del id y el padre dependen del nivel (territorios_geojson.v1).
 */
export type Territorio = {
  id: TerritorioId;
  nombre: string;
  tipo:
    "municipio" | "comuna" | "corregimiento" | "barrio" | "vereda" | "area_institucional" | "area_especial";
  nivel: number;
  padre_id: TerritorioId | null;
  area_km2: number;
};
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
export type FilaCodigo =
  | {
      clave: ClaveCodigo;
      n: number;
      suprimido: false;
    }
  | {
      clave: ClaveCodigo;
      n: null;
      suprimido: true;
    };
/**
 * Código de infracción (Res. 3027/2010) de la clasificación vigente; otros agrupa los demás códigos y sin_clasificar los reportes sin clasificación vigente.
 */
export type ClaveCodigo = "C.02" | "C.03" | "C.14" | "C.24" | "B.03" | "otros" | "sin_clasificar";
export type FilaEstado =
  | {
      clave: ClaveEstado;
      n: number;
      suprimido: false;
    }
  | {
      clave: ClaveEstado;
      n: null;
      suprimido: true;
    };
/**
 * Estado actual del reporte (enum public.estado_reporte sin purgado, que nunca cuenta).
 */
export type ClaveEstado =
  | "recibido"
  | "en_analisis"
  | "error_analisis"
  | "descartado"
  | "en_revision"
  | "aprobado"
  | "rechazado"
  | "devuelto"
  | "duplicado";
export type FilaVehiculo =
  | {
      clave: ClaveVehiculo;
      n: number;
      suprimido: false;
    }
  | {
      clave: ClaveVehiculo;
      n: null;
      suprimido: true;
    };
/**
 * Tipo de vehículo declarado por el ciudadano (enum public.tipo_vehiculo); no_declarado cuando no lo indicó.
 */
export type ClaveVehiculo =
  "carro" | "moto" | "taxi" | "bus" | "camion" | "bicicleta" | "otro" | "no_declarado";
export type FilaDiaFranja =
  | {
      dia: Dia;
      franja: Franja;
      n: number;
      suprimido: false;
    }
  | {
      dia: Dia;
      franja: Franja;
      n: null;
      suprimido: true;
    };
/**
 * Día de la semana ISO en America/Bogota: 1 lunes … 7 domingo.
 */
export type Dia = number;
/**
 * Franja de seis horas en America/Bogota sobre recibido_en: 0 de 00 a 06, 1 de 06 a 12, 2 de 12 a 18, 3 de 18 a 24.
 */
export type Franja = number;
export type FilaSemana =
  | {
      semana: Fecha;
      n: number;
      suprimido: false;
    }
  | {
      semana: Fecha;
      n: null;
      suprimido: true;
    };

/**
 * Territorio con n publicada: n y todas sus particiones.
 */
export interface DetallePublicado {
  version: 1;
  territorio: Territorio;
  suprimido: false;
  meta: Meta;
  /**
   * Reportes del territorio en el periodo con los filtros y orígenes (0 o al menos k).
   */
  n: number;
  por_origen: PorOrigen;
  /**
   * Siete filas en el orden de clave_codigo.
   *
   * @minItems 7
   * @maxItems 7
   */
  por_codigo: FilaCodigo[];
  /**
   * Nueve filas en el orden de clave_estado.
   *
   * @minItems 9
   * @maxItems 9
   */
  por_estado: FilaEstado[];
  /**
   * Ocho filas en el orden de clave_vehiculo.
   *
   * @minItems 8
   * @maxItems 8
   */
  por_tipo_vehiculo: FilaVehiculo[];
  /**
   * Veintiocho filas (7 días × 4 franjas) en orden de día y franja.
   *
   * @minItems 28
   * @maxItems 28
   */
  por_dia_franja: FilaDiaFranja[];
  /**
   * Una fila por semana ISO que toca el periodo, identificada por su lunes, en orden ascendente.
   *
   * @minItems 1
   * @maxItems 54
   */
  serie_semanal: FilaSemana[];
  /**
   * Cuenta publicada (n entero, 0 o al menos k) con suprimido false, o suprimida (entre 1 y k-1, complementaria, por un ancestro o por su total; también 0) con n null y suprimido true.
   */
  ciudad_n:
    | {
        n: number;
        suprimido: false;
      }
    | {
        n: null;
        suprimido: true;
      };
  /**
   * Reparto de ciudad_n por código, siete filas en el orden de clave_codigo, con supresión primaria y complementaria; suprimido entero si ciudad_n lo está. Con por_codigo permite el cociente de localización.
   *
   * @minItems 7
   * @maxItems 7
   */
  ciudad_por_codigo: FilaCodigo[];
  /**
   * Mediana, en horas con un decimal, entre recibido_en y decision_final_en de los reportes decididos del territorio; null con menos de k decididos.
   */
  mediana_horas_decision: number | null;
}
/**
 * Periodo, orígenes, k y filtros con los que se calculó el detalle (mapa_territorial.v1).
 */
export interface Meta {
  desde: Fecha;
  hasta: Fecha;
  origenes: Origenes;
  /**
   * k aplicado por la función: 1, cifras exactas (DA-97); el mapa territorial es una vista interna del personal de validación y administración. Con k = 1 ninguna cifra sale suprimida; las reglas de supresión del contrato valen para cualquier k.
   */
  k_minimo: number;
  /**
   * Eco normalizado de los filtros aplicados; null significa sin filtro.
   */
  filtros: {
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
  };
}
/**
 * Las tres claves siempre presentes: null si el origen no está en meta.origenes; si lo está, su cifra. Las seleccionadas reparten n con supresión primaria y complementaria en el orden real, simulado, sin_origen; con un solo origen su cifra es n.
 */
export interface PorOrigen {
  real: CifraOrigen;
  simulado: CifraOrigen;
  sin_origen: CifraOrigen;
}
/**
 * Territorio con n suprimida, en su partición o por un ancestro: sin cifras ni particiones.
 */
export interface DetalleSuprimido {
  version: 1;
  territorio: Territorio;
  suprimido: true;
  meta: Meta;
}

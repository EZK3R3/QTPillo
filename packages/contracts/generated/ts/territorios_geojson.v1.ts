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
 * 1 municipio, 2 comuna, corregimiento o área especial, 3 barrio, vereda, área institucional o área especial.
 */
export type Nivel = number;
/**
 * Identificador jerárquico de public.territorios: M<DANE> en el nivel 1, <padre>-C<comuna> en el 2 y <padre>-B<barrio> en el 3; todo id empieza por el de su padre seguido de un guion.
 */
export type TerritorioId = string;
export type Licencia = "CC BY 4.0" | "CC BY-SA 4.0";
/**
 * [longitud, latitud] en grados WGS 84 (RFC 7946); el rango de cada eje lo comprueba mapa_territorial_contracts.py.
 *
 * @minItems 2
 * @maxItems 2
 */
export type Posicion = number[];
/**
 * Enum public.tipo_territorio.
 */
export type TipoTerritorio =
  "municipio" | "comuna" | "corregimiento" | "barrio" | "vereda" | "area_institucional" | "area_especial";

/**
 * Geometrías de las divisiones territoriales de una ciudad para el mapa territorial del backoffice: salida de public.territorios_geojson(p_ciudad_id, p_nivel, p_padre_id) (validador y administrador). Es una FeatureCollection GeoJSON (RFC 7946, WGS 84, longitud antes que latitud, 5 decimales) con dos miembros propios: version y meta. Trae los territorios del nivel pedido, todos o solo los descendientes de padre_id, ordenados por id y sin repetir (lo garantiza la función; mapa_territorial_contracts.py lo comprueba). Cada feature lleva el polígono simplificado y properties con nombre, tipo, nivel, padre, área y punto de etiqueta; meta lleva la licencia del conjunto derivado y todas las fuentes, que la web muestra como atribución. Sin datos de reportes: el conteo por territorio es mapa_territorial.v1.
 */
export interface TerritoriosGeojsonV1 {
  type: "FeatureCollection";
  version: 1;
  meta: {
    ciudad_id: CiudadId;
    nivel: Nivel;
    /**
     * Territorio cuyos descendientes del nivel pedido se devuelven; null devuelve el nivel completo de la ciudad.
     */
    padre_id: TerritorioId | null;
    /**
     * Licencia del conjunto derivado que sirve la base: CC BY-SA 4.0 en cuanto alguna fuente lo es (compartir igual).
     */
    licencia_conjunto: "CC BY 4.0" | "CC BY-SA 4.0";
    /**
     * Todas las fuentes de public.fuentes_geograficas, se pida el nivel que se pida: la atribución y la licencia compartir igual acompañan siempre al conjunto.
     *
     * @minItems 1
     * @maxItems 10
     */
    fuentes: Fuente[];
  };
  /**
   * @maxItems 400
   */
  features: Feature[];
}
/**
 * Fila de public.fuentes_geograficas sin su huella SHA-256 de archivo (que se verifica al regenerar los datos, no en el cliente).
 */
export interface Fuente {
  codigo: string;
  entidad: string;
  conjunto: string;
  url: string;
  licencia: Licencia;
  atribucion: string;
  consultado_en: string;
}
/**
 * Un territorio. id repite properties.id para que el mapa lo use como nombre de la región.
 */
export interface Feature {
  type: "Feature";
  id: TerritorioId;
  geometry: Multipoligono;
  /**
   * Atributos del territorio; cp es el punto de etiqueta [longitud, latitud], dentro del polígono. El tipo, el formato del id y el padre dependen del nivel, igual que en las restricciones de public.territorios.
   */
  properties: Propiedades;
}
/**
 * Geometría GeoJSON MultiPolygon de extensions.st_asgeojson(geom, 5): polígonos, anillos (el primero exterior) y anillos cerrados de al menos cuatro posiciones.
 */
export interface Multipoligono {
  type: "MultiPolygon";
  /**
   * @minItems 1
   * @maxItems 1000
   */
  coordinates: Posicion[][][];
}
export interface Propiedades {
  id: TerritorioId;
  nombre: string;
  tipo: TipoTerritorio;
  nivel: Nivel;
  padre_id: TerritorioId | null;
  /**
   * Área en km² calculada en una proyección de áreas iguales, con tres decimales.
   */
  area_km2: number;
  cp: Posicion;
  /**
   * true cuando el territorio tiene divisiones en el nivel siguiente (se puede profundizar).
   */
  tiene_hijos: boolean;
}

import type { Database } from '@contratos/generated/database.types';
import type { MetadatosCapturaV1 } from '@contratos/generated/ts/metadatos_captura.v1';

import type { ValorInfraccion } from '../../infracciones/valores';
import type { DiaNoHabil, ReglaPicoPlaca } from '../../infracciones/picoplaca';

/**
 * Modelos de vista de las secciones del expediente (T14). Salen de `expediente.service.ts` ya validados: ningún
 * componente lee un JSONB crudo. Sin datos personales: ni coordenadas (solo distancias), ni autor, ni motivo.
 */

type Enums = Database['public']['Enums'];

export type Procedencia = MetadatosCapturaV1['campos']['capturado_en'];
export type MetadatosCaptura = MetadatosCapturaV1;
export type TipoVehiculo = Enums['tipo_vehiculo'];
export type EstadoAnalisis = Enums['estado_analisis'];
export type EstadoEtapa = Enums['estado_etapa'];
export type EtapaAnalisis = Enums['etapa_analisis'];

/** Lista blanca de `evidencias.exif_saneado` (exif_saneado.v1) SIN coordenadas: solo si el EXIF trae GPS. */
export interface ExifSaneado {
  readonly make: string | null;
  readonly model: string | null;
  readonly datetimeOriginal: string | null;
  readonly orientation: number | null;
  readonly software: string | null;
  readonly gps: boolean;
}

export interface EtapaCorrida {
  readonly orden: number;
  readonly etapa: EtapaAnalisis;
  readonly estado: EstadoEtapa;
  readonly duracionMs: number | null;
  readonly motivoOmision: string | null;
  readonly error: string | null;
}

export interface CorridaAnalisis {
  readonly id: string;
  readonly version: number;
  readonly intento: number;
  readonly maxIntentos: number;
  readonly estado: EstadoAnalisis;
  readonly duracionMs: number | null;
  readonly pipelineVersion: string | null;
  readonly errorCodigo: string | null;
  readonly origenDato: Enums['origen_dato'];
  readonly creadoEn: string;
  readonly finalizadoEn: string | null;
}

export interface CapacidadOmitida {
  readonly capacidad: string;
  readonly motivo: string;
}

export interface EjecucionNeuroCnt {
  readonly id: string;
  readonly estado: Enums['estado_neurocnt_ejecucion'];
  readonly intento: number;
  readonly errorCodigo: string | null;
  readonly capacidadesOmitidas: readonly CapacidadOmitida[];
}

/** Trazabilidad del análisis: corridas (vigente = mayor versión), etapas de la vigente y la ejecución de NeuroCNT. */
export interface TrazaAnalisis {
  readonly corridas: readonly CorridaAnalisis[];
  readonly etapas: readonly EtapaCorrida[];
  readonly neurocnt: EjecucionNeuroCnt | null;
}

export interface FuenteContexto {
  readonly nombre: string;
  readonly estado: string;
  readonly proveedor: string | null;
}

/** `contexto_reporte` (contexto geotemporal del hecho), sin coordenadas. */
export interface ContextoHecho {
  readonly direccion: string | null;
  readonly barrio: string | null;
  readonly comuna: string | null;
  readonly horaLocal: string | null;
  readonly instante: string | null;
  readonly esDiaHabil: boolean | null;
  readonly esFestivo: boolean | null;
  readonly posicionSol: string | null;
  readonly elevacionSolarDeg: number | null;
  readonly clima: {
    readonly codigo: number | null;
    readonly nubosidad: number | null;
    readonly precipitacionMm: number | null;
  } | null;
  readonly via: { readonly nombre: string | null; readonly tipo: string | null; readonly superficie: string | null } | null;
  readonly fuentes: readonly FuenteContexto[];
  readonly origenDato: Enums['origen_dato'];
  /**
   * Texto libre de quien reportó (≤500 en captura). Puede contener datos personales. Nunca insumo de IA.
   * `null` cuando no hay relato (nunca escrito o anulado por retención): la pantalla no distingue ambos casos.
   */
  readonly relatoCiudadano: string | null;
}

/** Región de un hecho visual sobre una evidencia (`hechos_evidencias`). */
export interface RegionHecho {
  readonly evidenciaId: string;
  readonly descripcion: string;
  readonly bbox: readonly [number, number, number, number];
}

/** Hecho visual de NeuroCNT (`hechos_visuales`) con sus regiones y las clasificaciones que sustenta. */
export interface HechoVisual {
  readonly id: string;
  readonly clave: string;
  readonly valor: string | number | boolean | null;
  readonly indeterminado: boolean;
  readonly confianza: number;
  readonly regiones: readonly RegionHecho[];
  readonly clasificaciones: readonly string[];
}

export interface LiteralCatalogo {
  readonly literal: string;
  readonly descripcion: string;
  readonly verificado: boolean;
}

/** Infracción del catálogo oficial (Res. 3027/2010) con su valor del año. */
export interface InfraccionCatalogo {
  readonly codigo: string;
  readonly descripcion: string;
  readonly articuloCnt: string | null;
  readonly categoria: string | null;
  readonly cuantiaSmldv: number | null;
  readonly inmoviliza: boolean | null;
  readonly fuenteNormativa: string | null;
  readonly verificado: boolean;
  readonly literales: readonly LiteralCatalogo[];
  readonly valor: ValorInfraccion | null;
}

/** Datos para explicar pico y placa: reglas de la ciudad y el tipo, y los días no hábiles de la semana. */
export interface DatosPicoPlaca {
  readonly ciudadId: string;
  readonly tipo: TipoVehiculo;
  readonly tipoDeclarado: boolean;
  readonly reglas: readonly ReglaPicoPlaca[];
  readonly diasNoHabiles: readonly DiaNoHabil[];
}

/** Fila pública de `claves_firma` usada por algún evento de la cadena. */
export interface ClaveFirmaVista {
  readonly id: string;
  readonly nombre: string;
  readonly algoritmo: string;
  readonly clavePublica: string;
  readonly huella: string;
  readonly vigenteDesde: string;
  readonly vigenteHasta: string | null;
}

/** Lectura accesoria: los datos o `null`, y si la base los dejó leer. */
export interface Lectura<T> {
  readonly datos: T;
  readonly disponible: boolean;
}

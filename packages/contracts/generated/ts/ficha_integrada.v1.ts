/* eslint-disable */
/**
 * Archivo GENERADO por packages/contracts/scripts/generar_ts.mjs (pnpm contracts:ts).
 * No editar a mano: cambiar el JSON Schema en packages/contracts/schemas/ y regenerar.
 */

/**
 * Ficha integrada del vehículo objetivo de un expediente para el personal de validación y administración: registro del vehículo (RUNT), propietario, licencia de conducción del propietario y estado de cuenta de comparendos (SIMIT). Salida de GET /v1/reportes/{reporte_id}/ficha-integrada. La placa sale del vehículo objetivo del propio expediente, nunca del cliente; sin placa legible no se consulta ninguna fuente (estado sin_placa). Se compone en cada consulta y no se guarda; cada consulta queda en auditoria_log sin datos de la ficha. simulado = true cuando la responde el proveedor simulado: todos los datos son inventados y cada fuente lo declara con modo simulado. Nunca se entrega a la ciudadanía.
 */
export type FichaIntegradaV1 = {
  schema_version: "ficha_integrada.v1";
  reporte_id: Uuid;
  estado: "consultada" | "sin_placa";
  simulado: boolean;
  consultado_en: string;
  placa: PlacaFicha | null;
  /**
   * @maxItems 4
   */
  fuentes: Fuente[];
  vehiculo: Vehiculo | null;
  propietario: Propietario | null;
  licencia: Licencia | null;
  simit: Simit | null;
};
export type Uuid = string;
export type PlacaFicha = string;
export type Texto = string;
export type Fecha = string;
export type TextoONull = Texto | null;
export type FechaONull = Fecha | null;

/**
 * Sistema consultado y resultado. sin_resultado: la fuente respondió que no tiene registro; no_disponible: la fuente no respondió y su sección va en null.
 */
export interface Fuente {
  sistema: "runt_vehiculos" | "runt_personas" | "runt_licencias" | "simit";
  modo: "simulado" | "real";
  estado: "ok" | "sin_resultado" | "no_disponible";
}
export interface Vehiculo {
  identificacion: {
    vin: string | null;
    numero_motor: string | null;
    numero_chasis: string | null;
    numero_serie: string | null;
  };
  caracteristicas: {
    marca: Texto;
    linea: Texto;
    modelo: number;
    color: Texto;
    clase:
      | "automovil"
      | "camioneta"
      | "campero"
      | "motocicleta"
      | "bus"
      | "buseta"
      | "microbus"
      | "camion"
      | "tractocamion"
      | "volqueta";
    servicio: "particular" | "publico" | "oficial" | "diplomatico";
    carroceria: Texto;
    combustible: "gasolina" | "diesel" | "gas_gasolina" | "electrico" | "hibrido";
    cilindraje_cc: number | null;
    capacidad_pasajeros: number;
    puertas: number | null;
  };
  registro: {
    estado: "activo" | "inactivo" | "cancelado";
    fecha_matricula: Fecha;
    organismo_transito: Texto;
    blindado: boolean;
    importado: boolean;
    /**
     * @maxItems 5
     */
    limitaciones: {
      tipo: "prenda" | "embargo" | "limitacion_propiedad";
      entidad: Texto;
      desde: Fecha;
    }[];
  };
  soat: {
    estado: "vigente" | "vencido" | "sin_registro";
    aseguradora: TextoONull;
    numero_poliza: string | null;
    vigente_desde: FechaONull;
    vigente_hasta: FechaONull;
  };
  /**
   * Revisión técnico-mecánica. no_exigible: el vehículo aún no la necesita por su antigüedad; primera_exigible dice desde cuándo.
   */
  rtm: {
    estado: "vigente" | "vencida" | "no_exigible" | "sin_registro";
    cda: TextoONull;
    numero_certificado: string | null;
    vigente_desde: FechaONull;
    vigente_hasta: FechaONull;
    primera_exigible: FechaONull;
  };
}
export interface Propietario {
  tipo_persona: "natural" | "juridica";
  nombre: Texto;
  documento: {
    tipo: "CC" | "CE" | "NIT" | "PA" | "PPT";
    numero: string;
  };
  municipio: Texto;
  direccion: TextoONull;
  telefono: string | null;
  correo: string | null;
  propietario_desde: Fecha;
}
/**
 * Licencia de conducción del propietario (persona natural). No identifica a quien conducía en la captura.
 */
export interface Licencia {
  numero: string;
  estado: "vigente" | "vencida" | "suspendida" | "cancelada";
  organismo: Texto;
  expedida_en: Fecha;
  /**
   * @minItems 1
   * @maxItems 8
   */
  categorias: {
    categoria: "A1" | "A2" | "B1" | "B2" | "B3" | "C1" | "C2" | "C3";
    vigente_hasta: Fecha;
  }[];
}
/**
 * Estado de cuenta de comparendos del propietario. valor y total_pendiente en pesos colombianos tal como los informa la fuente: QTPillo no calcula multas.
 */
export interface Simit {
  paz_y_salvo: boolean;
  total_pendiente: number;
  acuerdos_pago: number;
  /**
   * @maxItems 20
   */
  comparendos: {
    numero: string;
    fecha: Fecha;
    codigo: string;
    descripcion: string;
    ciudad: Texto;
    estado: "pendiente" | "pagado" | "acuerdo_pago" | "impugnado" | "cobro_coactivo";
    valor: number;
  }[];
}

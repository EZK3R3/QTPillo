/* eslint-disable */
/**
 * Archivo GENERADO por packages/contracts/scripts/generar_ts.mjs (pnpm contracts:ts).
 * No editar a mano: cambiar el JSON Schema en packages/contracts/schemas/ y regenerar.
 */

/**
 * Expediente para un cliente de integración (tool consultar_expediente y GET /v1/integracion/expedientes/{numero}). Instantes al minuto UTC; sin autor, descripción, huella del dispositivo, motivo, validador ni payload de custodia. La placa llega enmascarada (ABC***) y la ubicación en null salvo el scope datos_personales:leer.
 */
export interface ExpedienteIntegracionV1 {
  numero_expediente: string;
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
  ciudad: string | null;
  recibido_en: string;
  capturado_en: string | null;
  analisis: {
    version: number;
    estado: "pendiente" | "en_proceso" | "completado" | "incompleto" | "fallido" | "cancelado";
    origen_dato: "real" | "simulado";
  };
  clasificacion: {
    fuente: "vlm" | "motor_reglas" | "humano" | "neurocnt";
    codigo: string | null;
    literal: string | null;
    confianza: number;
  } | null;
  score: {
    score: number;
    decision_umbral: "descartar" | "revisar" | "aceptar";
    umbral_bajo: number;
    umbral_alto: number;
    revision_sugerida: boolean;
    calculado_en: string;
  } | null;
  vehiculo: {
    tipo: ("carro" | "moto" | "taxi" | "bus" | "camion" | "bicicleta" | "otro") | null;
    placa: string | null;
    placa_legible: boolean;
  } | null;
  ubicacion: {
    lat: number;
    lon: number;
  } | null;
  decision: {
    accion: "aprobar" | "rechazar" | "devolver" | "marcar_duplicado";
    codigo_confirmado: string | null;
    categoria_motivo:
      | (
          | "evidencia_insuficiente"
          | "fraude_sospechado"
          | "no_es_infraccion"
          | "duplicado"
          | "datos_incompletos"
          | "fuera_de_jurisdiccion"
          | "otro"
        )
      | null;
    via: "backoffice" | "mcp" | "api";
    creado_en: string;
  } | null;
  /**
   * @maxItems 100
   */
  evidencias: {
    id: string;
    tipo: "original" | "redactada" | "miniatura" | "mapa_forense";
    orden: number;
    sha256: string;
    purgada: boolean;
  }[];
  cadena: {
    integra: boolean;
    eventos: number;
    hash_cabeza: string | null;
  };
  consultado_en: string;
}

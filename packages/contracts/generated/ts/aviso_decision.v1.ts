/* eslint-disable */
/**
 * Archivo GENERADO por packages/contracts/scripts/generar_ts.mjs (pnpm contracts:ts).
 * No editar a mano: cambiar el JSON Schema en packages/contracts/schemas/ y regenerar.
 */

/**
 * Aviso saliente de una decisión humana final (aprobado/rechazado/duplicado) hacia el destino configurado. Cinco bloques cerrados que declaran disponibilidad; los opcionales sin valor se omiten (nunca null). Sin motivo libre, validador, propietario, imágenes, ubicación exacta ni RUNT: additionalProperties:false es la barrera contra datos personales.
 */
export interface AvisoDecisionV1 {
  sobre: {
    version: 1;
    aviso_id: string;
    numero_expediente: string;
    estado_notificado: "aprobado" | "rechazado" | "duplicado";
    decidido_en: string;
  };
  recomendacion: {
    disponible: "disponible" | "no_disponible";
    codigo?: string;
    literal?: string;
    confianza?: number;
    puntaje?: number;
    banda?: "descartar" | "revisar" | "aceptar";
    sugerencia?: "aprobar" | "rechazar" | "devolver" | "marcar_duplicado";
  };
  decision: {
    accion: "aprobar" | "rechazar" | "marcar_duplicado";
    decidido_en: string;
    codigo_confirmado?: string;
    categoria_motivo?:
      | "evidencia_insuficiente"
      | "fraude_sospechado"
      | "no_es_infraccion"
      | "duplicado"
      | "datos_incompletos"
      | "fuera_de_jurisdiccion"
      | "otro";
  };
  vehiculo: {
    disponible: "disponible" | "no_disponible";
    tipo_vehiculo?: "carro" | "moto" | "taxi" | "bus" | "camion" | "bicicleta" | "otro";
    placa?: string;
    placa_legible?: boolean;
    marca?: string;
    color?: string;
  };
  integridad: {
    evento_id: number;
    secuencia: number;
    hash: string;
    sello_estado?: "pendiente" | "confirmado" | "no_solicitado";
    sello_id?: string;
  };
}

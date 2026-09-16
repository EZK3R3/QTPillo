/* eslint-disable */
/**
 * Archivo GENERADO por packages/contracts/scripts/generar_ts.mjs (pnpm contracts:ts).
 * No editar a mano: cambiar el JSON Schema en packages/contracts/schemas/ y regenerar.
 */

/**
 * Proyección pública exacta del expediente, sin payload de custodia ni identidad personal.
 */
export interface VerificacionExpedienteV1 {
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
  decision_final_en: string | null;
  codigo_infraccion: string | null;
  articulo_cnt: string | null;
  /**
   * @maxItems 10000
   */
  evidencias: {
    id: string;
    tipo: "original" | "redactada" | "miniatura" | "mapa_forense";
    orden: number;
    sha256: string;
    tamano_bytes: number;
    hash_cliente_coincide: boolean | null;
    purgada: boolean;
  }[];
  cadena: {
    integra: boolean;
    eventos: number;
    hash_genesis: string;
    hash_cabeza: string | null;
    primer_evento_en: string | null;
    ultimo_evento_en: string | null;
    /**
     * @maxItems 10000
     */
    eventos_detalle: {
      secuencia: number;
      accion: string;
      actor_tipo: "ciudadano" | "validador" | "administrador" | "sistema" | "ia" | "integracion" | "anonimo";
      ocurrido_en: string;
      hash: string;
    }[];
  };
  /**
   * @maxItems 10000
   */
  sellos: {
    proveedor: "opentimestamps" | "rfc3161";
    estado: "pendiente" | "confirmado" | "fallido";
    hash_sellado: string;
    confirmado_en: string | null;
  }[];
  firma: {
    clave_firma_id: string | null;
    huella: string | null;
    eventos_firmados: number;
  };
  verificado_en: string;
}

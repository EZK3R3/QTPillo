/* eslint-disable */
/**
 * Archivo GENERADO por packages/contracts/scripts/generar_ts.mjs (pnpm contracts:ts).
 * No editar a mano: cambiar el JSON Schema en packages/contracts/schemas/ y regenerar.
 */

/**
 * Frontera PWA -> ingesta write-first. Es el payload que la PWA construye tras subir los originales a evidencias-originales/<uid>/<reporte_id>/ con el JWT del ciudadano, y que el adaptador de ingesta entrega a public.crear_reporte(): por RPC (el adaptador copia hash_cliente a sha256_servidor) o por POST /v1/reportes (la API recalcula sha256_servidor sobre el objeto ya subido). Sus claves se corresponden uno a uno con los argumentos p_* de crear_reporte; recibido_en, secuencia, numero_expediente, sha256_servidor y la cadena de custodia los pone la base. No respalda ninguna columna ni CHECK de Postgres: lo validan el tipo TS generado en la PWA y el modelo Pydantic generado en la API. Sin datos personales: ni placa, ni correo, ni nombre, ni documento, ni IP; la huella del dispositivo no identifica a la persona.
 */
export interface IngestaReporteV1 {
  /**
   * UUID v4 generado por la PWA antes de subir los binarios; es el segundo segmento de ruta_storage y el id del reporte.
   */
  reporte_id: string;
  /**
   * Posicion GPS de la captura en WGS84 (p_ubicacion).
   */
  ubicacion: {
    lat: number;
    lon: number;
  };
  /**
   * Precision horizontal reportada por el dispositivo, en metros (p_precision_gps_m).
   */
  precision_gps_m?: number;
  /**
   * Hora declarada por el dispositivo, RFC 3339. Informativa: la probatoria es recibido_en, que fija la base.
   */
  capturado_en?: string;
  /**
   * Punto donde el ciudadano toco el vehiculo objetivo, normalizado 0..1 sobre la primera evidencia (p_tap).
   */
  tap?: {
    x: number;
    y: number;
  };
  /**
   * Tipo declarado por el ciudadano (p_tipo_vehiculo); enum public.tipo_vehiculo.
   */
  tipo_vehiculo?: "carro" | "moto" | "taxi" | "bus" | "camion" | "bicicleta" | "otro";
  /**
   * Texto libre del ciudadano (p_descripcion). La PWA no pide datos personales; el motor lo trata como dato, nunca como instruccion.
   */
  descripcion?: string;
  /**
   * Aviso legal (Ley 1581/2012) que el ciudadano acepto; id de public.avisos_legales.
   */
  aviso_legal_id: string;
  /**
   * SHA-256 hex del texto del aviso aceptado, calculado en el cliente.
   */
  consentimiento_hash: string;
  /**
   * Version de la PWA que construyo el payload (p_cliente_version).
   */
  cliente_version?: string;
  /**
   * Procedencia declarada de las fotos (p_origen_captura); entrada de la senal captura_en_vivo. galeria se registra y penaliza, no se rechaza.
   */
  origen_captura: "live" | "galeria" | "desconocido";
  /**
   * Huella no identificativa del aparato, hex de 16 a 64 (p_fingerprint_dispositivo); agrupa envios del mismo dispositivo para la senal de rafaga.
   */
  fingerprint_dispositivo?: string;
  /**
   * Identificador del reporte en el sistema que lo origino (SSDD, Dei, Innti); ausente cuando nace en la PWA.
   */
  reporte_externo_id?: string;
  /**
   * Los originales ya subidos, de 1 a 3, en el orden de captura (p_evidencias). Limites de limites_captura.v1: 1572864 bytes, lado <= 2048 px, 4 MIME.
   *
   * @minItems 1
   * @maxItems 3
   */
  evidencias: {
    /**
     * Clave del objeto en evidencias-originales: <uid>/<reporte_id>/<evidencia_uuid>.<ext>. crear_reporte comprueba que cuelgue de auth.uid()/<reporte_id>/.
     */
    ruta_storage: string;
    mime: "image/jpeg" | "image/webp" | "image/png" | "image/heic";
    tamano_bytes: number;
    ancho_px: number;
    alto_px: number;
    /**
     * SHA-256 hex de los bytes subidos, calculado con WebCrypto en la PWA; la base lo compara con sha256_servidor (hash_coincide).
     */
    hash_cliente: string;
    /**
     * Posicion de captura; 1 es la evidencia principal.
     */
    orden: number;
  }[];
}

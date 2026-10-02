/* eslint-disable */
/**
 * Archivo GENERADO por packages/contracts/scripts/generar_ts.mjs (pnpm contracts:ts).
 * No editar a mano: cambiar el JSON Schema en packages/contracts/schemas/ y regenerar.
 */

/**
 * Frontera PWA -> ingesta write-first de un clip de vigilancia con sus 1-3 fotogramas. Extiende ingesta_reporte.v1 sin tocar su contrato: anade el objeto clip (un unico video por envio) que la PWA sube a evidencias-clips-originales/<uid>/<reporte_id>/ con el JWT del ciudadano; las evidencias (1-3 fotos) viajan por la via de siempre (POST /v1/reportes/{id}/originales). Sus claves se corresponden con los argumentos p_* de public.crear_reporte_clip. Sin datos personales: ni placa, ni correo, ni nombre, ni documento, ni IP. Los fotogramas aqui NO estan anonimizados: la anonimizacion pertenece al procesamiento posterior.
 */
export interface IngestaClipV1 {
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
   * Eleccion del ciudadano en la tarjeta de consentimiento (casilla «Excluir mis fotos del entrenamiento»), estampada en el envio al crearlo. true excluye del dataset de entrenamiento sus fotos y los fotogramas del clip (el reporte se exporta en el nivel reducido) y es irreversible; ausente equivale a false: las fotos quedan incluidas. Llega a public.crear_reporte_clip() como p_excluir_fotos_entrenamiento.
   */
  excluir_fotos_entrenamiento?: boolean;
  metadatos_captura?: MetadatosCapturaV1;
  /**
   * El clip original ya subido, un unico video por envio, en el orden de captura. Limites de limites_clip.v1: 33554432 bytes, duracion entre 1 y 23 s, video/mp4 o video/webm. La API recalcula sha256_servidor sobre el objeto subido y confirma que cuelga de <uid>/<reporte_id>/.
   */
  clip: {
    /**
     * Clave del objeto en evidencias-clips-originales: <uid>/<reporte_id>/<clip_uuid>.<ext>. crear_reporte_clip comprueba que cuelgue de auth.uid()/<reporte_id>/.
     */
    ruta_storage: string;
    mime: "video/mp4" | "video/webm";
    tamano_bytes: number;
    duracion_s: number;
    /**
     * SHA-256 hex de los bytes subidos, calculado con WebCrypto en la PWA; la base lo compara con sha256_servidor (hash_coincide).
     */
    hash_cliente: string;
  };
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
/**
 * Metadatos de la captura que la PWA declara junto al reporte: via (camara en vivo o archivo de galeria), plataforma y modelo del dispositivo por UA Client Hints (nunca el User-Agent completo), ajustes de la pista de camara (track.getSettings()), formato del archivo de origen (nunca su nombre), espejo de las etiquetas EXIF que la PWA escribio en el JPEG y la procedencia de cada dato. Sin coordenadas: la ubicacion viaja solo en ingesta_reporte.v1.ubicacion; exif_escrito.gps dice unicamente si el JPEG lleva GPS. Coherencia: via camara exige camara y excluye archivo; via galeria exige archivo y excluye camara (if/then/else, aplicado por pg_jsonschema). Sin placa, correo, nombre, documento, IP ni coordenadas. dispositivo.modelo y exif_escrito.make/model identifican el telefono del autor: la retencion los elimina al purgar el expediente.
 */
export interface MetadatosCapturaV1 {
  version: 1;
  /**
   * camara: foto tomada con getUserMedia en la PWA; galeria: archivo elegido por el ciudadano.
   */
  via: "camara" | "galeria";
  /**
   * UA Client Hints (navigator.userAgentData): plataforma y movil son de baja entropia; modelo es de alta entropia (getHighEntropyValues) e identifica el telefono del autor, por eso la retencion lo elimina al purgar el expediente. Nunca el User-Agent completo.
   */
  dispositivo: {
    plataforma?: string;
    modelo?: string;
    movil?: boolean;
  };
  /**
   * Ajustes efectivos de la pista de video (MediaStreamTrack.getSettings()) al tomar la foto.
   */
  camara?: {
    ancho_px: number;
    alto_px: number;
    fps?: number;
    facing_mode?: "user" | "environment" | "left" | "right";
    zoom?: number;
    torch?: boolean;
  };
  /**
   * Archivo de galeria de origen: MIME declarado, si traia EXIF y si la PWA lo convirtio a JPEG. Nunca el nombre del archivo.
   */
  archivo?: {
    mime_origen: "image/jpeg" | "image/png" | "image/webp" | "image/heic" | "image/heif";
    exif_presente: boolean;
    convertido: boolean;
  };
  /**
   * Espejo de las etiquetas EXIF que la PWA escribio en el JPEG subido. Nunca coordenadas: gps solo indica si el JPEG lleva el bloque GPS.
   */
  exif_escrito: {
    make?: string;
    model?: string;
    /**
     * DateTimeOriginal con el formato EXIF 'YYYY:MM:DD HH:MM:SS' (hora local del dispositivo, sin zona).
     */
    datetime_original?: string;
    orientation?: number;
    software?: string;
    gps: boolean;
  };
  /**
   * Procedencia de cada dato de la captura: camara (sensor en vivo), exif_archivo (EXIF del archivo de galeria), gps_dispositivo (Geolocation API), generado (la PWA lo completo) o manual (lo declaro el ciudadano).
   */
  campos: {
    capturado_en: "camara" | "exif_archivo" | "gps_dispositivo" | "generado" | "manual";
    ubicacion: "camara" | "exif_archivo" | "gps_dispositivo" | "generado" | "manual";
    make?: "camara" | "exif_archivo" | "gps_dispositivo" | "generado" | "manual";
    model?: "camara" | "exif_archivo" | "gps_dispositivo" | "generado" | "manual";
    orientacion?: "camara" | "exif_archivo" | "gps_dispositivo" | "generado" | "manual";
  };
  /**
   * Datos que la PWA completo porque el origen no los traia (por ejemplo, una foto de galeria sin EXIF).
   *
   * @maxItems 5
   */
  campos_completados: ("capturado_en" | "ubicacion" | "make" | "model" | "orientacion")[];
  /**
   * Clave del escenario de demostracion que origino la captura; ausente en capturas reales.
   */
  escenario_demo?: string;
  /**
   * Vehiculo objetivo elegido en la PWA: caja del detector en el navegador (misma forma que detecciones.v1) o la caja bajo el tap del ciudadano.
   */
  objetivo?: {
    /**
     * [x, y, ancho, alto] desde la esquina superior izquierda, normalizado en [0, 1], con items de un solo esquema como detecciones.v1.
     *
     * @minItems 4
     * @maxItems 4
     */
    bbox: number[];
    clase: "car" | "truck" | "bus" | "motorcycle" | "bicycle";
    confianza: number;
    detector: "efficientdet-lite0";
    seleccion: "detector" | "tap";
  };
}

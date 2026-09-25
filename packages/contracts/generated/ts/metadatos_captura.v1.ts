/* eslint-disable */
/**
 * Archivo GENERADO por packages/contracts/scripts/generar_ts.mjs (pnpm contracts:ts).
 * No editar a mano: cambiar el JSON Schema en packages/contracts/schemas/ y regenerar.
 */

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

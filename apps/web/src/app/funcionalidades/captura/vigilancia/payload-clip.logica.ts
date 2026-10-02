import type { IngestaClipV1 } from '@contratos/generated/ts/ingesta_clip.v1';
import type { MetadatosCapturaV1 } from '@contratos/generated/ts/metadatos_captura.v1';

import { MAX_CLIP_BYTES, MIMES_CLIP_ENVIO, normalizarMimeClip, type MimeClipEnvio } from './clip-validacion.logica';
import { MAX_FRAME_BYTES, MAX_FOTOGRAMAS } from './fotogramas-clip.logica';

/**
 * Construcción del payload `ingesta_clip.v1` (CA-vigilancia-envio-clips, T4): un clip + 1–3 fotogramas del
 * mismo `reporte_id`, con las rutas `<uid>/<reporte_id>/<uuid>.<ext>`. Puro: valida forma (uuid, lat/lon,
 * hashes hex, límites del contrato) y, si algo no cuadra, devuelve `payload: null` y los errores `CLI-*`; el
 * envío se detiene. Nunca inventa datos personales ni identificadores ajenos al contrato (la PWA no los pide).
 */

export const EXTENSION_CLIP: Readonly<Record<MimeClipEnvio, string>> = { 'video/mp4': 'mp4', 'video/webm': 'webm' };
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const HEX64 = /^[0-9a-f]{64}$/;
const MAX_DESCRIPCION = 500;
const TIPOS_VEHICULO: readonly string[] = ['carro', 'moto', 'taxi', 'bus', 'camion', 'bicicleta', 'otro'];

export type ErrorPayloadClip = 'CLI-REPORTE' | 'CLI-UBICACION' | 'CLI-HASH' | 'CLI-EVIDENCIAS' | 'CLI-DURACION' | 'CLI-FORMATO' | 'CLI-PESO' | 'CLI-DATOS';

/** El clip a enviar: bytes ya hasheados y medidos. */
export interface ClipPayload {
  readonly evidencia_id: string;
  readonly mime: string;
  readonly tamanoBytes: number;
  readonly duracionS: number;
  readonly sha256: string;
}

/** Un fotograma del clip, con hash y orden del contrato. */
export interface FotogramaPayload {
  readonly evidencia_id: string;
  readonly mime: string;
  readonly tamanoBytes: number;
  readonly ancho: number;
  readonly alto: number;
  readonly hash: string;
  readonly orden: number;
}

export interface EntradaPayloadClip {
  readonly reporte_id: string;
  readonly uid: string;
  readonly clip: ClipPayload;
  readonly fotogramas: readonly FotogramaPayload[];
  readonly ubicacion: { readonly lat: number; readonly lon: number };
  readonly precision_m?: number;
  readonly capturado_en?: string;
  readonly tap?: { readonly x: number; readonly y: number };
  readonly tipo_vehiculo?: IngestaClipV1['tipo_vehiculo'];
  readonly descripcion?: string;
  readonly aviso_legal_id: string;
  readonly consentimiento_hash: string;
  readonly cliente_version: string;
  /** Procedencia real: `live` (Vigilancia) o `galeria` (video de galería). */
  readonly origen_captura: 'live' | 'galeria';
  readonly fingerprint?: string;
  readonly metadatos_captura?: MetadatosCapturaV1;
  /**
   * Elección de la casilla «Excluir mis fotos del entrenamiento» del consentimiento. Solo `true` viaja (como
   * `excluir_fotos_entrenamiento: true`); `false` o ausente no añade el campo, nunca `null`.
   */
  readonly excluir_fotos_entrenamiento?: boolean;
}

export interface ConstruccionPayloadClip {
  /** `null` cuando hay errores: nunca se transmite un payload inválido. */
  readonly payload: IngestaClipV1 | null;
  readonly errores: readonly ErrorPayloadClip[];
}

const redondear = (v: number, decimales: number) => Math.round(v * 10 ** decimales) / 10 ** decimales;

/** Ruta de Storage `<uid>/<reporte_id>/<uuid>.<ext>` (clip y fotogramas). */
export function rutaStorageClip(uid: string, reporteId: string, evidenciaId: string, extension: string): string {
  return `${uid}/${reporteId}/${evidenciaId}.${extension}`;
}

/** Valida el clip y los fotogramas contra los límites de `limites_clip.v1` y `limites_captura.v1`. */
function validarEntrada(e: EntradaPayloadClip): ErrorPayloadClip[] {
  const errores = new Set<ErrorPayloadClip>();
  if (!UUID.test(e.reporte_id) || !UUID.test(e.uid) || !UUID.test(e.aviso_legal_id)) errores.add('CLI-REPORTE');
  const { lat, lon } = e.ubicacion;
  if (!Number.isFinite(lat) || lat < -90 || lat > 90 || !Number.isFinite(lon) || lon < -180 || lon > 180) errores.add('CLI-UBICACION');
  if (!HEX64.test(e.consentimiento_hash)) errores.add('CLI-DATOS');
  const mimeClip = normalizarMimeClip(e.clip.mime);
  if (!(MIMES_CLIP_ENVIO as readonly string[]).includes(mimeClip) || !UUID.test(e.clip.evidencia_id)) errores.add('CLI-FORMATO');
  if (e.clip.duracionS < 1 || e.clip.duracionS > 23 || !Number.isFinite(e.clip.duracionS)) errores.add('CLI-DURACION');
  if (e.clip.tamanoBytes < 1 || e.clip.tamanoBytes > MAX_CLIP_BYTES) errores.add('CLI-PESO');
  if (!HEX64.test(e.clip.sha256)) errores.add('CLI-HASH');
  if (e.fotogramas.length < 1 || e.fotogramas.length > MAX_FOTOGRAMAS) errores.add('CLI-EVIDENCIAS');
  for (const f of e.fotogramas) {
    if (f.mime !== 'image/jpeg' || f.tamanoBytes < 1 || f.tamanoBytes > MAX_FRAME_BYTES || f.ancho < 1 || f.ancho > 2048 || f.alto < 1 || f.alto > 2048) errores.add('CLI-EVIDENCIAS');
    if (!HEX64.test(f.hash)) errores.add('CLI-HASH');
    if (f.orden < 1 || f.orden > MAX_FOTOGRAMAS) errores.add('CLI-EVIDENCIAS');
  }
  if (e.tipo_vehiculo && !TIPOS_VEHICULO.includes(e.tipo_vehiculo)) errores.add('CLI-DATOS');
  if ((e.precision_m !== undefined && (!Number.isFinite(e.precision_m) || e.precision_m < 0 || e.precision_m > 999_999.9)) || (e.tap && (e.tap.x < 0 || e.tap.x > 1 || e.tap.y < 0 || e.tap.y > 1))) {
    errores.add('CLI-DATOS');
  }
  return [...errores];
}

/**
 * Construye el payload `ingesta_clip.v1` con las rutas del clip y de cada fotograma. Con cualquier error
 * devuelve `payload: null` (sin rutas ni datos a medio armar); nunca recorta ni inventa campos.
 */
export function construirPayloadClip(e: EntradaPayloadClip): ConstruccionPayloadClip {
  const errores = validarEntrada(e);
  if (errores.length) return { payload: null, errores };
  const mimeClip = normalizarMimeClip(e.clip.mime) as MimeClipEnvio;
  const extension = EXTENSION_CLIP[mimeClip];
  const descripcion = (e.descripcion ?? '').trim().slice(0, MAX_DESCRIPCION);
  const payload: IngestaClipV1 = {
    reporte_id: e.reporte_id,
    ubicacion: { lat: redondear(e.ubicacion.lat, 7), lon: redondear(e.ubicacion.lon, 7) },
    ...(e.precision_m !== undefined && { precision_gps_m: redondear(Math.max(0, e.precision_m), 1) }),
    ...(e.capturado_en && { capturado_en: e.capturado_en }),
    ...(e.tap && { tap: { x: e.tap.x, y: e.tap.y } }),
    ...(e.tipo_vehiculo && { tipo_vehiculo: e.tipo_vehiculo }),
    ...(descripcion && { descripcion }),
    aviso_legal_id: e.aviso_legal_id,
    consentimiento_hash: e.consentimiento_hash,
    cliente_version: e.cliente_version,
    origen_captura: e.origen_captura,
    ...(e.fingerprint && { fingerprint_dispositivo: e.fingerprint }),
    ...(e.metadatos_captura && { metadatos_captura: e.metadatos_captura }),
    ...(e.excluir_fotos_entrenamiento === true && { excluir_fotos_entrenamiento: true }),
    clip: {
      ruta_storage: rutaStorageClip(e.uid, e.reporte_id, e.clip.evidencia_id, extension),
      mime: mimeClip,
      tamano_bytes: e.clip.tamanoBytes,
      duracion_s: e.clip.duracionS,
      hash_cliente: e.clip.sha256,
    },
    evidencias: e.fotogramas.map((f) => ({
      ruta_storage: rutaStorageClip(e.uid, e.reporte_id, f.evidencia_id, 'jpg'),
      mime: 'image/jpeg',
      tamano_bytes: f.tamanoBytes,
      ancho_px: f.ancho,
      alto_px: f.alto,
      hash_cliente: f.hash,
      orden: f.orden,
    })),
  };
  return { payload, errores: [] };
}

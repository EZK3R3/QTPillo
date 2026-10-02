import { ACEPTA_TESTIMONIO_VIDEO, MIMES_TESTIMONIO, esVideoTestimonio } from './galeria.logica';
import type { MimeTestimonio, MimeVideoTestimonio } from './galeria.logica';

/**
 * Lógica pura de Testimonio (CA-captura-unificada-modos + CA-vigilancia-envio-clips): aportar un video
 * preexistente de la galería. Regla fija de producto —hasta 23 s, sin recorte automático— y validación local
 * de formato/peso/reproducibilidad. El tope de envío (23 s / 32 MiB) coincide con `limites_clip.v1`: un video
 * de galería se envía por el mismo pipeline del clip (`origen_captura = galeria`). Los MIME del selector y la
 * clasificación viven en `galeria.logica` y se reexportan aquí.
 */
export { ACEPTA_TESTIMONIO_VIDEO, MIMES_TESTIMONIO, esVideoTestimonio };
export type { MimeTestimonio, MimeVideoTestimonio };

/** Duración máxima de Testimonio (regla fija de producto, no configurable): alineada con `limites_clip.v1`. */
export const MAX_TESTIMONIO_S = 23;
/** Guarda de memoria local al previsualizar (no es un límite de servidor). */
export const LIMITE_TESTIMONIO_BYTES = 64 * 1024 * 1024;
/** Tope de bytes para ENVIAR como reporte (contrato `limites_clip.v1`). */
export const LIMITE_ENVIO_VIDEO_BYTES = 33_554_432;

export type ErrorTestimonio = 'demasiado_largo' | 'no_verificable' | 'no_reproducible' | 'formato_no_soportado' | 'demasiado_pesado';

/** Lo medido en el dispositivo sobre el archivo elegido. */
export interface EntradaTestimonio {
  /** MIME real o declarado del archivo. */
  readonly mime: string;
  /** Duración medida por `loadedmetadata`; NaN si no pudo determinarse. */
  readonly duracionS: number;
  readonly tamanoBytes: number;
  /** true si el `<video>` local pudo leer metadata y dimensiones. */
  readonly reproducible: boolean;
}

/** Estado de rechazo: código `TES-*` y mensaje humano es-CO (nunca éxito falso, nunca recorte silencioso). */
export interface RechazoTestimonio {
  readonly ok: false;
  readonly error: ErrorTestimonio;
  readonly codigo: string;
  readonly mensaje: string;
}

export type ResultadoTestimonio = { readonly ok: true; readonly duracionS: number } | RechazoTestimonio;

const CODIGOS: Readonly<Record<ErrorTestimonio, string>> = {
  demasiado_largo: 'TES-DURACION',
  no_verificable: 'TES-VERIFICAR',
  no_reproducible: 'TES-REPRODUCIBLE',
  formato_no_soportado: 'TES-FORMATO',
  demasiado_pesado: 'TES-PESO',
};

/** `23` → «23», `23.1` → «23,1», `23.01` → «23,0» (coma decimal es-CO, un decimal salvo enteros). */
export function formatearDuracion(segundos: number): string {
  return Number.isInteger(segundos) ? String(segundos) : segundos.toFixed(1).replace('.', ',');
}

const MENSAJES: Readonly<Record<ErrorTestimonio, (duracionS: number) => string>> = {
  demasiado_largo: (duracionS) => `Este video dura ${formatearDuracion(duracionS)} s y el máximo es ${MAX_TESTIMONIO_S} s. Elegí otro video.`,
  no_verificable: () => 'No pudimos verificar cuánto dura este video. Probá con otro o volvé a la cámara.',
  no_reproducible: () => 'No pudimos reproducir este video en este dispositivo. Probá con otro o volvé a la cámara.',
  formato_no_soportado: () => 'Este formato de video no es compatible. Elegí otro video.',
  demasiado_pesado: () => 'Este video pesa más de 64 MB. Elegí uno más liviano.',
};

/** Mensajes del camino de ENVÍO: el tope y el peso son los de `limites_clip.v1`. */
const MENSAJES_ENVIO: Readonly<Record<ErrorTestimonio, (duracionS: number) => string>> = {
  demasiado_largo: (duracionS) => `Este video dura ${formatearDuracion(duracionS)} s y el máximo es ${MAX_TESTIMONIO_S} s para enviar. Elegí otro video.`,
  no_verificable: () => 'No pudimos verificar cuánto dura este video. Elegí otro o volvé a la cámara.',
  no_reproducible: () => 'No pudimos reproducir este video en este dispositivo. Elegí otro o volvé a la cámara.',
  formato_no_soportado: () => 'Solo podemos enviar videos MP4 o WebM. Este formato no se puede enviar: elegí otro.',
  demasiado_pesado: () => 'Este video pesa más de 32 MB. Elegí uno más corto o más liviano.',
};

function rechazar(error: ErrorTestimonio, duracionS: number, mensajes: Readonly<Record<ErrorTestimonio, (duracionS: number) => string>>): RechazoTestimonio {
  return { ok: false, error, codigo: CODIGOS[error], mensaje: mensajes[error](duracionS) };
}

/**
 * Valida un video de galería para Testimonio (vista previa y envío unificados). Orden: formato (solo
 * `video/mp4` o `video/webm`), archivo no vacío, peso local, duración verificable, tope de 23 s y
 * reproducibilidad. Cualquier rechazo trae código `TES-*` y mensaje humano; nunca recorta ni confirma un envío.
 */
export function validarTestimonio(entrada: EntradaTestimonio): ResultadoTestimonio {
  const { mime, duracionS, tamanoBytes, reproducible } = entrada;
  if (!(MIMES_TESTIMONIO as readonly string[]).includes(mime)) return rechazar('formato_no_soportado', duracionS, MENSAJES);
  if (!(tamanoBytes > 0)) return rechazar('formato_no_soportado', duracionS, MENSAJES);
  if (tamanoBytes > LIMITE_TESTIMONIO_BYTES) return rechazar('demasiado_pesado', duracionS, MENSAJES);
  if (!Number.isFinite(duracionS) || duracionS < 0) return rechazar('no_verificable', duracionS, MENSAJES);
  if (duracionS > MAX_TESTIMONIO_S) return rechazar('demasiado_largo', duracionS, MENSAJES);
  if (!reproducible) return rechazar('no_reproducible', duracionS, MENSAJES);
  return { ok: true, duracionS };
}

/**
 * Valida un video de galería para ENVIARLO como reporte: 23 s, MP4/WebM, 32 MiB y reproducible. Es el mismo
 * camino que el clip de Vigilancia (`origen_captura = galeria`); el mensaje de duración lo dice con claridad.
 */
export function validarVideoParaEnvio(entrada: EntradaTestimonio): ResultadoTestimonio {
  const { mime, duracionS, tamanoBytes, reproducible } = entrada;
  if (!(MIMES_TESTIMONIO as readonly string[]).includes(mime)) return rechazar('formato_no_soportado', duracionS, MENSAJES_ENVIO);
  if (!(tamanoBytes > 0)) return rechazar('formato_no_soportado', duracionS, MENSAJES_ENVIO);
  if (tamanoBytes > LIMITE_ENVIO_VIDEO_BYTES) return rechazar('demasiado_pesado', duracionS, MENSAJES_ENVIO);
  if (!Number.isFinite(duracionS) || duracionS <= 0) return rechazar('no_verificable', duracionS, MENSAJES_ENVIO);
  if (duracionS > MAX_TESTIMONIO_S) return rechazar('demasiado_largo', duracionS, MENSAJES_ENVIO);
  if (!reproducible) return rechazar('no_reproducible', duracionS, MENSAJES_ENVIO);
  return { ok: true, duracionS };
}

/**
 * Validación local de límites del clip (CA-vigilancia-envio-clips, T2). Límites fijos de `limites_clip.v1`:
 * 1–23 s, 33.554.432 B, `video/mp4` o `video/webm`. Todo rechazo es previo a la transmisión, con código
 * `CLI-*` y mensaje humano es-CO; nunca recorta ni altera el archivo, y `video/quicktime` solo se acepta en
 * el selector (para enviar hace falta MP4 o WebM). Puro: sin red, sin contratos, sin Angular.
 */

/** Mínimo de duración del contrato (`limites_clip.v1.min_duracion_s`). */
export const MIN_CLIP_S = 1;
/** Máximo de duración del contrato (`limites_clip.v1.max_duracion_s`). */
export const MAX_CLIP_S = 23;
/** Tope de bytes del contrato (`limites_clip.v1.max_bytes`). */
export const MAX_CLIP_BYTES = 33_554_432;
/** MIME admitidos para ENVIAR (el selector de galería además ofrece quicktime, que aquí se rechaza). */
export const MIMES_CLIP_ENVIO = ['video/mp4', 'video/webm'] as const;
export type MimeClipEnvio = (typeof MIMES_CLIP_ENVIO)[number];

export type ErrorClip = 'duracion_corta' | 'duracion_larga' | 'no_verificable' | 'formato_no_soportado' | 'demasiado_pesado' | 'no_reproducible';

/** Lo medido en el dispositivo sobre el archivo a enviar. */
export interface EntradaValidacionClip {
  readonly mime: string;
  readonly tamanoBytes: number;
  /** Duración medida por `loadedmetadata`; `NaN` si no pudo determinarse. */
  readonly duracionS: number;
  readonly reproducible: boolean;
}

/** Estado de rechazo: código `CLI-*` y mensaje humano es-CO (nunca éxito falso, nunca recorte silencioso). */
export interface RechazoClip {
  readonly ok: false;
  readonly error: ErrorClip;
  readonly codigo: string;
  readonly mensaje: string;
}

export type ResultadoValidacionClip = { readonly ok: true; readonly duracionS: number; readonly mime: MimeClipEnvio } | RechazoClip;

const CODIGOS: Readonly<Record<ErrorClip, string>> = {
  duracion_corta: 'CLI-DURACION',
  duracion_larga: 'CLI-DURACION',
  no_verificable: 'CLI-VERIFICAR',
  formato_no_soportado: 'CLI-FORMATO',
  demasiado_pesado: 'CLI-PESO',
  no_reproducible: 'CLI-REPRODUCIBLE',
};

/** Un MIME sin parámetros (`video/mp4; codecs=…` → `video/mp4`), en minúsculas. */
export function normalizarMimeClip(mime: string): string {
  return (mime.split(';')[0] ?? '').trim().toLowerCase();
}

/** `1` → «1», `23.01` → «23,0» (coma decimal es-CO, un decimal salvo enteros). */
export function formatearSegundos(segundos: number): string {
  return Number.isInteger(segundos) ? String(segundos) : segundos.toFixed(1).replace('.', ',');
}

const MENSAJES: Readonly<Record<ErrorClip, (duracionS: number) => string>> = {
  duracion_corta: (duracionS) => `Este clip dura ${formatearSegundos(duracionS)} s y el mínimo es ${MIN_CLIP_S} s. Grabá uno un poco más largo.`,
  duracion_larga: (duracionS) => `Este clip dura ${formatearSegundos(duracionS)} s y el máximo es ${MAX_CLIP_S} s. Elegí o grabá uno más corto.`,
  no_verificable: () => 'No pudimos verificar cuánto dura este clip. Reintentá la preparación o descartalo.',
  formato_no_soportado: () => 'Solo podemos enviar clips MP4 o WebM. Este formato no se puede enviar: elegí otro o volvé a grabar.',
  demasiado_pesado: () => 'Este clip pesa más de 32 MB. Grabá uno más corto o elegí otro.',
  no_reproducible: () => 'No pudimos reproducir este clip en este dispositivo. Reintentá o elegí otro.',
};

function rechazar(error: ErrorClip, duracionS: number): RechazoClip {
  return { ok: false, error, codigo: CODIGOS[error], mensaje: MENSAJES[error](duracionS) };
}

/**
 * Valida el clip antes de transmitir. Orden: formato real (MIME admitido y archivo no vacío), peso, duración
 * verificable, mínimo, máximo y reproducibilidad. Cualquier rechazo trae código `CLI-*` y mensaje humano.
 */
export function validarClip(entrada: EntradaValidacionClip): ResultadoValidacionClip {
  const { mime, tamanoBytes, duracionS, reproducible } = entrada;
  const normalizado = normalizarMimeClip(mime);
  if (!(MIMES_CLIP_ENVIO as readonly string[]).includes(normalizado)) return rechazar('formato_no_soportado', duracionS);
  if (!(tamanoBytes > 0)) return rechazar('formato_no_soportado', duracionS);
  if (tamanoBytes > MAX_CLIP_BYTES) return rechazar('demasiado_pesado', duracionS);
  if (!Number.isFinite(duracionS) || duracionS <= 0) return rechazar('no_verificable', duracionS);
  if (duracionS < MIN_CLIP_S) return rechazar('duracion_corta', duracionS);
  if (duracionS > MAX_CLIP_S) return rechazar('duracion_larga', duracionS);
  if (!reproducible) return rechazar('no_reproducible', duracionS);
  return { ok: true, duracionS, mime: normalizado as MimeClipEnvio };
}

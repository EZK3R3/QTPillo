import { ACEPTA_TESTIMONIO_VIDEO, MIMES_TESTIMONIO, esVideoTestimonio } from './galeria.logica';
import type { MimeTestimonio, MimeVideoTestimonio } from './galeria.logica';

/**
 * Lógica pura de Testimonio (CA-captura-unificada-modos): aportar un video preexistente de la galería. Regla fija de
 * producto —hasta 30 s, sin recorte automático— y validación local de formato/peso/reproducibilidad. NO hay transporte:
 * esta lógica nunca construye un payload de transporte, no llama a la cola ni afirma una entrega. Los MIME del selector y la
 * clasificación viven en `galeria.logica` (los comparte la galería secundaria unificada) y se reexportan aquí.
 */
export { ACEPTA_TESTIMONIO_VIDEO, MIMES_TESTIMONIO, esVideoTestimonio };
export type { MimeTestimonio, MimeVideoTestimonio };

/** Duración máxima de Testimonio (regla fija de producto, no configurable). */
export const MAX_TESTIMONIO_S = 30;
/** Guarda de memoria local al previsualizar (no es un límite de servidor: no se sube nada). */
export const LIMITE_TESTIMONIO_BYTES = 64 * 1024 * 1024;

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

/** `30` → «30», `30.1` → «30,1», `30.01` → «30,0» (coma decimal es-CO, un decimal salvo enteros). */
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

function rechazar(error: ErrorTestimonio, duracionS: number): RechazoTestimonio {
  return { ok: false, error, codigo: CODIGOS[error], mensaje: MENSAJES[error](duracionS) };
}

/**
 * Valida un video de galería para Testimonio. Orden: formato (solo `video/mp4` o `video/webm`, los previsualizables y
 * compatibles con `limites_clip.v1`), archivo no vacío, peso local, duración verificable, tope de 30 s y
 * reproducibilidad. Cualquier rechazo trae código `TES-*` y mensaje humano; nunca recorta ni confirma un envío.
 */
export function validarTestimonio(entrada: EntradaTestimonio): ResultadoTestimonio {
  const { mime, duracionS, tamanoBytes, reproducible } = entrada;
  if (!(MIMES_TESTIMONIO as readonly string[]).includes(mime)) return rechazar('formato_no_soportado', duracionS);
  if (!(tamanoBytes > 0)) return rechazar('formato_no_soportado', duracionS);
  if (tamanoBytes > LIMITE_TESTIMONIO_BYTES) return rechazar('demasiado_pesado', duracionS);
  if (!Number.isFinite(duracionS) || duracionS < 0) return rechazar('no_verificable', duracionS);
  if (duracionS > MAX_TESTIMONIO_S) return rechazar('demasiado_largo', duracionS);
  if (!reproducible) return rechazar('no_reproducible', duracionS);
  return { ok: true, duracionS };
}

/**
 * Lógica pura de la PWA instalable (DA-45, DA-46): plataforma, instalación, descarte recordado,
 * decisión del aviso y reglas de momento. Sin DOM ni Angular; los servicios le pasan el entorno.
 */

/** Clave única de `localStorage` de la PWA: solo guarda `{ descartado_en }` (R5). */
export const CLAVE_DESCARTE_INSTALACION = 'qtpillo.pwa.instalacion';

/** Días que el aviso de instalación queda oculto tras «Ahora no». */
export const DIAS_DESCARTE = 14;

/** Intervalo entre comprobaciones de versión nueva del service worker (S7). */
export const INTERVALO_COMPROBACION_MS = 6 * 60 * 60 * 1000;

const MS_DIA = 24 * 60 * 60 * 1000;

export type PlataformaInstalacion = 'chromium' | 'ios' | 'otra';
export type AvisoInstalacion = 'chromium' | 'ios' | 'ninguno';

export interface EntradaDecisionAviso {
  readonly plataforma: PlataformaInstalacion;
  readonly interactuo: boolean;
  readonly instalada: boolean;
  readonly descartado: boolean;
  readonly eventoCapturado: boolean;
}

/**
 * Safari de iPhone, iPod o iPad (también el iPad que se presenta como Mac con pantalla táctil).
 * Chrome, Firefox, Edge u Opera sobre iOS quedan fuera: el paso «Añadir a pantalla de inicio»
 * que describe la hoja es el de Safari.
 */
export function esIosSafari(ua: string, maxTouchPoints = 0): boolean {
  const dispositivoIos = /iPhone|iPad|iPod/.test(ua) || (/Macintosh/.test(ua) && maxTouchPoints > 1);
  if (!dispositivoIos) return false;
  if (/CriOS|FxiOS|EdgiOS|OPiOS|OPT\/|GSA\/|YaBrowser|DuckDuckGo/.test(ua)) return false;
  return /Safari\//.test(ua) && /Version\//.test(ua);
}

type ConsultaMedia = (consulta: string) => { readonly matches: boolean };

/** Ya abierta como app: `display-mode: standalone` (Chromium, escritorio) o `navigator.standalone` (iOS). */
export function estaInstalada(
  matchMedia: ConsultaMedia | undefined,
  navegador: { readonly standalone?: boolean } | undefined,
): boolean {
  if (navegador?.standalone === true) return true;
  try {
    return matchMedia?.('(display-mode: standalone)').matches ?? false;
  } catch {
    return false;
  }
}

/**
 * true si el valor guardado es `{ descartado_en }` con una fecha ISO de hace menos de `dias`.
 * Cualquier otra cosa (ausente, JSON roto, fecha inválida o futura) no cuenta como descarte: el
 * peor caso es volver a ofrecer la instalación, nunca ocultarla para siempre.
 */
export function descarteVigente(json: string | null | undefined, ahora: number, dias = DIAS_DESCARTE): boolean {
  if (!json) return false;
  let valor: unknown;
  try {
    valor = JSON.parse(json);
  } catch {
    return false;
  }
  if (typeof valor !== 'object' || valor === null) return false;
  const fecha = (valor as { descartado_en?: unknown }).descartado_en;
  if (typeof fecha !== 'string') return false;
  const instante = Date.parse(fecha);
  if (Number.isNaN(instante)) return false;
  const transcurrido = ahora - instante;
  return transcurrido >= 0 && transcurrido < dias * MS_DIA;
}

/** Valor que se escribe al descartar: exactamente `{ descartado_en }`. */
export function valorDescarte(ahora: number): string {
  return JSON.stringify({ descartado_en: new Date(ahora).toISOString() });
}

/**
 * Qué aviso de instalación pintar (S2–S5). Nunca antes de la primera interacción, nunca si ya está
 * instalada o descartada; en iOS la hoja de instrucciones; en Chromium solo con el evento guardado.
 */
export function decidirAviso(e: EntradaDecisionAviso): AvisoInstalacion {
  if (e.instalada || e.descartado || !e.interactuo) return 'ninguno';
  if (e.plataforma === 'ios') return 'ios';
  if (e.plataforma === 'chromium' && e.eventoCapturado) return 'chromium';
  return 'ninguno';
}

/**
 * Ruta del flujo de captura (`/reportar` y sus pasos). Ahí no se pinta ningún aviso de la PWA: el
 * de instalación distraería y el de versión nueva invitaría a recargar con la cámara abierta o con
 * fotos aún sin guardar. Se muestran al salir del flujo.
 */
export function enFlujoDeCaptura(url: string): boolean {
  const ruta = url.split(/[?#]/, 1)[0] ?? '';
  return ruta === '/reportar' || ruta.startsWith('/reportar/');
}

/** true si toca volver a preguntar por una versión nueva (nunca preguntada o ≥ intervalo). */
export function debeComprobarVersion(ultima: number | null, ahora: number, intervalo = INTERVALO_COMPROBACION_MS): boolean {
  return ultima === null || ahora - ultima >= intervalo;
}

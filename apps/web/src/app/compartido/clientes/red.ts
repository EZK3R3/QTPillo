/**
 * Límites de tiempo y esperas con azar para la red del navegador (lógica pura, sin Angular).
 *
 * - Toda petición HTTP del cliente Supabase (PostgREST, RPC, Auth y Storage) y de los clientes propios lleva un límite:
 *   una petición colgada no retiene el cerrojo de envíos de la cola (`qtpillo-cola-envios`) en todas las pestañas ni
 *   el cerrojo de refresco de Auth. Al vencer, `fetch` se rechaza con un `DOMException` `TimeoutError`, que los
 *   clasificadores tratan como falla de red (reintentable).
 * - Las esperas entre reintentos usan «full jitter» (azar uniforme entre 0 y el techo): muchos dispositivos que
 *   recuperan la conexión a la vez no golpean el servidor en el mismo instante.
 */

/** Límite de una petición corriente: lecturas, RPC, Auth y la API propia. */
export const LIMITE_PETICION_MS = 30_000;
/** Límite de una subida o descarga de Storage y de un formulario con fotos: varios MB por una red móvil lenta. */
export const LIMITE_TRANSFERENCIA_MS = 120_000;

/** Fuente de azar en [0, 1) (inyectable en las pruebas). */
export type Aleatorio = () => number;

/** Espera con «full jitter»: un valor uniforme entre 0 y `techoMs` (entero, acotado a ese rango). */
export function esperaConJitter(techoMs: number, aleatorio: Aleatorio = Math.random): number {
  const techo = Math.max(0, techoMs);
  const fraccion = Math.min(1, Math.max(0, aleatorio()));
  return Math.min(techo, Math.floor(fraccion * techo));
}

/** Espera de un sondeo periódico: `baseMs` ± `amplitud` (fracción), para que las pestañas no se sincronicen. */
export function intervaloConJitter(baseMs: number, aleatorio: Aleatorio = Math.random, amplitud = 0.2): number {
  const desvio = (Math.min(1, Math.max(0, aleatorio())) * 2 - 1) * amplitud;
  return Math.max(0, Math.round(baseMs * (1 + desvio)));
}

/**
 * Señal que se aborta al vencer `ms` (con un `DOMException` `TimeoutError`, como `AbortSignal.timeout`) o cuando se
 * aborta `externa` (la que traía la petición, p. ej. «Detener»). El plazo corre con `setTimeout` (no con
 * `AbortSignal.timeout`, cuyo reloj interno no siguen los relojes falsos de las pruebas); la unión usa `AbortSignal.any`
 * cuando existe y, si no, un `AbortController` equivalente.
 */
export function senalConLimite(ms: number, externa?: AbortSignal | null): AbortSignal {
  const limite = temporizada(ms);
  if (!externa) return limite;
  if (typeof AbortSignal.any === 'function') return AbortSignal.any([externa, limite]);
  const control = new AbortController();
  const abortar = (origen: AbortSignal) => () => control.abort(origen.reason);
  if (externa.aborted) control.abort(externa.reason);
  else if (limite.aborted) control.abort(limite.reason);
  else {
    externa.addEventListener('abort', abortar(externa), { once: true });
    limite.addEventListener('abort', abortar(limite), { once: true });
  }
  return control.signal;
}

function temporizada(ms: number): AbortSignal {
  const control = new AbortController();
  setTimeout(() => control.abort(new DOMException('signal timed out', 'TimeoutError')), ms);
  return control.signal;
}

/** URL de cualquier entrada de `fetch` (texto, `URL` o `Request`). */
export function urlDeEntrada(entrada: RequestInfo | URL): string {
  if (typeof entrada === 'string') return entrada;
  if (entrada instanceof URL) return entrada.href;
  return entrada.url;
}

/** true si la petición transfiere un objeto de Storage (subida o descarga): lleva el límite largo. */
export function esTransferenciaStorage(entrada: RequestInfo | URL): boolean {
  return /\/storage\/v1\/object\//.test(urlDeEntrada(entrada));
}

export interface OpcionesFetchConLimite {
  readonly peticionMs?: number;
  readonly transferenciaMs?: number;
}

/**
 * `fetch` con límite para `createClient(…, { global: { fetch } })`: cada petición recibe una señal que vence a los
 * `peticionMs` (o `transferenciaMs` si es un objeto de Storage), combinada con la señal que ya traía. `base` se lee en
 * cada llamada, así un `fetch` sustituido después (pruebas) también se usa.
 */
export function fetchConLimite(base: () => typeof fetch, opciones: OpcionesFetchConLimite = {}): typeof fetch {
  const peticionMs = opciones.peticionMs ?? LIMITE_PETICION_MS;
  const transferenciaMs = opciones.transferenciaMs ?? LIMITE_TRANSFERENCIA_MS;
  return (entrada: RequestInfo | URL, init?: RequestInit) => {
    const ms = esTransferenciaStorage(entrada) ? transferenciaMs : peticionMs;
    const externa = init?.signal ?? (entrada instanceof Request ? entrada.signal : null);
    return base()(entrada, { ...init, signal: senalConLimite(ms, externa) });
  };
}

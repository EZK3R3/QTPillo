/**
 * Superficies de despliegue de la única app (DA-54) y traspaso de sesión por fragmento efímero (DA-40). Lógica pura:
 * sin Angular, sin `window`, sin reloj propio (`ahora` en milisegundos llega como argumento).
 *
 * - `portal`: PWA ciudadana; `/backoffice/**` y `/entrar` salen al origen del backoffice.
 * - `backoffice`: `/entrar`, `/backoffice/**` y `/verificar/**`; el resto redirige a `/entrar`.
 * - `todo`: las tres superficies en un solo origen (desarrollo, e2e y despliegue único).
 */

export const SUPERFICIES = ['portal', 'backoffice', 'todo'] as const;
export type Superficie = (typeof SUPERFICIES)[number];

/** Ruta del backoffice que consume el traspaso. */
export const RUTA_TRASPASO = '/entrar';
/**
 * Valor de `type` que marca el fragmento como traspaso propio: solo lo procesa `TraspasoSesionService` (auth-js no
 * lee la URL: `detectSessionInUrl: false`).
 */
export const TIPO_TRASPASO = 'traspaso';
/**
 * Margen de 120 s del traspaso: antigüedad máxima del enlace medida con `expires_at − expires_in` del propio
 * fragmento, y adelanto de reloj admitido al access token. Lo primero evita reutilizar un enlace rancio (una pestaña
 * olvidada, un «Atrás») pero **no es una barrera**: los dos campos viajan en el fragmento y quien lo obtenga puede
 * reescribirlos. La cota real la pone el access token firmado (`vigenciaToken`).
 */
export const VIGENCIA_TRASPASO_S = 120;

/** Los que auth-js 2.116 exige en un fragmento de sesión (`_getSessionFromURL`) más `expires_at`, que mide la antigüedad. */
const OBLIGATORIOS = ['access_token', 'refresh_token', 'expires_in', 'expires_at', 'token_type'] as const;

export function esSuperficie(valor: unknown): valor is Superficie {
  return typeof valor === 'string' && (SUPERFICIES as readonly string[]).includes(valor);
}

/**
 * URL absoluta de una ruta del backoffice en otro origen, con `?volver=` codificado. `base` es el origen del
 * backoffice (se recortan espacios y barras finales); `ruta` empieza por `/`.
 */
export function urlBackoffice(base: string, ruta: string, volver?: string | null): string {
  const origen = base.trim().replace(/\/+$/, '');
  const camino = ruta.startsWith('/') ? ruta : `/${ruta}`;
  return volver ? `${origen}${camino}?volver=${encodeURIComponent(volver)}` : `${origen}${camino}`;
}

export interface TokensTraspaso {
  readonly access_token: string;
  readonly refresh_token: string;
}

export type ErrorTraspaso = 'faltan_parametros' | 'antiguo' | 'ruta' | 'superficie';

export type LecturaTraspaso = { readonly tokens: TokensTraspaso } | { readonly error: ErrorTraspaso };

/** Parámetros de un fragmento (`#a=1&b=2`); vacío si no hay. */
function parametrosDe(hash: string): URLSearchParams {
  return new URLSearchParams(hash.startsWith('#') ? hash.slice(1) : hash);
}

/** true si el fragmento se declara traspaso (`type=traspaso`), sea válido o no. */
export function esFragmentoTraspaso(hash: string | null | undefined): boolean {
  return Boolean(hash) && parametrosDe(hash ?? '').get('type') === TIPO_TRASPASO;
}

/** Lo que el traspaso lee del access token: los dos instantes que el emisor firmó. */
export interface VigenciaToken {
  /** `iat`: cuándo lo emitió Auth, en segundos Unix. */
  readonly emitido: number;
  /** `exp`: cuándo deja de servir, en segundos Unix. */
  readonly vence: number;
}

/**
 * `iat` y `exp` del payload de un JWT, sin verificar la firma: aquí no hay clave con la que verificarla y de nada
 * serviría un token bien formado pero ajeno. La verificación real la hace el servidor cada vez que se usa el token
 * (Auth y PostgREST); esto solo acota qué se acepta traspasar. `null` si no hay payload, si no es base64 de un JSON
 * o si le faltan los dos instantes: fallo cerrado.
 */
export function vigenciaToken(token: string | null | undefined): VigenciaToken | null {
  const payload = (token ?? '').split('.')[1];
  if (!payload) return null;
  try {
    // `atob` admite base64 sin relleno y rechaza lo que no es base64; base64url solo cambia dos caracteres.
    const { iat, exp } = JSON.parse(atob(payload.replace(/-/g, '+').replace(/_/g, '/'))) as { iat: number; exp: number };
    return Number.isFinite(iat) && Number.isFinite(exp) ? { emitido: iat, vence: exp } : null;
  } catch {
    return null;
  }
}

/**
 * Lee un fragmento de traspaso en el arranque del backoffice. `null` si el fragmento no es de traspaso (un enlace
 * mágico sigue su camino hacia auth-js). Rechazos, en este orden:
 * - `superficie`: la superficie no recibe traspasos (solo `backoffice` y `todo`);
 * - `ruta`: el traspaso llega por cualquier ruta distinta de `/entrar`;
 * - `faltan_parametros`: falta alguno de `access_token`, `refresh_token`, `expires_in`, `token_type` (bearer) o
 *   `expires_at`, no son enteros, o el access token no es un JWT con `iat` y `exp` legibles (fallo cerrado);
 * - `antiguo`: el access token ya venció o dice haberse emitido más de 120 s en el futuro (`exp` e `iat` firmados: la
 *   única cota que quien obtenga el fragmento no puede reescribir), o el enlace se construyó hace más de 120 s
 *   (`expires_at − expires_in`, campos del propio fragmento: contra enlaces rancios, no contra un fragmento robado).
 */
export function leerTraspaso(hash: string | null | undefined, pathname: string, superficie: Superficie, ahora: number): LecturaTraspaso | null {
  if (!esFragmentoTraspaso(hash)) return null;
  if (superficie === 'portal') return { error: 'superficie' };
  if (pathname.replace(/\/+$/, '') !== RUTA_TRASPASO) return { error: 'ruta' };
  const p = parametrosDe(hash ?? '');
  if (OBLIGATORIOS.some((clave) => !p.get(clave)) || p.get('token_type')?.toLowerCase() !== 'bearer') {
    return { error: 'faltan_parametros' };
  }
  // Instante declarado de construcción del enlace; no entero (ausente, decimal o texto) = fragmento mal formado.
  const construido = Number(p.get('expires_at')) - Number(p.get('expires_in'));
  const acceso = p.get('access_token') as string;
  const vigencia = vigenciaToken(acceso);
  if (vigencia === null || !Number.isInteger(construido)) return { error: 'faltan_parametros' };
  const ahoraS = Math.floor(ahora / 1000);
  if (vigencia.vence <= ahoraS || vigencia.emitido - ahoraS > VIGENCIA_TRASPASO_S) return { error: 'antiguo' };
  if (Math.abs(ahoraS - construido) > VIGENCIA_TRASPASO_S) return { error: 'antiguo' };
  return { tokens: { access_token: acceso, refresh_token: p.get('refresh_token') ?? '' } };
}

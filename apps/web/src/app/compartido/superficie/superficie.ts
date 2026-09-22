/**
 * Superficies de despliegue de la única app (DA-38) y traspaso de sesión por fragmento efímero (DA-39). Lógica pura:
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
/** Valor de `type` que marca el fragmento como traspaso propio (auth-js no lo procesa: `detectSessionInUrl`). */
export const TIPO_TRASPASO = 'traspaso';
/** Antigüedad máxima del fragmento, en segundos, medida desde que el portal lo construyó. */
export const VIGENCIA_TRASPASO_S = 120;

/** Parámetros que auth-js 2.116 exige en un fragmento de sesión (`_getSessionFromURL`). */
const OBLIGATORIOS = ['access_token', 'refresh_token', 'expires_in', 'token_type'] as const;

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

/** Lo mínimo de una sesión de Supabase que viaja en el traspaso. */
export interface SesionTraspasable {
  readonly access_token: string;
  readonly refresh_token: string;
  /** Vencimiento del access token en segundos Unix (auth-js lo calcula al guardar la sesión). */
  readonly expires_at?: number | null;
}

export interface TokensTraspaso {
  readonly access_token: string;
  readonly refresh_token: string;
}

export type ErrorTraspaso = 'faltan_parametros' | 'antiguo' | 'ruta' | 'superficie';

export type LecturaTraspaso = { readonly tokens: TokensTraspaso } | { readonly error: ErrorTraspaso };

/**
 * Fragmento `#access_token=…&refresh_token=…&expires_in=…&expires_at=…&token_type=bearer&type=traspaso`.
 * `expires_in` se recalcula como los segundos que le quedan al access token en `ahora`, de modo que
 * `expires_at − expires_in` es el instante en que se construyó el fragmento (la misma cuenta con la que auth-js
 * juzga la antigüedad de un enlace). Sin tokens, sin vencimiento o con el access token ya vencido → `null`: no se
 * traspasa nada y el backoffice pide entrar.
 */
export function fragmentoTraspaso(sesion: SesionTraspasable | null | undefined, ahora: number): string | null {
  if (!sesion?.access_token || !sesion.refresh_token) return null;
  const vence = sesion.expires_at;
  if (typeof vence !== 'number' || !Number.isFinite(vence)) return null;
  const ahoraS = Math.floor(ahora / 1000);
  const restante = Math.floor(vence) - ahoraS;
  if (restante <= 0) return null;
  const parametros = new URLSearchParams({
    access_token: sesion.access_token,
    refresh_token: sesion.refresh_token,
    expires_in: String(restante),
    expires_at: String(Math.floor(vence)),
    token_type: 'bearer',
    type: TIPO_TRASPASO,
  });
  return `#${parametros.toString()}`;
}

/** Parámetros de un fragmento (`#a=1&b=2`); vacío si no hay. */
function parametrosDe(hash: string): URLSearchParams {
  return new URLSearchParams(hash.startsWith('#') ? hash.slice(1) : hash);
}

/** true si el fragmento se declara traspaso (`type=traspaso`), sea válido o no. */
export function esFragmentoTraspaso(hash: string | null | undefined): boolean {
  return Boolean(hash) && parametrosDe(hash ?? '').get('type') === TIPO_TRASPASO;
}

const entero = (valor: string | null): number | null => (valor !== null && /^-?\d+$/.test(valor) ? Number(valor) : null);

/**
 * Lee un fragmento de traspaso en el arranque del backoffice. `null` si el fragmento no es de traspaso (un enlace
 * mágico sigue su camino hacia auth-js). Rechazos, en este orden:
 * - `superficie`: la superficie no recibe traspasos (solo `backoffice` y `todo`);
 * - `ruta`: el traspaso llega por cualquier ruta distinta de `/entrar`;
 * - `faltan_parametros`: falta alguno de `access_token`, `refresh_token`, `expires_in`, `token_type` (bearer) o
 *   `expires_at`, o no son enteros (sin `expires_at` no se puede medir la antigüedad: fallo cerrado);
 * - `antiguo`: se construyó hace más de 120 s (`expires_at − expires_in`) o dice venir del futuro más de 120 s.
 */
export function leerTraspaso(hash: string | null | undefined, pathname: string, superficie: Superficie, ahora: number): LecturaTraspaso | null {
  if (!esFragmentoTraspaso(hash)) return null;
  if (superficie === 'portal') return { error: 'superficie' };
  if (pathname.replace(/\/+$/, '') !== RUTA_TRASPASO) return { error: 'ruta' };
  const p = parametrosDe(hash ?? '');
  if (OBLIGATORIOS.some((clave) => !p.get(clave)) || p.get('token_type')?.toLowerCase() !== 'bearer') {
    return { error: 'faltan_parametros' };
  }
  const expiraEn = entero(p.get('expires_in'));
  const expiraA = entero(p.get('expires_at'));
  if (expiraEn === null || expiraA === null) return { error: 'faltan_parametros' };
  const emitido = expiraA - expiraEn;
  const ahoraS = Math.floor(ahora / 1000);
  if (Math.abs(ahoraS - emitido) > VIGENCIA_TRASPASO_S) return { error: 'antiguo' };
  return { tokens: { access_token: p.get('access_token') ?? '', refresh_token: p.get('refresh_token') ?? '' } };
}

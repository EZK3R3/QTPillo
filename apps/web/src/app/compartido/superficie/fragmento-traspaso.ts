/**
 * Construcción del fragmento de traspaso (DA-40), solo en el portal y solo cuando alguien del personal pulsa «Ir al
 * backoffice». Vive aparte de `superficie.ts` —que sí entra en el bundle inicial, porque el backoffice tiene que leer
 * el fragmento al arrancar— y `TraspasoSesionService.preparar()` lo carga con `import()` en ese momento: en la
 * superficie `backoffice` no se descarga nunca. Lógica pura: sin Angular, sin `window`, sin reloj propio.
 */

import { TIPO_TRASPASO } from './superficie';

/** Lo mínimo de una sesión de Supabase que viaja en el traspaso. */
export interface SesionTraspasable {
  readonly access_token: string;
  readonly refresh_token: string;
  /** Vencimiento del access token en segundos Unix (auth-js lo calcula al guardar la sesión). */
  readonly expires_at?: number | null;
}

/**
 * Fragmento `#access_token=…&refresh_token=…&expires_in=…&expires_at=…&token_type=bearer&type=traspaso`.
 * `expires_in` se recalcula como los segundos que le quedan al access token en `ahora`, de modo que
 * `expires_at − expires_in` es el instante en que se construyó el fragmento (la misma cuenta con la que auth-js
 * juzga la antigüedad de un enlace; el backoffice la usa solo contra enlaces rancios y juzga la validez real con el
 * `iat`/`exp` firmados del token). Sin tokens, sin vencimiento o con el access token ya vencido → `null`: no se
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

/** Lo que el portal necesita para soltar su sesión al construir el fragmento. */
export interface EntornoPreparacion {
  readonly auth: {
    getSession(): Promise<{ data: { session: SesionTraspasable | null } }>;
    stopAutoRefresh(): Promise<void>;
  };
  readonly almacen: Pick<Storage, 'removeItem'>;
  /** Clave con la que supabase-js persiste la sesión (`sb-<ref>-auth-token`). */
  readonly clave: string;
  readonly ahora: number;
}

/**
 * Construye el fragmento y cierra la copia local del portal SIN llamar a Auth: detiene el refresco automático y borra
 * la entrada del almacenamiento (`signOut`, incluso con `scope: 'local'`, llamaría a `POST /logout` y el servidor
 * revocaría la sesión que se está traspasando). Sin fragmento no se toca nada.
 */
export async function prepararTraspaso(entorno: EntornoPreparacion): Promise<string | null> {
  const { data } = await entorno.auth.getSession();
  const fragmento = fragmentoTraspaso(data.session, entorno.ahora);
  if (fragmento === null) return null;
  await entorno.auth.stopAutoRefresh();
  entorno.almacen.removeItem(entorno.clave);
  return fragmento;
}

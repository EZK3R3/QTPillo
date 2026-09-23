import { Injectable } from '@angular/core';
import { createClient, type SupabaseClient } from '@supabase/supabase-js';
import type { Database } from '@contratos/generated/database.types';

import { environment } from '../../../environments/environment';

/** Cliente Supabase tipado con los esquemas `public` y `antifraude` de los contratos generados. */
export type ClienteSupabase = SupabaseClient<Database>;

/**
 * `detectSessionInUrl` como función (auth-js 2.116 `_isImplicitGrantCallback`): la misma regla que el valor `true`
 * —fragmento con `access_token`, `error`, `error_description` o `error_code`— salvo `type=traspaso`, que consume
 * `TraspasoSesionService` con sus propias guardas (ruta, superficie, antigüedad) y `setSession` + `refreshSession`
 * explícitos (DA-40). Así un enlace mágico sigue creando la sesión y el traspaso nunca se procesa dos veces.
 */
export function detectarSesionEnUrl(_url: URL, params: Readonly<Record<string, string>>): boolean {
  return Boolean(params['access_token'] || params['error'] || params['error_description'] || params['error_code']) && params['type'] !== 'traspaso';
}

/**
 * Opciones de Auth del cliente (DA-18): flujo implícito explícito para que el enlace mágico llegue como
 * `#access_token=…` y `detectSessionInUrl` cree la sesión en cualquier dispositivo o navegador que abra el
 * enlace (PKCE exigiría el mismo navegador que lo pidió). La sesión persiste en localStorage y el JWT se
 * refresca solo.
 */
export const OPCIONES_AUTH = {
  flowType: 'implicit',
  detectSessionInUrl: detectarSesionEnUrl,
  persistSession: true,
  autoRefreshToken: true,
} as const;

/**
 * Clave de la sesión en localStorage: la misma que supabase-js calcula por defecto (`sb-<ref>-auth-token`), fijada
 * explícitamente para que el traspaso pueda cerrar la copia local sin llamar a Auth.
 */
export function claveAlmacenSesion(supabaseUrl: string): string {
  return `sb-${new URL(supabaseUrl).hostname.split('.')[0]}-auth-token`;
}

/**
 * Singleton del cliente Supabase del navegador. Solo la clave anon/publishable: la RLS es la
 * barrera real.
 *
 * `antifraude` se consulta con `cliente.schema('antifraude')` (backoffice); `public` por defecto.
 */
@Injectable({ providedIn: 'root' })
export class SupabaseService {
  readonly configurado = environment.supabaseUrl.length > 0 && environment.supabaseAnonKey.length > 0;

  /** Clave de la sesión en el almacenamiento del navegador (ver `claveAlmacenSesion`). */
  readonly claveSesion = claveAlmacenSesion(environment.supabaseUrl || 'https://sin-configurar.invalid');

  readonly cliente: ClienteSupabase = createClient<Database>(
    environment.supabaseUrl || 'https://sin-configurar.invalid',
    environment.supabaseAnonKey || 'sin-configurar',
    {
      auth: { ...OPCIONES_AUTH, storageKey: this.claveSesion },
      db: { schema: 'public' },
    },
  );
}

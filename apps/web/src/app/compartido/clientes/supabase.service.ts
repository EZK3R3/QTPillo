import { Injectable } from '@angular/core';
import { createClient, type SupabaseClient } from '@supabase/supabase-js';
import type { Database } from '@contratos/generated/database.types';

import { environment } from '../../../environments/environment';

/** Cliente Supabase tipado con los esquemas `public` y `antifraude` de los contratos generados. */
export type ClienteSupabase = SupabaseClient<Database>;

/**
 * Opciones de Auth del cliente (DA-18): flujo implícito explícito para que el enlace mágico llegue como
 * `#access_token=…` y `detectSessionInUrl` cree la sesión en cualquier dispositivo o navegador que abra el
 * enlace (PKCE exigiría el mismo navegador que lo pidió). La sesión persiste en localStorage y el JWT se
 * refresca solo.
 */
export const OPCIONES_AUTH = {
  flowType: 'implicit',
  detectSessionInUrl: true,
  persistSession: true,
  autoRefreshToken: true,
} as const;

/**
 * Singleton del cliente Supabase del navegador. Solo la clave anon/publishable: la RLS es la
 * barrera real.
 *
 * `antifraude` se consulta con `cliente.schema('antifraude')` (backoffice); `public` por defecto.
 */
@Injectable({ providedIn: 'root' })
export class SupabaseService {
  readonly configurado = environment.supabaseUrl.length > 0 && environment.supabaseAnonKey.length > 0;

  readonly cliente: ClienteSupabase = createClient<Database>(
    environment.supabaseUrl || 'https://sin-configurar.invalid',
    environment.supabaseAnonKey || 'sin-configurar',
    {
      auth: { ...OPCIONES_AUTH },
      db: { schema: 'public' },
    },
  );
}

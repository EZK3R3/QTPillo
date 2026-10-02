import { Injectable } from '@angular/core';
import { createClient, type SupabaseClient } from '@supabase/supabase-js';
import type { Database } from '@contratos/generated/database.types';

import { environment } from '../../../environments/environment';
import { fetchConLimite } from './red';

/** Cliente Supabase tipado con los esquemas `public` y `antifraude` de los contratos generados. */
export type ClienteSupabase = SupabaseClient<Database>;

/**
 * Opciones de Auth del cliente (DA-18, DA-76). auth-js nunca lee la URL (`detectSessionInUrl: false`): un
 * `#access_token=…&refresh_token=…` en cualquier ruta no crea ni reemplaza la sesión, así que un enlace preparado con la
 * sesión de otra cuenta no abre esa cuenta en este navegador sin un clic (login CSRF) ni pisa la sesión anónima con
 * reportes. Los correos de Auth llegan a páginas propias con `#token_hash=…&type=…`, que la página verifica cuando la
 * persona pulsa su botón (`verifyOtp`), y el traspaso al backoffice (DA-40) tiene su propia captura en el arranque
 * (`TraspasoSesionService`, con `setSession`). `flowType: 'implicit'` evita que auth-js guarde un verificador PKCE en el
 * almacenamiento. La sesión persiste en localStorage y el JWT se refresca solo.
 */
export const OPCIONES_AUTH = {
  flowType: 'implicit',
  detectSessionInUrl: false,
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
 * Toda petición HTTP del cliente (PostgREST, RPC, Auth y Storage) pasa por `fetchConLimite` (`red.ts`): 30 s por
 * petición y 120 s para subir o bajar un objeto de Storage. Una petición colgada se aborta y libera el cerrojo de la
 * cola (`qtpillo-cola-envios`) y el de refresco de Auth; Realtime va por WebSocket y no cambia.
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
      global: { fetch: fetchConLimite(() => globalThis.fetch) },
    },
  );
}

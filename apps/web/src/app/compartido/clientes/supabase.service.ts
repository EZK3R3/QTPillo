import { Injectable } from '@angular/core';
import { createClient, type SupabaseClient } from '@supabase/supabase-js';
import type { Database } from '@contratos/generated/database.types';

import { environment } from '../../../environments/environment';

/** Cliente Supabase tipado con los esquemas `public` y `antifraude` de los contratos generados. */
export type ClienteSupabase = SupabaseClient<Database>;

/**
 * Singleton del cliente Supabase del navegador. Solo la clave anon/publishable: la RLS es la
 * barrera real. La sesión persiste en localStorage y el JWT se refresca solo.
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
      auth: { persistSession: true, autoRefreshToken: true, detectSessionInUrl: true },
      db: { schema: 'public' },
    },
  );
}

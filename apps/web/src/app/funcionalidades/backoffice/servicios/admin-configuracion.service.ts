import { Injectable, inject } from '@angular/core';
import type { Json } from '@contratos/generated/database.types';

import { SupabaseService } from '../../../compartido/clientes/supabase.service';
import { resolverDato, resolverRespuesta } from '../admin.logica';
import type { ClaveConfiguracion } from '../admin/configuraciones.logica';

export interface VersionConfiguracion {
  readonly id: string;
  readonly clave: string;
  readonly version: number;
  readonly descripcion: string | null;
  readonly vigenteDesde: string;
  readonly vigenteHasta: string | null;
}

export interface ConfiguracionVigente extends VersionConfiguracion {
  readonly valor: Json;
}

const COLUMNAS_VERSION = 'id, clave, version, descripcion, vigente_desde, vigente_hasta' as const;

/**
 * `configuraciones` (las nueve claves) con la sesión del administrador. Lectura por PostgREST; la
 * única escritura es `publicar_configuracion`, que cierra la vigente e inserta la versión siguiente
 * en la misma transacción (DA-17: nunca INSERT/UPDATE directos sobre la tabla).
 */
@Injectable({ providedIn: 'root' })
export class AdminConfiguracionService {
  private readonly supabase = inject(SupabaseService);

  /** Historial de una clave, de la versión más reciente a la primera. */
  async versiones(clave: ClaveConfiguracion): Promise<VersionConfiguracion[]> {
    const data = await resolverRespuesta(
      this.supabase.cliente.from('configuraciones').select(COLUMNAS_VERSION).eq('clave', clave).order('version', { ascending: false }),
    );
    return (data ?? []).map((v) => ({
      id: v.id,
      clave: v.clave,
      version: v.version,
      descripcion: v.descripcion,
      vigenteDesde: v.vigente_desde,
      vigenteHasta: v.vigente_hasta,
    }));
  }

  /**
   * La versión vigente (sin `vigente_hasta`) con su valor, o `null` si la clave no tiene ninguna.
   * Se pide como lista de una fila: con `.maybeSingle()` los tipos generados degradan la fila a `never`.
   */
  async vigente(clave: ClaveConfiguracion): Promise<ConfiguracionVigente | null> {
    const data = await resolverRespuesta(
      this.supabase.cliente
        .from('configuraciones')
        .select('id, clave, version, descripcion, vigente_desde, vigente_hasta, valor')
        .eq('clave', clave)
        .is('vigente_hasta', null)
        .order('version', { ascending: false })
        .limit(1),
    );
    const fila = data?.[0];
    if (!fila) return null;
    return {
      id: fila.id,
      clave: fila.clave,
      version: fila.version,
      descripcion: fila.descripcion,
      vigenteDesde: fila.vigente_desde,
      vigenteHasta: fila.vigente_hasta,
      valor: fila.valor,
    };
  }

  /** Publica la versión siguiente de la clave; devuelve el id de la fila nueva. */
  publicar(clave: ClaveConfiguracion, valor: Json, descripcion: string | null): Promise<string> {
    const limpia = descripcion?.trim();
    return resolverDato(
      this.supabase.cliente.rpc('publicar_configuracion', {
        p_clave: clave,
        p_valor: valor,
        ...(limpia ? { p_descripcion: limpia } : {}),
      }),
    );
  }
}

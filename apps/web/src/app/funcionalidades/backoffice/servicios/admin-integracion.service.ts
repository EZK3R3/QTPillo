import { Injectable, inject } from '@angular/core';

import { SupabaseService } from '../../../compartido/clientes/supabase.service';
import { ErrorAdmin, resolverDato, resolverRespuesta } from '../admin.logica';

export interface ClienteIntegracion {
  readonly id: string;
  readonly nombre: string;
  readonly prefijoClave: string;
  readonly scopes: readonly string[];
  readonly activo: boolean;
  readonly expiraEn: string | null;
  readonly ultimoUsoEn: string | null;
  readonly creadoEn: string;
}

/** Resultado de crear o rotar: la `apiKey` completa se ve UNA vez y nunca se persiste en el cliente. */
export interface ClaveEmitida {
  readonly clienteId: string;
  readonly prefijoClave: string;
  readonly apiKey: string;
}

export interface ClaveFirma {
  readonly id: string;
  readonly nombre: string;
  readonly algoritmo: string;
  readonly huella: string;
  readonly vigenteDesde: string;
  readonly vigenteHasta: string | null;
  readonly creadoEn: string;
}

/**
 * Clientes de integración (MCP y espejo REST) y claves de firma Ed25519 con la sesión del
 * administrador. Lecturas sin `api_key_hash` ni `creado_por`; toda escritura es una RPC auditada
 * (`crear_`, `rotar_`, `cambiar_activo_cliente_integracion`, `registrar_clave_firma`). La api key
 * que devuelven crear y rotar solo existe en memoria de la vista hasta que se cierra (E4.1).
 */
@Injectable({ providedIn: 'root' })
export class AdminIntegracionService {
  private readonly supabase = inject(SupabaseService);

  async clientes(): Promise<ClienteIntegracion[]> {
    const data = await resolverRespuesta(
      this.supabase.cliente
        .from('clientes_integracion')
        .select('id, nombre, prefijo_clave, scopes, activo, expira_en, ultimo_uso_en, creado_en')
        .order('activo', { ascending: false })
        .order('creado_en', { ascending: false }),
    );
    return (data ?? []).map((c) => ({
      id: c.id,
      nombre: c.nombre,
      prefijoClave: c.prefijo_clave,
      scopes: c.scopes,
      activo: c.activo,
      expiraEn: c.expira_en,
      ultimoUsoEn: c.ultimo_uso_en,
      creadoEn: c.creado_en,
    }));
  }

  /** Las RPC `returns table` llegan como lista de una fila; `.single()` degrada el tipo generado a `never`. */
  async crearCliente(nombre: string, scopes: readonly string[], expiraEn: string | null): Promise<ClaveEmitida> {
    const filas = await resolverDato(
      this.supabase.cliente.rpc('crear_cliente_integracion', {
        p_nombre: nombre.trim(),
        p_scopes: [...scopes],
        ...(expiraEn ? { p_expira_en: expiraEn } : {}),
      }),
    );
    const fila = filas[0];
    if (!fila) throw new ErrorAdmin('ADM-DESC', 'La base no devolvió la clave del cliente. Revisa la tabla antes de repetir.');
    return { clienteId: fila.cliente_id, prefijoClave: fila.prefijo_clave, apiKey: fila.api_key };
  }

  async rotarCliente(clienteId: string): Promise<ClaveEmitida> {
    const filas = await resolverDato(this.supabase.cliente.rpc('rotar_cliente_integracion', { p_cliente_id: clienteId }));
    const fila = filas[0];
    if (!fila) throw new ErrorAdmin('ADM-DESC', 'La base no devolvió la clave rotada. Revisa la tabla antes de repetir.');
    return { clienteId, prefijoClave: fila.prefijo_clave, apiKey: fila.api_key };
  }

  async cambiarActivo(clienteId: string, activo: boolean): Promise<void> {
    await resolverRespuesta(this.supabase.cliente.rpc('cambiar_activo_cliente_integracion', { p_cliente_id: clienteId, p_activo: activo }));
  }

  async claves(): Promise<ClaveFirma[]> {
    const data = await resolverRespuesta(
      this.supabase.cliente
        .from('claves_firma')
        .select('id, nombre, algoritmo, huella, vigente_desde, vigente_hasta, creado_en')
        .order('vigente_desde', { ascending: false }),
    );
    return (data ?? []).map((k) => ({
      id: k.id,
      nombre: k.nombre,
      algoritmo: k.algoritmo,
      huella: k.huella,
      vigenteDesde: k.vigente_desde,
      vigenteHasta: k.vigente_hasta,
      creadoEn: k.creado_en,
    }));
  }

  /** Registra la clave PÚBLICA (32 bytes en base64) y, si se indica, cierra la que reemplaza. */
  registrarClave(nombre: string, clavePublicaBase64: string, reemplazaId: string | null): Promise<string> {
    return resolverDato(
      this.supabase.cliente.rpc('registrar_clave_firma', {
        p_nombre: nombre.trim(),
        p_clave_publica: clavePublicaBase64,
        ...(reemplazaId ? { p_reemplaza_id: reemplazaId } : {}),
      }),
    );
  }
}

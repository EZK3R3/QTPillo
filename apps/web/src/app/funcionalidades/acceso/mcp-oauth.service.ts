import { Injectable, inject } from '@angular/core';

import { LIMITE_PETICION_MS, senalConLimite } from '../../compartido/clientes/red';
import { SupabaseService } from '../../compartido/clientes/supabase.service';
import { environment } from '../../../environments/environment';
import type { TransaccionMcp } from './mcp-oauth.logica';

/** Confirmación pendiente tal como la devuelve `/oauth/confirmaciones` (sin motivo ni datos personales). */
export interface ConfirmacionPendienteMcp {
  id: string;
  numero_expediente: string;
  accion: 'aprobar' | 'rechazar';
  expira_en: string;
}

/** Error acotado del servicio: solo viaja el código, nunca el bearer ni el detalle del servidor. */
export class ErrorMcpOauth extends Error {
  constructor(readonly codigo: string) {
    super(codigo);
    this.name = 'ErrorMcpOauth';
  }
}

const RUTAS = {
  transaccion: (tx: string) => `/oauth/transaccion/${encodeURIComponent(tx)}`,
  aprobar: '/oauth/aprobar',
  cancelar: '/oauth/cancelar',
  confirmaciones: '/oauth/confirmaciones',
  confirmar: (id: string) => `/oauth/confirmaciones/${encodeURIComponent(id)}/confirmar`,
  cancelarConfirmacion: (id: string) => `/oauth/confirmaciones/${encodeURIComponent(id)}/cancelar`,
} as const;

/**
 * Cliente de los endpoints OAuth del MCP de QTPillo para las pantallas del personal.
 *
 * - El bearer (JWT de Supabase) se obtiene con `getSession()` justo antes de cada request y NUNCA se persiste,
 *   se repite ni se guarda en signals; `credentials:'omit'` y `cache:'no-store'` evitan cookies y caché.
 * - Cada petición vence a los `LIMITE_PETICION_MS`: sin respuesta, `sin_conexion`.
 * - Solo se leen respuestas acotadas; el cuerpo remoto no se interpola ni se muestra.
 */
@Injectable({ providedIn: 'root' })
export class McpOauthService {
  private readonly supabase = inject(SupabaseService);
  private readonly base = environment.mcpUrl.trim().replace(/\/+$/, '');

  readonly configurado = this.base.length > 0;

  private async pedir<T>(ruta: string, init: RequestInit = {}): Promise<T> {
    if (!this.configurado) throw new ErrorMcpOauth('sin_configurar');
    const { data } = await this.supabase.cliente.auth.getSession();
    const token = data.session?.access_token;
    if (!token) throw new ErrorMcpOauth('sin_sesion');
    let respuesta: Response;
    try {
      respuesta = await fetch(`${this.base}${ruta}`, {
        ...init,
        credentials: 'omit',
        cache: 'no-store',
        signal: senalConLimite(LIMITE_PETICION_MS, init.signal),
        headers: {
          Accept: 'application/json',
          ...(init.body ? { 'Content-Type': 'application/json' } : {}),
          Authorization: `Bearer ${token}`,
          ...(init.headers ?? {}),
        },
      });
    } catch {
      throw new ErrorMcpOauth('sin_conexion');
    }
    const texto = await respuesta.text();
    if (!respuesta.ok) throw new ErrorMcpOauth(this.codigoDe(respuesta.status, texto));
    try {
      return (texto ? JSON.parse(texto) : {}) as T;
    } catch {
      throw new ErrorMcpOauth('respuesta_invalida');
    }
  }

  private codigoDe(estado: number, _cuerpo: string): string {
    if (estado === 401) return 'sin_sesion';
    if (estado === 403) return 'sesion_anonima';
    if (estado === 404) return 'no_encontrado';
    if (estado === 409) return 'expirado';
    return 'error';
  }

  /**
   * ¿Sigue vigente la transacción de autorización? Su vencimiento y, para mostrarlos antes de conectar, el nombre del
   * cliente y el host (y si es este equipo) al que volverá el navegador.
   */
  vigente(transaccion: string): Promise<TransaccionMcp> {
    return this.pedir(RUTAS.transaccion(transaccion));
  }

  /** Aprueba la conexión; devuelve el callback ya validado por el servidor (con `code` y `state`). */
  aprobar(transaccion: string): Promise<{ redirect_uri: string }> {
    return this.pedir(RUTAS.aprobar, { method: 'POST', body: JSON.stringify({ transaccion }) });
  }

  cancelar(transaccion: string): Promise<{ cancelada: boolean }> {
    return this.pedir(RUTAS.cancelar, { method: 'POST', body: JSON.stringify({ transaccion }) });
  }

  pendientes(): Promise<{ confirmaciones: ConfirmacionPendienteMcp[] }> {
    return this.pedir(RUTAS.confirmaciones);
  }

  confirmar(id: string): Promise<{ estado: string }> {
    return this.pedir(RUTAS.confirmar(id), { method: 'POST', body: JSON.stringify({}) });
  }

  cancelarConfirmacion(id: string): Promise<{ estado: string }> {
    return this.pedir(RUTAS.cancelarConfirmacion(id), { method: 'POST', body: JSON.stringify({}) });
  }
}

import { Injectable, inject } from '@angular/core';

import { SupabaseService } from '../../compartido/clientes/supabase.service';
import {
  clasificarError,
  esExpedienteValido,
  esVerificacionExpediente,
  normalizarExpediente,
  type ResultadoVerificacion,
} from './verificacion.logica';

export { esExpedienteValido, normalizarExpediente } from './verificacion.logica';

/**
 * Verificación pública de un expediente con `rpc('verificar_expediente')` y la clave anon.
 * No pide sesión: nunca llama a `asegurarSesion()`. Cada consulta deja una fila en `auditoria_log`
 * (lo hace la base). `null` → `no_encontrado`, sin distinguir «no existe» de «sin permiso».
 * Una respuesta que no pasa `esVerificacionExpediente` no se pinta: `respuesta_invalida`.
 */
@Injectable({ providedIn: 'root' })
export class VerificacionService {
  private readonly supabase = inject(SupabaseService);

  async verificar(entrada: string): Promise<ResultadoVerificacion> {
    const numero = normalizarExpediente(entrada);
    if (!esExpedienteValido(numero)) return { estado: 'formato_invalido', numero };
    if (!this.supabase.configurado) return { estado: 'sin_configurar', numero };
    try {
      const { data, error } = await this.supabase.cliente.rpc('verificar_expediente', { p_numero_expediente: numero });
      if (error) return clasificarError(error, numero);
      if (data === null) return { estado: 'no_encontrado', numero };
      if (!esVerificacionExpediente(data) || data.numero_expediente !== numero) {
        return { estado: 'respuesta_invalida', numero, codigo: 'VER-FORMA' };
      }
      return { estado: 'valido', numero, datos: data };
    } catch (e) {
      return clasificarError(e, numero);
    }
  }
}

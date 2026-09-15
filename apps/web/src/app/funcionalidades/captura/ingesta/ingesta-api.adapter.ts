import { Injectable, inject } from '@angular/core';
import type { IngestaReporteV1 } from '@contratos/generated/ts/ingesta_reporte.v1';

import { environment } from '../../../../environments/environment';
import { SupabaseService } from '../../../compartido/clientes/supabase.service';
import { confirmarRecibido } from './ingesta-rpc.adapter';
import {
  ErrorIngesta,
  clasificarErrorIngesta,
  type EstadoReporte,
  type PuertoIngesta,
  type ResultadoIngesta,
} from './puerto-ingesta';

/** Cuerpo `application/problem+json` (RFC 9457) con la extensión `code` de services/api. */
export interface Problema {
  readonly type?: string;
  readonly title?: string;
  readonly status?: number;
  readonly detail?: string;
  readonly code?: string;
}

/** Traduce un estado HTTP + problem+json a un error tipado (sin exponer `detail`). */
export function clasificarProblema(status: number, problema: Problema | null): ErrorIngesta {
  const clave = `${problema?.code ?? ''} ${problema?.type ?? ''}`;
  if (/consentimiento|aviso_legal/i.test(clave)) return new ErrorIngesta('consentimiento', String(status));
  return clasificarErrorIngesta({ code: '', message: '', status });
}

async function leerProblema(respuesta: Response): Promise<Problema | null> {
  try {
    const tipo = respuesta.headers.get('content-type') ?? '';
    if (!/json/.test(tipo)) return null;
    return (await respuesta.json()) as Problema;
  } catch {
    return null;
  }
}

/** Ingesta por services/api: `POST /v1/reportes` con el payload intacto y el JWT como Bearer. */
@Injectable()
export class IngestaApiAdapter implements PuertoIngesta {
  private readonly supabase = inject(SupabaseService);

  async ingerir(payload: IngestaReporteV1): Promise<ResultadoIngesta> {
    const { data } = await this.supabase.cliente.auth.getSession();
    const token = data.session?.access_token;
    if (!token) throw new ErrorIngesta('sesion', 'TOKEN');

    let respuesta: Response;
    try {
      respuesta = await fetch(`${environment.apiUrl.replace(/\/+$/, '')}/v1/reportes`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Accept: 'application/json, application/problem+json',
          Authorization: `Bearer ${token}`,
        },
        body: JSON.stringify(payload),
      });
    } catch (e) {
      throw new ErrorIngesta('red', '', e);
    }

    if (respuesta.ok) {
      const cuerpo = (await respuesta.json().catch(() => ({}))) as Partial<Record<'reporte_id' | 'estado' | 'recibido_en', string>>;
      return {
        reporte_id: cuerpo.reporte_id ?? payload.reporte_id,
        estado: (cuerpo.estado as EstadoReporte | undefined) ?? null,
        recibido_en: cuerpo.recibido_en ?? null,
        ya_recibido: false,
      };
    }
    if (respuesta.status === 409) return confirmarRecibido(this.supabase.cliente, payload.reporte_id);
    throw clasificarProblema(respuesta.status, await leerProblema(respuesta));
  }
}

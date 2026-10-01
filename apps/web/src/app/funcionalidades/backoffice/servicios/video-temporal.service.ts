import { Injectable, inject } from '@angular/core';

import { ApiCustodiaCliente } from '../../../compartido/clientes/api-custodia.cliente';
import { ErrorApi } from '../../../compartido/clientes/api-custodia.logica';

/** Un fotograma anonimizado de la secuencia; `t_ms` es la posición temporal (`null` en las recibidas). */
export interface FotogramaSecuencia {
  readonly id: string;
  readonly tipo: string;
  readonly indice: number;
  readonly origen: string;
  readonly t_ms: number | null;
  readonly ancho_px: number;
  readonly alto_px: number;
  readonly url_firmada: string | null;
}

export interface SecuenciaClip {
  readonly reporte_id: string;
  readonly estado_clip: string;
  readonly mensaje: string | null;
  readonly fotogramas: readonly FotogramaSecuencia[];
}

export interface SolicitudVideo {
  readonly solicitud_id: string;
  readonly estado: string;
}

export interface EstadoVideo {
  readonly solicitud_id: string;
  readonly estado: string;
  readonly expira_en: string | null;
}

export interface UrlVideo {
  readonly url: string;
  readonly ttl_segundos: number;
  readonly expira_en: string;
}

/** Video temporal abierto en memoria: `blob:` con revocación programada. `cerrar()` revoca ya y es idempotente. */
export interface VideoTemporalAbierto {
  readonly solicitudId: string;
  readonly objectUrl: string;
  readonly revocarEn: number;
  cerrar(): void;
}

export const INTERVALO_POLL_MS = 3000;
export const ESPERA_MAXIMA_POLL_MS = 120000;

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const esObjeto = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v !== null && !Array.isArray(v);
const esUuid = (v: unknown): v is string => typeof v === 'string' && UUID.test(v);

export function esSecuenciaClip(valor: unknown): valor is SecuenciaClip {
  if (!esObjeto(valor) || !esUuid(valor['reporte_id']) || typeof valor['estado_clip'] !== 'string') return false;
  if (valor['mensaje'] !== null && typeof valor['mensaje'] !== 'string') return false;
  const fotos = valor['fotogramas'];
  if (!Array.isArray(fotos)) return false;
  return fotos.every(
    (f) =>
      esObjeto(f) &&
      esUuid(f['id']) &&
      typeof f['tipo'] === 'string' &&
      typeof f['indice'] === 'number' &&
      typeof f['origen'] === 'string' &&
      (f['t_ms'] === null || typeof f['t_ms'] === 'number') &&
      typeof f['ancho_px'] === 'number' &&
      typeof f['alto_px'] === 'number' &&
      (f['url_firmada'] === null || typeof f['url_firmada'] === 'string'),
  );
}

export function esSolicitudVideo(valor: unknown): valor is SolicitudVideo {
  return esObjeto(valor) && esUuid(valor['solicitud_id']) && typeof valor['estado'] === 'string';
}

export function esEstadoVideo(valor: unknown): valor is EstadoVideo {
  return (
    esObjeto(valor) &&
    esUuid(valor['solicitud_id']) &&
    typeof valor['estado'] === 'string' &&
    (valor['expira_en'] === null || typeof valor['expira_en'] === 'string')
  );
}

export function esUrlVideo(valor: unknown): valor is UrlVideo {
  return (
    esObjeto(valor) &&
    typeof valor['url'] === 'string' &&
    /^https:\/\//i.test(valor['url']) &&
    typeof valor['ttl_segundos'] === 'number' &&
    valor['ttl_segundos'] > 0 &&
    typeof valor['expira_en'] === 'string' &&
    !Number.isNaN(Date.parse(valor['expira_en']))
  );
}

export function rutaSecuencia(reporteId: string): string {
  if (!esUuid(reporteId)) throw new ErrorApi('reporte_id_invalido', 0);
  return `/v1/reportes/${reporteId.toLowerCase()}/secuencia`;
}

export function rutaVideoTemporal(reporteId: string): string {
  if (!esUuid(reporteId)) throw new ErrorApi('reporte_id_invalido', 0);
  return `/v1/reportes/${reporteId.toLowerCase()}/video-temporal`;
}

/**
 * Secuencia visual y video anonimizado bajo demanda (CA-backoffice-visor-secuencia, D8): usa la API de custodia
 * (JWT del validador). La secuencia se lee directo; el video se pide, se espera por polling y se abre como `blob:`
 * revocado al vencer o al cerrar. Nunca se persiste ni se prefetchea sin clic.
 */
@Injectable({ providedIn: 'root' })
export class VideoTemporalService {
  private readonly api = inject(ApiCustodiaCliente);

  readonly disponible = this.api.configurado;

  secuencia(reporteId: string): Promise<SecuenciaClip> {
    return this.api.get(rutaSecuencia(reporteId), esSecuenciaClip);
  }

  solicitar(reporteId: string): Promise<SolicitudVideo> {
    return this.api.post(rutaVideoTemporal(reporteId), {}, esSolicitudVideo);
  }

  estado(reporteId: string, solicitudId?: string): Promise<EstadoVideo> {
    const query = solicitudId ? `?solicitud_id=${encodeURIComponent(solicitudId)}` : '';
    return this.api.get(`${rutaVideoTemporal(reporteId)}/estado${query}`, esEstadoVideo);
  }

  url(reporteId: string, solicitudId: string): Promise<UrlVideo> {
    return this.api.get(`${rutaVideoTemporal(reporteId)}/url?solicitud_id=${encodeURIComponent(solicitudId)}`, esUrlVideo);
  }

  /** Polling del estado hasta `listo` (o hasta agotar la espera). `video_vencido`/`fallido` cortan de inmediato. */
  async esperarListo(reporteId: string, solicitudId: string, ahora: () => number = Date.now): Promise<EstadoVideo> {
    const limite = ahora() + ESPERA_MAXIMA_POLL_MS;
    for (;;) {
      const estado = await this.estado(reporteId, solicitudId);
      if (estado.estado === 'listo' || estado.estado === 'fallido' || estado.estado === 'vencido') return estado;
      if (ahora() >= limite) return estado;
      await new Promise((resolver) => setTimeout(resolver, INTERVALO_POLL_MS));
    }
  }

  /** Descarga el video listo y lo entrega como `blob:` revocado en `min(ttl, expira_en − ahora)`. */
  async abrirVideo(reporteId: string, solicitudId: string, alRevocar?: () => void): Promise<VideoTemporalAbierto> {
    const url = await this.url(reporteId, solicitudId);
    // Revoca en `min(ttl_segundos, expira_en − ahora)`, nunca negativo.
    const expira = Date.parse(url.expira_en);
    const revocarEn = Math.max(0, Math.min(url.ttl_segundos * 1000, Number.isNaN(expira) ? url.ttl_segundos * 1000 : expira - Date.now()));
    if (revocarEn <= 0) throw new ErrorApi('video_vencido', 410);

    let respuesta: Response;
    try {
      respuesta = await fetch(url.url, { credentials: 'omit', cache: 'no-store' });
    } catch {
      throw new ErrorApi('red', 0);
    }
    if (!respuesta.ok) throw new ErrorApi('descarga_fallida', respuesta.status);
    const objectUrl = URL.createObjectURL(await respuesta.blob());

    let abierto = true;
    const cerrar = (): void => {
      if (!abierto) return;
      abierto = false;
      clearTimeout(temporizador);
      URL.revokeObjectURL(objectUrl);
    };
    const temporizador = setTimeout(() => {
      cerrar();
      alRevocar?.();
    }, revocarEn);
    return { solicitudId, objectUrl, revocarEn, cerrar };
  }
}

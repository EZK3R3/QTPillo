import { Injectable, inject } from '@angular/core';

import { SupabaseService } from '../../../compartido/clientes/supabase.service';
import { ErrorIngesta, clasificarErrorIngesta } from '../ingesta/puerto-ingesta';

export const BUCKET_ORIGINALES = 'evidencias-originales';

interface ErrorStorage {
  readonly message?: string;
  readonly status?: number;
  readonly statusCode?: string;
  readonly error?: string;
}

/**
 * El bucket es INSERT-only (sin UPDATE no hay upsert): reintentar la misma ruta devuelve
 * «ya existe» (409 / Duplicate). Como la ruta incluye un uuid por evidencia, eso significa que
 * un intento anterior ya dejó el objeto: se trata como éxito.
 */
export function esObjetoExistente(error: ErrorStorage | null | undefined): boolean {
  if (!error) return false;
  return (
    error.status === 409 ||
    error.statusCode === '409' ||
    /duplicate/i.test(error.error ?? '') ||
    /already exists|duplicate/i.test(error.message ?? '')
  );
}

/** Ventana del cupo de subidas de Storage (originales por hora): la espera tras un rechazo por RLS. */
export const VENTANA_CUPO_STORAGE_MIN = 60;

/**
 * Error de Storage → tipo de la cola. Un JWT ausente, vencido o inválido (401, `jwt`, `unauthorized`) es `sesion`
 * (se reintenta con backoff tras refrescar). Un 403 de la RLS del bucket (`new row violates row-level security`) es
 * el cupo de originales por hora (o una ruta que no es de la sesión, que la cola ya separa antes de subir): `limite`
 * con la espera de la ventana, sin backoff corto, así un cupo agotado no provoca una tormenta de reintentos.
 */
export function clasificarErrorStorage(error: unknown): ErrorIngesta {
  const e = (error ?? {}) as ErrorStorage;
  const estado = e.status ?? (Number.parseInt(e.statusCode ?? '', 10) || undefined);
  const mensaje = e.message ?? '';
  if (estado === 401 || /unauthorized|jwt/i.test(mensaje)) {
    return new ErrorIngesta('sesion', `STO${estado ?? ''}`, error);
  }
  if (estado === 403 || /row-level security/i.test(mensaje)) {
    return new ErrorIngesta('limite', `STO${estado ?? ''}`, error, { ventana_minutos: VENTANA_CUPO_STORAGE_MIN });
  }
  if (estado === 413 || estado === 415 || /mime|payload too large|exceeded the maximum/i.test(mensaje)) {
    return new ErrorIngesta('validacion', `STO${estado ?? ''}`, error);
  }
  const clasificado = clasificarErrorIngesta({ code: '', message: mensaje, status: estado && estado >= 500 ? estado : undefined });
  return clasificado.tipo === 'red' ? clasificado : new ErrorIngesta('servidor', `STO${estado ?? ''}`, error);
}

/** Subida directa del original con el JWT del ciudadano a `<uid>/<reporte_id>/<evidencia_id>.<ext>`. */
@Injectable({ providedIn: 'root' })
export class SubidaEvidenciasService {
  private readonly supabase = inject(SupabaseService);

  async subir(ruta: string, blob: Blob, mime: string): Promise<'subido' | 'ya_existia'> {
    let respuesta: { error: ErrorStorage | null };
    try {
      respuesta = await this.supabase.cliente.storage
        .from(BUCKET_ORIGINALES)
        .upload(ruta, blob, { contentType: mime, upsert: false, cacheControl: '3600' });
    } catch (e) {
      throw clasificarErrorStorage(e);
    }
    if (!respuesta.error) return 'subido';
    if (esObjetoExistente(respuesta.error)) return 'ya_existia';
    throw clasificarErrorStorage(respuesta.error);
  }
}

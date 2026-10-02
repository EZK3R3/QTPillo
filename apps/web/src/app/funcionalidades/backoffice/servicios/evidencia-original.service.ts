import { Injectable, inject } from '@angular/core';

import { ApiCustodiaCliente } from '../../../compartido/clientes/api-custodia.cliente';
import { LIMITE_TRANSFERENCIA_MS, senalConLimite } from '../../../compartido/clientes/red';
import {
  ErrorApi,
  calcularRevocacionMs,
  esMotivoOriginal,
  esUrlEvidenciaV1,
  rutaUrlEvidencia,
  validarUrlOriginal,
  type MotivoOriginal,
} from '../../../compartido/clientes/api-custodia.logica';

/** Original abierto en memoria: `blob:` con revocación programada. `cerrar()` revoca ya y es idempotente. */
export interface OriginalAbierto {
  readonly evidenciaId: string;
  readonly motivo: MotivoOriginal;
  readonly objectUrl: string;
  /** Milisegundos hasta la revocación automática: `min(ttl_segundos, expira_en − ahora)`. */
  readonly revocarEn: number;
  cerrar(): void;
}

/**
 * Original con motivo (DA-06, E10.1): `GET /v1/evidencias/{id}/url?motivo=` por la API de custodia, que registra
 * el acceso con la identidad de la persona administradora antes de firmar la URL. La respuesta
 * (`url_evidencia.v1`) debe traer `original === true` y la misma `evidencia_id`; si no, fallo cerrado. El
 * binario se trae con `fetch(url)` y vive solo como `blob:` revocado en `min(ttl_segundos, expira_en − ahora)`
 * o antes, al cerrar la pestaña o el expediente. Nunca se guarda ni se pide desde Storage con el JWT.
 */
@Injectable({ providedIn: 'root' })
export class EvidenciaOriginalService {
  private readonly api = inject(ApiCustodiaCliente);

  /** true solo con `PUBLIC_API_URL`; la pestaña «original» se habilita además por rol (administrador). */
  readonly disponible = this.api.configurado;

  async abrirOriginal(evidenciaId: string, motivo: MotivoOriginal, alRevocar?: () => void): Promise<OriginalAbierto> {
    if (!esMotivoOriginal(motivo)) throw new ErrorApi('motivo_invalido', 422);
    const cuerpo = await this.api.get(rutaUrlEvidencia(evidenciaId, motivo), esUrlEvidenciaV1);
    const url = validarUrlOriginal(cuerpo, evidenciaId);
    const revocarEn = calcularRevocacionMs(url);
    if (revocarEn <= 0) throw new ErrorApi('descarga_fallida', 410);

    let respuesta: Response;
    try {
      respuesta = await fetch(url.url, { credentials: 'omit', cache: 'no-store', signal: senalConLimite(LIMITE_TRANSFERENCIA_MS) });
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
    return { evidenciaId, motivo, objectUrl, revocarEn, cerrar };
  }
}

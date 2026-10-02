import { Injectable, inject } from '@angular/core';
import type { IngestaClipV1 } from '@contratos/generated/ts/ingesta_clip.v1';
import type { ReciboClipOriginalV1 } from '@contratos/generated/ts/recibo_clip_original.v1';
import type { ReciboOriginalV1 } from '@contratos/generated/ts/recibo_original.v1';

import { ApiCustodiaCliente } from '../../../compartido/clientes/api-custodia.cliente';
import { ErrorApi } from '../../../compartido/clientes/api-custodia.logica';
import { ErrorIngesta, type ResultadoIngesta } from './puerto-ingesta';
import { desdeErrorApi, esOriginalYaSubido, esReciboOriginalV1, esReporteCreadoV1, nombreNuevo } from './ingesta-api.logica';
import {
  CABECERA_RECIBO_CLIP,
  CABECERA_RECIBOS_CLIP,
  RUTA_REPORTES_CLIP,
  desdeErrorApiClip,
  esReciboClipOriginalV1,
  nombreClip,
  rutaClip,
  rutaClipEsperada,
  rutaOriginalesClip,
} from './ingesta-clip-api.logica';

/**
 * Transporte del clip y de sus fotogramas por `services/api` (CA-vigilancia-envio-clips, T5). Orden estricto:
 * 1) `POST /v1/reportes/{id}/clip` (multipart `archivo` + `duracion_s` + `nombre`) → `recibo_clip_original.v1`;
 * 2) `POST /v1/reportes/{id}/originales` por cada fotograma → `recibo_original.v1`;
 * 3) `POST /v1/reportes` con el cuerpo `ingesta_clip.v1` y las cabeceras `Qtpillo-Recibo-Clip` + `Qtpillo-Recibos`.
 * La persistencia de cada recibo ANTES del paso siguiente la hace la cola (`cola-clips.service.ts`). Nunca
 * inventa un recibo: cada respuesta se valida contra el tipo generado (fallo cerrado).
 */
@Injectable()
export class IngestaClipApiAdapter {
  private readonly api = inject(ApiCustodiaCliente);

  /** Sube el clip con un nombre estable (`<uuid>.<mp4|webm>`); devuelve el recibo validado del original. */
  async subirClip(reporteId: string, blob: Blob, duracionS: number, nombre = nombreClip(blob.type)): Promise<ReciboClipOriginalV1> {
    const formulario = new FormData();
    formulario.append('archivo', blob, nombre);
    formulario.append('duracion_s', String(duracionS));
    formulario.append('nombre', nombre);
    let recibo: ReciboClipOriginalV1;
    try {
      recibo = await this.api.postFormulario(rutaClip(reporteId), formulario, esReciboClipOriginalV1);
    } catch (e) {
      throw desdeErrorApiClip(e);
    }
    const ruta = recibo.ruta_storage;
    if (!ruta.endsWith(`/${nombre}`)) throw new ErrorIngesta('validacion', 'RUTA', { esperada: nombre, devuelta: ruta });
    return recibo;
  }

  /**
   * Sube un fotograma con su nombre estable. Con 409 `original_ya_subido` y `permitirRenombrar`, cambia el
   * nombre una sola vez (la cola persiste el nuevo nombre y deja de permitirlo); sin permiso, el 409 es
   * definitivo. Devuelve el recibo y el nombre realmente usado.
   */
  async subirFotograma(
    reporteId: string,
    blob: Blob,
    nombre: string,
    permitirRenombrar = true,
  ): Promise<{ readonly recibo: ReciboOriginalV1; readonly nombre: string }> {
    const formulario = new FormData();
    formulario.append('archivo', blob.type === 'image/jpeg' ? blob : new Blob([blob], { type: 'image/jpeg' }), nombre);
    formulario.append('nombre', nombre);
    try {
      const recibo = await this.api.postFormulario(rutaOriginalesClip(reporteId), formulario, esReciboOriginalV1);
      return { recibo, nombre };
    } catch (e) {
      if (esOriginalYaSubido(e) && permitirRenombrar) {
        const nuevo = nombreNuevo(blob.type || 'image/jpeg', nombre);
        return this.subirFotograma(reporteId, blob, nuevo, false);
      }
      throw desdeErrorApi(e, Date.now(), true);
    }
  }

  /**
   * Crea el reporte del clip con los recibos del clip y de los fotogramas. 409 de reporte ya recibido se
   * confirma en `v_mis_reportes` sin duplicar (idempotencia). Un cuerpo que no cumple `reporte_creado.v1`
   * es `ING-SRV-FORMA`: nunca se declara recibido.
   */
  async crearReporteClip(payload: IngestaClipV1, reciboClip: string, recibosFotos: readonly string[]): Promise<ResultadoIngesta> {
    const cabeceras: Record<string, string> = { [CABECERA_RECIBO_CLIP]: reciboClip };
    if (recibosFotos.length) cabeceras[CABECERA_RECIBOS_CLIP] = recibosFotos.join(',');
    try {
      const creado = await this.api.post(RUTA_REPORTES_CLIP, payload, esReporteCreadoV1, cabeceras);
      if (creado.reporte_id.toLowerCase() !== payload.reporte_id.toLowerCase()) throw new ErrorIngesta('servidor', 'FORMA');
      return {
        reporte_id: creado.reporte_id,
        estado: creado.estado,
        recibido_en: creado.recibido_en,
        ya_recibido: false,
        ...(creado.numero_expediente && { numero_expediente: creado.numero_expediente }),
      };
    } catch (e) {
      if (e instanceof ErrorApi && e.status === 409 && e.code !== 'evidencia_no_subida' && e.code !== 'clip_ya_subido') {
        throw new ErrorIngesta('servidor', 'YA-RECIBIDO', e);
      }
      throw desdeErrorApi(e);
    }
  }

  /** Ruta esperada del clip para el `uid` y el `reporte_id` dados (comprobación del recibo). */
  rutaEsperadaClip(uid: string, reporteId: string, nombre: string): string {
    return rutaClipEsperada(uid, reporteId, nombre);
  }
}

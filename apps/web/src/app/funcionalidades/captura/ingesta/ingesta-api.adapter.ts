import { Injectable, InjectionToken, inject } from '@angular/core';
import type { IngestaReporteV1 } from '@contratos/generated/ts/ingesta_reporte.v1';
import type { ReciboOriginalV1 } from '@contratos/generated/ts/recibo_original.v1';
import type { ReporteCreadoV1 } from '@contratos/generated/ts/reporte_creado.v1';

import { ApiCustodiaCliente } from '../../../compartido/clientes/api-custodia.cliente';
import { ErrorApi } from '../../../compartido/clientes/api-custodia.logica';
import { SupabaseService } from '../../../compartido/clientes/supabase.service';
import { nombresObjeto, type EntradaCola } from '../servicios/almacen-cola';
import {
  CABECERA_RECIBOS,
  RUTA_REPORTES,
  conRecibo,
  desdeErrorApi,
  esOriginalYaSubido,
  esReciboInvalido,
  esReciboOriginalV1,
  esReporteCreadoV1,
  nombreNuevo,
  reciboVigente,
  recibosOrdenados,
  renombrarEvidencia,
  rutaEsperada,
  rutaOriginales,
  sinRecibos,
  yaRenombrada,
} from './ingesta-api.logica';
import { confirmarRecibido } from './ingesta-rpc.adapter';
import { ErrorIngesta, type PersistirEntrada, type PuertoIngesta, type ResultadoIngesta } from './puerto-ingesta';

export { clasificarProblema } from './ingesta-api.logica';

/** Hora actual (epoch ms) para la vigencia de los recibos; las pruebas la fijan. */
export const RELOJ_INGESTA = new InjectionToken<() => number>('RelojIngesta', { providedIn: 'root', factory: () => () => Date.now() });

/**
 * Ingesta por services/api (DA-20, DA-21). `enviar` sube cada foto sin recibo vigente a
 * `POST /v1/reportes/{reporte_id}/originales` (multipart `archivo` + `nombre` estable `<uuid>.<ext>`) con el JWT
 * del ciudadano, comprueba que el recibo devuelva `<uid>/<reporte_id>/<nombre>` y lo guarda en el dispositivo
 * ANTES del siguiente paso de red; después `POST /v1/reportes` con `Qtpillo-Recibos`. Reintentos: 422
 * `recibo_original_invalido` o recibo vencido → recibos borrados y re-subida con el MISMO nombre (200 esperado), una
 * vez por ejecución; 409 `original_ya_subido` → nombre nuevo escrito en IndexedDB (con la foto en `renombradas`) antes
 * de volver a subir, una sola vez por foto en toda la vida de la entrada: el siguiente 409 de esa foto es
 * `ING-VAL-ORIGINAL` definitivo, aunque llegue en otra ejecución tras un 502. Lo demás lo tipa
 * `ingesta-api.logica.ts`. `ingerir` es el último paso (solo el reporte).
 */
@Injectable()
export class IngestaApiAdapter implements PuertoIngesta {
  private readonly api = inject(ApiCustodiaCliente);
  private readonly supabase = inject(SupabaseService);
  private readonly ahora = inject(RELOJ_INGESTA);

  async enviar(entrada: EntradaCola, persistir: PersistirEntrada): Promise<ResultadoIngesta> {
    let actual = entrada;
    let recibosRepuestos = false;
    for (;;) {
      actual = await this.asegurarRecibos(actual, persistir);
      const recibos = recibosOrdenados(actual);
      if (!recibos) throw new ErrorIngesta('servidor', 'RECIBOS');
      try {
        return await this.ingerir(actual.payload, recibos);
      } catch (e) {
        if (!esReciboInvalido(e) || recibosRepuestos) throw e;
        // La API no aceptó los recibos: se piden de nuevo con los mismos nombres (una sola vez por ejecución).
        recibosRepuestos = true;
        actual = sinRecibos(actual);
        await persistir(actual);
      }
    }
  }

  /**
   * `POST /v1/reportes` con el payload intacto, el JWT como Bearer y los recibos en `Qtpillo-Recibos` (uno por
   * evidencia, en su orden). 409 (reporte ya recibido) se confirma en `v_mis_reportes` sin duplicar.
   */
  async ingerir(payload: IngestaReporteV1, recibos: readonly string[] = []): Promise<ResultadoIngesta> {
    let creado: ReporteCreadoV1;
    try {
      creado = await this.api.post(RUTA_REPORTES, payload, esReporteCreadoV1, recibos.length ? { [CABECERA_RECIBOS]: recibos.join(',') } : {});
    } catch (e) {
      // 409 `evidencia_no_subida` no es un reporte ya recibido: un original citado no está en Storage.
      if (e instanceof ErrorApi && e.status === 409 && e.code !== 'evidencia_no_subida') return confirmarRecibido(this.supabase.cliente, payload.reporte_id);
      throw desdeErrorApi(e, this.ahora());
    }
    if (creado.reporte_id.toLowerCase() !== payload.reporte_id.toLowerCase()) throw new ErrorIngesta('servidor', 'FORMA');
    return {
      reporte_id: creado.reporte_id,
      estado: creado.estado,
      recibido_en: creado.recibido_en,
      ya_recibido: false,
      ...(creado.numero_expediente && { numero_expediente: creado.numero_expediente }),
    };
  }

  /** Sube (o vuelve a subir con el mismo nombre) cada foto sin recibo vigente; cada recibo queda guardado antes de seguir. */
  private async asegurarRecibos(entrada: EntradaCola, persistir: PersistirEntrada): Promise<EntradaCola> {
    let actual = entrada;
    for (let i = 0; i < actual.blobs.length; i++) {
      if (reciboVigente(actual, i, this.ahora())) continue;
      actual = await this.subirOriginal(actual, i, persistir);
    }
    return actual;
  }

  private async subirOriginal(entrada: EntradaCola, indice: number, persistir: PersistirEntrada): Promise<EntradaCola> {
    const foto = entrada.blobs[indice];
    const evidencia = entrada.payload.evidencias[indice];
    const nombre = nombresObjeto(entrada)[indice];
    if (!foto || !evidencia || !nombre) throw new ErrorIngesta('validacion', 'FOTO');

    const formulario = new FormData();
    formulario.append('archivo', foto.blob.type === foto.mime ? foto.blob : new Blob([foto.blob], { type: foto.mime }), nombre);
    formulario.append('nombre', nombre);

    let recibo: ReciboOriginalV1;
    try {
      recibo = await this.api.postFormulario(rutaOriginales(entrada.reporte_id), formulario, esReciboOriginalV1);
    } catch (e) {
      if (esOriginalYaSubido(e) && !yaRenombrada(entrada, indice)) {
        // Otro contenido ocupa ese nombre: nombre nuevo y la foto en `renombradas`, escritos en el dispositivo antes de
        // volver a subir. Persistido, el límite de un cambio por foto vale también para las ejecuciones siguientes.
        const renombrada = renombrarEvidencia(entrada, indice, nombreNuevo(foto.mime, nombre));
        await persistir(renombrada);
        return this.subirOriginal(renombrada, indice, persistir);
      }
      throw desdeErrorApi(e, this.ahora(), true);
    }

    const esperada = rutaEsperada(entrada.uid, entrada.reporte_id, nombre);
    if (recibo.ruta_storage !== esperada || recibo.ruta_storage !== evidencia.ruta_storage) {
      throw new ErrorIngesta('validacion', 'RUTA', { esperada, devuelta: recibo.ruta_storage });
    }
    const guardada = conRecibo(entrada, indice, nombre, recibo);
    await persistir(guardada);
    return guardada;
  }
}

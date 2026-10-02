import { Injectable, InjectionToken, computed, inject, signal } from '@angular/core';

import { SesionService } from '../../../compartido/clientes/sesion.service';
import { IngestaClipApiAdapter } from '../ingesta/ingesta-clip-api.adapter';
import { recibosOrdenadosClip, rutaClipEsperada, nombreClip } from '../ingesta/ingesta-clip-api.logica';
import { ErrorIngesta, clasificarErrorIngesta, esperaTrasLimite, type ResultadoIngesta } from '../ingesta/puerto-ingesta';
import { esperaTrasFallo } from '../servicios/cola-offline.service';
import { ALMACEN_CLIPS, nombresFotos, nombresFotosDe, type EntradaClipCola, type ReciboFotoClip } from './almacen-clips';

/**
 * Cola de clips (CA-vigilancia-envio-clips, T6). Serializa el envío por clip: sube el clip, sube cada
 * fotograma y crea el reporte, persistiendo cada recibo ANTES del siguiente paso de red. Un clip = un
 * `reporte_id` estable: los reintentos reutilizan la misma identidad y los mismos nombres (idempotencia).
 * Nunca marca `recibido` sin `reporte_creado` válido y recibo del clip válido. La falla de un clip no cambia
 * el estado de los demás.
 */

/** Hora actual (epoch ms) para backoff y vigencia; las pruebas la fijan. */
export const RELOJ_CLIPS = new InjectionToken<() => number>('RelojClips', { providedIn: 'root', factory: () => () => Date.now() });

export type EntradaClipNueva = Pick<
  EntradaClipCola,
  'reporte_id' | 'uid' | 'clipBlob' | 'clipMime' | 'clipDuracionS' | 'clipSha256' | 'fotogramas' | 'payload'
>;

export interface ResumenClips {
  readonly enviados: readonly ResultadoIngesta[];
  readonly errores: readonly { readonly reporte_id: string; readonly error: ErrorIngesta }[];
}

export interface ResultadoEncolar {
  readonly ok: boolean;
  /** true cuando el dispositivo no pudo conservar los binarios: el clip no es reintentable. */
  readonly no_reintentable?: boolean;
}

export interface OpcionesProceso {
  readonly ignorarEspera?: boolean;
}

@Injectable()
export class ColaClipsService {
  private readonly almacen = inject(ALMACEN_CLIPS);
  private readonly ingesta = inject(IngestaClipApiAdapter);
  private readonly sesion = inject(SesionService);
  private readonly ahora = inject(RELOJ_CLIPS);

  private readonly _entradas = signal<readonly EntradaClipCola[]>([]);
  readonly entradas = this._entradas.asReadonly();
  readonly pendientes = computed(() => this._entradas().filter((e) => e.estado !== 'recibido'));
  readonly procesando = signal(false);
  /** Clips que el dispositivo no pudo conservar: no se presentan como pendientes ni como enviados. */
  private readonly _noReintentables = signal<readonly string[]>([]);
  readonly noReintentables = this._noReintentables.asReadonly();

  private activo: Promise<ResumenClips> | null = null;

  /** Guarda el clip y sus fotogramas en el dispositivo (sin red) y lo deja `en_cola`. */
  async encolar(nueva: EntradaClipNueva): Promise<ResultadoEncolar> {
    const entrada: EntradaClipCola = {
      ...nueva,
      nombres_fotos: nombresFotosDe(nueva.payload),
      estado: 'en_cola',
      intentos: 0,
      ultimo_codigo: null,
      ultimo_mensaje: null,
      proximo_intento_en: 0,
      creado_en: new Date(this.ahora()).toISOString(),
    };
    try {
      await this.almacen.guardar(entrada);
      await this.refrescar();
      return { ok: true };
    } catch {
      // Cuota agotada o almacenamiento bloqueado: no se puede conservar el clip para reintentar.
      this._noReintentables.update((ids) => [...new Set([...ids, nueva.reporte_id])]);
      return { ok: false, no_reintentable: true };
    }
  }

  /** Borra del dispositivo un clip por decisión de la persona. */
  async descartar(reporteId: string): Promise<void> {
    await this.almacen.borrar(reporteId);
    await this.refrescar();
  }

  /** Vuelve a dejar un clip en cola y lo reintenta sin esperar el backoff. */
  async reintentar(reporteId: string): Promise<ResumenClips> {
    const entrada = await this.almacen.obtener(reporteId);
    if (entrada && entrada.estado !== 'recibido') {
      await this.almacen.guardar({ ...entrada, estado: 'en_cola', proximo_intento_en: 0, ultimo_codigo: null, ultimo_mensaje: null });
      await this.refrescar();
    }
    return this.procesar({ ignorarEspera: true });
  }

  async refrescar(): Promise<void> {
    this._entradas.set(await this.almacen.listar());
  }

  /** Serializa las llamadas: nunca hay dos procesos a la vez. */
  procesar(opciones: OpcionesProceso = {}): Promise<ResumenClips> {
    if (!this.activo) {
      this.activo = this.ejecutar(opciones).finally(() => {
        this.activo = null;
      });
    }
    return this.activo;
  }

  private async ejecutar(opciones: OpcionesProceso): Promise<ResumenClips> {
    const enviados: ResultadoIngesta[] = [];
    const errores: { reporte_id: string; error: ErrorIngesta }[] = [];
    this.procesando.set(true);
    try {
      const uid = this.sesion.uid();
      if (!uid) return { enviados, errores };
      for (const entrada of await this.almacen.listar()) {
        if (entrada.uid !== uid || entrada.estado === 'recibido' || entrada.estado === 'no_reintentable') continue;
        if (entrada.proximo_intento_en > this.ahora() && !opciones.ignorarEspera) continue;
        const error = await this.enviar(entrada, enviados);
        if (error) errores.push({ reporte_id: entrada.reporte_id, error });
      }
    } finally {
      this.procesando.set(false);
      await this.refrescar();
    }
    return { enviados, errores };
  }

  private async enviar(entrada: EntradaClipCola, enviados: ResultadoIngesta[]): Promise<ErrorIngesta | null> {
    let actual: EntradaClipCola = { ...entrada, estado: 'enviando_clip' };
    const persistir = async (avance: EntradaClipCola): Promise<void> => {
      actual = avance;
      await this.almacen.guardar(avance);
    };
    try {
      await persistir(actual);
      actual = await this.subirClip(actual, persistir);
      actual = await this.subirFotogramas(actual, persistir);
      await persistir({ ...actual, estado: 'creando_reporte' });
      const resultado = await this.crearReporte(actual);
      await persistir({
        ...actual,
        estado: 'recibido',
        ya_recibido: resultado.ya_recibido,
        ...(resultado.numero_expediente && { numero_expediente: resultado.numero_expediente }),
      });
      enviados.push(resultado);
      return null;
    } catch (e) {
      const error = clasificarErrorIngesta(e);
      const intentos = actual.intentos + 1;
      const ahora = this.ahora();
      const limite = error.tipo === 'limite';
      try {
        await this.almacen.guardar({
          ...actual,
          estado: error.reintentable || limite ? 'error_recuperable' : 'error_definitivo',
          intentos,
          ultimo_codigo: error.codigo,
          ultimo_mensaje: error.mensajeHumano,
          proximo_intento_en: ahora + (limite ? esperaTrasLimite(error, ahora) : esperaTrasFallo(intentos)),
        });
      } catch {
        this._noReintentables.update((ids) => [...new Set([...ids, entrada.reporte_id])]);
      }
      return error;
    }
  }

  private async subirClip(entrada: EntradaClipCola, persistir: (e: EntradaClipCola) => Promise<void>): Promise<EntradaClipCola> {
    if (entrada.reciboClip) return entrada;
    const nombre = entrada.nombreClip ?? nombreClip(entrada.clipMime);
    const recibo = await this.ingesta.subirClip(entrada.reporte_id, entrada.clipBlob, entrada.clipDuracionS, nombre);
    const esperada = rutaClipEsperada(entrada.uid, entrada.reporte_id, nombre);
    if (recibo.ruta_storage !== esperada) throw new ErrorIngesta('validacion', 'RUTA', { esperada, devuelta: recibo.ruta_storage });
    const avance: EntradaClipCola = { ...entrada, nombreClip: nombre, reciboClip: recibo };
    await persistir(avance);
    return avance;
  }

  private async subirFotogramas(entrada: EntradaClipCola, persistir: (e: EntradaClipCola) => Promise<void>): Promise<EntradaClipCola> {
    let actual: EntradaClipCola = { ...entrada, estado: 'enviando_fotogramas' };
    await persistir(actual);
    const nombres = [...nombresFotos(actual)];
    const recibos: ReciboFotoClip[] = [...(actual.recibosFotos ?? [])];
    const renombradas = new Set(actual.renombradas ?? []);
    for (let i = 0; i < actual.fotogramas.length; i++) {
      const foto = actual.fotogramas[i];
      if (!foto) continue;
      if (recibos.some((r) => r.orden === i + 1 && r.nombre === nombres[i])) continue;
      const permitirRenombrar = !renombradas.has(i + 1);
      const { recibo, nombre } = await this.ingesta.subirFotograma(actual.reporte_id, foto.blob, nombres[i] ?? '', permitirRenombrar);
      if (nombre !== nombres[i]) {
        renombradas.add(i + 1);
        nombres[i] = nombre;
        const ruta = `${actual.uid}/${actual.reporte_id}/${nombre}`;
        actual = {
          ...actual,
          fotogramas: actual.fotogramas.map((f, j) => (j === i ? { ...f, ruta_storage: ruta, subido: true } : f)),
          payload: { ...actual.payload, evidencias: actual.payload.evidencias.map((e, j) => (j === i ? { ...e, ruta_storage: ruta } : e)) },
        };
      } else {
        actual = { ...actual, fotogramas: actual.fotogramas.map((f, j) => (j === i ? { ...f, subido: true } : f)) };
      }
      const orden = i + 1;
      const siguiente: EntradaClipCola = {
        ...actual,
        nombres_fotos: nombres,
        recibosFotos: [...recibos.filter((r) => r.orden !== orden), { orden, nombre, recibo }],
        renombradas: [...renombradas].sort((a, b) => a - b),
      };
      recibos.length = 0;
      recibos.push(...siguiente.recibosFotos!);
      await persistir(siguiente);
      actual = siguiente;
    }
    return actual;
  }

  private async crearReporte(entrada: EntradaClipCola): Promise<ResultadoIngesta> {
    const reciboClip = entrada.reciboClip;
    if (!reciboClip) throw new ErrorIngesta('servidor', 'RECIBOS');
    const planos = (entrada.recibosFotos ?? []).map((r) => ({ orden: r.orden, nombre: r.nombre, recibo: r.recibo.recibo }));
    const recibos = recibosOrdenadosClip(planos, nombresFotos(entrada));
    if (!recibos) throw new ErrorIngesta('servidor', 'RECIBOS');
    return this.ingesta.crearReporteClip(entrada.payload, reciboClip.recibo, recibos);
  }
}

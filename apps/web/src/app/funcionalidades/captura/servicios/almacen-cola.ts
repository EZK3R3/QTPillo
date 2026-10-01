import { InjectionToken } from '@angular/core';
import type { IngestaReporteV1 } from '@contratos/generated/ts/ingesta_reporte.v1';
import type { ReciboOriginalV1 } from '@contratos/generated/ts/recibo_original.v1';
import { openDB, type DBSchema, type IDBPDatabase } from 'idb';

import type { TipoErrorIngesta } from '../ingesta/puerto-ingesta';

export interface BlobEnCola {
  readonly evidencia_id: string;
  readonly ruta_storage: string;
  readonly mime: string;
  readonly blob: Blob;
  /** true cuando Storage confirmó el objeto (o respondió que ya existía); con `api`, cuando la API emitió su recibo. */
  readonly subido: boolean;
}

/** Recibo HMAC (`recibo_original.v1`, DA-20) que la API emitió por la foto `orden` subida con `nombre`. */
export interface ReciboEnCola {
  readonly orden: number;
  /** `<uuid>.<ext>` con el que se subió; si el nombre cambia (409 `original_ya_subido`), el recibo deja de valer. */
  readonly nombre: string;
  readonly recibo: ReciboOriginalV1;
}

export type EstadoEntradaCola = 'pendiente' | 'enviando' | 'error';

/**
 * Un reporte guardado en el dispositivo ANTES del primer intento de red. `blobs[i]`, `payload.evidencias[i]` y
 * `nombres_objeto[i]` describen la misma foto (`orden = i + 1`).
 */
export interface EntradaCola {
  readonly reporte_id: string;
  /** Sesión que capturó; otra sesión no puede enviarlo (la ruta de Storage cuelga de este uid). */
  readonly uid: string;
  readonly payload: IngestaReporteV1;
  readonly blobs: readonly BlobEnCola[];
  /**
   * Nombre estable de cada original (`<uuid>.<ext>`), fijado al encolar desde el último segmento de
   * `payload.evidencias[i].ruta_storage` (DA-20): un reintento sube con el MISMO nombre y solo cambia ante
   * 409 `original_ya_subido`. La cola siempre lo escribe; una entrada guardada antes de que existiera el
   * campo lo deriva con `nombresObjeto`.
   */
  readonly nombres_objeto?: readonly string[];
  /** Recibos de los originales que la API ya recibió (adaptador `api`); se guardan antes del siguiente paso de red. */
  readonly recibos?: readonly ReciboEnCola[];
  /**
   * `orden` (1..n) de las fotos que ya cambiaron de nombre por 409 `original_ya_subido`. Se guarda junto con el nombre
   * nuevo y vale para toda la vida de la entrada: una foto cambia de nombre una sola vez, de modo que los reintentos
   * no dejan más de un original sin constancia por foto (DA-20).
   */
  readonly renombradas?: readonly number[];
  /**
   * true cuando la base ya respondió `evidencia_no_subida` una vez y la cola volvió a subir todas las fotos: un segundo
   * rechazo igual es un error visible, no otra re-subida.
   */
  readonly evidencias_resubidas?: boolean;
  readonly estado: EstadoEntradaCola;
  readonly intentos: number;
  readonly ultimo_codigo: string | null;
  /** `limite` con `estado = 'pendiente'`: espera fijada por el servidor (DA-08), no por backoff. */
  readonly ultimo_tipo: TipoErrorIngesta | null;
  readonly ultimo_mensaje: string | null;
  /** epoch ms a partir del cual se puede reintentar (backoff o espera por `limite`). */
  readonly proximo_intento_en: number;
  readonly creado_en: string;
}

/**
 * Último segmento de `ruta_storage` de cada evidencia del payload, en el mismo orden del arreglo (`orden = i + 1`).
 * Tolera un payload incompleto (entrada dañada o de prueba): sin evidencias no hay nombres.
 */
export function nombresObjetoDe(payload: Partial<Pick<IngestaReporteV1, 'evidencias'>> | null | undefined): string[] {
  return (payload?.evidencias ?? []).map((e) => e?.ruta_storage?.split('/').pop() ?? '');
}

/** `nombres_objeto` de la entrada o, si falta o no cuadra con las evidencias, el derivado de las rutas del payload. */
export function nombresObjeto(entrada: Pick<EntradaCola, 'payload' | 'nombres_objeto'>): readonly string[] {
  const guardados = entrada.nombres_objeto;
  return guardados && guardados.length === (entrada.payload?.evidencias?.length ?? 0) ? guardados : nombresObjetoDe(entrada.payload);
}

/** La entrada con `nombres_objeto` presente (las guardadas antes de que existiera el campo no lo traen). */
export function completarEntrada(entrada: EntradaCola): EntradaCola {
  return entrada.nombres_objeto ? entrada : { ...entrada, nombres_objeto: nombresObjetoDe(entrada.payload) };
}

/** Puerto de almacenamiento de la cola: IndexedDB en el navegador, memoria en las pruebas. */
export interface AlmacenCola {
  listar(): Promise<EntradaCola[]>;
  obtener(reporteId: string): Promise<EntradaCola | undefined>;
  guardar(entrada: EntradaCola): Promise<void>;
  borrar(reporteId: string): Promise<void>;
}

export const ALMACEN_COLA = new InjectionToken<AlmacenCola>('AlmacenCola');

const porAntiguedad = (a: EntradaCola, b: EntradaCola) => a.creado_en.localeCompare(b.creado_en);

export class AlmacenColaMemoria implements AlmacenCola {
  private readonly datos = new Map<string, EntradaCola>();

  async listar(): Promise<EntradaCola[]> {
    return [...this.datos.values()].map(completarEntrada).sort(porAntiguedad);
  }
  async obtener(reporteId: string): Promise<EntradaCola | undefined> {
    const entrada = this.datos.get(reporteId);
    return entrada && completarEntrada(entrada);
  }
  async guardar(entrada: EntradaCola): Promise<void> {
    this.datos.set(entrada.reporte_id, entrada);
  }
  async borrar(reporteId: string): Promise<void> {
    this.datos.delete(reporteId);
  }
}

export interface EsquemaCola extends DBSchema {
  entradas: { key: string; value: EntradaCola };
}

export const NOMBRE_BD_COLA = 'qtpillo-cola';
export const VERSION_BD_COLA = 1;

/** Crea el almacén `entradas` (clave `reporte_id`) si la base se abre por primera vez. */
export function prepararEsquemaCola(bd: Pick<IDBPDatabase<EsquemaCola>, 'objectStoreNames' | 'createObjectStore'>): void {
  if (!bd.objectStoreNames.contains('entradas')) bd.createObjectStore('entradas', { keyPath: 'reporte_id' });
}

export type AbrirBdCola = () => Promise<IDBPDatabase<EsquemaCola>>;

const abrirPorDefecto: AbrirBdCola = () => openDB<EsquemaCola>(NOMBRE_BD_COLA, VERSION_BD_COLA, { upgrade: prepararEsquemaCola });

/** IndexedDB (`idb`): una base `qtpillo-cola` con el almacén `entradas` indexado por `reporte_id`. */
export class AlmacenColaIdb implements AlmacenCola {
  private bd: Promise<IDBPDatabase<EsquemaCola>> | null = null;

  /** `abrirBd` se reemplaza en las pruebas por una base simulada; en el navegador abre IndexedDB. */
  constructor(private readonly abrirBd: AbrirBdCola = abrirPorDefecto) {}

  private abrir(): Promise<IDBPDatabase<EsquemaCola>> {
    this.bd ??= this.abrirBd();
    return this.bd;
  }

  async listar(): Promise<EntradaCola[]> {
    return (await (await this.abrir()).getAll('entradas')).map(completarEntrada).sort(porAntiguedad);
  }
  async obtener(reporteId: string): Promise<EntradaCola | undefined> {
    const entrada = await (await this.abrir()).get('entradas', reporteId);
    return entrada && completarEntrada(entrada);
  }
  async guardar(entrada: EntradaCola): Promise<void> {
    await (await this.abrir()).put('entradas', entrada);
  }
  async borrar(reporteId: string): Promise<void> {
    await (await this.abrir()).delete('entradas', reporteId);
  }
}

/** IndexedDB si existe; si no (modo privado antiguo, pruebas), memoria de la pestaña. */
export function crearAlmacenCola(): AlmacenCola {
  return typeof indexedDB === 'undefined' ? new AlmacenColaMemoria() : new AlmacenColaIdb();
}

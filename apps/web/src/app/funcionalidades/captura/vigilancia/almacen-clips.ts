import { InjectionToken } from '@angular/core';
import type { IngestaClipV1 } from '@contratos/generated/ts/ingesta_clip.v1';
import type { ReciboClipOriginalV1 } from '@contratos/generated/ts/recibo_clip_original.v1';
import type { ReciboOriginalV1 } from '@contratos/generated/ts/recibo_original.v1';
import { openDB, type DBSchema, type IDBPDatabase } from 'idb';

/**
 * Almacén local de la cola de clips (CA-vigilancia-envio-clips, T6). Store SEPARADO del de fotos
 * (`almacen-cola.ts`): no se migra `qtpillo-cola` ni se mezclan fotos y clips. Cada entrada conserva el Blob
 * del clip y de sus fotogramas mientras el envío siga pendiente o recuperable; si el dispositivo no puede
 * conservarlos, la cola lo marca `no_reintentable` (nunca «pendiente seguro»).
 */

export interface BlobFotograma {
  readonly evidencia_id: string;
  readonly ruta_storage: string;
  readonly mime: string;
  readonly blob: Blob;
  /** true cuando la API emitió su recibo para este fotograma con el nombre actual. */
  readonly subido: boolean;
}

/** Recibo HMAC (`recibo_original.v1`) del fotograma `orden` subido con `nombre`. */
export interface ReciboFotoClip {
  readonly orden: number;
  readonly nombre: string;
  readonly recibo: ReciboOriginalV1;
}

export type EstadoClipCola =
  | 'listo'
  | 'preparando'
  | 'en_cola'
  | 'enviando_clip'
  | 'enviando_fotogramas'
  | 'creando_reporte'
  | 'recibido'
  | 'error_recuperable'
  | 'error_definitivo'
  | 'no_reintentable';

/** Un clip guardado en el dispositivo ANTES del primer intento de red, con su payload y sus fotogramas. */
export interface EntradaClipCola {
  readonly reporte_id: string;
  readonly uid: string;
  readonly clipBlob: Blob;
  readonly clipMime: string;
  readonly clipDuracionS: number;
  readonly clipSha256: string;
  readonly fotogramas: readonly BlobFotograma[];
  readonly payload: IngestaClipV1;
  /** Nombre estable del clip (`<uuid>.<mp4|webm>`); se fija al subirlo y se reutiliza en los reintentos. */
  readonly nombreClip?: string;
  readonly reciboClip?: ReciboClipOriginalV1;
  /** Nombre estable de cada fotograma, en el mismo orden del arreglo. */
  readonly nombres_fotos?: readonly string[];
  readonly recibosFotos?: readonly ReciboFotoClip[];
  /** `orden` (1..n) de los fotogramas que ya cambiaron de nombre por 409 (una sola vez en su vida). */
  readonly renombradas?: readonly number[];
  readonly estado: EstadoClipCola;
  readonly intentos: number;
  readonly ultimo_codigo: string | null;
  readonly ultimo_mensaje: string | null;
  readonly proximo_intento_en: number;
  readonly creado_en: string;
  readonly numero_expediente?: string;
  /** true cuando la API confirmó el reporte ya existente (idempotencia de un reintento). */
  readonly ya_recibido?: boolean;
}

/** Nombre de cada fotograma derivado de su ruta de Storage, en orden. */
export function nombresFotosDe(payload: Pick<IngestaClipV1, 'evidencias'> | null | undefined): string[] {
  return (payload?.evidencias ?? []).map((e) => e.ruta_storage.split('/').pop() ?? '');
}

/** `nombres_fotos` de la entrada o, si falta o no cuadra, el derivado de las rutas del payload. */
export function nombresFotos(entrada: Pick<EntradaClipCola, 'payload' | 'nombres_fotos'>): readonly string[] {
  const guardados = entrada.nombres_fotos;
  return guardados && guardados.length === entrada.payload.evidencias.length ? guardados : nombresFotosDe(entrada.payload);
}

/** Puerto de almacenamiento de la cola de clips: IndexedDB en el navegador, memoria en las pruebas. */
export interface AlmacenClips {
  listar(): Promise<EntradaClipCola[]>;
  obtener(reporteId: string): Promise<EntradaClipCola | undefined>;
  guardar(entrada: EntradaClipCola): Promise<void>;
  borrar(reporteId: string): Promise<void>;
}

export const ALMACEN_CLIPS = new InjectionToken<AlmacenClips>('AlmacenClips');

const porAntiguedad = (a: EntradaClipCola, b: EntradaClipCola) => a.creado_en.localeCompare(b.creado_en);

export class AlmacenClipsMemoria implements AlmacenClips {
  private readonly datos = new Map<string, EntradaClipCola>();

  async listar(): Promise<EntradaClipCola[]> {
    return [...this.datos.values()].sort(porAntiguedad);
  }
  async obtener(reporteId: string): Promise<EntradaClipCola | undefined> {
    return this.datos.get(reporteId);
  }
  async guardar(entrada: EntradaClipCola): Promise<void> {
    this.datos.set(entrada.reporte_id, entrada);
  }
  async borrar(reporteId: string): Promise<void> {
    this.datos.delete(reporteId);
  }
}

export interface EsquemaClips extends DBSchema {
  entradas: { key: string; value: EntradaClipCola };
}

export const NOMBRE_BD_CLIPS = 'qtpillo-cola-clips';
export const VERSION_BD_CLIPS = 1;

/** Crea el almacén `entradas` (clave `reporte_id`) si la base se abre por primera vez. */
export function prepararEsquemaClips(bd: Pick<IDBPDatabase<EsquemaClips>, 'objectStoreNames' | 'createObjectStore'>): void {
  if (!bd.objectStoreNames.contains('entradas')) bd.createObjectStore('entradas', { keyPath: 'reporte_id' });
}

export type AbrirBdClips = () => Promise<IDBPDatabase<EsquemaClips>>;

const abrirPorDefecto: AbrirBdClips = () => openDB<EsquemaClips>(NOMBRE_BD_CLIPS, VERSION_BD_CLIPS, { upgrade: prepararEsquemaClips });

/** IndexedDB (`idb`): una base `qtpillo-cola-clips` con el almacén `entradas` indexado por `reporte_id`. */
export class AlmacenClipsIdb implements AlmacenClips {
  private bd: Promise<IDBPDatabase<EsquemaClips>> | null = null;

  constructor(private readonly abrirBd: AbrirBdClips = abrirPorDefecto) {}

  private abrir(): Promise<IDBPDatabase<EsquemaClips>> {
    this.bd ??= this.abrirBd();
    return this.bd;
  }

  async listar(): Promise<EntradaClipCola[]> {
    return (await (await this.abrir()).getAll('entradas')).sort(porAntiguedad);
  }
  async obtener(reporteId: string): Promise<EntradaClipCola | undefined> {
    return (await this.abrir()).get('entradas', reporteId);
  }
  async guardar(entrada: EntradaClipCola): Promise<void> {
    await (await this.abrir()).put('entradas', entrada);
  }
  async borrar(reporteId: string): Promise<void> {
    await (await this.abrir()).delete('entradas', reporteId);
  }
}

/** IndexedDB si existe; si no (modo privado antiguo, pruebas), memoria de la pestaña. */
export function crearAlmacenClips(): AlmacenClips {
  return typeof indexedDB === 'undefined' ? new AlmacenClipsMemoria() : new AlmacenClipsIdb();
}

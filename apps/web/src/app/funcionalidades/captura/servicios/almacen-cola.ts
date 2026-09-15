import { InjectionToken } from '@angular/core';
import type { IngestaReporteV1 } from '@contratos/generated/ts/ingesta_reporte.v1';
import { openDB, type DBSchema, type IDBPDatabase } from 'idb';

import type { TipoErrorIngesta } from '../ingesta/puerto-ingesta';

export interface BlobEnCola {
  readonly evidencia_id: string;
  readonly ruta_storage: string;
  readonly mime: string;
  readonly blob: Blob;
  /** true cuando Storage confirmó el objeto (o respondió que ya existía). */
  readonly subido: boolean;
}

export type EstadoEntradaCola = 'pendiente' | 'enviando' | 'error';

/** Un reporte guardado en el dispositivo ANTES del primer intento de red. */
export interface EntradaCola {
  readonly reporte_id: string;
  /** Sesión que capturó; otra sesión no puede enviarlo (la ruta de Storage cuelga de este uid). */
  readonly uid: string;
  readonly payload: IngestaReporteV1;
  readonly blobs: readonly BlobEnCola[];
  readonly estado: EstadoEntradaCola;
  readonly intentos: number;
  readonly ultimo_codigo: string | null;
  readonly ultimo_tipo: TipoErrorIngesta | null;
  readonly ultimo_mensaje: string | null;
  /** epoch ms a partir del cual se puede reintentar (backoff). */
  readonly proximo_intento_en: number;
  readonly creado_en: string;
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
    return [...this.datos.values()].sort(porAntiguedad);
  }
  async obtener(reporteId: string): Promise<EntradaCola | undefined> {
    return this.datos.get(reporteId);
  }
  async guardar(entrada: EntradaCola): Promise<void> {
    this.datos.set(entrada.reporte_id, entrada);
  }
  async borrar(reporteId: string): Promise<void> {
    this.datos.delete(reporteId);
  }
}

interface EsquemaCola extends DBSchema {
  entradas: { key: string; value: EntradaCola };
}

export const NOMBRE_BD_COLA = 'qtpillo-cola';

/** IndexedDB (`idb`): una base `qtpillo-cola` con el almacén `entradas` indexado por `reporte_id`. */
export class AlmacenColaIdb implements AlmacenCola {
  private bd: Promise<IDBPDatabase<EsquemaCola>> | null = null;

  private abrir(): Promise<IDBPDatabase<EsquemaCola>> {
    this.bd ??= openDB<EsquemaCola>(NOMBRE_BD_COLA, 1, {
      upgrade(bd) {
        if (!bd.objectStoreNames.contains('entradas')) bd.createObjectStore('entradas', { keyPath: 'reporte_id' });
      },
    });
    return this.bd;
  }

  async listar(): Promise<EntradaCola[]> {
    return (await (await this.abrir()).getAll('entradas')).sort(porAntiguedad);
  }
  async obtener(reporteId: string): Promise<EntradaCola | undefined> {
    return (await this.abrir()).get('entradas', reporteId);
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

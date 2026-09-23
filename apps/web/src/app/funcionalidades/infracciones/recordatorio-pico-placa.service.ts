import { Injectable, InjectionToken, inject, signal } from '@angular/core';

import { CLAVE_RECORDATORIO, leerRecordatorio, serializarRecordatorio, type RecordatorioDigito } from './recordatorio.logica';

/** Almacenamiento mínimo del recordatorio (Storage del navegador o un doble en pruebas). */
export type AlmacenRecordatorio = Pick<Storage, 'getItem' | 'setItem' | 'removeItem'>;

/** `localStorage` si existe y se deja usar (modo privado estricto o cookies bloqueadas → `null`). */
export const ALMACEN_RECORDATORIO = new InjectionToken<AlmacenRecordatorio | null>('ALMACEN_RECORDATORIO', {
  providedIn: 'root',
  factory: () => {
    try {
      return globalThis.localStorage ?? null;
    } catch {
      return null;
    }
  },
});

/**
 * Recordatorio de pico y placa en este teléfono (DA-41): `localStorage['qtpillo.picoplaca.recordatorio']` con
 * `{ digito, posicion, tipo_vehiculo, ciudad }` y nada más. Opcional (la persona lo activa) y borrable (`olvidar`).
 * Lo leído que no pase `esRecordatorioValido` se descarta y se borra (fallo cerrado). Sin almacenamiento disponible
 * el recordatorio vive solo en memoria mientras dure la pestaña.
 */
@Injectable({ providedIn: 'root' })
export class RecordatorioPicoPlacaService {
  private readonly almacen = inject(ALMACEN_RECORDATORIO);
  private readonly actual = signal<RecordatorioDigito | null>(this.leer());

  readonly recordatorio = this.actual.asReadonly();

  guardar(recordatorio: RecordatorioDigito): void {
    const texto = serializarRecordatorio(recordatorio);
    const limpio = leerRecordatorio(texto);
    if (!limpio) return;
    try {
      this.almacen?.setItem(CLAVE_RECORDATORIO, texto);
    } catch {
      // Cuota llena o almacenamiento bloqueado: queda en memoria.
    }
    this.actual.set(limpio);
  }

  olvidar(): void {
    try {
      this.almacen?.removeItem(CLAVE_RECORDATORIO);
    } catch {
      // Nada que borrar si el almacenamiento no está disponible.
    }
    this.actual.set(null);
  }

  private leer(): RecordatorioDigito | null {
    let texto: string | null = null;
    try {
      texto = this.almacen?.getItem(CLAVE_RECORDATORIO) ?? null;
    } catch {
      return null;
    }
    const recordatorio = leerRecordatorio(texto);
    if (texto !== null && !recordatorio) {
      try {
        this.almacen?.removeItem(CLAVE_RECORDATORIO);
      } catch {
        // Ignorado: se vuelve a intentar al guardar u olvidar.
      }
    }
    return recordatorio;
  }
}

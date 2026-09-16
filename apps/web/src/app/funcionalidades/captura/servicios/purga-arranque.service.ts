import { Injectable, inject, signal } from '@angular/core';

import { SesionService } from '../../../compartido/clientes/sesion.service';
import { ALMACEN_COLA, crearAlmacenCola, type AlmacenCola } from './almacen-cola';
import { EJECUTOR_EXCLUSIVO, FABRICA_CANAL_COLA, RELOJ_COLA } from './cola-offline.service';
import { purgarVencidasEn } from './retencion-cola';

/**
 * N-05 / DA-32: purga al arrancar la aplicación (`provideAppInitializer` en `app.config.ts`) las
 * capturas que llevan más de `PLAZO_RETENCION_DISPOSITIVO_DIAS` sin poder enviarse, sin abrir
 * `/reportar` ni `/mis-reportes` y **sin crear sesión**: espera `SesionService.listo()` (lee la sesión
 * persistida si la hay) y purga con el `uid` que exista o con `null`. Sin IndexedDB no hace nada.
 * No bloquea el arranque: el inicializador no espera la promesa.
 */
@Injectable({ providedIn: 'root' })
export class PurgaColaArranqueService {
  private readonly sesion = inject(SesionService);
  private readonly ejecutor = inject(EJECUTOR_EXCLUSIVO);
  private readonly ahora = inject(RELOJ_COLA);
  private readonly almacenInyectado = inject(ALMACEN_COLA, { optional: true });
  private readonly fabricaCanal = inject(FABRICA_CANAL_COLA);

  /** Capturas borradas por esta purga; `qx-cola-pendientes` las suma a las suyas para avisar. */
  readonly purgadas = signal(0);

  /** Purga y devuelve cuántas entradas borró (0 sin IndexedDB, sin vencidas o con el cerrojo ocupado). */
  async ejecutar(): Promise<number> {
    const almacen = this.elegirAlmacen();
    if (!almacen) return 0;
    await this.sesion.listo();
    const n = await purgarVencidasEn(almacen, this.sesion.uid(), this.ahora(), this.ejecutor);
    if (n) {
      this.purgadas.update((total) => total + n);
      this.avisar();
    }
    return n;
  }

  /** El almacén inyectado (pruebas) o IndexedDB; sin IndexedDB no hay nada que purgar. */
  private elegirAlmacen(): AlmacenCola | null {
    if (this.almacenInyectado) return this.almacenInyectado;
    return typeof indexedDB === 'undefined' ? null : crearAlmacenCola();
  }

  /** Las pantallas con cola abiertas en otras pestañas releen. */
  private avisar(): void {
    const canal = this.fabricaCanal?.();
    if (!canal) return;
    try {
      canal.postMessage('cambio');
    } finally {
      canal.close();
    }
  }
}

import { DOCUMENT } from '@angular/common';
import { DestroyRef, Injectable, computed, inject, signal } from '@angular/core';

import {
  CLAVE_PRIVACIDAD,
  VERSION_POLITICA_PRIVACIDAD,
  decisionVigente,
  gpcActivo,
  leerDecision,
  medicionPermitida,
  pendiente,
  serializar,
} from './privacidad.logica';

/**
 * Decisión de la persona sobre la medición anónima (contrato I1, R2.3-R2.5). `AppComponent` lee `pendiente` para montar
 * la franja de privacidad y la medición de uso lee `medicionPermitida` antes de enviar nada.
 *
 * - Nace apagada: sin decisión vigente, `pendiente` es verdadero y `medicionPermitida` falso.
 * - `decidir(medicion)` guarda `qtpillo.privacidad` con la versión de la política y la fecha; `borrar()` la olvida.
 * - Con Global Privacy Control no pregunta y la medición queda apagada.
 * - Lectura con fallo cerrado: un valor con otra forma se borra y cuenta como «sin decidir».
 * - Escucha `storage`: una decisión tomada en otra pestaña se aplica aquí sin recargar.
 * - Sin almacenamiento disponible (modo privado estricto), la decisión vale solo para esta visita.
 *
 * Va en el bundle inicial: nada más que `privacidad.logica.ts` y este archivo.
 */
@Injectable({ providedIn: 'root' })
export class PreferenciasPrivacidadService {
  private readonly ventana = inject(DOCUMENT).defaultView;

  /** El navegador envía Global Privacy Control. */
  readonly gpc = gpcActivo(this.ventana?.navigator);

  private readonly vigente = signal(this.leer());

  /** Decisión vigente (con la versión de la política actual) o `null` si no hay. */
  readonly decision = this.vigente.asReadonly();
  /** true mientras la persona no ha decidido sobre la medición: la franja de privacidad se muestra. */
  readonly pendiente = computed(() => pendiente(this.vigente(), this.gpc));
  /** true solo si la persona permitió la medición anónima con una acción expresa. Apagada por defecto. */
  readonly medicionPermitida = computed(() => medicionPermitida(this.vigente(), this.gpc));

  constructor() {
    const ventana = this.ventana;
    if (!ventana) return;
    const alCambiar = (evento: StorageEvent) => {
      if (evento.key === null || evento.key === CLAVE_PRIVACIDAD) this.vigente.set(this.leer());
    };
    ventana.addEventListener('storage', alCambiar);
    inject(DestroyRef).onDestroy(() => ventana.removeEventListener('storage', alCambiar));
  }

  /** Registra la decisión: `true` permite la medición anónima; `false`, solo lo necesario. */
  decidir(medicion: boolean): void {
    const texto = serializar(medicion, VERSION_POLITICA_PRIVACIDAD, new Date());
    this.guardar(texto);
    this.vigente.set(leerDecision(texto));
  }

  /** Olvida la decisión guardada (la franja vuelve a preguntar). */
  borrar(): void {
    this.guardar(null);
    this.vigente.set(null);
  }

  private leer() {
    let texto: string | null = null;
    try {
      texto = this.ventana?.localStorage.getItem(CLAVE_PRIVACIDAD) ?? null;
    } catch {
      return null;
    }
    const decision = leerDecision(texto);
    if (texto !== null && !decision) this.guardar(null);
    return decisionVigente(decision, VERSION_POLITICA_PRIVACIDAD);
  }

  /** Escribe el texto o, con `null`, borra la clave. Sin almacenamiento disponible no hace nada. */
  private guardar(texto: string | null): void {
    try {
      const almacen = this.ventana?.localStorage;
      if (texto === null) almacen?.removeItem(CLAVE_PRIVACIDAD);
      else almacen?.setItem(CLAVE_PRIVACIDAD, texto);
    } catch {
      // Sin almacenamiento disponible: la decisión vale solo para esta visita.
    }
  }
}

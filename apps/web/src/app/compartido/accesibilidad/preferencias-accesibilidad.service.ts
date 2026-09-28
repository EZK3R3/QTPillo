import { DOCUMENT } from '@angular/common';
import { DestroyRef, Injectable, computed, inject, signal, type Signal } from '@angular/core';

import { PUERTO_MEDICION } from '../medicion/puerto-medicion';
import {
  CLAVE_ACCESIBILIDAD,
  PREFERENCIAS_POR_DEFECTO,
  aplicarAtributos,
  combinarPreferencias,
  leerPreferencias,
  mismasPreferencias,
  movimientoReducidoEfectivo,
  preferenciasActivadas,
  serializarPreferencias,
  type CambioPreferencias,
  type PreferenciasAccesibilidad,
} from './accesibilidad.logica';

type OyenteMedia = (e: { matches: boolean }) => void;

/** Lo que el servicio usa de `MediaQueryList` (Safari < 14 solo tiene `addListener`). */
interface ConsultaMedia {
  readonly matches: boolean;
  addEventListener?(tipo: 'change', oyente: OyenteMedia): void;
  removeEventListener?(tipo: 'change', oyente: OyenteMedia): void;
  addListener?(oyente: OyenteMedia): void;
  removeListener?(oyente: OyenteMedia): void;
}

/**
 * Preferencias de accesibilidad de la persona (texto, contraste, espaciado, enlaces, movimiento, lectura fácil y
 * velocidad de la voz). Al crearse lee `localStorage['qtpillo.accesibilidad']` con fallo cerrado y aplica los `data-*`
 * en `<html>` (lo mismo que ya hizo al arrancar el aplicador de `proveedoresAccesibilidad()`). No va en el bundle
 * inicial: llega con el panel, las gráficas y las páginas que lo inyectan.
 *
 * `actualizar()` aplica, guarda (sin nada guardado si todo vuelve a su valor por defecto) y mide cada preferencia que
 * se activa con `PUERTO_MEDICION` (evento `accesibilidad`). Un cambio hecho en otra pestaña llega por el evento
 * `storage` y se aplica sin medirse otra vez. `movimientoReducido` combina la preferencia con `prefers-reduced-motion`.
 */
@Injectable({ providedIn: 'root' })
export class PreferenciasAccesibilidadService {
  private readonly documento = inject(DOCUMENT);
  private readonly medicion = inject(PUERTO_MEDICION);
  private readonly ventana = this.documento.defaultView;

  private readonly actuales = signal<PreferenciasAccesibilidad>(this.leer());
  private readonly consulta = this.ventana?.matchMedia?.('(prefers-reduced-motion: reduce)') as ConsultaMedia | undefined;
  private readonly sistemaReducido = signal(Boolean(this.consulta?.matches));

  /** Instantánea vigente (la lee también la medición al empezar cada visita). */
  readonly preferencias: Signal<PreferenciasAccesibilidad> = this.actuales.asReadonly();

  /** true si la persona pidió reducir el movimiento aquí o en su dispositivo. */
  readonly movimientoReducido = computed(() => movimientoReducidoEfectivo(this.actuales(), this.sistemaReducido()));

  constructor() {
    this.aplicar(this.actuales());
    const destruir = inject(DestroyRef);

    const alAlmacenar = (e: StorageEvent): void => {
      if (e.key !== CLAVE_ACCESIBILIDAD && e.key !== null) return;
      const leidas = this.leer();
      if (mismasPreferencias(leidas, this.actuales())) return;
      this.actuales.set(leidas);
      this.aplicar(leidas);
    };
    this.ventana?.addEventListener('storage', alAlmacenar);
    destruir.onDestroy(() => this.ventana?.removeEventListener('storage', alAlmacenar));

    const consulta = this.consulta;
    const alCambiar: OyenteMedia = (e) => this.sistemaReducido.set(e.matches);
    if (typeof consulta?.addEventListener === 'function') {
      consulta.addEventListener('change', alCambiar);
      destruir.onDestroy(() => consulta.removeEventListener?.('change', alCambiar));
    } else if (typeof consulta?.addListener === 'function') {
      consulta.addListener(alCambiar);
      destruir.onDestroy(() => consulta.removeListener?.(alCambiar));
    }
  }

  /** Aplica un cambio parcial (los valores no admitidos se ignoran), lo guarda y mide lo que se activó. */
  actualizar(cambio: CambioPreferencias): void {
    const anterior = this.actuales();
    const nueva = combinarPreferencias(anterior, cambio);
    if (mismasPreferencias(anterior, nueva)) return;
    this.fijar(nueva);
    for (const preferencia of preferenciasActivadas(anterior, nueva)) this.medicion.registrar({ tipo: 'accesibilidad', preferencia });
  }

  /** Vuelve a los valores por defecto y borra la preferencia guardada. */
  restablecer(): void {
    this.fijar(PREFERENCIAS_POR_DEFECTO);
  }

  private fijar(preferencias: PreferenciasAccesibilidad): void {
    this.actuales.set(preferencias);
    this.aplicar(preferencias);
    this.guardar(preferencias);
  }

  private aplicar(preferencias: PreferenciasAccesibilidad): void {
    aplicarAtributos(this.documento.documentElement, preferencias);
  }

  private leer(): PreferenciasAccesibilidad {
    try {
      return leerPreferencias(this.ventana?.localStorage.getItem(CLAVE_ACCESIBILIDAD));
    } catch {
      return PREFERENCIAS_POR_DEFECTO;
    }
  }

  private guardar(preferencias: PreferenciasAccesibilidad): void {
    try {
      const texto = serializarPreferencias(preferencias);
      if (texto === null) this.ventana?.localStorage.removeItem(CLAVE_ACCESIBILIDAD);
      else this.ventana?.localStorage.setItem(CLAVE_ACCESIBILIDAD, texto);
    } catch {
      /* almacenamiento no disponible (modo privado): la preferencia vive en memoria hasta cerrar la pestaña */
    }
  }
}

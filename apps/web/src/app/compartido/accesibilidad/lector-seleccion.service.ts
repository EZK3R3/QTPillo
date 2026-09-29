import { DOCUMENT } from '@angular/common';
import { DestroyRef, Injectable, effect, inject, untracked } from '@angular/core';

import { textoDeSeleccion } from './lector.logica';
import { LectorPaginaService } from './lector-pagina.service';
import { PreferenciasAccesibilidadService } from './preferencias-accesibilidad.service';

/** Espera tras soltar el puntero, levantar el dedo o una tecla de selección. */
export const ANTIRREBOTE_GESTO_MS = 300;
/** Espera tras `selectionchange` (en móvil llega mientras la persona ajusta los tiradores). */
export const ANTIRREBOTE_SELECCION_MS = 800;
/** La misma selección no se vuelve a leer antes de esto, aunque se haya deseleccionado y vuelto a seleccionar. */
export const VENTANA_REPETICION_MS = 2000;

const TECLAS_SELECCION = /^(Arrow(Left|Right|Up|Down)|Home|End|PageUp|PageDown)$/;

/** Suelta Mayús tras seleccionar, Mayús + flechas/Inicio/Fin/Re Pág/Av Pág o Ctrl/Cmd + A. */
function esTeclaDeSeleccion(e: KeyboardEvent): boolean {
  return e.key === 'Shift' || (e.shiftKey && TECLAS_SELECCION.test(e.key)) || ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'a');
}

/**
 * «Leer lo que selecciono» (preferencia `voz.leer_seleccion`): con la preferencia activa escucha en el documento
 * `pointerup`, `touchend`, `keyup` (teclas de selección) y `selectionchange`; sin ella, no escucha nada. En los gestos
 * reanuda el audio dentro del propio evento (`prepararAudio()`, solo si hay texto seleccionado) y, tras un antirrebote
 * (300 ms tras un gesto; 800 ms con `selectionchange` sin gesto reciente, mientras la persona ajusta los tiradores),
 * lee la selección con `leerTexto(texto, 'seleccion')`: reemplaza cualquier
 * lectura en curso, también la de la página. Ignora selecciones vacías o de un carácter, en campos editables o
 * contraseñas y en lo marcado `data-no-leer` (panel y barra), igual que los gestos hechos allí. La misma selección no se
 * repite: solo vuelve a leerse si la persona la deshizo y pasaron 2 s.
 *
 * El panel lo inyecta (el interruptor actúa al instante) y, si la preferencia quedó guardada activa, el arranque lo
 * crea en diferido (`activador-lector-seleccion.ts`).
 */
@Injectable({ providedIn: 'root' })
export class LectorSeleccionService {
  private readonly documento = inject(DOCUMENT);
  private readonly lector = inject(LectorPaginaService);
  private readonly ajustes = inject(PreferenciasAccesibilidadService);

  private enganchado = false;
  private plazo: ReturnType<typeof setTimeout> | undefined;
  private ultima: { readonly texto: string; readonly instante: number } | null = null;
  /** La selección se deshizo después de la última lectura. */
  private deshecha = false;
  /** Instante del último gesto admitido. */
  private ultimoGesto = Number.NEGATIVE_INFINITY;

  private readonly alGesto = (e: Event): void => {
    if (this.enZonaNoLeible(e.target)) return;
    if (e.type === 'keyup' && !esTeclaDeSeleccion(e as KeyboardEvent)) return;
    this.ultimoGesto = Date.now();
    if (this.textoActual().length > 1) this.lector.prepararAudio();
    this.programar(ANTIRREBOTE_GESTO_MS);
  };

  /** El navegador anuncia el cambio en una tarea aparte: si llega justo después de un gesto, se mantiene la espera corta. */
  private readonly alCambiarSeleccion = (): void => {
    if (this.documento.getSelection()?.isCollapsed !== false) this.deshecha = true;
    const trasGesto = Date.now() - this.ultimoGesto < ANTIRREBOTE_SELECCION_MS;
    this.programar(trasGesto ? ANTIRREBOTE_GESTO_MS : ANTIRREBOTE_SELECCION_MS);
  };

  constructor() {
    effect(() => {
      const activa = this.ajustes.preferencias().voz.leer_seleccion;
      untracked(() => (activa ? this.enganchar() : this.desenganchar()));
    });
    inject(DestroyRef).onDestroy(() => this.desenganchar());
  }

  private enganchar(): void {
    if (this.enganchado) return;
    this.enganchado = true;
    const opciones = { capture: true, passive: true };
    for (const tipo of ['pointerup', 'touchend', 'keyup']) this.documento.addEventListener(tipo, this.alGesto, opciones);
    this.documento.addEventListener('selectionchange', this.alCambiarSeleccion, opciones);
  }

  /** Deja de escuchar y, si leía una selección, se detiene. */
  private desenganchar(): void {
    clearTimeout(this.plazo);
    this.plazo = undefined;
    if (!this.enganchado) return;
    this.enganchado = false;
    for (const tipo of ['pointerup', 'touchend', 'keyup']) this.documento.removeEventListener(tipo, this.alGesto, { capture: true });
    this.documento.removeEventListener('selectionchange', this.alCambiarSeleccion, { capture: true });
    if (this.lector.modo() === 'seleccion') this.lector.detener();
  }

  private programar(ms: number): void {
    clearTimeout(this.plazo);
    this.plazo = setTimeout(() => this.leerSeleccion(), ms);
  }

  private leerSeleccion(): void {
    this.plazo = undefined;
    const texto = this.textoActual();
    if (texto.length < 2) return;
    const ahora = Date.now();
    const ultima = this.ultima;
    if (ultima && ultima.texto === texto && (!this.deshecha || ahora - ultima.instante < VENTANA_REPETICION_MS)) return;
    this.ultima = { texto, instante: ahora };
    this.deshecha = false;
    // Ya la lee (p. ej. la empezó el atajo Alt+Mayús+L y esto es soltar Mayús): no se vuelve a empezar.
    if (this.lector.leeLaSeleccion(texto)) return;
    void this.lector.leerTexto(texto, 'seleccion');
  }

  private textoActual(): string {
    return textoDeSeleccion(this.documento.getSelection(), this.documento.activeElement);
  }

  private enZonaNoLeible(destino: EventTarget | null): boolean {
    return destino instanceof Element && destino.closest('[data-no-leer]') !== null;
  }
}

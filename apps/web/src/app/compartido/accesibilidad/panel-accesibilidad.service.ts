import { Injectable, Injector, inject, signal, type Signal } from '@angular/core';
import { NavigationStart, Router } from '@angular/router';
import type { Subscription } from 'rxjs';

/**
 * Apertura del panel de ajustes de accesibilidad (contrato I4). Lo abren el botón de la cabecera (ciudadana y del
 * personal), la hoja «Más» y el pie; `origen` es el control que lo abrió, al que vuelve el foco al cerrar.
 *
 * El panel y su diálogo (`@angular/cdk/dialog`) llegan con `import()` al abrirlo por primera vez: nada de esto pesa en
 * el bundle inicial. En móvil (< 768 px) es una hoja anclada abajo y en escritorio un diálogo centrado; foco atrapado,
 * foco inicial en el título, Escape o el fondo lo cierran y el foco vuelve a `origen`. Se cierra también al navegar.
 */
@Injectable({ providedIn: 'root' })
export class PanelAccesibilidadService {
  private readonly injector = inject(Injector);
  private readonly router = inject(Router);

  private readonly _abierto = signal(false);
  private ref: { close(): void } | null = null;
  private navegacion: Subscription | null = null;

  /** true mientras el panel está abierto (o abriéndose). */
  readonly abierto: Signal<boolean> = this._abierto.asReadonly();

  /** Abre el panel; `origen` recibe el foco al cerrarlo. Si ya está abierto, no abre otro. */
  abrir(origen?: HTMLElement): void {
    if (this._abierto()) return;
    this._abierto.set(true);
    void this.mostrar(origen).catch(() => this.alCerrar());
  }

  cerrar(): void {
    if (this.ref) this.ref.close();
    else this._abierto.set(false);
  }

  private async mostrar(origen?: HTMLElement): Promise<void> {
    const { abrirPanelAccesibilidad } = await import('./panel-accesibilidad.component');
    // `cerrar()` mientras cargaba: no se abre nada.
    if (!this._abierto()) return;
    const ref = abrirPanelAccesibilidad(this.injector, origen);
    this.ref = ref;
    this.navegacion = this.router.events.subscribe((e) => {
      if (e instanceof NavigationStart) this.cerrar();
    });
    ref.closed.subscribe(() => this.alCerrar());
  }

  private alCerrar(): void {
    this.navegacion?.unsubscribe();
    this.navegacion = null;
    this.ref = null;
    this._abierto.set(false);
  }
}

import { ChangeDetectionStrategy, Component, Injector, inject, signal } from '@angular/core';
import { Router } from '@angular/router';
import { NgIcon, provideIcons } from '@ng-icons/core';

import { qxMas } from './iconos-institucional';

/**
 * Quinto control de la navegación móvil ciudadana: «Más» abre la hoja con el resto de destinos (`qx-hoja-mas`). Es un
 * botón, no un enlace: `.nav-movil a` conserva sus cuatro enlaces. La hoja y `@angular/cdk/dialog` llegan con
 * `import()` al pulsarlo, así que en el bundle inicial solo queda este botón. `aria-expanded` sigue a la hoja; si el
 * chunk no llega (sin red y sin caché), lleva al mapa del sitio, que lista los mismos destinos.
 */
@Component({
  selector: 'qx-boton-mas',
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [NgIcon],
  viewProviders: [provideIcons({ qxMas })],
  template: `
    <button
      #boton
      type="button"
      class="mas"
      data-testid="nav-mas"
      aria-label="Más opciones"
      aria-haspopup="dialog"
      [attr.aria-expanded]="abierta()"
      (click)="abrir(boton)"
    >
      <ng-icon name="qxMas" size="24" strokeWidth="1.5" aria-hidden="true" />
      <span>Más</span>
    </button>
  `,
  styles: `
    :host { display: flex; }
    .mas {
      display: inline-flex; flex-direction: column; align-items: center; justify-content: center; gap: 2px;
      min-width: var(--qx-tap-min); min-height: var(--qx-tap-min); padding: var(--qx-space-1);
      border: 0; border-radius: var(--qx-radius); background: transparent; color: var(--qx-text-body);
      font: var(--qx-weight-regular) var(--qx-size-xs) / 1.2 var(--qx-font); cursor: pointer;
    }
    .mas:hover { background: var(--qx-bg-subtle); color: var(--qx-text); }
    .mas[aria-expanded='true'] { color: var(--qx-text-link); }
  `,
})
export class BotonMasComponent {
  private readonly injector = inject(Injector);
  private readonly router = inject(Router);

  /** true mientras la hoja está abierta (o cargándose). */
  protected readonly abierta = signal(false);

  protected async abrir(boton: HTMLElement): Promise<void> {
    if (this.abierta()) return;
    this.abierta.set(true);
    try {
      const { abrirHojaMas } = await import('./hoja-mas.component');
      abrirHojaMas(this.injector, boton).closed.subscribe(() => this.abierta.set(false));
    } catch {
      this.abierta.set(false);
      await this.router.navigateByUrl('/mapa-del-sitio');
    }
  }
}

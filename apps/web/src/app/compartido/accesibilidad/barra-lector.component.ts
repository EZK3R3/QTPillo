import { ChangeDetectionStrategy, Component, ElementRef, afterNextRender, computed, inject, viewChild } from '@angular/core';
import { NgIcon, provideIcons } from '@ng-icons/core';

import { qxContinuar, qxDetener, qxPausar } from './iconos-accesibilidad';
import { LectorPaginaService } from './lector-pagina.service';

/**
 * Barra flotante de «Escuchar esta página» (`qx-barra-lector`), no modal y de posición fija: dice si lee o está en
 * pausa (`aria-live`), un solo botón Pausar/Continuar (el foco no se pierde al alternar) y Detener.
 * `LectorPaginaService` la añade al final de `<body>` al empezar a leer y la quita al detener; al aparecer, el foco va a
 * Pausar.
 */
@Component({
  selector: 'qx-barra-lector',
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [NgIcon],
  viewProviders: [provideIcons({ qxContinuar, qxDetener, qxPausar })],
  host: { role: 'region', 'aria-label': 'Lectura en voz alta', 'data-testid': 'barra-lector' },
  template: `
    <p class="estado" aria-live="polite" data-testid="lector-estado">{{ enPausa() ? 'Lectura en pausa' : 'Leyendo la página' }}</p>
    <button #alternar type="button" data-testid="btn-lector-pausar" (click)="enPausa() ? lector.continuar() : lector.pausar()">
      <ng-icon [name]="enPausa() ? 'qxContinuar' : 'qxPausar'" size="24" strokeWidth="1.5" aria-hidden="true" />
      {{ enPausa() ? 'Continuar' : 'Pausar' }}
    </button>
    <button type="button" data-testid="btn-lector-detener" (click)="lector.detener()">
      <ng-icon name="qxDetener" size="24" strokeWidth="1.5" aria-hidden="true" />
      Detener
    </button>
  `,
  styles: `
    :host {
      position: fixed; z-index: 15; inset-inline: var(--qx-space-3); bottom: var(--qx-space-4); width: fit-content; margin-inline: auto;
      display: flex; flex-wrap: wrap; align-items: center; gap: var(--qx-space-2);
      padding: var(--qx-space-2) var(--qx-space-3); border: 1px solid var(--qx-border); border-radius: var(--qx-radius-lg);
      background: var(--qx-bg); color: var(--qx-text); box-shadow: var(--qx-shadow-3);
    }
    /* Sobre la navegación inferior del móvil (44 px + relleno + borde + área segura). */
    @media (max-width: 767px) {
      :host { bottom: calc(var(--qx-tap-min) + 2 * var(--qx-space-1) + 1px + env(safe-area-inset-bottom, 0px) + var(--qx-space-2)); }
    }
    .estado { margin: 0 var(--qx-space-2) 0 0; font-weight: var(--qx-weight-bold); }
    button {
      display: inline-flex; align-items: center; gap: var(--qx-space-1); min-height: var(--qx-tap-min); padding: 0 var(--qx-space-3);
      border: 1px solid var(--qx-text-link); border-radius: var(--qx-radius); background: transparent; color: var(--qx-text-link);
      font-weight: var(--qx-weight-bold); cursor: pointer;
    }
  `,
})
export class BarraLectorComponent {
  protected readonly lector = inject(LectorPaginaService);
  protected readonly enPausa = computed(() => this.lector.estado() === 'en_pausa');
  private readonly alternar = viewChild.required<ElementRef<HTMLButtonElement>>('alternar');

  constructor() {
    afterNextRender(() => this.alternar().nativeElement.focus());
  }
}

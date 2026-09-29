import { DOCUMENT } from '@angular/common';
import {
  ChangeDetectionStrategy,
  Component,
  DestroyRef,
  ElementRef,
  ViewContainerRef,
  afterNextRender,
  inject,
  signal,
  viewChild,
  type ComponentRef,
} from '@angular/core';
import { NgIcon, provideIcons } from '@ng-icons/core';

import type { AsistentePanelComponent, MotivoCierre } from './asistente-panel.component';
import { ICONOS_LANZADOR } from './iconos-asistente';

/** Id del panel (lo referencia `aria-controls`). */
export const ID_PANEL_ASISTENTE = 'qx-panel-asistente';

/** Separación entre la barra del lector en voz alta y el lanzador cuando los dos están abajo. */
const SEPARACION_LECTOR_PX = 8;

/**
 * Lanzador del asistente (`qx-asistente-lanzador`): botón circular de 56 px abajo a la derecha con el símbolo de
 * QTPillo (la cara QT; cerrado, una X), `aria-haspopup="dialog"`, `aria-expanded` y `aria-controls`. En móvil (< 768 px) queda sobre la barra de
 * navegación inferior; si la barra del lector en voz alta (z 15) está abierta, sube por encima de ella. z-index 11: sobre
 * la navegación móvil (10) y bajo el enlace «Ir al contenido» (20) y los diálogos de la CDK (1000).
 *
 * `AppComponent` lo monta con `@defer (on idle)` y decide cuándo existe. El panel (y con él el servicio, el cliente y la
 * lógica) llega con `import()` al primer clic y se pinta dentro de este elemento, que no ocupa espacio
 * (`display: contents`). Esc o «Cerrar» lo cierran y el foco vuelve aquí; cerrarlo detiene la respuesta en curso, pero
 * la conversación sigue en memoria.
 */
@Component({
  selector: 'qx-asistente-lanzador',
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [NgIcon],
  viewProviders: [provideIcons(ICONOS_LANZADOR)],
  host: { '[style.--qx-asistente-lector]': 'altoLector() ? altoLector() + "px" : null' },
  template: `
    <button
      #boton
      type="button"
      class="lanzador"
      [attr.aria-label]="abierto() ? 'Cerrar el asistente' : 'Abrir el asistente'"
      [attr.title]="abierto() ? 'Cerrar el asistente' : 'Abrir el asistente'"
      aria-haspopup="dialog"
      [attr.aria-expanded]="abierto()"
      [attr.aria-controls]="idPanel"
      data-testid="btn-asistente"
      (click)="alternar()"
    >
      <ng-icon
        [name]="abierto() ? 'qxAsistenteCerrar' : 'qxAsistente'"
        [size]="abierto() ? '28' : '36'"
        strokeWidth="1.5"
        aria-hidden="true"
      />
    </button>
    <ng-container #ancla />
  `,
  styles: `
    /* Posición que comparten el lanzador y el panel (que se pinta dentro de este elemento). */
    :host {
      display: contents;
      --qx-asistente-base: var(--qx-space-5);
      --qx-asistente-lado: var(--qx-space-5);
      --qx-asistente-lector: 0px;
    }
    /*
     * Sobre la navegación inferior del móvil: su alto (44 px + relleno + borde + área segura, --qx-alto-barra-movil del
     * layout raíz) + separación, como los avisos; donde no hay barra (backoffice), a 16 px del borde.
     */
    @media (max-width: 767px) {
      :host {
        --qx-asistente-base: max(var(--qx-space-4), calc(var(--qx-alto-barra-movil, 0px) + var(--qx-space-2)));
        --qx-asistente-lado: var(--qx-space-4);
      }
    }
    .lanzador {
      position: fixed; z-index: 11; right: var(--qx-asistente-lado); bottom: calc(var(--qx-asistente-base) + var(--qx-asistente-lector));
      display: inline-flex; align-items: center; justify-content: center; width: 56px; height: 56px; padding: 0;
      border: 2px solid transparent; border-radius: var(--qx-radius-pill); background: var(--qx-btn-bg); color: var(--qx-btn-fg);
      box-shadow: var(--qx-shadow-3); cursor: pointer; transition: transform 150ms ease-out;
    }
    .lanzador:hover { transform: translateY(-2px); }
    .lanzador:focus-visible { box-shadow: var(--qx-focus-ring), var(--qx-shadow-3); border-radius: var(--qx-radius-pill); }
    @media (forced-colors: active) { .lanzador { border-color: ButtonText; } }
  `,
})
export class AsistenteLanzadorComponent {
  private readonly documento = inject(DOCUMENT);
  private readonly destroyRef = inject(DestroyRef);
  private readonly boton = viewChild.required<ElementRef<HTMLButtonElement>>('boton');
  private readonly ancla = viewChild.required('ancla', { read: ViewContainerRef });

  protected readonly idPanel = ID_PANEL_ASISTENTE;
  /** true mientras el panel está abierto (o cargándose). */
  readonly abierto = signal(false);
  /** Alto de la barra del lector en voz alta (más la separación) si está abierta; 0 si no. */
  protected readonly altoLector = signal(0);

  private panel: ComponentRef<AsistentePanelComponent> | null = null;

  constructor() {
    afterNextRender(() => this.seguirBarraLector());
    this.destroyRef.onDestroy(() => this.panel?.destroy());
  }

  /** Abre el panel o, si está abierto, lo cierra devolviendo el foco. */
  alternar(): void {
    if (this.abierto()) this.cerrar('usuario');
    else void this.abrir();
  }

  private async abrir(): Promise<void> {
    this.abierto.set(true);
    try {
      const { AsistentePanelComponent } = await import('./asistente-panel.component');
      // Se cerró (o se destruyó) mientras llegaba el chunk.
      if (!this.abierto() || this.panel) return;
      const panel = this.ancla().createComponent(AsistentePanelComponent);
      panel.instance.cerrar.subscribe((motivo) => this.cerrar(motivo));
      this.panel = panel;
    } catch {
      this.abierto.set(false);
    }
  }

  /** Cierra el panel; salvo al navegar desde un enlace, el foco vuelve al lanzador. */
  private cerrar(motivo: MotivoCierre): void {
    this.panel?.destroy();
    this.panel = null;
    this.abierto.set(false);
    if (motivo !== 'navegacion') this.boton().nativeElement.focus();
  }

  /**
   * La barra del lector (`qx-barra-lector`, fija abajo al centro, z 15) se añade al final de `<body>`: mientras exista,
   * el lanzador sube su alto para no quedar debajo de ella.
   */
  private seguirBarraLector(): void {
    const cuerpo = this.documento.body;
    const Observador = this.documento.defaultView?.MutationObserver;
    if (!Observador) return;
    let medidor: ResizeObserver | null = null;
    const revisar = (): void => {
      medidor?.disconnect();
      medidor = null;
      const barra = cuerpo.querySelector(':scope > qx-barra-lector');
      const medir = (): void => this.altoLector.set(barra ? Math.ceil(barra.getBoundingClientRect().height) + SEPARACION_LECTOR_PX : 0);
      medir();
      const Redimension = this.documento.defaultView?.ResizeObserver;
      if (barra && Redimension) {
        medidor = new Redimension(medir);
        medidor.observe(barra);
      }
    };
    revisar();
    const observador = new Observador(revisar);
    observador.observe(cuerpo, { childList: true });
    this.destroyRef.onDestroy(() => {
      observador.disconnect();
      medidor?.disconnect();
    });
  }
}

import { NgTemplateOutlet } from '@angular/common';
import {
  ChangeDetectionStrategy,
  Component,
  Directive,
  ElementRef,
  TemplateRef,
  contentChild,
  inject,
  input,
  linkedSignal,
  model,
  viewChild,
} from '@angular/core';
import { NgIcon } from '@ng-icons/core';

import { qxChevron } from './iconos-expediente';

let contador = 0;

/** Contenido de un `qx-plegable`: se crea la primera vez que se abre y después se conserva oculto al plegarlo. */
@Directive({ selector: 'ng-template[qxContenidoPlegable]' })
export class ContenidoPlegableDirective {
  readonly plantilla = inject<TemplateRef<unknown>>(TemplateRef);
}

/**
 * Apartado plegable (patrón «disclosure» de WAI-ARIA dentro de un encabezado): el `h2` lleva el ancla del apartado y
 * envuelve el botón con `aria-expanded` y `aria-controls`; plegado, una línea de resumen (`<prefijo>-resumen`) dice lo
 * esencial y queda como descripción del botón. El contenido es un `ng-template` que se crea al abrir por primera vez
 * (un `@defer` dentro trae su chunk solo entonces) y se conserva oculto después. `abierto` es un `model()`: el
 * anfitrión puede abrirlo o plegarlo y se entera de cada cambio. Sin animación con movimiento reducido.
 */
@Component({
  selector: 'qx-plegable',
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [NgTemplateOutlet, NgIcon],
  host: {
    '[attr.data-testid]': 'testid()',
    '[attr.data-grupo]': 'clave()',
    '[attr.data-abierto]': 'abierto() ? "true" : "false"',
  },
  template: `
    <div class="encabezado">
      <h2 class="titulo" [id]="ancla() || null" tabindex="-1">
        <button
          #boton
          type="button"
          class="alternar"
          [id]="idBoton"
          [attr.aria-expanded]="abierto()"
          [attr.aria-controls]="idCuerpo"
          [attr.aria-describedby]="!abierto() && resumen() ? idResumen : null"
          [attr.aria-keyshortcuts]="atajo() || null"
          [attr.data-testid]="'btn-' + prefijo() + '-' + clave()"
          (click)="alternar()"
        >
          <ng-icon class="chevron" [svg]="chevron" size="16" strokeWidth="1.5" aria-hidden="true" />
          @if (icono(); as svg) {
            <ng-icon class="icono" [svg]="svg" size="18" strokeWidth="1.5" aria-hidden="true" />
          }
          <span class="texto">{{ titulo() }}</span>
          @if (atajo(); as tecla) {
            <kbd aria-hidden="true">{{ tecla }}</kbd>
          }
        </button>
      </h2>
      @if (!abierto() && resumen()) {
        <p class="resumen" [id]="idResumen" [title]="resumen()" [attr.data-testid]="prefijo() + '-resumen'">{{ resumen() }}</p>
      }
    </div>
    <div class="cuerpo" [id]="idCuerpo" [hidden]="!abierto()" [attr.data-testid]="prefijo() + '-contenido'">
      @if (visitado()) {
        <ng-container [ngTemplateOutlet]="contenido()?.plantilla ?? null" />
      }
    </div>
  `,
  styles: `
    :host { display: block; min-width: 0; border: 1px solid var(--qx-border-soft); border-radius: var(--qx-radius); background: var(--qx-bg); }
    :host([data-abierto='true']) { border-color: var(--qx-border); }
    .encabezado { display: flex; align-items: center; gap: var(--qx-space-2); min-width: 0; padding-right: var(--qx-space-3); }
    .titulo { flex: none; max-width: 100%; margin: 0; font-size: var(--qx-size-body); line-height: 1.2; }
    .titulo:focus { outline: none; }
    .titulo:focus-visible { box-shadow: var(--qx-focus-ring); border-radius: var(--qx-radius-sm); }
    .alternar {
      display: inline-flex; align-items: center; gap: 6px; min-height: 40px; max-width: 100%; padding: 0 var(--qx-space-3);
      border: 0; border-radius: var(--qx-radius); background: none; color: var(--qx-text); font: inherit; font-weight: var(--qx-weight-bold);
      text-align: left; cursor: pointer;
    }
    .alternar:hover { color: var(--qx-text-link); }
    .alternar:focus-visible { outline: none; box-shadow: var(--qx-focus-ring); }
    .chevron { flex: none; color: var(--qx-text-muted); transition: transform 150ms ease-out; }
    .alternar[aria-expanded='true'] .chevron { transform: rotate(90deg); }
    .icono { flex: none; color: var(--qx-text-link); }
    kbd {
      margin-left: 2px; padding: 0 4px; border: 1px solid var(--qx-border); border-radius: var(--qx-radius-sm);
      color: var(--qx-text-muted); font: var(--qx-weight-regular) var(--qx-size-xs) / 1.4 var(--qx-font-mono);
    }
    .resumen {
      flex: 1; min-width: 0; margin: 0; overflow: hidden; color: var(--qx-text-muted); font-size: var(--qx-size-sm);
      white-space: nowrap; text-overflow: ellipsis;
    }
    .cuerpo { padding: 0 var(--qx-space-3) var(--qx-space-3); }
    @media (prefers-reduced-motion: reduce) { .chevron { transition: none; } }
    @media (max-width: 767.98px) {
      .encabezado { flex-wrap: wrap; row-gap: 0; padding-bottom: var(--qx-space-1); }
      .alternar { min-height: var(--qx-tap-min); }
      .resumen { flex-basis: 100%; padding: 0 var(--qx-space-3) var(--qx-space-1); }
      kbd { display: none; }
    }
    @media print { :host { break-inside: avoid-page; } .chevron, kbd { display: none; } }
  `,
})
export class PlegableComponent {
  /** Identificador del apartado: arma `btn-<prefijo>-<clave>` y `data-grupo`. */
  readonly clave = input.required<string>();
  readonly titulo = input.required<string>();
  /** Una línea con lo esencial, visible solo mientras está plegado. */
  readonly resumen = input('');
  /** `id` del encabezado (ancla de navegación y destino del foco). */
  readonly ancla = input('');
  /** Ícono (trazado SVG sin `xmlns`, como los de `iconos-expediente.ts`). */
  readonly icono = input<string | null>(null);
  /** Tecla de atajo que lo alterna, si la hay (se anuncia con `aria-keyshortcuts`). */
  readonly atajo = input<string | null>(null);
  readonly testid = input('plegable');
  readonly prefijo = input('plegable');
  readonly abierto = model(false);

  protected readonly chevron = qxChevron;
  protected readonly contenido = contentChild(ContenidoPlegableDirective);
  /** Abierto alguna vez: el contenido existe desde la primera apertura. */
  protected readonly visitado = linkedSignal<boolean, boolean>({
    source: this.abierto,
    computation: (abierto, previo) => abierto || (previo?.value ?? false),
  });

  private readonly n = ++contador;
  protected readonly idBoton = `qx-plegable-${this.n}-boton`;
  protected readonly idCuerpo = `qx-plegable-${this.n}-cuerpo`;
  protected readonly idResumen = `qx-plegable-${this.n}-resumen`;
  private readonly boton = viewChild.required<ElementRef<HTMLButtonElement>>('boton');

  alternar(): void {
    this.abierto.set(!this.abierto());
  }

  /** Lleva el foco al botón del encabezado (atajos del anfitrión). */
  enfocar(): void {
    this.boton().nativeElement.focus({ preventScroll: true });
  }

  /** Elemento del apartado, para desplazarlo a la vista. */
  readonly elemento = inject<ElementRef<HTMLElement>>(ElementRef);
}

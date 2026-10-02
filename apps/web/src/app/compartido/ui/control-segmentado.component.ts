import { FocusKeyManager, type FocusableOption } from '@angular/cdk/a11y';
import {
  ChangeDetectionStrategy,
  Component,
  DestroyRef,
  Directive,
  ElementRef,
  Injector,
  inject,
  input,
  model,
  viewChildren,
} from '@angular/core';
import { NgIcon } from '@ng-icons/core';

export interface OpcionSegmentada {
  readonly valor: string;
  readonly etiqueta: string;
  /** Trazado SVG sin `xmlns` (como los de `iconos-expediente.ts`). */
  readonly icono?: string;
}

/** Opción enfocable con flechas (`FocusKeyManager`). */
@Directive({ selector: '[qxOpcionSegmentada]' })
export class OpcionSegmentadaDirective implements FocusableOption {
  private readonly elemento = inject<ElementRef<HTMLElement>>(ElementRef);

  focus(): void {
    this.elemento.nativeElement.focus();
  }
}

const TECLAS = ['ArrowLeft', 'ArrowRight', 'ArrowUp', 'ArrowDown', 'Home', 'End'];

/**
 * Control segmentado (patrón «radio group» de WAI-ARIA): un `radiogroup` con `tabindex` itinerante —solo la opción
 * elegida entra en el orden de tabulación— en el que las flechas, Inicio y Fin mueven el foco y eligen a la vez, como
 * en un grupo de radios. Plantilla: las pestañas de `backoffice/mapa/mapa-vistas.component.ts`. `valor` es un
 * `model()`. Bajo 768 px las opciones con ícono muestran solo el ícono (el texto sigue siendo su nombre accesible) y
 * miden 44 px.
 */
@Component({
  selector: 'qx-control-segmentado',
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [NgIcon, OpcionSegmentadaDirective],
  host: {
    role: 'radiogroup',
    '[attr.aria-label]': 'etiqueta()',
    '[attr.data-testid]': '"control-" + clave()',
  },
  template: `
    @for (o of opciones(); track o.valor; let i = $index) {
      <button
        type="button"
        role="radio"
        qxOpcionSegmentada
        [attr.aria-checked]="valor() === o.valor"
        [tabindex]="valor() === o.valor ? 0 : -1"
        [title]="o.etiqueta"
        [class.con-icono]="!!o.icono"
        [attr.data-testid]="'opcion-' + clave() + '-' + o.valor"
        (focus)="teclado.updateActiveItem(i)"
        (keydown)="alTeclear($event)"
        (click)="elegir(o.valor)"
      >
        @if (o.icono; as svg) {
          <ng-icon [svg]="svg" size="16" strokeWidth="1.5" aria-hidden="true" />
        }
        <span class="etiqueta">{{ o.etiqueta }}</span>
      </button>
    }
  `,
  styles: `
    :host { display: inline-flex; flex: none; padding: 2px; border: 1px solid var(--qx-border-soft); border-radius: var(--qx-radius); background: var(--qx-bg-subtle); }
    button {
      display: inline-flex; align-items: center; gap: 4px; min-height: 28px; padding: 0 var(--qx-space-2);
      border: 1px solid transparent; border-radius: var(--qx-radius-sm); background: none; color: var(--qx-text-body);
      font: inherit; font-size: var(--qx-size-sm); cursor: pointer;
    }
    button:hover { color: var(--qx-text-link); }
    button[aria-checked='true'] { border-color: var(--qx-text-link); background: var(--qx-bg); color: var(--qx-text-link); font-weight: var(--qx-weight-bold); }
    button:focus-visible { outline: none; box-shadow: var(--qx-focus-ring); }
    @media (max-width: 767.98px) {
      button { min-width: var(--qx-tap-min); min-height: var(--qx-tap-min); justify-content: center; }
      .con-icono .etiqueta { position: absolute; width: 1px; height: 1px; overflow: hidden; clip: rect(0 0 0 0); white-space: nowrap; }
    }
    @media print { :host { display: none; } }
  `,
})
export class ControlSegmentadoComponent {
  /** Arma `control-<clave>` y `opcion-<clave>-<valor>`. */
  readonly clave = input.required<string>();
  /** Nombre accesible del grupo. */
  readonly etiqueta = input.required<string>();
  readonly opciones = input.required<readonly OpcionSegmentada[]>();
  readonly valor = model.required<string>();

  private readonly botones = viewChildren(OpcionSegmentadaDirective);
  protected readonly teclado = new FocusKeyManager<OpcionSegmentadaDirective>(this.botones, inject(Injector))
    .withHorizontalOrientation('ltr')
    .withVerticalOrientation(true)
    .withHomeAndEnd()
    .withWrap();

  constructor() {
    inject(DestroyRef).onDestroy(() => this.teclado.destroy());
  }

  protected elegir(valor: string): void {
    if (valor !== this.valor()) this.valor.set(valor);
  }

  /** Flechas, Inicio y Fin mueven el foco y eligen la opción enfocada (grupo de radios). */
  protected alTeclear(evento: KeyboardEvent): void {
    if (!TECLAS.includes(evento.key) || evento.altKey || evento.ctrlKey || evento.metaKey) return;
    this.teclado.onKeydown(evento);
    evento.preventDefault();
    const indice = this.teclado.activeItemIndex;
    const opcion = indice === null ? undefined : this.opciones()[indice];
    if (opcion) this.elegir(opcion.valor);
  }
}

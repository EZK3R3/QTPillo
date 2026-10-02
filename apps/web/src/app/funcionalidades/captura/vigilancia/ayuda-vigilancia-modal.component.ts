import { CdkTrapFocus } from '@angular/cdk/a11y';
import { DOCUMENT } from '@angular/common';
import {
  ChangeDetectionStrategy,
  Component,
  DestroyRef,
  ElementRef,
  afterRenderEffect,
  computed,
  inject,
  input,
  signal,
  viewChild,
} from '@angular/core';
import { NgIcon, provideIcons } from '@ng-icons/core';

import { qxInfo } from '../../../compartido/ui/iconos-expediente';
import { TEXTO_AYUDA_VIGILANCIA } from './ayuda-vigilancia';

/** Por debajo de este ancho el modal es de pantalla completa y atrapa el foco. */
export const CONSULTA_MOVIL_AYUDA = '(max-width: 639px)';

/**
 * Ayuda de la vigilancia (`qx-ayuda-vigilancia-modal`): un botón con ícono de información que abre un
 * `role="dialog"` `aria-modal` con los 6 pasos, en vez del tooltip que se veía mal en el teléfono. Cierra
 * con Escape, con «Entendido» o con el fondo; el foco va al título al abrir y, en móvil, queda atrapado.
 * No bloquea la captura: es una capa sobre el resto.
 */
@Component({
  selector: 'qx-ayuda-vigilancia-modal',
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [CdkTrapFocus, NgIcon],
  viewProviders: [provideIcons({ qxInfo })],
  host: { '[attr.data-testid]': 'testid()' },
  template: `
    <button
      type="button"
      class="disparador"
      [attr.data-testid]="testid() + '-boton'"
      [attr.aria-label]="'Cómo funciona la vigilancia'"
      aria-haspopup="dialog"
      (click)="abrir()"
    >
      <ng-icon name="qxInfo" size="16" strokeWidth="1.5" aria-hidden="true" />
    </button>

    @if (abierto()) {
      <div
        class="fondo"
        role="presentation"
        tabindex="-1"
        data-testid="ayuda-vigilancia-fondo"
        (click)="cerrar()"
        (keydown.escape)="cerrar()"
      >
        <section
          class="modal"
          role="dialog"
          aria-modal="true"
          aria-labelledby="qx-ayuda-vigilancia-titulo"
          [cdkTrapFocus]="movil()"
          (click)="$event.stopPropagation()"
          (keydown.escape)="cerrar()"
        >
          <h2 #titulo id="qx-ayuda-vigilancia-titulo" tabindex="-1" data-testid="ayuda-vigilancia-titulo">
            Cómo funciona la vigilancia
          </h2>
          <ol class="pasos">
            @for (paso of pasos(); track $index) {
              <li>{{ paso }}</li>
            }
          </ol>
          <button type="button" class="entendido" data-testid="btn-ayuda-entendido" (click)="cerrar()">Entendido</button>
        </section>
      </div>
    }
  `,
  styles: `
    :host { display: inline-flex; vertical-align: middle; }
    .disparador {
      display: inline-flex; align-items: center; justify-content: center;
      width: var(--qx-tap-min); height: var(--qx-tap-min); padding: 0;
      border: 0; border-radius: var(--qx-radius-sm); background: none;
      color: var(--qx-text-muted); cursor: pointer;
    }
    .disparador:hover, .disparador:focus-visible { color: var(--qx-text-link); }
    .fondo {
      position: fixed; inset: 0; z-index: 1000; display: flex; align-items: center; justify-content: center;
      padding: var(--qx-space-4); background: color-mix(in srgb, var(--qx-dark) 55%, transparent);
    }
    .modal {
      display: flex; flex-direction: column; gap: var(--qx-space-4);
      width: min(480px, calc(100vw - 2 * var(--qx-space-4))); max-height: calc(100dvh - 2 * var(--qx-space-5));
      overflow: auto; padding: var(--qx-space-5); border-radius: var(--qx-radius-lg);
      background: var(--qx-bg); color: var(--qx-text-body); box-shadow: var(--qx-shadow-3);
      border: 1px solid var(--qx-border-soft);
    }
    h2 { margin: 0; font-size: var(--qx-size-h3); line-height: var(--qx-lh-h3); color: var(--qx-text); }
    .pasos { display: grid; gap: var(--qx-space-2); margin: 0; padding-left: var(--qx-space-5); }
    .pasos li { line-height: var(--qx-lh-body); }
    .entendido { align-self: flex-end; min-height: var(--qx-tap-min); padding: 0 var(--qx-space-5); border: 0; border-radius: var(--qx-radius); background: var(--qx-text-link); color: var(--qx-white); font-weight: var(--qx-weight-bold); cursor: pointer; }
  `,
})
export class AyudaVigilanciaModalComponent {
  /** Identificador del host y del botón (`<testid>-boton`); por defecto, `ayuda-vigilancia`. */
  readonly testid = input('ayuda-vigilancia');

  protected readonly abierto = signal(false);
  /** Pantalla completa y foco atrapado en móvil. */
  protected readonly movil = signal(false);
  private readonly titulo = viewChild<ElementRef<HTMLElement>>('titulo');

  /** Los 6 pasos del texto de ayuda, sin la numeración (la aporta el `<ol>`). */
  protected readonly pasos = computed(() =>
    TEXTO_AYUDA_VIGILANCIA.split(/(?=\d+\.\s)/)
      .map((paso) => paso.replace(/^\d+\.\s*/, '').trim())
      .filter((paso) => paso.length > 0),
  );

  constructor() {
    const consulta = inject(DOCUMENT).defaultView?.matchMedia?.(CONSULTA_MOVIL_AYUDA);
    if (consulta) {
      this.movil.set(consulta.matches);
      const alCambiar = (e: MediaQueryListEvent): void => this.movil.set(e.matches);
      consulta.addEventListener?.('change', alCambiar);
      inject(DestroyRef).onDestroy(() => consulta.removeEventListener?.('change', alCambiar));
    }
    // Al abrir, el foco va al título para que el lector de pantalla anuncie el diálogo.
    afterRenderEffect(() => {
      if (this.abierto()) this.titulo()?.nativeElement.focus();
    });
  }

  protected abrir(): void {
    this.abierto.set(true);
  }

  protected cerrar(): void {
    this.abierto.set(false);
  }
}

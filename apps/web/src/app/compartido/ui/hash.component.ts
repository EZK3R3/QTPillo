import { ChangeDetectionStrategy, Component, computed, input, signal } from '@angular/core';
import { NgIcon, provideIcons } from '@ng-icons/core';
import { lucideCheck, lucideCopy } from '@ng-icons/lucide';

import { truncarHash } from './truncar-hash';

/**
 * Hash/expediente en mono (§4.3): truncado visual 8…6, valor completo en `title`
 * y botón «copiar» accesible (44 px) que anuncia el resultado por `aria-live`.
 */
@Component({
  selector: 'qx-hash',
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [NgIcon],
  viewProviders: [provideIcons({ lucideCopy, lucideCheck })],
  template: `
    <span class="valor" [title]="valor()" data-testid="hash-valor">{{ truncado() }}</span>
    @if (copiable()) {
      <button
        type="button"
        class="copiar"
        [attr.aria-label]="'Copiar ' + etiqueta()"
        data-testid="hash-copiar"
        (click)="copiar()"
      >
        <ng-icon [name]="copiado() ? 'lucideCheck' : 'lucideCopy'" size="20" strokeWidth="1.5" aria-hidden="true" />
      </button>
    }
    <span class="qx-visually-hidden" aria-live="polite">{{ anuncio() }}</span>
  `,
  styles: `
    :host { display: inline-flex; align-items: center; gap: var(--qx-space-1); max-width: 100%; }
    .valor {
      font-family: var(--qx-font-mono); font-size: var(--qx-size-sm); letter-spacing: -0.01em;
      color: var(--qx-text-body); white-space: nowrap;
    }
    .copiar {
      display: inline-flex; align-items: center; justify-content: center;
      min-width: var(--qx-tap-min); min-height: var(--qx-tap-min);
      border: 0; border-radius: var(--qx-radius-sm); background: transparent; color: var(--qx-text-muted);
      cursor: pointer;
    }
    .copiar:hover { color: var(--qx-text-link); background: var(--qx-bg-subtle); }
  `,
})
export class HashComponent {
  /** Valor completo (SHA-256, número de expediente…). */
  readonly valor = input.required<string>();
  /** Sustantivo para la etiqueta accesible: «Copiar huella». */
  readonly etiqueta = input('huella');
  readonly copiable = input(true);

  protected readonly truncado = computed(() => truncarHash(this.valor()));
  protected readonly copiado = signal(false);
  protected readonly anuncio = signal('');

  protected async copiar(): Promise<void> {
    try {
      await navigator.clipboard.writeText(this.valor());
      this.copiado.set(true);
      this.anuncio.set('Copiado');
      setTimeout(() => {
        this.copiado.set(false);
        this.anuncio.set('');
      }, 1500);
    } catch {
      this.anuncio.set('No pudimos copiar. Selecciona el valor y cópialo manualmente');
    }
  }
}

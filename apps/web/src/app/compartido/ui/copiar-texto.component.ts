import { ChangeDetectionStrategy, Component, DestroyRef, inject, input, signal } from '@angular/core';
import { NgIcon, provideIcons } from '@ng-icons/core';
import { lucideCheck, lucideCopy } from '@ng-icons/lucide';

/**
 * Botón «copiar» para un valor corto (número de expediente): etiqueta accesible con el valor, resultado anunciado por
 * `aria-live` y sin propagar el clic ni el Enter (vive dentro de filas clicables de la bandeja). `compacto` es la
 * densidad del backoffice (32 px, como el resto de sus controles); sin él, 44 px del portal.
 */
@Component({
  selector: 'qx-copiar-texto',
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [NgIcon],
  viewProviders: [provideIcons({ lucideCopy, lucideCheck })],
  host: { '[class.compacto]': 'compacto()' },
  template: `
    <button
      type="button"
      class="copiar"
      [attr.aria-label]="'Copiar ' + etiqueta() + ' ' + valor()"
      [attr.data-testid]="testid()"
      (click)="copiar($event)"
      (keydown.enter)="$event.stopPropagation()"
    >
      <ng-icon [name]="copiado() ? 'lucideCheck' : 'lucideCopy'" [size]="compacto() ? '16' : '20'" strokeWidth="1.5" aria-hidden="true" />
      @if (texto()) {
        <span>{{ copiado() ? 'Copiado' : texto() }}</span>
      }
    </button>
    <span class="qx-visually-hidden" aria-live="polite">{{ anuncio() }}</span>
  `,
  styles: `
    :host { display: inline-flex; }
    .copiar {
      display: inline-flex; align-items: center; justify-content: center; gap: var(--qx-space-1);
      min-width: var(--qx-tap-min); min-height: var(--qx-tap-min); padding: 0 var(--qx-space-2);
      border: 1px solid var(--qx-border-soft); border-radius: var(--qx-radius); background: var(--qx-bg);
      color: var(--qx-text-link); font: var(--qx-weight-bold) var(--qx-size-sm) / 1 var(--qx-font); cursor: pointer;
    }
    .copiar:hover { border-color: var(--qx-text-link); background: var(--qx-bg-subtle); }
    :host(.compacto) .copiar { min-width: 32px; min-height: 32px; padding: 0 6px; border-color: transparent; background: transparent; color: var(--qx-text-muted); }
    :host(.compacto) .copiar:hover { color: var(--qx-text-link); background: var(--qx-bg-subtle); }
    @media (max-width: 767.98px) { :host(.compacto) .copiar { min-width: var(--qx-tap-min); min-height: var(--qx-tap-min); } }
  `,
})
export class CopiarTextoComponent {
  readonly valor = input.required<string>();
  /** Sustantivo de la etiqueta accesible: «Copiar número de expediente QTP-…». */
  readonly etiqueta = input('número de expediente');
  /** Texto visible junto al ícono (vacío: solo ícono). */
  readonly texto = input('');
  readonly compacto = input(false);
  readonly testid = input('btn-copiar');

  protected readonly copiado = signal(false);
  protected readonly anuncio = signal('');
  private temporizador: ReturnType<typeof setTimeout> | null = null;

  constructor() {
    inject(DestroyRef).onDestroy(() => {
      if (this.temporizador) clearTimeout(this.temporizador);
    });
  }

  protected async copiar(evento: Event): Promise<void> {
    evento.stopPropagation();
    try {
      await navigator.clipboard.writeText(this.valor());
      this.copiado.set(true);
      this.anuncio.set('Copiado');
      if (this.temporizador) clearTimeout(this.temporizador);
      this.temporizador = setTimeout(() => {
        this.copiado.set(false);
        this.anuncio.set('');
      }, 1500);
    } catch {
      this.anuncio.set('No pudimos copiar. Selecciona el número y cópialo manualmente');
    }
  }
}

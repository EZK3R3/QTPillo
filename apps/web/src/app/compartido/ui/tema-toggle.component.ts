import { ChangeDetectionStrategy, Component, computed, inject } from '@angular/core';
import { NgIcon, provideIcons } from '@ng-icons/core';
import { lucideMoon, lucideSun } from '@ng-icons/lucide';

import { TemaService } from '../tema/tema.service';

/**
 * Conmutador de tema (§12), 44 px: cada clic invierte lo que se ve (claro ↔ oscuro) y lo persiste en localStorage.
 * El ícono es el del tema efectivo (sol o luna) y la etiqueta dice la acción. `data-testid="tema-toggle"`,
 * `data-tema` = tema efectivo.
 */
@Component({
  selector: 'qx-tema-toggle',
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [NgIcon],
  viewProviders: [provideIcons({ lucideSun, lucideMoon })],
  template: `
    <button
      type="button"
      class="toggle"
      [attr.aria-label]="etiqueta()"
      [title]="etiqueta()"
      data-testid="tema-toggle"
      [attr.data-tema]="tema.efectivo()"
      [attr.data-icono]="icono()"
      (click)="tema.alternar()"
    >
      <ng-icon [name]="icono()" size="24" strokeWidth="1.5" aria-hidden="true" />
    </button>
  `,
  styles: `
    :host { display: inline-flex; }
    .toggle {
      display: inline-flex; align-items: center; justify-content: center;
      min-width: var(--qx-tap-min); min-height: var(--qx-tap-min);
      border: 1px solid var(--qx-border-soft); border-radius: var(--qx-radius);
      background: transparent; color: var(--qx-text-body); cursor: pointer;
    }
    .toggle:hover { background: var(--qx-bg-subtle); color: var(--qx-text); }
  `,
})
export class TemaToggleComponent {
  protected readonly tema = inject(TemaService);

  protected readonly icono = computed(() => (this.tema.efectivo() === 'oscuro' ? 'lucideMoon' : 'lucideSun'));
  protected readonly etiqueta = computed(() => `Cambiar a tema ${this.tema.efectivo() === 'oscuro' ? 'claro' : 'oscuro'}`);
}

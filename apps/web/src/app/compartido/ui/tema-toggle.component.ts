import { ChangeDetectionStrategy, Component, computed, inject } from '@angular/core';
import { NgIcon, provideIcons } from '@ng-icons/core';
import { lucideMonitor, lucideMoon, lucideSun } from '@ng-icons/lucide';

import { TemaService, type PreferenciaTema } from '../tema/tema.service';

const ETIQUETAS: Record<PreferenciaTema, string> = { sistema: 'sistema', claro: 'claro', oscuro: 'oscuro' };
const ICONOS: Record<PreferenciaTema, string> = { sistema: 'lucideMonitor', claro: 'lucideSun', oscuro: 'lucideMoon' };
const SIGUIENTE: Record<PreferenciaTema, PreferenciaTema> = { sistema: 'claro', claro: 'oscuro', oscuro: 'sistema' };

/** Conmutador de tema (§12): sistema → claro → oscuro, 44 px, persistido en localStorage. */
@Component({
  selector: 'qx-tema-toggle',
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [NgIcon],
  viewProviders: [provideIcons({ lucideMonitor, lucideSun, lucideMoon })],
  template: `
    <button type="button" class="toggle" [attr.aria-label]="etiqueta()" [title]="etiqueta()" data-testid="tema-toggle" (click)="tema.alternar()">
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

  protected readonly icono = computed(() => ICONOS[this.tema.preferencia()]);
  protected readonly etiqueta = computed(() => {
    const actual = this.tema.preferencia();
    return `Tema: ${ETIQUETAS[actual]}. Cambiar a ${ETIQUETAS[SIGUIENTE[actual]]}`;
  });
}

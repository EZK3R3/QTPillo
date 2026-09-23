import { ChangeDetectionStrategy, Component, computed, input, output } from '@angular/core';
import { NgIcon, provideIcons } from '@ng-icons/core';
import { lucideCircleCheck, lucideInfo, lucideShieldAlert, lucideTriangleAlert, lucideX } from '@ng-icons/lucide';

export type TonoAviso = 'info' | 'warning' | 'danger' | 'success';

const ICONOS: Readonly<Record<TonoAviso, string>> = {
  info: 'lucideInfo',
  warning: 'lucideTriangleAlert',
  danger: 'lucideShieldAlert',
  success: 'lucideCircleCheck',
};

/**
 * Aviso en línea con tono semántico (§5.1): fondo `-bg`, texto `-fg`, borde izquierdo `-fill`
 * e ícono con etiqueta. `danger` se anuncia como `alert`; el resto como `status`.
 * Persistente por defecto (p. ej. «Regla sin cotejar»); `descartable` añade un botón de cierre.
 * `iconoSvg` sustituye el ícono del tono cuando el aviso habla de una acción (instalar, actualizar).
 */
@Component({
  selector: 'qx-aviso',
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [NgIcon],
  viewProviders: [provideIcons({ lucideInfo, lucideTriangleAlert, lucideShieldAlert, lucideCircleCheck, lucideX })],
  host: {
    '[attr.role]': 'rol()',
    '[attr.data-tono]': 'tono()',
    '[attr.data-testid]': 'testid() || "aviso"',
  },
  template: `
    @if (iconoSvg()) {
      <ng-icon class="icono" [svg]="iconoSvg()" size="20" strokeWidth="1.5" aria-hidden="true" />
    } @else {
      <ng-icon class="icono" [name]="icono()" size="20" strokeWidth="1.5" aria-hidden="true" />
    }
    <div class="cuerpo">
      @if (titulo()) {
        <p class="titulo">{{ titulo() }}</p>
      }
      <div class="texto"><ng-content /></div>
    </div>
    @if (descartable()) {
      <button type="button" class="cerrar" aria-label="Cerrar aviso" (click)="descartado.emit()">
        <ng-icon name="lucideX" size="20" strokeWidth="1.5" aria-hidden="true" />
      </button>
    }
  `,
  styles: `
    :host {
      display: flex; align-items: flex-start; gap: var(--qx-space-2);
      padding: var(--qx-space-2) var(--qx-space-3); border-radius: var(--qx-radius);
      border-left: 3px solid var(--aviso-fill); background: var(--aviso-bg); color: var(--aviso-fg);
      font-size: var(--qx-size-sm); line-height: var(--qx-lh-sm);
    }
    :host([data-tono='info']) { --aviso-bg: var(--qx-info-bg); --aviso-fg: var(--qx-info); --aviso-fill: var(--qx-info-fill); }
    :host([data-tono='warning']) { --aviso-bg: var(--qx-warning-bg); --aviso-fg: var(--qx-warning); --aviso-fill: var(--qx-warning-fill); }
    :host([data-tono='danger']) { --aviso-bg: var(--qx-danger-bg); --aviso-fg: var(--qx-danger); --aviso-fill: var(--qx-danger-fill); }
    :host([data-tono='success']) { --aviso-bg: var(--qx-success-bg); --aviso-fg: var(--qx-success); --aviso-fill: var(--qx-success-fill); }
    .icono { flex: none; margin-top: 1px; }
    .cuerpo { flex: 1; min-width: 0; }
    .titulo { margin: 0; font: var(--qx-weight-bold) var(--qx-size-sm) / var(--qx-lh-sm) var(--qx-font); color: inherit; }
    .texto { color: var(--qx-text-body); }
    .texto:empty { display: none; }
    .cerrar {
      flex: none; display: inline-flex; align-items: center; justify-content: center;
      min-width: 32px; min-height: 32px; border: 0; border-radius: var(--qx-radius-sm);
      background: transparent; color: inherit; cursor: pointer;
    }
  `,
})
export class AvisoComponent {
  readonly tono = input<TonoAviso>('info');
  readonly titulo = input('');
  readonly descartable = input(false);
  readonly testid = input('');
  /** SVG de un ícono (p. ej. `lucideDownload`) en lugar del ícono del tono. */
  readonly iconoSvg = input('');

  readonly descartado = output<void>();

  protected readonly icono = computed(() => ICONOS[this.tono()]);
  protected readonly rol = computed(() => (this.tono() === 'danger' ? 'alert' : 'status'));
}

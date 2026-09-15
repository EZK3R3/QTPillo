import { ChangeDetectionStrategy, Component, input } from '@angular/core';

/**
 * Estado vacío (§9.5): ilustración geométrica concéntrica derivada del isologo + una frase +
 * la acción principal (proyectada con `[accion]`). Nunca solo «No hay datos».
 */
@Component({
  selector: 'qx-estado-vacio',
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    <div class="vacio" role="status" data-testid="estado-vacio">
      <svg viewBox="0 0 96 96" width="96" height="96" aria-hidden="true" fill="none" stroke="currentColor" stroke-width="1.5">
        <circle cx="48" cy="48" r="44" opacity="0.35" />
        <circle cx="48" cy="48" r="30" opacity="0.6" />
        <circle cx="48" cy="48" r="16" />
        <circle cx="48" cy="48" r="2.5" fill="currentColor" stroke="none" />
        <circle cx="17" cy="17" r="2.5" fill="currentColor" stroke="none" />
        <circle cx="79" cy="17" r="2.5" fill="currentColor" stroke="none" />
        <circle cx="17" cy="79" r="2.5" fill="currentColor" stroke="none" />
        <polygon points="73,73 80,80 73,80" fill="currentColor" stroke="none" />
      </svg>
      @if (titulo()) {
        <h2 class="titulo">{{ titulo() }}</h2>
      }
      <p class="frase">{{ frase() }}</p>
      <div class="accion"><ng-content select="[accion]" /></div>
    </div>
  `,
  styles: `
    :host { display: block; }
    .vacio {
      display: flex; flex-direction: column; align-items: center; text-align: center;
      gap: var(--qx-space-3); padding: var(--qx-space-7) var(--qx-space-4);
      color: var(--qx-border);
    }
    .titulo { margin: 0; font-size: var(--qx-size-h3); line-height: var(--qx-lh-h3); color: var(--qx-text); }
    .frase { margin: 0; max-width: 36ch; color: var(--qx-text-muted); }
    .accion:empty { display: none; }
  `,
})
export class EstadoVacioComponent {
  readonly titulo = input('');
  readonly frase = input.required<string>();
}

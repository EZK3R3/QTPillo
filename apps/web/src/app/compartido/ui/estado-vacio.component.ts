import { ChangeDetectionStrategy, Component, input } from '@angular/core';

/**
 * Estado vacío (§9.5): ilustración geométrica derivada del símbolo de QTPillo (la lente concéntrica, la pupila en el
 * acento y los tres trazos de captura) + una frase + la acción principal (proyectada con `[accion]`). Nunca solo «No hay
 * datos».
 */
@Component({
  selector: 'qx-estado-vacio',
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    <div class="vacio" role="status" data-testid="estado-vacio">
      <svg viewBox="0 0 96 96" width="96" height="96" aria-hidden="true" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round">
        <circle cx="42" cy="48" r="36" opacity="0.35" />
        <circle cx="42" cy="48" r="24" opacity="0.6" />
        <circle cx="42" cy="48" r="12" />
        <circle class="pupila" cx="42" cy="48" r="5" stroke="none" />
        <path class="captura" d="M83 31l4-7M85 48l8-1M83 64l5 6" stroke-width="2.5" />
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
    .pupila { fill: var(--qx-text-link); }
    .captura { stroke: var(--qx-text-link); }
    .titulo { margin: 0; font-size: var(--qx-size-h3); line-height: var(--qx-lh-h3); color: var(--qx-text); }
    .frase { margin: 0; max-width: 36ch; color: var(--qx-text-muted); }
    .accion:empty { display: none; }
  `,
})
export class EstadoVacioComponent {
  readonly titulo = input('');
  readonly frase = input.required<string>();
}

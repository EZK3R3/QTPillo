import { ChangeDetectionStrategy, Component, computed, input } from '@angular/core';

import { geometriaMedidor, textoMedidor } from './medidor-score.logica';

/**
 * Medidor semicircular del score (0 a 100) sin librería de gráficas: `role="meter"` con `aria-valuenow`,
 * `aria-valuetext` «62 de 100: Revisión media» y nombre accesible; tramos según los umbrales que recibe (los del score
 * card, nunca constantes) y la cifra con su etiqueta en texto, así el color nunca es la única señal. El SVG es
 * decorativo (`aria-hidden`), sin `xmlns`, con los colores de los tokens.
 */
@Component({
  selector: 'qx-medidor-score',
  changeDetection: ChangeDetectionStrategy.OnPush,
  host: {
    role: 'meter',
    'aria-valuemin': '0',
    'aria-valuemax': '100',
    '[attr.aria-valuenow]': 'geometria().valor',
    '[attr.aria-valuetext]': 'texto()',
    '[attr.aria-label]': 'etiquetaAccesible()',
    '[attr.data-tono]': 'tono()',
    'data-testid': 'medidor-score',
  },
  template: `
    <svg viewBox="0 0 100 56" aria-hidden="true" focusable="false">
      <path class="pista" [attr.d]="geometria().pista" />
      @for (t of geometria().tramos; track t.tramo) {
        <path class="tramo" [attr.data-tramo]="t.tramo" [attr.d]="t.d" />
      }
      <line class="aguja" [attr.x1]="geometria().aguja.x1" [attr.y1]="geometria().aguja.y1" [attr.x2]="geometria().aguja.x2" [attr.y2]="geometria().aguja.y2" />
      <circle class="eje" cx="50" cy="50" r="3.5" />
    </svg>
    <span class="cifra" aria-hidden="true"><strong>{{ geometria().valor }}</strong><span class="sobre">/100</span></span>
    @if (etiqueta()) {
      <span class="etiqueta" aria-hidden="true">{{ etiqueta() }}</span>
    }
  `,
  styles: `
    :host { display: inline-flex; flex-direction: column; align-items: center; flex: none; width: 96px; }
    svg { display: block; width: 96px; height: auto; overflow: visible; }
    path { fill: none; stroke-linecap: butt; }
    .pista { stroke: var(--qx-bg-sunken); stroke-width: 10; }
    .tramo { stroke-width: 6; }
    .tramo[data-tramo='bajo'] { stroke: var(--qx-danger-fill); }
    .tramo[data-tramo='medio'] { stroke: var(--qx-warning-fill); }
    .tramo[data-tramo='alto'] { stroke: var(--qx-success-fill); }
    .aguja { stroke: var(--qx-text); stroke-width: 3; stroke-linecap: round; }
    .eje { fill: var(--qx-text); }
    .cifra { margin-top: -4px; color: var(--qx-text); font-size: var(--qx-size-xs); font-variant-numeric: tabular-nums; }
    .cifra strong { font-size: var(--qx-size-h3); line-height: 1; }
    .sobre { color: var(--qx-text-muted); }
    .etiqueta { color: var(--qx-text-body); font-size: var(--qx-size-xs); font-weight: var(--qx-weight-bold); text-align: center; }
    :host([data-tono='danger']) .etiqueta { color: var(--qx-danger); }
    :host([data-tono='warning']) .etiqueta { color: var(--qx-warning); }
    :host([data-tono='success']) .etiqueta { color: var(--qx-success); }
  `,
})
export class MedidorScoreComponent {
  readonly valor = input.required<number>();
  readonly umbralBajo = input<number | null>(null);
  readonly umbralAlto = input<number | null>(null);
  /** Banda en palabras (p. ej. «Revisión media»); entra en `aria-valuetext`. */
  readonly etiqueta = input('');
  readonly tono = input<'danger' | 'warning' | 'success' | null>(null);
  readonly etiquetaAccesible = input('Evaluación de la evidencia');

  protected readonly geometria = computed(() => geometriaMedidor(this.valor(), this.umbralBajo(), this.umbralAlto()));
  protected readonly texto = computed(() => textoMedidor(this.valor(), this.etiqueta()));
}

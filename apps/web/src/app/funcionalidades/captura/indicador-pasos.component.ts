import { ChangeDetectionStrategy, Component, computed, input } from '@angular/core';

export const PASOS_REPORTE = ['Aviso', 'Captura', 'Revisión', 'Recibo'] as const;

/** Progreso del reporte en ≤ 4 pasos: lista ordenada con `aria-current="step"` y texto para lectores. */
@Component({
  selector: 'qx-indicador-pasos',
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    <nav aria-label="Progreso del reporte" data-testid="indicador-pasos" [attr.data-paso]="paso()">
      <ol>
        @for (etiqueta of pasos; track etiqueta; let i = $index) {
          <li [class.hecho]="i + 1 < paso()" [class.actual]="i + 1 === paso()" [attr.aria-current]="i + 1 === paso() ? 'step' : null">
            <span class="barra" aria-hidden="true"></span>
            <span class="etiqueta">{{ etiqueta }}</span>
          </li>
        }
      </ol>
      <p class="qx-visually-hidden">Paso {{ paso() }} de {{ pasos.length }}: {{ actual() }}</p>
    </nav>
  `,
  styles: `
    :host { display: block; margin-bottom: var(--qx-space-4); }
    ol { display: grid; grid-template-columns: repeat(4, 1fr); gap: var(--qx-space-2); margin: 0; padding: 0; list-style: none; }
    li { display: flex; flex-direction: column; gap: var(--qx-space-1); font-size: var(--qx-size-sm); color: var(--qx-text-muted); }
    .barra { height: 4px; border-radius: var(--qx-radius-pill); background: var(--qx-border-soft); overflow: hidden; position: relative; }
    .barra::after { content: ''; position: absolute; inset: 0; background: var(--qx-text-link); transform: scaleX(0); transform-origin: left; transition: transform 200ms ease-out; }
    .hecho .barra::after, .actual .barra::after { transform: scaleX(1); }
    .actual { color: var(--qx-text); font-weight: var(--qx-weight-bold); }
  `,
})
export class IndicadorPasosComponent {
  /** Paso actual, 1..4. */
  readonly paso = input(1);
  protected readonly pasos = PASOS_REPORTE;
  protected readonly actual = computed(() => PASOS_REPORTE[Math.min(Math.max(this.paso(), 1), 4) - 1]);
}

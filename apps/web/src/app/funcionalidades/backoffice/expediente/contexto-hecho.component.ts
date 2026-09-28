import { ChangeDetectionStrategy, Component, computed, input } from '@angular/core';

import { filasContexto, resumenFuentes } from './contexto.logica';
import type { ContextoHecho, Lectura } from './modelo';

/**
 * Contexto del hecho (T14): vía aproximada, barrio y comuna, hora local, tipo de día, luz y clima, con la procedencia
 * de los datos (fuentes reales frente a simuladas). Lo que falta dice «No disponible»; nada se rellena.
 */
@Component({
  selector: 'qx-contexto-hecho',
  changeDetection: ChangeDetectionStrategy.OnPush,
  host: { 'data-testid': 'contexto-hecho' },
  template: `
    @if (!lectura().disponible) {
      <p class="nota" data-testid="ctx-no-disponible">No pudimos consultar el contexto del hecho en este momento.</p>
    } @else if (!lectura().datos) {
      <p class="nota" data-testid="ctx-vacio">El análisis aún no calculó el contexto del hecho (vía, hora local, clima).</p>
    } @else {
      @if (lectura().datos?.origenDato === 'simulado') {
        <p class="simulado" data-testid="ctx-simulado">
          Parte del contexto proviene de fuentes de prueba{{ fuentes().simuladas.length ? ' (' + fuentes().simuladas.join(', ') + ')' : '' }}: no lo tomes como hecho confirmado.
        </p>
      }
      <dl>
        @for (f of filas(); track f.clave) {
          <div [attr.data-testid]="'ctx-' + f.clave" [attr.data-disponible]="f.disponible">
            <dt>{{ f.etiqueta }}</dt>
            <dd [class.falta]="!f.disponible">{{ f.valor }}</dd>
          </div>
        }
      </dl>
      <p class="nota" data-testid="ctx-fuentes">
        {{ fuentes().reales }} de {{ fuentes().total }} fuentes con datos reales{{ fuentes().simuladas.length ? '; simuladas: ' + fuentes().simuladas.join(', ') : '' }}.
      </p>
    }
  `,
  styles: `
    :host { display: block; font-size: var(--qx-size-sm); }
    dl { display: grid; grid-template-columns: repeat(auto-fit, minmax(12rem, 1fr)); gap: var(--qx-space-2) var(--qx-space-3); margin: 0; }
    dt { color: var(--qx-text-muted); font-size: var(--qx-size-xs); }
    dd { margin: 0; color: var(--qx-text); }
    dd.falta { color: var(--qx-text-muted); font-style: italic; }
    .nota { margin: var(--qx-space-2) 0 0; color: var(--qx-text-muted); font-size: var(--qx-size-xs); }
    .simulado { margin: 0 0 var(--qx-space-2); padding: 4px var(--qx-space-2); border-radius: var(--qx-radius-sm); background: var(--qx-warning-bg); color: var(--qx-warning); font-size: var(--qx-size-xs); font-weight: var(--qx-weight-bold); }
  `,
})
export class ContextoHechoComponent {
  readonly lectura = input.required<Lectura<ContextoHecho | null>>();

  protected readonly filas = computed(() => filasContexto(this.lectura().datos));
  protected readonly fuentes = computed(() => resumenFuentes(this.lectura().datos));
}

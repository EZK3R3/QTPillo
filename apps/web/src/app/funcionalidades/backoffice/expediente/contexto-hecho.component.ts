import { ChangeDetectionStrategy, Component, computed, input } from '@angular/core';

import { DatoIconoComponent } from '../../../compartido/ui/dato-icono.component';
import { qxCalendario, qxCiudad, qxClima, qxLuz, qxReloj, qxVia } from '../../../compartido/ui/iconos-expediente';
import { filasContexto, resumenFuentes, tieneRelato } from './contexto.logica';
import type { ContextoHecho, Lectura } from './modelo';

const ICONO: Readonly<Partial<Record<string, string>>> = { via: qxVia, barrio: qxCiudad, hora: qxReloj, dia: qxCalendario, sol: qxLuz, clima: qxClima };

/**
 * Contexto del hecho (T14): vía aproximada, barrio y comuna, hora local, tipo de día, luz y clima como datos con
 * ícono (el rótulo, obvio con el valor, queda en el nombre accesible y en el globo; DA-82), con la procedencia de los
 * datos (fuentes reales frente a simuladas). Lo que falta dice «No disponible»; nada se rellena.
 */
@Component({
  selector: 'qx-contexto-hecho',
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [DatoIconoComponent],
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
      <ul class="datos" aria-label="Contexto del hecho">
        @for (f of filas(); track f.clave) {
          <li [attr.data-testid]="'ctx-' + f.clave" [attr.data-disponible]="f.disponible" [class.falta]="!f.disponible">
            <qx-dato-icono [icono]="icono[f.clave] ?? iconoVia" [rotulo]="f.etiqueta" [valor]="f.valor" />
          </li>
        }
      </ul>
      <p class="nota" data-testid="ctx-fuentes">
        {{ fuentes().reales }} de {{ fuentes().total }} fuentes con datos reales{{ fuentes().simuladas.length ? '; simuladas: ' + fuentes().simuladas.join(', ') : '' }}.
      </p>

      <section class="relato" data-testid="relato-ciudadano" aria-labelledby="titulo-relato">
        <h3 id="titulo-relato">Relato del ciudadano — no verificado</h3>
        @if (tieneRelato(relato())) {
          <div class="relato-recuadro">
            <p class="relato-rotulo" data-testid="relato-rotulo">Lo que escribió quien reportó</p>
            <p class="relato-texto" data-testid="relato-texto">{{ lectura().datos?.relatoCiudadano }}</p>
          </div>
        } @else {
          <p class="relato-vacio" data-testid="relato-sin-dato">No hay relato disponible para este expediente.</p>
        }
        <p class="advertencia">El sistema no lo comprobó. No es evidencia ni resultado del análisis y no modifica propuestas, puntaje ni decisión.</p>
      </section>
    }
  `,
  styles: `
    :host { display: block; font-size: var(--qx-size-sm); }
    .datos { list-style: none; display: flex; flex-wrap: wrap; gap: var(--qx-space-1) var(--qx-space-3); margin: 0; padding: 0; }
    .falta { font-style: italic; }
    .nota { margin: var(--qx-space-2) 0 0; color: var(--qx-text-muted); font-size: var(--qx-size-xs); }
    .simulado { margin: 0 0 var(--qx-space-2); padding: 4px var(--qx-space-2); border-radius: var(--qx-radius-sm); background: var(--qx-warning-bg); color: var(--qx-warning); font-size: var(--qx-size-xs); font-weight: var(--qx-weight-bold); }
    .relato { margin-top: var(--qx-space-3); padding-top: var(--qx-space-2); border-top: 1px solid var(--qx-border-soft); }
    .relato h3 { margin: 0; font-size: var(--qx-size-sm); }
    /* Superficie neutra: distingue el relato sin usar semántica de éxito/evidencia. */
    .relato-recuadro { margin-top: var(--qx-space-2); padding: var(--qx-space-2) var(--qx-space-3); border: 1px solid var(--qx-border); border-radius: var(--qx-radius-sm); background: var(--qx-bg-subtle); }
    .relato-rotulo { margin: 0; color: var(--qx-text-muted); font-size: var(--qx-size-xs); }
    .relato-texto { margin: var(--qx-space-1) 0 0; color: var(--qx-text); font-size: var(--qx-size-sm); white-space: pre-line; overflow-wrap: anywhere; }
    .advertencia { margin: var(--qx-space-1) 0 0; color: var(--qx-text-muted); font-size: var(--qx-size-xs); }
    .relato-vacio { margin: var(--qx-space-2) 0 0; color: var(--qx-text-muted); font-style: italic; }
  `,
})
export class ContextoHechoComponent {
  readonly lectura = input.required<Lectura<ContextoHecho | null>>();

  protected readonly icono = ICONO;
  protected readonly iconoVia = qxVia;
  protected readonly filas = computed(() => filasContexto(this.lectura().datos));
  protected readonly fuentes = computed(() => resumenFuentes(this.lectura().datos));
  protected readonly relato = computed(() => this.lectura().datos?.relatoCiudadano ?? null);
  protected readonly tieneRelato = tieneRelato;
}

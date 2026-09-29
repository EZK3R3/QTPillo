import { ChangeDetectionStrategy, Component, computed, input, linkedSignal } from '@angular/core';

import { GraficaIntervalosComponent } from '../../../../compartido/graficas/intervalos.component';
import { MatrizCalorComponent } from '../../../../compartido/graficas/matriz-calor.component';
import { TablaDatosComponent } from '../../../../compartido/graficas/tabla-datos.component';
import { COLUMNAS_CANDIDATOS, filasCandidatos, filasIntervalosCandidatos, filasMarcadas, matrizCategorias, type Candidato } from './sombra.logica';

const DOMINIO_TASA = { min: 0, max: 1 } as const;
const SERIES_PR = ['Precisión', 'Recall'] as const;

/**
 * Candidatos de un detector en sombra con varios modelos (generada por IA o splicing): precisión y recall por candidato
 * con su IC 95 % de Wilson (`intervalos-candidatos-<clave>`), la tabla completa (`tabla-candidatos-<clave>`, con CSV) y,
 * para el candidato elegido (`selector-candidato-<clave>` si hay más de uno; empieza en el primero del bloque, nunca en
 * «el mejor»), la matriz categoría × resultado (`matriz-categorias-<clave>`) y la tasa marcada por categoría
 * (`intervalos-marcadas-<clave>`). `clave` es `ia` o `splicing`.
 */
@Component({
  selector: 'qx-sombra-candidatos',
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [GraficaIntervalosComponent, MatrizCalorComponent, TablaDatosComponent],
  template: `
    <div class="bloque">
      @if (simulado()) {
        <span class="simulado" data-testid="aviso-simulado">Simulado</span>
      }
      <qx-grafica-intervalos
        [caption]="'Precisión y recall por candidato, IC 95 % (Wilson)' + sufijo()"
        [filas]="intervalos()"
        [series]="series"
        [dominio]="dominio"
        columnaEtiqueta="Candidato"
        columnaValor="Precisión · Recall"
        [testid]="'intervalos-candidatos-' + clave()"
      />
      <p class="nota">Cada candidato con su intervalo: con muestras pequeñas los intervalos se solapan y no se elige «el mejor».</p>
      <qx-tabla-datos
        [caption]="'Candidatos: conteos, cobertura y latencias' + sufijo()"
        [columnas]="columnas"
        [filas]="tabla()"
        [testid]="'tabla-candidatos-' + clave()"
        [descargable]="true"
        [nombreArchivo]="'candidatos-' + clave()"
        [metadatosCsv]="metadatos()"
      />
    </div>
    @if (elegido(); as c) {
      <div class="bloque">
        @if (resultados().length > 1) {
          <label class="campo">
            <span>Candidato del desglose</span>
            <select (change)="elegir($event)" [attr.data-testid]="'selector-candidato-' + clave()">
              @for (r of resultados(); track r.candidato) {
                <option [value]="r.candidato" [selected]="r.candidato === c.candidato">{{ r.candidato }}</option>
              }
            </select>
          </label>
        }
        @if (simulado()) {
          <span class="simulado" data-testid="aviso-simulado">Simulado</span>
        }
        <qx-matriz-calor
          [caption]="'Resultados por categoría de ' + c.candidato + sufijo()"
          [filas]="matriz().filas"
          [columnas]="matriz().columnas"
          [valores]="matriz().valores"
          esquina="Categoría \\ Resultado"
          [testid]="'matriz-categorias-' + clave()"
        />
        <qx-grafica-intervalos
          [caption]="'Tasa marcada por categoría (VP + FP de las decididas) de ' + c.candidato + sufijo()"
          [filas]="marcadas()"
          [dominio]="dominio"
          columnaValor="Marcadas"
          [testid]="'intervalos-marcadas-' + clave()"
        />
      </div>
    }
  `,
  styles: `
    :host { display: flex; flex-direction: column; gap: var(--qx-space-4); }
    .bloque { display: flex; flex-direction: column; gap: var(--qx-space-2); }
    .nota { margin: 0; font-size: var(--qx-size-xs); color: var(--qx-text-muted); }
    .campo { display: flex; flex-direction: column; gap: 2px; max-width: 20rem; font-size: var(--qx-size-sm); font-weight: var(--qx-weight-bold); color: var(--qx-text); }
    select { min-height: var(--qx-tap-min); padding: 0 var(--qx-space-2); border: 1px solid var(--qx-border); border-radius: var(--qx-radius); background: var(--qx-bg); color: var(--qx-text); font: inherit; font-weight: var(--qx-weight-regular); }
    .simulado { align-self: flex-start; padding: 2px var(--qx-space-2); border-radius: var(--qx-radius-pill); background: var(--qx-warning-bg); color: var(--qx-warning); font-size: var(--qx-size-xs); font-weight: var(--qx-weight-bold); }
  `,
})
export class SombraCandidatosComponent {
  readonly resultados = input.required<readonly Candidato[]>();
  /** `ia` o `splicing`: sufijo de los `data-testid`. */
  readonly clave = input.required<string>();
  readonly simulado = input(false);
  readonly sufijo = input('');
  readonly metadatos = input<readonly string[]>([]);

  protected readonly columnas = COLUMNAS_CANDIDATOS;
  protected readonly series = SERIES_PR;
  protected readonly dominio = DOMINIO_TASA;

  /** Candidato del desglose: el primero del bloque hasta que la persona elija otro. */
  private readonly nombreElegido = linkedSignal(() => this.resultados()[0]?.candidato ?? '');
  protected readonly elegido = computed(() => this.resultados().find((r) => r.candidato === this.nombreElegido()) ?? this.resultados()[0] ?? null);
  protected readonly intervalos = computed(() => filasIntervalosCandidatos(this.resultados()));
  protected readonly tabla = computed(() => filasCandidatos(this.resultados()));
  protected readonly matriz = computed(() => matrizCategorias(this.elegido()!));
  protected readonly marcadas = computed(() => filasMarcadas(this.elegido()!));

  protected elegir(evento: Event): void {
    this.nombreElegido.set((evento.target as HTMLSelectElement).value);
  }
}

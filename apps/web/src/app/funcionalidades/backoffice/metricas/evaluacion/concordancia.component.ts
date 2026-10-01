import { ChangeDetectionStrategy, Component, computed, input } from '@angular/core';
import type { MetricasConcordanciaEvaluadorV1 } from '@contratos/generated/ts/metricas_concordancia_evaluador.v1';

import { AvisoComponent } from '../../../../compartido/ui/aviso.component';
import { EsqueletoComponent } from '../../../../compartido/ui/esqueleto.component';
import { textoFraccion } from '../estadistica.logica';
import { sufijoOrigen, type OrigenDato } from '../metricas.logica';
import { TablaMetricasComponent } from '../tabla-metricas.component';
import type { Fuente } from './mapa-evidencia.logica';
import { COLUMNAS_CONCORDANCIA, SESGO_CONCORDANCIA, presentarConcordancia } from './personal.logica';

/**
 * Concordancia del evaluador normativo con la decisión humana por versión del prompt (RE-04), dentro de Producción:
 * candidata principal igual al código confirmado y código confirmado entre las candidatas, cada una con IC de Wilson al
 * 95 % y «n pequeño». Sin la función en el entorno lo dice (`MET-NO-DISPONIBLE`) sin ocultar el resto de Producción.
 */
@Component({
  selector: 'qx-evaluacion-concordancia',
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [AvisoComponent, EsqueletoComponent, TablaMetricasComponent],
  host: { 'data-testid': 'met-concordancia', '[attr.data-origen]': 'origen()', '[class.recargando]': 'recargando()' },
  template: `
    <h3>Concordancia del evaluador normativo{{ sufijo() }}</h3>
    @switch (fuente().estado) {
      @case ('pendiente') {
        <qx-esqueleto [lineas]="3" alto="24px" />
      }
      @case ('error') {
        <qx-aviso tono="warning" testid="met-concordancia-error">No pudimos leer la concordancia por versión del prompt ({{ codigo() }}).</qx-aviso>
      }
      @default {
        @if (vista(); as v) {
          <p class="nota">{{ sesgo }}</p>
          <p class="nota" data-testid="met-concordancia-universo">{{ v.universo }} · cobertura {{ texto(v.cobertura) }}</p>
          @if (v.vacia) {
            <p class="nota" data-testid="met-concordancia-vacia">Ningún aprobado del periodo tiene evaluación normativa cerrada.</p>
          } @else {
            @if (v.nPequeno) {
              <p class="chip" data-testid="met-concordancia-n-pequeno">n pequeño</p>
            }
            <qx-tabla-metricas [caption]="'Concordancia por versión del prompt' + sufijo()" [columnas]="columnas" [filas]="v.filas" testid="met-concordancia-tabla" />
          }
        }
      }
    }
  `,
  styles: `
    :host { display: flex; flex-direction: column; gap: var(--qx-space-2); margin-top: var(--qx-space-4); }
    :host(.recargando) { opacity: 0.6; }
    h3 { margin: 0; font-size: var(--qx-size-body); }
    .nota { margin: 0; color: var(--qx-text-muted); font-size: var(--qx-size-sm); }
    .chip { align-self: flex-start; margin: 0; padding: 2px var(--qx-space-2); border: 1px solid var(--qx-border); border-radius: var(--qx-radius-pill); color: var(--qx-text); font-size: var(--qx-size-xs); font-weight: var(--qx-weight-bold); }
  `,
})
export class ConcordanciaComponent {
  readonly fuente = input.required<Fuente<MetricasConcordanciaEvaluadorV1>>();
  readonly origen = input.required<OrigenDato>();
  readonly recargando = input(false);

  protected readonly sesgo = SESGO_CONCORDANCIA;
  protected readonly columnas = COLUMNAS_CONCORDANCIA;
  protected readonly texto = textoFraccion;
  protected readonly sufijo = computed(() => sufijoOrigen(this.origen()));
  protected readonly vista = computed(() => {
    const f = this.fuente();
    return f.estado === 'listo' ? presentarConcordancia(f.datos) : null;
  });
  protected readonly codigo = computed(() => {
    const f = this.fuente();
    return f.estado === 'error' ? f.codigo : '';
  });
}

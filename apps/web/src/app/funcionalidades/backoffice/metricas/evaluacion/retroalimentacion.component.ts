import { ChangeDetectionStrategy, Component, computed, input } from '@angular/core';
import type { MetricasRetroalimentacionV1 } from '@contratos/generated/ts/metricas_retroalimentacion.v1';

import { TarjetaKpiComponent } from '../../../../compartido/graficas/tarjeta-kpi.component';
import { AvisoComponent } from '../../../../compartido/ui/aviso.component';
import { EsqueletoComponent } from '../../../../compartido/ui/esqueleto.component';
import { EstadoVacioComponent } from '../../../../compartido/ui/estado-vacio.component';
import { textoFraccion } from '../estadistica.logica';
import { sufijoOrigen, type OrigenDato } from '../metricas.logica';
import { TablaMetricasComponent } from '../tabla-metricas.component';
import type { Fuente } from './mapa-evidencia.logica';
import { COLUMNAS_ACUERDO, COLUMNAS_COBERTURA, COLUMNAS_PRECISION, SESGO_RETRO, presentarRetro } from './personal.logica';

/**
 * Subpestaña «Según el personal» (DA-89, RB-16): precisión de cada sugerencia del sistema según la retroalimentación
 * vigente del equipo, por dato y fuente, con IC de Wilson al 95 % y el chip «n pequeño» (n < 30); cobertura de la
 * retroalimentación entre los reportes revisados, auditoría de los descartes de la IA y acuerdo entre personas. Declara
 * el sesgo de verificación (`met-retro-sesgo`). Con `simulado`, sufijo en cada bloque.
 */
@Component({
  selector: 'qx-evaluacion-retroalimentacion',
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [AvisoComponent, EsqueletoComponent, EstadoVacioComponent, TablaMetricasComponent, TarjetaKpiComponent],
  host: { 'data-testid': 'met-retro', '[attr.data-origen]': 'origen()', '[class.recargando]': 'recargando()' },
  template: `
    @switch (fuente().estado) {
      @case ('pendiente') {
        <qx-esqueleto [lineas]="5" alto="28px" />
      }
      @case ('error') {
        <qx-aviso tono="danger" testid="met-retro-error">No pudimos leer la retroalimentación del equipo ({{ codigo() }}).</qx-aviso>
      }
      @default {
        <qx-aviso tono="warning" titulo="Sesgo de verificación" testid="met-retro-sesgo">{{ sesgo }}</qx-aviso>
        @if (vista(); as v) {
          <p class="nota" data-testid="met-retro-universo">{{ v.universo }}</p>
          @if (v.vacia) {
            <qx-estado-vacio titulo="Sin retroalimentación en el periodo" frase="Cuando el equipo confirme o corrija lo que propuso el sistema en el expediente, aquí se verá su precisión." data-testid="met-retro-vacia" />
          } @else {
            <div class="tarjetas" role="list" aria-label="Retroalimentación del periodo">
              <qx-tarjeta-kpi role="listitem" [etiqueta]="'Reportes revisados con retroalimentación' + sufijo()" [valor]="texto(v.cobertura)" [origen]="origen()" testid="met-retro-cobertura" />
              <qx-tarjeta-kpi
                role="listitem"
                [etiqueta]="'Descartes de la IA confirmados por el equipo' + sufijo()"
                [valor]="texto(v.descartes.confirmados)"
                [detalle]="v.descartes.reportes + ' descartados; con opinión: ' + texto(v.descartes.conRetro) + (v.descartes.noEvaluables ? ' · ' + v.descartes.noEvaluables + ' no evaluables' : '')"
                [origen]="origen()"
                testid="met-retro-descartes"
              />
            </div>
            @if (v.nPequeno) {
              <p class="chip" data-testid="met-retro-n-pequeno">n pequeño: alguna cifra tiene menos de 30 casos; léela como indicio.</p>
            }
            <qx-tabla-metricas [caption]="'Precisión según el personal por dato y fuente' + sufijo()" [columnas]="columnasPrecision" [filas]="v.filasPrecision" testid="met-retro-precision" />
            @if (v.filasAcuerdo.length) {
              <qx-tabla-metricas [caption]="'Acuerdo entre personas del equipo' + sufijo()" [columnas]="columnasAcuerdo" [filas]="v.filasAcuerdo" testid="met-retro-acuerdo" />
            }
            @if (v.filasCobertura.length) {
              <qx-tabla-metricas [caption]="'Cobertura por dato' + sufijo()" [columnas]="columnasCobertura" [filas]="v.filasCobertura" testid="met-retro-cobertura-campos" />
            }
          }
        }
      }
    }
  `,
  styles: `
    :host { display: flex; flex-direction: column; gap: var(--qx-space-3); }
    :host(.recargando) { opacity: 0.6; }
    .nota { margin: 0; color: var(--qx-text-muted); font-size: var(--qx-size-sm); }
    .tarjetas { display: grid; grid-template-columns: repeat(auto-fit, minmax(14rem, 1fr)); gap: var(--qx-space-3); }
    .chip { align-self: flex-start; margin: 0; padding: 2px var(--qx-space-2); border: 1px solid var(--qx-border); border-radius: var(--qx-radius-pill); color: var(--qx-text); font-size: var(--qx-size-xs); font-weight: var(--qx-weight-bold); }
  `,
})
export class RetroalimentacionMetricasComponent {
  readonly fuente = input.required<Fuente<MetricasRetroalimentacionV1>>();
  readonly origen = input.required<OrigenDato>();
  readonly recargando = input(false);

  protected readonly sesgo = SESGO_RETRO;
  protected readonly columnasPrecision = COLUMNAS_PRECISION;
  protected readonly columnasAcuerdo = COLUMNAS_ACUERDO;
  protected readonly columnasCobertura = COLUMNAS_COBERTURA;
  protected readonly texto = textoFraccion;
  protected readonly sufijo = computed(() => sufijoOrigen(this.origen()));
  protected readonly vista = computed(() => {
    const f = this.fuente();
    return f.estado === 'listo' ? presentarRetro(f.datos) : null;
  });
  protected readonly codigo = computed(() => {
    const f = this.fuente();
    return f.estado === 'error' ? f.codigo : '';
  });
}

import { ChangeDetectionStrategy, Component, computed, input } from '@angular/core';

import { GraficaIntervalosComponent } from '../../../../compartido/graficas/intervalos.component';
import { TablaDatosComponent } from '../../../../compartido/graficas/tabla-datos.component';
import { sufijoOrigen } from '../metricas.logica';
import { TablaMetricasComponent } from '../tabla-metricas.component';
import {
  COLUMNAS_AVISOS,
  COLUMNAS_REINCIDENCIA,
  COLUMNAS_TRAMOS,
  alcanceLectura,
  filasAvisos,
  filasReincidencia,
  filasTramos,
  intervalosTramos,
  nombreCsv,
  repartoCuentas,
  repartoNuevos,
  repartoRelato,
  textoA14,
  type MetricasImpacto,
} from './impacto.logica';

/**
 * Ciudadanía y placas de «Infracciones y ciudadanía» (IM-06, IM-07; DA-80): aprobación por tramo de actividad con su IC
 * de Wilson (`intervalos-tramos` y `tabla-tramos`), cuentas anónimas y registradas, personas nuevas y recurrentes,
 * relato y tipo declarado, versiones del aviso legal; reincidencia de placas por tramo, pares persona–placa repetidos
 * (A14) y alcance de la lectura. Todo en cantidades agregadas: ninguna persona, placa, identificador ni texto.
 */
@Component({
  selector: 'qx-impacto-ciudadania',
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [GraficaIntervalosComponent, TablaDatosComponent, TablaMetricasComponent],
  template: `
    <section class="bloque" aria-labelledby="im-titulo-ciudadania" [attr.data-origen]="datos().origen">
      <h3 id="im-titulo-ciudadania">Participación ciudadana{{ sufijo() }}</h3>
      @if (simulado()) {
        <p class="simulado" data-testid="aviso-simulado">Simulado: no es evidencia del reto</p>
      }
      <qx-grafica-intervalos
        [caption]="'¿Quién más reporta obtiene más aprobaciones? Aprobación por reportes de cada persona' + sufijo()"
        [filas]="intervalos()"
        formato="porcentaje"
        [dominio]="{ min: 0, max: 1 }"
        columnaEtiqueta="Reportes por persona"
        columnaValor="Aprobación entre decididos"
        testid="intervalos-tramos"
      />
      <qx-tabla-datos
        [caption]="'Personas y reportes por tramo de actividad' + sufijo()"
        [columnas]="columnasTramos"
        [filas]="filasTramos()"
        [descargable]="true"
        [nombreArchivo]="nombre('tramos')"
        [metadatosCsv]="metadatos()"
        testid="tabla-tramos"
      />
      <div class="rejilla">
        @for (g of grupos(); track g.testid) {
          <div class="grupo" [attr.data-testid]="g.testid">
            <dl>
              @for (p of g.partes; track p.etiqueta) {
                <div><dt>{{ p.etiqueta }}</dt><dd>{{ p.texto }}</dd></div>
              }
            </dl>
            <p class="nota">{{ g.nota }}</p>
          </div>
        }
      </div>
      @if (datos().ciudadania.avisos.length) {
        <qx-tabla-metricas [caption]="'Reportes por versión del aviso legal aceptado' + sufijo()" [columnas]="columnasAvisos" [filas]="filasAvisos()" testid="tabla-avisos" />
      }
    </section>

    <section class="bloque" aria-labelledby="im-titulo-placas" [attr.data-origen]="datos().origen">
      <h3 id="im-titulo-placas">Placas del vehículo objetivo{{ sufijo() }}</h3>
      @if (simulado()) {
        <p class="simulado" data-testid="aviso-simulado">Simulado: no es evidencia del reto</p>
      }
      <p class="nota" data-testid="im-placas-alcance">{{ alcance() }}</p>
      <qx-tabla-metricas [caption]="'Reincidencia: placas por número de reportes en el periodo' + sufijo()" [columnas]="columnasReincidencia" [filas]="filasReincidencia()" testid="tabla-reincidencia" />
      <p class="a14" data-testid="im-a14" [attr.data-pares]="datos().placas.pares_autor_placa_repetidos">{{ a14() }}</p>
      <p class="nota">Solo cantidades: esta vista nunca muestra placas, listas ni rankings de placas o de personas.</p>
    </section>
  `,
  styles: `
    :host { display: flex; flex-direction: column; gap: var(--qx-space-4); }
    .bloque { display: flex; flex-direction: column; gap: var(--qx-space-3); padding: var(--qx-space-3); border: 1px solid var(--qx-border-soft); border-radius: var(--qx-radius); }
    h3 { margin: 0; font-size: var(--qx-size-body); color: var(--qx-text); }
    .nota { margin: 0; font-size: var(--qx-size-xs); color: var(--qx-text-muted); max-width: 70ch; }
    .rejilla { display: grid; grid-template-columns: repeat(auto-fill, minmax(15rem, 1fr)); gap: var(--qx-space-3); }
    .grupo { display: flex; flex-direction: column; gap: var(--qx-space-2); padding: var(--qx-space-3); border-radius: var(--qx-radius); background: var(--qx-bg-subtle); }
    dl { display: flex; flex-direction: column; gap: var(--qx-space-1); margin: 0; }
    dl div { display: flex; justify-content: space-between; gap: var(--qx-space-2); font-size: var(--qx-size-sm); }
    dt { color: var(--qx-text-body); }
    dd { margin: 0; color: var(--qx-text); font-weight: var(--qx-weight-bold); font-variant-numeric: tabular-nums; }
    .a14 { margin: 0; padding: var(--qx-space-2) var(--qx-space-3); border-left: 3px solid var(--qx-border); color: var(--qx-text-body); font-size: var(--qx-size-sm); }
    .simulado { align-self: flex-start; margin: 0; padding: 2px var(--qx-space-2); border-radius: var(--qx-radius-pill); background: var(--qx-warning-bg); color: var(--qx-warning); font-size: var(--qx-size-xs); font-weight: var(--qx-weight-bold); }
  `,
})
export class ImpactoCiudadaniaComponent {
  readonly datos = input.required<MetricasImpacto>();
  /** Líneas de metadatos de los CSV (origen, periodo, ciudad y hora de cálculo). */
  readonly metadatos = input<readonly string[]>([]);

  protected readonly columnasTramos = COLUMNAS_TRAMOS;
  protected readonly columnasAvisos = COLUMNAS_AVISOS;
  protected readonly columnasReincidencia = COLUMNAS_REINCIDENCIA;

  protected readonly simulado = computed(() => this.datos().origen === 'simulado');
  protected readonly sufijo = computed(() => sufijoOrigen(this.datos().origen));
  protected readonly intervalos = computed(() => intervalosTramos(this.datos()));
  protected readonly filasTramos = computed(() => filasTramos(this.datos()));
  /** Repartos de la participación, cada uno con lo que significa su denominador. */
  protected readonly grupos = computed(() => [
    { testid: 'im-cuentas', partes: repartoCuentas(this.datos()), nota: 'Según el estado actual de la cuenta de cada persona.' },
    { testid: 'im-nuevos', partes: repartoNuevos(this.datos()), nota: 'Recurrente: con algún reporte antes del periodo, de cualquier origen y ciudad.' },
    { testid: 'im-relato', partes: repartoRelato(this.datos()), nota: 'Sobre los reportes del periodo; el relato baja con la retención.' },
  ]);
  protected readonly filasAvisos = computed(() => filasAvisos(this.datos()));
  protected readonly filasReincidencia = computed(() => filasReincidencia(this.datos()));
  protected readonly alcance = computed(() => alcanceLectura(this.datos()));
  protected readonly a14 = computed(() => textoA14(this.datos().placas.pares_autor_placa_repetidos));

  protected nombre(tabla: string): string {
    return nombreCsv(tabla, this.datos());
  }
}

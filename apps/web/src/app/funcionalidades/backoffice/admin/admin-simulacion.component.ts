import { ChangeDetectionStrategy, Component, computed } from '@angular/core';

import { AvisoComponent } from '../../../compartido/ui/aviso.component';
import { NOTA_VIGENCIA_PIPELINE, PASOS_PIPELINE } from './simulacion-pipeline.logica';
import { SeccionAdminComponent } from './seccion-admin.component';

/**
 * Simulación (E6.2): explicación visual general del pipeline de análisis en 7 fases, en lenguaje sencillo.
 * Es una vista presentacional y estática: no inyecta servicios, no consulta ni escribe la base y no
 * muestra el recorrido de un expediente. La reserva operativa y su simulador ya no forman parte de esta
 * ruta; el simulador CLI (`services/simulador`) sigue existiendo fuera de ella.
 */
@Component({
  selector: 'qx-admin-simulacion',
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [SeccionAdminComponent, AvisoComponent],
  template: `
    <qx-seccion-admin
      ruta="simulacion"
      titulo="Simulación"
      descripcion="Cómo funciona, en general, el análisis de un expediente: una explicación paso a paso, sin datos reales."
      frase="Explica las fases generales del análisis con sus comprobaciones."
      [cargando]="false"
      [vacio]="sinContenido()"
    >
      <div cabecera class="cabecera">
        <qx-aviso tono="info" titulo="Una explicación general, no un caso real" testid="aviso-pipeline-general">
          Esto muestra cómo funciona el pipeline en general, no el estado de un expediente ni un análisis en tiempo real.
        </qx-aviso>
        @if (sinContenido()) {
          <qx-aviso tono="danger" titulo="No pudimos mostrar la explicación" testid="aviso-pipeline-no-disponible">
            Informá el problema a administración. Podés seguir usando el resto del Backoffice con normalidad.
          </qx-aviso>
        }
      </div>

      <ol class="pipeline" data-testid="guia-pipeline" aria-label="Fases generales del análisis">
        @for (p of pasos(); track p.id) {
          <li [attr.data-testid]="'paso-pipeline-' + p.id">
            <h3>{{ $index + 1 }}. {{ p.titulo }}</h3>
            <p>{{ p.queHace }}</p>
            <p class="limite">{{ p.queNoHace }}</p>
            @if (p.comprobaciones.length) {
              <details>
                <summary>Qué se comprueba en esta fase</summary>
                <ul>
                  @for (c of p.comprobaciones; track c) {
                    <li>{{ c }}</li>
                  }
                </ul>
              </details>
            }
          </li>
        }
      </ol>
      <p class="nota">{{ notaVigencia() }}</p>
    </qx-seccion-admin>
  `,
  styles: `
    .cabecera { display: grid; gap: var(--qx-space-3); }
    .pipeline { list-style: none; margin: 0; padding: 0 0 0 var(--qx-space-4); border-left: 2px solid var(--qx-border-soft); display: grid; gap: var(--qx-space-4); }
    .pipeline li { position: relative; }
    .pipeline li::before {
      content: ''; position: absolute; left: calc(-1 * var(--qx-space-4) - 5px); top: 6px; width: 8px; height: 8px;
      border-radius: 50%; background: var(--qx-info-fill);
    }
    .pipeline h3 { margin: 0 0 var(--qx-space-1); font-size: var(--qx-size-h3); }
    .pipeline p { margin: 0; }
    .limite, .nota { color: var(--qx-text-muted); font-size: var(--qx-size-sm); }
    summary { cursor: pointer; color: var(--qx-text-link); font-size: var(--qx-size-sm); }
  `,
})
export class AdminSimulacionComponent {
  protected readonly pasos = computed(() => PASOS_PIPELINE);
  protected readonly sinContenido = computed(() => PASOS_PIPELINE.length === 0);
  protected readonly notaVigencia = computed(() => NOTA_VIGENCIA_PIPELINE);
}

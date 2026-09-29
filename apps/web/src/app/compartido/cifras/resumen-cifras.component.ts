import { ChangeDetectionStrategy, Component, computed, inject, input, signal } from '@angular/core';
import { RouterLink } from '@angular/router';
import type { EstadisticasPublicasV1 } from '@contratos/generated/ts/estadisticas_publicas.v1';

import { NOTA_REDONDEO, cifrasResumen, estadoCifras, formatearMomento } from './cifras.logica';
import { EstadisticasPublicasService } from './estadisticas-publicas.service';

type Estado = 'cargando' | 'lista' | 'suprimida' | 'no_disponible';

/**
 * «El piloto en cifras» (`qx-resumen-cifras`): tres conteos aproximados de `estadisticas_publicas()` —reportes recibidos,
 * decididos por una persona y expedientes íntegros «X de Y»— con la nota de que van redondeados a múltiplos de 5 y un
 * enlace final configurable (`ruta` y `etiqueta`; en la bandeja del backoffice, «Ver métricas» → `/backoffice/metricas`).
 * Lee las cifras al crearse: quien lo monta decide cuándo (la bandeja lo difiere con `@defer (on idle)`). Sin porcentajes
 * ni vocabulario del motor; una cifra que no se publica dice «Oculta por privacidad». Si aún no hay suficientes reportes
 * lo dice con una frase, y si no se pudieron leer, otra, sin códigos técnicos. En móvil las cifras van en filas.
 */
@Component({
  selector: 'qx-resumen-cifras',
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [RouterLink],
  template: `
    <section class="resumen" aria-labelledby="titulo-resumen-cifras" data-testid="resumen-cifras" [attr.data-estado]="estado()" [attr.aria-busy]="estado() === 'cargando'">
      <h2 id="titulo-resumen-cifras">El piloto en cifras</h2>
      @switch (estado()) {
        @case ('cargando') {
          <p class="nota">Cargando las cifras del piloto.</p>
        }
        @case ('lista') {
          <ul class="cifras">
            @for (c of cifras(); track c.testid) {
              <li [attr.data-testid]="c.testid" [attr.data-oculta]="c.oculta">
                <span class="valor" [class.oculta]="c.oculta">{{ c.valor }}</span>
                <span class="titulo">{{ c.titulo }}</span>
              </li>
            }
          </ul>
        }
      }
      <div class="pie">
        @switch (estado()) {
          @case ('lista') {
            <p class="nota" data-testid="resumen-cifras-generado">{{ notaRedondeo }} Actualizado el {{ generado() }}</p>
          }
          @case ('suprimida') {
            <p class="nota" data-testid="resumen-cifras-suprimidas">
              Aún no hay suficientes reportes para publicar cifras sin arriesgar la privacidad de nadie.
            </p>
          }
          @case ('no_disponible') {
            <p class="nota" data-testid="resumen-cifras-no-disponible">Las cifras del piloto no están disponibles en este momento.</p>
          }
        }
        <a [routerLink]="ruta()" class="ver" data-testid="lnk-resumen-cifras">{{ etiqueta() }}</a>
      </div>
    </section>
  `,
  styles: `
    :host { display: block; }
    .resumen { display: flex; flex-direction: column; gap: var(--qx-space-2); padding: var(--qx-space-3); border: 1px solid var(--qx-border-soft); border-radius: var(--qx-radius); background: var(--qx-bg); }
    h2, p { margin: 0; }
    h2 { font-size: var(--qx-size-h3); line-height: var(--qx-lh-h3); }
    .cifras { display: grid; grid-template-columns: repeat(auto-fit, minmax(min(100%, 9rem), 1fr)); gap: var(--qx-space-2); margin: 0; padding: 0; list-style: none; }
    .cifras li { display: flex; flex-direction: column; gap: 2px; padding: var(--qx-space-2) var(--qx-space-3); border-radius: var(--qx-radius); background: var(--qx-bg-subtle); }
    .valor { font-size: var(--qx-size-h3); line-height: var(--qx-lh-h3); font-weight: var(--qx-weight-bold); color: var(--qx-text); font-variant-numeric: tabular-nums; }
    .valor.oculta { font-size: var(--qx-size-body); line-height: var(--qx-lh-body); }
    .titulo { font-size: var(--qx-size-sm); color: var(--qx-text-body); }
    .pie { display: flex; flex-wrap: wrap; align-items: center; justify-content: space-between; column-gap: var(--qx-space-3); }
    .nota { flex: 1 1 16rem; font-size: var(--qx-size-sm); color: var(--qx-text-muted); }
    .ver { display: inline-flex; align-items: center; min-block-size: var(--qx-tap-min); font-weight: var(--qx-weight-bold); }
    @media (max-width: 767.98px) {
      .cifras { grid-template-columns: minmax(0, 1fr); gap: var(--qx-space-1); }
      .cifras li { flex-direction: row; flex-wrap: wrap; align-items: baseline; column-gap: var(--qx-space-2); padding: var(--qx-space-1) var(--qx-space-2); }
      .valor, .valor.oculta { font-size: var(--qx-size-body); line-height: var(--qx-lh-body); }
      .nota { font-size: var(--qx-size-xs); }
    }
  `,
})
export class ResumenCifrasComponent {
  private readonly servicio = inject(EstadisticasPublicasService);

  /** Destino del enlace final (en el backoffice, `/backoffice/metricas`). */
  readonly ruta = input.required<string>();
  /** Texto del enlace final (en el backoffice, «Ver métricas»). */
  readonly etiqueta = input.required<string>();

  protected readonly notaRedondeo = NOTA_REDONDEO;
  private readonly datos = signal<EstadisticasPublicasV1 | null>(null);
  protected readonly estado = signal<Estado>('cargando');
  protected readonly cifras = computed(() => (this.datos() ? cifrasResumen(this.datos() as EstadisticasPublicasV1) : []));
  /** Fecha de cálculo que cierra la frase: «… 5:07 a. m.» ya termina en punto; «—», no. */
  protected readonly generado = computed(() => {
    const momento = formatearMomento(this.datos()?.generado_en);
    return momento.endsWith('.') ? momento : `${momento}.`;
  });

  constructor() {
    void this.cargar();
  }

  private async cargar(): Promise<void> {
    try {
      const datos = await this.servicio.cargar();
      this.datos.set(datos);
      const estado = estadoCifras(datos);
      this.estado.set(estado === 'sin_datos' ? 'no_disponible' : estado);
    } catch {
      this.estado.set('no_disponible');
    }
  }
}

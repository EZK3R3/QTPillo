import { ChangeDetectionStrategy, Component, computed, inject, signal } from '@angular/core';
import { RouterLink } from '@angular/router';
import type { EstadisticasPublicasV1 } from '@contratos/generated/ts/estadisticas_publicas.v1';

import { NOTA_REDONDEO, cifrasPortada, estadoCifras, formatearMomento } from './cifras.logica';
import { EstadisticasPublicasService } from './estadisticas-publicas.service';

type Estado = 'cargando' | 'lista' | 'suprimida' | 'no_disponible';

/**
 * Contenido del resumen de cifras de la portada (`qx-cifras-portada` lo crea cuando entra en pantalla): tres conteos
 * aproximados —reportes recibidos, decididos por una persona y expedientes íntegros «X de Y»— con la nota de que van
 * redondeados a múltiplos de 5, y «Ver cifras» hacia `/transparencia`. Sin porcentajes ni vocabulario del motor; una
 * cifra que no se publica dice «Oculta por privacidad». Si aún no hay suficientes reportes lo dice con una frase; si no
 * se pudieron leer, deja solo el enlace (la portada no muestra errores técnicos).
 */
@Component({
  selector: 'qx-resumen-cifras',
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [RouterLink],
  template: `
    <section class="resumen" aria-labelledby="titulo-cifras-portada" data-testid="cifras-portada" [attr.data-estado]="estado()">
      <h2 id="titulo-cifras-portada">El piloto en cifras</h2>
      @switch (estado()) {
        @case ('cargando') {
          <p class="nota" aria-busy="true">Cargando las cifras del piloto.</p>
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
          <p class="nota" data-testid="portada-cifras-generado">{{ notaRedondeo }} Actualizado el {{ generado() }}.</p>
        }
        @case ('suprimida') {
          <p class="nota" data-testid="portada-cifras-suprimidas">
            Aún no hay suficientes reportes para publicar cifras sin arriesgar la privacidad de nadie.
          </p>
        }
      }
      <a routerLink="/transparencia" class="ver" data-testid="lnk-ver-cifras">Ver cifras</a>
    </section>
  `,
  styles: `
    :host { display: block; }
    .resumen { display: flex; flex-direction: column; gap: var(--qx-space-3); }
    h2, p { margin: 0; }
    .cifras { display: grid; grid-template-columns: repeat(auto-fit, minmax(min(100%, 9rem), 1fr)); gap: var(--qx-space-3); margin: 0; padding: 0; list-style: none; }
    .cifras li { display: flex; flex-direction: column; gap: var(--qx-space-1); padding: var(--qx-space-3); border-radius: var(--qx-radius); background: var(--qx-bg-subtle); }
    .valor { font-size: var(--qx-size-h2); line-height: var(--qx-lh-h2); font-weight: var(--qx-weight-bold); color: var(--qx-text); font-variant-numeric: tabular-nums; }
    .valor.oculta { font-size: var(--qx-size-body); line-height: var(--qx-lh-body); }
    .titulo { color: var(--qx-text-body); }
    .nota { font-size: var(--qx-size-sm); color: var(--qx-text-muted); }
    .ver { display: inline-flex; align-items: center; align-self: flex-start; min-block-size: var(--qx-tap-min); font-weight: var(--qx-weight-bold); }
  `,
})
export class ResumenCifrasComponent {
  private readonly servicio = inject(EstadisticasPublicasService);

  protected readonly notaRedondeo = NOTA_REDONDEO;
  private readonly datos = signal<EstadisticasPublicasV1 | null>(null);
  protected readonly estado = signal<Estado>('cargando');
  protected readonly cifras = computed(() => (this.datos() ? cifrasPortada(this.datos() as EstadisticasPublicasV1) : []));
  protected readonly generado = computed(() => formatearMomento(this.datos()?.generado_en));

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

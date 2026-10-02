import { NgTemplateOutlet } from '@angular/common';
import { ChangeDetectionStrategy, Component, input, output } from '@angular/core';

import { AvisoComponent } from '../../../../compartido/ui/aviso.component';
import { EsqueletoComponent } from '../../../../compartido/ui/esqueleto.component';
import type { ErrorHumano } from '../../decision.logica';
import type { LecturaEstrategica, TarjetaEstrategica } from './estrategia-territorial.logica';
import { InsigniaOrigenComponent } from './insignia-origen.component';
import type { OrigenTerritorial } from './mapa-territorial.logica';

/**
 * «Lectura estratégica» del alcance visible (DA-97): tarjetas en una rejilla `auto-fit` con título, cifra principal, por
 * qué importa y, cuando aplica, un top corto. Los territorios del top son botones sincronizados con el mapa como el
 * ranking: pasar el puntero o el foco enfatiza la región, pulsar la selecciona (`aria-pressed`). Las horas van en barras
 * HTML con una tabla para el lector de pantalla. Las tarjetas del resumen muestran su carga o su error (con su código)
 * en su sitio, sin afectar a las del agregado.
 */
@Component({
  selector: 'qx-estrategia-territorial',
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [NgTemplateOutlet, AvisoComponent, EsqueletoComponent, InsigniaOrigenComponent],
  template: `
    <section class="estrategia" aria-labelledby="titulo-estrategia" data-testid="lectura-estrategica">
      <header class="cabecera">
        <h2 id="titulo-estrategia">Lectura estratégica</h2>
        <p class="intro">Qué cambia, dónde se concentra y dónde conviene actuar en {{ alcance() }}. Pulsa un territorio de una lista para verlo en el mapa.</p>
        <qx-insignia-origen [origenes]="origenes()" lugar="estrategia" />
      </header>
      <ul class="tarjetas">
        @for (t of lectura().tarjetas; track t.id) {
          <li class="tarjeta" [attr.data-testid]="'tarjeta-' + t.id" [attr.data-fuente]="t.fuente">
            <h3 [id]="'titulo-tarjeta-' + t.id">{{ t.titulo }}</h3>
            @if (t.fuente === 'resumen' && errorResumen(); as e) {
              <qx-aviso tono="warning" [testid]="'error-tarjeta-' + t.id">{{ e.mensaje }} <span class="codigo">({{ e.codigo }})</span></qx-aviso>
            } @else if (pendiente(t)) {
              <div [attr.data-testid]="'cargando-tarjeta-' + t.id"><qx-esqueleto [lineas]="3" alto="18px" /></div>
            } @else if (t.cifra === null) {
              <p class="vacio" [attr.data-testid]="'vacio-' + t.id">{{ t.vacio }}</p>
              <p class="por-que"><span class="rotulo">Por qué importa:</span> {{ t.porQue }}</p>
            } @else {
              <p class="cifra">
                <span class="valor" [attr.data-testid]="'cifra-' + t.id">{{ t.cifra }}</span>
                @if (t.cifraDetalle) {
                  <span class="detalle-cifra">{{ t.cifraDetalle }}</span>
                }
              </p>

              @if (t.horas; as horas) {
                <div class="horas" aria-hidden="true">
                  @for (h of horas; track h.hora) {
                    <span class="barra-hora" [class.pico]="h.pico" [style.height.%]="h.n > 0 ? 8 + h.proporcion * 92 : 2"></span>
                  }
                </div>
                <div class="eje" aria-hidden="true"><span>0 h</span><span>6 h</span><span>12 h</span><span>18 h</span><span>23 h</span></div>
                <table class="oculto-visual" [attr.data-testid]="'tabla-horas-' + t.id">
                  <caption>Reportes por hora de recepción (Bogotá)</caption>
                  <thead>
                    <tr><th scope="col">Hora</th><th scope="col">Reportes</th></tr>
                  </thead>
                  <tbody>
                    @for (h of horas; track h.hora) {
                      <tr><th scope="row">{{ h.etiqueta }}</th><td>{{ h.n }}</td></tr>
                    }
                  </tbody>
                </table>
              }

              @if (t.datos.length) {
                <dl class="datos">
                  @for (d of t.datos; track d.etiqueta) {
                    <div>
                      <dt>{{ d.etiqueta }}</dt>
                      <dd class="dato-valor">{{ d.valor }}</dd>
                      @if (d.detalle) {
                        <dd class="dato-detalle">{{ d.detalle }}</dd>
                      }
                    </div>
                  }
                </dl>
              }

              @for (g of t.grupos; track $index) {
                <div class="grupo">
                  @if (g.titulo) {
                    <h4>{{ g.titulo }}</h4>
                  }
                  @if (g.items.length) {
                    <ol class="top" [attr.aria-labelledby]="g.titulo ? null : 'titulo-tarjeta-' + t.id" [attr.aria-label]="g.titulo">
                      @for (item of g.items; track item.clave) {
                        <li>
                          @if (item.territorio) {
                            <button
                              type="button"
                              class="fila"
                              [class.sobre]="sobre() === item.clave"
                              [attr.aria-pressed]="seleccionado() === item.clave"
                              (click)="elegir.emit(item.clave)"
                              (mouseenter)="enfasis.emit(item.clave)"
                              (mouseleave)="enfasis.emit(null)"
                              (focus)="enfasis.emit(item.clave)"
                              (blur)="enfasis.emit(null)"
                              [attr.data-testid]="'tarjeta-' + t.id + '-' + item.clave"
                            >
                              <ng-container *ngTemplateOutlet="contenido; context: { $implicit: item }" />
                            </button>
                          } @else {
                            <div class="fila estatica" [attr.data-testid]="'tarjeta-' + t.id + '-' + item.clave">
                              <ng-container *ngTemplateOutlet="contenido; context: { $implicit: item }" />
                            </div>
                          }
                        </li>
                      }
                    </ol>
                    @if (g.resto) {
                      <p class="resto">{{ g.resto }}</p>
                    }
                  } @else if (g.vacio) {
                    <p class="vacio">{{ g.vacio }}</p>
                  }
                </div>
              }

              <p class="por-que"><span class="rotulo">Por qué importa:</span> {{ t.porQue }}</p>
              @if (t.nota) {
                <p class="nota">{{ t.nota }}</p>
              }
            }
          </li>
        }
      </ul>

      <ng-template #contenido let-item>
        <span class="nombre">
          {{ item.etiqueta }}
          @if (item.insignia) {
            <span class="insignia">{{ item.insignia }}</span>
          }
        </span>
        <span class="valor-item">{{ item.valor }}</span>
        @if (item.detalle) {
          <span class="detalle-item">{{ item.detalle }}</span>
        }
        @if (item.barra !== null) {
          <span class="pista" aria-hidden="true"><span class="barra" [style.width.%]="item.barra * 100"></span></span>
        }
      </ng-template>
    </section>
  `,
  styles: `
    :host { display: block; }
    .estrategia { display: grid; gap: var(--qx-space-3); }
    .cabecera { display: grid; gap: var(--qx-space-1); }
    h2 { margin: 0; font-size: var(--qx-size-h3); line-height: var(--qx-lh-h3); color: var(--qx-text); }
    .intro { margin: 0; max-width: 80ch; font-size: var(--qx-size-sm); }
    .tarjetas { display: grid; grid-template-columns: repeat(auto-fit, minmax(min(100%, 18rem), 1fr)); gap: var(--qx-space-3); margin: 0; padding: 0; list-style: none; }
    .tarjeta {
      display: flex; flex-direction: column; gap: var(--qx-space-2); min-width: 0; padding: var(--qx-space-3);
      border: 1px solid var(--qx-border-soft); border-radius: var(--qx-radius-lg); background: var(--qx-bg);
    }
    h3 { margin: 0; font: var(--qx-weight-bold) var(--qx-size-sm) / var(--qx-lh-sm) var(--qx-font); color: var(--qx-text-muted); }
    h4 { margin: 0 0 var(--qx-space-1); font: var(--qx-weight-bold) var(--qx-size-xs) / var(--qx-lh-xs) var(--qx-font); color: var(--qx-text-muted); }
    .cifra { display: flex; flex-direction: column; gap: 2px; margin: 0; }
    .valor { font: var(--qx-weight-bold) var(--qx-size-h3) / var(--qx-lh-h3) var(--qx-font); color: var(--qx-text); overflow-wrap: anywhere; }
    .detalle-cifra, .detalle-item, .dato-detalle, .nota, .resto, dt { font-size: var(--qx-size-xs); line-height: var(--qx-lh-xs); color: var(--qx-text-muted); }
    .codigo { font-family: var(--qx-font-mono); font-size: var(--qx-size-xs); }
    .vacio { margin: 0; font-size: var(--qx-size-sm); color: var(--qx-text-body); }
    .por-que { margin: auto 0 0; padding-top: var(--qx-space-2); border-top: 1px solid var(--qx-border-soft); font-size: var(--qx-size-xs); line-height: var(--qx-lh-xs); color: var(--qx-text-body); }
    .rotulo { font-weight: var(--qx-weight-bold); color: var(--qx-text); }
    .nota, .resto, dd { margin: 0; }
    .grupo { display: grid; gap: 2px; }
    .top { display: grid; gap: 2px; margin: 0; padding: 0; list-style: none; }
    .fila {
      display: grid; grid-template-columns: minmax(0, 1fr) auto; align-items: center; column-gap: var(--qx-space-2); row-gap: 2px;
      width: 100%; min-height: var(--qx-tap-min); padding: var(--qx-space-1) var(--qx-space-2); border: 1px solid transparent; border-radius: var(--qx-radius-sm);
      background: transparent; color: var(--qx-text-body); font: var(--qx-weight-regular) var(--qx-size-sm) / var(--qx-lh-sm) var(--qx-font); text-align: left;
    }
    button.fila { cursor: pointer; }
    button.fila:hover, button.fila.sobre { background: var(--qx-bg-subtle); border-color: var(--qx-border-soft); }
    button.fila[aria-pressed='true'] { border-color: var(--qx-text-link); box-shadow: inset 3px 0 0 var(--qx-text-link); background: var(--qx-bg-subtle); }
    .nombre { min-width: 0; overflow-wrap: anywhere; color: var(--qx-text); }
    .valor-item { font-weight: var(--qx-weight-bold); color: var(--qx-text); font-variant-numeric: tabular-nums; white-space: nowrap; }
    .detalle-item, .pista { grid-column: 1 / -1; }
    .insignia {
      display: inline-block; margin-left: var(--qx-space-1); padding: 0 6px; border: 1px solid var(--qx-border); border-radius: var(--qx-radius-pill);
      background: var(--qx-bg-subtle); color: var(--qx-text); font: var(--qx-weight-bold) var(--qx-size-xs) / 18px var(--qx-font); vertical-align: middle;
    }
    .pista { height: 4px; border-radius: 2px; background: var(--qx-bg-sunken); overflow: hidden; }
    .barra { display: block; height: 100%; border-radius: 2px; background: var(--qx-mapa-sec-4); }
    .resto { padding-left: var(--qx-space-2); }
    .horas { display: flex; align-items: flex-end; gap: 2px; height: 56px; padding: 0 2px; border-bottom: 1px solid var(--qx-border); }
    .barra-hora { flex: 1 1 0; min-width: 0; border-radius: 2px 2px 0 0; background: var(--qx-mapa-sec-3); }
    .barra-hora.pico { background: var(--qx-mapa-sec-6); }
    .eje { display: flex; justify-content: space-between; font-size: var(--qx-size-xs); color: var(--qx-text-muted); }
    .datos { display: grid; grid-template-columns: repeat(auto-fit, minmax(8.5rem, 1fr)); gap: var(--qx-space-2); margin: 0; }
    .datos div { display: flex; flex-direction: column; gap: 2px; min-width: 0; }
    .dato-valor { font-weight: var(--qx-weight-bold); color: var(--qx-text); overflow-wrap: anywhere; }
    .oculto-visual { position: absolute; width: 1px; height: 1px; margin: -1px; overflow: hidden; clip: rect(0 0 0 0); white-space: nowrap; }
  `,
})
export class EstrategiaTerritorialComponent {
  readonly lectura = input.required<LecturaEstrategica>();
  readonly origenes = input.required<readonly OrigenTerritorial[]>();
  /** «las comunas y corregimientos de Medellín». */
  readonly alcance = input.required<string>();
  /** Error del resumen del alcance: solo las tarjetas que dependen de él lo muestran. */
  readonly errorResumen = input<ErrorHumano | null>(null);
  readonly seleccionado = input<string | null>(null);
  /** Territorio enfatizado desde el mapa. */
  readonly sobre = input<string | null>(null);
  readonly elegir = output<string>();
  readonly enfasis = output<string | null>();

  protected pendiente(t: TarjetaEstrategica): boolean {
    return this.lectura().pendientes.includes(t.id);
  }
}

import { DOCUMENT } from '@angular/common';
import { ChangeDetectionStrategy, Component, afterRenderEffect, computed, inject, input, signal } from '@angular/core';
import type { EChartsCoreOption, EChartsInitOpts } from 'echarts/core';
import { NgxEchartsDirective } from 'ngx-echarts';

import { PreferenciasAccesibilidadService } from '../accesibilidad/preferencias-accesibilidad.service';
import { TemaService } from '../tema/tema.service';
import { combinarOpciones, describirAria, leerPaletaGraficas, opcionesBase, type PaletaGraficas } from './tema-graficas';

const SIN_ESTILO = { getPropertyValue: () => '' };

/**
 * Envoltorio único de ECharts (`ngx-echarts`, renderizador SVG). Añade a las opciones de cada gráfica la
 * paleta de tokens `--qx-*`, la tipografía de marca y `aria.decal`; relee la paleta cuando `TemaService`
 * cambia el tema. El `<div>` del gráfico es `role="img"` con `resumen` como etiqueta: ECharts también
 * escribe `aria-label` en ese contenedor, así que el resumen se le entrega como `aria.label.description`
 * (`describirAria`) y nunca queda su descripción automática en inglés. La lectura detallada va en un
 * `qx-tabla-datos` proyectado dentro de la figura. Solo se usa en rutas que traen `proveedoresGraficas()`;
 * si no, `ngx-echarts` no tiene ECharts.
 */
@Component({
  selector: 'qx-grafica',
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [NgxEchartsDirective],
  template: `
    <figure class="grafica" [attr.data-testid]="testid()">
      @if (titulo()) {
        <figcaption class="titulo">{{ titulo() }}</figcaption>
      }
      <div
        class="lienzo"
        echarts
        [options]="opcionesFinales()"
        [initOpts]="initOpts"
        [autoResize]="true"
        [style.height.px]="alto()"
        role="img"
        [attr.aria-label]="resumen()"
      ></div>
      <ng-content />
    </figure>
  `,
  styles: `
    :host { display: block; }
    .grafica { margin: 0; }
    .titulo { margin: 0 0 var(--qx-space-2); font: var(--qx-weight-bold) var(--qx-size-body) / var(--qx-lh-body) var(--qx-font); color: var(--qx-text); }
    .lienzo { width: 100%; }
  `,
})
export class GraficaComponent {
  /** Series, ejes y demás; la base (paleta, aria, animación) se combina por debajo. */
  readonly opciones = input.required<EChartsCoreOption>();
  readonly titulo = input('');
  /** Resumen en texto de lo que muestra la gráfica (`aria-label` del `role="img"`, también para ECharts). */
  readonly resumen = input.required<string>();
  readonly alto = input(280);
  readonly testid = input('grafica');

  protected readonly initOpts: EChartsInitOpts = { renderer: 'svg' };

  private readonly tema = inject(TemaService);
  private readonly ajustes = inject(PreferenciasAccesibilidadService);
  private readonly documento = inject(DOCUMENT);
  private readonly paleta = signal<PaletaGraficas>(this.leerPaleta());

  // Sin animación si la persona pide movimiento reducido en su dispositivo o en los ajustes de accesibilidad.
  protected readonly opcionesFinales = computed(() =>
    describirAria(combinarOpciones(opcionesBase(this.paleta(), this.ajustes.movimientoReducido()), this.opciones()), this.resumen()),
  );

  constructor() {
    // Tras pintar con el tema o los ajustes nuevos (el alto contraste cambia los tokens), se releen los de <html>.
    afterRenderEffect(() => {
      this.tema.efectivo();
      this.ajustes.preferencias();
      this.paleta.set(this.leerPaleta());
    });
  }

  private leerPaleta(): PaletaGraficas {
    const ventana = this.documento.defaultView;
    const estilo = ventana?.getComputedStyle?.(this.documento.documentElement) ?? SIN_ESTILO;
    return leerPaletaGraficas(estilo);
  }
}

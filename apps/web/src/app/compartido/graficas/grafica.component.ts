import { DOCUMENT } from '@angular/common';
import { ChangeDetectionStrategy, Component, afterRenderEffect, computed, inject, input, output, signal } from '@angular/core';
import type { ECharts, EChartsCoreOption, EChartsInitOpts } from 'echarts/core';
import { NgxEchartsDirective } from 'ngx-echarts';

import { PreferenciasAccesibilidadService } from '../accesibilidad/preferencias-accesibilidad.service';
import { TemaService } from '../tema/tema.service';
import { combinarOpciones, describirAria, estiloEjes, leerPaletaGraficas, opcionesBase, type PaletaGraficas } from './tema-graficas';

const SIN_ESTILO = { getPropertyValue: () => '' };

/** Lo que `qx-grafica` entrega de un evento de ECharts sobre una marca: nunca el objeto crudo. */
export interface EventoGrafica {
  /** `name` de la marca (en un mapa, el `nameProperty` de la región); vacío si ECharts no trae uno. */
  readonly nombre: string;
  /** Índice del dato en su serie; -1 si el evento no es de un dato. */
  readonly indiceDato: number;
  readonly indiceSerie: number;
}

/** Parámetros de un evento de ECharts → `EventoGrafica` (solo nombre e índices, con valores seguros si faltan). */
export function aEventoGrafica(parametros: unknown): EventoGrafica {
  const p = (typeof parametros === 'object' && parametros !== null ? parametros : {}) as { name?: unknown; dataIndex?: unknown; seriesIndex?: unknown };
  return {
    nombre: typeof p.name === 'string' ? p.name : '',
    indiceDato: typeof p.dataIndex === 'number' ? p.dataIndex : -1,
    indiceSerie: typeof p.seriesIndex === 'number' ? p.seriesIndex : -1,
  };
}

/**
 * Envoltorio único de ECharts (`ngx-echarts`, renderizador SVG). Añade a las opciones de cada gráfica la
 * paleta de tokens `--qx-*`, la tipografía de marca, `aria.decal`, el tooltip del tema, el estilo de los ejes que
 * declare y la leyenda solo con dos series o más (`combinarOpciones`); relee la paleta cuando `TemaService`
 * cambia el tema. El `<div>` del gráfico es `role="img"` con `resumen` como etiqueta: ECharts también
 * escribe `aria-label` en ese contenedor, así que el resumen se le entrega como `aria.label.description`
 * (`describirAria`) y nunca queda su descripción automática en inglés. La lectura detallada va en un
 * `qx-tabla-datos` proyectado dentro de la figura. Solo se usa en rutas que traen `proveedoresGraficas()`;
 * si no, `ngx-echarts` no tiene ECharts.
 *
 * Interacción (la usa el mapa territorial): `eventoClic`, `eventoDobleClic`, `eventoSobre` y `eventoFuera` entregan
 * `EventoGrafica`; `resaltado` es el `name` de la marca seleccionada y `enfasis` el de la enfatizada; se aplican con
 * `dispatchAction` (select / unselect, highlight / downplay), sin tocar las opciones: así elegir un territorio no reinicia el zoom ni el arrastre. Cada cambio de
 * opciones llega a ECharts sin combinar (ngx-echarts usa `notMerge`) y borra la selección, por eso se vuelve a aplicar
 * después de pintar. `restablecerVista()` reaplica las opciones sin combinar: vuelve al encuadre inicial.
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
        (chartInit)="alIniciar($event)"
        (chartClick)="alHacerClic($event)"
        (chartDblClick)="eventoDobleClic.emit(aEvento($event))"
        (chartMouseOver)="eventoSobre.emit(aEvento($event))"
        (chartMouseOut)="eventoFuera.emit(aEvento($event))"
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
  /** `name` de la marca seleccionada (una serie con `selectedMode`); `null` = ninguna. */
  readonly resaltado = input<string | null>(null);
  /** `name` de la marca enfatizada como al pasar el puntero (p. ej. desde una lista sincronizada); `null` = ninguna. */
  readonly enfasis = input<string | null>(null);

  readonly eventoClic = output<EventoGrafica>();
  readonly eventoDobleClic = output<EventoGrafica>();
  readonly eventoSobre = output<EventoGrafica>();
  readonly eventoFuera = output<EventoGrafica>();

  protected readonly initOpts: EChartsInitOpts = { renderer: 'svg' };
  protected readonly aEvento = aEventoGrafica;

  private readonly tema = inject(TemaService);
  private readonly ajustes = inject(PreferenciasAccesibilidadService);
  private readonly documento = inject(DOCUMENT);
  private readonly paleta = signal<PaletaGraficas>(this.leerPaleta());
  private readonly instancia = signal<ECharts | null>(null);
  /** Lo que ECharts tiene seleccionado ahora (su propio clic lo alterna; `setOption` sin combinar lo borra). */
  private seleccionEnGrafica: string | null = null;
  private ultimasOpciones: EChartsCoreOption | null = null;
  private enfasisEnGrafica: string | null = null;
  private opcionesDelEnfasis: EChartsCoreOption | null = null;

  // Sin animación si la persona pide movimiento reducido en su dispositivo o en los ajustes de accesibilidad.
  protected readonly opcionesFinales = computed(() => {
    const paleta = this.paleta();
    const base = opcionesBase(paleta, this.ajustes.movimientoReducido());
    return describirAria(combinarOpciones(base, this.opciones(), estiloEjes(paleta)), this.resumen());
  });

  constructor() {
    // Tras pintar con el tema o los ajustes nuevos (el alto contraste cambia los tokens), se releen los de <html>.
    afterRenderEffect(() => {
      this.tema.efectivo();
      this.ajustes.preferencias();
      this.paleta.set(this.leerPaleta());
    });
    // Tras cada pintado con opciones nuevas o un `resaltado` distinto, ECharts muestra lo que dice `resaltado`.
    afterRenderEffect(() => {
      const opciones = this.opcionesFinales();
      const instancia = this.instancia();
      this.resaltado();
      if (!instancia) return;
      if (opciones !== this.ultimasOpciones) {
        this.ultimasOpciones = opciones;
        this.seleccionEnGrafica = null;
      }
      this.aplicarResaltado();
    });
    // El énfasis externo se aplica con highlight / downplay; unas opciones nuevas ya lo borraron.
    afterRenderEffect(() => {
      const opciones = this.opcionesFinales();
      const instancia = this.instancia();
      const deseado = this.enfasis();
      if (!instancia || instancia.isDisposed()) return;
      const anterior = opciones === this.opcionesDelEnfasis ? this.enfasisEnGrafica : null;
      this.opcionesDelEnfasis = opciones;
      if (anterior === deseado) return;
      if (anterior) instancia.dispatchAction({ type: 'downplay', name: anterior });
      if (deseado) instancia.dispatchAction({ type: 'highlight', name: deseado });
      this.enfasisEnGrafica = deseado;
    });
  }

  /** Vuelve al encuadre inicial (zoom y arrastre) sin cambiar los datos y conserva la selección. */
  restablecerVista(): void {
    const instancia = this.instancia();
    if (!instancia) return;
    instancia.setOption(this.opcionesFinales(), { notMerge: true });
    this.seleccionEnGrafica = null;
    this.aplicarResaltado();
  }

  protected alIniciar(instancia: ECharts): void {
    this.instancia.set(instancia);
  }

  /**
   * ECharts ya alternó la selección de la marca con su propio clic: se registra, se avisa y, en la siguiente vuelta, se
   * vuelve a imponer `resaltado` (quien usa la gráfica decide qué queda seleccionado; si no cambia nada, se deshace).
   */
  protected alHacerClic(parametros: unknown): void {
    const evento = aEventoGrafica(parametros);
    if (evento.nombre) this.seleccionEnGrafica = this.seleccionEnGrafica === evento.nombre ? null : evento.nombre;
    this.eventoClic.emit(evento);
    setTimeout(() => this.aplicarResaltado());
  }

  private aplicarResaltado(): void {
    const instancia = this.instancia();
    if (!instancia || instancia.isDisposed()) return;
    const deseado = this.resaltado();
    if (this.seleccionEnGrafica === deseado) return;
    if (deseado) instancia.dispatchAction({ type: 'select', name: deseado });
    else if (this.seleccionEnGrafica) instancia.dispatchAction({ type: 'unselect', name: this.seleccionEnGrafica });
    this.seleccionEnGrafica = deseado;
  }

  private leerPaleta(): PaletaGraficas {
    const ventana = this.documento.defaultView;
    const estilo = ventana?.getComputedStyle?.(this.documento.documentElement) ?? SIN_ESTILO;
    return leerPaletaGraficas(estilo);
  }
}

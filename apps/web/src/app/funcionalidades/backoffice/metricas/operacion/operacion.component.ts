import { DOCUMENT } from '@angular/common';
import { ChangeDetectionStrategy, Component, afterRenderEffect, computed, inject, signal } from '@angular/core';
import type { MetricasOperacionV1 } from '@contratos/generated/ts/metricas_operacion.v1';

import { GraficaComponent } from '../../../../compartido/graficas/grafica.component';
import { TablaDatosComponent } from '../../../../compartido/graficas/tabla-datos.component';
import { leerPaletaGraficas, type PaletaGraficas } from '../../../../compartido/graficas/tema-graficas';
import { TemaService } from '../../../../compartido/tema/tema.service';
import { AvisoComponent } from '../../../../compartido/ui/aviso.component';
import { EsqueletoComponent } from '../../../../compartido/ui/esqueleto.component';
import { EstadoVacioComponent } from '../../../../compartido/ui/estado-vacio.component';
import { formatearFechaHora } from '../../../../compartido/ui/formato-es-co';
import { AVISO_SIMULADO, ETIQUETA_ORIGEN, ORIGENES, sufijoOrigen, type OrigenDato } from '../metricas.logica';
import { ATAJOS_PERIODO } from '../filtros/filtros-metricas.component';
import { ErrorMetricas } from '../metricas.service';
import { MENSAJE_RANGO, diaBogota, rangoPorDefecto, sumarDias } from '../periodo.logica';
import { TablaMetricasComponent } from '../tabla-metricas.component';
import {
  COLUMNAS_BANDAS,
  COLUMNAS_CONCORDANCIA,
  COLUMNAS_CUSTODIA,
  COLUMNAS_EMBUDO,
  COLUMNAS_MAPA_HORARIO,
  COLUMNAS_PLATAFORMAS,
  COLUMNAS_TIEMPOS,
  COLUMNAS_VOLUMEN,
  ETIQUETA_CONSUMIDOR,
  expedientesAlterados,
  filasBandas,
  filasConcordancia,
  filasCustodia,
  filasEmbudo,
  filasMapaHorario,
  filasPlataformas,
  filasTiempos,
  filasVolumen,
  opcionEmbudo,
  opcionMapaHorario,
  opcionVolumen,
  operacionVacia,
  problemaFiltro,
  resumenPeriodo,
  salidasEmbudo,
  tarjetasOperacion,
  type FiltroOperacion,
} from './operacion.logica';
import { OperacionService, type CiudadFiltro } from './operacion.service';

const SIN_ESTILO = { getPropertyValue: () => '' };

/**
 * Pestaña «Operación» de `/backoffice/metricas` (`?vista=operacion`): `metricas_operacion.v1` por origen explícito, rango
 * de fechas de Bogotá (los últimos 30 días al abrir, con atajos de 7, 30, 90 y 365 días que consultan al pulsarlos) y
 * ciudad. Tarjetas, volumen por día, embudo en pasos sucesivos con la conversión entre ellos, tiempos p50/p95, cola,
 * mapa día × hora (`HeatmapChart` + `VisualMap`), bandas del score × acción, concordancia con la IA, plataformas,
 * integridad y custodia; cada gráfica con su tabla accesible. `simulado` va etiquetado en cada bloque y nunca se mezcla
 * con `real` (al cambiar el origen se vacía lo mostrado antes de pedir); los reportes sin origen van aparte (DA-12,
 * DA-67). Sin datos: estado vacío honesto. El contenedor lee `origenActual` para `data-origen`.
 */
@Component({
  selector: 'qx-metricas-operacion',
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [AvisoComponent, EsqueletoComponent, EstadoVacioComponent, GraficaComponent, TablaDatosComponent, TablaMetricasComponent],
  template: `
    <div class="operacion" data-testid="panel-operacion" [attr.data-origen]="origenActual()">
      <p class="intro">
        Recorrido de los reportes del piloto en el rango elegido: volumen, embudo, tiempos, cola de análisis, horario, bandas del
        score frente a la decisión humana, concordancia con la IA, plataformas, integridad y custodia. Real y simulado nunca se mezclan.
      </p>

      <form class="filtros" aria-label="Filtros de la operación" (submit)="consultar($event)" data-testid="filtros-operacion">
        <div class="campo">
          <span class="rotulo" id="op-rotulo-periodo">Periodo</span>
          <div class="chips" role="group" aria-labelledby="op-rotulo-periodo">
            @for (d of atajos; track d) {
              <button type="button" class="chip" [attr.aria-pressed]="atajoActivo() === d" (click)="aplicarAtajo(d)" [attr.data-testid]="'op-atajo-' + d">
                {{ d === 365 ? '1 año' : d + ' días' }}
              </button>
            }
          </div>
        </div>
        <div class="campo">
          <label for="op-origen">Origen de los datos</label>
          <select id="op-origen" (change)="origen.set(origenDe($event))" data-testid="op-selector-origen">
            @for (o of origenes; track o) {
              <option [value]="o" [selected]="origen() === o">{{ etiquetaOrigen[o] }}</option>
            }
          </select>
        </div>
        <div class="campo">
          <label for="op-desde">Desde</label>
          <input id="op-desde" type="date" [value]="desde()" (change)="desde.set(texto($event))" data-testid="op-desde" />
        </div>
        <div class="campo">
          <label for="op-hasta">Hasta</label>
          <input id="op-hasta" type="date" [value]="hasta()" (change)="hasta.set(texto($event))" data-testid="op-hasta" />
        </div>
        <div class="campo">
          <label for="op-ciudad">Ciudad</label>
          <select id="op-ciudad" (change)="ciudad.set(texto($event))" data-testid="op-selector-ciudad">
            <option value="" [selected]="ciudad() === ''">Todas las ciudades</option>
            @for (c of ciudades(); track c.codigoDane) {
              <option [value]="c.codigoDane" [selected]="ciudad() === c.codigoDane">{{ c.nombre }}</option>
            }
          </select>
        </div>
        <button type="submit" class="consultar" data-testid="op-consultar">Consultar</button>
      </form>
      <p class="error-filtro" aria-live="polite" data-testid="op-error-filtro">{{ errorFiltro() }}</p>

      @if (simulado()) {
        <qx-aviso tono="warning" titulo="Datos simulados" testid="op-aviso-simulado">{{ avisoSimulado }}</qx-aviso>
      }
      @if (error(); as e) {
        <qx-aviso tono="danger" testid="error-operacion">{{ e.mensaje }} ({{ e.codigo }})</qx-aviso>
      }

      @if (cargando()) {
        <qx-esqueleto [lineas]="6" alto="28px" />
      } @else if (datos(); as d) {
        @if (vacia()) {
          <qx-estado-vacio titulo="Sin reportes en el rango" [frase]="fraseVacia()" data-testid="estado-vacio-operacion" />
        } @else {
          <p class="nota" data-testid="op-periodo">{{ periodo() }} · calculado el {{ fechaHora(d.generado_en) }}</p>

          <ul class="tarjetas" aria-label="Resumen de la operación">
            @for (t of tarjetas(); track t.testid) {
              <li class="tarjeta" [attr.data-testid]="t.testid" [attr.data-origen]="d.origen">
                <span class="titulo">{{ t.titulo }}{{ sufijo() }}</span>
                <span class="valor">{{ t.valor }}</span>
                <span class="detalle">{{ t.detalle }}</span>
                @if (simulado()) {
                  <span class="badge-simulado" data-testid="aviso-simulado">Simulado</span>
                }
              </li>
            }
          </ul>

          @if (alterados() > 0) {
            <qx-aviso tono="danger" titulo="Cadena de custodia alterada" testid="op-integridad-alterada">
              {{ alterados() }} {{ alterados() === 1 ? 'expediente del rango no pasó' : 'expedientes del rango no pasaron' }} la verificación de la cadena.
              La meta es 100 %: cualquier expediente alterado es un fallo que se revisa, no una estadística.
            </qx-aviso>
          }
          @if (d.sin_origen.reportes > 0) {
            <qx-aviso tono="info" titulo="Reportes sin origen" testid="op-sin-origen">
              {{ d.sin_origen.reportes }} {{ d.sin_origen.reportes === 1 ? 'reporte del rango aún no tiene' : 'reportes del rango aún no tienen' }} score
              vigente: no tienen origen y no entran en ninguna otra cifra de esta pestaña. Son los mismos para real y simulado.
            </qx-aviso>
          }

          <div class="bloque" [attr.data-origen]="d.origen">
            <qx-grafica [opciones]="opcionVolumen()" [titulo]="'Reportes recibidos por día' + sufijo()" resumen="Reportes recibidos por día del rango" testid="grafica-op-volumen">
              <qx-tabla-datos caption="Reportes por día y estado actual" [columnas]="columnasVolumen" [filas]="filasVolumen()" testid="tabla-op-volumen" />
            </qx-grafica>
          </div>
          <div class="bloque" [attr.data-origen]="d.origen">
            <qx-grafica
              [opciones]="opcionEmbudo()"
              [titulo]="'Recorrido de los reportes' + sufijo()"
              resumen="Reportes recibidos, analizados, que llegan a una persona y con decisión, con la conversión desde el paso anterior"
              [alto]="220"
              testid="grafica-op-embudo"
            >
              <qx-tabla-datos caption="Recorrido: reportes por paso, conversión desde el anterior y proporción sobre los recibidos" [columnas]="columnasEmbudo" [filas]="filasEmbudo()" testid="tabla-op-embudo" />
            </qx-grafica>
            <p class="nota" data-testid="op-embudo-salidas">{{ salidas() }}</p>
          </div>
          <div class="bloque" [attr.data-origen]="d.origen">
            <qx-grafica
              [opciones]="opcionMapa()"
              [titulo]="'Reportes por día de la semana y hora' + sufijo()"
              resumen="Mapa de calor de reportes recibidos por día de la semana y hora de Bogotá"
              [alto]="320"
              testid="grafica-op-horario"
            >
              <qx-tabla-datos caption="Reportes por día de la semana y hora de Bogotá" [columnas]="columnasMapa" [filas]="filasMapa()" testid="tabla-op-horario" />
            </qx-grafica>
          </div>

          <div class="rejilla">
            <qx-tabla-metricas [caption]="'Tiempos (p50 y p95)' + sufijo()" [columnas]="columnasTiempos" [filas]="filasTiempos()" testid="tabla-op-tiempos" />
            <p class="nota" data-testid="op-cola-detalle">
              Cola del {{ etiquetaConsumidor[d.cola.consumidor] }}: {{ d.cola.pendientes }} pendientes y {{ d.cola.en_proceso }} en proceso (estado actual, sin
              filtro de fechas ni de ciudad).
            </p>
            <qx-tabla-metricas [caption]="'Banda del score frente a la última decisión humana' + sufijo()" [columnas]="columnasBandas" [filas]="filasBandas()" testid="tabla-op-bandas" />
            <qx-tabla-metricas [caption]="'Concordancia del código con la propuesta de la IA' + sufijo()" [columnas]="columnasConcordancia" [filas]="filasConcordancia()" testid="tabla-op-concordancia" />
            <qx-tabla-metricas [caption]="'Plataforma y vía de captura' + sufijo()" [columnas]="columnasPlataformas" [filas]="filasPlataformas()" testid="tabla-op-plataformas" />
            <qx-tabla-metricas [caption]="'Sellos de tiempo y firmas' + sufijo()" [columnas]="columnasCustodia" [filas]="filasCustodia()" testid="tabla-op-custodia" />
          </div>
        }
      }
    </div>
  `,
  styles: `
    :host { display: block; }
    .operacion { display: flex; flex-direction: column; gap: var(--qx-space-4); }
    .intro, .nota, .error-filtro { margin: 0; max-width: 80ch; }
    .nota { font-size: var(--qx-size-sm); color: var(--qx-text-muted); }
    .error-filtro { color: var(--qx-danger); font-size: var(--qx-size-sm); }
    .error-filtro:empty { display: none; }
    .filtros { display: flex; flex-wrap: wrap; align-items: flex-end; gap: var(--qx-space-3); }
    .campo { display: flex; flex-direction: column; gap: 4px; min-width: 11rem; }
    label, .rotulo { font-weight: var(--qx-weight-bold); color: var(--qx-text); font-size: var(--qx-size-sm); }
    .chips { display: flex; flex-wrap: wrap; gap: var(--qx-space-1); }
    .chip { min-height: var(--qx-tap-min); padding: 0 var(--qx-space-3); border: 1px solid var(--qx-border); border-radius: var(--qx-radius-pill); background: var(--qx-bg); color: var(--qx-text-body); font: inherit; font-size: var(--qx-size-sm); cursor: pointer; }
    .chip[aria-pressed='true'] { border-color: var(--qx-text-link); box-shadow: inset 0 0 0 1px var(--qx-text-link); color: var(--qx-text); font-weight: var(--qx-weight-bold); }
    select, input, .consultar { min-height: var(--qx-tap-min); padding: 4px var(--qx-space-2); border: 1px solid var(--qx-border); border-radius: var(--qx-radius); background: var(--qx-bg); color: var(--qx-text); font: inherit; font-size: var(--qx-size-sm); }
    .consultar { padding: 0 var(--qx-space-4); background: var(--qx-btn-bg); border-color: var(--qx-btn-bg); color: var(--qx-btn-fg); font-weight: var(--qx-weight-bold); cursor: pointer; }
    .tarjetas { display: grid; grid-template-columns: repeat(auto-fill, minmax(14rem, 1fr)); gap: var(--qx-space-3); margin: 0; padding: 0; list-style: none; }
    .tarjeta { display: flex; flex-direction: column; gap: var(--qx-space-1); padding: var(--qx-space-3); border: 1px solid var(--qx-border-soft); border-radius: var(--qx-radius); background: var(--qx-bg-subtle); }
    .titulo { font-size: var(--qx-size-sm); font-weight: var(--qx-weight-bold); color: var(--qx-text-muted); }
    .valor { font-size: var(--qx-size-h3); line-height: var(--qx-lh-h3); color: var(--qx-text); font-variant-numeric: tabular-nums; }
    .detalle { font-size: var(--qx-size-xs); color: var(--qx-text-muted); }
    .badge-simulado { align-self: flex-start; padding: 2px var(--qx-space-2); border-radius: var(--qx-radius-pill); background: var(--qx-warning-bg); color: var(--qx-warning); font-size: var(--qx-size-xs); font-weight: var(--qx-weight-bold); }
    .bloque { padding: var(--qx-space-3); border: 1px solid var(--qx-border-soft); border-radius: var(--qx-radius); }
    .rejilla { display: grid; gap: var(--qx-space-5); }
  `,
})
export class MetricasOperacionComponent {
  private readonly servicio = inject(OperacionService);
  private readonly tema = inject(TemaService);
  private readonly documento = inject(DOCUMENT);

  protected readonly origenes = ORIGENES;
  protected readonly etiquetaOrigen = ETIQUETA_ORIGEN;
  protected readonly etiquetaConsumidor = ETIQUETA_CONSUMIDOR;
  protected readonly avisoSimulado = AVISO_SIMULADO;
  protected readonly fechaHora = formatearFechaHora;
  protected readonly columnasVolumen = COLUMNAS_VOLUMEN;
  protected readonly columnasEmbudo = COLUMNAS_EMBUDO;
  protected readonly columnasMapa = COLUMNAS_MAPA_HORARIO;
  protected readonly columnasTiempos = COLUMNAS_TIEMPOS;
  protected readonly columnasBandas = COLUMNAS_BANDAS;
  protected readonly columnasConcordancia = COLUMNAS_CONCORDANCIA;
  protected readonly columnasPlataformas = COLUMNAS_PLATAFORMAS;
  protected readonly columnasCustodia = COLUMNAS_CUSTODIA;
  protected readonly atajos = ATAJOS_PERIODO;

  private readonly rangoInicial = rangoPorDefecto(new Date());
  /** Día de hoy en Bogotá para los atajos de periodo. */
  private readonly hoy = diaBogota(new Date());

  /** Lo elegido en el formulario (se aplica al pulsar «Consultar»). */
  protected readonly origen = signal<OrigenDato>('real');
  protected readonly desde = signal(this.rangoInicial.desde);
  protected readonly hasta = signal(this.rangoInicial.hasta);
  protected readonly ciudad = signal('');
  protected readonly ciudades = signal<readonly CiudadFiltro[]>([]);

  /** Lo que se consultó y se muestra. */
  private readonly aplicado = signal<FiltroOperacion>({ origen: 'real', rango: this.rangoInicial, ciudadId: null });
  /** Origen de lo que se muestra: el contenedor lo refleja en `data-origen` de `pantalla-metricas`. */
  readonly origenActual = computed(() => this.aplicado().origen);

  protected readonly datos = signal<MetricasOperacionV1 | null>(null);
  protected readonly cargando = signal(true);
  protected readonly error = signal<{ readonly codigo: string; readonly mensaje: string } | null>(null);
  protected readonly errorFiltro = signal('');
  private readonly paleta = signal<PaletaGraficas>(this.leerPaleta());

  protected readonly simulado = computed(() => this.aplicado().origen === 'simulado');
  protected readonly sufijo = computed(() => sufijoOrigen(this.aplicado().origen));
  protected readonly vacia = computed(() => {
    const d = this.datos();
    return d !== null && operacionVacia(d);
  });
  protected readonly fraseVacia = computed(
    () => `No hay reportes de origen «${ETIQUETA_ORIGEN[this.aplicado().origen]}» recibidos en el rango ni reportes sin origen. Cambia el rango, la ciudad o el origen.`,
  );
  protected readonly periodo = computed(() => {
    const d = this.datos();
    return d ? resumenPeriodo(d, this.ciudades().find((c) => c.codigoDane === d.ciudad_id)?.nombre ?? null) : '';
  });
  protected readonly tarjetas = computed(() => (this.datos() ? tarjetasOperacion(this.datos() as MetricasOperacionV1) : []));
  protected readonly alterados = computed(() => (this.datos() ? expedientesAlterados(this.datos() as MetricasOperacionV1) : 0));
  protected readonly opcionVolumen = computed(() => opcionVolumen(this.datosOVacio()));
  protected readonly filasVolumen = computed(() => filasVolumen(this.datosOVacio()));
  protected readonly opcionEmbudo = computed(() => opcionEmbudo(this.datosOVacio(), this.paleta()));
  protected readonly filasEmbudo = computed(() => filasEmbudo(this.datosOVacio()));
  protected readonly salidas = computed(() => salidasEmbudo(this.datosOVacio()));
  /** Atajo que coincide con las fechas del formulario (hasta hoy), o `null`. */
  protected readonly atajoActivo = computed(() => (this.hasta() === this.hoy ? (this.atajos.find((d) => this.desde() === sumarDias(this.hoy, -(d - 1))) ?? null) : null));
  protected readonly opcionMapa = computed(() => opcionMapaHorario(this.datosOVacio(), this.paleta()));
  protected readonly filasMapa = computed(() => filasMapaHorario(this.datosOVacio()));
  protected readonly filasTiempos = computed(() => filasTiempos(this.datosOVacio()));
  protected readonly filasBandas = computed(() => filasBandas(this.datosOVacio()));
  protected readonly filasConcordancia = computed(() => filasConcordancia(this.datosOVacio()));
  protected readonly filasPlataformas = computed(() => filasPlataformas(this.datosOVacio()));
  protected readonly filasCustodia = computed(() => filasCustodia(this.datosOVacio()));

  private peticion = 0;

  constructor() {
    // Tras pintar con el tema nuevo, los tokens de <html> ya son los definitivos: el mapa relee la paleta.
    afterRenderEffect(() => {
      this.tema.efectivo();
      this.paleta.set(this.leerPaleta());
    });
    void this.cargarCiudades();
    void this.cargar(this.aplicado());
  }

  protected texto(evento: Event): string {
    return (evento.target as HTMLInputElement | HTMLSelectElement).value;
  }

  protected origenDe(evento: Event): OrigenDato {
    return this.texto(evento) === 'simulado' ? 'simulado' : 'real';
  }

  /** Aplica el formulario: valida el rango antes de llamar y, si cambia el origen, vacía lo mostrado antes de pedir. */
  protected consultar(evento: Event): void {
    evento.preventDefault();
    this.aplicar();
  }

  /** Un atajo fija los últimos N días de Bogotá (hoy incluido) y consulta con el resto del formulario. */
  protected aplicarAtajo(dias: number): void {
    this.desde.set(sumarDias(this.hoy, -(dias - 1)));
    this.hasta.set(this.hoy);
    this.aplicar();
  }

  private aplicar(): void {
    const filtro: FiltroOperacion = { origen: this.origen(), rango: { desde: this.desde(), hasta: this.hasta() }, ciudadId: this.ciudad() || null };
    const problema = problemaFiltro(filtro);
    if (problema) {
      this.errorFiltro.set(problema === 'ciudad' ? 'Elige una ciudad de la lista.' : MENSAJE_RANGO[problema]);
      return;
    }
    this.errorFiltro.set('');
    if (filtro.origen !== this.aplicado().origen) this.datos.set(null);
    this.aplicado.set(filtro);
    void this.cargar(filtro);
  }

  private datosOVacio(): MetricasOperacionV1 {
    return this.datos() ?? VACIO;
  }

  private async cargar(filtro: FiltroOperacion): Promise<void> {
    const peticion = ++this.peticion;
    this.cargando.set(true);
    this.error.set(null);
    try {
      const datos = await this.servicio.cargar(filtro);
      if (peticion !== this.peticion) return;
      this.datos.set(datos);
    } catch (e) {
      if (peticion !== this.peticion) return;
      this.datos.set(null);
      this.error.set(e instanceof ErrorMetricas ? { codigo: e.codigo, mensaje: e.message } : { codigo: 'MET-DESC', mensaje: 'No pudimos cargar la operación. Inténtalo de nuevo.' });
    } finally {
      if (peticion === this.peticion) this.cargando.set(false);
    }
  }

  private async cargarCiudades(): Promise<void> {
    this.ciudades.set(await this.servicio.ciudades());
  }

  private leerPaleta(): PaletaGraficas {
    const ventana = this.documento.defaultView;
    return leerPaletaGraficas(ventana?.getComputedStyle?.(this.documento.documentElement) ?? SIN_ESTILO);
  }
}

/** Respuesta sin cifras para los `computed` mientras no hay datos (nunca se pinta: la plantilla exige `datos()`). */
const VACIO: MetricasOperacionV1 = {
  version: 1,
  origen: 'real',
  desde: '2026-01-01',
  hasta: '2026-01-01',
  ciudad_id: null,
  generado_en: '2026-01-01T00:00:00Z',
  volumen: [],
  embudo: { recibidos: 0, analizados: 0, en_revision: 0, aprobados: 0, rechazados: 0, devueltos: 0, descartados: 0, duplicados: 0, error_analisis: 0 },
  tiempos: {
    captura_recepcion: { p50_s: null, p95_s: null, n: 0 },
    recepcion_analisis: { p50_s: null, p95_s: null, n: 0 },
    recepcion_decision: { p50_s: null, p95_s: null, n: 0 },
  },
  cola: { consumidor: 'worker', pendientes: 0, en_proceso: 0, mas_antigua_s: null },
  bandas_decision: [],
  concordancia: { n: 0, coincide: 0, corregido: 0, sin_propuesta: 0 },
  mapa_horario: [],
  plataformas: [],
  integridad: { expedientes: 0, integros: 0 },
  custodia: { sellos: { pendiente: 0, confirmado: 0, fallido: 0 }, firmas: { firmadas: 0, pendientes: 0 } },
  sin_origen: { reportes: 0 },
};

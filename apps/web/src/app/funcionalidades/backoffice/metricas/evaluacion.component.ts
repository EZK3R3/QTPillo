import { DOCUMENT } from '@angular/common';
import { ChangeDetectionStrategy, Component, afterRenderEffect, computed, inject, signal } from '@angular/core';
import type { MetricasConcordanciaEvaluadorV1 } from '@contratos/generated/ts/metricas_concordancia_evaluador.v1';
import type { MetricasRetroalimentacionV1 } from '@contratos/generated/ts/metricas_retroalimentacion.v1';

import { SesionService } from '../../../compartido/clientes/sesion.service';
import { GraficaComponent } from '../../../compartido/graficas/grafica.component';
import { TablaDatosComponent, formatearCelda, type ColumnaTabla, type FilaTabla } from '../../../compartido/graficas/tabla-datos.component';
import { leerPaletaGraficas, type PaletaGraficas } from '../../../compartido/graficas/tema-graficas';
import { TemaService } from '../../../compartido/tema/tema.service';
import { AvisoComponent } from '../../../compartido/ui/aviso.component';
import { EsqueletoComponent } from '../../../compartido/ui/esqueleto.component';
import { EstadoVacioComponent } from '../../../compartido/ui/estado-vacio.component';
import { CargaSeccion, codigoError } from './evaluacion/carga-seccion';
import { ConcordanciaComponent } from './evaluacion/concordancia.component';
import { EvaluacionService } from './evaluacion/evaluacion.service';
import { ultimasPorFamilia, type BenchmarkPorFamilia } from './evaluacion/benchmark.logica';
import { construirMapa, type EntradasMapa, type Fuente } from './evaluacion/mapa-evidencia.logica';
import { MetricasPersonalService } from './evaluacion/personal.service';
import { ProduccionComponent } from './evaluacion/produccion.component';
import type { TarjetaRespaldo } from './evaluacion/produccion.component';
import { produccionDesdeContinua, produccionDesdeOperacion, type EvidenciaProduccion } from './evaluacion/produccion.logica';
import { ResumenEvaluacionComponent } from './evaluacion/resumen-evaluacion.component';
import { RetroalimentacionMetricasComponent } from './evaluacion/retroalimentacion.component';
import { SombraComponent } from './evaluacion/sombra.component';
import type { SombraCargada } from './evaluacion/sombra.logica';
import { UltimaCorridaComponent } from './evaluacion/ultima-corrida.component';
import { FiltrosMetricasComponent, type FiltrosMetricas, type NotasFiltros } from './filtros/filtros-metricas.component';
import { IngresoCorridaComponent } from './ingreso-corrida.component';
import {
  AVISO_SIMULADO,
  ETIQUETA_DIMENSION,
  ETIQUETA_FAMILIA,
  ETIQUETA_METRICA,
  ETIQUETA_ORIGEN,
  ETIQUETA_PARTICION,
  FAMILIAS,
  METRICAS_POR_FAMILIA,
  ORIGENES,
  PARTICIONES,
  SELECCION_SERIE_INICIAL,
  VISTAS_EN_VIVO,
  columnasSerie,
  dimensionesDe,
  etiquetaDimensionValor,
  filasTablaSerie,
  opcionSerie,
  seleccionarFamilia,
  sufijoOrigen,
  traducirErrorMetricas,
  type Familia,
  type FilaEvaluacion,
  type Metrica,
  type OrigenDato,
  type Particion,
  type SeleccionSerie,
} from './metricas.logica';
import { ErrorMetricas, MetricasService, type MetasCargadas, type VistaEnVivoCargada } from './metricas.service';
import { OperacionService, type CiudadFiltro } from './operacion/operacion.service';
import { rangoPorDefecto, type RangoFechas } from './periodo.logica';

const SIN_ESTILO = { getPropertyValue: () => '' };

type Pestana = 'resumen' | 'produccion' | 'personal' | 'sombra' | 'benchmark' | 'evolucion' | 'en-vivo' | 'corridas';

interface DefinicionPestana {
  readonly id: Pestana;
  readonly etiqueta: string;
}

const PESTANAS_TODOS: readonly DefinicionPestana[] = [
  { id: 'resumen', etiqueta: 'Resumen' },
  { id: 'produccion', etiqueta: 'Producción' },
  { id: 'personal', etiqueta: 'Según el personal' },
  { id: 'sombra', etiqueta: 'Detectores en sombra' },
  { id: 'benchmark', etiqueta: 'Benchmark' },
  { id: 'evolucion', etiqueta: 'Evolución' },
  { id: 'en-vivo', etiqueta: 'En vivo' },
];
const PESTANA_CORRIDAS: DefinicionPestana = { id: 'corridas', etiqueta: 'Corridas' };

/** Periodo inicial de Evaluación: los últimos 90 días de Bogotá (Operación conserva 30). */
export const DIAS_EVALUACION = 90;

const NOTAS_FILTROS: NotasFiltros = {
  origen: 'Afecta a todas las secciones; real y simulado nunca se mezclan.',
  periodo: 'Afecta a Producción y a su columna del Resumen.',
  ciudad: 'Afecta a Producción.',
};

/**
 * Vista «Evaluación» de `/backoffice/metricas` (validador y administrador; E1, EV-01, DA-11, DA-12), la predeterminada:
 * contenedor con una fila de filtros (`qx-filtros-metricas` con origen, periodo —90 días por defecto— y ciudad, más la
 * partición del dataset, que solo afecta a las secciones de corridas), el aviso `aviso-simulado-global` con `simulado`
 * y las subpestañas Resumen, Producción, Detectores en sombra, Benchmark, Evolución, En vivo y, solo para el
 * administrador, Corridas. Una subpestaña llega la primera vez que se elige y después se conserva oculta con su estado;
 * solo la activa tiene `role="tabpanel"` (Producción, además, llega con `@defer` en su propio chunk). Las lecturas del Resumen (benchmark por familia, sombra, producción, vistas en
 * vivo y metas) salen en paralelo al abrir y cada sección pinta su esqueleto la primera vez; releer por un cambio de
 * periodo conserva el cuadro a opacidad reducida y un cambio de origen o partición lo vacía antes de pedir. El contenedor
 * (`qx-metricas`) lee `origenActual` para marcar `data-origen` en `pantalla-metricas`.
 */
@Component({
  selector: 'qx-metricas-evaluacion',
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [
    AvisoComponent,
    ConcordanciaComponent,
    EsqueletoComponent,
    EstadoVacioComponent,
    FiltrosMetricasComponent,
    GraficaComponent,
    IngresoCorridaComponent,
    ProduccionComponent,
    ResumenEvaluacionComponent,
    RetroalimentacionMetricasComponent,
    SombraComponent,
    TablaDatosComponent,
    UltimaCorridaComponent,
  ],
  template: `
    <div class="evaluacion">
      <div class="filtros" role="group" aria-label="Filtros de la evaluación">
        <qx-filtros-metricas prefijo="ev" etiqueta="Filtros de la evaluación" [valor]="valorFiltros()" [mostrarCiudad]="true" [ciudades]="ciudades()" [notas]="notas" (cambio)="alCambiarFiltros($event)" />
        <label class="campo">
          <span>Partición del dataset</span>
          <select (change)="cambiarParticion(valor($event))" data-testid="selector-particion">
            @for (p of particiones; track p) {
              <option [value]="p" [selected]="particion() === p">{{ etiquetaParticion[p] }}</option>
            }
          </select>
          <span class="nota">Afecta a Benchmark, Detectores en sombra, Evolución y la columna Benchmark del Resumen.</span>
        </label>
      </div>

      @if (simulado()) {
        <qx-aviso tono="warning" titulo="Datos simulados" testid="aviso-simulado-global">{{ avisoSimulado }}</qx-aviso>
      }

      <div class="pestanas" role="tablist" aria-label="Secciones de la evaluación">
        @for (p of pestanas(); track p.id; let i = $index) {
          <button
            type="button"
            role="tab"
            [id]="'tab-' + p.id"
            [attr.aria-selected]="pestana() === p.id"
            [attr.aria-controls]="'panel-' + p.id"
            [tabindex]="pestana() === p.id ? 0 : -1"
            (click)="irA(p.id)"
            (keydown)="alTeclear($event, i)"
            [attr.data-testid]="'tab-metricas-' + p.id"
          >
            {{ p.etiqueta }}
          </button>
        }
      </div>

      <div class="panel" id="panel-resumen" [attr.role]="rol('resumen')" [attr.aria-labelledby]="etiquetaPanel('resumen')" [hidden]="pestana() !== 'resumen'">
        <qx-resumen-evaluacion
          [mapa]="mapa()"
          [sombra]="sombra.fuente()"
          [origen]="origen()"
          [esAdmin]="esAdmin()"
          [metasListas]="metasCargadas() !== null"
          [sinOrigen]="produccion.datos()?.sinOrigen ?? 0"
          [recargando]="recargandoResumen()"
        />
      </div>

      <div class="panel" id="panel-produccion" [attr.role]="rol('produccion')" [attr.aria-labelledby]="etiquetaPanel('produccion')" [hidden]="pestana() !== 'produccion'">
        @if (visitadas().has('produccion')) {
          <!-- Producción llega en su propio chunk la primera vez que se abre: el Resumen no carga su código. -->
          @defer (on immediate) {
            <qx-evaluacion-produccion [fuente]="produccion.fuente()" [origen]="origen()" [recargando]="produccion.recargando()" [respaldo]="tarjetasProduccion()" />
            <qx-evaluacion-concordancia [fuente]="concordancia.fuente()" [origen]="origen()" [recargando]="concordancia.recargando()" />
          } @placeholder {
            <qx-esqueleto [lineas]="6" alto="28px" />
          }
        }
      </div>

      <div class="panel" id="panel-personal" [attr.role]="rol('personal')" [attr.aria-labelledby]="etiquetaPanel('personal')" [hidden]="pestana() !== 'personal'">
        @if (visitadas().has('personal')) {
          <qx-evaluacion-retroalimentacion [fuente]="retroPersonal.fuente()" [origen]="origen()" [recargando]="retroPersonal.recargando()" />
        }
      </div>

      <div class="panel" id="panel-sombra" [attr.role]="rol('sombra')" [attr.aria-labelledby]="etiquetaPanel('sombra')" [hidden]="pestana() !== 'sombra'">
        @if (visitadas().has('sombra')) {
          <qx-evaluacion-sombra [fuente]="sombra.fuente()" [origen]="origen()" [particion]="particion()" [recargando]="sombra.recargando()" />
        }
      </div>

      <div class="panel" id="panel-benchmark" [attr.role]="rol('benchmark')" [attr.aria-labelledby]="etiquetaPanel('benchmark')" [hidden]="pestana() !== 'benchmark'">
        @if (visitadas().has('benchmark')) {
          <qx-ultima-corrida [origen]="origen()" [particion]="particion()" [metasCargadas]="metasCargadas()" [recargas]="recargasCorridas()" />
        }
      </div>

      <div class="panel" id="panel-evolucion" [attr.role]="rol('evolucion')" [attr.aria-labelledby]="etiquetaPanel('evolucion')" [hidden]="pestana() !== 'evolucion'">
        @if (visitadas().has('evolucion')) {
          <div class="fila-campos" role="group" aria-label="Métrica de la evolución">
            <div class="campo">
              <label for="met-familia">Familia</label>
              <select id="met-familia" (change)="cambiarFamilia(valor($event))" data-testid="select-familia">
                @for (f of familias; track f) {
                  <option [value]="f" [selected]="seleccion().familia === f">{{ etiquetaFamilia[f] }}</option>
                }
              </select>
            </div>
            <div class="campo">
              <label for="met-metrica">Métrica</label>
              <select id="met-metrica" (change)="cambiarMetrica(valor($event))" data-testid="select-metrica">
                @for (m of metricasDeFamilia(); track m) {
                  <option [value]="m" [selected]="seleccion().metrica === m">{{ etiquetaMetrica[m] }}</option>
                }
              </select>
            </div>
            <div class="campo">
              <label for="met-dimension">{{ etiquetaDimensionSerie() }}</label>
              <select id="met-dimension" [disabled]="dimensionesSerie().length <= 1" (change)="cambiarDimension(valor($event))" data-testid="select-dimension">
                <option value="" [selected]="seleccion().dimensionValor === null">Todas</option>
                @for (d of dimensionesSerie(); track d) {
                  <option [value]="d" [selected]="seleccion().dimensionValor === d">{{ nombreDimension(d) }}</option>
                }
              </select>
            </div>
          </div>
          @if (errorSerie(); as e) {
            <qx-aviso tono="danger" testid="error-serie">{{ e }}</qx-aviso>
          }
          @if (cargandoSerie()) {
            <qx-esqueleto [lineas]="5" alto="28px" />
          } @else if (!filasSerie().length) {
            @if (!errorSerie()) {
              <qx-estado-vacio titulo="Sin corridas" [frase]="fraseVaciaSerie()" data-testid="estado-vacio-serie" />
            }
          } @else {
            <div class="bloque" [attr.data-origen]="origen()">
              <qx-grafica [opciones]="opcionSerie()" [titulo]="tituloSerie()" [resumen]="resumenSerie()" [testid]="'grafica-serie-' + seleccion().familia">
                @if (simulado()) {
                  <p class="badge-simulado" data-testid="aviso-simulado">Simulado: no es evidencia del reto</p>
                }
                <qx-tabla-datos [caption]="tituloSerie()" [columnas]="columnasSerie()" [filas]="filasTablaSerie()" testid="tabla-serie" />
              </qx-grafica>
            </div>
          }
        }
      </div>

      <div class="panel" id="panel-en-vivo" [attr.role]="rol('en-vivo')" [attr.aria-labelledby]="etiquetaPanel('en-vivo')" [hidden]="pestana() !== 'en-vivo'">
        @if (visitadas().has('en-vivo')) {
          @if (simulado()) {
            <qx-aviso tono="info" titulo="Solo datos reales" testid="en-vivo-solo-real">
              Las vistas en vivo cuentan únicamente reportes con corridas reales y no tienen variante simulada. Cambia el origen a «Real» para verlas.
            </qx-aviso>
          } @else {
            <p class="nota">
              Lecturas directas de las vistas de la base sobre los reportes del piloto (real, en vivo). No se agregan con las corridas de evaluación.
            </p>
            @if (vistas(); as lista) {
              @for (v of lista; track v.vista) {
                <section class="vista" [attr.data-testid]="'vivo-' + v.vista" [attr.aria-labelledby]="'titulo-' + v.vista">
                  <h3 [id]="'titulo-' + v.vista">{{ v.titulo }}</h3>
                  @if (v.error; as codigo) {
                    <qx-aviso tono="warning">No pudimos leer esta vista ({{ codigo }}).</qx-aviso>
                  } @else if (!v.filas.length) {
                    <p class="nota">Sin datos</p>
                  } @else {
                    <div class="envoltura" role="region" tabindex="0" [attr.aria-label]="v.titulo">
                      <table>
                        <caption class="qx-visually-hidden">{{ v.titulo }}</caption>
                        <thead>
                          <tr>
                            @for (c of v.columnas; track c.clave) {
                              <th scope="col" [class.num]="esNumerica(c)">{{ c.etiqueta }}</th>
                            }
                          </tr>
                        </thead>
                        <tbody>
                          @for (f of v.filas; track $index) {
                            <tr>
                              @for (c of v.columnas; track c.clave) {
                                <td [class.num]="esNumerica(c)">{{ celda(f, c) }}</td>
                              }
                            </tr>
                          }
                        </tbody>
                      </table>
                    </div>
                  }
                </section>
              }
            } @else {
              <qx-esqueleto [lineas]="6" alto="28px" />
            }
          }
        }
      </div>

      @if (esAdmin()) {
        <div class="panel" id="panel-corridas" [attr.role]="rol('corridas')" [attr.aria-labelledby]="etiquetaPanel('corridas')" [hidden]="pestana() !== 'corridas'">
          @if (visitadas().has('corridas')) {
            <qx-ingreso-corrida (registrada)="recargar()" (retirada)="recargar()" />
          }
        </div>
      }
    </div>
  `,
  styles: `
    :host { display: block; }
    .filtros { display: flex; flex-wrap: wrap; align-items: flex-start; gap: var(--qx-space-3) var(--qx-space-5); margin-bottom: var(--qx-space-3); }
    .fila-campos { display: flex; flex-wrap: wrap; gap: var(--qx-space-3); }
    .campo { display: flex; flex-direction: column; gap: 4px; font-size: var(--qx-size-sm); min-width: 14rem; }
    label, .campo > span:first-child { font-weight: var(--qx-weight-bold); color: var(--qx-text); font-size: var(--qx-size-sm); }
    select { min-height: var(--qx-tap-min); padding: 4px var(--qx-space-2); border: 1px solid var(--qx-border); border-radius: var(--qx-radius); background: var(--qx-bg); color: var(--qx-text); font-size: var(--qx-size-sm); }
    .pestanas { display: flex; flex-wrap: wrap; gap: var(--qx-space-1); margin: var(--qx-space-3) 0; border-bottom: 1px solid var(--qx-border-soft); }
    .pestanas button { min-height: var(--qx-tap-min); padding: 0 var(--qx-space-3); border: 0; border-bottom: 3px solid transparent; background: transparent; color: var(--qx-text-body); font: var(--qx-weight-bold) var(--qx-size-sm) / 1.2 var(--qx-font); cursor: pointer; }
    .pestanas button[aria-selected='true'] { color: var(--qx-text-link); border-bottom-color: var(--qx-text-link); }
    .panel { display: flex; flex-direction: column; gap: var(--qx-space-4); }
    .panel[hidden] { display: none; }
    .nota { margin: 0; font-size: var(--qx-size-sm); font-weight: var(--qx-weight-regular); color: var(--qx-text-muted); }
    .campo .nota { font-size: var(--qx-size-xs); max-width: 22rem; }
    .badge-simulado { display: inline-block; align-self: flex-start; margin: 0; padding: 2px var(--qx-space-2); border-radius: var(--qx-radius-pill); background: var(--qx-warning-bg); color: var(--qx-warning); font-size: var(--qx-size-xs); font-weight: var(--qx-weight-bold); }
    .bloque { display: flex; flex-direction: column; gap: var(--qx-space-2); padding: var(--qx-space-3); border: 1px solid var(--qx-border-soft); border-radius: var(--qx-radius); }
    .vista { display: flex; flex-direction: column; gap: var(--qx-space-2); }
    .vista h3 { margin: 0; font-size: var(--qx-size-body); }
    .envoltura { overflow-x: auto; }
    .envoltura:focus-visible { outline: none; box-shadow: var(--qx-focus-ring); border-radius: var(--qx-radius-sm); }
    table { width: 100%; border-collapse: collapse; font-size: var(--qx-size-sm); line-height: var(--qx-lh-sm); }
    th, td { padding: var(--qx-space-1) var(--qx-space-2); border-bottom: 1px solid var(--qx-border-soft); text-align: left; color: var(--qx-text-body); }
    th { color: var(--qx-text); font-weight: var(--qx-weight-bold); }
    .num { text-align: right; font-variant-numeric: tabular-nums; }
  `,
})
export class MetricasEvaluacionComponent {
  private readonly servicio = inject(MetricasService);
  private readonly evaluacion = inject(EvaluacionService);
  private readonly operacion = inject(OperacionService);
  private readonly sesion = inject(SesionService);
  private readonly tema = inject(TemaService);
  private readonly documento = inject(DOCUMENT);
  /** Paleta de las gráficas leída de los tokens vigentes (la Evolución pinta cada dimensión con su color). */
  private readonly paleta = signal<PaletaGraficas>(this.leerPaleta());

  protected readonly particiones = PARTICIONES;
  protected readonly familias = FAMILIAS;
  protected readonly etiquetaParticion = ETIQUETA_PARTICION;
  protected readonly etiquetaFamilia = ETIQUETA_FAMILIA;
  protected readonly etiquetaMetrica = ETIQUETA_METRICA;
  protected readonly avisoSimulado = AVISO_SIMULADO;
  protected readonly notas = NOTAS_FILTROS;

  protected readonly origen = signal<OrigenDato>('real');
  protected readonly particion = signal<Particion>('test');
  protected readonly rango = signal<RangoFechas>(rangoPorDefecto(new Date(), DIAS_EVALUACION));
  protected readonly ciudad = signal<string | null>(null);
  protected readonly ciudades = signal<readonly CiudadFiltro[]>([]);
  protected readonly pestana = signal<Pestana>('resumen');
  /** Subpestañas elegidas al menos una vez: se crean la primera vez y después se conservan ocultas con su estado. */
  protected readonly visitadas = signal<ReadonlySet<Pestana>>(new Set<Pestana>(['resumen']));
  /** Origen de lo que se muestra: el contenedor lo refleja en `data-origen` de `pantalla-metricas`. */
  readonly origenActual = this.origen.asReadonly();

  protected readonly metasCargadas = signal<MetasCargadas | null>(null);
  protected readonly benchmark = new CargaSeccion<BenchmarkPorFamilia>();
  protected readonly sombra = new CargaSeccion<SombraCargada>();
  protected readonly produccion = new CargaSeccion<EvidenciaProduccion>();
  protected readonly vivo = new CargaSeccion<readonly VistaEnVivoCargada[]>();
  /** «Según el personal» y la concordancia de Producción: se piden la primera vez que se abre su subpestaña. */
  protected readonly retroPersonal = new CargaSeccion<MetricasRetroalimentacionV1>();
  protected readonly concordancia = new CargaSeccion<MetricasConcordanciaEvaluadorV1>();
  private readonly personal = inject(MetricasPersonalService);
  /** Sube tras registrar o retirar una corrida: Benchmark vuelve a pedir. */
  protected readonly recargasCorridas = signal(0);

  protected readonly seleccion = signal<SeleccionSerie>(SELECCION_SERIE_INICIAL);
  protected readonly filasSerie = signal<readonly FilaEvaluacion[]>([]);
  protected readonly cargandoSerie = signal(false);
  protected readonly errorSerie = signal<string | null>(null);

  protected readonly esAdmin = computed(() => this.sesion.rol() === 'administrador');
  protected readonly pestanas = computed<readonly DefinicionPestana[]>(() => (this.esAdmin() ? [...PESTANAS_TODOS, PESTANA_CORRIDAS] : PESTANAS_TODOS));
  protected readonly simulado = computed(() => this.origen() === 'simulado');
  protected readonly sufijo = computed(() => sufijoOrigen(this.origen()));
  private readonly metas = computed(() => this.metasCargadas()?.metas ?? null);

  protected readonly valorFiltros = computed<FiltrosMetricas>(() => ({ origen: this.origen(), desde: this.rango().desde, hasta: this.rango().hasta, ciudad: this.ciudad() }));

  protected readonly entradas = computed<EntradasMapa>(() => {
    const metas = this.metasCargadas();
    const fuenteMetas: Fuente<MetasCargadas> = metas ? { estado: 'listo', datos: metas } : { estado: 'pendiente' };
    return {
      origen: this.origen(),
      benchmark: this.benchmark.fuente(),
      sombra: this.sombra.fuente(),
      produccion: this.produccion.fuente(),
      vivo: this.vivo.fuente(),
      metas: fuenteMetas,
    };
  });
  protected readonly mapa = computed(() => construirMapa(this.entradas()));
  protected readonly recargandoResumen = computed(
    () => this.benchmark.recargando() || this.sombra.recargando() || this.produccion.recargando() || this.vivo.recargando(),
  );
  /** Respaldo de Producción sin la evaluación continua: las celdas de Producción del mapa de evidencia. */
  protected readonly tarjetasProduccion = computed<readonly TarjetaRespaldo[]>(() => {
    const fila = (id: string) => this.mapa().find((f) => f.id === id)!.celdas.produccion;
    return [
      { testid: 'prod-respaldo-sospecha', etiqueta: 'Sospecha de la IA frente a la persona', celda: fila('fraude-sistema') },
      { testid: 'prod-respaldo-codigo', etiqueta: 'Código propuesto confirmado', celda: fila('codigo') },
    ];
  });
  /** Vistas en vivo de la pestaña En vivo; `null` mientras se leen. */
  protected readonly vistas = computed<readonly VistaEnVivoCargada[] | null>(() => {
    const f = this.vivo.fuente();
    if (f.estado === 'listo') return f.datos;
    return f.estado === 'error' ? VISTAS_EN_VIVO.map((v) => ({ ...v, filas: [], error: f.codigo })) : null;
  });

  protected readonly metricasDeFamilia = computed(() => METRICAS_POR_FAMILIA[this.seleccion().familia]);
  /** Filas de la serie que corresponden a la familia y métrica elegidas (la RPC ya filtra; aquí es fallo cerrado). */
  protected readonly filasSeleccion = computed(() => {
    const s = this.seleccion();
    return this.filasSerie().filter((f) => f.familia === s.familia && f.metrica === s.metrica);
  });
  protected readonly dimensionesSerie = computed(() => dimensionesDe(this.filasSeleccion()));
  /** Tipo de dimensión de la métrica elegida (`categoria`, `codigo`, `etapa`); `total` si solo hay total. */
  protected readonly tipoDimensionSerie = computed(() => this.filasSeleccion().find((f) => f.dimension_tipo !== 'total')?.dimension_tipo ?? 'total');
  protected readonly etiquetaDimensionSerie = computed(() => {
    const tipo = this.tipoDimensionSerie();
    return `Dimensión (${(ETIQUETA_DIMENSION as Readonly<Record<string, string>>)[tipo] ?? tipo})`;
  });
  protected readonly opcionSerie = computed(() => opcionSerie(this.filasSerie(), this.seleccion(), this.metas(), this.paleta()));
  protected readonly columnasSerie = computed(() => columnasSerie(this.seleccion().metrica));
  protected readonly filasTablaSerie = computed(() => filasTablaSerie(this.filasSerie(), this.seleccion()));
  protected readonly tituloSerie = computed(() => {
    const s = this.seleccion();
    const dimension = s.dimensionValor ? ` · ${this.nombreDimension(s.dimensionValor)}` : '';
    return `${ETIQUETA_FAMILIA[s.familia]}: ${ETIQUETA_METRICA[s.metrica]}${dimension}${this.sufijo()}`;
  });
  protected readonly resumenSerie = computed(
    () => `Evolución de ${ETIQUETA_METRICA[this.seleccion().metrica]} por corrida de evaluación, origen ${ETIQUETA_ORIGEN[this.origen()].toLowerCase()}`,
  );
  protected readonly fraseVaciaSerie = computed(
    () => `Ninguna corrida con origen «${ETIQUETA_ORIGEN[this.origen()]}» y partición «${ETIQUETA_PARTICION[this.particion()]}» trae ${ETIQUETA_METRICA[this.seleccion().metrica]} de ${ETIQUETA_FAMILIA[this.seleccion().familia].toLowerCase()}.`,
  );

  private peticionSerie = 0;
  private serieCargadaPara: string | null = null;

  constructor() {
    // Tras pintar con el tema nuevo, los tokens de <html> ya son los definitivos: la Evolución relee la paleta.
    afterRenderEffect(() => {
      this.tema.efectivo();
      this.paleta.set(this.leerPaleta());
    });
    void this.cargarMetas();
    void this.cargarCiudades();
    this.cargarCorridas(true);
    this.cargarProduccion(true);
    this.cargarVivo(true);
  }

  private leerPaleta(): PaletaGraficas {
    const ventana = this.documento.defaultView;
    return leerPaletaGraficas(ventana?.getComputedStyle?.(this.documento.documentElement) ?? SIN_ESTILO);
  }

  protected valor(evento: Event): string {
    return (evento.target as HTMLSelectElement).value;
  }

  /** `tabpanel` solo en la subpestaña activa: en la página hay un único panel de pestaña. */
  protected rol(pestana: Pestana): 'tabpanel' | null {
    return this.pestana() === pestana ? 'tabpanel' : null;
  }

  protected etiquetaPanel(pestana: Pestana): string | null {
    return this.pestana() === pestana ? `tab-${pestana}` : null;
  }

  protected nombreDimension(valor: string): string {
    return etiquetaDimensionValor(this.tipoDimensionSerie(), valor);
  }

  protected celda(fila: FilaTabla, columna: ColumnaTabla): string {
    return formatearCelda(fila[columna.clave], columna.formato);
  }

  protected esNumerica(columna: ColumnaTabla): boolean {
    return columna.formato !== undefined && columna.formato !== 'texto';
  }

  /** Origen, periodo o ciudad de la fila de filtros. */
  protected alCambiarFiltros(cambio: Partial<FiltrosMetricas>): void {
    if (cambio.origen && (ORIGENES as readonly string[]).includes(cambio.origen) && cambio.origen !== this.origen()) {
      this.cambiarOrigen(cambio.origen);
      return;
    }
    const rango = { desde: cambio.desde ?? this.rango().desde, hasta: cambio.hasta ?? this.rango().hasta };
    const ciudad = cambio.ciudad !== undefined ? cambio.ciudad : this.ciudad();
    if (rango.desde === this.rango().desde && rango.hasta === this.rango().hasta && ciudad === this.ciudad()) return;
    this.rango.set(rango);
    this.ciudad.set(ciudad);
    this.cargarProduccion(false);
    this.cargarPersonal(false);
  }

  /** Cambiar el origen vacía lo mostrado antes de pedir: nunca conviven cifras reales y simuladas. */
  protected cambiarOrigen(origen: OrigenDato): void {
    this.origen.set(origen);
    this.reiniciarSerie();
    this.cargarCorridas(true);
    this.cargarProduccion(true);
    this.cargarVivo(true);
    this.cargarPersonal(true);
  }

  protected cambiarParticion(valor: string): void {
    if (!(PARTICIONES as readonly string[]).includes(valor) || valor === this.particion()) return;
    this.particion.set(valor as Particion);
    this.reiniciarSerie();
    this.cargarCorridas(true);
  }

  protected irA(pestana: Pestana): void {
    if (pestana === 'corridas' && !this.esAdmin()) return;
    this.pestana.set(pestana);
    if (!this.visitadas().has(pestana)) {
      this.visitadas.set(new Set([...this.visitadas(), pestana]));
      if (pestana === 'personal' || pestana === 'produccion') this.cargarPersonal(true, pestana);
    }
    if (pestana === 'evolucion') void this.cargarSerie();
  }

  /** Flechas, Inicio y Fin mueven el foco entre las subpestañas; Enter o Espacio (clic del botón) la activan. */
  protected alTeclear(evento: KeyboardEvent, indice: number): void {
    const total = this.pestanas().length;
    const destino: Readonly<Record<string, number>> = { ArrowRight: (indice + 1) % total, ArrowLeft: (indice - 1 + total) % total, Home: 0, End: total - 1 };
    const siguiente = destino[evento.key];
    if (siguiente === undefined) return;
    evento.preventDefault();
    const boton = (evento.currentTarget as HTMLElement).parentElement?.children[siguiente] as HTMLElement | undefined;
    boton?.focus();
  }

  protected cambiarFamilia(valor: string): void {
    if (!(FAMILIAS as readonly string[]).includes(valor)) return;
    this.seleccion.set(seleccionarFamilia(this.seleccion(), valor as Familia));
    void this.cargarSerie();
  }

  protected cambiarMetrica(valor: string): void {
    const s = this.seleccion();
    if (!(METRICAS_POR_FAMILIA[s.familia] as readonly string[]).includes(valor)) return;
    this.seleccion.set({ ...s, metrica: valor as Metrica, dimensionValor: null });
    void this.cargarSerie();
  }

  /** La dimensión se filtra en el cliente: la serie ya trajo todas las de la métrica. */
  protected cambiarDimension(valor: string): void {
    this.seleccion.set({ ...this.seleccion(), dimensionValor: valor || null });
  }

  /** Tras registrar o retirar una corrida, las secciones de corridas vuelven a pedir sus cifras. */
  protected recargar(): void {
    this.recargasCorridas.update((n) => n + 1);
    this.serieCargadaPara = null;
    this.cargarCorridas(false);
  }

  private reiniciarSerie(): void {
    this.filasSerie.set([]);
    this.serieCargadaPara = null;
    if (this.pestana() === 'evolucion') void this.cargarSerie();
  }

  /** Benchmark por familia y detectores en sombra, en paralelo (origen y partición). */
  private cargarCorridas(vaciar: boolean): void {
    const filtro = { origen: this.origen(), particion: this.particion() };
    void this.benchmark.cargar(async () => ultimasPorFamilia(await this.evaluacion.benchmark(filtro)), vaciar);
    void this.sombra.cargar(() => this.evaluacion.sombra(filtro), vaciar);
  }

  /**
   * Producción del periodo (origen, rango y ciudad) desde `metricas_evaluacion_continua`; si la base aún no tiene esa
   * función (`MET-NO-DISPONIBLE`), desde `metricas_operacion`. Cualquier otro error se muestra con su código.
   */
  private cargarProduccion(vaciar: boolean): void {
    const filtro = { origen: this.origen(), rango: this.rango(), ciudadId: this.ciudad() };
    void this.produccion.cargar(async () => {
      try {
        return produccionDesdeContinua(await this.evaluacion.continua(filtro));
      } catch (e) {
        if (codigoError(e) !== 'MET-NO-DISPONIBLE') throw e;
        return produccionDesdeOperacion(await this.operacion.cargar(filtro));
      }
    }, vaciar);
  }

  /**
   * Retroalimentación del equipo («Según el personal») y concordancia del evaluador (Producción) del periodo, solo de las
   * subpestañas ya abiertas (o de `solo`, la que se abre ahora).
   */
  private cargarPersonal(vaciar: boolean, solo?: 'personal' | 'produccion'): void {
    const filtro = { origen: this.origen(), rango: this.rango(), ciudadId: this.ciudad() };
    const abierta = (p: 'personal' | 'produccion') => (solo ? solo === p : this.visitadas().has(p));
    if (abierta('personal')) void this.retroPersonal.cargar(() => this.personal.retroalimentacion(filtro), vaciar);
    if (abierta('produccion')) void this.concordancia.cargar(() => this.personal.concordancia(filtro), vaciar);
  }

  /** Las siete vistas en vivo solo existen para datos reales. */
  private cargarVivo(vaciar: boolean): void {
    if (this.simulado()) this.vivo.fijar([]);
    else void this.vivo.cargar(() => this.servicio.enVivo(), vaciar);
  }

  private async cargarMetas(): Promise<void> {
    try {
      this.metasCargadas.set(await this.servicio.metas());
    } catch (e) {
      const t = this.traducir(e);
      this.metasCargadas.set({ metas: null, version: null, valida: false, errores: [{ ruta: '/', mensaje: `${t.mensaje} (${t.codigo})` }], ausente: false });
    }
  }

  private async cargarCiudades(): Promise<void> {
    this.ciudades.set(await this.operacion.ciudades());
  }

  private async cargarSerie(): Promise<void> {
    const s = this.seleccion();
    const filtro = { origen: this.origen(), particion: this.particion(), familia: s.familia, metrica: s.metrica };
    const clave = `${filtro.origen}|${filtro.particion}|${filtro.familia}|${filtro.metrica}`;
    if (this.serieCargadaPara === clave) return;
    const peticion = ++this.peticionSerie;
    this.cargandoSerie.set(true);
    this.errorSerie.set(null);
    this.filasSerie.set([]);
    try {
      const filas = await this.servicio.serie(filtro);
      if (peticion !== this.peticionSerie) return;
      this.filasSerie.set(filas.filter((f) => f.origen_dato === filtro.origen));
      this.serieCargadaPara = clave;
    } catch (e) {
      if (peticion !== this.peticionSerie) return;
      const t = this.traducir(e);
      this.errorSerie.set(`${t.mensaje} (${t.codigo})`);
    } finally {
      if (peticion === this.peticionSerie) this.cargandoSerie.set(false);
    }
  }

  private traducir(e: unknown): { codigo: string; mensaje: string } {
    return e instanceof ErrorMetricas ? { codigo: e.codigo, mensaje: e.message } : traducirErrorMetricas(e);
  }
}

import { ChangeDetectionStrategy, Component, computed, inject, signal } from '@angular/core';

import { SesionService } from '../../../compartido/clientes/sesion.service';
import { GraficaComponent } from '../../../compartido/graficas/grafica.component';
import { TablaDatosComponent, formatearCelda, type ColumnaTabla, type FilaTabla } from '../../../compartido/graficas/tabla-datos.component';
import { AvisoComponent } from '../../../compartido/ui/aviso.component';
import { EsqueletoComponent } from '../../../compartido/ui/esqueleto.component';
import { EstadoVacioComponent } from '../../../compartido/ui/estado-vacio.component';
import { formatearFechaHora, formatearNumero } from '../../../compartido/ui/formato-es-co';
import { IngresoCorridaComponent } from './ingreso-corrida.component';
import {
  AVISO_SIMULADO,
  COLUMNAS_CLASIFICACION,
  COLUMNAS_FRAUDE,
  COLUMNAS_LATENCIAS,
  ETIQUETA_DIMENSION,
  ETIQUETA_ESTADO_META,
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
  agruparPorFamilia,
  columnasSerie,
  dimensionesDe,
  etiquetaDimensionValor,
  evaluarMetasFamilia,
  filasTablaClasificacion,
  filasTablaFraude,
  filasTablaLatencias,
  filasTablaSerie,
  formatearValor,
  opcionClasificacion,
  opcionFraude,
  opcionSerie,
  procedenciaDe,
  seleccionarFamilia,
  sufijoOrigen,
  tarjetasEscalares,
  testidMeta,
  textoLatencia,
  traducirErrorMetricas,
  vistaLatencias as calcularVistaLatencias,
  type Familia,
  type FilaEvaluacion,
  type MetaEvaluada,
  type Metrica,
  type OrigenDato,
  type Particion,
  type SeleccionSerie,
} from './metricas.logica';
import { ErrorMetricas, MetricasService, type MetasCargadas, type VistaEnVivoCargada } from './metricas.service';

type Pestana = 'resumen' | 'evolucion' | 'en-vivo' | 'corridas';

interface DefinicionPestana {
  readonly id: Pestana;
  readonly etiqueta: string;
}

const PESTANAS_TODOS: readonly DefinicionPestana[] = [
  { id: 'resumen', etiqueta: 'Resumen' },
  { id: 'evolucion', etiqueta: 'Evolución' },
  { id: 'en-vivo', etiqueta: 'En vivo' },
];
const PESTANA_CORRIDAS: DefinicionPestana = { id: 'corridas', etiqueta: 'Corridas' };

/**
 * Vista «Evaluación» de `/backoffice/metricas` (validador y administrador; E1, DA-11, DA-12), la predeterminada. Lee la
 * última corrida de evaluación por origen explícito (`real` por defecto, `simulado` etiquetado en cada tarjeta y
 * gráfica, nunca mezclados) y partición, muestra cada porcentaje con su n, compara con las metas vigentes
 * de `metas_reto` (cumple / no cumple / sin dato / sin meta), grafica la evolución con `evaluaciones_serie`
 * y las vistas en vivo solo para datos reales. Sin filas: estado vacío honesto, nunca ceros. La sección
 * Corridas (registro y retiro) solo aparece al administrador; la RLS y las RPC son la barrera real. El contenedor
 * (`qx-metricas`) lee `origenActual` para marcar `data-origen` en `pantalla-metricas`.
 */
@Component({
  selector: 'qx-metricas-evaluacion',
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [AvisoComponent, EsqueletoComponent, EstadoVacioComponent, GraficaComponent, TablaDatosComponent, IngresoCorridaComponent],
  template: `
    <div class="evaluacion">
      <p class="intro">
        Precisión, recall y F1 por categoría de fraude, exactitud del código, OCR, latencias, integridad y guardrails de la última
        corrida de evaluación, con su origen (real o simulado) y las metas del reto. Cada porcentaje se acompaña de su número de
        muestras; las cifras oficiales son solo las de origen real.
      </p>

      <div class="filtros" role="group" aria-label="Origen y partición de los datos">
        <div class="campo">
          <label for="met-origen">Origen de los datos</label>
          <select id="met-origen" (change)="cambiarOrigen(valor($event))" data-testid="selector-origen">
            @for (o of origenes; track o) {
              <option [value]="o" [selected]="origen() === o">{{ etiquetaOrigen[o] }}</option>
            }
          </select>
        </div>
        <div class="campo">
          <label for="met-particion">Partición del dataset</label>
          <select id="met-particion" (change)="cambiarParticion(valor($event))" data-testid="selector-particion">
            @for (p of particiones; track p) {
              <option [value]="p" [selected]="particion() === p">{{ etiquetaParticion[p] }}</option>
            }
          </select>
        </div>
      </div>

      @if (simulado()) {
        <qx-aviso tono="warning" titulo="Datos simulados" testid="aviso-simulado-global">{{ avisoSimulado }}</qx-aviso>
      }

      <div class="pestanas" role="tablist" aria-label="Secciones de métricas">
        @for (p of pestanas(); track p.id) {
          <button
            type="button"
            role="tab"
            [id]="'tab-' + p.id"
            [attr.aria-selected]="pestana() === p.id"
            [attr.aria-controls]="'panel-' + p.id"
            [tabindex]="pestana() === p.id ? 0 : -1"
            (click)="irA(p.id)"
            [attr.data-testid]="'tab-metricas-' + p.id"
          >
            {{ p.etiqueta }}
          </button>
        }
      </div>

      @switch (pestana()) {
        @case ('resumen') {
          <div role="tabpanel" id="panel-resumen" aria-labelledby="tab-resumen" class="panel">
            @if (error(); as e) {
              <qx-aviso tono="danger" testid="error-metricas">{{ e }}</qx-aviso>
            }
            @if (metasCargadas(); as m) {
              @if (!m.valida) {
                <qx-aviso tono="warning" titulo="Metas del reto no disponibles" testid="metas-no-validas">
                  @if (m.ausente) {
                    No hay una configuración <code>metas_reto</code> vigente: las cifras se muestran sin comparar con metas.
                  } @else {
                    La configuración <code>metas_reto</code> vigente (versión {{ m.version }}) no cumple <code>metas_reto.v1</code>; las cifras se
                    muestran sin comparar. Errores: {{ resumirErrores(m) }}
                  }
                </qx-aviso>
              }
            }
            @if (cargando()) {
              <qx-esqueleto [lineas]="6" alto="28px" />
            } @else if (!filas().length) {
              @if (!error()) {
                <qx-estado-vacio titulo="Sin datos" [frase]="fraseVacia()" data-testid="estado-vacio-metricas" />
              }
            } @else {
              @if (procedencia(); as pr) {
                <p class="procedencia" data-testid="procedencia-corrida">
                  Corrida del {{ fechaHora(pr.ejecutadaEn) }} · origen <strong>{{ etiquetaOrigen[pr.origen] }}</strong> · partición {{ pr.particion }} ·
                  dataset {{ pr.datasetVersion }} (<span class="mono">{{ pr.datasetHash.slice(0, 12) }}…</span>) · perfil {{ pr.perfilClave ?? pr.perfilEjecucionId }} ·
                  prompt {{ pr.promptVersion ?? 'sin VLM' }} · {{ pr.estado }}{{ pr.mvp ? ' · MVP (no calibrada)' : '' }}
                </p>
              }

              @if (tarjetas().length) {
                <div class="tarjetas" role="list" aria-label="Métricas escalares">
                  @for (t of tarjetas(); track t.testid) {
                    <article class="tarjeta" role="listitem" [attr.data-testid]="t.testid" [attr.data-origen]="origen()">
                      <h3>{{ t.titulo }}{{ sufijo() }}</h3>
                      @if (simulado()) {
                        <span class="badge-simulado" data-testid="aviso-simulado">Simulado</span>
                      }
                      <p class="valor">{{ t.texto }}</p>
                      <p class="meta" [attr.data-testid]="testidMeta(t.meta.estado)" [attr.data-estado]="t.meta.estado">
                        @if (t.meta.meta) {
                          Meta {{ t.meta.objetivo }} · {{ etiquetaEstadoMeta[t.meta.estado] }}
                        } @else {
                          Sin meta definida
                        }
                      </p>
                    </article>
                  }
                </div>
              }

              @if (porFamilia().fraude.length) {
                <div class="bloque" [attr.data-origen]="origen()">
                  <qx-grafica [opciones]="opcionFraude()" [titulo]="etiquetaFamilia.fraude + sufijo()" resumen="Precisión, recall y F1 por categoría de fraude, en porcentaje" testid="grafica-fraude">
                    @if (simulado()) {
                      <p class="badge-simulado" data-testid="aviso-simulado">Simulado: no es evidencia del reto</p>
                    }
                    <qx-tabla-datos caption="Fraude por categoría: precisión, recall, F1 y n" [columnas]="columnasFraude" [filas]="filasFraude()" testid="tabla-fraude" />
                  </qx-grafica>
                  <ul class="metas" aria-label="Metas de fraude" data-testid="metas-fraude">
                    @for (m of metasFraude(); track m.etiqueta) {
                      <li [attr.data-testid]="testidMeta(m.estado)" [attr.data-estado]="m.estado">{{ textoMeta(m) }}</li>
                    } @empty {
                      <li data-testid="sin-meta">Sin metas definidas para fraude</li>
                    }
                  </ul>
                </div>
              }

              @if (porFamilia().clasificacion.length) {
                <div class="bloque" [attr.data-origen]="origen()">
                  <qx-grafica [opciones]="opcionClasificacion()" [titulo]="etiquetaFamilia.clasificacion + sufijo()" resumen="Exactitud del código de infracción por código oficial, en porcentaje" testid="grafica-clasificacion">
                    @if (simulado()) {
                      <p class="badge-simulado" data-testid="aviso-simulado">Simulado: no es evidencia del reto</p>
                    }
                    <qx-tabla-datos caption="Clasificación del código: exactitud y n por código" [columnas]="columnasClasificacion" [filas]="filasClasificacion()" testid="tabla-clasificacion" />
                  </qx-grafica>
                  <ul class="metas" aria-label="Metas de clasificación" data-testid="metas-clasificacion">
                    @for (m of metasClasificacion(); track m.etiqueta) {
                      <li [attr.data-testid]="testidMeta(m.estado)" [attr.data-estado]="m.estado">{{ textoMeta(m) }}</li>
                    } @empty {
                      <li data-testid="sin-meta">Sin metas definidas para clasificación</li>
                    }
                  </ul>
                </div>
              }

              @if (porFamilia().latencia.length) {
                <div class="bloque" [attr.data-origen]="origen()">
                  <section class="latencias" data-testid="lista-latencias" aria-label="Latencias por etapa">
                    <h3>Latencias por etapa{{ sufijo() }}</h3>
                    <p class="resumen">p50 y p95 por etapa del pipeline, en milisegundos; el total va en su tarjeta.</p>
                    @if (simulado()) {
                      <p class="badge-simulado" data-testid="aviso-simulado">Simulado: no es evidencia del reto</p>
                    }
                    <ul class="lista">
                      @for (f of vistaLatencias(); track f.etapa) {
                        <li class="fila">
                          <span class="etapa">{{ f.etapa }}</span>
                          <div class="detalle">
                            <span class="cifras">p50 {{ textoLatencia(f.p50) }} · p95 {{ textoLatencia(f.p95) }} · n {{ numero(f.n, 0) }}</span>
                            <div class="barras" aria-hidden="true">
                              <div class="barra barra-p95" [style.width.%]="f.anchoP95"></div>
                              <div class="barra barra-p50" [style.width.%]="f.anchoP50"></div>
                            </div>
                          </div>
                        </li>
                      }
                    </ul>
                    <qx-tabla-datos caption="Latencias: p50, p95 y ejecuciones por etapa y total" [columnas]="columnasLatencias" [filas]="filasLatencias()" testid="tabla-latencias" />
                  </section>
                  <ul class="metas" aria-label="Metas de latencia" data-testid="metas-latencia">
                    @for (m of metasLatencia(); track m.etiqueta) {
                      <li [attr.data-testid]="testidMeta(m.estado)" [attr.data-estado]="m.estado">{{ textoMeta(m) }}</li>
                    } @empty {
                      <li data-testid="sin-meta">Sin metas definidas para latencia</li>
                    }
                  </ul>
                </div>
              }
            }
          </div>
        }

        @case ('evolucion') {
          <div role="tabpanel" id="panel-evolucion" aria-labelledby="tab-evolucion" class="panel">
            <div class="filtros" role="group" aria-label="Métrica de la evolución">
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
          </div>
        }

        @case ('en-vivo') {
          <div role="tabpanel" id="panel-en-vivo" aria-labelledby="tab-en-vivo" class="panel">
            @if (simulado()) {
              <qx-aviso tono="info" titulo="Solo datos reales" testid="en-vivo-solo-real">
                Las vistas en vivo cuentan únicamente reportes con corridas reales y no tienen variante simulada. Cambia el origen a «Real» para verlas.
              </qx-aviso>
            } @else {
              <p class="nota">
                Lecturas directas de las vistas de la base sobre los reportes del piloto (real, en vivo). No se agregan con las corridas de evaluación.
              </p>
              @if (cargandoVivo()) {
                <qx-esqueleto [lineas]="6" alto="28px" />
              } @else {
                @for (v of vistas(); track v.vista) {
                  <section class="vista" [attr.data-testid]="'vivo-' + v.vista" [attr.aria-labelledby]="'titulo-' + v.vista">
                    <h3 [id]="'titulo-' + v.vista">{{ v.titulo }}</h3>
                    @if (v.error; as codigo) {
                      <qx-aviso tono="warning">No pudimos leer esta vista ({{ codigo }}).</qx-aviso>
                    } @else if (!v.filas.length) {
                      <p class="nota">Sin datos</p>
                    } @else {
                      <div class="envoltura">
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
              }
            }
          </div>
        }

        @case ('corridas') {
          <div role="tabpanel" id="panel-corridas" aria-labelledby="tab-corridas" class="panel">
            @if (esAdmin()) {
              <qx-ingreso-corrida (registrada)="recargar()" (retirada)="recargar()" />
            }
          </div>
        }
      }
    </div>
  `,
  styles: `
    :host { display: block; }
    .intro { margin: 0 0 var(--qx-space-4); max-width: 80ch; }
    .filtros { display: flex; flex-wrap: wrap; gap: var(--qx-space-3); margin-bottom: var(--qx-space-3); }
    .campo { display: flex; flex-direction: column; gap: 4px; font-size: var(--qx-size-sm); min-width: 14rem; }
    label { font-weight: var(--qx-weight-bold); color: var(--qx-text); font-size: var(--qx-size-sm); }
    select { min-height: var(--qx-tap-min); padding: 4px var(--qx-space-2); border: 1px solid var(--qx-border); border-radius: var(--qx-radius); background: var(--qx-bg); color: var(--qx-text); font-size: var(--qx-size-sm); }
    .pestanas { display: flex; flex-wrap: wrap; gap: var(--qx-space-1); margin: var(--qx-space-3) 0; border-bottom: 1px solid var(--qx-border-soft); }
    .pestanas button { min-height: var(--qx-tap-min); padding: 0 var(--qx-space-3); border: 0; border-bottom: 3px solid transparent; background: transparent; color: var(--qx-text-body); font: var(--qx-weight-bold) var(--qx-size-sm) / 1.2 var(--qx-font); cursor: pointer; }
    .pestanas button[aria-selected='true'] { color: var(--qx-text-link); border-bottom-color: var(--qx-text-link); }
    .panel { display: flex; flex-direction: column; gap: var(--qx-space-4); }
    .procedencia, .nota { margin: 0; font-size: var(--qx-size-sm); color: var(--qx-text-muted); }
    .mono { font-family: var(--qx-font-mono); font-size: var(--qx-size-xs); }
    .tarjetas { display: grid; grid-template-columns: repeat(auto-fill, minmax(15rem, 1fr)); gap: var(--qx-space-3); margin: 0; padding: 0; list-style: none; }
    .tarjeta { position: relative; display: flex; flex-direction: column; gap: var(--qx-space-1); padding: var(--qx-space-3); border: 1px solid var(--qx-border-soft); border-radius: var(--qx-radius); background: var(--qx-bg-subtle); }
    .tarjeta h3 { margin: 0; font-size: var(--qx-size-sm); line-height: var(--qx-lh-sm); color: var(--qx-text-muted); font-weight: var(--qx-weight-bold); }
    .valor { margin: 0; font-size: var(--qx-size-h3); line-height: var(--qx-lh-h3); color: var(--qx-text); font-variant-numeric: tabular-nums; }
    .meta { margin: 0; font-size: var(--qx-size-xs); color: var(--qx-text-muted); }
    .meta[data-estado='cumple'] { color: var(--qx-success); }
    .meta[data-estado='no_cumple'] { color: var(--qx-danger); }
    .meta[data-estado='sin_dato'] { color: var(--qx-warning); }
    .badge-simulado { display: inline-block; align-self: flex-start; margin: 0; padding: 2px var(--qx-space-2); border-radius: var(--qx-radius-pill); background: var(--qx-warning-bg); color: var(--qx-warning); font-size: var(--qx-size-xs); font-weight: var(--qx-weight-bold); }
    .bloque { display: flex; flex-direction: column; gap: var(--qx-space-2); padding: var(--qx-space-3); border: 1px solid var(--qx-border-soft); border-radius: var(--qx-radius); }
    .latencias { display: flex; flex-direction: column; gap: var(--qx-space-2); }
    .latencias h3 { margin: 0; font-size: var(--qx-size-body); color: var(--qx-text); }
    .latencias .resumen { margin: 0; font-size: var(--qx-size-sm); color: var(--qx-text-muted); }
    .latencias .lista { margin: 0; padding: 0; list-style: none; display: flex; flex-direction: column; gap: var(--qx-space-2); }
    .fila { display: grid; grid-template-columns: minmax(8rem, 14rem) 1fr; gap: var(--qx-space-2); align-items: center; }
    .detalle { display: flex; flex-direction: column; gap: 4px; }
    .cifras { font-size: var(--qx-size-sm); color: var(--qx-text-body); font-variant-numeric: tabular-nums; }
    .barras { display: flex; flex-direction: column; gap: 2px; }
    .barra { height: 8px; border-radius: var(--qx-radius-pill); }
    .barra-p95 { background: var(--qx-info); }
    .barra-p50 { background: var(--qx-text-link); }
    @media (max-width: 40rem) { .fila { grid-template-columns: 1fr; } }
    .metas { margin: 0; padding: 0; list-style: none; display: flex; flex-wrap: wrap; gap: var(--qx-space-2); font-size: var(--qx-size-xs); }
    .metas li { padding: 2px var(--qx-space-2); border-radius: var(--qx-radius-pill); background: var(--qx-neutral-bg); color: var(--qx-text-body); }
    .metas li[data-estado='cumple'] { background: var(--qx-success-bg); color: var(--qx-success); }
    .metas li[data-estado='no_cumple'] { background: var(--qx-danger-bg); color: var(--qx-danger); }
    .metas li[data-estado='sin_dato'] { background: var(--qx-warning-bg); color: var(--qx-warning); }
    .vista { display: flex; flex-direction: column; gap: var(--qx-space-2); }
    .vista h3 { margin: 0; font-size: var(--qx-size-body); }
    .envoltura { overflow-x: auto; }
    table { width: 100%; border-collapse: collapse; font-size: var(--qx-size-sm); line-height: var(--qx-lh-sm); }
    th, td { padding: var(--qx-space-1) var(--qx-space-2); border-bottom: 1px solid var(--qx-border-soft); text-align: left; color: var(--qx-text-body); }
    th { color: var(--qx-text); font-weight: var(--qx-weight-bold); }
    .num { text-align: right; font-variant-numeric: tabular-nums; }
  `,
})
export class MetricasEvaluacionComponent {
  private readonly servicio = inject(MetricasService);
  private readonly sesion = inject(SesionService);

  protected readonly origenes = ORIGENES;
  protected readonly particiones = PARTICIONES;
  protected readonly familias = FAMILIAS;
  protected readonly etiquetaOrigen = ETIQUETA_ORIGEN;
  protected readonly etiquetaParticion = ETIQUETA_PARTICION;
  protected readonly etiquetaFamilia = ETIQUETA_FAMILIA;
  protected readonly etiquetaMetrica = ETIQUETA_METRICA;
  protected readonly etiquetaEstadoMeta = ETIQUETA_ESTADO_META;
  protected readonly avisoSimulado = AVISO_SIMULADO;
  protected readonly columnasFraude = COLUMNAS_FRAUDE;
  protected readonly columnasClasificacion = COLUMNAS_CLASIFICACION;
  protected readonly columnasLatencias = COLUMNAS_LATENCIAS;
  protected readonly testidMeta = testidMeta;
  protected readonly fechaHora = formatearFechaHora;
  protected readonly numero = formatearNumero;
  protected readonly textoLatencia = textoLatencia;

  protected readonly origen = signal<OrigenDato>('real');
  protected readonly particion = signal<Particion>('test');
  protected readonly pestana = signal<Pestana>('resumen');
  /** Origen de lo que se muestra: el contenedor lo refleja en `data-origen` de `pantalla-metricas`. */
  readonly origenActual = this.origen.asReadonly();

  protected readonly filas = signal<readonly FilaEvaluacion[]>([]);
  protected readonly cargando = signal(true);
  protected readonly error = signal<string | null>(null);
  protected readonly metasCargadas = signal<MetasCargadas | null>(null);

  protected readonly seleccion = signal<SeleccionSerie>(SELECCION_SERIE_INICIAL);
  protected readonly filasSerie = signal<readonly FilaEvaluacion[]>([]);
  protected readonly cargandoSerie = signal(false);
  protected readonly errorSerie = signal<string | null>(null);

  protected readonly vistas = signal<readonly VistaEnVivoCargada[]>([]);
  protected readonly cargandoVivo = signal(false);

  protected readonly esAdmin = computed(() => this.sesion.rol() === 'administrador');
  protected readonly pestanas = computed<readonly DefinicionPestana[]>(() => (this.esAdmin() ? [...PESTANAS_TODOS, PESTANA_CORRIDAS] : PESTANAS_TODOS));
  protected readonly simulado = computed(() => this.origen() === 'simulado');
  protected readonly sufijo = computed(() => sufijoOrigen(this.origen()));
  protected readonly metas = computed(() => this.metasCargadas()?.metas ?? null);

  protected readonly porFamilia = computed(() => agruparPorFamilia(this.filas()));
  protected readonly procedencia = computed(() => procedenciaDe(this.filas()));
  protected readonly tarjetas = computed(() => tarjetasEscalares(this.filas(), this.metas()));
  protected readonly opcionFraude = computed(() => opcionFraude(this.porFamilia().fraude));
  protected readonly filasFraude = computed(() => filasTablaFraude(this.porFamilia().fraude));
  protected readonly metasFraude = computed(() => evaluarMetasFamilia(this.filas(), this.metas(), 'fraude'));
  protected readonly opcionClasificacion = computed(() => opcionClasificacion(this.porFamilia().clasificacion));
  protected readonly filasClasificacion = computed(() => filasTablaClasificacion(this.porFamilia().clasificacion));
  protected readonly metasClasificacion = computed(() => evaluarMetasFamilia(this.filas(), this.metas(), 'clasificacion'));
  protected readonly vistaLatencias = computed(() => calcularVistaLatencias(this.porFamilia().latencia));
  protected readonly filasLatencias = computed(() => filasTablaLatencias(this.porFamilia().latencia));
  protected readonly metasLatencia = computed(() => evaluarMetasFamilia(this.filas(), this.metas(), 'latencia'));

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
  protected readonly opcionSerie = computed(() => opcionSerie(this.filasSerie(), this.seleccion(), this.metas()));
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

  protected readonly fraseVacia = computed(
    () =>
      `No hay corridas de evaluación registradas con origen «${ETIQUETA_ORIGEN[this.origen()]}» y partición «${ETIQUETA_PARTICION[this.particion()]}». Cambia los filtros o registra una corrida desde la sección Corridas (administración).`,
  );
  protected readonly fraseVaciaSerie = computed(
    () => `Ninguna corrida con origen «${ETIQUETA_ORIGEN[this.origen()]}» y partición «${ETIQUETA_PARTICION[this.particion()]}» trae ${ETIQUETA_METRICA[this.seleccion().metrica]} de ${ETIQUETA_FAMILIA[this.seleccion().familia].toLowerCase()}.`,
  );

  private peticionUltima = 0;
  private peticionSerie = 0;
  private peticionVivo = 0;
  private serieCargadaPara: string | null = null;
  private vivoCargado = false;

  constructor() {
    void this.cargarMetas();
    void this.cargarUltima();
  }

  protected valor(evento: Event): string {
    return (evento.target as HTMLSelectElement).value;
  }

  protected nombreDimension(valor: string): string {
    return etiquetaDimensionValor(this.tipoDimensionSerie(), valor);
  }

  protected textoMeta(m: MetaEvaluada): string {
    const medido = m.fila ? ` (${formatearValor(m.fila.metrica, m.fila.valor, m.fila.n)})` : '';
    return `${m.etiqueta}: meta ${m.objetivo} · ${ETIQUETA_ESTADO_META[m.estado]}${medido}`;
  }

  protected resumirErrores(m: MetasCargadas): string {
    return m.errores
      .slice(0, 5)
      .map((e) => `${e.ruta} ${e.mensaje}`)
      .join('; ');
  }

  protected celda(fila: FilaTabla, columna: ColumnaTabla): string {
    return formatearCelda(fila[columna.clave], columna.formato);
  }

  protected esNumerica(columna: ColumnaTabla): boolean {
    return columna.formato !== undefined && columna.formato !== 'texto';
  }

  /** Cambiar el origen vacía lo mostrado antes de pedir: nunca conviven cifras reales y simuladas. */
  protected cambiarOrigen(valor: string): void {
    if (!(ORIGENES as readonly string[]).includes(valor) || valor === this.origen()) return;
    this.origen.set(valor as OrigenDato);
    this.reiniciarFiltro();
  }

  protected cambiarParticion(valor: string): void {
    if (!(PARTICIONES as readonly string[]).includes(valor) || valor === this.particion()) return;
    this.particion.set(valor as Particion);
    this.reiniciarFiltro();
  }

  protected irA(pestana: Pestana): void {
    if (pestana === 'corridas' && !this.esAdmin()) return;
    this.pestana.set(pestana);
    if (pestana === 'evolucion') void this.cargarSerie();
    if (pestana === 'en-vivo') void this.cargarVivo();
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

  /** Tras registrar o retirar una corrida, el tablero vuelve a pedir sus cifras. */
  protected recargar(): void {
    this.serieCargadaPara = null;
    void this.cargarUltima();
  }

  private reiniciarFiltro(): void {
    this.filas.set([]);
    this.filasSerie.set([]);
    this.serieCargadaPara = null;
    this.vivoCargado = false;
    void this.cargarUltima();
    if (this.pestana() === 'evolucion') void this.cargarSerie();
    if (this.pestana() === 'en-vivo') void this.cargarVivo();
  }

  private async cargarMetas(): Promise<void> {
    try {
      this.metasCargadas.set(await this.servicio.metas());
    } catch (e) {
      const t = this.traducir(e);
      this.metasCargadas.set({ metas: null, version: null, valida: false, errores: [{ ruta: '/', mensaje: `${t.mensaje} (${t.codigo})` }], ausente: false });
    }
  }

  private async cargarUltima(): Promise<void> {
    const peticion = ++this.peticionUltima;
    const filtro = { origen: this.origen(), particion: this.particion() };
    this.cargando.set(true);
    this.error.set(null);
    try {
      const filas = await this.servicio.ultima(filtro);
      if (peticion !== this.peticionUltima) return;
      // Fallo cerrado: solo se muestran filas del origen pedido.
      this.filas.set(filas.filter((f) => f.origen_dato === filtro.origen));
    } catch (e) {
      if (peticion !== this.peticionUltima) return;
      const t = this.traducir(e);
      this.filas.set([]);
      this.error.set(`${t.mensaje} (${t.codigo})`);
    } finally {
      if (peticion === this.peticionUltima) this.cargando.set(false);
    }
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

  private async cargarVivo(): Promise<void> {
    if (this.simulado() || this.vivoCargado) return;
    const peticion = ++this.peticionVivo;
    this.cargandoVivo.set(true);
    try {
      const vistas = await this.servicio.enVivo();
      if (peticion !== this.peticionVivo) return;
      this.vistas.set(vistas);
      this.vivoCargado = true;
    } catch (e) {
      if (peticion !== this.peticionVivo) return;
      const codigo = this.traducir(e).codigo;
      this.vistas.set(VISTAS_EN_VIVO.map((v) => ({ ...v, filas: [], error: codigo })));
    } finally {
      if (peticion === this.peticionVivo) this.cargandoVivo.set(false);
    }
  }

  private traducir(e: unknown): { codigo: string; mensaje: string } {
    return e instanceof ErrorMetricas ? { codigo: e.codigo, mensaje: e.message } : traducirErrorMetricas(e);
  }
}

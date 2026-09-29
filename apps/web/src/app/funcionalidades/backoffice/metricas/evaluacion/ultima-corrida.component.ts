import { ChangeDetectionStrategy, Component, computed, effect, inject, input, signal, untracked } from '@angular/core';

import { GraficaComponent } from '../../../../compartido/graficas/grafica.component';
import { GraficaIntervalosComponent } from '../../../../compartido/graficas/intervalos.component';
import { TablaDatosComponent } from '../../../../compartido/graficas/tabla-datos.component';
import { AvisoComponent } from '../../../../compartido/ui/aviso.component';
import { EsqueletoComponent } from '../../../../compartido/ui/esqueleto.component';
import { EstadoVacioComponent } from '../../../../compartido/ui/estado-vacio.component';
import { formatearFechaHora } from '../../../../compartido/ui/formato-es-co';
import {
  COLUMNAS_CLASIFICACION,
  COLUMNAS_FRAUDE,
  COLUMNAS_LATENCIAS,
  ETIQUETA_ESTADO_META,
  ETIQUETA_FAMILIA,
  ETIQUETA_ORIGEN,
  ETIQUETA_PARTICION,
  agruparPorFamilia,
  evaluarMetasFamilia,
  filasTablaClasificacion,
  filasTablaFraude,
  filasTablaLatencias,
  formatearValor,
  intervalosLatencias,
  opcionClasificacion,
  opcionFraude,
  procedenciaDe,
  sufijoOrigen,
  tarjetasEscalares,
  testidMeta,
  traducirErrorMetricas,
  type FilaEvaluacion,
  type MetaEvaluada,
  type OrigenDato,
  type Particion,
} from '../metricas.logica';
import { ErrorMetricas, MetricasService, type MetasCargadas } from '../metricas.service';

/**
 * Pestaña Benchmark de Evaluación: la última corrida de evaluación del origen y la partición (`evaluaciones_ultima`),
 * cada porcentaje con su n y comparado con las metas vigentes de `metas_reto` (cumple / no cumple / sin dato / sin meta).
 * `procedencia-corrida`, tarjetas `tarjeta-metrica-<familia>-<metrica>`, gráficas `grafica-fraude|clasificacion` con su
 * tabla, `lista-latencias` (mancuernas p50–p95 por etapa en escala logarítmica, `intervalos-latencias`, más `tabla-latencias`)
 * y listas `metas-*`. Con `simulado`, sufijo «(simulado)», `data-origen` y un badge `aviso-simulado` en cada tarjeta, gráfica
 * y en la lista de latencias. Cambiar el origen o la partición vacía lo mostrado antes de pedir; `recargas` (tras registrar o retirar
 * una corrida) vuelve a pedir. Sin filas, `estado-vacio-metricas`: nunca ceros.
 */
@Component({
  selector: 'qx-ultima-corrida',
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [AvisoComponent, EsqueletoComponent, EstadoVacioComponent, GraficaComponent, GraficaIntervalosComponent, TablaDatosComponent],
  template: `
    <div class="ultima">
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
            <section class="latencias" data-testid="lista-latencias" aria-labelledby="uc-titulo-latencias">
              <h3 id="uc-titulo-latencias">Latencias por etapa{{ sufijo() }}</h3>
              <p class="resumen">p50 y p95 por etapa del pipeline; el total va en su tarjeta.</p>
              @if (simulado()) {
                <p class="badge-simulado" data-testid="aviso-simulado">Simulado: no es evidencia del reto</p>
              }
              <qx-grafica-intervalos
                [caption]="'Duración p50 (punto lleno) y p95 (punto hueco) por etapa, escala logarítmica' + sufijo()"
                [filas]="intervalosLatencias()"
                escala="log"
                formato="ms"
                [rotuloIntervalo]="null"
                columnaEtiqueta="Etapa"
                columnaValor="p50 · p95 · n"
                testid="intervalos-latencias"
              />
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
  `,
  styles: `
    :host { display: block; }
    .ultima { display: flex; flex-direction: column; gap: var(--qx-space-4); }
    .procedencia { margin: 0; font-size: var(--qx-size-sm); color: var(--qx-text-muted); }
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
    .resumen { margin: 0; font-size: var(--qx-size-sm); color: var(--qx-text-muted); }
    .metas { margin: 0; padding: 0; list-style: none; display: flex; flex-wrap: wrap; gap: var(--qx-space-2); font-size: var(--qx-size-xs); }
    .metas li { padding: 2px var(--qx-space-2); border-radius: var(--qx-radius-pill); background: var(--qx-neutral-bg); color: var(--qx-text-body); }
    .metas li[data-estado='cumple'] { background: var(--qx-success-bg); color: var(--qx-success); }
    .metas li[data-estado='no_cumple'] { background: var(--qx-danger-bg); color: var(--qx-danger); }
    .metas li[data-estado='sin_dato'] { background: var(--qx-warning-bg); color: var(--qx-warning); }
  `,
})
export class UltimaCorridaComponent {
  private readonly servicio = inject(MetricasService);

  readonly origen = input<OrigenDato>('real');
  readonly particion = input<Particion>('test');
  readonly metasCargadas = input<MetasCargadas | null>(null);
  /** Cambia tras registrar o retirar una corrida: vuelve a pedir. */
  readonly recargas = input(0);

  protected readonly etiquetaOrigen = ETIQUETA_ORIGEN;
  protected readonly etiquetaFamilia = ETIQUETA_FAMILIA;
  protected readonly etiquetaEstadoMeta = ETIQUETA_ESTADO_META;
  protected readonly columnasFraude = COLUMNAS_FRAUDE;
  protected readonly columnasClasificacion = COLUMNAS_CLASIFICACION;
  protected readonly columnasLatencias = COLUMNAS_LATENCIAS;
  protected readonly testidMeta = testidMeta;
  protected readonly fechaHora = formatearFechaHora;

  protected readonly filas = signal<readonly FilaEvaluacion[]>([]);
  protected readonly cargando = signal(true);
  protected readonly error = signal<string | null>(null);

  protected readonly simulado = computed(() => this.origen() === 'simulado');
  protected readonly sufijo = computed(() => sufijoOrigen(this.origen()));
  private readonly metas = computed(() => this.metasCargadas()?.metas ?? null);
  protected readonly porFamilia = computed(() => agruparPorFamilia(this.filas()));
  protected readonly procedencia = computed(() => procedenciaDe(this.filas()));
  protected readonly tarjetas = computed(() => tarjetasEscalares(this.filas(), this.metas()));
  protected readonly opcionFraude = computed(() => opcionFraude(this.porFamilia().fraude));
  protected readonly filasFraude = computed(() => filasTablaFraude(this.porFamilia().fraude));
  protected readonly metasFraude = computed(() => evaluarMetasFamilia(this.filas(), this.metas(), 'fraude'));
  protected readonly opcionClasificacion = computed(() => opcionClasificacion(this.porFamilia().clasificacion));
  protected readonly filasClasificacion = computed(() => filasTablaClasificacion(this.porFamilia().clasificacion));
  protected readonly metasClasificacion = computed(() => evaluarMetasFamilia(this.filas(), this.metas(), 'clasificacion'));
  protected readonly intervalosLatencias = computed(() => intervalosLatencias(this.porFamilia().latencia));
  protected readonly filasLatencias = computed(() => filasTablaLatencias(this.porFamilia().latencia));
  protected readonly metasLatencia = computed(() => evaluarMetasFamilia(this.filas(), this.metas(), 'latencia'));
  protected readonly fraseVacia = computed(
    () =>
      `No hay corridas de evaluación registradas con origen «${ETIQUETA_ORIGEN[this.origen()]}» y partición «${ETIQUETA_PARTICION[this.particion()]}». Cambia los filtros o registra una corrida desde la sección Corridas (administración).`,
  );

  private peticion = 0;
  private filtroMostrado: string | null = null;

  constructor() {
    // Cada cambio de origen, partición o `recargas` vuelve a pedir; otro origen o partición vacía lo mostrado antes.
    effect(() => {
      const filtro = { origen: this.origen(), particion: this.particion() };
      this.recargas();
      untracked(() => void this.cargar(filtro));
    });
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

  private async cargar(filtro: { origen: OrigenDato; particion: Particion }): Promise<void> {
    const peticion = ++this.peticion;
    const clave = `${filtro.origen}|${filtro.particion}`;
    if (clave !== this.filtroMostrado) this.filas.set([]);
    this.filtroMostrado = clave;
    this.cargando.set(true);
    this.error.set(null);
    try {
      const filas = await this.servicio.ultima(filtro);
      if (peticion !== this.peticion) return;
      // Fallo cerrado: solo se muestran filas del origen pedido.
      this.filas.set(filas.filter((f) => f.origen_dato === filtro.origen));
    } catch (e) {
      if (peticion !== this.peticion) return;
      const t = e instanceof ErrorMetricas ? { codigo: e.codigo, mensaje: e.message } : traducirErrorMetricas(e);
      this.filas.set([]);
      this.error.set(`${t.mensaje} (${t.codigo})`);
    } finally {
      if (peticion === this.peticion) this.cargando.set(false);
    }
  }
}

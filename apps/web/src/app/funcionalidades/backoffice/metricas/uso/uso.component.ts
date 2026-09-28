import { ChangeDetectionStrategy, Component, computed, inject, signal } from '@angular/core';
import type { MetricasUsoV1 } from '@contratos/generated/ts/metricas_uso.v1';

import { GraficaComponent } from '../../../../compartido/graficas/grafica.component';
import { TablaDatosComponent } from '../../../../compartido/graficas/tabla-datos.component';
import { AvisoComponent } from '../../../../compartido/ui/aviso.component';
import { EsqueletoComponent } from '../../../../compartido/ui/esqueleto.component';
import { EstadoVacioComponent } from '../../../../compartido/ui/estado-vacio.component';
import { formatearFechaHora } from '../../../../compartido/ui/formato-es-co';
import { ErrorMetricas } from '../metricas.service';
import { MENSAJE_RANGO, problemaRango, rangoPorDefecto, type RangoFechas } from '../periodo.logica';
import { TablaMetricasComponent } from '../tabla-metricas.component';
import {
  AVISO_MEDICION,
  COLUMNAS_ACCESIBILIDAD,
  COLUMNAS_EMBUDO_CAPTURA,
  COLUMNAS_ERRORES,
  COLUMNAS_REPARTO,
  COLUMNAS_VERIFICACION,
  COLUMNAS_VISITAS,
  COLUMNAS_VISTAS,
  COLUMNAS_VITALES,
  filasAccesibilidad,
  filasEmbudoCaptura,
  filasErrores,
  filasReparto,
  filasVerificacion,
  filasVisitas,
  filasVistas,
  filasVitales,
  opcionEmbudoCaptura,
  opcionVisitas,
  opcionVistas,
  resumenUso,
  usoVacio,
} from './uso.logica';
import { UsoService } from './uso.service';

/**
 * Pestaña «Uso de la app» de `/backoffice/metricas` (`?vista=uso`): `metricas_uso.v1` en el rango elegido (los últimos 30
 * días al abrir). Avisa primero que solo cuenta las visitas que permitieron la medición anónima. Visitas por día y su
 * reparto, vistas por ruta, embudo de la captura, Web Vitals p75 por ruta clasificados con los umbrales publicados (el
 * texto de la clasificación acompaña al color), errores de la interfaz, adopción de accesibilidad y resultados de
 * `/verificar`; cada gráfica con su tabla accesible. Sin visitas: estado vacío honesto.
 */
@Component({
  selector: 'qx-metricas-uso',
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [AvisoComponent, EsqueletoComponent, EstadoVacioComponent, GraficaComponent, TablaDatosComponent, TablaMetricasComponent],
  template: `
    <div class="uso" data-testid="panel-uso">
      <qx-aviso tono="info" titulo="Medición opcional" testid="uso-aviso-medicion">{{ avisoMedicion }}</qx-aviso>

      <form class="filtros" aria-label="Periodo del uso de la app" (submit)="consultar($event)" data-testid="filtros-uso">
        <div class="campo">
          <label for="uso-desde">Desde</label>
          <input id="uso-desde" type="date" [value]="desde()" (change)="desde.set(texto($event))" data-testid="uso-desde" />
        </div>
        <div class="campo">
          <label for="uso-hasta">Hasta</label>
          <input id="uso-hasta" type="date" [value]="hasta()" (change)="hasta.set(texto($event))" data-testid="uso-hasta" />
        </div>
        <button type="submit" class="consultar" data-testid="uso-consultar">Consultar</button>
      </form>
      <p class="error-filtro" aria-live="polite" data-testid="uso-error-filtro">{{ errorFiltro() }}</p>

      @if (error(); as e) {
        <qx-aviso tono="danger" testid="error-uso">{{ e.mensaje }} ({{ e.codigo }})</qx-aviso>
      }

      @if (cargando()) {
        <qx-esqueleto [lineas]="6" alto="28px" />
      } @else if (datos(); as d) {
        @if (vacio()) {
          <qx-estado-vacio
            titulo="Sin visitas medidas"
            frase="Nadie que permitiera la medición visitó la app en este rango. La medición es opcional: sin permiso no se registra nada."
            data-testid="estado-vacio-uso"
          />
        } @else {
          <p class="nota" data-testid="uso-periodo">{{ resumen() }} · calculado el {{ fechaHora(d.generado_en) }}</p>

          <div class="bloque">
            <qx-grafica [opciones]="opcionVisitas()" titulo="Visitas por día" resumen="Visitas por día del rango que permitieron la medición" testid="grafica-uso-visitas">
              <qx-tabla-datos caption="Visitas por día" [columnas]="columnasVisitas" [filas]="filasVisitas()" testid="tabla-uso-visitas" />
            </qx-grafica>
          </div>
          <div class="bloque">
            <qx-grafica [opciones]="opcionVistas()" titulo="Vistas por ruta" resumen="Vistas por patrón de ruta, de menor a mayor" [alto]="360" testid="grafica-uso-vistas">
              <qx-tabla-datos caption="Vistas por ruta" [columnas]="columnasVistas" [filas]="filasVistas()" testid="tabla-uso-vistas" />
            </qx-grafica>
          </div>
          <div class="bloque">
            <qx-grafica [opciones]="opcionEmbudo()" titulo="Embudo de la captura" resumen="Visitas que alcanzaron cada paso de la captura" [alto]="320" testid="grafica-uso-embudo">
              <qx-tabla-datos caption="Visitas por paso de la captura" [columnas]="columnasEmbudo" [filas]="filasEmbudo()" testid="tabla-uso-embudo" />
            </qx-grafica>
          </div>

          <div class="envoltura" data-testid="tabla-uso-vitales">
            <table>
              <caption>Web Vitals: percentil 75 por ruta y su clasificación</caption>
              <thead>
                <tr>
                  @for (c of columnasVitales; track c.clave) {
                    <th scope="col" [class.num]="c.clave === 'n' || c.clave === 'p75' || c.clave === 'umbral'">{{ c.etiqueta }}</th>
                  }
                </tr>
              </thead>
              <tbody>
                @for (v of vitales(); track $index) {
                  <tr>
                    <th scope="row">{{ v.ruta }}</th>
                    <td>{{ v.metrica }}</td>
                    <td class="num">{{ v.p75 }}</td>
                    <td class="num">{{ v.umbral }}</td>
                    <td><span class="clase" [attr.data-clase]="v.claseVital" data-testid="uso-clase-vital">{{ v.clase }}</span></td>
                    <td class="num">{{ v.n }}</td>
                  </tr>
                } @empty {
                  <tr>
                    <td class="vacio" [attr.colspan]="columnasVitales.length">Sin mediciones</td>
                  </tr>
                }
              </tbody>
            </table>
          </div>

          <div class="rejilla">
            <qx-tabla-metricas caption="Reparto de las visitas" [columnas]="columnasReparto" [filas]="filasReparto()" testid="tabla-uso-reparto" />
            <qx-tabla-metricas caption="Errores mostrados por la interfaz" [columnas]="columnasErrores" [filas]="filasErrores()" testid="tabla-uso-errores" />
            <qx-tabla-metricas caption="Adopción de las preferencias de accesibilidad" [columnas]="columnasAccesibilidad" [filas]="filasAccesibilidad()" testid="tabla-uso-accesibilidad" />
            <qx-tabla-metricas caption="Resultados de la verificación pública" [columnas]="columnasVerificacion" [filas]="filasVerificacion()" testid="tabla-uso-verificacion" />
          </div>
        }
      }
    </div>
  `,
  styles: `
    :host { display: block; }
    .uso { display: flex; flex-direction: column; gap: var(--qx-space-4); }
    .nota, .error-filtro { margin: 0; max-width: 80ch; font-size: var(--qx-size-sm); }
    .nota { color: var(--qx-text-muted); }
    .error-filtro { color: var(--qx-danger); }
    .error-filtro:empty { display: none; }
    .filtros { display: flex; flex-wrap: wrap; align-items: flex-end; gap: var(--qx-space-3); }
    .campo { display: flex; flex-direction: column; gap: 4px; min-width: 11rem; }
    label { font-weight: var(--qx-weight-bold); color: var(--qx-text); font-size: var(--qx-size-sm); }
    input, .consultar { min-height: var(--qx-tap-min); padding: 4px var(--qx-space-2); border: 1px solid var(--qx-border); border-radius: var(--qx-radius); background: var(--qx-bg); color: var(--qx-text); font: inherit; font-size: var(--qx-size-sm); }
    .consultar { padding: 0 var(--qx-space-4); background: var(--qx-btn-bg); border-color: var(--qx-btn-bg); color: var(--qx-btn-fg); font-weight: var(--qx-weight-bold); cursor: pointer; }
    .bloque { padding: var(--qx-space-3); border: 1px solid var(--qx-border-soft); border-radius: var(--qx-radius); }
    .rejilla { display: grid; gap: var(--qx-space-5); }
    .envoltura { overflow-x: auto; }
    table { width: 100%; border-collapse: collapse; font-size: var(--qx-size-sm); line-height: var(--qx-lh-sm); }
    caption { text-align: left; padding: 0 0 var(--qx-space-2); font-weight: var(--qx-weight-bold); color: var(--qx-text); }
    th, td { padding: var(--qx-space-1) var(--qx-space-2); border-bottom: 1px solid var(--qx-border-soft); text-align: left; color: var(--qx-text-body); white-space: nowrap; }
    thead th { color: var(--qx-text); font-weight: var(--qx-weight-bold); }
    tbody th { font-weight: var(--qx-weight-regular); }
    .num { text-align: right; font-variant-numeric: tabular-nums; }
    .vacio { text-align: center; color: var(--qx-text-muted); }
    .clase { padding: 2px var(--qx-space-2); border-radius: var(--qx-radius-pill); font-weight: var(--qx-weight-bold); }
    .clase[data-clase='bueno'] { background: var(--qx-success-bg); color: var(--qx-success); }
    .clase[data-clase='mejorable'] { background: var(--qx-warning-bg); color: var(--qx-warning); }
    .clase[data-clase='deficiente'] { background: var(--qx-danger-bg); color: var(--qx-danger); }
  `,
})
export class MetricasUsoComponent {
  private readonly servicio = inject(UsoService);

  protected readonly avisoMedicion = AVISO_MEDICION;
  protected readonly fechaHora = formatearFechaHora;
  protected readonly columnasVisitas = COLUMNAS_VISITAS;
  protected readonly columnasVistas = COLUMNAS_VISTAS;
  protected readonly columnasEmbudo = COLUMNAS_EMBUDO_CAPTURA;
  protected readonly columnasVitales = COLUMNAS_VITALES;
  protected readonly columnasReparto = COLUMNAS_REPARTO;
  protected readonly columnasErrores = COLUMNAS_ERRORES;
  protected readonly columnasAccesibilidad = COLUMNAS_ACCESIBILIDAD;
  protected readonly columnasVerificacion = COLUMNAS_VERIFICACION;

  private readonly rangoInicial = rangoPorDefecto(new Date());
  protected readonly desde = signal(this.rangoInicial.desde);
  protected readonly hasta = signal(this.rangoInicial.hasta);

  protected readonly datos = signal<MetricasUsoV1 | null>(null);
  protected readonly cargando = signal(true);
  protected readonly error = signal<{ readonly codigo: string; readonly mensaje: string } | null>(null);
  protected readonly errorFiltro = signal('');

  protected readonly vacio = computed(() => {
    const d = this.datos();
    return d !== null && usoVacio(d);
  });
  protected readonly resumen = computed(() => (this.datos() ? resumenUso(this.datos() as MetricasUsoV1) : ''));
  protected readonly opcionVisitas = computed(() => opcionVisitas(this.datosOVacio()));
  protected readonly filasVisitas = computed(() => filasVisitas(this.datosOVacio()));
  protected readonly opcionVistas = computed(() => opcionVistas(this.datosOVacio()));
  protected readonly filasVistas = computed(() => filasVistas(this.datosOVacio()));
  protected readonly opcionEmbudo = computed(() => opcionEmbudoCaptura(this.datosOVacio()));
  protected readonly filasEmbudo = computed(() => filasEmbudoCaptura(this.datosOVacio()));
  protected readonly vitales = computed(() => filasVitales(this.datosOVacio()));
  protected readonly filasReparto = computed(() => filasReparto(this.datosOVacio()));
  protected readonly filasErrores = computed(() => filasErrores(this.datosOVacio()));
  protected readonly filasAccesibilidad = computed(() => filasAccesibilidad(this.datosOVacio()));
  protected readonly filasVerificacion = computed(() => filasVerificacion(this.datosOVacio()));

  private peticion = 0;

  constructor() {
    void this.cargar(this.rangoInicial);
  }

  protected texto(evento: Event): string {
    return (evento.target as HTMLInputElement).value;
  }

  protected consultar(evento: Event): void {
    evento.preventDefault();
    const rango: RangoFechas = { desde: this.desde(), hasta: this.hasta() };
    const problema = problemaRango(rango);
    if (problema) {
      this.errorFiltro.set(MENSAJE_RANGO[problema]);
      return;
    }
    this.errorFiltro.set('');
    void this.cargar(rango);
  }

  private datosOVacio(): MetricasUsoV1 {
    return this.datos() ?? VACIO;
  }

  private async cargar(rango: RangoFechas): Promise<void> {
    const peticion = ++this.peticion;
    this.cargando.set(true);
    this.error.set(null);
    try {
      const datos = await this.servicio.cargar(rango);
      if (peticion !== this.peticion) return;
      this.datos.set(datos);
    } catch (e) {
      if (peticion !== this.peticion) return;
      this.datos.set(null);
      this.error.set(e instanceof ErrorMetricas ? { codigo: e.codigo, mensaje: e.message } : { codigo: 'MET-DESC', mensaje: 'No pudimos cargar el uso de la app. Inténtalo de nuevo.' });
    } finally {
      if (peticion === this.peticion) this.cargando.set(false);
    }
  }
}

/** Respuesta sin cifras para los `computed` mientras no hay datos (nunca se pinta: la plantilla exige `datos()`). */
const VACIO: MetricasUsoV1 = {
  version: 1,
  desde: '2026-01-01',
  hasta: '2026-01-01',
  generado_en: '2026-01-01T00:00:00Z',
  visitas: {
    total: 0,
    por_dia: [],
    por_plataforma: { android: 0, ios: 0, escritorio: 0, otra: 0 },
    por_modo: { app: 0, navegador: 0 },
    por_pantalla: { movil: 0, tableta: 0, escritorio: 0 },
  },
  vistas: [],
  embudo_captura: [],
  vitales: [],
  errores: [],
  accesibilidad: [],
  verificacion: [],
};

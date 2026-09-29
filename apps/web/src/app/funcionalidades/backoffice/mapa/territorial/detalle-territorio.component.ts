import { ChangeDetectionStrategy, Component, computed, input, output } from '@angular/core';
import type { DetalleTerritorialV1 } from '@contratos/generated/ts/detalle_territorial.v1';
import { NgIcon, provideIcons } from '@ng-icons/core';
import { lucideChevronRight, lucideEyeOff, lucideX } from '@ng-icons/lucide';

import { GraficaComponent } from '../../../../compartido/graficas/grafica.component';
import { TablaDatosComponent } from '../../../../compartido/graficas/tabla-datos.component';
import { AvisoComponent } from '../../../../compartido/ui/aviso.component';
import { EsqueletoComponent } from '../../../../compartido/ui/esqueleto.component';
import { formatearNumero } from '../../../../compartido/ui/formato-es-co';
import type { ErrorHumano } from '../../decision.logica';
import { BarrasParticionComponent } from './barras-particion.component';
import { InsigniaOrigenComponent } from './insignia-origen.component';
import {
  COLUMNAS_SERIE,
  etiquetaTipo,
  filasComposicion,
  filasEstados,
  filasOrigenDetalle,
  filasSerieSemanal,
  filasVehiculos,
  opcionSerieSemanal,
  rejillaDiaFranja,
  textoMediana,
  textoProfundizar,
  type ColoresSerie,
  type OrigenTerritorial,
} from './mapa-territorial.logica';
import { RejillaDiaFranjaComponent } from './rejilla-dia-franja.component';

/**
 * Panel de detalle del territorio seleccionado (`detalle_territorial_reportes`): cifra del territorio y su peso en el
 * alcance, mediana de horas a decisión, reparto por origen, composición por infracción con el cociente de localización
 * frente a la ciudad («×1,8 vs ciudad»), estados, tipo de vehículo, rejilla día × franja y serie semanal. Un territorio
 * oculto por privacidad solo muestra su identidad y por qué no hay desglose. «Ver comunas / barrios» profundiza.
 */
@Component({
  selector: 'qx-detalle-territorio',
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [NgIcon, AvisoComponent, EsqueletoComponent, GraficaComponent, TablaDatosComponent, BarrasParticionComponent, InsigniaOrigenComponent, RejillaDiaFranjaComponent],
  viewProviders: [provideIcons({ lucideChevronRight, lucideEyeOff, lucideX })],
  template: `
    <section class="detalle" aria-labelledby="titulo-detalle" data-testid="detalle-territorio" [attr.data-suprimido]="detalle()?.suprimido ?? null">
      <header class="cabecera">
        <div class="identidad">
          <p class="tipo">{{ tipo() }}</p>
          <h2 id="titulo-detalle" tabindex="-1">{{ nombre() }}</h2>
          <qx-insignia-origen [origenes]="origenesVisibles()" lugar="detalle" />
        </div>
        <div class="acciones">
          @if (puedeProfundizar()) {
            <button type="button" class="secundario" (click)="profundizar.emit()" data-testid="btn-profundizar-detalle">
              {{ textoProfundizar() }}<ng-icon name="lucideChevronRight" size="20" strokeWidth="1.5" aria-hidden="true" />
            </button>
          }
          <button type="button" class="icono" (click)="cerrar.emit()" aria-label="Cerrar el detalle" data-testid="btn-cerrar-detalle">
            <ng-icon name="lucideX" size="20" strokeWidth="1.5" aria-hidden="true" />
          </button>
        </div>
      </header>

      @if (error(); as e) {
        <qx-aviso tono="danger" testid="error-detalle">{{ e.mensaje }} <span class="codigo">({{ e.codigo }})</span></qx-aviso>
      } @else if (cargando() && !detalle()) {
        <qx-esqueleto [lineas]="6" alto="28px" />
      } @else if (detalle(); as d) {
        <div class="cuerpo" [class.recargando]="cargando()">
          @if (d.suprimido) {
            <div class="oculto" data-testid="detalle-oculto">
              <ng-icon name="lucideEyeOff" size="32" strokeWidth="1.5" aria-hidden="true" />
              <div>
                <p class="titulo-oculto">Oculto por privacidad</p>
                <p>
                  Este territorio tiene menos de {{ d.meta.k_minimo }} reportes con estos filtros, su cifra protege la de otro territorio, o
                  el territorio que lo contiene está oculto. Para no revelar a quién reporta no se muestra ningún desglose.
                </p>
              </div>
            </div>
          } @else {
            <dl class="cifras">
              <div>
                <dt>Reportes</dt>
                <dd data-testid="detalle-n">{{ formato(d.n) }}</dd>
                @if (pesoAlcance(); as peso) {
                  <dd class="nota">{{ peso }}</dd>
                }
              </div>
              <div>
                <dt>Mediana hasta la decisión</dt>
                <dd data-testid="detalle-mediana">{{ mediana() ?? '—' }}</dd>
                @if (!mediana()) {
                  <dd class="nota">Menos de {{ d.meta.k_minimo }} reportes decididos</dd>
                }
              </div>
              <div>
                <dt>Área</dt>
                <dd>{{ area() }}</dd>
              </div>
            </dl>
            @if (d.meta.origenes.length > 1) {
              <qx-barras-particion titulo="Por origen" [filas]="origenesDetalle()" testid="detalle-origen" />
            }
            <div class="dos">
              <qx-barras-particion titulo="Por infracción (y peso frente a la ciudad)" [filas]="composicion()" testid="detalle-codigo" />
              <qx-barras-particion titulo="Por estado" [filas]="estados()" [ocultarCeros]="true" testid="detalle-estado" />
              <qx-barras-particion titulo="Por tipo de vehículo" [filas]="vehiculos()" [ocultarCeros]="true" testid="detalle-vehiculo" />
              @if (rejilla(); as r) {
                <qx-rejilla-dia-franja [rejilla]="r" />
              }
            </div>
            @if (opcionSerie(); as opcion) {
              <qx-grafica [opciones]="opcion" titulo="Reportes por semana" [resumen]="resumenSerie()" [alto]="200" testid="grafica-serie-territorio">
                <qx-tabla-datos caption="Reportes por semana (lunes)" [columnas]="columnasSerie" [filas]="filasSerie()" testid="tabla-serie-territorio" />
              </qx-grafica>
            }
          }
        </div>
      }
    </section>
  `,
  styles: `
    :host { display: block; }
    .detalle { display: grid; gap: var(--qx-space-4); padding: var(--qx-space-4); border: 1px solid var(--qx-border); border-radius: var(--qx-radius-lg); background: var(--qx-bg); box-shadow: var(--qx-shadow-1); }
    .cabecera { display: flex; flex-wrap: wrap; align-items: flex-start; justify-content: space-between; gap: var(--qx-space-2); }
    .identidad { display: grid; gap: var(--qx-space-1); min-width: 0; }
    .tipo { margin: 0; font: var(--qx-weight-bold) var(--qx-size-xs) / var(--qx-lh-xs) var(--qx-font); color: var(--qx-text-muted); text-transform: uppercase; letter-spacing: 0.04em; }
    h2 { margin: 0; font-size: var(--qx-size-h2); line-height: var(--qx-lh-h2); color: var(--qx-text); }
    h2:focus { outline: none; }
    .acciones { display: flex; gap: var(--qx-space-2); }
    .secundario {
      display: inline-flex; align-items: center; gap: var(--qx-space-1); min-height: var(--qx-tap-min); padding: 0 var(--qx-space-3);
      border: 1px solid var(--qx-text-link); border-radius: var(--qx-radius); background: var(--qx-bg); color: var(--qx-text-link);
      font: var(--qx-weight-bold) var(--qx-size-sm) / 1 var(--qx-font); cursor: pointer;
    }
    .icono { display: inline-grid; place-items: center; width: var(--qx-tap-min); height: var(--qx-tap-min); border: 1px solid var(--qx-border-soft); border-radius: var(--qx-radius); background: var(--qx-bg); color: var(--qx-text); cursor: pointer; }
    .cuerpo { display: grid; gap: var(--qx-space-4); transition: opacity 0.15s ease; }
    .cuerpo.recargando { opacity: 0.55; }
    .cifras { display: grid; grid-template-columns: repeat(auto-fit, minmax(10rem, 1fr)); gap: var(--qx-space-3); margin: 0; }
    .cifras div { padding: var(--qx-space-2) var(--qx-space-3); border-radius: var(--qx-radius); background: var(--qx-bg-subtle); }
    dt { font: var(--qx-weight-bold) var(--qx-size-xs) / var(--qx-lh-xs) var(--qx-font); color: var(--qx-text-muted); }
    dd { margin: 0; font: var(--qx-weight-bold) var(--qx-size-h3) / var(--qx-lh-h3) var(--qx-font); color: var(--qx-text); }
    dd.nota { font: var(--qx-weight-regular) var(--qx-size-xs) / var(--qx-lh-xs) var(--qx-font); color: var(--qx-text-muted); }
    .dos { display: grid; grid-template-columns: repeat(auto-fit, minmax(17rem, 1fr)); gap: var(--qx-space-4) var(--qx-space-5); align-items: start; }
    .oculto { display: flex; gap: var(--qx-space-3); align-items: flex-start; padding: var(--qx-space-3); border-radius: var(--qx-radius); background: var(--qx-bg-subtle); color: var(--qx-text-body); font-size: var(--qx-size-sm); }
    .oculto p { margin: 0; max-width: 70ch; }
    .oculto .titulo-oculto { margin-bottom: var(--qx-space-1); font-weight: var(--qx-weight-bold); color: var(--qx-text); }
    .codigo { font-family: var(--qx-font-mono); font-size: var(--qx-size-xs); }
  `,
})
export class DetalleTerritorioComponent {
  readonly detalle = input<DetalleTerritorialV1 | null>(null);
  /** Nombre y tipo mientras el detalle llega (vienen del GeoJSON). */
  readonly nombreProvisional = input('');
  readonly tipoProvisional = input('');
  readonly cargando = input(false);
  readonly error = input<ErrorHumano | null>(null);
  readonly tieneHijos = input(false);
  readonly territorioId = input.required<string>();
  readonly origenes = input.required<readonly OrigenTerritorial[]>();
  /** Total publicado del alcance visible para «X % del alcance»; `null` si está oculto. */
  readonly totalAlcance = input<number | null>(null);
  readonly colores = input.required<ColoresSerie>();
  readonly cerrar = output();
  readonly profundizar = output();

  protected readonly columnasSerie = COLUMNAS_SERIE;
  /** Los orígenes de lo que se ve: los del detalle cargado (puede ser el anterior mientras llega el nuevo) o, sin él, los del filtro. */
  protected readonly origenesVisibles = computed(() => this.detalle()?.meta.origenes ?? this.origenes());
  protected readonly nombre = computed(() => this.detalle()?.territorio.nombre ?? this.nombreProvisional());
  protected readonly tipo = computed(() => etiquetaTipo(this.detalle()?.territorio.tipo ?? this.tipoProvisional()));
  protected readonly puedeProfundizar = computed(() => this.tieneHijos() && !this.territorioId().includes('-B'));
  protected readonly textoProfundizar = computed(() => textoProfundizar(this.territorioId()));
  private readonly publicado = computed(() => {
    const d = this.detalle();
    return d && !d.suprimido ? d : null;
  });
  protected readonly composicion = computed(() => (this.publicado() ? filasComposicion(this.publicado()!) : []));
  protected readonly estados = computed(() => (this.publicado() ? filasEstados(this.publicado()!) : []));
  protected readonly vehiculos = computed(() => (this.publicado() ? filasVehiculos(this.publicado()!) : []));
  protected readonly origenesDetalle = computed(() => (this.publicado() ? filasOrigenDetalle(this.publicado()!) : []));
  protected readonly rejilla = computed(() => (this.publicado() ? rejillaDiaFranja(this.publicado()!) : null));
  protected readonly mediana = computed(() => textoMediana(this.publicado()?.mediana_horas_decision ?? null));
  protected readonly opcionSerie = computed(() => (this.publicado() ? opcionSerieSemanal(this.publicado()!, this.colores()) : null));
  protected readonly filasSerie = computed(() => (this.publicado() ? filasSerieSemanal(this.publicado()!) : []));
  protected readonly resumenSerie = computed(() => {
    const d = this.publicado();
    return d ? `Reportes por semana en ${d.territorio.nombre}: ${d.serie_semanal.length} semanas, las ocultas por privacidad sin barra.` : '';
  });
  protected readonly area = computed(() => {
    const area = this.detalle()?.territorio.area_km2;
    return area === undefined ? '—' : `${formatearNumero(area, area < 10 ? 2 : 1)} km²`;
  });
  protected readonly pesoAlcance = computed(() => {
    const d = this.publicado();
    const total = this.totalAlcance();
    if (!d || total === null || total <= 0) return null;
    return `${formatearNumero((d.n / total) * 100, 1)} % del alcance`;
  });

  protected formato(n: number): string {
    return formatearNumero(n, 0);
  }
}

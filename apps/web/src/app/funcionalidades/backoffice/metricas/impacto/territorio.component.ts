import { ChangeDetectionStrategy, Component, computed, effect, inject, input, untracked } from '@angular/core';
import { RouterLink } from '@angular/router';

import { TablaDatosComponent } from '../../../../compartido/graficas/tabla-datos.component';
import { EsqueletoComponent } from '../../../../compartido/ui/esqueleto.component';
import { AtribucionMapaComponent } from '../../mapa/territorial/atribucion-mapa.component';
import { PUERTO_MAPA_TERRITORIAL } from '../../mapa/territorial/puerto-mapa-territorial';
import { CargaSeccion } from '../evaluacion/carga-seccion';
import { ErrorMetricas } from '../metricas.service';
import { sufijoOrigen, type OrigenDato } from '../metricas.logica';
import type { RangoFechas } from '../periodo.logica';
import {
  COLUMNAS_TERRITORIO,
  aplicaTerritorio,
  argumentosTerritorio,
  codigoErrorTerritorio,
  construirTerritorio,
  metadatosTerritorio,
  parametrosMapaTerritorial,
  resumenRanking,
  textoCuentasTerritorio,
  textoPrivacidad,
  type TerritorioImpacto,
} from './territorio.logica';

/**
 * Ranking de las comunas y corregimientos de Medellín en «Infracciones y ciudadanía» (IM-09): `mapa_territorial_reportes`
 * de nivel 2 con el origen elegido (uno solo) y el periodo de la vista, nombres y atribución de `territorios_geojson`, por
 * `PUERTO_MAPA_TERRITORIAL` (respuestas verificadas contra su contrato y la coherencia con k; las geometrías se guardan
 * por sesión y no se dibujan). Solo con Medellín o todas las ciudades. Si la base aplica un umbral de publicación mayor
 * que 1, se dice cuántas comunas quedan sin cifra y con qué k; con k = 1 no hay nota. Barras horizontales en HTML con `qx-tabla-datos` (CSV con la atribución),
 * `enlace-mapa-territorial` al mapa con el mismo periodo y origen, y la atribución de las licencias. Cambiar el origen
 * vacía lo mostrado antes de pedir; cambiar el periodo conserva el cuadro mientras relee.
 */
@Component({
  selector: 'qx-impacto-territorio',
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [AtribucionMapaComponent, EsqueletoComponent, RouterLink, TablaDatosComponent],
  template: `
    <section class="bloque" aria-labelledby="im-titulo-territorio" data-testid="im-territorio" [attr.data-origen]="origen()">
      <h3 id="im-titulo-territorio">Comunas y corregimientos de Medellín con más reportes{{ sufijo() }}</h3>
      @if (origen() === 'simulado') {
        <p class="simulado" data-testid="aviso-simulado">Simulado: no es evidencia del reto</p>
      }
      @if (!aplica()) {
        <p class="nota" data-testid="im-territorio-no-aplica">El ranking por comunas solo existe para Medellín: elige Medellín o todas las ciudades.</p>
      } @else {
        @switch (carga.fuente().estado) {
          @case ('pendiente') {
            <qx-esqueleto [lineas]="4" alto="22px" />
          }
          @case ('error') {
            <p class="error" data-testid="error-territorio">No pudimos leer el ranking por comunas ({{ codigo() }}).</p>
          }
          @default {
            @if (territorio(); as t) {
              <div class="contenido" [class.recargando]="carga.recargando()">
                <p class="nota" data-testid="im-territorio-cuentas">{{ cuentas() }}</p>
                @if (t.ranking.length) {
                  <ol class="ranking" [attr.aria-label]="resumen()" data-testid="ranking-comunas">
                    @for (f of t.ranking; track f.id) {
                      <li>
                        <span class="posicion">{{ f.posicion }}</span>
                        <span class="nombre">{{ f.nombre }}</span>
                        <span class="valor">{{ f.texto }}</span>
                        <span class="pista" aria-hidden="true"><span class="barra" [style.width.%]="(f.barra ?? 0) * 100"></span></span>
                      </li>
                    }
                  </ol>
                } @else {
                  <p class="nota" data-testid="ranking-comunas-vacio">{{ resumen() }}</p>
                }
                @if (privacidad(); as nota) {
                  <p class="nota" data-testid="im-territorio-k" [attr.data-k]="t.k">{{ nota }}</p>
                }
                <qx-tabla-datos
                  [caption]="'Reportes por comuna o corregimiento' + sufijo()"
                  [columnas]="columnas"
                  [filas]="t.filas"
                  [descargable]="true"
                  [nombreArchivo]="'impacto-comunas-' + origen() + '-' + rango().desde + '-' + rango().hasta"
                  [metadatosCsv]="metadatos()"
                  testid="tabla-comunas"
                />
                <qx-atribucion-mapa [fuentes]="t.fuentes" [licencia]="t.licencia" />
              </div>
            }
          }
        }
        <a routerLink="/backoffice/mapa" [queryParams]="parametrosMapa()" data-testid="enlace-mapa-territorial">Abrir el mapa territorial con este periodo y origen</a>
      }
    </section>
  `,
  styles: `
    :host { display: block; }
    .bloque { display: flex; flex-direction: column; gap: var(--qx-space-3); padding: var(--qx-space-3); border: 1px solid var(--qx-border-soft); border-radius: var(--qx-radius); }
    h3 { margin: 0; font-size: var(--qx-size-body); color: var(--qx-text); }
    .contenido { display: flex; flex-direction: column; gap: var(--qx-space-3); transition: opacity .2s; }
    .recargando { opacity: .6; }
    .nota, .error { margin: 0; font-size: var(--qx-size-sm); color: var(--qx-text-muted); max-width: 75ch; }
    .error { color: var(--qx-danger); }
    .ranking { display: grid; gap: var(--qx-space-1); margin: 0; padding: 0; list-style: none; max-width: 40rem; }
    .ranking li { display: grid; grid-template-columns: 1.75rem minmax(0, 1fr) auto; column-gap: var(--qx-space-2); align-items: center; font-size: var(--qx-size-sm); }
    .posicion { grid-row: 1 / 3; color: var(--qx-text-muted); text-align: right; font-variant-numeric: tabular-nums; }
    .nombre { color: var(--qx-text); overflow-wrap: anywhere; }
    .valor { color: var(--qx-text); font-weight: var(--qx-weight-bold); font-variant-numeric: tabular-nums; }
    .pista { grid-column: 2 / 4; height: 12px; overflow: hidden; }
    .barra { display: block; height: 100%; border-radius: 0 4px 4px 0; background: var(--qx-grafica-1); }
    a { display: inline-flex; align-items: center; align-self: flex-start; min-height: var(--qx-tap-min); color: var(--qx-text-link); font-weight: var(--qx-weight-bold); }
    .simulado { align-self: flex-start; margin: 0; padding: 2px var(--qx-space-2); border-radius: var(--qx-radius-pill); background: var(--qx-warning-bg); color: var(--qx-warning); font-size: var(--qx-size-xs); font-weight: var(--qx-weight-bold); }
    @media (prefers-reduced-motion: reduce) { .contenido { transition: none; } }
  `,
})
export class ImpactoTerritorioComponent {
  readonly origen = input.required<OrigenDato>();
  readonly rango = input.required<RangoFechas>();
  /** Código DANE filtrado en la vista; `null` = todas las ciudades. */
  readonly ciudad = input<string | null>(null);

  private readonly puerto = inject(PUERTO_MAPA_TERRITORIAL);
  protected readonly carga = new CargaSeccion<TerritorioImpacto>();
  protected readonly columnas = COLUMNAS_TERRITORIO;

  protected readonly aplica = computed(() => aplicaTerritorio(this.ciudad()));
  protected readonly sufijo = computed(() => sufijoOrigen(this.origen()));
  protected readonly territorio = this.carga.datos;
  protected readonly codigo = computed(() => {
    const f = this.carga.fuente();
    return f.estado === 'error' ? f.codigo : '';
  });
  protected readonly cuentas = computed(() => (this.territorio() ? textoCuentasTerritorio(this.territorio() as TerritorioImpacto) : ''));
  /** Nota del umbral de publicación; `null` con k = 1 (ninguna cifra queda sin publicar). */
  protected readonly privacidad = computed(() => (this.territorio() ? textoPrivacidad(this.territorio() as TerritorioImpacto) : null));
  protected readonly resumen = computed(() => resumenRanking(this.territorio()?.ranking ?? []));
  protected readonly metadatos = computed(() => (this.territorio() ? metadatosTerritorio(this.territorio() as TerritorioImpacto, this.origen(), this.rango()) : []));
  protected readonly parametrosMapa = computed(() => parametrosMapaTerritorial(this.origen(), this.rango()));

  private origenCargado: OrigenDato | null = null;

  constructor() {
    // Cada cambio de origen, periodo o ciudad relee; solo el cambio de origen vacía lo mostrado antes de pedir.
    effect(() => {
      const origen = this.origen();
      const rango = this.rango();
      if (!this.aplica()) return;
      untracked(() => this.cargar(origen, rango));
    });
  }

  private cargar(origen: OrigenDato, rango: RangoFechas): void {
    const vaciar = origen !== this.origenCargado;
    this.origenCargado = origen;
    const argumentos = argumentosTerritorio(origen, rango);
    void this.carga.cargar(async () => {
      try {
        const [geo, mapa] = await Promise.all([this.puerto.geojson(argumentos.geojson), this.puerto.agregados(argumentos.agregados)]);
        return construirTerritorio(mapa, geo);
      } catch (e) {
        throw new ErrorMetricas(codigoErrorTerritorio(e), 'No pudimos leer el ranking por comunas.');
      }
    }, vaciar);
  }
}

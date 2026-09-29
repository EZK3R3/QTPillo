import { ChangeDetectionStrategy, Component, computed, input } from '@angular/core';
import { RouterLink } from '@angular/router';

import { TarjetaKpiComponent } from '../../../../compartido/graficas/tarjeta-kpi.component';
import { AvisoComponent } from '../../../../compartido/ui/aviso.component';
import { EsqueletoComponent } from '../../../../compartido/ui/esqueleto.component';
import { formatearNumero } from '../../../../compartido/ui/formato-es-co';
import { sufijoOrigen, type OrigenDato } from '../metricas.logica';
import { MapaEvidenciaComponent } from './mapa-evidencia.component';
import { ETIQUETA_CHIP, coberturaMetas, kpisResumen, type ChipCelda, type FilaMapa, type Fuente } from './mapa-evidencia.logica';
import type { SombraCargada } from './sombra.logica';

const TESTID_CHIP: Readonly<Record<ChipCelda, string>> = {
  sombra: 'chip-sombra',
  no_oficial: 'chip-no-oficial',
  n_pequeno: 'chip-n-pequeno',
  simulado: 'aviso-simulado',
};

/**
 * Resumen de Evaluación (EV-03, EV-04, EV-05, EV-15): fila KPI `kpis-evaluacion` (`kpi-integridad`, `kpi-sospecha`,
 * `kpi-codigo`, `kpi-latencia`, `kpi-evidencia`, `kpi-sombra`) con `qx-tarjeta-kpi`, avisos de metas incompletas (con
 * `enlace-publicar-metas` a Administración › Configuraciones solo para el administrador; nunca se inventan objetivos), de
 * sesgo de verificación y de reportes sin origen (`ev-sin-origen`), y el mapa de evidencia. Cada KPI toma la primera
 * columna con medición y dice de cuál viene. Recibe el mapa ya construido por el contenedor.
 */
@Component({
  selector: 'qx-resumen-evaluacion',
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [AvisoComponent, EsqueletoComponent, MapaEvidenciaComponent, RouterLink, TarjetaKpiComponent],
  template: `
    <div class="resumen" [attr.data-origen]="origen()">
      <p class="intro">
        Qué evidencia hay hoy para cada métrica del reto y de dónde sale: el benchmark (corridas sobre el dataset etiquetado), la producción
        (lo que decidieron las personas en el periodo) y las vistas en vivo de la base. Cada proporción lleva su n y su intervalo de
        confianza del 95 %; donde no hay medición se dice por qué y cómo obtenerla.
      </p>

      <h3 class="titulo">Indicadores{{ sufijo() }}</h3>
      <div class="kpis" data-testid="kpis-evaluacion" role="list" aria-label="Indicadores de la evaluación" [class.recargando]="recargando()">
        @for (k of kpis(); track k.testid; let primero = $first) {
          @if (k.pendiente) {
            <div role="listitem" class="pendiente" [attr.data-testid]="k.testid" data-estado="pendiente">
              <qx-esqueleto [lineas]="3" alto="18px" />
            </div>
          } @else {
            <qx-tarjeta-kpi
              role="listitem"
              [etiqueta]="k.etiqueta + sufijo()"
              [valor]="k.valor"
              [detalle]="k.detalle"
              [fuente]="k.fuente"
              [meta]="k.meta"
              [origen]="origen()"
              [principal]="primero"
              [testid]="k.testid"
            >
              @if (chipsSinOrigen(k.chips).length) {
                <span class="chips">
                  @for (chip of chipsSinOrigen(k.chips); track chip) {
                    <span class="chip" [attr.data-testid]="testidChip[chip]">{{ etiquetaChip[chip] }}</span>
                  }
                </span>
              }
            </qx-tarjeta-kpi>
          }
        }
      </div>

      @if (metasIncompletas(); as c) {
        <qx-aviso tono="info" titulo="Metas del reto incompletas" testid="aviso-metas-incompletas">
          Solo {{ c.conMeta }} de {{ c.total }} métricas tienen una meta publicada en <code>metas_reto</code>; las demás dicen «Sin meta» y no se
          inventan objetivos.
          @if (esAdmin()) {
            <a routerLink="/backoffice/admin/configuraciones" data-testid="enlace-publicar-metas">Publicar metas en Administración › Configuraciones</a>
          }
        </qx-aviso>
      }
      <qx-aviso tono="warning" titulo="Sesgo de verificación" testid="aviso-sesgo-verificacion">
        Lo que la IA descarta casi nunca lo revisa una persona: sus falsos negativos no se miden en Producción, así que la sospecha frente a la
        persona solo describe lo verificado. Se recomienda auditar una muestra de los descartados.
      </qx-aviso>
      @if (sinOrigen() > 0) {
        <p class="nota" data-testid="ev-sin-origen">{{ sinOrigenTexto() }}</p>
      }

      <h3 class="titulo">Mapa de evidencia{{ sufijo() }}</h3>
      <qx-mapa-evidencia [mapa]="mapa()" [origen]="origen()" [recargando]="recargando()" [titulo]="'Mapa de evidencia' + sufijo()" />
    </div>
  `,
  styles: `
    :host { display: block; }
    .resumen { display: flex; flex-direction: column; gap: var(--qx-space-3); }
    .intro, .nota { margin: 0; max-width: 80ch; font-size: var(--qx-size-sm); color: var(--qx-text-muted); }
    .titulo { margin: var(--qx-space-2) 0 0; font-size: var(--qx-size-body); }
    .kpis { display: grid; grid-template-columns: repeat(auto-fill, minmax(13rem, 1fr)); gap: var(--qx-space-3); transition: opacity .2s; }
    .recargando { opacity: .6; }
    .pendiente { padding: var(--qx-space-3); border: 1px solid var(--qx-border-soft); border-radius: var(--qx-radius); }
    .chips { display: flex; flex-wrap: wrap; gap: 4px; }
    .chip { padding: 0 var(--qx-space-2); border: 1px solid var(--qx-border); border-radius: var(--qx-radius-pill); font-size: var(--qx-size-xs); color: var(--qx-text); }
    a { display: inline-flex; align-items: center; min-height: var(--qx-tap-min); color: var(--qx-text-link); font-weight: var(--qx-weight-bold); }
    @media (prefers-reduced-motion: reduce) { .kpis { transition: none; } }
  `,
})
export class ResumenEvaluacionComponent {
  readonly mapa = input.required<readonly FilaMapa[]>();
  readonly sombra = input.required<Fuente<SombraCargada>>();
  readonly origen = input<OrigenDato>('real');
  readonly esAdmin = input(false);
  /** Las metas ya se leyeron (válidas o no): hasta entonces no se avisa de metas incompletas. */
  readonly metasListas = input(false);
  /** Reportes del periodo sin origen (DA-67), de la fuente de producción. */
  readonly sinOrigen = input(0);
  readonly recargando = input(false);

  protected readonly etiquetaChip = ETIQUETA_CHIP;
  protected readonly testidChip = TESTID_CHIP;

  protected readonly sufijo = computed(() => sufijoOrigen(this.origen()));
  protected readonly kpis = computed(() => kpisResumen(this.mapa(), this.sombra()));
  protected readonly metasIncompletas = computed(() => {
    if (!this.metasListas()) return null;
    const c = coberturaMetas(this.mapa());
    return c.conMeta < c.total ? c : null;
  });
  protected readonly sinOrigenTexto = computed(() => {
    const n = this.sinOrigen();
    return n === 1
      ? '1 reporte del periodo no tiene score vigente: no tiene origen y no cuenta en la columna Producción.'
      : `${formatearNumero(n, 0)} reportes del periodo no tienen score vigente: no tienen origen y no cuentan en la columna Producción.`;
  });

  /** El origen simulado ya lo marca la propia tarjeta: aquí solo los chips de evidencia. */
  protected chipsSinOrigen(chips: readonly ChipCelda[]): ChipCelda[] {
    return chips.filter((c) => c !== 'simulado');
  }
}

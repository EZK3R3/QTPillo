import { ChangeDetectionStrategy, Component, computed, input } from '@angular/core';

import { GUIA_ESTADOS_ANALISIS } from '../../../compartido/estados/estados-guia';
import { formatearFechaHora } from '../../../compartido/ui/formato-es-co';
import type { LineaRecaptura } from '../../../compartido/ui/recaptura.logica';
import type { Lectura, TrazaAnalisis } from './modelo';
import {
  ETIQUETA_ESTADO_ETAPA,
  ETIQUETA_ETAPA,
  ETIQUETA_NEUROCNT,
  capacidadLegible,
  motivoLegible,
  resumenEtapas,
} from './trazabilidad.logica';

/**
 * Trazabilidad del análisis (T14): la corrida vigente (versión, intento, estado con su significado, duración,
 * pipeline, datos simulados), una barra con una franja por etapa y, desplegable, cada etapa con su estado, duración
 * y motivo; más la ejecución de NeuroCNT con sus capacidades omitidas y las corridas anteriores.
 */
@Component({
  selector: 'qx-trazabilidad-analisis',
  changeDetection: ChangeDetectionStrategy.OnPush,
  host: { 'data-testid': 'trazabilidad-analisis' },
  template: `
    @if (!lectura().disponible) {
      <p class="nota">No pudimos consultar la trazabilidad del análisis en este momento.</p>
    } @else if (vigente(); as c) {
      <p class="corrida" data-testid="traza-corrida" [attr.data-estado]="c.estado">
        <span class="principal">
          <strong>Análisis actual</strong>
          <span class="estado" data-testid="traza-estado">{{ etiqueta(c.estado) }}</span>
        </span>
        @if (c.origenDato === 'simulado') {
          <span class="simulado">datos simulados</span>
        }
        @if (c.errorCodigo) {
          <span class="error">El análisis necesita atención. Informá el expediente y el código {{ c.errorCodigo }}.</span>
        }
        <span class="identidad">Versión {{ c.version }} · intento {{ c.intento }} de {{ c.maxIntentos }}</span>
        @if (c.finalizadoEn) {
          <span class="fecha-menor">Finalizó <span class="mono" data-testid="traza-finalizado">{{ fecha(c.finalizadoEn) }}</span></span>
        }
      </p>
      <p class="nota">{{ significado(c.estado) }}</p>
      @if (etapas().length) {
        <div class="barra" data-testid="traza-barra" role="img" [attr.aria-label]="textoResumen()">
          @for (e of etapas(); track e.orden) {
            <span [attr.data-estado]="e.estado" [title]="etapa[e.etapa] + ': ' + estadoEtapa[e.estado]"></span>
          }
        </div>
        <p class="nota">{{ textoResumen() }}</p>
        <details>
          <summary>Ver comprobaciones del análisis</summary>
          <ol class="etapas">
            @for (e of etapas(); track e.orden) {
              <li data-testid="traza-etapa" [attr.data-etapa]="e.etapa" [attr.data-estado]="e.estado">
                <span class="punto" aria-hidden="true"></span>
                <span class="nombre">{{ etapa[e.etapa] }}</span>
                <span class="est">{{ estadoEtapa[e.estado] }}</span>
                @if (motivo(e.motivoOmision); as m) {
                  <span class="det">Omitida: {{ m }}</span>
                }
                @if (e.error && !errorAnalisisRecurrente()) {
                  <span class="det error">No se pudo completar {{ etapa[e.etapa] }}; informá el expediente.</span>
                }
                @if (e.etapa === 'recaptura') {
                  @for (r of recapturas(); track r.orden) {
                    <span class="det" data-testid="traza-recaptura" [attr.data-orden]="r.orden" [attr.data-tono]="r.tono">{{ r.linea }}</span>
                  }
                }
              </li>
            }
          </ol>
        </details>
      } @else {
        <p class="nota">La corrida aún no registró etapas.</p>
      }
      @if (lectura().datos?.neurocnt; as n) {
        <div class="neurocnt" data-testid="traza-neurocnt" [attr.data-estado]="n.estado">
          <p><strong>Análisis visual adicional:</strong> {{ neuro(n.estado) }} · intento {{ n.intento }}{{ n.errorCodigo ? ' · El análisis necesita atención; informá el expediente' : '' }}</p>
          @if (n.capacidadesOmitidas.length) {
            <ul>
              @for (o of n.capacidadesOmitidas; track o.capacidad) {
                <li>No se evaluó {{ capacidad(o.capacidad) }} porque {{ motivo(o.motivo) }}.</li>
              }
            </ul>
          }
        </div>
      }
      @if (anteriores().length) {
        <p class="nota" data-testid="traza-anteriores">
          Corridas anteriores:
          @for (a of anteriores(); track a.id; let ultimo = $last) {
            v{{ a.version }} {{ etiqueta(a.estado) }} ({{ fecha(a.creadoEn) }}){{ ultimo ? '' : ' · ' }}
          }
        </p>
      }
    } @else {
      <p class="nota" data-testid="traza-vacia">Este expediente aún no tiene corridas de análisis visibles.</p>
    }
  `,
  styles: `
    :host { display: flex; flex-direction: column; gap: var(--qx-space-2); font-size: var(--qx-size-sm); }
    p { margin: 0; }
    .corrida { color: var(--qx-text); }
    /* Jerarquía por peso/orden/tamaño: principal (resultado + estado), intermedio (versión/intento) y fecha menor. */
    .principal { display: block; }
    .principal strong { font-weight: var(--qx-weight-bold); }
    .estado { display: inline-block; margin-left: 4px; font-family: var(--qx-font-mono); font-weight: var(--qx-weight-bold); }
    .identidad { display: block; margin-top: 2px; color: var(--qx-text-body); font-size: var(--qx-size-xs); }
    .fecha-menor { display: block; margin-top: 2px; color: var(--qx-text-muted); font-size: var(--qx-size-xs); }
    .mono { font-family: var(--qx-font-mono); }
    .simulado { margin-left: 4px; padding: 0 6px; border-radius: var(--qx-radius-sm); background: var(--qx-warning-bg); color: var(--qx-warning); font-size: var(--qx-size-xs); font-weight: var(--qx-weight-bold); }
    .error { color: var(--qx-danger); }
    .nota { color: var(--qx-text-muted); font-size: var(--qx-size-xs); }
    .barra { display: flex; gap: 2px; height: 10px; }
    .barra span { flex: 1; border-radius: 2px; background: var(--qx-neutral-fill); }
    .barra [data-estado='ok'] { background: var(--qx-success-fill); }
    .barra [data-estado='fallido'] { background: var(--qx-danger-fill); }
    .barra [data-estado='omitida'] { background: var(--qx-bg-sunken); box-shadow: inset 0 0 0 1px var(--qx-border); }
    summary { cursor: pointer; color: var(--qx-text-link); font-size: var(--qx-size-xs); }
    .etapas { list-style: none; margin: var(--qx-space-1) 0 0; padding: 0; display: grid; gap: 2px; }
    .etapas li { display: grid; grid-template-columns: 10px minmax(0, 1.4fr) minmax(0, 0.8fr); gap: var(--qx-space-2); align-items: center; font-size: var(--qx-size-xs); color: var(--qx-text-body); }
    .punto { width: 8px; height: 8px; border-radius: 50%; background: var(--qx-neutral-fill); }
    [data-estado='ok'] .punto { background: var(--qx-success-fill); }
    [data-estado='fallido'] .punto { background: var(--qx-danger-fill); }
    [data-estado='fallido'] .est { color: var(--qx-danger); font-weight: var(--qx-weight-bold); }
    .dur { text-align: right; font-variant-numeric: tabular-nums; color: var(--qx-text-muted); }
    .det { grid-column: 2 / -1; color: var(--qx-text-muted); overflow-wrap: anywhere; }
    .neurocnt { padding: var(--qx-space-2); border-radius: var(--qx-radius-sm); background: var(--qx-bg-subtle); }
    .neurocnt ul { margin: 4px 0 0; padding-left: var(--qx-space-4); color: var(--qx-text-body); font-size: var(--qx-size-xs); }
    @media (max-width: 767.98px) { summary { padding-block: 14px; } }
  `,
})
export class TrazabilidadAnalisisComponent {
  readonly lectura = input.required<Lectura<TrazaAnalisis | null>>();
  /**
   * Bajo un error de análisis recurrente se oculta el texto técnico de cada etapa: el
   * fallo no prueba nada sobre el fondo y no es diagnóstico para la persona validadora.
   * La versión, el estado, el código y el nombre/estado de la etapa fallida se conservan.
   */
  readonly errorAnalisisRecurrente = input(false);
  /**
   * Observación de recaptura por foto (una línea por evidencia), calculada en `recaptura.logica.ts`.
   * Sin input (`[]`) el render es idéntico al anterior; la etapa `recaptura` conserva su estado y la
   * falta de resultado por foto queda visible junto a él.
   */
  readonly recapturas = input<readonly LineaRecaptura[]>([]);

  protected readonly etapa = ETIQUETA_ETAPA;
  protected readonly estadoEtapa = ETIQUETA_ESTADO_ETAPA;
  protected readonly motivo = motivoLegible;
  protected readonly capacidad = capacidadLegible;
  protected readonly fecha = formatearFechaHora;
  protected readonly vigente = computed(() => this.lectura().datos?.corridas[0] ?? null);
  protected readonly anteriores = computed(() => this.lectura().datos?.corridas.slice(1) ?? []);
  protected readonly etapas = computed(() => this.lectura().datos?.etapas ?? []);
  protected readonly textoResumen = computed(() => {
    const r = resumenEtapas(this.etapas());
    const partes = [`${r.ok} completadas`, `${r.omitidas} omitidas`];
    if (r.fallidas) partes.push(`${r.fallidas} fallidas`);
    if (r.pendientes) partes.push(`${r.pendientes} pendientes`);
    return `${r.total} etapas: ${partes.join(', ')}.`;
  });

  protected neuro(estado: string): string {
    return ETIQUETA_NEUROCNT[estado] ?? estado;
  }

  protected significado(estado: string): string {
    return (GUIA_ESTADOS_ANALISIS as Readonly<Record<string, { significado: string }>>)[estado]?.significado ?? '';
  }

  /** Etiqueta humana del estado del análisis; un valor fuera del enum se muestra tal cual. */
  protected etiqueta(estado: string): string {
    return (GUIA_ESTADOS_ANALISIS as Readonly<Record<string, { etiqueta: string }>>)[estado]?.etiqueta ?? estado;
  }
}

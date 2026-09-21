import { ChangeDetectionStrategy, Component, computed, input, linkedSignal, output } from '@angular/core';
import type { ScoreCardV3, Senal } from '@contratos/generated/ts/score_card.v3';

import { AvisoComponent } from './aviso.component';
import { formatearNumero } from './formato-es-co';
import {
  ETIQUETA_FAMILIA,
  ETIQUETA_MOTIVO_OMISION,
  evidenciaDeterminante,
  frasePrincipal,
  ordenarPorPenalizacion,
  presentarBanda,
  resumirFamilias,
  variableFamilia,
  verificarAritmetica,
} from './score-card.logica';
import { SignalChipComponent } from './signal-chip.component';

interface VetoVista {
  readonly clave: string;
  readonly valor: number;
  readonly umbral: number;
  readonly tope: number;
  readonly operador: 'gte' | 'lte';
  readonly orden: number | null;
}

interface OmitidaVista {
  readonly clave: string;
  readonly motivo: string;
  readonly orden: number | null;
}

/**
 * `ScoreCard` (§9.1) como boletín: número grande con banda, frase explicada, selector
 * reporte/evidencia, barra apilada por familia, señales por penalización descendente,
 * «Omitidas» y «Vetos» siempre presentes y el pie `Σ contribución = score bruto` verificado con
 * la tolerancia del trigger. Sin calibración nunca se muestra probabilidad.
 */
@Component({
  selector: 'qx-score-card',
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [SignalChipComponent, AvisoComponent],
  host: { 'data-testid': 'score-card' },
  template: `
    <header class="cabecera">
      <div class="total">
        <span class="numero" data-testid="score-total">{{ fmt(card().score, 0) }}</span>
        <span class="sobre">/100</span>
        <span class="banda" [attr.data-tono]="banda().tono" [title]="banda().detalle" data-testid="score-banda">{{ banda().etiqueta }}</span>
      </div>
      <div class="barra" role="img" [attr.aria-label]="descripcionBarra()">
        <span class="relleno" [attr.data-tono]="banda().tono" [style.width.%]="card().score"></span>
        <span class="marca" [style.left.%]="card().umbral_bajo"></span>
        <span class="marca" [style.left.%]="card().umbral_alto"></span>
      </div>
      <p class="frase" data-testid="score-frase">{{ frase() }}</p>
      <dl class="meta">
        <div><dt>Perfil</dt><dd class="mono">{{ card().perfil_clave }}</dd></div>
        <div>
          <dt>Calibración</dt>
          <dd data-testid="score-calibracion">
            @if (card().calibrado) {
              Calibrado
            } @else {
              No calibrado: el score ordena, no es una probabilidad
            }
          </dd>
        </div>
        @if (card().calibrado && card().probabilidad_fraude !== null) {
          <div><dt>Probabilidad de fraude</dt><dd>{{ fmt(card().probabilidad_fraude, 2) }}</dd></div>
        }
        <div><dt>Score bruto</dt><dd>{{ fmt(card().score_bruto, 2) }}</dd></div>
        <div><dt>Señales evaluadas</dt><dd>{{ card().senales_evaluadas }} (catálogo activo: {{ card().senales_catalogo }})</dd></div>
        @if (card().probabilidad_plagio !== null) {
          <div><dt>Plagio (duplicado)</dt><dd>{{ fmt(card().probabilidad_plagio, 2) }}</dd></div>
        }
      </dl>
      @if (card().revision_sugerida) {
        <qx-aviso tono="warning" titulo="Revisión sugerida" testid="aviso-revision-sugerida">
          Las evidencias no se ponen de acuerdo: divergencia de {{ fmt(card().agregacion.divergencia, 1) }} puntos
          sobre un promedio de {{ fmt(card().agregacion.promedio, 1) }}.
        </qx-aviso>
      }
      @if (!aritmetica().cuadra) {
        <qx-aviso tono="danger" titulo="Fallo del sistema: la suma no coincide" testid="aviso-aritmetica">
          El desglose no reproduce el score registrado. No decidas con este score card; informa el expediente (SC-SUMA).
        </qx-aviso>
      }
    </header>

    <div class="selector" role="group" aria-label="Vista del score card">
      <button type="button" [attr.aria-pressed]="seleccion() === null" (click)="elegir(null)" data-testid="score-vista-agregada">
        Reporte (agregado)
      </button>
      @for (ev of card().evidencias; track ev.evidencia_id) {
        <button
          type="button"
          [attr.aria-pressed]="seleccion() === ev.evidencia_id"
          (click)="elegir(ev.evidencia_id)"
          [attr.data-testid]="'score-vista-evidencia-' + ev.orden"
        >
          Evidencia {{ ev.orden }} · {{ fmt(ev.score, 0) }}
          @if (ev.evidencia_id === determinanteId()) {
            <span class="determinante">determinante</span>
          }
        </button>
      }
    </div>

    @if (evidenciaActual(); as ev) {
      <section class="familias" aria-label="Aporte por familia">
        <div class="apilada" role="img" [attr.aria-label]="'Aporte por familia, suma ' + fmt(ev.score_bruto, 2)">
          @for (f of familias(); track f.familia) {
            <span [style.width.%]="f.contribucion" [style.background]="colorFamilia(f.familia)"></span>
          }
        </div>
        <ul class="leyenda">
          @for (f of familias(); track f.familia) {
            <li>
              <span class="muestra" [style.background]="colorFamilia(f.familia)"></span>
              {{ etiquetaFamilia[f.familia] }} · aporta {{ fmt(f.contribucion, 2) }} · penaliza {{ fmt(f.penalizacion, 2) }}
            </li>
          }
        </ul>
      </section>
      <div class="envoltura">
        <table class="tabla" data-testid="tabla-senales">
          <caption class="qx-visually-hidden">Señales de la evidencia {{ ev.orden }} por penalización descendente</caption>
          <thead>
            <tr>
              <th scope="col">Señal</th>
              <th scope="col" class="num">Valor</th>
              <th scope="col" class="num">Puntaje</th>
              <th scope="col" class="num">Peso</th>
              <th scope="col" class="num">Aporta</th>
              <th scope="col" class="num">Penaliza</th>
              <th scope="col">Medición</th>
            </tr>
          </thead>
          <tbody>
            @for (s of senales(); track s.clave) {
              <tr [class.inactiva]="s.estado_evaluacion !== 'evaluada'" data-testid="fila-senal">
                <td>
                  <qx-signal-chip [familia]="s.familia" [clave]="s.clave" />
                  <p class="explicacion">{{ s.explicacion }}</p>
                </td>
                <td class="num">{{ valorCrudo(s) }}</td>
                <td class="num">{{ fmt(s.puntaje, 1) }}</td>
                <td class="num" [title]="'Peso nominal ' + fmt(s.peso_nominal, 3)">{{ fmt(s.peso, 3) }}</td>
                <td class="num">{{ fmt(s.contribucion, 2) }}</td>
                <td class="num penaliza">
                  <span class="mini" [style.width.%]="anchoPenalizacion(s)"></span>{{ fmt(s.penalizacion, 2) }}
                </td>
                <td class="medicion">{{ medicion(s) }}</td>
              </tr>
            }
          </tbody>
          <tfoot>
            <tr>
              <td colspan="7" class="pie" [class.ko]="!aritmeticaActual()?.cuadra" data-testid="score-pie">
                Σ contribución = {{ fmt(aritmeticaActual()?.suma, 2) }} · score bruto = {{ fmt(ev.score_bruto, 2) }}
                @if (aritmeticaActual()?.cuadra) {
                  · cuadra (tolerancia 0,05)
                } @else {
                  · NO cuadra: diferencia {{ fmt(aritmeticaActual()?.diferencia, 2) }}
                }
              </td>
            </tr>
          </tfoot>
        </table>
      </div>
    } @else {
      <section aria-labelledby="sc-agregado">
        <h3 id="sc-agregado" class="subtitulo">Mínimo con consenso</h3>
        <p class="nota">
          El reporte vale lo que su evidencia menos confiable. Promedio {{ fmt(card().agregacion.promedio, 1) }} ·
          divergencia {{ fmt(card().agregacion.divergencia, 1) }}.
        </p>
        <div class="envoltura">
          <table class="tabla" data-testid="tabla-evidencias-score">
            <caption class="qx-visually-hidden">Score por evidencia</caption>
            <thead>
              <tr>
                <th scope="col">Evidencia</th>
                <th scope="col" class="num">Score</th>
                <th scope="col" class="num">Bruto</th>
                <th scope="col">Banda</th>
                <th scope="col" class="num">Señales</th>
                <th scope="col" class="num">Confianza media</th>
                <th scope="col">Σ = bruto</th>
              </tr>
            </thead>
            <tbody>
              @for (ev of card().evidencias; track ev.evidencia_id; let i = $index) {
                <tr>
                  <td>Evidencia {{ ev.orden }}@if (ev.evidencia_id === determinanteId()) { <span class="determinante">determinante</span> }</td>
                  <td class="num">{{ fmt(ev.score, 2) }}</td>
                  <td class="num">{{ fmt(ev.score_bruto, 2) }}</td>
                  <td>{{ bandaDe(ev.score) }}</td>
                  <td class="num">{{ ev.senales_evaluadas }}</td>
                  <td class="num">{{ fmt(ev.confianza_media, 2) }}</td>
                  <td [class.ko]="!aritmetica().evidencias[i]?.cuadra">{{ aritmetica().evidencias[i]?.cuadra ? 'Cuadra' : 'No cuadra' }}</td>
                </tr>
              }
            </tbody>
            <tfoot>
              <tr>
                <td colspan="7" class="pie" [class.ko]="!aritmetica().cuadra" data-testid="score-pie">
                  Score del reporte = mínimo por evidencia ({{ fmt(aritmetica().agregado.minimoScore, 2) }}) ·
                  {{ aritmetica().cuadra ? 'la aritmética cuadra' : 'la aritmética NO cuadra' }}
                </td>
              </tr>
            </tfoot>
          </table>
        </div>
      </section>
    }

    <div class="bloques">
      <section class="bloque" data-testid="score-vetos" aria-labelledby="sc-vetos">
        <h3 id="sc-vetos" class="subtitulo">Vetos</h3>
        @if (vetos().length) {
          <ul>
            @for (v of vetos(); track $index) {
              <li>
                <span class="mono">{{ v.clave }}</span> {{ fmt(v.valor, 2) }} {{ v.operador === 'gte' ? '≥' : '≤' }}
                {{ fmt(v.umbral, 2) }} → tope {{ v.tope }}@if (v.orden !== null) { · evidencia {{ v.orden }} }
              </li>
            }
          </ul>
        } @else {
          <p class="vacio">Ninguno</p>
        }
      </section>
      <section class="bloque" data-testid="score-omitidas" aria-labelledby="sc-omitidas">
        <h3 id="sc-omitidas" class="subtitulo">Omitidas</h3>
        @if (omitidas().length) {
          <ul>
            @for (o of omitidas(); track $index) {
              <li><span class="mono">{{ o.clave }}</span> · {{ o.motivo }}@if (o.orden !== null) { · evidencia {{ o.orden }} }</li>
            }
          </ul>
        } @else {
          <p class="vacio">Ninguna</p>
        }
      </section>
    </div>
  `,
  styles: `
    :host { display: flex; flex-direction: column; gap: var(--qx-space-3); font-size: var(--qx-size-sm); }
    .total { display: flex; align-items: baseline; gap: var(--qx-space-2); flex-wrap: wrap; }
    .numero { font: var(--qx-weight-bold) var(--qx-size-display) / 1 var(--qx-font); color: var(--qx-text); }
    .sobre { color: var(--qx-text-muted); }
    .banda { padding: 2px var(--qx-space-2); border-radius: var(--qx-radius-pill); font-weight: var(--qx-weight-bold); font-size: var(--qx-size-xs); }
    [data-tono='danger'].banda { background: var(--qx-danger-bg); color: var(--qx-danger); }
    [data-tono='warning'].banda { background: var(--qx-warning-bg); color: var(--qx-warning); }
    [data-tono='success'].banda { background: var(--qx-success-bg); color: var(--qx-success); }
    .barra { position: relative; height: 8px; margin-top: var(--qx-space-2); border-radius: var(--qx-radius-pill); background: var(--qx-bg-sunken); }
    .relleno { position: absolute; inset: 0 auto 0 0; border-radius: inherit; }
    .relleno[data-tono='danger'] { background: var(--qx-danger-fill); }
    .relleno[data-tono='warning'] { background: var(--qx-warning-fill); }
    .relleno[data-tono='success'] { background: var(--qx-success-fill); }
    .marca { position: absolute; top: -3px; bottom: -3px; width: 2px; background: var(--qx-text); }
    .frase { margin: var(--qx-space-2) 0 0; color: var(--qx-text); font-size: var(--qx-size-sm); }
    .meta { margin: var(--qx-space-2) 0 0; display: flex; flex-wrap: wrap; gap: var(--qx-space-1) var(--qx-space-4); }
    .meta div { display: flex; gap: var(--qx-space-1); }
    dt { color: var(--qx-text-muted); }
    dd { margin: 0; color: var(--qx-text); }
    .mono { font-family: var(--qx-font-mono); font-size: var(--qx-size-xs); }
    .selector { display: flex; flex-wrap: wrap; gap: var(--qx-space-1); }
    .selector button { min-height: 32px; padding: 0 var(--qx-space-3); border: 1px solid var(--qx-border-soft); border-radius: var(--qx-radius); background: var(--qx-bg); color: var(--qx-text-body); cursor: pointer; font-size: var(--qx-size-sm); }
    .selector button[aria-pressed='true'] { border-color: var(--qx-text-link); color: var(--qx-text-link); font-weight: var(--qx-weight-bold); }
    .determinante { margin-left: var(--qx-space-1); padding: 0 var(--qx-space-1); border-radius: var(--qx-radius-sm); background: var(--qx-info-bg); color: var(--qx-info); font-size: var(--qx-size-xs); }
    .apilada { display: flex; height: 12px; border-radius: var(--qx-radius-sm); overflow: hidden; background: var(--qx-bg-sunken); }
    .leyenda { list-style: none; margin: var(--qx-space-2) 0 0; padding: 0; display: flex; flex-wrap: wrap; gap: var(--qx-space-1) var(--qx-space-3); font-size: var(--qx-size-xs); }
    .muestra { display: inline-block; width: 10px; height: 10px; margin-right: 4px; border-radius: 2px; vertical-align: middle; }
    .envoltura { overflow-x: auto; }
    .tabla { width: 100%; border-collapse: collapse; }
    th, td { padding: var(--qx-space-1) var(--qx-space-2); border-bottom: 1px solid var(--qx-border-soft); text-align: left; vertical-align: top; }
    th { font-size: var(--qx-size-xs); color: var(--qx-text-muted); font-weight: var(--qx-weight-bold); }
    .num { text-align: right; font-variant-numeric: tabular-nums; white-space: nowrap; }
    .inactiva { color: var(--qx-text-muted); }
    .explicacion { margin: 2px 0 0; font-size: var(--qx-size-xs); color: var(--qx-text-body); max-width: 42ch; }
    .penaliza { position: relative; }
    .mini { display: inline-block; height: 6px; margin-right: 4px; border-radius: 2px; background: var(--qx-danger-fill); vertical-align: middle; max-width: 48px; }
    .medicion { font-size: var(--qx-size-xs); }
    .pie { font-weight: var(--qx-weight-bold); color: var(--qx-success); }
    .ko { color: var(--qx-danger); font-weight: var(--qx-weight-bold); }
    .subtitulo { margin: 0; font-size: var(--qx-size-sm); line-height: var(--qx-lh-sm); }
    .nota, .vacio { margin: 0; color: var(--qx-text-muted); }
    .bloques { display: grid; grid-template-columns: repeat(auto-fit, minmax(14rem, 1fr)); gap: var(--qx-space-3); }
    .bloque { padding: var(--qx-space-2) var(--qx-space-3); border-radius: var(--qx-radius); background: var(--qx-bg-subtle); }
    .bloque ul { margin: var(--qx-space-1) 0 0; padding-left: var(--qx-space-4); }
  `,
})
export class ScoreCardComponent {
  readonly card = input.required<ScoreCardV3>();
  /** Evidencia a mostrar; null = vista agregada del reporte. */
  readonly evidenciaId = input<string | null>(null);
  readonly evidenciaCambio = output<string | null>();

  protected readonly fmt = formatearNumero;
  protected readonly etiquetaFamilia = ETIQUETA_FAMILIA;
  protected readonly colorFamilia = variableFamilia;

  protected readonly seleccion = linkedSignal(() => this.evidenciaId());
  protected readonly aritmetica = computed(() => verificarAritmetica(this.card()));
  protected readonly banda = computed(() => presentarBanda(this.card().score, this.card().umbral_bajo, this.card().umbral_alto));
  protected readonly frase = computed(() => frasePrincipal(this.card()));
  protected readonly determinanteId = computed(() => evidenciaDeterminante(this.card())?.evidencia_id ?? null);
  protected readonly evidenciaActual = computed(
    () => this.card().evidencias.find((e) => e.evidencia_id === this.seleccion()) ?? null,
  );
  protected readonly senales = computed(() => ordenarPorPenalizacion(this.evidenciaActual()?.senales ?? []));
  protected readonly familias = computed(() => resumirFamilias(this.evidenciaActual()?.senales ?? []));
  protected readonly maxPenalizacion = computed(() => Math.max(0, ...this.senales().map((s) => s.penalizacion)));
  protected readonly aritmeticaActual = computed(() => {
    const ev = this.evidenciaActual();
    return ev ? (this.aritmetica().evidencias.find((a) => a.evidenciaId === ev.evidencia_id) ?? null) : null;
  });
  protected readonly descripcionBarra = computed(() => {
    const c = this.card();
    return `Score ${formatearNumero(c.score, 1)} de 100; umbral bajo ${formatearNumero(c.umbral_bajo, 0)}, umbral alto ${formatearNumero(c.umbral_alto, 0)}`;
  });

  private readonly ordenPorEvidencia = computed(
    () => new Map(this.card().evidencias.map((e) => [e.evidencia_id, e.orden] as const)),
  );

  protected readonly vetos = computed<VetoVista[]>(() => {
    const ev = this.evidenciaActual();
    if (ev) {
      return ev.vetos.map((v) => ({ clave: v.clave, valor: v.valor, umbral: v.umbral_veto, tope: v.tope_score, operador: v.operador, orden: ev.orden }));
    }
    return this.card().vetos.map((v) => ({
      clave: v.clave,
      valor: v.valor,
      umbral: v.umbral_veto,
      tope: v.tope_score,
      operador: v.operador,
      orden: this.ordenPorEvidencia().get(v.evidencia_id) ?? null,
    }));
  });

  protected readonly omitidas = computed<OmitidaVista[]>(() => {
    const ev = this.evidenciaActual();
    const lista = ev ? ev.omitidas : this.card().omitidas;
    return lista.map((o) => ({ clave: o.clave, motivo: ETIQUETA_MOTIVO_OMISION[o.motivo] ?? o.motivo, orden: ev ? ev.orden : null }));
  });

  protected elegir(evidenciaId: string | null): void {
    this.seleccion.set(evidenciaId);
    this.evidenciaCambio.emit(evidenciaId);
  }

  protected bandaDe(score: number): string {
    return presentarBanda(score, this.card().umbral_bajo, this.card().umbral_alto).etiqueta;
  }

  protected valorCrudo(s: Senal): string {
    if (s.valor !== null) return formatearNumero(s.valor, 3);
    if (s.valor_bool !== null) return s.valor_bool ? 'Sí' : 'No';
    return '—';
  }

  protected medicion(s: Senal): string {
    const confianza = s.confianza !== null ? ` · confianza ${formatearNumero(s.confianza, 2)}` : '';
    if (s.estado_evaluacion === 'evaluada') return `Evaluada${confianza}`;
    // Shadow: el detector se ejecutó y se registra para medirlo, pero no pesa en el score ni en la decisión.
    if (s.estado_evaluacion === 'shadow') return `En observación (no cuenta en el score)${confianza}`;
    const motivo = s.motivo_omision ? ETIQUETA_MOTIVO_OMISION[s.motivo_omision] : 'sin motivo';
    return `${s.estado_evaluacion === 'omitida' ? 'Omitida' : 'Fallida'}: ${motivo}`;
  }

  protected anchoPenalizacion(s: Senal): number {
    const max = this.maxPenalizacion();
    return max > 0 ? Math.round((s.penalizacion / max) * 100) : 0;
  }
}

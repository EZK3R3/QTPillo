import { ChangeDetectionStrategy, Component, computed, input } from '@angular/core';

import { AvisoComponent } from '../../../compartido/ui/aviso.component';
import { formatearNumero } from '../../../compartido/ui/formato-es-co';
import { esEnlaceSeguro } from '../../../compartido/ui/markdown-seguro.component';
import { ETIQUETA_FUENTE, fraseProppuesta, hayGuardrailActivo, type PropuestaClasificacion } from '../propuestas.logica';
import { describirSustento } from './propuestas-video.logica';

/**
 * Una propuesta de clasificación (VLM, motor de reglas o NeuroCNT) dentro de su ficha: la frase llana («Propone esta
 * infracción. Confirma o corrige.» o «Propone no clasificar. Clasifica manualmente si corresponde»), la barra de
 * confianza con su cifra rotulada («Confianza estimada»), los cuatro guardrails siempre visibles, el detalle del motor,
 * el razonamiento y los soportes normativos (enlaces solo `https://`). Nunca una decisión.
 */
@Component({
  selector: 'qx-propuesta',
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [AvisoComponent],
  host: { 'data-testid': 'propuesta', '[attr.data-fuente]': 'propuesta().fuente' },
  template: `
    <p class="frase"><strong>{{ etiquetaFuente[propuesta().fuente] }}</strong> · {{ frase() }}</p>
    <div class="confianza" role="img" [attr.aria-label]="'Confianza ' + fmt(propuesta().confianza, 2)">
      <span class="barra"><span class="lleno" [style.width.%]="propuesta().confianza * 100"></span></span>
      <span class="etiqueta-confianza" data-testid="propuesta-confianza-etiqueta">Confianza estimada</span>
      <span class="cifra" data-testid="propuesta-confianza">{{ fmt(propuesta().confianza, 2) }}</span>
    </div>
    @if (!propuesta().esquemaValido) {
      <qx-aviso tono="warning">La propuesta automática llegó incompleta o con formato inválido; usala solo como pista.</qx-aviso>
    }
    @if (propuesta().motor; as m) {
      <p class="nota">
        La regla consultada {{ m.reglaVerificada === true ? 'está cotejada' : m.reglaVerificada === false ? 'no está cotejada' : 'no tiene cotejo registrado' }};
        según esa regla {{ m.aplica === true ? 'aplica' : m.aplica === false ? 'no aplica' : 'no hay aplicación registrada' }}.
      </p>
    }
    <ul class="guardrails" aria-label="Alertas de la propuesta">
      @for (g of propuesta().guardrails; track g.clave) {
        <li [class.activo]="g.activo">{{ g.etiqueta }}: {{ g.activo ? 'sí' : 'no' }}</li>
      }
    </ul>
    @if (alerta()) {
      <p class="nota alerta">Hay alertas activas: revisa la evidencia antes de confirmar.</p>
    }
    <details>
      <summary>Por qué el análisis sugirió este código</summary>
      <p class="razonamiento">{{ propuesta().razonamiento }}</p>
    </details>
    @if (propuesta().soportes.length) {
      <details>
        <summary>Soportes normativos ({{ propuesta().soportes.length }})</summary>
        <ul class="soportes">
          @for (s of propuesta().soportes; track $index) {
            <li>
              @if (s.url && enlaceSeguro(s.url)) {
                <a [href]="s.url" target="_blank" rel="noopener noreferrer">{{ s.titulo ?? s.referencia ?? s.url }}</a>
              } @else {
                {{ s.titulo ?? s.referencia ?? 'Fuente sin título' }}
              }
              <blockquote>{{ s.fragmento }}</blockquote>
            </li>
          }
        </ul>
      </details>
    }
    @if (propuesta().sustentoVideo; as sustento) {
      <details open>
        <summary>Sustento temporal ({{ sustento.hechos.length }})</summary>
        <p class="nota" data-testid="propuesta-revision-humana">Propuesta para revisión humana; la decisión la toma una persona.</p>
        <ul class="sustento">
          @for (h of sustento.hechos; track $index) {
            <li>
              <strong>{{ h.clave }}</strong> — {{ h.descripcion }} ({{ describir(h) }})
              @if (h.fotogramas.length) {
                <span class="fotogramas"> · {{ h.fotogramas.length }} fotograma(s), t={{ h.fotogramas[0].tMs }} ms</span>
              }
            </li>
          }
        </ul>
        <p class="nota identidad">
          Clip {{ sustento.identidad.reporteId }}
          @if (sustento.identidad.modeloId) { · modelo {{ sustento.identidad.modeloId }} }
          @if (sustento.identidad.backend) { · {{ sustento.identidad.backend }} }
        </p>
      </details>
    }
  `,
  styles: `
    :host { display: block; padding: var(--qx-space-2) var(--qx-space-3); border: 1px solid var(--qx-border-soft); border-radius: var(--qx-radius); background: var(--qx-bg); font-size: var(--qx-size-sm); }
    .frase { margin: 0 0 var(--qx-space-1); color: var(--qx-text); }
    .confianza { display: flex; align-items: center; gap: var(--qx-space-2); margin-bottom: var(--qx-space-1); }
    .barra { flex: 1; max-width: 12rem; height: 6px; border-radius: var(--qx-radius-pill); background: var(--qx-bg-sunken); overflow: hidden; }
    .lleno { display: block; height: 100%; background: var(--qx-blue); }
    .cifra { font-variant-numeric: tabular-nums; font-size: var(--qx-size-xs); color: var(--qx-text-muted); }
    .etiqueta-confianza { font-size: var(--qx-size-xs); color: var(--qx-text-muted); }
    .nota { margin: 0; font-size: var(--qx-size-sm); color: var(--qx-text-muted); }
    .alerta { color: var(--qx-warning); }
    .guardrails, .soportes { list-style: none; margin: var(--qx-space-1) 0 0; padding: 0; }
    .guardrails { display: flex; flex-wrap: wrap; gap: 4px var(--qx-space-2); font-size: var(--qx-size-xs); color: var(--qx-text-muted); }
    .guardrails .activo { color: var(--qx-warning); font-weight: var(--qx-weight-bold); }
    details { margin-top: var(--qx-space-1); }
    summary { cursor: pointer; font-weight: var(--qx-weight-bold); color: var(--qx-text); }
    .razonamiento { margin: var(--qx-space-1) 0 0; white-space: pre-line; }
    .sustento { list-style: none; margin: var(--qx-space-1) 0 0; padding: 0; }
    .sustento li { margin-bottom: 4px; }
    .fotogramas { color: var(--qx-text-muted); font-size: var(--qx-size-xs); }
    .identidad { margin-top: var(--qx-space-1); font-size: var(--qx-size-xs); }
    blockquote { margin: 4px 0 var(--qx-space-2); padding-left: var(--qx-space-2); border-left: 2px solid var(--qx-border); color: var(--qx-text-body); font-size: var(--qx-size-xs); }
    @media (max-width: 767.98px) { summary { padding-block: var(--qx-space-3); } }
  `,
})
export class PropuestaComponent {
  readonly propuesta = input.required<PropuestaClasificacion>();

  protected readonly fmt = formatearNumero;
  protected readonly etiquetaFuente = ETIQUETA_FUENTE;
  protected readonly enlaceSeguro = esEnlaceSeguro;
  protected readonly describir = describirSustento;
  protected readonly frase = computed(() => fraseProppuesta(this.propuesta()));
  protected readonly alerta = computed(() => hayGuardrailActivo(this.propuesta()));
}

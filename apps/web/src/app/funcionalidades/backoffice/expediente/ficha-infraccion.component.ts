import { ChangeDetectionStrategy, Component, computed, input } from '@angular/core';

import { AvisoComponent } from '../../../compartido/ui/aviso.component';
import { formatearNumero } from '../../../compartido/ui/formato-es-co';
import { ETIQUETA_FUENTE } from '../propuestas.logica';
import { descripcionLiteral, ETIQUETA_CATEGORIA_INFRACCION, multa, referenciaCorta, type FichaInfraccion } from './infraccion.logica';
import { PropuestaComponent } from './propuesta.component';
import { describirHecho } from './vehiculo.logica';

/**
 * Ficha de una infracción propuesta (T14): código y literal, descripción oficial, artículo del CNT, categoría, si
 * inmoviliza, multa del año (SMLDV y pesos; «Pendiente de verificación» si el valor no está cotejado), fuente
 * normativa y «¿Por qué se propone?» (propuestas con su confianza, guardrails y soportes, y los hechos visuales que
 * las sustentan). Es una propuesta: la persona confirma o corrige.
 */
@Component({
  selector: 'qx-ficha-infraccion',
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [AvisoComponent, PropuestaComponent],
  host: {
    'data-testid': 'ficha-infraccion',
    '[attr.data-codigo]': 'ficha().codigo ?? "sin-codigo"',
    '[attr.data-confirmada]': 'ficha().confirmada ? "true" : null',
  },
  template: `
    <header class="cabeza">
      <p class="codigo">
        @if (ficha().codigo; as codigo) {
          <span class="mono">{{ codigo }}</span>
          @for (l of ficha().literales; track l) {
            <span class="literal">literal {{ l }}</span>
          }
        } @else {
          Sin código propuesto
        }
      </p>
      @if (ficha().confirmada) {
        <span class="sello-propuesta confirmada" data-testid="ficha-confirmada">Confirmada por validación humana</span>
      } @else {
        <span class="sello-propuesta">Propuesta · no es una decisión</span>
      }
    </header>

    @if (ficha().codigo) {
      @if (ficha().catalogo; as c) {
        <p class="oficial">{{ c.descripcion }}</p>
        @for (l of ficha().literales; track l) {
          @if (literal(l); as texto) {
            <p class="oficial literal-texto"><strong>Literal {{ l }}:</strong> {{ texto }}</p>
          }
        }
        <dl class="datos">
          <div><dt>Artículo</dt><dd>{{ c.articuloCnt ?? '—' }}</dd></div>
          <div><dt>Categoría</dt><dd>{{ c.categoria ? nombreCategoria(c.categoria) : '—' }}</dd></div>
          <div><dt>Inmovilización</dt><dd>{{ c.inmoviliza === null ? '—' : c.inmoviliza ? 'Sí, inmoviliza el vehículo' : 'No inmoviliza' }}</dd></div>
          <div data-testid="ficha-multa">
            <dt>Multa estimada</dt>
            <dd>
              @if (multa(); as m) {
                <span data-testid="ficha-multa-principal">{{ m.smldv }}</span>
                @if (m.cop) {
                  <span class="equivalente" data-testid="ficha-multa-equivalente">Equivalente: {{ m.cop }}</span>
                }
                @if (m.pendiente) {
                  <span class="pendiente" data-testid="ficha-pendiente-verificacion">; valor pendiente de cotejo</span>
                }
              } @else {
                —
              }
            </dd>
          </div>
          <div>
            <dt>Fuente normativa</dt>
            <dd>
              @if (referencia(); as r) {
                <span data-testid="ficha-fuente-corta">{{ r.corta }}</span>
                @if (r.tieneDetalle) {
                  <details data-testid="ficha-fuente-detalle">
                    <summary>Ver referencia completa</summary>
                    <p>{{ r.completa }}</p>
                  </details>
                }
              } @else {
                —
              }
            </dd>
          </div>
        </dl>
        @if (!c.verificado) {
          <p class="pendiente-ficha">El texto de esta ficha aún no está cotejado con la fuente oficial.</p>
        }
      } @else {
        <p class="nota">El código {{ ficha().codigo }} no está en el catálogo oficial cargado: verifícalo antes de confirmarlo.</p>
      }
    }

    @if (!ficha().confirmada) {
      <h3 class="porque">¿Por qué se propone?</h3>
      @if (ficha().propuestas.length > 1) {
        <p class="nota" data-testid="ficha-propuestas-resumen">{{ ficha().propuestas.length }} propuestas: {{ fuentes() }}</p>
      }
    }
    @if (ficha().hechos.length) {
      <ul class="hechos" data-testid="ficha-hechos" aria-label="Hechos visuales que la sustentan">
        @for (h of hechos(); track h.id) {
          <li [attr.data-indeterminado]="h.indeterminado ? 'true' : null">
            <strong>{{ h.nombre }}:</strong> {{ h.valor }}
            <span class="nota">{{ h.regiones ? 'Marcado en ' + h.regiones + (h.regiones === 1 ? ' zona de la imagen' : ' zonas de la imagen') + ' · ' : '' }}confianza estimada {{ fmt(h.confianza, 2) }}</span>
          </li>
        }
      </ul>
    }
    <div class="propuestas">
      @for (p of ficha().propuestas; track p.id) {
        <qx-propuesta [propuesta]="p" />
      }
    </div>
    @if (ficha().codigo === 'C.14' && sinCotejar()) {
      <qx-aviso tono="warning" titulo="Regla sin cotejar">La regla de pico y placa no está verificada: ninguna sanción automática.</qx-aviso>
    }
  `,
  styles: `
    :host { display: flex; flex-direction: column; gap: var(--qx-space-2); padding: var(--qx-space-3); border: 1px solid var(--qx-border-soft); border-left: 3px solid var(--qx-blue); border-radius: var(--qx-radius); background: var(--qx-bg-subtle); font-size: var(--qx-size-sm); }
    .cabeza { display: flex; flex-wrap: wrap; align-items: center; justify-content: space-between; gap: var(--qx-space-2); }
    .codigo { margin: 0; display: flex; flex-wrap: wrap; align-items: baseline; gap: var(--qx-space-2); font-size: var(--qx-size-h3); font-weight: var(--qx-weight-bold); color: var(--qx-text); }
    .mono { font-family: var(--qx-font-mono); }
    .literal { font-size: var(--qx-size-sm); color: var(--qx-text-body); }
    .sello-propuesta { padding: 2px var(--qx-space-2); border-radius: var(--qx-radius-pill); border: 1px dashed var(--qx-border); color: var(--qx-text-muted); font-size: var(--qx-size-xs); font-weight: var(--qx-weight-bold); }
    .confirmada { border-style: solid; border-color: var(--qx-success-fill); background: var(--qx-success-bg); color: var(--qx-success); }
    :host([data-confirmada]) { border-left-color: var(--qx-success-fill); }
    .oficial { margin: 0; color: var(--qx-text); }
    .literal-texto { color: var(--qx-text-body); }
    .datos { display: grid; grid-template-columns: repeat(auto-fit, minmax(11rem, 1fr)); gap: var(--qx-space-1) var(--qx-space-3); margin: 0; }
    dt { color: var(--qx-text-muted); font-size: var(--qx-size-xs); }
    dd { margin: 0; color: var(--qx-text); }
    .pendiente { display: inline-block; margin-left: 4px; padding: 0 6px; border-radius: var(--qx-radius-sm); background: var(--qx-warning-bg); color: var(--qx-warning); font-size: var(--qx-size-xs); font-weight: var(--qx-weight-bold); }
    .equivalente { display: block; font-size: var(--qx-size-xs); color: var(--qx-text-muted); }
    .pendiente-ficha { margin: 0; color: var(--qx-warning); font-size: var(--qx-size-xs); }
    .porque { margin: var(--qx-space-1) 0 0; font-size: var(--qx-size-sm); color: var(--qx-text); }
    .nota { margin: 0; color: var(--qx-text-muted); }
    .hechos { list-style: none; margin: 0; padding: 0; display: grid; gap: 2px; }
    .hechos li { padding-left: var(--qx-space-2); border-left: 2px dashed var(--qx-orange); color: var(--qx-text-body); }
    .hechos li[data-indeterminado] { border-left-color: var(--qx-border); color: var(--qx-text-muted); }
    .propuestas { display: flex; flex-direction: column; gap: var(--qx-space-2); }
  `,
})
export class FichaInfraccionComponent {
  readonly ficha = input.required<FichaInfraccion>();
  readonly sinCotejar = input(false);

  protected readonly fmt = formatearNumero;
  protected readonly multa = computed(() => multa(this.ficha().catalogo));
  protected readonly referencia = computed(() => referenciaCorta(this.ficha().catalogo?.fuenteNormativa ?? null));
  protected readonly fuentes = computed(() => this.ficha().fuentes.map((f) => ETIQUETA_FUENTE[f]).join(', '));
  protected readonly hechos = computed(() =>
    this.ficha().hechos.map((h) => ({ id: h.id, ...describirHecho(h), confianza: h.confianza, regiones: h.regiones.length, indeterminado: h.indeterminado })),
  );

  protected nombreCategoria(categoria: string): string {
    return ETIQUETA_CATEGORIA_INFRACCION[categoria] ?? `Categoría ${categoria}`;
  }

  protected literal(l: string): string | null {
    return descripcionLiteral(this.ficha().catalogo, l);
  }
}

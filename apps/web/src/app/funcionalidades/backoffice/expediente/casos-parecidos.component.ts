import { ChangeDetectionStrategy, Component, computed, effect, inject, input, signal, untracked } from '@angular/core';
import type { CasosParecidosV1 } from '@contratos/generated/ts/casos_parecidos.v1';

import { CasosParecidosService } from '../servicios/casos-parecidos.service';
import {
  AVISO_CASOS_PARECIDOS,
  TITULO_CASOS_PARECIDOS,
  presentarCasosParecidos,
  traducirErrorCasos,
  type CodigoCasos,
} from './casos-parecidos.logica';

type Estado = { readonly fase: 'cargando' } | { readonly fase: 'error'; readonly codigo: CodigoCasos } | { readonly fase: 'listo'; readonly datos: CasosParecidosV1 };

/**
 * Tarjeta «Antecedentes del equipo · no es evidencia» (DA-91, RC-02) en «Infracción y contexto»: cuántos casos
 * parecidos ya decididos hay y qué decidió el equipo, con el nivel de parecido y k a la vista; suprimida, «Aún no hay
 * suficientes casos parecidos». Se lee la primera vez que se abre el apartado (solo lectura, ninguna escritura).
 */
@Component({
  selector: 'qx-casos-parecidos',
  changeDetection: ChangeDetectionStrategy.OnPush,
  host: {
    'data-testid': 'afirmacion-casos-parecidos',
    '[attr.data-nivel]': 'vista()?.nivel ?? null',
    '[attr.data-suprimido]': 'vista() ? (vista()!.suprimido ? "true" : "false") : null',
  },
  template: `
    <p class="titulo">{{ titulo }}</p>
    @if (!disponible) {
      <p class="nota" data-testid="casos-parecidos-no-disponible">Los antecedentes del equipo no están disponibles en este entorno.</p>
    } @else {
      @switch (estado().fase) {
        @case ('cargando') {
          <p class="nota" data-testid="casos-parecidos-cargando">Buscando casos parecidos…</p>
        }
        @case ('error') {
          <p class="nota" role="status" data-testid="casos-parecidos-error">No pudimos consultar los casos parecidos ({{ codigo() }}).</p>
        }
        @default {
          @if (vista(); as v) {
            <p class="principal" data-testid="casos-parecidos-principal">{{ v.principal }}</p>
            <p class="nota">{{ v.detalle }}</p>
            @if (v.lineas.length) {
              <ul>
                @for (l of v.lineas; track l) {
                  <li>{{ l }}</li>
                }
              </ul>
            }
            <p class="nota" data-testid="casos-parecidos-k">{{ v.k }}</p>
            @if (!v.suprimido) {
              <p class="aviso" data-testid="casos-parecidos-aviso">{{ aviso }}</p>
            }
          }
        }
      }
    }
  `,
  styles: `
    :host { display: grid; gap: 2px; margin-bottom: var(--qx-space-3); padding: var(--qx-space-2) var(--qx-space-3); border: 1px dashed var(--qx-border); border-radius: var(--qx-radius); background: var(--qx-bg-subtle); font-size: var(--qx-size-sm); }
    p { margin: 0; }
    .titulo { color: var(--qx-text-muted); font-size: var(--qx-size-xs); font-weight: var(--qx-weight-bold); text-transform: uppercase; letter-spacing: 0.04em; }
    .principal { color: var(--qx-text); font-weight: var(--qx-weight-bold); }
    .nota { color: var(--qx-text-muted); font-size: var(--qx-size-xs); }
    .aviso { color: var(--qx-warning); font-size: var(--qx-size-xs); font-weight: var(--qx-weight-bold); }
    ul { margin: 0; padding-left: var(--qx-space-4); color: var(--qx-text-body); }
  `,
})
export class CasosParecidosComponent {
  readonly reporteId = input.required<string>();
  readonly origen = input<'real' | 'simulado'>('real');

  private readonly servicio = inject(CasosParecidosService);
  protected readonly disponible = this.servicio.disponible;
  protected readonly titulo = TITULO_CASOS_PARECIDOS;
  protected readonly aviso = AVISO_CASOS_PARECIDOS;
  protected readonly estado = signal<Estado>({ fase: 'cargando' });
  protected readonly vista = computed(() => {
    const e = this.estado();
    return e.fase === 'listo' ? presentarCasosParecidos(e.datos) : null;
  });
  protected readonly codigo = computed(() => {
    const e = this.estado();
    return e.fase === 'error' ? e.codigo : null;
  });
  private turno = 0;

  constructor() {
    effect(() => {
      const id = this.reporteId();
      const origen = this.origen();
      untracked(() => void this.cargar(id, origen));
    });
  }

  private async cargar(id: string, origen: 'real' | 'simulado'): Promise<void> {
    if (!this.disponible) return;
    const turno = ++this.turno;
    this.estado.set({ fase: 'cargando' });
    try {
      const datos = await this.servicio.leer(id, origen);
      if (turno === this.turno) this.estado.set({ fase: 'listo', datos });
    } catch (e) {
      if (turno === this.turno) this.estado.set({ fase: 'error', codigo: traducirErrorCasos(e) });
    }
  }
}

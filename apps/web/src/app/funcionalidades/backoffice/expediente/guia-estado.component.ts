import { ChangeDetectionStrategy, Component, computed, input, output, signal } from '@angular/core';
import { NgIcon, provideIcons } from '@ng-icons/core';

import {
  ACLARACION_ACCIONES_POSIBLES,
  ORIENTACION_EVENTOS_PENDIENTES,
  ROTULO_ACCIONES_POSIBLES,
  ROTULO_HITO_PENDIENTE,
  ROTULO_HITO_REGISTRADO,
  guiaEstado,
} from '../../../compartido/estados/estados-guia';
import { ETIQUETA_ACCION_CUSTODIA } from '../../../compartido/ui/evento-custodia.component';
import { ETIQUETA_ACCION } from '../decision.logica';
import { qxGuia, qxHacer, qxNoHacer, qxPendiente } from '../../../compartido/ui/iconos-expediente';

/** Clave de `sessionStorage`: el panel se recuerda abierto o cerrado durante la sesión del navegador. */
export const CLAVE_GUIA_ABIERTA = 'qtpillo.backoffice.guia-estado';

function leerAbierta(): boolean {
  try {
    return sessionStorage.getItem(CLAVE_GUIA_ABIERTA) !== 'cerrada';
  } catch {
    return true;
  }
}

function guardarAbierta(abierta: boolean): void {
  try {
    sessionStorage.setItem(CLAVE_GUIA_ABIERTA, abierta ? 'abierta' : 'cerrada');
  } catch {
    // Sin almacenamiento (modo privado): el panel funciona igual, solo no se recuerda.
  }
}

/**
 * «Guía de este estado» (T08/T14, CA-expediente-jerarquia-visual): lectura progresiva en tres niveles. Siempre
 * visible: el estado con su significado (la advertencia esencial, p. ej. que un resultado favorable no aprueba) y una
 * única entrada para desplegar, más el enlace a la guía completa. Al abrir: «Antes de decidir» con la secuencia y los
 * límites. A demanda: «Se actualizó por», el siguiente paso, las decisiones posibles con su aclaración y los hitos. La
 * plegada/abierta se recuerda por sesión (`sessionStorage`). Enlaza a la guía completa (diálogo con `estados-guia.ts`).
 */
@Component({
  selector: 'qx-guia-estado',
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [NgIcon],
  viewProviders: [provideIcons({ qxHacer, qxNoHacer, qxGuia, qxPendiente })],
  host: { 'data-testid': 'guia-estado', '[attr.data-abierta]': 'abierta()' },
  template: `
    @if (guia(); as g) {
      <div class="cabeza">
        <button type="button" class="alternar" [attr.aria-expanded]="abierta()" aria-controls="guia-estado-cuerpo" (click)="alternar()" data-testid="btn-guia-estado">
          <span class="flecha" aria-hidden="true">{{ abierta() ? '▾' : '▸' }}</span>
          Guía de este estado: <strong>{{ g.etiqueta_personal }}</strong>
        </button>
        <button type="button" class="completa" (click)="abrirGuia.emit()" data-testid="btn-guia-completa">
          <ng-icon name="qxGuia" size="16" strokeWidth="1.5" aria-hidden="true" /> Guía completa de estados y eventos
        </button>
      </div>
      <p class="significado"><strong>Qué está pasando:</strong> {{ g.significado }}</p>
      <div id="guia-estado-cuerpo" class="cuerpo" [hidden]="!abierta()">
        <section class="antes" aria-labelledby="guia-antes-decidir" data-testid="guia-antes-decidir">
          <h3 id="guia-antes-decidir">Antes de decidir</h3>
          <ol data-testid="guia-que-hacer">
            @for (p of g.que_hacer; track p) {
              <li><ng-icon name="qxHacer" size="16" strokeWidth="1.5" aria-hidden="true" />{{ p }}</li>
            }
          </ol>
        </section>
        <section class="no" aria-labelledby="guia-no-hacer" data-testid="guia-que-no-hacer">
          <h3 id="guia-no-hacer">Qué NO hacer</h3>
          <ul>
            @for (p of g.que_no_hacer; track p) {
              <li><ng-icon name="qxNoHacer" size="16" strokeWidth="1.5" aria-hidden="true" />{{ p }}</li>
            }
          </ul>
        </section>
        <details class="detalle-demanda" data-testid="guia-detalle-demanda">
          <summary>Más detalle de este estado</summary>
          <dl class="pie">
            <div><dt>Se actualizó por</dt><dd>{{ g.actualizado_por }}.</dd></div>
            <div data-testid="guia-siguiente-paso"><dt>Siguiente paso</dt><dd>{{ g.siguiente_paso }}</dd></div>
            <div data-testid="guia-acciones">
              <dt>{{ rotuloAcciones }}</dt>
              <dd>
                @for (a of g.acciones_permitidas; track a) {
                  <span class="chip">{{ etiquetaAccion[a] }}</span>
                } @empty {
                  Ninguna: este estado no admite decisión.
                }
                <span class="nota">{{ aclaracionAcciones }}</span>
              </dd>
            </div>
            <div data-testid="guia-eventos">
              <dt>Hitos registrados o que pueden aparecer</dt>
              <dd>
                @for (e of eventos(); track e.accion) {
                  <span class="chip evento" [attr.data-presente]="e.presente" [attr.aria-label]="e.etiqueta + ': ' + (e.presente ? rotuloRegistrado : rotuloPendiente)">
                    <ng-icon [name]="e.presente ? 'qxHacer' : 'qxPendiente'" size="14" strokeWidth="1.5" aria-hidden="true" />{{ (e.presente ? rotuloRegistrado : rotuloPendiente) + ': ' + e.etiqueta }}
                  </span>
                }
                <span class="nota">{{ orientacionEventos }}</span>
              </dd>
            </div>
          </dl>
        </details>
      </div>
    }
  `,
  styles: `
    :host { display: block; margin-bottom: var(--qx-space-3); border: 1px solid var(--qx-border-soft); border-left: 3px solid var(--qx-info-fill); border-radius: var(--qx-radius); background: var(--qx-bg-subtle); }
    .cabeza { display: flex; flex-wrap: wrap; align-items: center; justify-content: space-between; gap: var(--qx-space-1) var(--qx-space-3); padding: var(--qx-space-1) var(--qx-space-3); }
    button { min-height: 32px; border: 0; background: none; cursor: pointer; font: inherit; }
    .alternar { display: inline-flex; align-items: center; gap: 6px; padding: 0; color: var(--qx-text); font-size: var(--qx-size-sm); }
    .completa { display: inline-flex; align-items: center; gap: 4px; padding: 0; color: var(--qx-text-link); font-size: var(--qx-size-sm); text-decoration: underline; }
    .significado { margin: 0; padding: 0 var(--qx-space-3) var(--qx-space-2); font-size: var(--qx-size-sm); color: var(--qx-text-body); }
    .cuerpo { padding: 0 var(--qx-space-3) var(--qx-space-3); font-size: var(--qx-size-sm); color: var(--qx-text-body); }
    .nota { flex-basis: 100%; color: var(--qx-text-muted); font-size: var(--qx-size-xs); }
    /* La secuencia de decisión pesa más que el límite que la acompaña. */
    .antes { margin: 0 0 var(--qx-space-2); }
    .no { margin: 0; }
    h3 { margin: 0 0 var(--qx-space-1); font-size: var(--qx-size-sm); color: var(--qx-success); }
    .no h3 { color: var(--qx-warning); }
    ol, ul { list-style: none; margin: 0; padding: 0; display: grid; gap: 4px; }
    li { display: flex; gap: 6px; align-items: flex-start; }
    li ng-icon { flex: none; margin-top: 2px; color: var(--qx-success); }
    .no li ng-icon { color: var(--qx-warning); }
    .detalle-demanda { margin-top: var(--qx-space-2); }
    .detalle-demanda > summary { display: inline-flex; align-items: center; min-height: 24px; color: var(--qx-text-link); font-size: var(--qx-size-xs); cursor: pointer; }
    .detalle-demanda[open] > summary { margin-bottom: var(--qx-space-1); }
    .pie { display: grid; gap: var(--qx-space-1); margin: 0; }
    .pie div { display: grid; grid-template-columns: minmax(10rem, max-content) 1fr; gap: var(--qx-space-2); }
    dt { color: var(--qx-text-muted); }
    dd { margin: 0; display: flex; flex-wrap: wrap; gap: 4px; }
    .chip { display: inline-flex; align-items: center; gap: 4px; padding: 0 var(--qx-space-2); border-radius: var(--qx-radius-pill); background: var(--qx-bg); border: 1px solid var(--qx-border-soft); font-size: var(--qx-size-xs); color: var(--qx-text); }
    .evento[data-presente='false'] { color: var(--qx-text-muted); border-style: dashed; }
    .evento[data-presente='true'] ng-icon { color: var(--qx-success); }
    @media (max-width: 640px) { .pie div { grid-template-columns: 1fr; gap: 0; } }
    @media (max-width: 767.98px) { button { min-height: var(--qx-tap-min); } }
  `,
})
export class GuiaEstadoComponent {
  readonly estado = input.required<string>();
  /** Acciones de custodia presentes en la cadena del expediente. */
  readonly accionesPresentes = input<readonly string[]>([]);
  readonly abrirGuia = output<void>();

  protected readonly etiquetaAccion = ETIQUETA_ACCION;
  protected readonly rotuloAcciones = ROTULO_ACCIONES_POSIBLES;
  protected readonly aclaracionAcciones = ACLARACION_ACCIONES_POSIBLES;
  protected readonly orientacionEventos = ORIENTACION_EVENTOS_PENDIENTES;
  protected readonly rotuloRegistrado = ROTULO_HITO_REGISTRADO;
  protected readonly rotuloPendiente = ROTULO_HITO_PENDIENTE;
  protected readonly abierta = signal(leerAbierta());
  protected readonly guia = computed(() => guiaEstado(this.estado()));
  protected readonly eventos = computed(() => {
    const presentes = new Set(this.accionesPresentes());
    return (this.guia()?.eventos_custodia ?? []).map((accion) => ({
      accion,
      etiqueta: ETIQUETA_ACCION_CUSTODIA[accion] ?? accion,
      presente: presentes.has(accion),
    }));
  });

  protected alternar(): void {
    const abierta = !this.abierta();
    this.abierta.set(abierta);
    guardarAbierta(abierta);
  }
}

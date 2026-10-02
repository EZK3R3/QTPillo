import { ChangeDetectionStrategy, Component, computed, input, output, signal } from '@angular/core';
import { NgIcon, provideIcons } from '@ng-icons/core';

import { qxAviso, qxChevron, qxInfo } from '../../../compartido/ui/iconos-expediente';
import { definicionGrupo, grupoDeDestino, type IdGrupo } from './grupos.logica';
import { ETIQUETA_ALERTA, type AlertaPrioritaria } from './resumen.logica';

interface ChipVista {
  readonly alerta: AlertaPrioritaria;
  readonly etiqueta: string;
  readonly grupo: IdGrupo | null;
  readonly tituloGrupo: string | null;
}

/**
 * Alertas de la mesa de decisión como chips (DA-88): una señal por chip con texto corto (`ETIQUETA_ALERTA`), su
 * referencia («Evidencia 1», «#7») y el detalle desplegable con la causa y la acción completas, byte a byte como las
 * da `alertasPrimerVistazo`; si el detalle vive en un apartado, «Ver en …» lo abre y le da el foco. El tono es borde,
 * ícono y texto («Requiere atención» / «A tener en cuenta»), nunca solo color. Sin alertas no pinta nada.
 */
@Component({
  selector: 'qx-alertas-chips',
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [NgIcon],
  viewProviders: [provideIcons({ qxAviso, qxInfo, qxChevron })],
  host: { 'data-testid': 'alertas-chips', '[hidden]': '!chips().length' },
  template: `
    @if (chips().length) {
      <h2 class="qx-visually-hidden">Alertas de este expediente</h2>
      <ul class="chips" aria-label="Alertas de este expediente">
        @for (c of chips(); track $index; let i = $index) {
          <li data-testid="alerta-chip" [attr.data-senal]="c.alerta.categoria" [attr.data-requiere]="c.alerta.requiereAtencion ? 'true' : 'false'" [class.abierta]="abierta() === i">
            <button type="button" class="chip" [attr.aria-expanded]="abierta() === i" [attr.aria-controls]="idDetalle(i)" (click)="alternar(i)" [attr.data-testid]="'btn-alerta-' + i">
              <ng-icon [name]="c.alerta.requiereAtencion ? 'qxAviso' : 'qxInfo'" size="16" strokeWidth="1.5" aria-hidden="true" />
              <span class="qx-visually-hidden">{{ c.alerta.requiereAtencion ? 'Requiere atención:' : 'A tener en cuenta:' }}</span>
              {{ c.etiqueta }}
              @if (c.alerta.referencia) {
                <span class="referencia" data-testid="alerta-referencia">{{ c.alerta.referencia }}</span>
              }
              <ng-icon class="chevron" name="qxChevron" size="14" strokeWidth="1.5" aria-hidden="true" />
            </button>
            <div class="detalle" [id]="idDetalle(i)" [hidden]="abierta() !== i" data-testid="alerta-chip-detalle">
              @if (abierta() === i) {
              <p>
                <span class="prefijo" data-testid="alerta-prefijo">{{ c.alerta.requiereAtencion ? 'Requiere atención' : 'A tener en cuenta' }}</span>
                <span class="causa">{{ c.alerta.causa }}</span>
                <span class="separador" aria-hidden="true">—</span>
                <span class="accion">{{ c.alerta.accion }}</span>
                @if (c.alerta.detalle) {
                  <span class="detalle-alerta" data-testid="alerta-detalle">{{ c.alerta.detalle }}</span>
                }
              </p>
              @if (c.grupo; as grupo) {
                <button type="button" class="ir" (click)="irAGrupo.emit(grupo)" [attr.data-testid]="'btn-alerta-ir-' + grupo">Ver en {{ c.tituloGrupo }}</button>
              }
              }
            </div>
          </li>
        }
      </ul>
    }
  `,
  styles: `
    :host { display: block; }
    .chips { list-style: none; margin: 0; padding: 0; display: flex; flex-wrap: wrap; gap: var(--qx-space-1); }
    li { min-width: 0; }
    li.abierta { flex-basis: 100%; }
    .chip {
      display: inline-flex; align-items: center; gap: 4px; min-height: 28px; max-width: 100%; padding: 0 var(--qx-space-2);
      border: 1px solid var(--qx-border); border-radius: var(--qx-radius-pill); background: var(--qx-bg-subtle); color: var(--qx-text);
      font: inherit; font-size: var(--qx-size-xs); font-weight: var(--qx-weight-bold); cursor: pointer;
    }
    [data-requiere='true'] .chip { border-color: var(--qx-danger-fill); background: var(--qx-danger-bg); color: var(--qx-danger); }
    .chip:focus-visible, .ir:focus-visible { outline: none; box-shadow: var(--qx-focus-ring); }
    .referencia { font-weight: var(--qx-weight-regular); }
    .chevron { transition: transform 150ms ease-out; }
    .chip[aria-expanded='true'] .chevron { transform: rotate(90deg); }
    .detalle { margin-top: 4px; padding: var(--qx-space-2) var(--qx-space-3); border: 1px solid var(--qx-border-soft); border-radius: var(--qx-radius); background: var(--qx-bg-subtle); font-size: var(--qx-size-sm); color: var(--qx-text-body); }
    .detalle p { margin: 0; display: flex; flex-wrap: wrap; align-items: baseline; column-gap: 6px; row-gap: 2px; overflow-wrap: anywhere; }
    .prefijo { flex-basis: 100%; font-weight: var(--qx-weight-bold); }
    [data-requiere='true'] .prefijo { color: var(--qx-danger); }
    [data-requiere='false'] .prefijo { color: var(--qx-text-muted); }
    .separador { margin: 0 6px; color: var(--qx-text-muted); }
    .detalle-alerta { color: var(--qx-text-muted); }
    .ir { margin-top: var(--qx-space-1); min-height: 28px; padding: 0; border: 0; background: none; color: var(--qx-text-link); text-decoration: underline; font: inherit; font-size: var(--qx-size-sm); cursor: pointer; }
    @media (prefers-reduced-motion: reduce) { .chevron { transition: none; } }
    @media (max-width: 767.98px) { .chip, .ir { min-height: var(--qx-tap-min); } }
  `,
})
export class AlertasChipsComponent {
  /** Alertas ya filtradas para la mesa (`alertasChips`: sin el desfase, que está en la cabecera). */
  readonly alertas = input<readonly AlertaPrioritaria[]>([]);
  /** Pide abrir el apartado del detalle y llevarle el foco. */
  readonly irAGrupo = output<IdGrupo>();

  protected readonly abierta = signal<number | null>(null);
  protected readonly chips = computed<readonly ChipVista[]>(() =>
    this.alertas().map((alerta) => {
      const grupo = grupoDeDestino(alerta.destino);
      return { alerta, etiqueta: ETIQUETA_ALERTA[alerta.categoria], grupo, tituloGrupo: grupo ? definicionGrupo(grupo).titulo : null };
    }),
  );

  protected idDetalle(i: number): string {
    return `alerta-chip-detalle-${i}`;
  }

  protected alternar(i: number): void {
    this.abierta.set(this.abierta() === i ? null : i);
  }
}

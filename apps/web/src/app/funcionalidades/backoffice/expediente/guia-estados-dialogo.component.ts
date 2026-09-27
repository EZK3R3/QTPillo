import { DIALOG_DATA, Dialog, DialogRef } from '@angular/cdk/dialog';
import { ChangeDetectionStrategy, Component, computed, inject, signal } from '@angular/core';

import {
  ACLARACION_ACCIONES_POSIBLES,
  GUIA_ESTADOS,
  GUIA_ESTADOS_ANALISIS,
  GUIA_EVENTOS_CUSTODIA,
  GUIA_NUNCA,
  ROTULO_ACCIONES_POSIBLES,
  TRANSICIONES,
  etiquetaPersonal,
} from '../../../compartido/estados/estados-guia';
import { BotonComponent } from '../../../compartido/ui/boton.component';
import { ETIQUETA_ACCION_CUSTODIA } from '../../../compartido/ui/evento-custodia.component';
import { ETIQUETA_ACCION } from '../decision.logica';

export type PestanaGuia = 'estados' | 'analisis' | 'eventos' | 'nunca';

export interface DatosGuiaEstados {
  readonly pestana?: PestanaGuia;
  /** Estado a resaltar (el del expediente abierto). */
  readonly estado?: string | null;
}

const PESTANAS: readonly { readonly clave: PestanaGuia; readonly etiqueta: string }[] = [
  { clave: 'estados', etiqueta: 'Estados del reporte' },
  { clave: 'analisis', etiqueta: 'Qué pasó con el análisis' },
  { clave: 'eventos', etiqueta: 'Historial de custodia' },
  { clave: 'nunca', etiqueta: 'Qué no hacer nunca' },
];

const normalizar = (t: string) =>
  t
    .normalize('NFD')
    .replace(/[̀-ͯ]/g, '')
    .toLowerCase();

/**
 * «Guía de estados y eventos» dentro del backoffice (T14): la adaptación operativa de `estados-guia.ts` —el detalle
 * técnico vive en docs/arquitectura/guia-estados.md, que no es navegable desde la app— con búsqueda. Se abre desde la
 * bandeja y desde el expediente; se carga con `import()` solo al pedirla.
 */
@Component({
  selector: 'qx-guia-estados-dialogo',
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [BotonComponent],
  host: { 'data-testid': 'dialogo-guia-estados' },
  template: `
    <div class="cabeza">
      <h2 id="qx-guia-titulo">Guía de estados y eventos</h2>
      <label class="buscar">
        <span class="qx-visually-hidden">Buscar en la guía</span>
        <input type="search" placeholder="Buscar: devolver, duplicado, sello…" [value]="consulta()" (input)="consulta.set(valor($event))" data-testid="input-buscar-guia" />
      </label>
    </div>
    <div class="pestanas" role="tablist" aria-label="Secciones de la guía">
      @for (p of pestanas; track p.clave) {
        <button type="button" role="tab" [id]="'guia-tab-' + p.clave" aria-controls="guia-panel" [attr.aria-selected]="pestana() === p.clave" [attr.data-testid]="'tab-guia-' + p.clave" (click)="pestana.set(p.clave)">
          {{ p.etiqueta }}
        </button>
      }
    </div>
    <div id="guia-panel" class="panel" role="tabpanel" tabindex="0" [attr.aria-labelledby]="'guia-tab-' + pestana()">
      @switch (pestana()) {
        @case ('estados') {
          @for (f of estados(); track f.estado) {
            <article [attr.data-actual]="f.estado === actual() ? 'true' : null" [attr.data-testid]="'guia-fila-' + f.estado">
              <h3>{{ f.etiqueta_personal }} <span class="nota">· el ciudadano ve «{{ f.etiqueta_ciudadana }}»{{ f.estado === actual() ? ' · estado de este expediente' : '' }}</span></h3>
              <p><span class="rot">Qué está pasando:</span> {{ f.significado }}</p>
              <p class="nota">Se actualizó por: {{ f.actualizado_por }}.</p>
              <div class="dos">
                <div><p class="rot ok">Qué hacer</p><ul>@for (x of f.que_hacer; track x) {<li>{{ x }}</li>}</ul></div>
                <div><p class="rot no">Qué NO hacer</p><ul>@for (x of f.que_no_hacer; track x) {<li>{{ x }}</li>}</ul></div>
              </div>
              <p class="nota">
                {{ rotuloAcciones }}: {{ acciones(f.acciones_permitidas) }} · Siguiente paso: {{ f.siguiente_paso }} · Posibles estados siguientes: {{ destinos(f.estado) }}
              </p>
              <p class="nota">{{ aclaracionAcciones }}</p>
            </article>
          } @empty {
            <p class="nota">Nada coincide con la búsqueda.</p>
          }
        }
        @case ('analisis') {
          @for (f of analisis(); track f.estado) {
            <article [attr.data-testid]="'guia-fila-' + f.estado">
              <h3>{{ f.etiqueta }}</h3>
              <p>{{ f.significado }}</p>
              <p><span class="rot ok">Qué hacer:</span> {{ f.que_hacer }}</p>
              <p><span class="rot no">Qué NO hacer:</span> {{ f.que_no_hacer }}</p>
            </article>
          } @empty {
            <p class="nota">Nada coincide con la búsqueda.</p>
          }
        }
        @case ('eventos') {
          @for (f of eventos(); track f.accion) {
            <article [attr.data-testid]="'guia-fila-' + f.accion">
              <h3>{{ etiquetaEvento(f.accion) }}</h3>
              <p><span class="rot ok">Qué ocurrió:</span> {{ f.que_ocurrio }}</p>
              <p><span class="rot ok">Qué comprobar:</span> {{ f.que_comprobar }}</p>
              <p><span class="rot no">Cuándo pedir ayuda:</span> {{ f.cuando_pedir_ayuda }}</p>
            </article>
          } @empty {
            <p class="nota">Nada coincide con la búsqueda.</p>
          }
        }
        @case ('nunca') {
          <ul class="nunca">
            @for (r of nunca(); track r.regla) {
              <li><strong>{{ r.regla }}.</strong> {{ r.porque }}</li>
            } @empty {
              <li class="nota">Nada coincide con la búsqueda.</li>
            }
          </ul>
        }
      }
    </div>
    <div class="acciones">
      <qx-boton variante="secundaria" testid="btn-cerrar-guia" (pulsado)="ref.close()">Cerrar</qx-boton>
    </div>
  `,
  styles: `
    :host { display: flex; flex-direction: column; gap: var(--qx-space-3); width: min(880px, calc(100vw - 2 * var(--qx-space-4))); max-height: calc(100dvh - 2 * var(--qx-space-5)); padding: var(--qx-space-5); border-radius: var(--qx-radius-lg); border: 1px solid var(--qx-border-soft); background: var(--qx-bg); color: var(--qx-text-body); box-shadow: var(--qx-shadow-3); font-size: var(--qx-size-sm); }
    .cabeza { display: flex; flex-wrap: wrap; align-items: center; justify-content: space-between; gap: var(--qx-space-2); }
    h2 { margin: 0; font-size: var(--qx-size-h3); color: var(--qx-text); }
    input { min-height: 36px; width: min(20rem, 100%); padding: 0 var(--qx-space-2); border: 1px solid var(--qx-border); border-radius: var(--qx-radius-sm); background: var(--qx-bg); color: var(--qx-text); font: inherit; }
    .pestanas { display: flex; flex-wrap: wrap; gap: var(--qx-space-1); border-bottom: 1px solid var(--qx-border-soft); }
    [role='tab'] { min-height: 36px; padding: 0 var(--qx-space-3); border: 0; border-bottom: 2px solid transparent; background: none; color: var(--qx-text-body); cursor: pointer; font: inherit; }
    [role='tab'][aria-selected='true'] { border-bottom-color: var(--qx-text-link); color: var(--qx-text-link); font-weight: var(--qx-weight-bold); }
    .panel { overflow: auto; display: flex; flex-direction: column; gap: var(--qx-space-2); }
    article { padding: var(--qx-space-2) var(--qx-space-3); border: 1px solid var(--qx-border-soft); border-radius: var(--qx-radius); background: var(--qx-bg-subtle); }
    article[data-actual] { border-color: var(--qx-text-link); }
    h3 { margin: 0 0 4px; font-size: var(--qx-size-sm); color: var(--qx-text); }
    p { margin: 0 0 4px; }
    .nota { color: var(--qx-text-muted); font-weight: var(--qx-weight-regular); }
    .mono { font-family: var(--qx-font-mono); }
    .rot { font-weight: var(--qx-weight-bold); }
    .ok { color: var(--qx-success); }
    .no { color: var(--qx-warning); }
    .dos { display: grid; grid-template-columns: repeat(auto-fit, minmax(14rem, 1fr)); gap: var(--qx-space-1) var(--qx-space-3); }
    ul { margin: 0 0 4px; padding-left: var(--qx-space-4); }
    .nunca { display: grid; gap: var(--qx-space-1); }
    .acciones { display: flex; justify-content: flex-end; }
  `,
})
export class GuiaEstadosDialogoComponent {
  private readonly datos = inject<DatosGuiaEstados | null>(DIALOG_DATA, { optional: true });
  protected readonly ref = inject(DialogRef);

  protected readonly pestanas = PESTANAS;
  protected readonly rotuloAcciones = ROTULO_ACCIONES_POSIBLES;
  protected readonly aclaracionAcciones = ACLARACION_ACCIONES_POSIBLES;
  protected readonly pestana = signal<PestanaGuia>(this.datos?.pestana ?? 'estados');
  protected readonly actual = signal(this.datos?.estado ?? null);
  protected readonly consulta = signal('');

  private readonly filtro = computed(() => normalizar(this.consulta().trim()));
  private readonly coincide = (...textos: readonly (string | readonly string[])[]) => {
    const q = this.filtro();
    return !q || textos.flat().some((t) => normalizar(t).includes(q));
  };

  protected readonly estados = computed(() =>
    Object.values(GUIA_ESTADOS).filter((f) =>
      this.coincide(f.estado, f.etiqueta_personal, f.etiqueta_ciudadana, f.significado, f.actualizado_por, f.que_hacer, f.que_no_hacer, f.siguiente_paso),
    ),
  );
  protected readonly analisis = computed(() =>
    Object.values(GUIA_ESTADOS_ANALISIS).filter((f) => this.coincide(f.estado, f.etiqueta, f.significado, f.que_hacer, f.que_no_hacer)),
  );
  protected readonly eventos = computed(() =>
    Object.values(GUIA_EVENTOS_CUSTODIA).filter((f) =>
      this.coincide(f.accion, ETIQUETA_ACCION_CUSTODIA[f.accion] ?? '', f.que_ocurrio, f.que_comprobar, f.cuando_pedir_ayuda),
    ),
  );
  protected readonly nunca = computed(() => GUIA_NUNCA.filter((r) => this.coincide(r.regla, r.porque)));

  protected acciones(lista: readonly string[]): string {
    return lista.length ? lista.map((a) => ETIQUETA_ACCION[a as keyof typeof ETIQUETA_ACCION] ?? a).join(', ') : 'ninguna';
  }

  protected destinos(estado: string): string {
    const lista = (TRANSICIONES as Readonly<Record<string, readonly string[]>>)[estado] ?? [];
    return lista.length ? lista.map((e) => etiquetaPersonal(e)).join(', ') : 'ninguno (terminal)';
  }

  protected etiquetaEvento(accion: string): string {
    return ETIQUETA_ACCION_CUSTODIA[accion] ?? accion;
  }

  protected valor(evento: Event): string {
    return (evento.target as HTMLInputElement).value;
  }
}

/** Abre la guía (una sola instancia). Se importa con `import()` desde la bandeja y el expediente. */
export function abrirGuiaEstados(dialog: Dialog, datos: DatosGuiaEstados = {}): void {
  if (dialog.openDialogs.some((d) => d.componentInstance instanceof GuiaEstadosDialogoComponent)) return;
  dialog.open(GuiaEstadosDialogoComponent, {
    data: datos,
    ariaLabelledBy: 'qx-guia-titulo',
    restoreFocus: true,
    backdropClass: 'cdk-overlay-dark-backdrop',
  });
}

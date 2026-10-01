import { ChangeDetectionStrategy, Component, computed, inject, input, signal } from '@angular/core';
import { NgIcon } from '@ng-icons/core';

import { ControlSegmentadoComponent, type OpcionSegmentada } from '../../../compartido/ui/control-segmentado.component';
import { qxCheck, qxLapiz, qxX } from '../../../compartido/ui/iconos-expediente';
import { PlateTagComponent } from '../../../compartido/ui/plate-tag.component';
import { DecisionService, type InfraccionCatalogo } from '../servicios/decision.service';
import { RetroalimentacionEstado } from './retroalimentacion.estado';
import {
  AUTENTICIDADES,
  COLORES,
  COMENTARIO_MAXIMO,
  ETIQUETA_AUTENTICIDAD,
  ETIQUETA_COLOR,
  ETIQUETA_TIPO,
  ETIQUETA_VEREDICTO,
  TIPOS,
  VALORES_HECHO,
  borradorInicial,
  erroresBorrador,
  esPlacaValida,
  normalizarPlaca,
  requiereValor,
  veredictosDe,
  type BorradorRetro,
  type ObjetivoRetro,
  type ValorSistemaRetro,
  type Veredicto,
} from './retroalimentacion.logica';
import { describirHecho } from './vehiculo.logica';

let contador = 0;

/**
 * Controles de retroalimentación de UNA afirmación (DA-83): ✓ («Correcto»), ✗ («Incorrecto») y ✎ («Corregir») abren el
 * editor en línea con el veredicto elegido, el valor corregido según el campo (placa normalizada con su vista previa en
 * `qx-plate-tag` o «Ilegible», tipo, color del vocabulario, marca, código y literal del catálogo vigente, hecho según su
 * tipo o «Indeterminado», autenticidad) y un comentario opcional de hasta 500 caracteres. Solo guarda con
 * «Guardar» (`btn-retro-guardar`); el estado sale por `retro-estado` (aria-live) y el error con su `RET-*`.
 */
@Component({
  selector: 'qx-controles-retro',
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [NgIcon, ControlSegmentadoComponent, PlateTagComponent],
  host: { 'data-testid': 'controles-retro', '[attr.data-campo]': 'objetivo().campo' },
  template: `
    <div class="botones" role="group" [attr.aria-label]="'Opinar sobre ' + rotulo()">
      <button type="button" data-testid="btn-retro-correcto" [attr.aria-label]="'Correcto: ' + rotulo()" title="Correcto" [attr.aria-pressed]="editando() === 'correcto'" (click)="abrir('correcto')">
        <ng-icon [svg]="iconoCheck" size="16" strokeWidth="1.5" aria-hidden="true" />
      </button>
      @if (admiteIncorrecto()) {
        <button type="button" data-testid="btn-retro-incorrecto" [attr.aria-label]="'Incorrecto: ' + rotulo()" title="Incorrecto" [attr.aria-pressed]="editando() === 'incorrecto'" (click)="abrir('incorrecto')">
          <ng-icon [svg]="iconoX" size="16" strokeWidth="1.5" aria-hidden="true" />
        </button>
        <button type="button" data-testid="btn-retro-corregir" [attr.aria-label]="'Corregir: ' + rotulo()" title="Corregir" [attr.aria-pressed]="editando() === 'corregir'" (click)="abrir('corregir')">
          <ng-icon [svg]="iconoLapiz" size="16" strokeWidth="1.5" aria-hidden="true" />
        </button>
      }
      @if (propia(); as p) {
        <span class="mia" data-testid="retro-mi-opinion">Tu opinión: {{ veredicto[p.veredicto] }}</span>
      }
    </div>
    @if (borrador(); as b) {
      <div class="editor" [id]="idEditor" data-testid="editor-retro" role="group" [attr.aria-label]="'Retroalimentación: ' + rotulo()">
        <qx-control-segmentado clave="retro-veredicto" etiqueta="Veredicto" [opciones]="opcionesVeredicto()" [valor]="b.veredicto" (valorChange)="elegirVeredicto($event)" />
        @if (pideValor()) {
          @switch (objetivo().campo) {
            @case ('placa') {
              <label [for]="idEditor + '-placa'">Placa correcta</label>
              <div class="fila">
                <input [id]="idEditor + '-placa'" data-testid="input-retro-placa" maxlength="9" autocomplete="off" spellcheck="false" [disabled]="b.placaIlegible" [value]="b.placa" (input)="poner({ placa: normalizar(valorDe($event)) })" />
                <label class="casilla"><input type="checkbox" data-testid="chk-retro-ilegible" [checked]="b.placaIlegible" (change)="poner({ placaIlegible: marcado($event) })" /> Ilegible</label>
              </div>
              @if (!b.placaIlegible && placaValida()) {
                <span data-testid="retro-placa-vista-previa"><qx-plate-tag [placa]="b.placa" [legible]="true" [enmascarar]="false" /></span>
              }
            }
            @case ('tipo_vehiculo') {
              <label [for]="idEditor + '-valor'">Tipo correcto</label>
              <select [id]="idEditor + '-valor'" data-testid="select-retro-tipo" (change)="elegirTipo(valorDe($event))">
                <option value="" [selected]="!b.tipo">Elige el tipo</option>
                @for (t of tipos; track t) {
                  <option [value]="t" [selected]="b.tipo === t">{{ etiquetaTipo[t] }}</option>
                }
              </select>
            }
            @case ('color') {
              <label [for]="idEditor + '-valor'">Color correcto</label>
              <select [id]="idEditor + '-valor'" data-testid="select-retro-color" (change)="elegirColor(valorDe($event))">
                <option value="" [selected]="!b.color">Elige el color</option>
                @for (c of colores; track c) {
                  <option [value]="c" [selected]="b.color === c">{{ etiquetaColor[c] }}</option>
                }
              </select>
            }
            @case ('marca') {
              <label [for]="idEditor + '-valor'">Marca correcta</label>
              <input [id]="idEditor + '-valor'" data-testid="input-retro-marca" maxlength="30" autocomplete="off" [value]="b.marca" (input)="poner({ marca: valorDe($event) })" />
            }
            @case ('infraccion') {
              <label [for]="idEditor + '-codigo'">Código correcto</label>
              <select [id]="idEditor + '-codigo'" data-testid="select-retro-codigo" (change)="poner({ codigo: valorDe($event) || null, literal: null })">
                <option value="" [selected]="!b.codigo">{{ catalogo().length ? 'Elige un código' : 'Cargando el catálogo…' }}</option>
                @for (i of catalogo(); track i.codigo) {
                  <option [value]="i.codigo" [selected]="b.codigo === i.codigo">{{ i.codigo }} · {{ recortar(i.descripcion) }}</option>
                }
              </select>
              @if (literales().length) {
                <label [for]="idEditor + '-literal'">Literal</label>
                <select [id]="idEditor + '-literal'" data-testid="select-retro-literal" (change)="poner({ literal: valorDe($event) || null })">
                  <option value="" [selected]="!b.literal">Elige un literal</option>
                  @for (l of literales(); track l) {
                    <option [value]="l" [selected]="b.literal === l">{{ l }}</option>
                  }
                </select>
              }
            }
            @case ('hecho_visual') {
              <label [for]="idEditor + '-valor'">Valor correcto</label>
              <div class="fila">
                @if (valoresHecho().length) {
                  <select [id]="idEditor + '-valor'" data-testid="select-retro-hecho" [disabled]="b.hechoIndeterminado" (change)="elegirHecho(valorDe($event))">
                    <option value="" [selected]="b.hecho === null">Elige el valor</option>
                    @for (v of valoresHecho(); track v.valor) {
                      <option [value]="v.valor" [selected]="b.hecho !== null && '' + b.hecho === v.valor">{{ v.etiqueta }}</option>
                    }
                  </select>
                } @else {
                  <input [id]="idEditor + '-valor'" data-testid="input-retro-hecho" type="number" min="0" [disabled]="b.hechoIndeterminado" [value]="b.hecho ?? ''" (input)="poner({ hecho: valorDe($event) === '' ? null : +valorDe($event) })" />
                }
                <label class="casilla"><input type="checkbox" data-testid="chk-retro-indeterminado" [checked]="b.hechoIndeterminado" (change)="poner({ hechoIndeterminado: marcado($event) })" /> Indeterminado</label>
              </div>
            }
            @case ('evaluacion_autenticidad') {
              <label [for]="idEditor + '-valor'">La evidencia es</label>
              <select [id]="idEditor + '-valor'" data-testid="select-retro-autenticidad" (change)="elegirAutenticidad(valorDe($event))">
                <option value="" [selected]="!b.autenticidad">Elige</option>
                @for (a of autenticidades; track a) {
                  <option [value]="a" [selected]="b.autenticidad === a">{{ etiquetaAutenticidad[a] }}</option>
                }
              </select>
            }
          }
        }
        <label [for]="idEditor + '-comentario'">Comentario (opcional)</label>
        <textarea [id]="idEditor + '-comentario'" rows="2" data-testid="input-retro-comentario" [attr.maxlength]="maximo" [value]="b.comentario" (input)="poner({ comentario: valorDe($event) })"></textarea>
        <span class="nota">{{ b.comentario.trim().length }} / {{ maximo }}</span>
        @if (errores().length) {
          <ul class="faltan" data-testid="retro-pendientes">
            @for (e of errores(); track e.mensaje) {
              <li>{{ e.mensaje }}</li>
            }
          </ul>
        }
        <div class="acciones">
          <button type="button" class="secundario" data-testid="btn-retro-cancelar" (click)="cerrar()">Cancelar</button>
          <button type="button" class="primario" data-testid="btn-retro-guardar" [disabled]="errores().length > 0 || estado()?.estado === 'guardando'" (click)="guardar()">Guardar</button>
        </div>
      </div>
    }
    <p class="estado" aria-live="polite" data-testid="retro-estado" [attr.data-estado]="estado()?.estado ?? null">
      @if (estado(); as e) {
        {{ e.mensaje }}
        @if (e.codigo) {
          <span data-testid="retro-error"> ({{ e.codigo }})</span>
        }
      }
    </p>
  `,
  styles: `
    :host { display: block; }
    .botones { display: flex; flex-wrap: wrap; align-items: center; gap: 4px; }
    button, select, input:not([type='checkbox']), textarea { font: inherit; font-size: var(--qx-size-sm); }
    .botones button { display: inline-flex; align-items: center; justify-content: center; min-width: 28px; min-height: 28px; padding: 0; border: 1px solid var(--qx-border-soft); border-radius: var(--qx-radius-sm); background: var(--qx-bg); color: var(--qx-text-link); cursor: pointer; }
    .botones button[aria-pressed='true'] { border-color: var(--qx-text-link); background: var(--qx-bg-subtle); }
    .mia { color: var(--qx-text-muted); font-size: var(--qx-size-xs); }
    qx-control-segmentado { flex-wrap: wrap; max-width: 100%; }
    .editor { display: flex; flex-direction: column; gap: 4px; margin-top: 6px; padding: var(--qx-space-2); border: 1px dashed var(--qx-border); border-radius: var(--qx-radius-sm); background: var(--qx-bg-subtle); }
    label { font-size: var(--qx-size-xs); font-weight: var(--qx-weight-bold); color: var(--qx-text); }
    .fila { display: flex; flex-wrap: wrap; align-items: center; gap: var(--qx-space-2); }
    select, input:not([type='checkbox']), textarea { min-height: 32px; padding: 2px var(--qx-space-2); border: 1px solid var(--qx-border); border-radius: var(--qx-radius-sm); background: var(--qx-bg); color: var(--qx-text); }
    .casilla { display: inline-flex; align-items: center; gap: 4px; font-weight: var(--qx-weight-regular); }
    .nota, .estado { margin: 0; color: var(--qx-text-muted); font-size: var(--qx-size-xs); }
    .estado[data-estado='error'] { color: var(--qx-danger); }
    .faltan { margin: 0; padding-left: var(--qx-space-4); color: var(--qx-warning); font-size: var(--qx-size-xs); }
    .acciones { display: flex; justify-content: flex-end; gap: var(--qx-space-2); }
    .acciones button { min-height: 32px; padding: 0 var(--qx-space-3); border-radius: var(--qx-radius-sm); cursor: pointer; font-weight: var(--qx-weight-bold); }
    .primario { border: 1px solid var(--qx-btn-bg); background: var(--qx-btn-bg); color: var(--qx-btn-fg); }
    .primario:disabled { opacity: 0.55; cursor: not-allowed; }
    .secundario { border: 1px solid var(--qx-text-link); background: none; color: var(--qx-text-link); }
    button:focus-visible, select:focus-visible, input:focus-visible, textarea:focus-visible { outline: none; box-shadow: var(--qx-focus-ring); }
    @media (max-width: 767.98px) { .botones button, .acciones button, select, input:not([type='checkbox']) { min-width: var(--qx-tap-min); min-height: var(--qx-tap-min); } }
  `,
})
export class ControlesRetroComponent {
  readonly objetivo = input.required<ObjetivoRetro>();
  /** Nombre de la afirmación («Placa», «Infracción propuesta»), para los nombres accesibles. */
  readonly rotulo = input.required<string>();
  readonly sistema = input<ValorSistemaRetro | null>(null);

  private readonly retro = inject(RetroalimentacionEstado);
  private readonly decisiones = inject(DecisionService);

  protected readonly iconoCheck = qxCheck;
  protected readonly iconoX = qxX;
  protected readonly iconoLapiz = qxLapiz;
  protected readonly veredicto = ETIQUETA_VEREDICTO;
  protected readonly tipos = TIPOS;
  protected readonly etiquetaTipo = ETIQUETA_TIPO;
  protected readonly colores = COLORES;
  protected readonly etiquetaColor = ETIQUETA_COLOR;
  protected readonly autenticidades = AUTENTICIDADES;
  protected readonly etiquetaAutenticidad = ETIQUETA_AUTENTICIDAD;
  protected readonly maximo = COMENTARIO_MAXIMO;
  protected readonly idEditor = `qx-retro-${++contador}`;

  protected readonly editando = signal<'correcto' | 'incorrecto' | 'corregir' | null>(null);
  protected readonly borrador = signal<BorradorRetro | null>(null);
  protected readonly catalogo = signal<readonly InfraccionCatalogo[]>([]);

  protected readonly propia = computed(() => this.retro.propiaDe(this.objetivo()));
  protected readonly estado = computed(() => this.retro.estadoDe(this.objetivo()));
  protected readonly admiteIncorrecto = computed(() => veredictosDe(this.objetivo().campo).includes('incorrecto'));
  protected readonly opcionesVeredicto = computed<readonly OpcionSegmentada[]>(() =>
    veredictosDe(this.objetivo().campo).map((v) => ({ valor: v, etiqueta: ETIQUETA_VEREDICTO[v] })),
  );
  protected readonly pideValor = computed(() => {
    const b = this.borrador();
    return !!b && requiereValor(this.objetivo().campo, b.veredicto);
  });
  protected readonly placaValida = computed(() => esPlacaValida(this.borrador()?.placa ?? ''));
  protected readonly literales = computed(() => this.catalogo().find((i) => i.codigo === this.borrador()?.codigo)?.literales.map((l) => l.literal) ?? []);
  protected readonly valoresHecho = computed(() => {
    const clave = this.sistema()?.hechoClave ?? '';
    const actual = this.sistema()?.hechoValor;
    const valores = VALORES_HECHO[clave] ?? (typeof actual === 'boolean' ? [true, false] : typeof actual === 'string' ? [actual] : []);
    return valores.map((v) => ({ valor: String(v), etiqueta: describirHecho({ clave, valor: v, indeterminado: false }).valor }));
  });
  protected readonly errores = computed(() => {
    const b = this.borrador();
    return b ? erroresBorrador(this.objetivo().campo, b, (codigo) => this.catalogo().find((i) => i.codigo === codigo)?.literales.map((l) => l.literal) ?? []) : [];
  });

  protected abrir(modo: 'correcto' | 'incorrecto' | 'corregir'): void {
    if (this.editando() === modo) {
      this.cerrar();
      return;
    }
    const campo = this.objetivo().campo;
    const veredicto: Veredicto = modo === 'correcto' ? 'correcto' : modo === 'corregir' && veredictosDe(campo).includes('parcial') ? 'parcial' : 'incorrecto';
    this.editando.set(modo);
    this.borrador.set(borradorInicial(veredicto, this.sistema()));
    if (campo === 'infraccion' && !this.catalogo().length) void this.cargarCatalogo();
  }

  protected cerrar(): void {
    this.editando.set(null);
    this.borrador.set(null);
  }

  protected poner(cambio: Partial<BorradorRetro>): void {
    this.borrador.update((b) => (b ? { ...b, ...cambio } : b));
  }

  protected elegirVeredicto(valor: string): void {
    const v = veredictosDe(this.objetivo().campo).find((x) => x === valor);
    if (v) this.poner({ veredicto: v });
  }

  protected elegirTipo(valor: string): void {
    this.poner({ tipo: TIPOS.find((x) => x === valor) ?? null });
  }

  protected elegirColor(valor: string): void {
    this.poner({ color: COLORES.find((x) => x === valor) ?? null });
  }

  protected elegirAutenticidad(valor: string): void {
    this.poner({ autenticidad: AUTENTICIDADES.find((x) => x === valor) ?? null });
  }

  protected elegirHecho(texto: string): void {
    const valor = texto === '' ? null : texto === 'true' ? true : texto === 'false' ? false : texto;
    this.poner({ hecho: valor });
  }

  protected async guardar(): Promise<void> {
    const b = this.borrador();
    if (!b || this.errores().length) return;
    if (await this.retro.registrar(this.objetivo(), b)) this.cerrar();
  }

  protected normalizar(texto: string): string {
    return normalizarPlaca(texto);
  }

  protected valorDe(evento: Event): string {
    return (evento.target as HTMLInputElement | HTMLSelectElement | HTMLTextAreaElement).value;
  }

  protected marcado(evento: Event): boolean {
    return (evento.target as HTMLInputElement).checked;
  }

  protected recortar(texto: string): string {
    return texto.length > 60 ? `${texto.slice(0, 59)}…` : texto;
  }

  private async cargarCatalogo(): Promise<void> {
    try {
      this.catalogo.set(await this.decisiones.catalogo());
    } catch {
      this.catalogo.set([]);
    }
  }
}

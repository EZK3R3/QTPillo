import { LiveAnnouncer } from '@angular/cdk/a11y';
import { Dialog } from '@angular/cdk/dialog';
import { ChangeDetectionStrategy, Component, ElementRef, Injector, afterNextRender, computed, inject, input, output, signal } from '@angular/core';
import { NgIcon, provideIcons } from '@ng-icons/core';

import { etiquetaPersonal } from '../../compartido/estados/estados-guia';
import { AvisoComponent } from '../../compartido/ui/aviso.component';
import { BotonComponent, MENSAJE_FALTAN_OBLIGATORIOS } from '../../compartido/ui/boton.component';
import { abrirConfirmacion, type FilaResumen } from '../../compartido/ui/dialogo-confirmacion.component';
import { presentarEstado } from '../../compartido/ui/estados';
import { formatearNumero } from '../../compartido/ui/formato-es-co';
import { qxAviso } from '../../compartido/ui/iconos-expediente';
import {
  ACCIONES,
  CATEGORIAS_MOTIVO,
  CATEGORIAS_RECHAZO_SIN_SCORE,
  ETIQUETA_ACCION,
  ETIQUETA_CATEGORIA,
  ErrorDecisionRegistrada,
  MOTIVO_MAXIMO,
  MOTIVO_MINIMO,
  accionesPermitidas,
  construirInsert,
  traducirErrorDecision,
  validarDecision,
  type AccionDecision,
  type BorradorDecision,
  type CategoriaMotivo,
  type ContextoDecision,
} from './decision.logica';
import { abrirHojaDecision } from './decision/hoja-decision.component';
import { ETIQUETA_FIRMA, ETIQUETA_SELLO, type ResultadoDecision } from './decision/puerto-decision';
import { ETIQUETA_FUENTE, codigoConLiteral, propuestaPreferida, type PropuestaClasificacion } from './propuestas.logica';
import { DecisionService, type InfraccionCatalogo, type ReporteEncontrado } from './servicios/decision.service';

/** Lo que el expediente recibe al registrar: la acción y el resultado del puerto (firma, sello, respuesta de la API). */
export interface DecisionRegistradaEvento {
  readonly accion: AccionDecision;
  readonly resultado: ResultadoDecision;
}

interface Resultado {
  readonly tono: 'success' | 'danger';
  readonly titulo: string;
  readonly texto: string;
  readonly registro: ResultadoDecision | null;
}

const TESTID_ACCION: Readonly<Record<AccionDecision, string>> = {
  aprobar: 'btn-aprobar',
  rechazar: 'btn-rechazar',
  devolver: 'btn-devolver',
  marcar_duplicado: 'btn-duplicado',
};

const TECLA_ACCION: Readonly<Record<AccionDecision, string>> = { aprobar: 'a', rechazar: 'r', devolver: 'd', marcar_duplicado: 'u' };

export const AVISO_SIN_FIRMA =
  'Decisión registrada sin firma ni sello porque este entorno no usa la API de custodia. Las decisiones exigen la API: pide a administración activar el adaptador api.';

/**
 * Decisión humana (E8c), siempre visible bajo el expediente en una barra compacta de una fila (DA-87): el título, los
 * avisos como chips cortos («Regla sin cotejar», reporte propio, estado sin decisiones; el texto completo en su globo
 * o como texto accesible) y las cuatro acciones con el mismo peso visual. Al elegir una acción, el formulario se abre
 * en la barra (validado con las reglas de la base, con «Cancelar»); resumen en un diálogo que avisa que la decisión
 * queda en la cadena y no se edita; registro por `PUERTO_DECISION` (DA-22): con `insert` la pantalla dice «sin
 * firma»; con `api` muestra el estado de la firma y del sello; errores traducidos. En móvil (< 768 px) la barra mide
 * menos de 80 px: un botón «Decidir» abre la hoja inferior con las cuatro acciones (`qx-hoja-decision`); los campos
 * miden 44 px. La lógica y el contrato de la decisión no cambian con la presentación.
 */
@Component({
  selector: 'qx-decision',
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [AvisoComponent, BotonComponent, NgIcon],
  viewProviders: [provideIcons({ qxAviso })],
  host: { 'data-testid': 'decision', '[attr.data-formulario]': 'accion() ? "abierto" : null' },
  template: `
    <section class="decision" aria-labelledby="titulo-decision">
      <div class="cabecera">
        <h2 id="titulo-decision">Decisión</h2>
        @if (reglaSinCotejar()) {
          <span class="chip" tabindex="0" data-testid="aviso-regla-sin-cotejar" aria-describedby="dec-regla-detalle">
            <ng-icon name="qxAviso" size="16" strokeWidth="1.5" aria-hidden="true" />Regla sin cotejar
            <span id="dec-regla-detalle" role="tooltip" class="globo">Ninguna sanción automática con una regla no verificada: coteja la norma antes de aprobar.</span>
          </span>
        }
        @if (contexto().esPropio) {
          <span class="chip peligro" role="note" data-testid="aviso-reporte-propio">
            <ng-icon name="qxAviso" size="16" strokeWidth="1.5" aria-hidden="true" /><span class="corto" aria-hidden="true">Reporte propio</span><span class="largo">No puedes decidir sobre un reporte que tú mismo creaste.</span>
          </span>
        }
        @if (!permitidasPorEstado().length) {
          <span class="chip neutro" role="note" data-testid="decision-no-disponible">
            <span class="corto" aria-hidden="true">No admite decisiones</span><span class="largo">El expediente está en «{{ etiquetaEstado() }}»: no admite decisiones.</span>
          </span>
        }
        <div class="acciones" role="group" aria-label="Acción de la decisión">
          @for (a of acciones; track a) {
            <qx-boton
              bloque
              variante="secundaria"
              [deshabilitado]="bloqueada(a)"
              [ocupado]="enviando()"
              [motivo]="motivoAccion(a)"
              [presionado]="accion() === a"
              [atajo]="teclaAccion[a]"
              [testid]="testidAccion[a]"
              (pulsado)="seleccionarAccion(a)"
            >
              {{ etiquetaAccion[a] }} <kbd>{{ teclaAccion[a] }}</kbd>
            </qx-boton>
          }
        </div>
        <div class="decidir-movil">
          <qx-boton bloque testid="btn-decidir-movil" [deshabilitado]="!permitidas().length" [ocupado]="enviando()" [motivo]="motivoDecidir()" (pulsado)="abrirHoja()">
            {{ accion() ? 'Cambiar acción' : 'Decidir' }}
          </qx-boton>
        </div>
      </div>

      @if (accion(); as a) {
        <div class="formulario" data-testid="formulario-decision">
          @switch (a) {
            @case ('aprobar') {
              @if (propuestas().length) {
                <div class="campo">
                  <label for="dec-propuesta">Usar como punto de partida la propuesta de…</label>
                  <select id="dec-propuesta" (change)="elegirPropuesta(valor($event))" data-testid="select-propuesta">
                    <option value="" [selected]="!propuestaId()">Sin propuesta (clasificación manual)</option>
                    @for (p of propuestas(); track p.id) {
                      <option [value]="p.id" [selected]="propuestaId() === p.id">
                        {{ etiquetaFuente[p.fuente] }}: {{ codigoLiteral(p.codigo, p.literal) }} (confianza estimada {{ fmt(p.confianza, 2) }})
                      </option>
                    }
                  </select>
                </div>
              }
              <div class="campo">
                <label for="dec-codigo">Código</label>
                <select id="dec-codigo" (change)="cambiarCodigo(valor($event))" data-testid="select-codigo">
                  <option value="" [selected]="!codigo()">Elige un código</option>
                  @for (i of catalogo(); track i.codigo) {
                    <option [value]="i.codigo" [selected]="codigo() === i.codigo">
                      {{ i.codigo }} · {{ recortar(i.descripcion, 70) }}{{ i.verificado ? '' : ' (sin verificar)' }}
                    </option>
                  }
                </select>
              </div>
              <div class="campo">
                <label for="dec-literal">Literal</label>
                <select id="dec-literal" [disabled]="!literales().length" (change)="cambiarLiteral(valor($event))" data-testid="select-literal">
                  <option value="" [selected]="!literal()">{{ literales().length ? 'Elige un literal' : 'Sin literales en el catálogo' }}</option>
                  @for (l of literales(); track l.literal) {
                    <option [value]="l.literal" [selected]="literal() === l.literal">{{ l.literal }} · {{ recortar(l.descripcion, 60) }}</option>
                  }
                </select>
              </div>
              <label class="casilla" for="dec-confirma">
                <input id="dec-confirma" type="checkbox" [checked]="confirma()" (change)="confirma.set(marcado($event))" data-testid="chk-confirmo-codigo" />
                Confirmo el código y el literal
              </label>
              @if (reglaSinCotejar()) {
                <p class="nota aviso" data-testid="nota-regla-sin-cotejar">Ninguna sanción automática con una regla no verificada: coteja la norma antes de aprobar.</p>
              }
              @if (normaSinVerificar()) {
                <qx-aviso tono="warning" titulo="Norma sin verificar" testid="aviso-norma-sin-verificar">
                  El código o el literal elegido no está verificado en el catálogo.
                </qx-aviso>
              }
              @if (catalogoError()) {
                <qx-aviso tono="danger" testid="aviso-catalogo">No pudimos cargar el catálogo de infracciones (DEC-CATALOGO).</qx-aviso>
              }
            }
            @case ('marcar_duplicado') {
              <div class="campo">
                <label for="dec-duplicado">Expediente original</label>
                <div class="fila-busqueda">
                  <input id="dec-duplicado" type="search" placeholder="QTP-2026-000123" [value]="busquedaDuplicado()" (input)="busquedaDuplicado.set(valor($event))" data-testid="input-duplicado" />
                  <button type="button" class="secundario" (click)="buscarDuplicado()" [disabled]="buscandoDuplicado()" data-testid="btn-buscar-duplicado">Buscar</button>
                </div>
                <p class="ayuda" aria-live="polite">
                  @if (duplicadoDe(); as d) {
                    Original: <span class="mono">{{ d.expediente }}</span> ({{ etiquetaDe(d.estado) }})
                  } @else if (errorDuplicado()) {
                    {{ errorDuplicado() }}
                  }
                </p>
              </div>
            }
            @default {
              <div class="campo">
                <label for="dec-categoria">Categoría del motivo</label>
                <select id="dec-categoria" (change)="cambiarCategoria(valor($event))" data-testid="select-categoria">
                  <option value="" [selected]="!categoria()">Elige una categoría</option>
                  @for (c of categorias(); track c) {
                    <option [value]="c" [selected]="categoria() === c">{{ etiquetaCategoria[c] }}</option>
                  }
                </select>
              </div>
            }
          }

          <div class="campo motivo">
            <label for="dec-motivo">Motivo</label>
            <textarea id="dec-motivo" rows="3" [attr.maxlength]="motivoMaximo" aria-describedby="dec-motivo-contador" [value]="motivo()" (input)="motivo.set(valor($event))" data-testid="input-motivo"></textarea>
            <p id="dec-motivo-contador" class="contador" [class.insuficiente]="largoMotivo() < motivoMinimo">
              {{ largoMotivo() }} / {{ motivoMaximo }} · mínimo {{ motivoMinimo }}
            </p>
          </div>

          @if (errores().length) {
            <ul class="pendientes" aria-label="Falta para registrar la decisión" data-testid="decision-pendientes">
              @for (e of errores(); track e.campo) {
                <li>{{ e.mensaje }}</li>
              }
            </ul>
          }
          <div class="enviar">
            <qx-boton variante="fantasma" testid="btn-cancelar-decision" [deshabilitado]="enviando()" (pulsado)="cancelar()">Cancelar</qx-boton>
            <qx-boton testid="btn-registrar-decision" [deshabilitado]="errores().length > 0" [ocupado]="enviando()" [motivo]="motivoBloqueo()" (pulsado)="registrar()">
              Registrar decisión
            </qx-boton>
          </div>
        </div>
      }

      @if (resultado(); as r) {
        <qx-aviso [tono]="r.tono" [titulo]="r.titulo" testid="decision-resultado">
          {{ r.texto }}
          @if (r.registro; as reg) {
            @if (reg.via === 'api') {
              <span class="estado-registro">
                <span data-testid="decision-firma">{{ etiquetaFirma[reg.firma] }}</span> ·
                <span data-testid="decision-sello">{{ etiquetaSello[reg.sello] }}</span>
              </span>
            }
            <button type="button" class="enlace" (click)="volverBandeja.emit()" data-testid="btn-siguiente-pendiente">Volver a la bandeja: siguiente pendiente</button>
          }
        </qx-aviso>
        @if (r.registro?.via === 'insert') {
          <qx-aviso tono="warning" titulo="Sin firma" testid="aviso-sin-firma">{{ avisoSinFirma }}</qx-aviso>
        }
      }
    </section>
  `,
  styles: `
    .decision { display: flex; flex-direction: column; gap: var(--qx-space-2); }
    .cabecera { display: flex; align-items: center; flex-wrap: wrap; gap: var(--qx-space-2) var(--qx-space-3); }
    h2 { margin: 0; font-size: var(--qx-size-h3); line-height: var(--qx-lh-h3); }
    .chip {
      position: relative; display: inline-flex; align-items: center; gap: 4px; min-height: 28px; padding: 0 var(--qx-space-2);
      border-radius: var(--qx-radius-pill); background: var(--qx-warning-bg); color: var(--qx-warning); font-size: var(--qx-size-xs); font-weight: var(--qx-weight-bold);
    }
    .chip.peligro { background: var(--qx-danger-bg); color: var(--qx-danger); }
    .chip.neutro { background: var(--qx-bg-subtle); color: var(--qx-text-body); }
    .chip:focus-visible { outline: none; box-shadow: var(--qx-focus-ring); }
    .corto { display: none; }
    .globo {
      display: none; position: absolute; bottom: calc(100% + 6px); left: 0; z-index: 30; width: max-content; max-width: 22rem; padding: var(--qx-space-1) var(--qx-space-2);
      border: 1px solid var(--qx-border-soft); border-radius: var(--qx-radius-sm); background: var(--qx-bg); color: var(--qx-text-body); box-shadow: var(--qx-shadow-2);
      font-weight: var(--qx-weight-regular); white-space: normal;
    }
    .chip:hover .globo, .chip:focus .globo { display: block; }
    .acciones { display: grid; grid-template-columns: repeat(4, minmax(8rem, 1fr)); gap: var(--qx-space-2); flex: 1; min-width: min(100%, 34rem); }
    .acciones qx-boton { min-height: var(--qx-tap-min); }
    .decidir-movil { display: none; }
    kbd { margin-left: 4px; padding: 0 4px; border: 1px solid currentColor; border-radius: var(--qx-radius-sm); font-family: var(--qx-font-mono); font-size: var(--qx-size-xs); opacity: 0.8; }
    .nota, .ayuda { margin: 0; font-size: var(--qx-size-sm); color: var(--qx-text-muted); }
    .nota.aviso { color: var(--qx-warning); }
    .formulario { display: grid; grid-template-columns: repeat(auto-fit, minmax(14rem, 1fr)); gap: var(--qx-space-2) var(--qx-space-3); align-items: start; }
    .campo { display: flex; flex-direction: column; gap: 4px; font-size: var(--qx-size-sm); }
    .campo.motivo, .pendientes, .enviar, .nota.aviso { grid-column: 1 / -1; }
    label { font-weight: var(--qx-weight-bold); color: var(--qx-text); font-size: var(--qx-size-sm); }
    select, input[type='search'], textarea { min-height: 36px; padding: 4px var(--qx-space-2); border: 1px solid var(--qx-border); border-radius: var(--qx-radius); background: var(--qx-bg); color: var(--qx-text); font-size: var(--qx-size-sm); }
    textarea { resize: vertical; font-family: var(--qx-font); }
    .casilla { display: flex; align-items: center; gap: var(--qx-space-2); min-height: 36px; }
    .casilla input { width: 18px; height: 18px; }
    .fila-busqueda { display: flex; gap: var(--qx-space-1); }
    .secundario, .enlace { min-height: 36px; padding: 0 var(--qx-space-3); border: 1px solid var(--qx-text-link); border-radius: var(--qx-radius); background: transparent; color: var(--qx-text-link); cursor: pointer; font-weight: var(--qx-weight-bold); }
    .enlace { margin-top: var(--qx-space-1); }
    .estado-registro { display: block; margin-top: var(--qx-space-1); font-weight: var(--qx-weight-bold); }
    .mono { font-family: var(--qx-font-mono); }
    .contador { margin: 0; font-size: var(--qx-size-xs); color: var(--qx-text-muted); }
    .contador.insuficiente { color: var(--qx-warning); }
    .pendientes { margin: 0; padding-left: var(--qx-space-4); font-size: var(--qx-size-xs); color: var(--qx-text-muted); }
    .enviar { display: flex; justify-content: flex-end; gap: var(--qx-space-2); }
    @media (max-width: 767.98px) {
      .cabecera { flex-wrap: nowrap; gap: var(--qx-space-2); }
      h2, .largo { position: absolute; width: 1px; height: 1px; overflow: hidden; clip: rect(0 0 0 0); white-space: nowrap; }
      .acciones { display: none; }
      .decidir-movil { display: block; flex: 1 1 auto; min-width: 0; }
      .chip { flex: none; }
      .corto { display: inline; }
      kbd { display: none; }
      select, input[type='search'], textarea, .casilla, .secundario, .enlace { min-height: var(--qx-tap-min); }
    }
  `,
})
export class DecisionComponent {
  readonly contexto = input.required<ContextoDecision>();
  readonly propuestas = input<readonly PropuestaClasificacion[]>([]);
  readonly reglaSinCotejar = input(false);
  /** Corrección propia vigente de la infracción (retroalimentación): solo precarga el código; nunca se envía sola. */
  readonly codigoSugerido = input<{ readonly codigo: string; readonly literal: string | null } | null>(null);
  readonly registrada = output<DecisionRegistradaEvento>();
  readonly volverBandeja = output<void>();

  private readonly servicio = inject(DecisionService);
  private readonly dialog = inject(Dialog);
  private readonly anunciador = inject(LiveAnnouncer);
  private readonly injector = inject(Injector);
  private readonly host = inject<ElementRef<HTMLElement>>(ElementRef);

  protected readonly acciones = ACCIONES;
  protected readonly etiquetaAccion = ETIQUETA_ACCION;
  protected readonly etiquetaCategoria = ETIQUETA_CATEGORIA;
  protected readonly etiquetaFuente = ETIQUETA_FUENTE;
  protected readonly etiquetaFirma = ETIQUETA_FIRMA;
  protected readonly etiquetaSello = ETIQUETA_SELLO;
  protected readonly avisoSinFirma = AVISO_SIN_FIRMA;
  protected readonly testidAccion = TESTID_ACCION;
  protected readonly teclaAccion = TECLA_ACCION;
  protected readonly motivoMinimo = MOTIVO_MINIMO;
  protected readonly motivoMaximo = MOTIVO_MAXIMO;
  protected readonly fmt = formatearNumero;
  protected readonly codigoLiteral = codigoConLiteral;

  protected readonly catalogo = signal<InfraccionCatalogo[]>([]);
  protected readonly catalogoError = signal(false);
  protected readonly accion = signal<AccionDecision | null>(null);
  protected readonly propuestaId = signal<string | null>(null);
  protected readonly codigo = signal<string | null>(null);
  protected readonly literal = signal<string | null>(null);
  protected readonly confirma = signal(false);
  protected readonly categoria = signal<CategoriaMotivo | null>(null);
  protected readonly busquedaDuplicado = signal('');
  protected readonly buscandoDuplicado = signal(false);
  protected readonly errorDuplicado = signal<string | null>(null);
  protected readonly duplicadoDe = signal<ReporteEncontrado | null>(null);
  protected readonly motivo = signal('');
  protected readonly enviando = signal(false);
  protected readonly resultado = signal<Resultado | null>(null);

  protected readonly permitidas = computed(() => (this.contexto().esPropio ? [] : accionesPermitidas(this.contexto().estado, this.contexto().errorAnalisisRecurrente === true)));
  /** El rechazo sin score solo ofrece las dos categorías que la base le permite. */
  protected readonly categorias = computed<readonly CategoriaMotivo[]>(() =>
    this.accion() === 'rechazar' && (this.contexto().errorAnalisisRecurrente === true || !this.contexto().scoreVigenteId)
      ? CATEGORIAS_RECHAZO_SIN_SCORE
      : CATEGORIAS_MOTIVO,
  );
  /** Acciones que el estado admite (incluida la excepción de rechazo recurrente), sin mezclar la autoría: el estado y la autoría se explican por separado. */
  protected readonly permitidasPorEstado = computed(() => accionesPermitidas(this.contexto().estado, this.contexto().errorAnalisisRecurrente === true));
  protected readonly etiquetaEstado = computed(() => presentarEstado(this.contexto().estado).etiqueta);
  protected readonly infraccion = computed(() => this.catalogo().find((i) => i.codigo === this.codigo()) ?? null);
  protected readonly literales = computed(() => this.infraccion()?.literales ?? []);
  protected readonly largoMotivo = computed(() => this.motivo().trim().length);
  protected readonly borrador = computed<BorradorDecision>(() => ({
    accion: this.accion(),
    codigo: this.codigo(),
    literal: this.literal(),
    literalRequerido: this.literales().length > 0,
    confirmaCodigo: this.confirma(),
    categoria: this.categoria(),
    duplicadoDe: this.duplicadoDe()?.id ?? null,
    motivo: this.motivo(),
    clasificacionIaId: this.propuestaId(),
  }));
  protected readonly errores = computed(() => validarDecision(this.borrador(), this.contexto()));
  protected readonly motivoBloqueo = computed(() => {
    const campos = this.errores().map((e) => e.campo);
    const faltaDato =
      campos.includes('codigo') ||
      campos.includes('literal') ||
      campos.includes('categoria') ||
      (campos.includes('duplicado') && this.duplicadoDe() === null) ||
      (campos.includes('motivo') && this.largoMotivo() < this.motivoMinimo);
    return faltaDato ? MENSAJE_FALTAN_OBLIGATORIOS : null;
  });
  protected readonly normaSinVerificar = computed(() => {
    const infraccion = this.infraccion();
    if (this.accion() !== 'aprobar' || !infraccion) return false;
    const literal = infraccion.literales.find((l) => l.literal === this.literal());
    return !infraccion.verificado || literal?.verificado === false;
  });

  constructor() {
    void this.cargarCatalogo();
  }

  /** Una acción está bloqueada cuando el estado no la admite o el reporte es de quien revisa. */
  protected bloqueada(accion: AccionDecision): boolean {
    return !this.permitidas().includes(accion);
  }

  /**
   * Motivo visible de la acción bloqueada: primero la restricción por estado (nombrando el estado del
   * personal) y luego la autoría; en «Error de análisis» ajeno se indica «Devolver» como alternativa.
   * Sin bloqueo devuelve `null` para no inventar una explicación.
   */
  protected motivoAccion(accion: AccionDecision): string | null {
    if (!this.bloqueada(accion)) return null;
    const motivos: string[] = [];
    if (!this.permitidasPorEstado().includes(accion)) {
      motivos.push(`El expediente está en «${etiquetaPersonal(this.contexto().estado)}»: no admite «${this.etiquetaAccion[accion]}».`);
      if (this.contexto().estado === 'error_analisis' && !this.contexto().esPropio && this.permitidasPorEstado().includes('devolver')) {
        motivos.push('Puedes «Devolver».');
      }
    }
    if (this.contexto().esPropio) {
      motivos.push('No puedes decidir sobre un reporte que tú mismo creaste.');
    }
    return motivos.join(' ');
  }

  /** Motivo del «Decidir» de la barra móvil cuando ninguna acción está disponible. */
  protected readonly motivoDecidir = computed(() => {
    if (this.permitidas().length) return null;
    return this.contexto().esPropio ? 'No puedes decidir sobre un reporte que tú mismo creaste.' : `El expediente está en «${this.etiquetaEstado()}»: no admite decisiones.`;
  });

  /** Móvil: la hoja inferior con las cuatro acciones; elegir una prepara el formulario en la barra. */
  protected async abrirHoja(): Promise<void> {
    if (this.enviando()) return;
    const elegida = await abrirHojaDecision(this.dialog, this.injector, {
      acciones: this.acciones.map((a) => ({ accion: a, etiqueta: ETIQUETA_ACCION[a], bloqueada: this.bloqueada(a), motivo: this.motivoAccion(a) })),
    });
    if (elegida) this.seleccionarAccion(elegida);
  }

  /** «Cancelar»: cierra el formulario sin registrar nada. */
  protected cancelar(): void {
    if (this.enviando()) return;
    this.limpiar();
  }

  /** API de los atajos del expediente (a, r, d, u). */
  seleccionarAccion(accion: AccionDecision): void {
    if (this.bloqueada(accion) || this.enviando()) return;
    this.accion.set(accion);
    this.resultado.set(null);
    if (accion === 'aprobar' && !this.codigo()) this.prellenar();
    afterNextRender(
      () => this.host.nativeElement.querySelector<HTMLElement>('[data-testid="formulario-decision"] select, [data-testid="formulario-decision"] input, [data-testid="formulario-decision"] textarea')?.focus(),
      { injector: this.injector },
    );
  }

  protected valor(evento: Event): string {
    return (evento.target as HTMLInputElement | HTMLSelectElement | HTMLTextAreaElement).value;
  }

  protected marcado(evento: Event): boolean {
    return (evento.target as HTMLInputElement).checked;
  }

  protected recortar(texto: string, largo: number): string {
    return texto.length > largo ? `${texto.slice(0, largo - 1)}…` : texto;
  }

  protected etiquetaDe(estado: string): string {
    return presentarEstado(estado).etiqueta;
  }

  protected elegirPropuesta(id: string): void {
    const propuesta = this.propuestas().find((p) => p.id === id) ?? null;
    this.propuestaId.set(propuesta?.id ?? null);
    if (propuesta?.codigo) {
      this.codigo.set(propuesta.codigo);
      this.literal.set(propuesta.literal);
    }
    this.confirma.set(false);
  }

  protected cambiarCodigo(codigo: string): void {
    this.codigo.set(codigo || null);
    this.literal.set(null);
    this.confirma.set(false);
  }

  protected cambiarLiteral(literal: string): void {
    this.literal.set(literal || null);
    this.confirma.set(false);
  }

  protected cambiarCategoria(categoria: string): void {
    this.categoria.set((CATEGORIAS_MOTIVO as readonly string[]).includes(categoria) ? (categoria as CategoriaMotivo) : null);
  }

  protected async buscarDuplicado(): Promise<void> {
    this.buscandoDuplicado.set(true);
    this.errorDuplicado.set(null);
    this.duplicadoDe.set(null);
    try {
      const encontrado = await this.servicio.buscarPorExpediente(this.busquedaDuplicado(), this.contexto().reporteId);
      if (encontrado) this.duplicadoDe.set(encontrado);
      else this.errorDuplicado.set('No encontramos otro reporte con ese número de expediente.');
    } catch {
      this.errorDuplicado.set('No pudimos buscar el expediente (DEC-BUSQUEDA).');
    } finally {
      this.buscandoDuplicado.set(false);
    }
  }

  protected async registrar(): Promise<void> {
    if (this.enviando() || this.errores().length) return;
    const borrador = this.borrador();
    const accion = borrador.accion;
    if (!accion) return;
    const fila = construirInsert(borrador, this.contexto());
    const sinFirma = this.servicio.via === 'insert';
    const confirmado = await abrirConfirmacion(this.dialog, {
      titulo: `Confirmar: ${ETIQUETA_ACCION[accion]}`,
      filas: this.resumen(borrador),
      aviso: sinFirma
        ? 'Esta decisión queda en la cadena de custodia y no se puede editar. Este entorno no usa la API de custodia, que las decisiones exigen: quedaría sin firma ni sello y la base puede rechazarla.'
        : 'Esta decisión queda registrada en la cadena de custodia, firmada, y no se puede editar.',
      textoConfirmar: `Registrar «${ETIQUETA_ACCION[accion]}»`,
      peligro: accion !== 'aprobar',
    });
    if (!confirmado) return;

    this.enviando.set(true);
    try {
      const registro = await this.servicio.registrar(fila);
      this.resultado.set({
        tono: 'success',
        titulo: 'Decisión registrada',
        texto: `«${ETIQUETA_ACCION[accion]}» quedó en la cadena de custodia.`,
        registro,
      });
      this.anunciador.announce(
        registro.via === 'insert' ? `Decisión registrada sin firma: ${ETIQUETA_ACCION[accion]}` : `Decisión registrada: ${ETIQUETA_ACCION[accion]}. ${ETIQUETA_FIRMA[registro.firma]}.`,
        'polite',
      );
      this.limpiar();
      this.registrada.emit({ accion, resultado: registro });
    } catch (e) {
      const t = e instanceof ErrorDecisionRegistrada ? { codigo: e.codigo, mensaje: e.message } : traducirErrorDecision(e);
      this.resultado.set({
        tono: 'danger',
        titulo: 'No se registró la decisión',
        texto: `No se pudo registrar de forma segura; informa a administración con el código ${t.codigo}.`,
        registro: null,
      });
      this.anunciador.announce(t.mensaje, 'assertive');
    } finally {
      this.enviando.set(false);
    }
  }

  private resumen(b: BorradorDecision): FilaResumen[] {
    const filas: FilaResumen[] = [{ etiqueta: 'Acción', valor: b.accion ? ETIQUETA_ACCION[b.accion] : '' }];
    if (b.accion === 'aprobar') filas.push({ etiqueta: 'Código y literal', valor: codigoConLiteral(b.codigo, b.literal) });
    if (b.categoria && (b.accion === 'rechazar' || b.accion === 'devolver')) {
      filas.push({ etiqueta: 'Categoría', valor: ETIQUETA_CATEGORIA[b.categoria] });
    }
    const original = this.duplicadoDe();
    if (b.accion === 'marcar_duplicado' && original) filas.push({ etiqueta: 'Original', valor: original.expediente });
    const motivo = b.motivo.trim();
    filas.push({ etiqueta: 'Motivo', valor: motivo.length > 160 ? `${motivo.slice(0, 159)}…` : motivo });
    return filas;
  }

  private limpiar(): void {
    this.accion.set(null);
    this.propuestaId.set(null);
    this.codigo.set(null);
    this.literal.set(null);
    this.confirma.set(false);
    this.categoria.set(null);
    this.duplicadoDe.set(null);
    this.busquedaDuplicado.set('');
    this.motivo.set('');
  }

  private prellenar(): void {
    const sugerido = this.codigoSugerido();
    if (sugerido) {
      const coincide = this.propuestas().find((p) => p.codigo === sugerido.codigo && (p.literal ?? null) === sugerido.literal) ?? null;
      this.propuestaId.set(coincide?.id ?? null);
      this.codigo.set(sugerido.codigo);
      this.literal.set(sugerido.literal);
      this.confirma.set(false);
      return;
    }
    const propuesta = propuestaPreferida(this.propuestas());
    if (propuesta?.codigo) {
      this.propuestaId.set(propuesta.id);
      this.codigo.set(propuesta.codigo);
      this.literal.set(propuesta.literal);
    }
    this.confirma.set(false);
  }

  private async cargarCatalogo(): Promise<void> {
    try {
      this.catalogo.set(await this.servicio.catalogo());
      this.catalogoError.set(false);
    } catch {
      this.catalogoError.set(true);
    }
  }
}

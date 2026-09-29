import { LiveAnnouncer } from '@angular/cdk/a11y';
import { Dialog, type DialogRef } from '@angular/cdk/dialog';
import { ChangeDetectionStrategy, Component, computed, inject, input, type Injector } from '@angular/core';
import { RouterLink } from '@angular/router';
import { NgIcon, provideIcons } from '@ng-icons/core';
import { lucideX } from '@ng-icons/lucide';

import { SUPERFICIE, URL_PORTAL } from '../superficie/superficie-activa';
import { TemaService, type PreferenciaTema } from '../tema/tema.service';
import type { CambioPreferencias } from './accesibilidad.logica';
import { ARIA_ATAJOS } from './atajos-lector.logica';
import { qxEnlaceExterno } from './iconos-accesibilidad';
import { LectorPaginaService } from './lector-pagina.service';
import { LectorSeleccionService } from './lector-seleccion.service';
import { VOZ_API_URL } from './motor-qtpillo';
import {
  ANUNCIO_RESTABLECIDO,
  AYUDA_ATAJOS_LECTOR,
  AYUDA_LECTOR,
  AYUDA_SELECCION,
  INTERRUPTORES,
  OPCIONES_MOTOR,
  OPCIONES_TEMA,
  OPCIONES_TEXTO,
  OPCIONES_VELOCIDAD,
  anuncioCambio,
  anuncioTema,
  mensajeLector,
} from './panel-accesibilidad.logica';
import { PanelAccesibilidadService } from './panel-accesibilidad.service';
import { PreferenciasAccesibilidadService } from './preferencias-accesibilidad.service';

/** Id del título del panel en el diálogo (`ariaLabelledBy`); solo hay un diálogo de ajustes a la vez. */
export const ID_TITULO_PANEL = 'qx-titulo-panel-accesibilidad';

/** Clase del panel del overlay: `styles/accesibilidad.css` lo ancla abajo en móvil (hoja inferior). */
export const CLASE_HOJA_PANEL = 'qx-panel-accesibilidad-hoja';

let instancias = 0;

/**
 * Ajustes de accesibilidad (`qx-panel-accesibilidad`): tamaño del texto, contraste alto, espaciado de lectura, subrayar
 * enlaces, reducir movimiento, lectura fácil, lectura en voz alta y tema. Cada control tiene su `label`, el cambio se
 * aplica al momento y lo anuncia `LiveAnnouncer`; «Restablecer» vuelve a los valores iniciales.
 *
 * «Lectura en voz alta» (DA-74, DA-75): la voz (automática, la del dispositivo o la de QTPillo, con la ayuda de qué sale
 * del equipo; el grupo solo existe si el despliegue tiene la voz de QTPillo), la velocidad, «Leer lo que selecciones»,
 * «Escuchar esta página» y «Probar la voz», y una zona `role="status"` con el mensaje honesto de cada estado o aviso
 * del lector (`mensajeLector`). El audio se prepara (`prepararAudio()`) dentro del clic, antes de cualquier espera:
 * los navegadores móviles solo dejan sonar lo que empieza en un gesto de la persona. Inyecta `LectorSeleccionService`
 * para que la casilla de la selección tenga efecto al momento.
 *
 * En el diálogo (`PanelAccesibilidadService`) lleva título, «Cerrar» y el enlace a la declaración de accesibilidad:
 * con el router en `portal` y `todo`; en la superficie `backoffice`, a `PUBLIC_PORTAL_URL/accesibilidad` en otra
 * pestaña (sin esa variable, no hay enlace). Con `incrustado` (página `/accesibilidad`) el título lo pone la página. El
 * anfitrión lleva `data-no-leer`: el lector nunca lee sus controles. Los nombres de los grupos de opciones y los ids son
 * únicos por instancia: el diálogo y la página pueden coexistir.
 */
@Component({
  selector: 'qx-panel-accesibilidad',
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [NgIcon, RouterLink],
  viewProviders: [provideIcons({ lucideX, qxEnlaceExterno })],
  host: { 'data-testid': 'panel-accesibilidad', 'data-no-leer': '', '[class.incrustado]': 'incrustado()' },
  template: `
    @if (!incrustado()) {
      <div class="cabeza">
        <h2 [id]="idTitulo">Ajustes de accesibilidad</h2>
        <button type="button" class="cerrar" aria-label="Cerrar ajustes de accesibilidad" data-testid="btn-cerrar-accesibilidad" (click)="panel.cerrar()">
          <ng-icon name="lucideX" size="24" strokeWidth="1.5" aria-hidden="true" />
        </button>
      </div>
    }
    <p class="nota">Los cambios se aplican al momento y se guardan en este dispositivo.</p>

    <fieldset data-testid="ajuste-texto">
      <legend>Tamaño del texto</legend>
      <div class="opciones">
        @for (opcion of tamanos; track opcion.valor) {
          <label class="opcion">
            <input
              type="radio"
              [name]="prefijo + '-texto'"
              [value]="opcion.valor"
              [checked]="preferencias().texto === opcion.valor"
              [attr.data-testid]="'opcion-texto-' + opcion.valor"
              (change)="cambiar({ texto: opcion.valor })"
            />
            <span>{{ opcion.etiqueta }}</span>
          </label>
        }
      </div>
    </fieldset>

    <ul class="interruptores">
      @for (interruptor of interruptores; track interruptor.id) {
        <li>
          <label class="casilla">
            <input
              type="checkbox"
              [checked]="interruptor.activo(preferencias())"
              [attr.aria-describedby]="prefijo + '-ayuda-' + interruptor.id"
              [attr.data-testid]="'chk-' + interruptor.id"
              (change)="cambiar(interruptor.cambio(marcado($event)))"
            />
            <span>{{ interruptor.etiqueta }}</span>
          </label>
          <p class="ayuda" [id]="prefijo + '-ayuda-' + interruptor.id">{{ interruptor.ayuda }}</p>
        </li>
      }
    </ul>

    <section class="lector" [attr.aria-labelledby]="prefijo + '-lector'" data-testid="ajuste-voz">
      <h3 [id]="prefijo + '-lector'">Lectura en voz alta</h3>
      <p class="ayuda sin-sangria">{{ ayudaLector }}</p>
      @if (conVozQtpillo) {
        <fieldset data-testid="ajuste-motor">
          <legend>Voz</legend>
          <ul class="motores">
            @for (opcion of motores; track opcion.valor) {
              <li>
                <label class="opcion bloque">
                  <input
                    type="radio"
                    [name]="prefijo + '-motor'"
                    [value]="opcion.valor"
                    [checked]="preferencias().voz.motor === opcion.valor"
                    [attr.aria-describedby]="prefijo + '-ayuda-motor-' + opcion.valor"
                    [attr.data-testid]="'opcion-motor-' + opcion.valor"
                    (change)="cambiar({ voz: { motor: opcion.valor } })"
                  />
                  <span>{{ opcion.etiqueta }}</span>
                </label>
                <p class="ayuda" [id]="prefijo + '-ayuda-motor-' + opcion.valor">{{ opcion.ayuda }}</p>
              </li>
            }
          </ul>
        </fieldset>
      }
      <fieldset>
        <legend>Velocidad de la voz</legend>
        <div class="opciones">
          @for (opcion of velocidades; track opcion.valor) {
            <label class="opcion">
              <input
                type="radio"
                [name]="prefijo + '-voz'"
                [value]="opcion.valor"
                [checked]="preferencias().voz.velocidad === opcion.valor"
                [attr.data-testid]="'opcion-voz-' + opcion.id"
                (change)="cambiar({ voz: { velocidad: opcion.valor } })"
              />
              <span>{{ opcion.etiqueta }}</span>
            </label>
          }
        </div>
      </fieldset>
      <div>
        <label class="casilla">
          <input
            type="checkbox"
            [checked]="preferencias().voz.leer_seleccion"
            [attr.aria-describedby]="prefijo + '-ayuda-seleccion'"
            data-testid="chk-leer-seleccion"
            (change)="cambiarSeleccion(marcado($event))"
          />
          <span>Leer lo que selecciones</span>
        </label>
        <p class="ayuda" [id]="prefijo + '-ayuda-seleccion'">{{ ayudaSeleccion }}</p>
      </div>
      <div class="botones">
        <button
          type="button"
          class="boton principal"
          [attr.aria-keyshortcuts]="atajoEscuchar"
          data-testid="btn-escuchar-pagina"
          (click)="escuchar()"
        >
          Escuchar esta página
        </button>
        <button type="button" class="boton" data-testid="btn-probar-voz" (click)="probar()">Probar la voz</button>
      </div>
      <p class="ayuda sin-sangria" data-testid="lector-atajos">{{ ayudaAtajos }}</p>
      <p class="estado-lector" [class.con-mensaje]="!!mensaje()" role="status" data-testid="lector-aviso">{{ mensaje() ?? '' }}</p>
    </section>

    <fieldset data-testid="ajuste-tema">
      <legend>Tema</legend>
      <div class="opciones">
        @for (opcion of temas; track opcion.valor) {
          <label class="opcion">
            <input
              type="radio"
              [name]="prefijo + '-tema'"
              [value]="opcion.valor"
              [checked]="tema.preferencia() === opcion.valor"
              [attr.data-testid]="'opcion-tema-' + opcion.valor"
              (change)="cambiarTema(opcion.valor)"
            />
            <span>{{ opcion.etiqueta }}</span>
          </label>
        }
      </div>
    </fieldset>

    <div class="acciones">
      <button type="button" class="boton" data-testid="btn-restablecer-accesibilidad" (click)="restablecer()">Restablecer</button>
      @if (!incrustado()) {
        @if (declaracionEnPortal) {
          <a [href]="declaracionEnPortal" target="_blank" rel="noopener noreferrer" data-testid="lnk-declaracion-accesibilidad">
            Declaración de accesibilidad
            <ng-icon name="qxEnlaceExterno" size="16" strokeWidth="1.5" aria-hidden="true" />
            <span class="qx-visually-hidden">(abre en otra pestaña)</span>
          </a>
        } @else if (declaracionLocal) {
          <a routerLink="/accesibilidad" data-testid="lnk-declaracion-accesibilidad" (click)="panel.cerrar()">Declaración de accesibilidad</a>
        }
      }
    </div>
  `,
  styles: `
    :host { display: grid; gap: var(--qx-space-4); color: var(--qx-text-body); }
    :host(:not(.incrustado)) {
      box-sizing: border-box; width: min(560px, 100vw); max-height: min(88dvh, 100dvh - 2 * var(--qx-space-4)); overflow: auto;
      padding: var(--qx-space-5); border: 1px solid var(--qx-border-soft); border-radius: var(--qx-radius-lg);
      background: var(--qx-bg); box-shadow: var(--qx-shadow-3);
    }
    @media (max-width: 767px) {
      :host(:not(.incrustado)) { width: 100vw; border-radius: var(--qx-radius-lg) var(--qx-radius-lg) 0 0; padding-bottom: calc(var(--qx-space-5) + env(safe-area-inset-bottom, 0px)); }
    }
    .cabeza { display: flex; align-items: center; justify-content: space-between; gap: var(--qx-space-3); }
    h2 { margin: 0; font-size: var(--qx-size-h3); line-height: var(--qx-lh-h3); }
    h3 { margin: 0; font-size: var(--qx-size-body); line-height: var(--qx-lh-body); }
    .cerrar, .boton {
      display: inline-flex; align-items: center; justify-content: center; min-width: var(--qx-tap-min); min-height: var(--qx-tap-min);
      border: 1px solid var(--qx-border-soft); border-radius: var(--qx-radius); background: transparent; color: var(--qx-text); cursor: pointer;
    }
    .boton { justify-self: start; padding: 0 var(--qx-space-4); font-weight: var(--qx-weight-bold); }
    .boton.principal { border-color: var(--qx-btn-bg); background: var(--qx-btn-bg); color: var(--qx-btn-fg); }
    .botones { display: flex; flex-wrap: wrap; gap: var(--qx-space-2); }
    .lector { display: grid; gap: var(--qx-space-3); }
    .motores { display: grid; gap: var(--qx-space-2); margin: 0; padding: 0; list-style: none; }
    .opcion.bloque { display: flex; }
    .estado-lector { margin: 0; }
    .estado-lector.con-mensaje { padding: var(--qx-space-3); border-radius: var(--qx-radius); background: var(--qx-info-bg); color: var(--qx-text-body); }
    .nota, .ayuda { margin: 0; font-size: var(--qx-size-sm); line-height: var(--qx-lh-sm); color: var(--qx-text-muted); }
    fieldset { margin: 0; padding: 0; border: 0; min-width: 0; }
    legend { padding: 0; margin-bottom: var(--qx-space-2); font-weight: var(--qx-weight-bold); color: var(--qx-text); }
    .opciones { display: flex; flex-wrap: wrap; gap: var(--qx-space-2); }
    .opcion, .casilla { display: inline-flex; align-items: center; gap: var(--qx-space-2); min-height: var(--qx-tap-min); cursor: pointer; }
    .opcion { padding: 0 var(--qx-space-3); border: 1px solid var(--qx-border-soft); border-radius: var(--qx-radius); }
    .opcion:has(:checked) { border-color: var(--qx-text-link); color: var(--qx-text); font-weight: var(--qx-weight-bold); }
    .casilla { font-weight: var(--qx-weight-bold); color: var(--qx-text); }
    input { width: 20px; height: 20px; margin: 0; accent-color: var(--qx-text-link); }
    .interruptores { display: grid; gap: var(--qx-space-3); margin: 0; padding: 0; list-style: none; }
    .ayuda { padding-left: calc(20px + var(--qx-space-2)); }
    .ayuda.sin-sangria { padding-left: 0; }
    .motores .ayuda { padding-left: calc(var(--qx-space-3) + 20px + var(--qx-space-2)); margin-top: var(--qx-space-1); }
    .acciones { display: flex; flex-wrap: wrap; align-items: center; justify-content: space-between; gap: var(--qx-space-3); }
    .acciones a { display: inline-flex; align-items: center; gap: var(--qx-space-1); min-height: var(--qx-tap-min); }
  `,
})
export class PanelAccesibilidadComponent {
  protected readonly panel = inject(PanelAccesibilidadService);
  protected readonly tema = inject(TemaService);
  private readonly ajustes = inject(PreferenciasAccesibilidadService);
  private readonly lector = inject(LectorPaginaService);
  private readonly anunciador = inject(LiveAnnouncer);
  private readonly superficie = inject(SUPERFICIE);
  private readonly urlPortal = inject(URL_PORTAL);

  constructor() {
    // Inyectarlo basta: la casilla «Leer lo que selecciones» tiene efecto al momento, sin recargar.
    inject(LectorSeleccionService);
  }

  /** En la página `/accesibilidad`: sin título ni «Cerrar» (los pone la página). */
  readonly incrustado = input(false);

  protected readonly idTitulo = ID_TITULO_PANEL;
  protected readonly prefijo = `qx-ajustes-${++instancias}`;
  protected readonly tamanos = OPCIONES_TEXTO;
  protected readonly interruptores = INTERRUPTORES;
  protected readonly temas = OPCIONES_TEMA;
  protected readonly velocidades = OPCIONES_VELOCIDAD;
  protected readonly motores = OPCIONES_MOTOR;
  protected readonly ayudaLector = AYUDA_LECTOR;
  protected readonly ayudaAtajos = AYUDA_ATAJOS_LECTOR;
  /** `aria-keyshortcuts` de «Escuchar esta página» (Alt+Mayús+L). */
  protected readonly atajoEscuchar = ARIA_ATAJOS.leer;
  protected readonly ayudaSeleccion = AYUDA_SELECCION;
  protected readonly preferencias = this.ajustes.preferencias;
  /** El despliegue tiene la voz de QTPillo (`PUBLIC_API_URL`): sin ella, solo la del dispositivo y no se elige voz. */
  protected readonly conVozQtpillo = inject(VOZ_API_URL).trim() !== '';
  /** Estado o aviso del lector en palabras: el porqué y qué hacer, o nada. */
  protected readonly mensaje = computed(() => mensajeLector(this.lector.estado(), this.lector.aviso(), { vozQtpillo: this.conVozQtpillo }));

  /** Backoffice: la declaración vive en el portal ciudadano (otra pestaña); sin `PUBLIC_PORTAL_URL`, no hay enlace. */
  protected readonly declaracionEnPortal = this.superficie === 'backoffice' && this.urlPortal ? `${this.urlPortal}/accesibilidad` : null;
  protected readonly declaracionLocal = this.superficie !== 'backoffice';

  /**
   * Empieza a leer la página; en el diálogo, lo cierra en cuanto suena para que se vea lo que se lee (el foco queda en
   * la barra del lector). Si no puede leer, el diálogo sigue abierto con el mensaje.
   */
  protected async escuchar(): Promise<void> {
    this.lector.prepararAudio();
    const estado = await this.lector.leer();
    if (estado === 'leyendo' && !this.incrustado()) this.panel.cerrar();
  }

  /** Una frase de muestra con la voz y la velocidad elegidas; el panel sigue abierto. */
  protected async probar(): Promise<void> {
    this.lector.prepararAudio();
    await this.lector.probarVoz();
  }

  protected marcado(evento: Event): boolean {
    return (evento.target as HTMLInputElement).checked;
  }

  /** Al activarla, el audio se prepara dentro del gesto: la primera selección ya puede sonar. */
  protected cambiarSeleccion(activa: boolean): void {
    if (activa) this.lector.prepararAudio();
    this.cambiar({ voz: { leer_seleccion: activa } });
  }

  protected cambiar(cambio: CambioPreferencias): void {
    const anterior = this.preferencias();
    this.ajustes.actualizar(cambio);
    const frase = anuncioCambio(anterior, this.preferencias());
    if (frase) void this.anunciador.announce(frase, 'polite');
  }

  protected cambiarTema(tema: PreferenciaTema): void {
    this.tema.fijar(tema);
    void this.anunciador.announce(anuncioTema(tema), 'polite');
  }

  protected restablecer(): void {
    this.ajustes.restablecer();
    this.tema.fijar('sistema');
    void this.anunciador.announce(ANUNCIO_RESTABLECIDO, 'polite');
  }
}

/**
 * Abre el panel en un diálogo de la CDK (lo llama `PanelAccesibilidadService`, que carga este módulo con `import()`):
 * foco atrapado, foco inicial en el título, Escape o el fondo lo cierran y el foco vuelve a `origen`. La posición es la
 * del diálogo (centrado); en móvil `CLASE_HOJA_PANEL` lo ancla abajo por CSS. Importa `Dialog` por su nombre: nada de
 * `@angular/cdk/overlay` entero.
 */
export function abrirPanelAccesibilidad(injector: Injector, origen?: HTMLElement): DialogRef<unknown, PanelAccesibilidadComponent> {
  return injector.get(Dialog).open(PanelAccesibilidadComponent, {
    ariaLabelledBy: ID_TITULO_PANEL,
    autoFocus: 'first-heading',
    restoreFocus: origen ?? true,
    backdropClass: 'cdk-overlay-dark-backdrop',
    panelClass: CLASE_HOJA_PANEL,
    maxWidth: '100vw',
  });
}

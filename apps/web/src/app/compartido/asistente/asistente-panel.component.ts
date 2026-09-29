import { CdkTrapFocus } from '@angular/cdk/a11y';
import { DOCUMENT } from '@angular/common';
import {
  ChangeDetectionStrategy,
  Component,
  DestroyRef,
  ElementRef,
  afterNextRender,
  afterRenderEffect,
  computed,
  effect,
  inject,
  input,
  output,
  signal,
  viewChild,
} from '@angular/core';
import { toSignal } from '@angular/core/rxjs-interop';
import { NavigationEnd, Router, RouterLink } from '@angular/router';
import { NgIcon, provideIcons } from '@ng-icons/core';
import { filter, map } from 'rxjs';

import { LectorPaginaService, type EstadoLector } from '../accesibilidad/lector-pagina.service';
import { mensajeLector } from '../accesibilidad/panel-accesibilidad.logica';
import { SUPERFICIE, URL_PORTAL } from '../superficie/superficie-activa';
import { MarkdownSeguroComponent, type PoliticaEnlaces } from '../ui/markdown-seguro.component';
import {
  AVISO_CONTADOR,
  MAXIMO_PREGUNTA,
  TEXTO_HERRAMIENTA,
  destinoDeRuta,
  politicaDeRespuesta,
  rutaDeContexto,
  sugerenciasIniciales,
  textoPlanoDeMarkdown,
  type DestinoAsistente,
  type RespuestaUi,
} from './asistente.logica';
import { AsistenteService } from './asistente.service';
import { ICONOS_PANEL } from './iconos-asistente';

/** Estados del lector en que esta respuesta se está leyendo (o por empezar a sonar). */
const LECTURA_EN_CURSO: readonly EstadoLector[] = ['preparando', 'leyendo', 'en_pausa'];

/** Por qué se cierra el panel: la persona (Esc, «Cerrar», el lanzador) o un enlace interno que navega en móvil. */
export type MotivoCierre = 'usuario' | 'navegacion';

/** Por debajo de este ancho el panel ocupa toda la pantalla, es modal y atrapa el foco. */
export const CONSULTA_MOVIL = '(max-width: 639px)';

const ID_TITULO = 'qx-asistente-titulo';
const ID_PRIVACIDAD = 'qx-asistente-privacidad';
const RUTA_POLITICA = '/privacidad/politica';
const SIN_ENLACES: PoliticaEnlaces = () => null;

/**
 * Una respuesta del asistente (`qx-asistente-respuesta`): Markdown seguro (enlaces solo a las rutas que devolvió el
 * servidor, activos al terminar), indicadores de escritura y de herramienta, aviso «Respuesta de la guía, sin IA»,
 * error con código corto y «Intentar de nuevo», fichas «Ir a …», «Según: …», «Escuchar» (voz local) y «Copiar», y las
 * preguntas de seguimiento de la última respuesta.
 */
@Component({
  selector: 'qx-asistente-respuesta',
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [MarkdownSeguroComponent, NgIcon, RouterLink],
  viewProviders: [provideIcons(ICONOS_PANEL)],
  template: `
    @let r = respuesta();
    <span class="qx-visually-hidden">El asistente:</span>
    @if (r.degradado) {
      <p class="guia" data-testid="asistente-guia-sin-ia">
        <ng-icon name="qxAsistenteInfo" size="16" strokeWidth="1.5" aria-hidden="true" />Respuesta de la guía, sin IA
      </p>
    }
    @if (r.texto) {
      <qx-markdown
        [contenido]="r.texto"
        [politicaEnlaces]="politica()"
        [listasNumeradas]="true"
        testid="asistente-respuesta-texto"
        (rutaSeguida)="rutaSeguida.emit()"
      />
    } @else if (r.estado === 'esperando' || r.estado === 'transmitiendo') {
      <p class="escribiendo" data-testid="asistente-escribiendo">
        <span class="qx-visually-hidden">El asistente está escribiendo</span>
        <span class="puntos" aria-hidden="true"><i></i><i></i><i></i></span>
      </p>
    }
    @if (r.estado === 'herramienta' && r.herramienta) {
      <p class="estado" data-testid="asistente-herramienta">{{ textoHerramienta[r.herramienta] }}</p>
    }
    @if (r.estado === 'detenida') {
      <p class="estado" data-testid="asistente-detenida">Detuviste esta respuesta.</p>
    }
    @if (r.error; as error) {
      <div class="error" data-testid="asistente-error">
        <ng-icon name="qxAsistenteAlerta" size="20" strokeWidth="1.5" aria-hidden="true" />
        <p>{{ error.mensaje }} <span class="codigo">Código {{ error.codigo }}</span></p>
      </div>
    }
    @if (ultima() && (r.estado === 'detenida' || r.error?.reintentable)) {
      <button type="button" class="accion" data-testid="btn-asistente-reintentar" (click)="reintentar.emit()">
        <ng-icon name="qxAsistenteReintentar" size="20" strokeWidth="1.5" aria-hidden="true" />Intentar de nuevo
      </button>
    }
    @if (r.estado === 'completa') {
      @if (fichas().length) {
        <ul class="fichas" aria-label="Páginas sugeridas">
          @for (ficha of fichas(); track $index) {
            <li>
              @if (ficha.destino.tipo === 'ruta') {
                <a class="ficha" [routerLink]="ficha.destino.ruta" data-testid="asistente-enlace" (click)="rutaSeguida.emit()">
                  Ir a {{ ficha.etiqueta }}<ng-icon name="qxAsistenteIr" size="16" strokeWidth="1.5" aria-hidden="true" />
                </a>
              } @else {
                <a class="ficha" [href]="ficha.destino.href" target="_blank" rel="noopener noreferrer" data-testid="asistente-enlace">
                  Ir a {{ ficha.etiqueta }}<ng-icon name="qxAsistenteExterno" size="16" strokeWidth="1.5" aria-hidden="true" />
                  <span class="qx-visually-hidden">(abre en otra pestaña)</span>
                </a>
              }
            </li>
          }
        </ul>
      }
      @if (r.fuentes.length) {
        <p class="fuentes" data-testid="asistente-fuentes">
          <ng-icon name="qxAsistenteFuente" size="16" strokeWidth="1.5" aria-hidden="true" />Según: {{ fuentes() }}
        </p>
      }
      @if (r.texto) {
        <div class="acciones">
          <button type="button" class="accion" [attr.aria-pressed]="leyendo()" data-testid="btn-asistente-escuchar" (click)="escuchar()">
            <ng-icon [name]="leyendo() ? 'qxAsistenteDetener' : 'qxAsistenteEscuchar'" size="20" strokeWidth="1.5" aria-hidden="true" />
            {{ leyendo() ? 'Detener lectura' : 'Escuchar' }}
          </button>
          <button type="button" class="accion" data-testid="btn-asistente-copiar" (click)="copiar()">
            <ng-icon [name]="copiado() === 'si' ? 'qxAsistenteListo' : 'qxAsistenteCopiar'" size="20" strokeWidth="1.5" aria-hidden="true" />
            {{ copiado() === 'si' ? 'Copiado' : 'Copiar' }}
          </button>
        </div>
        @if (avisoVoz() || copiado() === 'no') {
          <p class="estado" role="status" data-testid="asistente-aviso-accion">{{ avisoVoz() ?? 'No pudimos copiar la respuesta en este navegador.' }}</p>
        }
      }
      @if (ultima() && r.sugerencias.length) {
        <ul class="sugerencias" aria-label="Preguntas de seguimiento">
          @for (sugerencia of r.sugerencias; track $index) {
            <li>
              <button type="button" [attr.data-testid]="'asistente-seguimiento-' + $index" (click)="sugerir.emit(sugerencia)">{{ sugerencia }}</button>
            </li>
          }
        </ul>
      }
    }
  `,
  styles: `
    :host { display: grid; gap: var(--qx-space-2); max-width: 100%; }
    qx-markdown { overflow-wrap: anywhere; }
    .guia, .estado, .fuentes { display: flex; align-items: center; gap: var(--qx-space-1); margin: 0; font-size: var(--qx-size-sm); color: var(--qx-text-muted); }
    .guia { justify-self: start; padding: 2px var(--qx-space-2); border-radius: var(--qx-radius-pill); background: var(--qx-info-bg); color: var(--qx-info); font-weight: var(--qx-weight-bold); }
    .fuentes { align-items: flex-start; }
    .escribiendo { margin: 0; min-height: 24px; display: flex; align-items: center; }
    .puntos { display: inline-flex; gap: 4px; }
    .puntos i { width: 8px; height: 8px; border-radius: 50%; background: var(--qx-text-muted); animation: qx-latido 1.2s ease-in-out infinite; }
    .puntos i:nth-child(2) { animation-delay: 0.2s; }
    .puntos i:nth-child(3) { animation-delay: 0.4s; }
    @keyframes qx-latido { 0%, 80%, 100% { opacity: 0.3; } 40% { opacity: 1; } }
    @media (prefers-reduced-motion: reduce) { .puntos i { animation: none; opacity: 0.7; } }
    :host-context([data-movimiento='reducido']) .puntos i { animation: none; opacity: 0.7; }
    .error { display: flex; gap: var(--qx-space-2); align-items: flex-start; padding: var(--qx-space-2) var(--qx-space-3); border-radius: var(--qx-radius); background: var(--qx-danger-bg); color: var(--qx-danger); }
    .error p { margin: 0; color: inherit; }
    .codigo { font-size: var(--qx-size-sm); white-space: nowrap; }
    ul { display: flex; flex-wrap: wrap; gap: var(--qx-space-2); margin: 0; padding: 0; list-style: none; }
    .ficha, .accion, .sugerencias button {
      display: inline-flex; align-items: center; gap: var(--qx-space-1); min-height: var(--qx-tap-min); padding: 0 var(--qx-space-3);
      border: 1px solid var(--qx-border); border-radius: var(--qx-radius-pill); background: var(--qx-bg); color: var(--qx-text-link);
      font-weight: var(--qx-weight-bold); text-decoration: none; cursor: pointer; text-align: left;
    }
    .ficha:hover, .accion:hover, .sugerencias button:hover { background: var(--qx-bg-subtle); }
    .accion { justify-self: start; font-weight: var(--qx-weight-regular); color: var(--qx-text-body); }
    .acciones { display: flex; flex-wrap: wrap; gap: var(--qx-space-2); }
    .sugerencias button { font-weight: var(--qx-weight-regular); padding-block: var(--qx-space-1); }
  `,
})
export class AsistenteRespuestaComponent {
  readonly respuesta = input.required<RespuestaUi>();
  /** Solo la última respuesta ofrece reintentar y preguntas de seguimiento. */
  readonly ultima = input(false);
  readonly sugerir = output<string>();
  readonly reintentar = output<void>();
  /** La persona siguió un enlace interno (el panel se cierra en móvil). */
  readonly rutaSeguida = output<void>();

  private readonly lector = inject(LectorPaginaService);
  private readonly superficie = inject(SUPERFICIE);
  private readonly urlPortal = inject(URL_PORTAL);
  protected readonly textoHerramienta = TEXTO_HERRAMIENTA;

  /** Enlaces del texto: solo los de `fin.enlaces` y la verificación de un expediente, cuando la respuesta terminó. */
  protected readonly politica = computed<PoliticaEnlaces>(() => {
    const r = this.respuesta();
    return r.estado === 'completa'
      ? politicaDeRespuesta(
          r.enlaces.map((e) => e.ruta),
          this.superficie,
          this.urlPortal,
        )
      : SIN_ENLACES;
  });
  protected readonly fichas = computed(() =>
    this.respuesta().enlaces.flatMap((e) => {
      const destino: DestinoAsistente | null = destinoDeRuta(e.ruta, this.superficie, this.urlPortal);
      return destino ? [{ etiqueta: e.etiqueta, destino }] : [];
    }),
  );
  protected readonly fuentes = computed(() =>
    this.respuesta()
      .fuentes.map((f) => f.titulo)
      .join(' · '),
  );

  /** Esta respuesta se está leyendo en voz alta. */
  protected readonly leyendo = signal(false);
  protected readonly avisoVoz = signal<string | null>(null);
  protected readonly copiado = signal<'si' | 'no' | null>(null);
  private plazoCopiado: ReturnType<typeof setTimeout> | undefined;

  constructor() {
    // `preparando` también es una lectura en curso: la voz de QTPillo tarda en llegar y un cambio de motor pasa por él.
    effect(() => {
      if (!LECTURA_EN_CURSO.includes(this.lector.estado())) this.leyendo.set(false);
    });
    inject(DestroyRef).onDestroy(() => {
      clearTimeout(this.plazoCopiado);
      if (this.leyendo()) this.lector.detener();
    });
  }

  protected async escuchar(): Promise<void> {
    if (this.leyendo()) {
      this.lector.detener();
      return;
    }
    // El botón pasa a «Detener lectura» desde ya: mientras la voz se prepara también se puede detener.
    this.leyendo.set(true);
    const estado: EstadoLector = await this.lector.leerTexto(textoPlanoDeMarkdown(this.respuesta().texto));
    this.leyendo.set(estado === 'leyendo');
    this.avisoVoz.set(mensajeLector(estado));
  }

  protected async copiar(): Promise<void> {
    clearTimeout(this.plazoCopiado);
    try {
      await navigator.clipboard.writeText(textoPlanoDeMarkdown(this.respuesta().texto));
      this.copiado.set('si');
    } catch {
      this.copiado.set('no');
    }
    this.plazoCopiado = setTimeout(() => this.copiado.set(null), 2500);
  }
}

/**
 * Bienvenida del panel (`qx-asistente-bienvenida`) con la conversación vacía: qué hace el asistente, el aviso de IA y
 * de privacidad antes del primer envío (Circular SIC 002 de 2024: la pregunta pasa por el servicio de IA de Quipux,
 * Innti; puede equivocarse; QTPillo no guarda la conversación; qué se oculta al enviar) y tres preguntas para empezar
 * según la pantalla. La línea de privacidad del pie repite que la pregunta pasa por esa IA.
 */
@Component({
  selector: 'qx-asistente-bienvenida',
  changeDetection: ChangeDetectionStrategy.OnPush,
  host: { 'data-testid': 'asistente-bienvenida' },
  template: `
    <p class="saludo">Hola. ¿En qué te ayudo?</p>
    <p>
      @if (personal()) {
        Te ayudo con la guía de estados, la decisión con motivo, las métricas y la verificación de expedientes. La IA sugiere, no
        dictamina: la decisión es tuya.
      } @else {
        Resuelvo dudas sobre cómo reportar, qué significa cada estado, el catálogo de infracciones, pico y placa y la verificación de
        expedientes.
      }
    </p>
    <ul class="avisos">
      <li>Tu pregunta pasa por el servicio de inteligencia artificial de Quipux (Innti) para responderte.</li>
      <li>Puedo equivocarme: confirma lo importante en las páginas de QTPillo.</li>
      <li>QTPillo no guarda la conversación. Se borra al recargar o cerrar la página.</li>
      <li>Antes de enviar tu pregunta, ocultamos placas, correos, teléfonos y documentos.</li>
    </ul>
    <p class="guia">Puedes empezar con una de estas preguntas:</p>
    <ul class="sugerencias">
      @for (sugerencia of sugerencias(); track $index) {
        <li>
          <button type="button" [attr.data-testid]="'asistente-sugerencia-' + $index" (click)="elegir.emit(sugerencia)">{{ sugerencia }}</button>
        </li>
      }
    </ul>
  `,
  styles: `
    :host { display: block; }
    p { margin: 0 0 var(--qx-space-2); }
    .saludo { font-weight: var(--qx-weight-bold); color: var(--qx-text); }
    .avisos { margin: 0 0 var(--qx-space-3); padding: var(--qx-space-2) var(--qx-space-3) var(--qx-space-2) var(--qx-space-5); border-radius: var(--qx-radius); background: var(--qx-bg-subtle); font-size: var(--qx-size-sm); }
    .guia { font-size: var(--qx-size-sm); color: var(--qx-text-muted); }
    .sugerencias { display: grid; gap: var(--qx-space-2); margin: 0 0 var(--qx-space-3); padding: 0; list-style: none; }
    button {
      width: 100%; min-height: var(--qx-tap-min); padding: var(--qx-space-2) var(--qx-space-3); border: 1px solid var(--qx-border);
      border-radius: var(--qx-radius); background: var(--qx-bg); color: var(--qx-text-link); text-align: left; cursor: pointer;
    }
    button:hover { background: var(--qx-bg-subtle); }
  `,
})
export class AsistenteBienvenidaComponent {
  /** Interfaz del backoffice: presentación para el personal. */
  readonly personal = input(false);
  readonly sugerencias = input.required<readonly string[]>();
  readonly elegir = output<string>();
}

/**
 * Panel del asistente (`qx-asistente-panel`, `role="dialog"`): en escritorio, 400 px anclado abajo a la derecha sobre el
 * lanzador y no modal; por debajo de 640 px, pantalla completa, modal y con el foco atrapado. Cabecera con el aviso de
 * IA, «Nueva conversación» y «Cerrar»; bienvenida con el aviso de privacidad y sugerencias según la pantalla; burbujas
 * (persona a la derecha con su texto original y la nota si se ocultó algo; asistente a la izquierda); pie con el campo
 * (Enter envía, Mayús+Enter salta de línea, hasta 5 líneas y 1000 caracteres), Enviar o Detener y la línea de
 * privacidad. Esc cierra. `aria-busy` mientras responde; el anuncio lo hace el servicio al terminar.
 */
@Component({
  selector: 'qx-asistente-panel',
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [AsistenteBienvenidaComponent, AsistenteRespuestaComponent, CdkTrapFocus, NgIcon, RouterLink],
  viewProviders: [provideIcons(ICONOS_PANEL)],
  template: `
    <section
      #panel
      class="panel"
      role="dialog"
      [attr.aria-modal]="movil() ? 'true' : 'false'"
      [attr.aria-labelledby]="idTitulo"
      [id]="idPanel"
      [cdkTrapFocus]="movil()"
      data-testid="asistente-panel"
      (keydown.escape)="cerrarPanel($event)"
    >
      <header class="cabeza">
        <span class="insignia" aria-hidden="true"><ng-icon name="qxAsistente" size="24" strokeWidth="1.5" /></span>
        <div class="titulos">
          <h2 #titulo [id]="idTitulo" tabindex="-1" data-testid="asistente-titulo">Asistente QTPillo</h2>
          <p data-testid="asistente-aviso-ia">Con inteligencia artificial de Innti. Puede equivocarse.</p>
        </div>
        <button type="button" class="icono" aria-label="Nueva conversación" title="Nueva conversación" data-testid="btn-asistente-nueva" (click)="nueva()">
          <ng-icon name="qxAsistenteNueva" size="20" strokeWidth="1.5" aria-hidden="true" />
        </button>
        <button type="button" class="icono" aria-label="Cerrar el asistente" title="Cerrar" data-testid="btn-asistente-cerrar" (click)="cerrar.emit('usuario')">
          <ng-icon name="qxAsistenteCerrar" size="20" strokeWidth="1.5" aria-hidden="true" />
        </button>
      </header>

      <div #cuerpo class="cuerpo" role="region" aria-label="Conversación" tabindex="0" [attr.aria-busy]="servicio.ocupado()" data-testid="asistente-conversacion">
        @if (servicio.vacia()) {
          <qx-asistente-bienvenida [personal]="personal()" [sugerencias]="sugerencias()" (elegir)="enviarTexto($event)" />
        }
        <ol class="mensajes">
          @for (m of servicio.mensajes(); track m.id; let ultimo = $last) {
            @if (m.rol === 'persona') {
              <li class="persona" data-testid="asistente-mensaje-persona">
                <p class="burbuja"><span class="qx-visually-hidden">Tú:</span> {{ m.texto }}</p>
                @if (m.nota) {
                  <p class="nota" data-testid="asistente-nota-privacidad">
                    <ng-icon name="qxAsistentePrivacidad" size="16" strokeWidth="1.5" aria-hidden="true" />{{ m.nota }}
                  </p>
                }
              </li>
            } @else {
              <li class="asistente" data-testid="asistente-mensaje-asistente" [attr.data-estado]="m.estado">
                <qx-asistente-respuesta
                  [respuesta]="m"
                  [ultima]="ultimo"
                  (sugerir)="enviarTexto($event)"
                  (reintentar)="servicio.reintentar()"
                  (rutaSeguida)="alSeguirRuta()"
                />
              </li>
            }
          }
        </ol>
      </div>

      <form class="pie" data-testid="asistente-formulario" (submit)="enviar($event)">
        <div class="caja">
          <label class="qx-visually-hidden" for="qx-asistente-entrada">Escribe tu pregunta</label>
          <textarea
            #entrada
            id="qx-asistente-entrada"
            rows="1"
            [attr.maxlength]="maximo"
            placeholder="Escribe tu pregunta"
            [value]="borrador()"
            [attr.aria-describedby]="idPrivacidad"
            data-testid="asistente-entrada"
            (input)="alEscribir()"
            (keydown.enter)="alPulsarEnter($event)"
          ></textarea>
          @if (servicio.ocupado()) {
            <button type="button" class="enviar" data-testid="btn-asistente-detener" (click)="servicio.detener()">
              <ng-icon name="qxAsistenteDetener" size="20" strokeWidth="1.5" aria-hidden="true" />Detener
            </button>
          } @else {
            <button type="submit" class="enviar" [disabled]="!borrador().trim()" data-testid="btn-asistente-enviar">
              <ng-icon name="qxAsistenteEnviar" size="20" strokeWidth="1.5" aria-hidden="true" />Enviar
            </button>
          }
        </div>
        @if (borrador().length >= avisoContador) {
          <p class="contador" data-testid="asistente-contador">{{ borrador().length }} de {{ maximo }} caracteres</p>
        }
        <p class="privacidad" [id]="idPrivacidad" data-testid="asistente-privacidad">
          Tu pregunta pasa por la inteligencia artificial de Quipux (Innti). No escribas datos personales. Ocultamos placas, correos,
          teléfonos y documentos antes de enviar.
          @if (politica; as p) {
            @if (p.tipo === 'ruta') {
              <a [routerLink]="p.ruta" data-testid="asistente-politica" (click)="alSeguirRuta()">Política de privacidad</a>
            } @else {
              <a [href]="p.href" target="_blank" rel="noopener noreferrer" data-testid="asistente-politica"
                >Política de privacidad<span class="qx-visually-hidden"> (abre en otra pestaña)</span></a
              >
            }
          }
        </p>
      </form>
    </section>
  `,
  styles: `
    :host { display: contents; }
    /* Sobre el lanzador (56 px): las variables --qx-asistente-* las define el lanzador que contiene al panel. */
    .panel {
      position: fixed; z-index: 16; right: var(--qx-asistente-lado);
      bottom: calc(var(--qx-asistente-base) + var(--qx-asistente-lector) + 56px + var(--qx-space-3));
      display: flex; flex-direction: column; width: min(400px, calc(100vw - 2 * var(--qx-space-4)));
      height: min(640px, calc(100dvh - var(--qx-asistente-base) - var(--qx-asistente-lector) - 56px - var(--qx-space-3) - var(--qx-space-5)));
      border: 1px solid var(--qx-border); border-radius: var(--qx-radius-lg); background: var(--qx-bg); box-shadow: var(--qx-shadow-3); overflow: hidden;
    }
    @media (max-width: 639px) {
      .panel {
        inset: 0; width: auto; height: auto; border: 0; border-radius: 0;
        padding: env(safe-area-inset-top) env(safe-area-inset-right) env(safe-area-inset-bottom) env(safe-area-inset-left);
      }
    }
    .cabeza { display: flex; align-items: center; gap: var(--qx-space-2); padding: var(--qx-space-2) var(--qx-space-2) var(--qx-space-2) var(--qx-space-3); border-bottom: 1px solid var(--qx-border-soft); }
    .insignia { display: inline-flex; flex: none; padding: var(--qx-space-2); border-radius: var(--qx-radius-pill); background: var(--qx-btn-bg); color: var(--qx-btn-fg); }
    .titulos { flex: 1; min-width: 0; }
    h2 { margin: 0; font-size: var(--qx-size-body); line-height: var(--qx-lh-body); }
    .titulos p { margin: 0; font-size: var(--qx-size-sm); line-height: var(--qx-lh-sm); color: var(--qx-text-muted); }
    .icono { display: inline-flex; flex: none; align-items: center; justify-content: center; width: var(--qx-tap-min); height: var(--qx-tap-min); border: 0; border-radius: var(--qx-radius); background: transparent; color: var(--qx-text-body); cursor: pointer; }
    .icono:hover { background: var(--qx-bg-subtle); }
    .cuerpo { flex: 1; overflow-y: auto; overscroll-behavior: contain; padding: var(--qx-space-3); }
    .cuerpo:focus-visible { box-shadow: inset var(--qx-focus-ring); border-radius: 0; }
    .mensajes { display: flex; flex-direction: column; gap: var(--qx-space-3); margin: 0; padding: 0; list-style: none; }
    .persona { align-self: flex-end; max-width: 85%; display: grid; justify-items: end; gap: var(--qx-space-1); }
    .burbuja { margin: 0; padding: var(--qx-space-2) var(--qx-space-3); border-radius: var(--qx-radius-lg) var(--qx-radius-lg) var(--qx-radius-sm) var(--qx-radius-lg); background: var(--qx-btn-bg); color: var(--qx-btn-fg); white-space: pre-wrap; overflow-wrap: anywhere; }
    .nota { display: flex; align-items: center; gap: var(--qx-space-1); margin: 0; font-size: var(--qx-size-sm); color: var(--qx-text-muted); }
    .asistente { align-self: flex-start; max-width: 100%; padding: var(--qx-space-2) var(--qx-space-3); border-radius: var(--qx-radius-lg) var(--qx-radius-lg) var(--qx-radius-lg) var(--qx-radius-sm); background: var(--qx-bg-subtle); }
    .pie { padding: var(--qx-space-2) var(--qx-space-3) var(--qx-space-3); border-top: 1px solid var(--qx-border-soft); }
    .caja { display: flex; align-items: flex-end; gap: var(--qx-space-2); }
    textarea {
      flex: 1; min-width: 0; min-height: var(--qx-tap-min); max-height: calc(5lh + 2 * var(--qx-space-2) + 2px); padding: var(--qx-space-2) var(--qx-space-3);
      border: 1px solid var(--qx-border); border-radius: var(--qx-radius); background: var(--qx-bg); color: var(--qx-text); resize: none; overflow-y: auto;
    }
    textarea::placeholder { color: var(--qx-text-muted); opacity: 1; }
    .enviar { display: inline-flex; flex: none; align-items: center; gap: var(--qx-space-1); min-height: var(--qx-tap-min); padding: 0 var(--qx-space-3); border: 0; border-radius: var(--qx-radius); background: var(--qx-btn-bg); color: var(--qx-btn-fg); font-weight: var(--qx-weight-bold); cursor: pointer; }
    .enviar:disabled { opacity: 0.55; cursor: not-allowed; }
    .contador, .privacidad { margin: var(--qx-space-1) 0 0; font-size: var(--qx-size-sm); line-height: var(--qx-lh-sm); color: var(--qx-text-muted); }
    .contador { text-align: right; }
  `,
})
export class AsistentePanelComponent {
  protected readonly servicio = inject(AsistenteService);
  private readonly router = inject(Router);
  private readonly documento = inject(DOCUMENT);
  private readonly superficie = inject(SUPERFICIE);
  private readonly urlPortal = inject(URL_PORTAL);
  private readonly titulo = viewChild.required<ElementRef<HTMLElement>>('titulo');
  private readonly entrada = viewChild.required<ElementRef<HTMLTextAreaElement>>('entrada');
  private readonly cuerpo = viewChild.required<ElementRef<HTMLElement>>('cuerpo');

  /** Cierre pedido por la persona o por un enlace que navega en móvil. */
  readonly cerrar = output<MotivoCierre>();

  protected readonly idPanel = 'qx-panel-asistente';
  protected readonly idTitulo = ID_TITULO;
  protected readonly idPrivacidad = ID_PRIVACIDAD;
  protected readonly maximo = MAXIMO_PREGUNTA;
  protected readonly avisoContador = AVISO_CONTADOR;

  protected readonly borrador = signal('');
  /** Pantalla completa, modal y con foco atrapado por debajo de 640 px. */
  protected readonly movil = signal(false);
  /** Ruta vigente (el panel sigue abierto en escritorio al navegar). */
  private readonly url = toSignal(
    this.router.events.pipe(
      filter((e) => e instanceof NavigationEnd),
      map(() => this.router.url),
    ),
    { initialValue: this.router.url },
  );
  /** Interfaz del backoffice: saludo y sugerencias del personal. */
  protected readonly personal = computed(() => this.superficie === 'backoffice' || /^\/(?:backoffice|entrar)(?:\/|$)/.test(rutaDeContexto(this.url())));
  protected readonly sugerencias = computed(() => sugerenciasIniciales(rutaDeContexto(this.url()), this.personal()));
  /** Enlace a la Política de privacidad: con el router, o al portal en el build del backoffice. */
  protected readonly politica = destinoDeRuta(RUTA_POLITICA, this.superficie, this.urlPortal);

  /** Cuántos mensajes había en el último pintado: uno nuevo lleva la vista al final. */
  private mensajesPintados = 0;

  constructor() {
    const consulta = this.documento.defaultView?.matchMedia?.(CONSULTA_MOVIL);
    if (consulta) {
      this.movil.set(consulta.matches);
      const alCambiar = (e: MediaQueryListEvent): void => this.movil.set(e.matches);
      consulta.addEventListener?.('change', alCambiar);
      inject(DestroyRef).onDestroy(() => consulta.removeEventListener?.('change', alCambiar));
    }
    // Cerrar el panel detiene la respuesta en curso; la conversación sigue en memoria.
    inject(DestroyRef).onDestroy(() => this.servicio.detener());
    // En escritorio el foco va al campo; en móvil, al título (el teclado no tapa la bienvenida).
    afterNextRender(() => (this.movil() ? this.titulo() : this.entrada()).nativeElement.focus());
    // La vista sigue la conversación si la persona ya estaba al final (o si llegó un mensaje nuevo).
    afterRenderEffect(() => {
      const total = this.servicio.mensajes().length;
      const cuerpo = this.cuerpo().nativeElement;
      const nuevo = total !== this.mensajesPintados;
      this.mensajesPintados = total;
      const alFinal = cuerpo.scrollHeight - cuerpo.scrollTop - cuerpo.clientHeight < 96;
      if (nuevo || alFinal) cuerpo.scrollTop = cuerpo.scrollHeight;
    });
  }

  protected alEscribir(): void {
    const campo = this.entrada().nativeElement;
    this.borrador.set(campo.value);
    campo.style.height = 'auto';
    campo.style.height = `${campo.scrollHeight + 2}px`;
  }

  /** Enter envía; Mayús+Enter (o Enter durante una composición de texto) salta de línea. */
  protected alPulsarEnter(evento: Event): void {
    const tecla = evento as KeyboardEvent;
    if (tecla.shiftKey || tecla.isComposing) return;
    tecla.preventDefault();
    this.enviar();
  }

  protected enviar(evento?: Event): void {
    evento?.preventDefault();
    const texto = this.borrador().trim();
    if (!texto || this.servicio.ocupado()) return;
    this.borrador.set('');
    const campo = this.entrada().nativeElement;
    campo.value = '';
    campo.style.height = '';
    void this.servicio.enviar(texto);
  }

  protected enviarTexto(texto: string): void {
    if (this.servicio.ocupado()) return;
    void this.servicio.enviar(texto);
    this.entrada().nativeElement.focus();
  }

  protected nueva(): void {
    this.servicio.nuevaConversacion();
    this.entrada().nativeElement.focus();
  }

  protected cerrarPanel(evento: Event): void {
    evento.stopPropagation();
    this.cerrar.emit('usuario');
  }

  /** En móvil el panel tapa la pantalla: al seguir un enlace interno se cierra para ver la página. */
  protected alSeguirRuta(): void {
    if (this.movil()) this.cerrar.emit('navegacion');
  }
}

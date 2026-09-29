import { DOCUMENT } from '@angular/common';
import {
  ChangeDetectionStrategy,
  Component,
  DestroyRef,
  ElementRef,
  afterNextRender,
  afterRenderEffect,
  computed,
  inject,
  viewChild,
} from '@angular/core';
import { NgIcon, provideIcons } from '@ng-icons/core';

import { ARIA_ATAJOS } from './atajos-lector.logica';
import { qxAnterior, qxContinuar, qxDetener, qxPausar, qxSiguiente } from './iconos-accesibilidad';
import { LectorPaginaService } from './lector-pagina.service';
import { VOZ_API_URL } from './motor-qtpillo';
import { mensajeLector } from './panel-accesibilidad.logica';

/** Separación entre la barra y lo que se apila encima (el lanzador del asistente la mide por su cuenta). */
export const SEPARACION_BARRA_PX = 8;

/**
 * Variable de `<html>` con el alto de la barra más su separación mientras existe: `styles/accesibilidad.css` la suma al
 * `scroll-padding-bottom` para que nada con foco quede debajo de la barra (WCAG 2.4.11).
 */
export const VARIABLE_ALTO_BARRA = '--qx-lector-alto';

/** Estados en que la lectura sigue en marcha; en los demás la barra solo explica y se cierra. */
const EN_MARCHA = new Set(['preparando', 'leyendo', 'en_pausa']);

/**
 * Barra flotante de la lectura en voz alta (`qx-barra-lector`), no modal y de posición fija, en los modos `pagina` y
 * `seleccion` de `LectorPaginaService`, que la añade al final de `<body>` y la quita al detener:
 * - qué hace (`aria-live`): «Preparando la voz…», «Leyendo la página», «Leyendo la selección» o «Lectura en pausa»; un
 *   cambio automático de voz se anuncia aparte (`mensajeLector`); sin anunciarse en cada tramo, «Parte N de M» (modo
 *   página) y la voz en uso;
 * - Anterior y Siguiente (solo modo página), un solo botón Pausar/Continuar (el foco no se pierde al alternar; mientras
 *   se prepara la voz está `aria-disabled`, sin salir del orden del foco) y Detener; todos de 44 px y, por debajo de
 *   480 px, solo el ícono con su nombre accesible, para caber en una fila a 320 px;
 * - si la lectura falla y la barra sigue (lectura de la selección o una falla a mitad), dice el porqué y la alternativa
 *   y solo ofrece «Cerrar»; si el foco estaba en la barra, pasa a «Cerrar».
 *
 * Al aparecer en modo página, el foco va a Pausar (en modo selección se queda donde está: mover el foco cortaría una
 * selección con Mayús y flechas); al quitarla con el foco dentro, vuelve a donde estaba antes (si sigue en la página) o
 * a `<main>`. Contratos de posición: queda sobre la navegación inferior del móvil; el lanzador del asistente la busca
 * como hija directa de `<body>` y sube su alto (`--qx-asistente-lector`); y publica su alto en `--qx-lector-alto` de
 * `<html>`. Lleva `data-no-leer`: el lector nunca lee sus controles.
 */
@Component({
  selector: 'qx-barra-lector',
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [NgIcon],
  viewProviders: [provideIcons({ qxAnterior, qxContinuar, qxDetener, qxPausar, qxSiguiente })],
  host: {
    role: 'region',
    'aria-label': 'Lectura en voz alta',
    'data-testid': 'barra-lector',
    'data-no-leer': '',
    '[attr.data-modo]': 'lector.modo()',
    '[attr.data-estado]': 'lector.estado()',
    '(focusin)': 'focoDentro = true',
    '(focusout)': 'alSalirFoco($event)',
  },
  template: `
    <div class="info">
      <p class="estado" aria-live="polite" data-testid="lector-estado">{{ textoEstado() }}</p>
      <p class="aviso" aria-live="polite" data-testid="lector-cambio">{{ cambio() ?? '' }}</p>
      <p class="detalle">
        @if (parte(); as texto) {
          <span data-testid="lector-posicion">{{ texto }}</span>
        }
        @if (voz(); as texto) {
          <span data-testid="lector-voz">{{ texto }}</span>
        }
      </p>
    </div>
    <div class="controles">
      @if (fallo()) {
        <button #cerrar type="button" class="con-texto" [attr.aria-keyshortcuts]="atajos.detener" data-testid="btn-lector-detener" (click)="lector.detener()">
          <ng-icon name="qxDetener" size="24" strokeWidth="1.5" aria-hidden="true" />
          <span>Cerrar</span>
        </button>
      } @else {
        @if (enPagina()) {
          <button type="button" title="Parte anterior" data-testid="btn-lector-anterior" (click)="lector.anterior()">
            <ng-icon name="qxAnterior" size="24" strokeWidth="1.5" aria-hidden="true" />
            <span class="texto">Anterior</span>
          </button>
        }
        <button
          #alternar
          type="button"
          [attr.title]="enPausa() ? 'Continuar' : 'Pausar'"
          [attr.aria-disabled]="preparando() ? 'true' : null"
          [attr.aria-keyshortcuts]="atajos.pausar"
          data-testid="btn-lector-pausar"
          (click)="alternarPausa()"
        >
          <ng-icon [name]="enPausa() ? 'qxContinuar' : 'qxPausar'" size="24" strokeWidth="1.5" aria-hidden="true" />
          <span class="texto">{{ enPausa() ? 'Continuar' : 'Pausar' }}</span>
        </button>
        @if (enPagina()) {
          <button type="button" title="Parte siguiente" data-testid="btn-lector-siguiente" (click)="lector.siguiente()">
            <ng-icon name="qxSiguiente" size="24" strokeWidth="1.5" aria-hidden="true" />
            <span class="texto">Siguiente</span>
          </button>
        }
        <button type="button" title="Detener" [attr.aria-keyshortcuts]="atajos.detener" data-testid="btn-lector-detener" (click)="lector.detener()">
          <ng-icon name="qxDetener" size="24" strokeWidth="1.5" aria-hidden="true" />
          <span class="texto">Detener</span>
        </button>
      }
    </div>
  `,
  styles: `
    :host {
      position: fixed; z-index: 15; inset-inline: var(--qx-space-3); bottom: var(--qx-space-4); width: fit-content;
      max-width: min(640px, calc(100vw - 2 * var(--qx-space-3))); box-sizing: border-box; margin-inline: auto;
      display: flex; flex-wrap: wrap; align-items: center; justify-content: center; gap: var(--qx-space-2) var(--qx-space-3);
      padding: var(--qx-space-2) var(--qx-space-3); border: 1px solid var(--qx-border); border-radius: var(--qx-radius-lg);
      background: var(--qx-bg); color: var(--qx-text); box-shadow: var(--qx-shadow-3);
    }
    /* Sobre la navegación inferior del móvil (44 px + relleno + borde + área segura). */
    @media (max-width: 767px) {
      :host { bottom: calc(var(--qx-tap-min) + 2 * var(--qx-space-1) + 1px + env(safe-area-inset-bottom, 0px) + var(--qx-space-2)); }
    }
    .info { display: grid; min-width: 0; }
    .estado { margin: 0; font-weight: var(--qx-weight-bold); }
    .aviso { margin: 0; font-size: var(--qx-size-sm); line-height: var(--qx-lh-sm); color: var(--qx-text-body); }
    .detalle { display: flex; flex-wrap: wrap; gap: 0 var(--qx-space-3); margin: 0; font-size: var(--qx-size-sm); line-height: var(--qx-lh-sm); color: var(--qx-text-muted); }
    .detalle:empty { display: none; }
    .controles { display: flex; flex-wrap: wrap; justify-content: center; gap: var(--qx-space-2); }
    button {
      display: inline-flex; align-items: center; justify-content: center; gap: var(--qx-space-1);
      min-width: var(--qx-tap-min); min-height: var(--qx-tap-min); padding: 0 var(--qx-space-3);
      border: 1px solid var(--qx-text-link); border-radius: var(--qx-radius); background: transparent; color: var(--qx-text-link);
      font-weight: var(--qx-weight-bold); cursor: pointer;
    }
    button[aria-disabled='true'] { cursor: default; }
    /* Hasta 480 px: una fila de cuatro botones de 44 px; el nombre sigue en el texto oculto a la vista. */
    @media (max-width: 479px) {
      .info { flex-basis: 100%; text-align: center; }
      .detalle { justify-content: center; }
      button:not(.con-texto) { padding: 0; }
      .texto { position: absolute; width: 1px; height: 1px; overflow: hidden; clip: rect(0 0 0 0); white-space: nowrap; }
    }
  `,
})
export class BarraLectorComponent {
  protected readonly lector = inject(LectorPaginaService);
  /** `aria-keyshortcuts` de Pausar/Continuar (Alt+Mayús+P) y Detener o Cerrar (Alt+Mayús+D). */
  protected readonly atajos = ARIA_ATAJOS;
  private readonly documento = inject(DOCUMENT);
  private readonly anfitrion = inject<ElementRef<HTMLElement>>(ElementRef).nativeElement;
  private readonly vozQtpillo = inject(VOZ_API_URL).trim() !== '';
  private readonly alternar = viewChild<ElementRef<HTMLButtonElement>>('alternar');
  private readonly cerrar = viewChild<ElementRef<HTMLButtonElement>>('cerrar');

  protected readonly enPausa = computed(() => this.lector.estado() === 'en_pausa');
  protected readonly preparando = computed(() => this.lector.estado() === 'preparando');
  protected readonly enPagina = computed(() => this.lector.modo() === 'pagina');
  /** La lectura no sigue: la barra explica y solo ofrece «Cerrar». */
  protected readonly fallo = computed(() => !EN_MARCHA.has(this.lector.estado()));

  protected readonly textoEstado = computed(() => {
    const estado = this.lector.estado();
    if (this.fallo()) return mensajeLector(estado, this.lector.aviso(), { vozQtpillo: this.vozQtpillo }) ?? 'La lectura terminó.';
    if (this.preparando()) return 'Preparando la voz…';
    if (this.enPausa()) return 'Lectura en pausa';
    return this.lector.modo() === 'seleccion' ? 'Leyendo la selección' : 'Leyendo la página';
  });

  /** Cambio automático de voz mientras lee (`cambio_a_*`), o nada. */
  protected readonly cambio = computed(() => {
    const aviso = this.lector.aviso();
    return !this.fallo() && aviso?.startsWith('cambio_') ? mensajeLector(this.lector.estado(), aviso, { vozQtpillo: this.vozQtpillo }) : null;
  });

  /** «Parte N de M», solo al leer la página. */
  protected readonly parte = computed(() => {
    const posicion = this.lector.posicion();
    return !this.fallo() && this.enPagina() && posicion && posicion.total > 0 ? `Parte ${posicion.actual} de ${posicion.total}` : null;
  });

  protected readonly voz = computed(() => {
    if (this.fallo()) return null;
    const motor = this.lector.motor();
    if (motor === 'qtpillo') return 'Voz de QTPillo';
    return motor === 'dispositivo' ? 'Voz de tu dispositivo' : null;
  });

  /** Quien tenía el foco antes de la barra: lo recupera al quitarla. */
  private readonly focoPrevio = this.documento.activeElement as HTMLElement | null;
  /** El foco está (o estaba, si su botón desapareció) en la barra. */
  protected focoDentro = false;
  private medidor: ResizeObserver | null = null;

  constructor() {
    afterNextRender(() => {
      // Al leer la selección el foco se queda donde está: quien selecciona con el teclado sigue ampliando su selección.
      if (this.lector.modo() !== 'seleccion') this.alternar()?.nativeElement.focus();
      this.publicarAlto();
    });
    // Si falla con el foco en un botón que ya no está, el foco pasa a «Cerrar» y no se pierde.
    afterRenderEffect(() => {
      const cerrar = this.cerrar();
      if (!cerrar || !this.focoDentro) return;
      const activo = this.documento.activeElement;
      if (!activo || activo === this.documento.body || !activo.isConnected) cerrar.nativeElement.focus();
    });
    inject(DestroyRef).onDestroy(() => this.alQuitar());
  }

  protected alternarPausa(): void {
    if (this.preparando()) return;
    if (this.enPausa()) this.lector.continuar();
    else this.lector.pausar();
  }

  protected alSalirFoco(evento: FocusEvent): void {
    const destino = evento.relatedTarget as Node | null;
    if (destino && !this.anfitrion.contains(destino)) this.focoDentro = false;
  }

  /** Mientras existe, `<html>` sabe su alto (con la separación) para el `scroll-padding-bottom`. */
  private publicarAlto(): void {
    const raiz = this.documento.documentElement;
    const medir = (): void => raiz.style.setProperty(VARIABLE_ALTO_BARRA, `${Math.ceil(this.anfitrion.getBoundingClientRect().height) + SEPARACION_BARRA_PX}px`);
    medir();
    const Redimension = this.documento.defaultView?.ResizeObserver;
    if (Redimension) {
      this.medidor = new Redimension(medir);
      this.medidor.observe(this.anfitrion);
    }
  }

  private alQuitar(): void {
    this.medidor?.disconnect();
    this.documento.documentElement.style.removeProperty(VARIABLE_ALTO_BARRA);
    const activo = this.documento.activeElement;
    if (activo && activo !== this.documento.body && !this.anfitrion.contains(activo)) return;
    const previo = this.focoPrevio;
    const destino =
      previo && previo !== this.documento.body && previo.isConnected && !this.anfitrion.contains(previo)
        ? previo
        : this.documento.querySelector<HTMLElement>('main#contenido, main');
    destino?.focus({ preventScroll: true });
  }
}

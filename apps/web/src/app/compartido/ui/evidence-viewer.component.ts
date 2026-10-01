import {
  ChangeDetectionStrategy,
  Component,
  DestroyRef,
  ElementRef,
  afterRenderEffect,
  computed,
  effect,
  inject,
  input,
  linkedSignal,
  output,
  signal,
  untracked,
  viewChild,
} from '@angular/core';
import { NgIcon, provideIcons } from '@ng-icons/core';
import { lucideCircleHelp, lucideEye, lucideLock, lucideRotateCcw, lucideZoomIn, lucideZoomOut } from '@ng-icons/lucide';

import { AvisoComponent } from './aviso.component';
import { CapasVisorComponent } from './capas-visor.component';
import { EsqueletoComponent } from './esqueleto.component';
import {
  CAPAS,
  acotarZoom,
  bboxARect,
  capaDeCaja,
  indiceEnPunto,
  type CajaOverlay,
  type CapaOverlay,
  type PuntoOverlay,
} from './evidence-viewer.logica';
import { formatearNumero } from './formato-es-co';

export interface MapaForense {
  readonly id: string;
  readonly etiqueta: string;
  /** `blob:` descargado con el JWT del validador desde `evidencias-derivadas`; `null` hasta que se pide (N-04). */
  readonly url: string | null;
}

/** Una evidencia tal como la pinta el visor. Nunca incluye el original: ese llega aparte, por la API y con motivo. */
export interface VistaEvidencia {
  /** id de la evidencia original (la que referencian el score card y los vehículos). */
  readonly id: string;
  readonly orden: number;
  readonly redactadaUrl: string | null;
  readonly miniaturaUrl: string | null;
  readonly mapas: readonly MapaForense[];
  /** El mapa forense se está descargando (tras registrar el acceso). */
  readonly mapaCargando: boolean;
  readonly mapaError: string | null;
  readonly cajas: readonly CajaOverlay[];
  /** Punto que marcó el ciudadano al capturar (tap normalizado), si existe. */
  readonly punto?: PuntoOverlay | null;
  readonly cargando: boolean;
  readonly error: string | null;
}

type Pestana = 'redactada' | 'original' | 'mapa';

const PASO_DESPLAZAMIENTO = 40;

/**
 * `EvidenceViewer` (§9.2): imagen protegida por defecto; «original» solo para administración con motivo por la API
 * de custodia (deshabilitada para el resto); «mapa de análisis» solo si existe y se descarga la primera vez que se
 * abre (N-04: cada acceso queda en la cadena, así que no se pide hasta que alguien lo mira). Zoom y desplazamiento
 * con botones, rueda, arrastre y teclado; overlays en `<canvas>` desde las cajas normalizadas, redibujados al
 * redimensionar. La imagen se muestra sin filtros ni recortes. Sobre la imagen hay una sola barra (pestañas y
 * herramientas; «Capas» y «¿Cómo usar el visor?» con su texto como nombre accesible y en `title`); las capas, los
 * hallazgos y el aviso del original van debajo, así la imagen empieza arriba (DA-82). La altura máxima del visor sale
 * de `--qx-visor-alto` cuando el anfitrión la fija.
 */
@Component({
  selector: 'qx-evidence-viewer',
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [NgIcon, AvisoComponent, EsqueletoComponent, CapasVisorComponent],
  viewProviders: [provideIcons({ lucideZoomIn, lucideZoomOut, lucideRotateCcw, lucideLock, lucideEye, lucideCircleHelp })],
  host: { 'data-testid': 'evidence-viewer' },
  template: `
    <div class="barra">
    <div class="pestanas" role="tablist" aria-label="Versión de la evidencia">
      <button
        type="button"
        role="tab"
        id="ev-tab-redactada"
        aria-controls="ev-panel"
        [attr.aria-selected]="pestana() === 'redactada'"
        [attr.tabindex]="pestana() === 'redactada' ? 0 : -1"
        (click)="seleccionarPestana('redactada')"
        (keydown)="navegarPestanas($event)"
        data-testid="tab-redactada"
      >
        Imagen protegida
      </button>
      <button
        type="button"
        role="tab"
        id="ev-tab-original"
        aria-controls="ev-panel"
        [attr.aria-selected]="pestana() === 'original'"
        [attr.aria-disabled]="originalDisponible() ? null : 'true'"
        [attr.tabindex]="originalDisponible() && pestana() === 'original' ? 0 : -1"
        aria-describedby="ev-aviso-original"
        (click)="seleccionarPestana('original')"
        (keydown)="navegarPestanas($event)"
        data-testid="tab-original"
      >
        <ng-icon name="lucideLock" size="16" strokeWidth="1.5" aria-hidden="true" /> Original
      </button>
      @if (actual()?.mapas.length) {
        <button
          type="button"
          role="tab"
          id="ev-tab-mapa"
          aria-controls="ev-panel"
          [attr.aria-selected]="pestana() === 'mapa'"
          [attr.tabindex]="pestana() === 'mapa' ? 0 : -1"
          (click)="seleccionarPestana('mapa')"
          (keydown)="navegarPestanas($event)"
          data-testid="tab-mapa"
        >
          Mapa de análisis
        </button>
      }
    </div>

    <div class="herramientas">
      <button type="button" (click)="cambiarZoom(-0.25)" [disabled]="zoom() <= 1" aria-label="Alejar" data-testid="btn-alejar">
        <ng-icon name="lucideZoomOut" size="20" strokeWidth="1.5" aria-hidden="true" />
      </button>
      <span class="zoom" aria-live="polite">{{ fmt(zoom() * 100, 0) }} %</span>
      <button type="button" (click)="cambiarZoom(0.25)" [disabled]="zoom() >= 4" aria-label="Acercar" data-testid="btn-acercar">
        <ng-icon name="lucideZoomIn" size="20" strokeWidth="1.5" aria-hidden="true" />
      </button>
      <button type="button" (click)="restablecer()" aria-label="Restablecer zoom" data-testid="btn-restablecer-zoom">
        <ng-icon name="lucideRotateCcw" size="20" strokeWidth="1.5" aria-hidden="true" />
      </button>
      <button
        type="button"
        role="switch"
        title="Capas"
        [attr.aria-checked]="mostrarOverlays()"
        (click)="mostrarOverlays.set(!mostrarOverlays())"
        data-testid="toggle-overlays"
      >
        <ng-icon name="lucideEye" size="20" strokeWidth="1.5" aria-hidden="true" /><span class="texto-boton">Capas</span>
      </button>
      <button type="button" (click)="ayudaSolicitada.emit()" aria-label="¿Cómo usar el visor?" title="¿Cómo usar el visor?" data-testid="btn-ayuda-visor">
        <ng-icon name="lucideCircleHelp" size="20" strokeWidth="1.5" aria-hidden="true" /><span class="texto-boton">¿Cómo usar el visor?</span>
      </button>
      @if (pestana() === 'mapa' && actual()?.mapas.length) {
        @if ((actual()?.mapas.length ?? 0) > 1) {
          <label class="control" for="ev-mapa">Mapa</label>
          <select id="ev-mapa" (change)="mapaId.set(valor($event))">
            @for (m of actual()?.mapas ?? []; track m.id) {
              <option [value]="m.id" [selected]="mapaActual()?.id === m.id">{{ m.etiqueta }}</option>
            }
          </select>
        }
        <label class="control" for="ev-opacidad">Opacidad {{ opacidadMapa() }} %</label>
        <input id="ev-opacidad" type="range" min="0" max="100" step="5" [value]="opacidadMapa()" (input)="opacidadMapa.set(+valor($event))" />
      }
    </div>
    </div>

    @if (pestana() === 'mapa') {
      <qx-aviso tono="info" testid="aviso-mapa">
        El mapa señala zonas con indicios de manipulación local de la foto. No lee la placa ni confirma por sí solo una infracción.
        <button
          type="button"
          class="enlace"
          data-testid="btn-detalle-mapa"
          [attr.aria-expanded]="detalleMapaAbierto()"
          aria-controls="ev-instruccion-mapa"
          (click)="detalleMapaAbierto.set(!detalleMapaAbierto())"
        >
          ¿Cómo leerlo?
        </button>
        @if (detalleMapaAbierto()) {
          <p class="instruccion-original" id="ev-instruccion-mapa" data-testid="instruccion-mapa">
            Se calcula sobre el archivo original de la foto y muestra, como un mapa de intensidad, dónde el análisis encontró indicios de una posible edición local. Es una ayuda para orientar la revisión: no reemplaza la imagen protegida y no agrega ni confirma infracciones. Que una foto no tenga mapa, o que el mapa no marque zonas, no significa que sea auténtica.
          </p>
        }
      </qx-aviso>
    }

    <div id="ev-panel" class="panel" role="tabpanel" [attr.aria-labelledby]="'ev-tab-' + pestana()">
      @if (actual(); as ev) {
        @if (pestana() === 'original' && originalCargando()) {
          <div data-testid="original-cargando"><qx-esqueleto [lineas]="1" alto="320px" /></div>
        } @else if (pestana() === 'original' && !originalUrl()) {
          @if (originalError(); as error) {
            <qx-aviso tono="danger" titulo="No se abrió el original" testid="original-error">
              {{ error }}
              <button type="button" class="enlace" (click)="pedirOriginal()" data-testid="btn-reintentar-original">Volver a pedirlo</button>
            </qx-aviso>
          } @else {
            <p class="ayuda" data-testid="original-sin-abrir">
              El original se abre con un motivo y queda registrado en la cadena.
              <button type="button" class="enlace" (click)="pedirOriginal()" data-testid="btn-pedir-original">Elegir motivo</button>
            </p>
          }
        } @else if (pestana() !== 'original' && ev.cargando) {
          <qx-esqueleto [lineas]="1" alto="320px" />
        } @else if (imagenActual(); as src) {
          <div
            class="visor"
            tabindex="0"
            role="group"
            [attr.aria-label]="'Evidencia ' + ev.orden + (pestana() === 'original' ? ' original' : ' imagen protegida')"
            aria-describedby="ev-ayuda-teclado"
            [class.arrastrable]="zoom() > 1"
            (wheel)="alRueda($event)"
            (keydown)="alTeclado($event)"
            (pointerdown)="alPresionar($event)"
            (pointermove)="alMoverPuntero($event)"
            (pointerup)="alSoltar()"
            (pointerleave)="alSalir()"
            data-testid="visor-evidencia"
          >
            <div class="lienzo" [style.transform]="transformacion()">
              <img
                #imagen
                [src]="src"
                [alt]="'Evidencia ' + ev.orden + (pestana() === 'original' ? ', original con datos personales' : ', imagen protegida')"
                draggable="false"
                (load)="dibujar()"
                [attr.data-testid]="pestana() === 'original' ? 'imagen-original' : 'imagen-redactada'"
              />
              @if (pestana() === 'mapa' && mapaActual()?.url; as mapaUrl) {
                <img class="mapa" [src]="mapaUrl" alt="" [style.opacity]="opacidadMapa() / 100" draggable="false" data-testid="imagen-mapa" />
              }
              <canvas #lienzo class="overlay" aria-hidden="true"></canvas>
            </div>
          </div>
          @if (pestana() === 'original') {
            <qx-aviso tono="warning" titulo="Original abierto con motivo" testid="aviso-original-abierto">
              @if (originalMotivo(); as motivo) {
                Motivo: {{ motivo }}.
              }
              Contiene datos personales; se cierra solo al vencer la URL temporal y al cambiar de pestaña o de evidencia. No se guarda en el dispositivo.
            </qx-aviso>
          }
          @if (pestana() === 'mapa') {
            @if (ev.mapaCargando && !mapaActual()?.url) {
              <p class="ayuda" role="status" data-testid="mapa-cargando">Cargando el mapa de análisis: el acceso queda registrado en la cadena.</p>
            } @else if (ev.mapaError) {
              <qx-aviso tono="danger" testid="mapa-error">
                {{ ev.mapaError }}
                <button type="button" class="enlace" (click)="solicitarMapa(true)" data-testid="btn-reintentar-mapa">Reintentar</button>
              </qx-aviso>
            }
          }
          <p id="ev-ayuda-teclado" class="qx-visually-hidden">Ampliá la imagen con los controles de la barra. La ayuda de uso está en el botón ¿Cómo usar el visor?</p>
        } @else {
          <qx-aviso tono="warning" titulo="Imagen protegida no disponible" testid="sin-redactada">
            {{ ev.error ?? 'No está disponible la imagen protegida. No decidas sin poder revisar la evidencia; recargá o escalá el caso.' }}
          </qx-aviso>
        }

        <button type="button" class="alternar-extras" [attr.aria-expanded]="extrasAbiertos()" aria-controls="ev-extras" (click)="extrasAbiertos.set(!extrasAbiertos())" data-testid="btn-capas-hallazgos">
          {{ extrasAbiertos() ? 'Ocultar capas y hallazgos' : 'Capas y hallazgos (' + cajasVisibles().length + ')' }}
        </button>
        <div id="ev-extras" class="extras" [class.abiertos]="extrasAbiertos()">
          @if (mostrarOverlays() && capasPresentes().length) {
            <qx-capas-visor [capas]="capasPresentes()" [ocultas]="capasOcultas()" (alternar)="alternarCapa($event)" />
          }
          @if (!mostrarOverlays()) {
            <p class="ayuda" data-testid="nota-capas">Trazos ocultos. La lista de hallazgos permanece visible.</p>
          }
          @if (cajasVisibles().length) {
            <ul class="leyenda" aria-label="Hallazgos visuales de la evidencia">
              @for (caja of cajasVisibles(); track caja.id; let i = $index) {
                <li>
                  <button
                    type="button"
                    [attr.data-tipo]="caja.tipo"
                    [attr.aria-pressed]="resaltada() === i"
                    (mouseenter)="resaltada.set(i)"
                    (focus)="resaltada.set(i)"
                    (click)="resaltada.set(resaltada() === i ? -1 : i)"
                    data-testid="deteccion"
                  >
                    <span class="muestra" aria-hidden="true"></span>
                    {{ caja.etiqueta }}@if (caja.confianza !== null) { · Confianza estimada: {{ fmt(caja.confianza, 2) }} }
                  </button>
                </li>
              }
            </ul>
          } @else if (!ev.cajas.length) {
            <p class="ayuda">Sin detecciones registradas para esta evidencia.</p>
          }
        </div>
      }
    </div>

    <qx-aviso id="ev-aviso-original" tono="info" testid="aviso-original">
      <strong>Original:</strong> contiene datos personales. <!-- CA-expediente-jerarquia-visual: aviso compacto, nunca solo icono -->
      <button
        type="button"
        class="enlace"
        data-testid="btn-detalle-original"
        [attr.aria-expanded]="detalleOriginalAbierto()"
        aria-controls="ev-instruccion-original"
        (click)="detalleOriginalAbierto.set(!detalleOriginalAbierto())"
      >
        ¿Cuándo solicitarlo?
      </button>
      @if (detalleOriginalAbierto()) {
        <p class="instruccion-original" id="ev-instruccion-original" data-testid="instruccion-original">
          Si es indispensable para revisar este caso, contactá a administración e indicá el número de expediente.
        </p>
      }
    </qx-aviso>

    @if (evidencias().length > 1) {
      <ul class="miniaturas" aria-label="Evidencias del reporte">
        @for (ev of evidencias(); track ev.id) {
          <li>
            <button type="button" [attr.aria-pressed]="actual()?.id === ev.id" (click)="elegir(ev.id)" [attr.data-testid]="'miniatura-' + ev.orden">
              @if (ev.miniaturaUrl) {
                <img [src]="ev.miniaturaUrl" alt="" draggable="false" />
              }
              <span>Evidencia {{ ev.orden }}</span>
              @if (ev.id === determinanteId()) {
                <span class="determinante">Evidencia que define el resultado del análisis</span>
              }
            </button>
          </li>
        }
      </ul>
    }
  `,
  styles: `
    :host { display: flex; flex-direction: column; gap: 6px; }
    .barra { display: flex; flex-wrap: wrap; align-items: flex-end; justify-content: space-between; gap: var(--qx-space-1) var(--qx-space-2); border-bottom: 1px solid var(--qx-border-soft); }
    .pestanas { display: flex; gap: var(--qx-space-1); }
    [role='tab'] { min-height: 30px; padding: 0 var(--qx-space-3); border: 0; border-bottom: 2px solid transparent; background: none; color: var(--qx-text-body); cursor: pointer; font-size: var(--qx-size-sm); display: inline-flex; align-items: center; gap: 4px; }
    [role='tab'][aria-selected='true'] { border-bottom-color: var(--qx-text-link); color: var(--qx-text-link); font-weight: var(--qx-weight-bold); }
    [role='tab'][aria-disabled='true'] { color: var(--qx-text-muted); cursor: not-allowed; }
    .herramientas { display: flex; align-items: center; flex-wrap: wrap; gap: var(--qx-space-1); padding-bottom: 1px; font-size: var(--qx-size-sm); }
    .extras { display: flex; flex-direction: column; gap: 6px; }
    .alternar-extras { display: none; }
    .texto-boton { position: absolute; width: 1px; height: 1px; overflow: hidden; clip: rect(0 0 0 0); white-space: nowrap; }
    .herramientas button, .herramientas select { min-height: 30px; min-width: 30px; display: inline-flex; align-items: center; gap: 4px; padding: 0 var(--qx-space-2); border: 1px solid var(--qx-border-soft); border-radius: var(--qx-radius-sm); background: var(--qx-bg); color: var(--qx-text-body); cursor: pointer; font-size: var(--qx-size-sm); }
    .herramientas button:disabled { opacity: 0.5; cursor: not-allowed; }
    [role='switch'][aria-checked='true'] { border-color: var(--qx-text-link); color: var(--qx-text-link); }
    .zoom { min-width: 3.5rem; text-align: center; font-variant-numeric: tabular-nums; }
    .control { color: var(--qx-text-muted); }
    .visor { position: relative; overflow: hidden; border-radius: var(--qx-radius); background: var(--qx-bg-sunken); touch-action: none; max-height: var(--qx-visor-alto, clamp(280px, calc(100dvh - 22rem), 68vh)); min-height: 240px; }
    .visor.arrastrable { cursor: grab; }
    .lienzo { position: relative; transform-origin: center center; max-height: inherit; }
    .lienzo img { display: block; width: 100%; height: auto; max-height: inherit; object-fit: contain; user-select: none; }
    .lienzo .mapa { position: absolute; inset: 0; width: 100%; height: 100%; mix-blend-mode: normal; }
    .overlay { position: absolute; inset: 0; pointer-events: none; }
    .ayuda { margin: 0; font-size: var(--qx-size-xs); color: var(--qx-text-muted); }
    .enlace { margin-left: var(--qx-space-1); border: 0; background: none; color: var(--qx-text-link); text-decoration: underline; cursor: pointer; font-size: inherit; }
    .instruccion-original { margin: 2px 0 0; }
    .leyenda, .miniaturas { list-style: none; margin: 0; padding: 0; display: flex; flex-wrap: wrap; gap: var(--qx-space-1); }
    .leyenda button { min-height: 32px; display: inline-flex; align-items: center; gap: 6px; padding: 0 var(--qx-space-2); border: 1px solid var(--qx-border-soft); border-radius: var(--qx-radius-sm); background: var(--qx-bg); color: var(--qx-text-body); cursor: pointer; font-size: var(--qx-size-xs); }
    .leyenda button[aria-pressed='true'] { border-color: var(--qx-text); font-weight: var(--qx-weight-bold); }
    .muestra { width: 14px; height: 10px; border: 2px solid var(--qx-border); border-radius: 2px; }
    [data-tipo='objetivo'] .muestra { border-color: var(--qx-blue); }
    [data-tipo='deteccion'] .muestra { border-style: dashed; }
    [data-tipo='dispositivo'] .muestra { border-color: var(--qx-purple); }
    [data-tipo='hecho'] .muestra { border-color: var(--qx-orange); border-style: dashed; }
    .miniaturas button { display: flex; flex-direction: column; align-items: flex-start; gap: 2px; padding: var(--qx-space-1); border: 1px solid var(--qx-border-soft); border-radius: var(--qx-radius-sm); background: var(--qx-bg); color: var(--qx-text-body); cursor: pointer; font-size: var(--qx-size-xs); }
    .miniaturas button[aria-pressed='true'] { border-color: var(--qx-text-link); }
    .miniaturas img { width: 96px; height: 64px; object-fit: contain; background: var(--qx-bg-sunken); }
    .determinante { padding: 0 4px; border-radius: var(--qx-radius-sm); background: var(--qx-info-bg); color: var(--qx-info); }
    @media (max-width: 767.98px) {
      [role='tab'], .herramientas button, .herramientas select, .leyenda button, .alternar-extras { min-width: var(--qx-tap-min); min-height: var(--qx-tap-min); }
      .alternar-extras { display: inline-flex; align-items: center; gap: 4px; align-self: flex-start; padding: 0 var(--qx-space-2); border: 1px solid var(--qx-border-soft); border-radius: var(--qx-radius-sm); background: var(--qx-bg); color: var(--qx-text-link); font: inherit; font-size: var(--qx-size-sm); cursor: pointer; }
      .extras:not(.abiertos) { display: none; }
    }
  `,
})
export class EvidenceViewerComponent {
  readonly evidencias = input.required<readonly VistaEvidencia[]>();
  readonly determinanteId = input<string | null>(null);
  readonly seleccionadaId = input<string | null>(null);
  /** true solo para administración con la API de custodia configurada (DA-06). */
  readonly originalDisponible = input(false);
  /** `blob:` del original abierto para la evidencia actual; `null` si no hay ninguno abierto. */
  readonly originalUrl = input<string | null>(null);
  readonly originalCargando = input(false);
  readonly originalError = input<string | null>(null);
  /** Etiqueta del motivo con el que se abrió el original (para el aviso). */
  readonly originalMotivo = input<string | null>(null);

  readonly seleccionCambio = output<string>();
  /** Primera vez que se activa la pestaña «mapa» de una evidencia (id de la original): el dueño descarga el mapa (N-04). */
  readonly mapaSolicitado = output<string>();
  /** La persona administradora pidió el original de la evidencia (id): el dueño abre el diálogo de motivo. */
  readonly originalSolicitado = output<string>();
  /** Se salió de la pestaña «original» o cambió la evidencia: el dueño revoca el `blob:`. */
  readonly originalCerrado = output<void>();
  /** La persona pidió la ayuda de uso del visor: el dueño abre el diálogo de atajos (mismo que «Atajos ?»). */
  readonly ayudaSolicitada = output<void>();

  protected readonly fmt = formatearNumero;
  protected readonly pestana = signal<Pestana>('redactada');
  protected readonly mostrarOverlays = signal(true);
  /** Aviso del original: la instrucción completa se ofrece a demanda (nunca solo icono). */
  /** Móvil: capas y hallazgos plegados bajo la imagen para no alargar la página. */
  protected readonly extrasAbiertos = signal(false);
  protected readonly detalleOriginalAbierto = signal(false);
  /** Explicación del mapa de análisis: la instrucción de lectura se ofrece a demanda (patrón del aviso del original). */
  protected readonly detalleMapaAbierto = signal(false);
  protected readonly resaltada = signal(-1);
  protected readonly zoom = signal(1);
  protected readonly desplazamiento = signal({ x: 0, y: 0 });
  protected readonly opacidadMapa = signal(60);
  /** Capas apagadas por la persona (T14); por defecto todas visibles. */
  protected readonly capasOcultas = signal<readonly CapaOverlay[]>([]);
  protected readonly mapaId = signal<string | null>(null);

  protected readonly actualId = linkedSignal(
    () => this.seleccionadaId() ?? this.determinanteId() ?? this.evidencias()[0]?.id ?? null,
  );
  protected readonly actual = computed<VistaEvidencia | null>(
    () => this.evidencias().find((e) => e.id === this.actualId()) ?? this.evidencias().at(0) ?? null,
  );
  /** Capas con algo que dibujar en la evidencia actual, en el orden de la leyenda. */
  protected readonly capasPresentes = computed<CapaOverlay[]>(() => {
    const ev = this.actual();
    if (!ev) return [];
    const presentes = new Set<CapaOverlay>(ev.cajas.map((c) => capaDeCaja(c.tipo)));
    if (ev.punto) presentes.add('punto');
    return CAPAS.filter((c) => presentes.has(c));
  });
  /** Cajas de las capas encendidas: las que se dibujan, se listan y se recorren con [ y ]. */
  protected readonly cajasVisibles = computed<readonly CajaOverlay[]>(() => {
    const ocultas = this.capasOcultas();
    return (this.actual()?.cajas ?? []).filter((c) => !ocultas.includes(capaDeCaja(c.tipo)));
  });
  protected readonly mapaActual = computed<MapaForense | null>(() => {
    const mapas = this.actual()?.mapas ?? [];
    return mapas.find((m) => m.id === this.mapaId()) ?? mapas.at(0) ?? null;
  });
  /** Imagen de fondo del visor: el original abierto en su pestaña; la redactada en las demás. */
  protected readonly imagenActual = computed<string | null>(() =>
    this.pestana() === 'original' ? this.originalUrl() : (this.actual()?.redactadaUrl ?? null),
  );
  protected readonly transformacion = computed(() => {
    const { x, y } = this.desplazamiento();
    return `translate(${x}px, ${y}px) scale(${this.zoom()})`;
  });

  private readonly host = inject<ElementRef<HTMLElement>>(ElementRef);
  private readonly imagen = viewChild<ElementRef<HTMLImageElement>>('imagen');
  private readonly lienzo = viewChild<ElementRef<HTMLCanvasElement>>('lienzo');
  private arrastre: { x: number; y: number; inicioX: number; inicioY: number } | null = null;
  /** Evidencias cuyo mapa ya se pidió: la pestaña «mapa» solo emite la primera vez (N-04). */
  private readonly mapasSolicitados = new Set<string>();

  constructor() {
    afterRenderEffect(() => {
      this.actual();
      this.resaltada();
      this.cajasVisibles();
      this.capasOcultas();
      this.mostrarOverlays();
      this.pestana();
      this.imagen();
      this.dibujar();
    });

    // Los colores del lienzo salen de los tokens: al cambiar el esquema (sistema o conmutador) se redibuja.
    const redibujar = () => this.dibujar();
    const esquema = typeof matchMedia === 'function' ? matchMedia('(prefers-color-scheme: dark)') : null;
    esquema?.addEventListener?.('change', redibujar);
    const tema = typeof MutationObserver === 'function' ? new MutationObserver(redibujar) : null;
    tema?.observe(document.documentElement, { attributes: true, attributeFilter: ['data-theme'] });
    inject(DestroyRef).onDestroy(() => {
      esquema?.removeEventListener?.('change', redibujar);
      tema?.disconnect();
    });

    effect((alLimpiar) => {
      const img = this.imagen()?.nativeElement;
      if (!img || typeof ResizeObserver === 'undefined') return;
      const observador = new ResizeObserver(() => this.dibujar());
      observador.observe(img);
      alLimpiar(() => observador.disconnect());
    });

    effect(() => {
      this.actualId();
      untracked(() => {
        this.restablecer();
        this.resaltada.set(-1);
        const pestana = this.pestana();
        if (pestana === 'mapa' && !this.actual()?.mapas.length) this.pestana.set('redactada');
        if (pestana === 'original') {
          this.pestana.set('redactada');
          this.originalCerrado.emit();
        }
      });
    });
  }

  protected alternarCapa(capa: CapaOverlay): void {
    this.capasOcultas.update((actual) => (actual.includes(capa) ? actual.filter((c) => c !== capa) : [...actual, capa]));
    this.resaltada.set(-1);
  }

  protected elegir(id: string): void {
    this.actualId.set(id);
    this.seleccionCambio.emit(id);
  }

  /** Cambio de pestaña: «original» pasa por `pedirOriginal`; salir de «original» avisa para revocar el `blob:`. */
  protected seleccionarPestana(pestana: Pestana): void {
    if (pestana === 'original') {
      this.pedirOriginal();
      return;
    }
    const anterior = this.pestana();
    this.pestana.set(pestana);
    if (pestana === 'mapa') this.solicitarMapa(false);
    if (anterior === 'original') this.originalCerrado.emit();
  }

  /** Solo con `originalDisponible`: abre la pestaña y, si no hay original abierto ni en curso, lo pide al dueño. */
  protected pedirOriginal(): void {
    const ev = this.actual();
    if (!this.originalDisponible() || !ev) return;
    this.pestana.set('original');
    if (!this.originalUrl() && !this.originalCargando()) this.originalSolicitado.emit(ev.id);
  }

  /** Emite `mapaSolicitado` la primera vez por evidencia (o al reintentar tras un error). */
  protected solicitarMapa(forzar: boolean): void {
    const ev = this.actual();
    if (!ev?.mapas.length) return;
    if (!forzar && (this.mapasSolicitados.has(ev.id) || ev.mapas.some((m) => m.url !== null))) return;
    this.mapasSolicitados.add(ev.id);
    this.mapaSolicitado.emit(ev.id);
  }

  protected cambiarZoom(delta: number): void {
    const nuevo = acotarZoom(this.zoom() + delta);
    this.zoom.set(nuevo);
    if (nuevo === 1) this.desplazamiento.set({ x: 0, y: 0 });
    else this.desplazar(0, 0);
  }

  protected restablecer(): void {
    this.zoom.set(1);
    this.desplazamiento.set({ x: 0, y: 0 });
  }

  protected alRueda(evento: WheelEvent): void {
    evento.preventDefault();
    this.cambiarZoom(evento.deltaY < 0 ? 0.25 : -0.25);
  }

  protected alTeclado(evento: KeyboardEvent): void {
    const cajas = this.cajasVisibles();
    const acciones: Record<string, () => void> = {
      '+': () => this.cambiarZoom(0.25),
      '=': () => this.cambiarZoom(0.25),
      '-': () => this.cambiarZoom(-0.25),
      '0': () => this.restablecer(),
      ArrowLeft: () => this.desplazar(PASO_DESPLAZAMIENTO, 0),
      ArrowRight: () => this.desplazar(-PASO_DESPLAZAMIENTO, 0),
      ArrowUp: () => this.desplazar(0, PASO_DESPLAZAMIENTO),
      ArrowDown: () => this.desplazar(0, -PASO_DESPLAZAMIENTO),
      o: () => this.mostrarOverlays.set(!this.mostrarOverlays()),
      ']': () => cajas.length && this.resaltada.set((this.resaltada() + 1) % cajas.length),
      '[': () => cajas.length && this.resaltada.set((this.resaltada() - 1 + cajas.length) % cajas.length),
      Escape: () => this.resaltada.set(-1),
    };
    const accion = acciones[evento.key];
    if (!accion || evento.ctrlKey || evento.metaKey || evento.altKey) return;
    evento.preventDefault();
    evento.stopPropagation();
    accion();
  }

  protected alPresionar(evento: PointerEvent): void {
    if (this.zoom() <= 1) return;
    const { x, y } = this.desplazamiento();
    this.arrastre = { x, y, inicioX: evento.clientX, inicioY: evento.clientY };
    (evento.currentTarget as HTMLElement | null)?.setPointerCapture?.(evento.pointerId);
  }

  protected alMoverPuntero(evento: PointerEvent): void {
    if (this.arrastre) {
      const { x, y, inicioX, inicioY } = this.arrastre;
      this.desplazamiento.set(this.acotarDesplazamiento(x + evento.clientX - inicioX, y + evento.clientY - inicioY));
      return;
    }
    const img = this.imagen()?.nativeElement;
    const cajas = this.cajasVisibles();
    if (!img || !cajas.length || !this.mostrarOverlays()) return;
    const rect = img.getBoundingClientRect();
    if (rect.width <= 0 || rect.height <= 0) return;
    this.resaltada.set(indiceEnPunto(cajas, (evento.clientX - rect.left) / rect.width, (evento.clientY - rect.top) / rect.height));
  }

  protected alSoltar(): void {
    this.arrastre = null;
  }

  protected alSalir(): void {
    this.arrastre = null;
  }

  /** Flechas entre pestañas: mueven el foco; «original» solo se activa con clic o Enter (pide motivo). */
  protected navegarPestanas(evento: KeyboardEvent): void {
    if (evento.key !== 'ArrowRight' && evento.key !== 'ArrowLeft') return;
    evento.preventDefault();
    const orden: Pestana[] = this.actual()?.mapas.length ? ['redactada', 'original', 'mapa'] : ['redactada', 'original'];
    const actual = orden.indexOf(((evento.target as HTMLElement).id.replace('ev-tab-', '') as Pestana) || this.pestana());
    const siguiente = orden[(actual + (evento.key === 'ArrowRight' ? 1 : -1) + orden.length) % orden.length] ?? 'redactada';
    this.host.nativeElement.querySelector<HTMLElement>(`#ev-tab-${siguiente}`)?.focus();
    if (siguiente !== 'original') this.seleccionarPestana(siguiente);
  }

  protected valor(evento: Event): string {
    return (evento.target as HTMLInputElement | HTMLSelectElement).value;
  }

  /** Redibuja las cajas al tamaño renderizado de la imagen (el zoom escala lienzo e imagen juntos). */
  protected dibujar(): void {
    const canvas = this.lienzo()?.nativeElement;
    const img = this.imagen()?.nativeElement;
    if (!canvas || !img) return;
    const ancho = img.clientWidth;
    const alto = img.clientHeight;
    const ratio = globalThis.devicePixelRatio || 1;
    canvas.width = Math.max(1, Math.round(ancho * ratio));
    canvas.height = Math.max(1, Math.round(alto * ratio));
    canvas.style.width = `${ancho}px`;
    canvas.style.height = `${alto}px`;
    const ctx = canvas.getContext('2d');
    if (!ctx) return;
    ctx.setTransform(ratio, 0, 0, ratio, 0, 0);
    ctx.clearRect(0, 0, ancho, alto);
    if (!this.mostrarOverlays()) return;

    const estilos = getComputedStyle(this.host.nativeElement);
    const color = (variable: string) => estilos.getPropertyValue(variable).trim();
    const trazo: Readonly<Record<CajaOverlay['tipo'], { readonly color: string; readonly ancho: number; readonly guion: number[] }>> = {
      objetivo: { color: color('--qx-blue'), ancho: 2, guion: [] },
      vehiculo: { color: color('--qx-border'), ancho: 1.5, guion: [] },
      deteccion: { color: color('--qx-border'), ancho: 1.5, guion: [6, 4] },
      dispositivo: { color: color('--qx-purple'), ancho: 2, guion: [] },
      hecho: { color: color('--qx-orange'), ancho: 2, guion: [4, 3] },
    };
    const foco = color('--qx-text');
    const resaltada = this.resaltada();

    this.cajasVisibles().forEach((caja, i) => {
      const r = bboxARect(caja.bbox, ancho, alto);
      if (!r) return;
      const t = trazo[caja.tipo];
      ctx.setLineDash(t.guion);
      ctx.lineWidth = t.ancho;
      ctx.strokeStyle = t.color;
      ctx.strokeRect(r.x, r.y, r.ancho, r.alto);
      if (i === resaltada) {
        ctx.setLineDash([]);
        ctx.lineWidth = 3;
        ctx.strokeStyle = foco;
        ctx.strokeRect(r.x - 3, r.y - 3, r.ancho + 6, r.alto + 6);
      }
    });

    const punto = this.actual()?.punto;
    if (punto && !this.capasOcultas().includes('punto')) {
      // Retícula: halo blanco + anillo morado + centro, legible sobre cualquier fondo.
      const px = punto.x * ancho;
      const py = punto.y * alto;
      ctx.setLineDash([]);
      for (const [grosor, variable] of [[4, '--qx-white'], [2, '--qx-purple']] as const) {
        ctx.lineWidth = grosor;
        ctx.strokeStyle = color(variable);
        ctx.beginPath();
        ctx.arc(px, py, 11, 0, Math.PI * 2);
        ctx.stroke();
      }
      ctx.fillStyle = color('--qx-purple');
      ctx.beginPath();
      ctx.arc(px, py, 2.5, 0, Math.PI * 2);
      ctx.fill();
    }
  }

  private desplazar(dx: number, dy: number): void {
    if (this.zoom() <= 1) return;
    const { x, y } = this.desplazamiento();
    this.desplazamiento.set(this.acotarDesplazamiento(x + dx, y + dy));
  }

  private acotarDesplazamiento(x: number, y: number): { x: number; y: number } {
    const img = this.imagen()?.nativeElement;
    const zoom = this.zoom();
    const maxX = img ? (img.clientWidth * (zoom - 1)) / 2 : 0;
    const maxY = img ? (img.clientHeight * (zoom - 1)) / 2 : 0;
    return { x: Math.max(-maxX, Math.min(maxX, x)), y: Math.max(-maxY, Math.min(maxY, y)) };
  }
}

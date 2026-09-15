import {
  ChangeDetectionStrategy,
  Component,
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
import { lucideEye, lucideLock, lucideRotateCcw, lucideZoomIn, lucideZoomOut } from '@ng-icons/lucide';

import { AvisoComponent } from './aviso.component';
import { EsqueletoComponent } from './esqueleto.component';
import { acotarZoom, bboxARect, indiceEnPunto, type CajaOverlay } from './evidence-viewer.logica';
import { formatearNumero } from './formato-es-co';

export interface MapaForense {
  readonly id: string;
  readonly etiqueta: string;
  /** `blob:` descargado con el JWT del validador desde `evidencias-derivadas`. */
  readonly url: string;
}

/** Una evidencia tal como la pinta el visor. Nunca incluye el original. */
export interface VistaEvidencia {
  /** id de la evidencia original (la que referencian el score card y los vehículos). */
  readonly id: string;
  readonly orden: number;
  readonly redactadaUrl: string | null;
  readonly miniaturaUrl: string | null;
  readonly mapas: readonly MapaForense[];
  readonly cajas: readonly CajaOverlay[];
  readonly cargando: boolean;
  readonly error: string | null;
}

type Pestana = 'redactada' | 'original' | 'mapa';

const PASO_DESPLAZAMIENTO = 40;

/**
 * `EvidenceViewer` (§9.2): redactada por defecto; «original» visible pero deshabilitada (solo la API
 * de custodia la sirve tras registrar el acceso); «mapa forense» solo si existe. Zoom y desplazamiento
 * con botones, rueda, arrastre y teclado; overlays en `<canvas>` desde las cajas normalizadas,
 * redibujados al redimensionar. La imagen se muestra sin filtros ni recortes.
 */
@Component({
  selector: 'qx-evidence-viewer',
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [NgIcon, AvisoComponent, EsqueletoComponent],
  viewProviders: [provideIcons({ lucideZoomIn, lucideZoomOut, lucideRotateCcw, lucideLock, lucideEye })],
  host: { 'data-testid': 'evidence-viewer' },
  template: `
    <div class="pestanas" role="tablist" aria-label="Versión de la evidencia">
      <button
        type="button"
        role="tab"
        id="ev-tab-redactada"
        aria-controls="ev-panel"
        [attr.aria-selected]="pestana() === 'redactada'"
        [attr.tabindex]="pestana() === 'redactada' ? 0 : -1"
        (click)="pestana.set('redactada')"
        (keydown)="navegarPestanas($event)"
        data-testid="tab-redactada"
      >
        Redactada
      </button>
      <button
        type="button"
        role="tab"
        id="ev-tab-original"
        aria-selected="false"
        aria-disabled="true"
        tabindex="-1"
        aria-describedby="ev-aviso-original"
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
          (click)="pestana.set('mapa')"
          (keydown)="navegarPestanas($event)"
          data-testid="tab-mapa"
        >
          Mapa forense
        </button>
      }
    </div>
    <qx-aviso id="ev-aviso-original" tono="info" testid="aviso-original">
      Ver el original requiere la API de custodia: el acceso queda registrado en la cadena.
    </qx-aviso>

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
        [attr.aria-checked]="mostrarOverlays()"
        (click)="mostrarOverlays.set(!mostrarOverlays())"
        data-testid="toggle-overlays"
      >
        <ng-icon name="lucideEye" size="20" strokeWidth="1.5" aria-hidden="true" /> Detecciones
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

    <div id="ev-panel" class="panel" role="tabpanel" [attr.aria-labelledby]="pestana() === 'mapa' ? 'ev-tab-mapa' : 'ev-tab-redactada'">
      @if (actual(); as ev) {
        @if (ev.cargando) {
          <qx-esqueleto [lineas]="1" alto="320px" />
        } @else if (ev.redactadaUrl) {
          <div
            class="visor"
            tabindex="0"
            role="group"
            [attr.aria-label]="'Evidencia ' + ev.orden + ' redactada'"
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
                [src]="ev.redactadaUrl"
                [alt]="'Evidencia ' + ev.orden + ', versión redactada'"
                draggable="false"
                (load)="dibujar()"
                data-testid="imagen-redactada"
              />
              @if (pestana() === 'mapa' && mapaActual(); as mapa) {
                <img class="mapa" [src]="mapa.url" alt="" [style.opacity]="opacidadMapa() / 100" draggable="false" />
              }
              <canvas #lienzo class="overlay" aria-hidden="true"></canvas>
            </div>
          </div>
          <p id="ev-ayuda-teclado" class="ayuda">
            + y − para zoom, 0 para restablecer, flechas para desplazar, [ y ] para recorrer detecciones, O para mostrarlas u ocultarlas.
          </p>
        } @else {
          <qx-aviso tono="warning" titulo="Sin versión redactada" testid="sin-redactada">
            {{ ev.error ?? 'Aún no hay una versión redactada de esta evidencia. El original solo se consulta por la API de custodia.' }}
          </qx-aviso>
        }

        @if (ev.cajas.length) {
          <ul class="leyenda" aria-label="Detecciones de la evidencia">
            @for (caja of ev.cajas; track caja.id; let i = $index) {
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
                  {{ caja.etiqueta }}@if (caja.confianza !== null) { · {{ fmt(caja.confianza, 2) }} }
                </button>
              </li>
            }
          </ul>
        } @else {
          <p class="ayuda">Sin detecciones registradas para esta evidencia.</p>
        }
      }
    </div>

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
                <span class="determinante">determinante</span>
              }
            </button>
          </li>
        }
      </ul>
    }
  `,
  styles: `
    :host { display: flex; flex-direction: column; gap: var(--qx-space-2); }
    .pestanas { display: flex; gap: var(--qx-space-1); border-bottom: 1px solid var(--qx-border-soft); }
    [role='tab'] { min-height: 32px; padding: 0 var(--qx-space-3); border: 0; border-bottom: 2px solid transparent; background: none; color: var(--qx-text-body); cursor: pointer; font-size: var(--qx-size-sm); display: inline-flex; align-items: center; gap: 4px; }
    [role='tab'][aria-selected='true'] { border-bottom-color: var(--qx-text-link); color: var(--qx-text-link); font-weight: var(--qx-weight-bold); }
    [role='tab'][aria-disabled='true'] { color: var(--qx-text-muted); cursor: not-allowed; }
    .herramientas { display: flex; align-items: center; flex-wrap: wrap; gap: var(--qx-space-1); font-size: var(--qx-size-sm); }
    .herramientas button, .herramientas select { min-height: 32px; min-width: 32px; display: inline-flex; align-items: center; gap: 4px; padding: 0 var(--qx-space-2); border: 1px solid var(--qx-border-soft); border-radius: var(--qx-radius-sm); background: var(--qx-bg); color: var(--qx-text-body); cursor: pointer; font-size: var(--qx-size-sm); }
    .herramientas button:disabled { opacity: 0.5; cursor: not-allowed; }
    [role='switch'][aria-checked='true'] { border-color: var(--qx-text-link); color: var(--qx-text-link); }
    .zoom { min-width: 3.5rem; text-align: center; font-variant-numeric: tabular-nums; }
    .control { color: var(--qx-text-muted); }
    .visor { position: relative; overflow: hidden; border-radius: var(--qx-radius); background: var(--qx-bg-sunken); touch-action: none; }
    .visor.arrastrable { cursor: grab; }
    .lienzo { position: relative; transform-origin: center center; }
    .lienzo img { display: block; width: 100%; height: auto; max-height: 70vh; object-fit: contain; user-select: none; }
    .lienzo .mapa { position: absolute; inset: 0; width: 100%; height: 100%; mix-blend-mode: normal; }
    .overlay { position: absolute; inset: 0; pointer-events: none; }
    .ayuda { margin: 0; font-size: var(--qx-size-xs); color: var(--qx-text-muted); }
    .leyenda, .miniaturas { list-style: none; margin: 0; padding: 0; display: flex; flex-wrap: wrap; gap: var(--qx-space-1); }
    .leyenda button { min-height: 32px; display: inline-flex; align-items: center; gap: 6px; padding: 0 var(--qx-space-2); border: 1px solid var(--qx-border-soft); border-radius: var(--qx-radius-sm); background: var(--qx-bg); color: var(--qx-text-body); cursor: pointer; font-size: var(--qx-size-xs); }
    .leyenda button[aria-pressed='true'] { border-color: var(--qx-text); font-weight: var(--qx-weight-bold); }
    .muestra { width: 14px; height: 10px; border: 2px solid var(--qx-border); border-radius: 2px; }
    [data-tipo='objetivo'] .muestra { border-color: var(--qx-blue); }
    [data-tipo='deteccion'] .muestra { border-style: dashed; }
    .miniaturas button { display: flex; flex-direction: column; align-items: flex-start; gap: 2px; padding: var(--qx-space-1); border: 1px solid var(--qx-border-soft); border-radius: var(--qx-radius-sm); background: var(--qx-bg); color: var(--qx-text-body); cursor: pointer; font-size: var(--qx-size-xs); }
    .miniaturas button[aria-pressed='true'] { border-color: var(--qx-text-link); }
    .miniaturas img { width: 96px; height: 64px; object-fit: contain; background: var(--qx-bg-sunken); }
    .determinante { padding: 0 4px; border-radius: var(--qx-radius-sm); background: var(--qx-info-bg); color: var(--qx-info); }
  `,
})
export class EvidenceViewerComponent {
  readonly evidencias = input.required<readonly VistaEvidencia[]>();
  readonly determinanteId = input<string | null>(null);
  readonly seleccionadaId = input<string | null>(null);
  readonly seleccionCambio = output<string>();

  protected readonly fmt = formatearNumero;
  protected readonly pestana = signal<Pestana>('redactada');
  protected readonly mostrarOverlays = signal(true);
  protected readonly resaltada = signal(-1);
  protected readonly zoom = signal(1);
  protected readonly desplazamiento = signal({ x: 0, y: 0 });
  protected readonly opacidadMapa = signal(60);
  protected readonly mapaId = signal<string | null>(null);

  protected readonly actualId = linkedSignal(
    () => this.seleccionadaId() ?? this.determinanteId() ?? this.evidencias()[0]?.id ?? null,
  );
  protected readonly actual = computed<VistaEvidencia | null>(
    () => this.evidencias().find((e) => e.id === this.actualId()) ?? this.evidencias().at(0) ?? null,
  );
  protected readonly mapaActual = computed<MapaForense | null>(() => {
    const mapas = this.actual()?.mapas ?? [];
    return mapas.find((m) => m.id === this.mapaId()) ?? mapas.at(0) ?? null;
  });
  protected readonly transformacion = computed(() => {
    const { x, y } = this.desplazamiento();
    return `translate(${x}px, ${y}px) scale(${this.zoom()})`;
  });

  private readonly host = inject<ElementRef<HTMLElement>>(ElementRef);
  private readonly imagen = viewChild<ElementRef<HTMLImageElement>>('imagen');
  private readonly lienzo = viewChild<ElementRef<HTMLCanvasElement>>('lienzo');
  private arrastre: { x: number; y: number; inicioX: number; inicioY: number } | null = null;

  constructor() {
    afterRenderEffect(() => {
      this.actual();
      this.resaltada();
      this.mostrarOverlays();
      this.pestana();
      this.imagen();
      this.dibujar();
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
        if (!this.actual()?.mapas.length && this.pestana() === 'mapa') this.pestana.set('redactada');
      });
    });
  }

  protected elegir(id: string): void {
    this.actualId.set(id);
    this.seleccionCambio.emit(id);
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
    const cajas = this.actual()?.cajas ?? [];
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
    const cajas = this.actual()?.cajas ?? [];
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

  protected navegarPestanas(evento: KeyboardEvent): void {
    if (evento.key !== 'ArrowRight' && evento.key !== 'ArrowLeft') return;
    evento.preventDefault();
    const orden: Pestana[] = this.actual()?.mapas.length ? ['redactada', 'original', 'mapa'] : ['redactada', 'original'];
    const actual = orden.indexOf(((evento.target as HTMLElement).id.replace('ev-tab-', '') as Pestana) || this.pestana());
    const siguiente = orden[(actual + (evento.key === 'ArrowRight' ? 1 : -1) + orden.length) % orden.length] ?? 'redactada';
    this.host.nativeElement.querySelector<HTMLElement>(`#ev-tab-${siguiente}`)?.focus();
    if (siguiente !== 'original') this.pestana.set(siguiente);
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
    const azul = color('--qx-blue');
    const borde = color('--qx-border');
    const foco = color('--qx-text');
    const resaltada = this.resaltada();

    (this.actual()?.cajas ?? []).forEach((caja, i) => {
      const r = bboxARect(caja.bbox, ancho, alto);
      if (!r) return;
      ctx.setLineDash(caja.tipo === 'deteccion' ? [6, 4] : []);
      ctx.lineWidth = caja.tipo === 'objetivo' ? 2 : 1.5;
      ctx.strokeStyle = caja.tipo === 'objetivo' ? azul : borde;
      ctx.strokeRect(r.x, r.y, r.ancho, r.alto);
      if (i === resaltada) {
        ctx.setLineDash([]);
        ctx.lineWidth = 3;
        ctx.strokeStyle = foco;
        ctx.strokeRect(r.x - 3, r.y - 3, r.ancho + 6, r.alto + 6);
      }
    });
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

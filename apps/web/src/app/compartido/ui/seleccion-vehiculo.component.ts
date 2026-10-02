import {
  ChangeDetectionStrategy,
  Component,
  DestroyRef,
  ElementRef,
  afterNextRender,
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

import {
  ETIQUETAS_CLASE,
  aObjetivo,
  etiquetaDeteccion,
  seguirObjetivo,
  type Caja,
  type Deteccion,
  type EstadoDetector,
  type ObjetivoCaptura,
  type ResultadoSeleccion,
} from '../../funcionalidades/captura/deteccion/deteccion';
import { ReticuloComponent } from '../../funcionalidades/captura/reticulo.component';
import {
  anclajeEnCaja,
  cajaEnElemento,
  cajaEnPunto,
  fotogramaAElemento,
  puntoEnCaja,
  regionLupa,
  tapAFotograma,
  type Ajuste,
  type Punto,
  type Tamano,
} from '../../funcionalidades/captura/servicios/tap';
import { posicionLupa, rectRotulo } from './seleccion-vehiculo.logica';

const PASO_TECLADO = 0.05;
const DIAMETRO_LUPA = 112;
const AUMENTO_LUPA = 2;
const LUPA_MS = 1400;
const limitar = (v: number) => Math.min(1, Math.max(0, v));
const FLECHAS: Readonly<Record<string, readonly [number, number]>> = {
  ArrowLeft: [-PASO_TECLADO, 0],
  ArrowRight: [PASO_TECLADO, 0],
  ArrowUp: [0, -PASO_TECLADO],
  ArrowDown: [0, PASO_TECLADO],
};

interface CajaVista {
  readonly clave: number;
  readonly caja: Caja;
  readonly etiqueta: string;
  readonly etiquetaDentro: boolean;
}

/**
 * Selección «lock-on» del vehículo objetivo sobre un `<video>` o una imagen (diseno-marca §8.1). Se superpone al medio
 * (`position: absolute; inset: 0`) y dibuja las cajas del detector en vivo (esquinas finas, etiqueta «Carro · 87 %»).
 * Al tocar una caja (o recorrerlas con Intro) el vehículo queda fijado: las esquinas se contraen hacia él con un rebote,
 * un halo late, la caja pasa a `--qx-blue` con «Vehículo marcado · Carro 87 %», vibra 30 ms, lo anuncia un `aria-live`
 * y una lupa 2× confirma la zona sin tapar el rótulo ni la caja (`posicionLupa`: debajo, a un lado o en la esquina
 * libre del visor, y acompaña al objetivo mientras se ve). El objetivo fijado sigue al vehículo entre fotogramas. Tocar
 * fuera de las cajas, o un detector `cargando`/`no_disponible`, deja la marca manual con el retículo; las flechas la
 * mueven y Escape la quita.
 *
 * Coordenadas: `detecciones` y el resultado en el FOTOGRAMA (0..1); `ajuste` dice cómo se pinta el medio en el elemento
 * (`cover` para el visor en vivo, `contain` para una imagen completa con franjas).
 */
@Component({
  selector: 'qx-seleccion-vehiculo',
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [ReticuloComponent],
  host: { 'data-testid': 'seleccion-vehiculo', '[attr.data-detector]': 'estadoDetector()', '[attr.data-modo]': 'modo()' },
  template: `
    <button
      type="button"
      class="zona"
      data-testid="zona-tap"
      [attr.aria-label]="etiquetaZona()"
      (click)="tocar($event)"
      (keydown)="tecla($event)"
    ></button>
    <div class="capa" aria-hidden="true">
      @for (c of cajas(); track c.clave) {
        <div class="caja" data-testid="caja-vehiculo" [style.left.%]="c.caja[0] * 100" [style.top.%]="c.caja[1] * 100" [style.width.%]="c.caja[2] * 100" [style.height.%]="c.caja[3] * 100">
          <i class="e a"></i><i class="e b"></i><i class="e c"></i><i class="e d"></i>
          <span class="rotulo" [class.dentro]="c.etiquetaDentro">{{ c.etiqueta }}</span>
        </div>
      }
      @for (f of fijadaVista(); track f.clave) {
        <div class="caja fijada" data-testid="objetivo-fijado" [style.left.%]="f.caja[0] * 100" [style.top.%]="f.caja[1] * 100" [style.width.%]="f.caja[2] * 100" [style.height.%]="f.caja[3] * 100">
          <i class="e a"></i><i class="e b"></i><i class="e c"></i><i class="e d"></i>
          <span class="rotulo" [class.dentro]="f.etiquetaDentro">{{ f.etiqueta }}</span>
        </div>
      }
      @for (m of marcaManual(); track m) {
        <qx-reticulo [x]="m.x" [y]="m.y" />
      }
      <canvas #lupa class="lupa" data-testid="lupa" [class.visible]="lupaVisible()" [style.left.px]="lupaPos().x" [style.top.px]="lupaPos().y"></canvas>
    </div>
    <span class="indicador" data-testid="indicador-deteccion" [attr.data-estado]="estadoDetector()">{{ textoIndicador() }}</span>
    <p class="qx-visually-hidden" aria-live="polite" data-testid="anuncio-seleccion">{{ anuncio() }}</p>
  `,
  styles: `
    :host { position: absolute; inset: 0; display: block; }
    .zona { position: absolute; inset: 0; width: 100%; height: 100%; padding: 0; border: 0; background: transparent; cursor: crosshair; border-radius: var(--qx-radius-lg); }
    .zona:focus-visible { box-shadow: inset 0 0 0 3px var(--qx-white), var(--qx-focus-ring); }
    .capa { position: absolute; inset: 0; pointer-events: none; overflow: hidden; border-radius: var(--qx-radius-lg); }
    .caja { position: absolute; --c: var(--qx-white); --g: 2px; --l: 14px; transition: left 110ms linear, top 110ms linear, width 110ms linear, height 110ms linear; }
    .e { position: absolute; width: var(--l); height: var(--l); border: 0 solid var(--c); filter: drop-shadow(0 0 1px var(--qx-dark)); }
    .a { left: 0; top: 0; border-width: var(--g) 0 0 var(--g); } .b { right: 0; top: 0; border-width: var(--g) var(--g) 0 0; }
    .c { right: 0; bottom: 0; border-width: 0 var(--g) var(--g) 0; } .d { left: 0; bottom: 0; border-width: 0 0 var(--g) var(--g); }
    .caja:not(.fijada) { opacity: 0.85; }
    .rotulo { position: absolute; left: 0; bottom: calc(100% + 4px); padding: 2px 6px; border-radius: var(--qx-radius-sm); background: var(--qx-dark); color: var(--qx-white); font-size: var(--qx-size-xs); line-height: var(--qx-lh-xs); font-weight: var(--qx-weight-bold); white-space: nowrap; }
    .rotulo.dentro { bottom: auto; top: 4px; left: 4px; }
    .fijada { --c: var(--qx-blue); --g: 3px; --l: 20px; z-index: 1; }
    .fijada .e { filter: drop-shadow(0 0 1.5px var(--qx-white)); animation: fijar 320ms cubic-bezier(0.34, 1.56, 0.64, 1) both; }
    .fijada .a { --dx: -18px; --dy: -18px; } .fijada .b { --dx: 18px; --dy: -18px; } .fijada .c { --dx: 18px; --dy: 18px; } .fijada .d { --dx: -18px; --dy: 18px; }
    .fijada::after { content: ''; position: absolute; inset: 0; border-radius: var(--qx-radius-sm); box-shadow: 0 0 0 2px var(--qx-blue); opacity: 0; animation: halo 700ms ease-out 200ms; }
    .fijada .rotulo { background: var(--qx-blue); color: var(--qx-white); font-size: var(--qx-size-sm); animation: aparecer 200ms ease-out 180ms both; }
    @keyframes fijar { from { transform: translate(var(--dx), var(--dy)) scale(1.6); opacity: 0; } to { transform: none; opacity: 1; } }
    @keyframes halo { 0% { opacity: 0.9; box-shadow: 0 0 0 2px var(--qx-blue); } 100% { opacity: 0; box-shadow: 0 0 0 14px var(--qx-blue); } }
    @keyframes aparecer { from { opacity: 0; } to { opacity: 1; } }
    .lupa { position: absolute; z-index: 2; width: 112px; height: 112px; border-radius: 50%; border: 3px solid var(--qx-white); box-shadow: var(--qx-shadow-3); background: var(--qx-dark); opacity: 0; transform: scale(0.6); transition: opacity 160ms ease-out, transform 200ms cubic-bezier(0.34, 1.56, 0.64, 1); }
    .lupa.visible { opacity: 1; transform: none; }
    .indicador { position: absolute; top: var(--qx-space-2); left: var(--qx-space-2); padding: 2px var(--qx-space-2); border-radius: var(--qx-radius-pill); background: var(--qx-dark); color: var(--qx-white); font-size: var(--qx-size-xs); line-height: var(--qx-lh-xs); pointer-events: none; }
    @media (prefers-reduced-motion: reduce) { .caja, .lupa { transition: none; } .fijada .e, .fijada .rotulo, .fijada::after { animation: none; } }
  `,
})
export class SeleccionVehiculoComponent {
  /** Detecciones del fotograma actual (0..1 del fotograma). */
  readonly detecciones = input<readonly Deteccion[]>([]);
  /** Tamaño en píxeles del fotograma (`videoWidth`×`videoHeight` o `naturalWidth`×`naturalHeight`). */
  readonly fotograma = input<Tamano>({ ancho: 0, alto: 0 });
  readonly ajuste = input<Ajuste>('cover');
  readonly estadoDetector = input<EstadoDetector>('inactivo');
  /** Medio del que la lupa copia la zona ampliada (opcional). */
  readonly fuente = input<HTMLVideoElement | HTMLImageElement | null>(null);

  /** Cada cambio de la selección (también cuando el objetivo fijado se mueve); null al quitarla. */
  readonly seleccion = output<ResultadoSeleccion | null>();
  /**
   * Toque confirmado del ciudadano (tap en el visor o Intro). A diferencia de `seleccion`, NO se emite cuando el
   * objetivo fijado se mueve entre fotogramas ni al limpiar: quien graba solo dispara con una acción explícita.
   */
  readonly confirmado = output<ResultadoSeleccion | null>();

  private readonly host = inject<ElementRef<HTMLElement>>(ElementRef);
  private readonly destroyRef = inject(DestroyRef);
  private readonly lupa = viewChild<ElementRef<HTMLCanvasElement>>('lupa');
  private readonly tamano = signal<Tamano>({ ancho: 0, alto: 0 });

  /** Vehículo fijado (sigue al vehículo entre fotogramas). */
  private readonly fijada = signal<Deteccion | null>(null);
  /** Dónde tocó el ciudadano dentro de la caja fijada (0..1 de la caja). */
  private readonly anclaje = signal<Punto>({ x: 0.5, y: 0.5 });
  private readonly via = signal<ObjetivoCaptura['seleccion']>('tap');
  /** Marca manual en fracción del elemento (modo tap clásico). */
  private readonly manual = signal<Punto | null>(null);
  private readonly bloqueo = signal(0);
  protected readonly anuncio = signal('');
  protected readonly lupaVisible = signal(false);
  private temporizadorLupa: ReturnType<typeof setTimeout> | undefined;

  protected readonly modo = computed(() => (this.fijada() ? 'objetivo' : this.manual() ? 'manual' : 'ninguno'));
  protected readonly marcaManual = computed(() => {
    const m = this.manual();
    return m ? [m] : [];
  });

  protected readonly cajas = computed<CajaVista[]>(() => {
    const fijada = this.fijada();
    const detecciones = this.detecciones();
    // La caja que ya es el objetivo (o la que lo seguirá en este fotograma) se dibuja solo como fijada.
    const seguida = fijada ? seguirObjetivo(fijada, detecciones) : null;
    return detecciones
      .filter((d) => d !== fijada && d !== seguida)
      .map((d, i) => this.vista(d, i, etiquetaDeteccion(d)))
      .filter((c): c is CajaVista => c !== null);
  });

  protected readonly fijadaVista = computed<CajaVista[]>(() => {
    const f = this.fijada();
    if (!f) return [];
    const vista = this.vista(f, this.bloqueo(), `Vehículo marcado · ${ETIQUETAS_CLASE[f.clase]} ${Math.round(f.confianza * 100)} %`);
    return vista ? [vista] : [];
  });

  /** Posición de la lupa fuera de la caja fijada y de su rótulo; sin objetivo conserva la última (se desvanece allí). */
  protected readonly lupaPos = linkedSignal<Punto | null, Punto>({
    source: () => this.geometriaLupa(),
    computation: (posicion, previa) => posicion ?? previa?.value ?? { x: 0, y: 0 },
  });

  private readonly geometriaLupa = computed<Punto | null>(() => {
    const f = this.fijada();
    const vista = this.fijadaVista()[0];
    const t = this.tamano();
    if (!f || !vista || t.ancho <= 0 || t.alto <= 0) return null;
    const caja = { x: vista.caja[0] * t.ancho, y: vista.caja[1] * t.alto, ancho: vista.caja[2] * t.ancho, alto: vista.caja[3] * t.alto };
    const toque = fotogramaAElemento(puntoEnCaja(f.bbox, this.anclaje()), t, this.fotograma(), this.ajuste());
    return posicionLupa(t, caja, rectRotulo(caja, vista.etiqueta, vista.etiquetaDentro, t), { x: toque.x * t.ancho, y: toque.y * t.alto }, DIAMETRO_LUPA);
  });

  protected readonly textoIndicador = computed(() => {
    switch (this.estadoDetector()) {
      case 'listo':
        return this.detecciones().length && this.modo() === 'ninguno' ? 'Detección asistida · toca el vehículo' : 'Detección asistida';
      case 'no_disponible':
        return 'Selección manual';
      default:
        return 'Detección asistida cargando…';
    }
  });

  protected readonly etiquetaZona = computed(() => {
    const f = this.fijada();
    if (f) return `Vehículo marcado: ${etiquetaDeteccion(f)}. Toca otro vehículo para cambiarlo, Intro pasa al siguiente y Escape quita la marca`;
    if (this.manual()) return 'Vehículo marcado. Toca otro punto o usa las flechas para ajustar la marca';
    const n = this.detecciones().length;
    if (n) return `Toca el vehículo en la imagen para marcarlo. Con teclado, Intro recorre ${n === 1 ? 'el vehículo detectado' : `los ${n} vehículos detectados`} y las flechas mueven una marca manual`;
    return 'Toca el vehículo en la imagen para marcarlo. Con teclado, pulsa Intro y ajusta con las flechas';
  });

  constructor() {
    // Seguimiento: el objetivo fijado toma la caja nueva que le corresponde; si el vehículo sale de cuadro, se queda quieto.
    effect(() => {
      const nuevas = this.detecciones();
      untracked(() => {
        const f = this.fijada();
        if (!f) return;
        const siguiente = seguirObjetivo(f, nuevas);
        if (siguiente && siguiente !== f) {
          this.fijada.set(siguiente);
          this.emitir();
        }
      });
    });
    afterNextRender(() => {
      const medir = () => {
        const r = this.host.nativeElement.getBoundingClientRect();
        this.tamano.set({ ancho: r.width, alto: r.height });
      };
      medir();
      if (typeof ResizeObserver === 'function') {
        const observador = new ResizeObserver(medir);
        observador.observe(this.host.nativeElement);
        this.destroyRef.onDestroy(() => observador.disconnect());
      }
    });
    this.destroyRef.onDestroy(() => clearTimeout(this.temporizadorLupa));
  }

  /** La selección calculada ahora (con el tamaño actual del elemento); null sin marca. */
  resultado(): ResultadoSeleccion | null {
    const f = this.fijada();
    if (f) return { tap: puntoEnCaja(f.bbox, this.anclaje()), objetivo: aObjetivo(f, this.via()) };
    const m = this.manual();
    return m ? { tap: tapAFotograma(m, this.medir(), this.fotograma(), this.ajuste()) } : null;
  }

  /** Quita la marca (tras disparar). */
  limpiar(): void {
    if (!this.fijada() && !this.manual()) return;
    this.fijada.set(null);
    this.manual.set(null);
    this.ocultarLupa();
    this.emitir();
  }

  protected tocar(evento: MouseEvent): void {
    const zona = (evento.currentTarget as HTMLElement).getBoundingClientRect();
    if (evento.detail === 0 || zona.width === 0 || zona.height === 0) {
      this.intro();
      return;
    }
    const fraccion = { x: limitar((evento.clientX - zona.left) / zona.width), y: limitar((evento.clientY - zona.top) / zona.height) };
    const tamano = { ancho: zona.width, alto: zona.height };
    this.tamano.set(tamano);
    const punto = tapAFotograma(fraccion, tamano, this.fotograma(), this.ajuste());
    const elegida = cajaEnPunto(this.detecciones(), punto);
    if (elegida) this.fijar(elegida, anclajeEnCaja(elegida.bbox, punto), 'tap');
    else {
      this.marcarManual(fraccion);
      this.confirmar();
    }
  }

  protected tecla(evento: KeyboardEvent): void {
    if (evento.key === 'Escape') {
      if (this.fijada() || this.manual()) {
        evento.preventDefault();
        this.limpiar();
        this.anuncio.set('Marca quitada');
      }
      return;
    }
    const delta = FLECHAS[evento.key];
    if (!delta) return;
    evento.preventDefault();
    const actual = this.manual() ?? this.puntoElementoFijado() ?? { x: 0.5, y: 0.5 };
    this.marcarManual({ x: limitar(actual.x + delta[0]), y: limitar(actual.y + delta[1]) });
  }

  /** Intro/Espacio: recorre los vehículos detectados de izquierda a derecha; sin detecciones, marca el centro. */
  private intro(): void {
    const ordenadas = [...this.detecciones()].sort((a, b) => a.bbox[0] + a.bbox[2] / 2 - (b.bbox[0] + b.bbox[2] / 2));
    if (!ordenadas.length) {
      this.marcarManual(this.manual() ?? { x: 0.5, y: 0.5 });
      this.confirmar();
      return;
    }
    const actual = this.fijada();
    const indice = actual ? ordenadas.indexOf(actual) : -1;
    this.fijar(ordenadas[(indice + 1) % ordenadas.length]!, { x: 0.5, y: 0.5 }, 'detector');
  }

  private fijar(d: Deteccion, anclaje: Punto, via: ObjetivoCaptura['seleccion']): void {
    this.manual.set(null);
    this.fijada.set(d);
    this.anclaje.set(anclaje);
    this.via.set(via);
    this.bloqueo.update((n) => n + 1);
    navigator.vibrate?.(30);
    this.anuncio.set(`Vehículo marcado: ${ETIQUETAS_CLASE[d.clase]}, ${Math.round(d.confianza * 100)} %`);
    this.mostrarLupa(puntoEnCaja(d.bbox, anclaje));
    this.emitir();
    this.confirmar();
  }

  private marcarManual(fraccion: Punto): void {
    const eraFijada = !!this.fijada();
    this.fijada.set(null);
    this.manual.set(fraccion);
    this.anuncio.set(eraFijada || !this.detecciones().length ? 'Punto marcado' : 'Punto marcado. Puedes tocar un vehículo detectado para fijarlo');
    this.emitir();
  }

  private emitir(): void {
    this.seleccion.emit(this.resultado());
  }

  /** Emite el toque confirmado (solo lo llaman `tocar()`, `intro()` y `fijar()`); el seguimiento nunca lo emite. */
  private confirmar(): void {
    this.confirmado.emit(this.resultado());
  }

  private medir(): Tamano {
    const t = this.tamano();
    if (t.ancho > 0 && t.alto > 0) return t;
    const r = this.host.nativeElement.getBoundingClientRect();
    return { ancho: r.width, alto: r.height };
  }

  private puntoElementoFijado(): Punto | null {
    const f = this.fijada();
    if (!f) return null;
    const p = fotogramaAElemento(puntoEnCaja(f.bbox, this.anclaje()), this.medir(), this.fotograma(), this.ajuste());
    return { x: limitar(p.x), y: limitar(p.y) };
  }

  private vista(d: Deteccion, clave: number, etiqueta: string): CajaVista | null {
    const tamano = this.tamano();
    const medido = tamano.ancho > 0 && tamano.alto > 0 && this.fotograma().ancho > 0;
    const caja = medido ? cajaEnElemento(d.bbox, tamano, this.fotograma(), this.ajuste()) : d.bbox;
    return caja ? { clave, caja, etiqueta, etiquetaDentro: caja[1] < 0.08 } : null;
  }

  /** Lupa 2× de la zona tocada, dibujada una vez en un canvas y visible un instante; `lupaPos` la coloca. */
  private mostrarLupa(punto: Punto): void {
    const canvas = this.lupa()?.nativeElement;
    const fuente = this.fuente();
    const tamano = this.medir();
    if (this.tamano().ancho <= 0 || this.tamano().alto <= 0) this.tamano.set(tamano);
    const region = regionLupa(punto, tamano, this.fotograma(), this.ajuste(), DIAMETRO_LUPA, AUMENTO_LUPA);
    if (!canvas || !fuente || !region) return;
    let ctx: CanvasRenderingContext2D | null = null;
    try {
      const ppp = Math.min(window.devicePixelRatio || 1, 2);
      canvas.width = canvas.height = Math.round(DIAMETRO_LUPA * ppp);
      ctx = canvas.getContext('2d');
      ctx?.drawImage(fuente, region.sx, region.sy, region.sw, region.sh, 0, 0, canvas.width, canvas.height);
    } catch {
      ctx = null;
    }
    if (!ctx) return;
    this.lupaVisible.set(true);
    clearTimeout(this.temporizadorLupa);
    this.temporizadorLupa = setTimeout(() => this.lupaVisible.set(false), LUPA_MS);
  }

  private ocultarLupa(): void {
    clearTimeout(this.temporizadorLupa);
    this.lupaVisible.set(false);
  }
}

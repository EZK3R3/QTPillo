import {
  ChangeDetectionStrategy,
  Component,
  DestroyRef,
  ElementRef,
  computed,
  effect,
  inject,
  input,
  output,
  signal,
  viewChild,
} from '@angular/core';
import { NgIcon, provideIcons } from '@ng-icons/core';
import { lucideCameraOff, lucideRefreshCw, lucideVideo } from '@ng-icons/lucide';

import { SeleccionVehiculoComponent } from '../../../compartido/ui/seleccion-vehiculo.component';
import { seguirObjetivo, type Caja, type Deteccion, type ResultadoSeleccion } from '../deteccion/deteccion';
import { DetectorVehiculosService } from '../deteccion/detector-vehiculos.service';
import { CamaraService, instruccionesPermisoCamara } from '../servicios/camara.service';
import type { Tamano } from '../servicios/tap';
import type { ContextoEnvioClip } from './envio-clip.component';
import { MENSAJE_NO_REPRODUCIBLE, MENSAJE_SIN_MIME, esFalloClip, GrabadorClipService, type ClipLocal } from './grabador-clip.service';
import { MAX_CLIPS_SESION } from './limites-vigilancia';
import { RevisionClipsComponent } from './revision-clips.component';
import { SesionVigilanciaService } from './sesion-vigilancia.service';

/**
 * Vigilancia local (CA-captura-local-clip): cámara en vivo, vehículo objetivo tocado en pantalla y agenda
 * de sesión de 15 min en primer plano. Cada toque válido dispara una captura con pre-roll; al llegar a 3
 * clips la sesión termina y presenta la revisión local. Sin GPS, sin backend y sin envío: los clips viven
 * como Object URLs en el dispositivo hasta que se descartan o se sale de la pantalla.
 */
@Component({
  selector: 'qx-vigilancia',
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [NgIcon, SeleccionVehiculoComponent, RevisionClipsComponent],
  providers: [CamaraService, DetectorVehiculosService, GrabadorClipService, SesionVigilanciaService],
  viewProviders: [provideIcons({ lucideCameraOff, lucideRefreshCw, lucideVideo })],
  template: `
    <div class="pantalla" data-testid="vigilancia">
      @if (mostrarRevision()) {
        <qx-revision-clips [clips]="clips()" [sesionCompleta]="clips().length >= limite" [contexto]="contexto()" (descartar)="descartar($event)" (continuar)="iniciar()" />
      } @else {
        <div class="visor" data-testid="visor-vigilancia" [attr.data-camara]="camara.estado()">
          <video #video playsinline muted autoplay disablepictureinpicture aria-hidden="true" (loadedmetadata)="medirVideo()" (resize)="medirVideo()"></video>
          @if (camara.estado() === 'activa') {
            <qx-seleccion-vehiculo
              [detecciones]="detector.detecciones()"
              [fotograma]="fotograma()"
              [estadoDetector]="detector.estado()"
              [fuente]="video"
              (seleccion)="seleccion.set($event)"
            />
          } @else if (camara.estado() !== 'inactiva' && camara.estado() !== 'solicitando') {
            <div class="aviso" role="alert" data-testid="camara-no-disponible">
              <ng-icon name="lucideCameraOff" size="40" strokeWidth="1.5" aria-hidden="true" />
              <p class="titulo">{{ tituloCamara() }}</p>
              @if (camara.estado() === 'denegada') {
                <p>{{ ayudaPermiso }}</p>
              }
              <button type="button" class="reintentar" (click)="encender()">
                <ng-icon name="lucideRefreshCw" size="20" strokeWidth="1.5" aria-hidden="true" />Intentar de nuevo
              </button>
            </div>
          }
        </div>

        @if (sesion.estado() === 'inactiva') {
          <button type="button" class="iniciar" data-testid="btn-iniciar-vigilancia" (click)="iniciar()">
            <ng-icon name="lucideVideo" size="20" strokeWidth="1.5" aria-hidden="true" />Iniciar vigilancia
          </button>
        }

        <div class="fila">
          <span class="tiempo" data-testid="tiempo-restante"><ng-icon name="lucideVideo" size="16" strokeWidth="1.5" aria-hidden="true" />{{ tiempo() }}</span>
          <span class="contador" data-testid="contador-clips" aria-live="polite">{{ clips().length }} de {{ limite }}</span>
        </div>

        @if (sesion.limiteDiario()) {
          <p class="limite" role="alert" data-testid="limite-diario">{{ sesion.mensajeLimite() }}</p>
        }
        @if (sesion.aviso(); as avisoSesion) {
          <p class="aviso-pausa" role="alert" data-testid="aviso-pausa">{{ avisoSesion }}</p>
        }
        @if (fallo()) {
          <p class="fallo" role="alert" data-testid="fallo-clip">{{ fallo() }}</p>
        }

        <button
          type="button"
          class="disparador"
          data-testid="btn-disparar-clip"
          aria-label="Capturar clip del vehículo marcado"
          [disabled]="!puedeCapturar()"
          [attr.aria-busy]="capturando() ? 'true' : null"
          (click)="disparar()"
        >
          <span aria-hidden="true"></span>
        </button>
        <p class="instruccion" data-testid="instruccion-vigilancia" aria-live="polite">{{ instruccion() }}</p>
      }
    </div>
  `,
  styles: `
    :host { display: block; }
    .pantalla { display: flex; flex-direction: column; gap: var(--qx-space-3); }
    .visor { position: relative; overflow: hidden; border-radius: var(--qx-radius-lg); background: var(--qx-dark); height: min(58dvh, 560px); min-height: 300px; }
    video { position: absolute; inset: 0; width: 100%; height: 100%; object-fit: cover; }
    .aviso { position: absolute; inset: 0; display: flex; flex-direction: column; align-items: center; justify-content: center; gap: var(--qx-space-3); padding: var(--qx-space-5); text-align: center; color: var(--qx-white); }
    .aviso p { margin: 0; max-width: 34ch; color: var(--qx-white); }
    .aviso .titulo { font-weight: var(--qx-weight-bold); }
    .reintentar { display: inline-flex; align-items: center; gap: var(--qx-space-2); min-height: var(--qx-tap-min); padding: 0 var(--qx-space-4); border: 1px solid var(--qx-white); border-radius: var(--qx-radius); background: transparent; color: var(--qx-white); font-weight: var(--qx-weight-bold); cursor: pointer; }
    .iniciar { display: inline-flex; align-items: center; justify-content: center; gap: var(--qx-space-2); min-height: var(--qx-tap-min); padding: 0 var(--qx-space-4); border: 0; border-radius: var(--qx-radius); background: var(--qx-text-link); color: var(--qx-white); font-weight: var(--qx-weight-bold); cursor: pointer; }
    .fila { display: flex; justify-content: space-between; gap: var(--qx-space-2); font-size: var(--qx-size-sm); color: var(--qx-text-muted); }
    .fila span { display: inline-flex; align-items: center; gap: var(--qx-space-1); }
    .contador { font-weight: var(--qx-weight-bold); color: var(--qx-text); }
    .limite, .aviso-pausa, .fallo { margin: 0; text-align: center; }
    .limite, .aviso-pausa { color: var(--qx-danger); }
    .fallo { color: var(--qx-danger); }
    .disparador { align-self: center; width: 72px; height: 72px; display: grid; place-items: center; border: 4px solid var(--qx-bg); border-radius: 50%; background: var(--qx-dark); box-shadow: 0 0 0 2px var(--qx-border); cursor: pointer; transition: transform 120ms ease-out; }
    .disparador span { width: 54px; height: 54px; border: 2px solid var(--qx-white); border-radius: 50%; }
    .disparador:active:not(:disabled) { transform: scale(0.94); }
    .disparador:disabled { opacity: 0.45; cursor: not-allowed; }
    .disparador:focus-visible { border-radius: 50%; box-shadow: 0 0 0 2px var(--qx-border), var(--qx-focus-ring); }
    .instruccion { margin: 0; text-align: center; color: var(--qx-text); }
  `,
})
export class VigilanciaComponent {
  /** Contexto de envío que aporta `/reportar`; sin él la revisión queda solo local. */
  readonly contexto = input<ContextoEnvioClip | null>(null);
  /** Se emite con cada clip capturado y reproducible. */
  readonly clipListo = output<ClipLocal>();
  /** Se emite al completar el cupo de clips de la sesión. */
  readonly sesionCompleta = output<void>();

  protected readonly camara = inject(CamaraService);
  protected readonly detector = inject(DetectorVehiculosService);
  protected readonly sesion = inject(SesionVigilanciaService);
  private readonly grabador = inject(GrabadorClipService);
  private readonly video = viewChild<ElementRef<HTMLVideoElement>>('video');
  private readonly selector = viewChild(SeleccionVehiculoComponent);

  protected readonly limite = MAX_CLIPS_SESION;
  protected readonly ayudaPermiso = instruccionesPermisoCamara(navigator.userAgent);
  protected readonly seleccion = signal<ResultadoSeleccion | null>(null);
  protected readonly objetivo = signal<Deteccion | null>(null);
  protected readonly fotograma = signal<Tamano>({ ancho: 0, alto: 0 });
  protected readonly clips = signal<readonly ClipLocal[]>([]);
  protected readonly capturando = signal(false);
  protected readonly fallo = signal('');

  protected readonly mostrarRevision = computed(() => this.sesion.estado() === 'finalizada' || this.clips().length >= MAX_CLIPS_SESION);

  protected readonly puedeCapturar = computed(
    () =>
      this.camara.estado() === 'activa' &&
      this.sesion.estado() === 'vigilando' &&
      this.seleccion() !== null &&
      this.clips().length < MAX_CLIPS_SESION &&
      !this.capturando() &&
      !this.sesion.limiteDiario(),
  );

  protected readonly tiempo = computed(() => {
    const total = Math.ceil(this.sesion.restanteMs() / 1000);
    const minutos = Math.floor(total / 60);
    const segundos = total % 60;
    return `${String(minutos).padStart(2, '0')}:${String(segundos).padStart(2, '0')}`;
  });

  protected readonly instruccion = computed(() => {
    if (this.sesion.limiteDiario()) return this.sesion.mensajeLimite();
    const camara = this.camara.estado();
    if (camara === 'inactiva' || camara === 'solicitando') return 'Activando la cámara';
    if (camara !== 'activa') return 'Necesitamos la cámara para capturar el clip';
    if (this.sesion.estado() === 'pausada') return 'La captura está en pausa. Volvé a la app para continuar';
    if (this.sesion.estado() === 'finalizada') return 'La sesión terminó';
    if (this.sesion.estado() === 'inactiva') return 'Iniciá la vigilancia para empezar';
    if (!this.seleccion()) return 'Toca el vehículo antes de capturar';
    return 'Listo. Toca el disparador para capturar el clip';
  });

  protected readonly tituloCamara = computed(() => {
    switch (this.camara.estado()) {
      case 'denegada':
        return 'La cámara está bloqueada para esta página';
      case 'ocupada':
        return 'Otra aplicación está usando la cámara. Ciérrala e inténtalo de nuevo';
      default:
        return 'No encontramos una cámara disponible en este dispositivo';
    }
  });

  constructor() {
    // El detector corre solo durante la vigilancia activa; con la sesión pausada o terminada queda en pausa.
    effect(() => {
      const video = this.video();
      if (this.sesion.estado() === 'vigilando' && this.camara.estado() === 'activa' && video) {
        void this.detector.iniciar(video.nativeElement);
      } else {
        this.detector.pausar();
      }
    });
    inject(DestroyRef).onDestroy(() => {
      this.grabador.detenerAnillo();
      this.camara.detener();
      this.sesion.finalizar('abandono');
      this.revocarClips();
    });
  }

  protected async iniciar(): Promise<void> {
    this.revocarClips();
    this.clips.set([]);
    this.fallo.set('');
    this.sesion.iniciar();
    if (this.sesion.limiteDiario()) return;
    await this.encender();
  }

  protected async encender(): Promise<void> {
    const video = this.video()?.nativeElement;
    if (!video) return;
    await this.camara.iniciar(video);
    const stream = video.srcObject as MediaStream | null;
    if (stream && !this.grabador.iniciarAnillo(stream)) this.fallo.set(MENSAJE_SIN_MIME);
  }

  protected medirVideo(): void {
    const video = this.video()?.nativeElement;
    if (!video) return;
    this.fotograma.set({ ancho: video.videoWidth, alto: video.videoHeight });
  }

  protected async disparar(): Promise<void> {
    if (!this.puedeCapturar()) return;
    const seleccion = this.selector()?.resultado() ?? this.seleccion();
    if (!seleccion) return;
    this.objetivo.set(
      seleccion.objetivo
        ? { bbox: [...seleccion.objetivo.bbox] as unknown as Caja, clase: seleccion.objetivo.clase, confianza: seleccion.objetivo.confianza }
        : null,
    );
    this.capturando.set(true);
    this.fallo.set('');
    this.detector.pausar();
    try {
      const resultado = await this.grabador.dispararClip({ preS: 3, maxPostS: 20, seguirVisible: () => this.objetivoVisible() });
      if (esFalloClip(resultado)) {
        this.fallo.set(resultado.mensaje);
        return;
      }
      this.clips.update((clips) => [...clips, resultado]);
      this.sesion.registrarClip();
      this.selector()?.limpiar();
      this.seleccion.set(null);
      this.clipListo.emit(resultado);
      if (this.clips().length >= MAX_CLIPS_SESION) this.sesionCompleta.emit();
    } catch {
      this.fallo.set(MENSAJE_NO_REPRODUCIBLE);
    } finally {
      this.capturando.set(false);
      if (this.sesion.estado() === 'vigilando') this.detector.reanudar();
    }
  }

  protected descartar(id: string): void {
    this.clips.update((clips) => clips.filter((clip) => clip.id !== id));
  }

  /** false cuando el objetivo tocado dejó de aparecer entre las detecciones (corte por visibilidad). */
  private objetivoVisible(): boolean {
    const objetivo = this.objetivo();
    if (!objetivo) return true;
    return seguirObjetivo(objetivo, this.detector.detecciones()) !== null;
  }

  private revocarClips(): void {
    for (const clip of this.clips()) URL.revokeObjectURL(clip.url);
  }
}

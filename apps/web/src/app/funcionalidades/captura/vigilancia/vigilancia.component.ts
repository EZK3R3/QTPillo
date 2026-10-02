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
  output,
  signal,
  untracked,
  viewChild,
} from '@angular/core';
import { NgIcon, provideIcons } from '@ng-icons/core';
import { lucideCameraOff, lucideRefreshCw, lucideVideo } from '@ng-icons/lucide';

import { SeleccionVehiculoComponent } from '../../../compartido/ui/seleccion-vehiculo.component';
import { seguirObjetivo, type Caja, type Deteccion, type ResultadoSeleccion } from '../deteccion/deteccion';
import { DetectorVehiculosService } from '../deteccion/detector-vehiculos.service';
import { CamaraService, instruccionesPermisoCamara } from '../servicios/camara.service';
import type { Tamano } from '../servicios/tap';
import { AyudaVigilanciaModalComponent } from './ayuda-vigilancia-modal.component';
import type { ContextoEnvioClip } from './envio-clip.component';
import { MENSAJE_SIN_MIME, esFalloClip, GrabadorClipService, type ClipLocal, type CodigoFalloClip } from './grabador-clip.service';
import { MAX_CLIPS_SESION } from './limites-vigilancia';
import { RevisionClipsComponent } from './revision-clips.component';
import { SesionVigilanciaService } from './sesion-vigilancia.service';

/**
 * Mensajes de fallo de clip: cada camino (trozo vacío, gate, excepción) tiene su propio código observable para la próxima
 * prueba en dispositivo, con un texto humano coherente.
 */
const MENSAJE_FALLO_INESPERADO = 'Ocurrió un error inesperado al armar el clip. Inténtalo de nuevo.';
/** Aviso al recuperar la cámara tras una interrupción: el pre-roll anterior no se conserva. */
const MENSAJE_CAMARA_RECONECTADA =
  'La cámara se interrumpió y volvimos a conectarla. No se conserva lo grabado durante la interrupción.';

/**
 * Vigilancia local (CA-vigilancia-captura-directa): al abrir el modo la cámara y la detección ya están vivas
 * (preview sin grabación). «Iniciar vigilancia» abre la sesión de hasta 15 min con anillo de pre-roll; cada
 * toque confirmado sobre un vehículo inicia un clip (pre-roll + seguimiento hasta pérdida o 20 s post-roll).
 * «Cortar clip» cierra el clip actual sin detener la sesión; «Terminar vigilancia» cierra la sesión sin
 * confirmación, consume el cupo y lleva a la revisión local. Sin GPS, sin backend y sin envío automático.
 */
@Component({
  selector: 'qx-vigilancia',
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [AyudaVigilanciaModalComponent, NgIcon, SeleccionVehiculoComponent, RevisionClipsComponent],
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
              (seleccion)="onSeleccion($event)"
              (confirmado)="onConfirmado($event)"
            />
          } @else if (camara.estado() !== 'inactiva' && camara.estado() !== 'solicitando') {
            <div class="aviso" role="alert" data-testid="camara-no-disponible">
              <ng-icon name="lucideCameraOff" size="40" strokeWidth="1.5" aria-hidden="true" />
              <p class="titulo">{{ tituloCamara() }}</p>
              @if (camara.estado() === 'denegada') {
                <p>{{ ayudaPermiso }}</p>
              }
              <button type="button" class="reintentar" data-testid="btn-reintentar-camara" (click)="encender()">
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
          @if (sesion.estado() === 'vigilando') {
            <span class="grabando" data-testid="indicador-grabando" role="status"><span class="punto" aria-hidden="true"></span>Grabando</span>
          }
          <span class="contador" data-testid="contador-clips" aria-live="polite">{{ clips().length }} de {{ limite }}</span>
        </div>
        <p class="ayuda-fila"><qx-ayuda-vigilancia-modal testid="ayuda-vigilancia" /> Ayuda de vigilancia</p>

        @if (sesion.limiteDiario()) {
          <p class="limite" role="alert" data-testid="limite-diario">{{ sesion.mensajeLimite() }}</p>
        }
        @if (sesion.aviso(); as avisoSesion) {
          <p class="aviso-pausa" role="alert" data-testid="aviso-pausa">{{ avisoSesion }}</p>
        }
        @if (fallo()) {
          <p class="fallo" role="alert" data-testid="fallo-clip" [attr.data-causa]="falloCodigo()">{{ fallo() }}</p>
        }

        @if (clipActivo()) {
          <button type="button" class="cortar" data-testid="btn-cortar-clip" (click)="cortar()">Cortar clip</button>
        }
        @if (sesion.estado() === 'vigilando' || sesion.estado() === 'pausada') {
          <button type="button" class="terminar" data-testid="btn-terminar-vigilancia" (click)="terminar()">Terminar vigilancia</button>
        }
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
    .fila { display: flex; align-items: center; justify-content: space-between; gap: var(--qx-space-2); font-size: var(--qx-size-sm); color: var(--qx-text-muted); }
    .fila span { display: inline-flex; align-items: center; gap: var(--qx-space-1); }
    .grabando { color: var(--qx-danger); font-weight: var(--qx-weight-bold); }
    .punto { width: 10px; height: 10px; border-radius: 50%; background: var(--qx-danger); animation: latido 1200ms ease-in-out infinite; }
    @keyframes latido { 0%, 100% { opacity: 1; } 50% { opacity: 0.35; } }
    .contador { font-weight: var(--qx-weight-bold); color: var(--qx-text); }
    .ayuda-fila { display: inline-flex; align-items: center; gap: var(--qx-space-1); margin: 0; color: var(--qx-text-muted); font-size: var(--qx-size-sm); }
    .limite, .aviso-pausa, .fallo { margin: 0; text-align: center; }
    .limite, .aviso-pausa { color: var(--qx-danger); }
    .fallo { color: var(--qx-danger); }
    .cortar { align-self: center; min-height: var(--qx-tap-min); padding: 0 var(--qx-space-5); border: 0; border-radius: var(--qx-radius); background: var(--qx-danger); color: var(--qx-white); font-weight: var(--qx-weight-bold); cursor: pointer; }
    .terminar { align-self: center; min-height: var(--qx-tap-min); padding: 0 var(--qx-space-4); border: 1px solid var(--qx-border); border-radius: var(--qx-radius); background: transparent; color: var(--qx-text); font-weight: var(--qx-weight-bold); cursor: pointer; }
    .instruccion { margin: 0; text-align: center; color: var(--qx-text); }
    @media (prefers-reduced-motion: reduce) { .punto { animation: none; } }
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
  /** Hay un clip grabándose: se ignora cualquier toque nuevo hasta que cierre. */
  protected readonly clipActivo = signal(false);
  protected readonly fallo = signal('');
  /**
   * Causa del último fallo de clip, observable para diagnóstico: `sin_trozos`, `no_reproducible`, `sin_mime`,
   * `sin_stream` o `inesperado` (excepción no clasificada). El ciudadano solo ve el mensaje humano; esto separa los caminos.
   */
  readonly falloCodigo = signal<CodigoFalloClip | 'inesperado' | null>(null);
  /** «Terminar vigilancia» descarta el clip en curso (no suma parcial) antes de cerrar la sesión. */
  private readonly abandonando = signal(false);
  /** Evita reintentos en bucle si reencender la cámara vuelve a fallar: se rearma cuando la cámara queda `'activa'`. */
  private reintentoAtendido = false;

  /** En segundo plano se pausa el `MediaRecorder` (no se graba oculto); al volver se reanuda. */
  private readonly alCambiarVisibilidad = (): void => {
    if (document.visibilityState === 'hidden') this.grabador.pausarAnillo();
    else this.grabador.reanudarAnillo();
  };

  protected readonly mostrarRevision = computed(() => this.sesion.estado() === 'finalizada' || this.clips().length >= MAX_CLIPS_SESION);

  protected readonly tiempo = computed(() => {
    const total = Math.ceil(this.sesion.restanteMs() / 1000);
    const minutos = Math.floor(total / 60);
    const segundos = total % 60;
    return `${String(minutos).padStart(2, '0')}:${String(segundos).padStart(2, '0')}`;
  });

  protected readonly instruccion = computed(() => {
    const camara = this.camara.estado();
    if (camara === 'inactiva' || camara === 'solicitando') return 'Activando la cámara';
    if (camara !== 'activa') return 'Necesitamos la cámara para capturar el clip';
    if (this.sesion.estado() === 'pausada') return 'La captura está en pausa. Volvé a la app para continuar';
    if (this.sesion.estado() === 'finalizada') return 'La sesión terminó';
    if (this.sesion.estado() === 'inactiva') return 'Iniciá la vigilancia para empezar';
    if (this.clipActivo()) return 'Grabando clip… si tocas otro vehículo, queda en espera';
    return 'Toca el vehículo para iniciar un clip';
  });

  protected readonly tituloCamara = computed(() => {
    switch (this.camara.estado()) {
      case 'denegada':
        return 'La cámara está bloqueada para esta página';
      case 'ocupada':
        return 'Otra aplicación está usando la cámara. Ciérrala e inténtalo de nuevo';
      case 'interrumpida':
        return 'La cámara se interrumpió. Reintentá.';
      default:
        return 'No encontramos una cámara disponible en este dispositivo';
    }
  });

  constructor() {
    // La cámara se enciende al abrir el modo (preview viva); el anillo de grabación recién arranca al iniciar la sesión.
    afterNextRender(() => {
      void this.encender();
    });
    // El detector corre con la cámara activa, incluso antes de iniciar la sesión; se pausa sin cámara o con la sesión terminada.
    effect(() => {
      const video = this.video();
      const camara = this.camara.estado();
      const sesion = this.sesion.estado();
      if (camara === 'activa') this.reintentoAtendido = false;
      if (camara === 'activa' && sesion !== 'finalizada' && video) {
        void this.detector.iniciar(video.nativeElement);
      } else {
        this.detector.pausar();
      }
      // Una sesión de vigilancia exige cámara encendida y el anillo de pre-roll vivo.
      if (sesion === 'vigilando') {
        if (camara === 'activa' && video && !this.grabador.activo()) {
          const stream = video.nativeElement.srcObject as MediaStream | null;
          if (stream && !this.grabador.iniciarAnillo(stream)) {
            this.fallo.set(MENSAJE_SIN_MIME);
            this.falloCodigo.set('sin_mime');
            this.sesion.finalizar('abandono');
          }
        } else if (camara === 'inactiva') {
          // La cámara quedó apagada con la sesión viva (o se retoma tras la revisión): se descarta el clip en curso y se enciende de nuevo.
          untracked(() => this.reiniciarCamaraVigilancia());
        } else if (camara === 'interrumpida' && !this.reintentoAtendido) {
          // La cámara se interrumpió con la sesión viva: se descarta el clip en curso (no suma cupo) y se reintenta una vez.
          untracked(() => {
            this.reintentoAtendido = true;
            this.fallo.set(MENSAJE_CAMARA_RECONECTADA);
            this.falloCodigo.set(null);
            this.reiniciarCamaraVigilancia();
          });
        }
      }
    });
    // Al finalizar (cualquier motivo) se apagan el anillo y la cámara; un clip en curso se descarta (no suma parcial).
    effect(() => {
      const finalizada = this.sesion.estado() === 'finalizada';
      untracked(() => {
        if (!finalizada) return;
        if (this.clipActivo()) this.abandonando.set(true);
        this.grabador.detenerAnillo();
        this.camara.detener();
        this.clipActivo.set(false);
      });
    });
    document.addEventListener('visibilitychange', this.alCambiarVisibilidad);
    inject(DestroyRef).onDestroy(() => {
      document.removeEventListener('visibilitychange', this.alCambiarVisibilidad);
      this.grabador.detenerAnillo();
      this.camara.detener();
      this.sesion.finalizar('abandono');
      this.revocarClips();
    });
  }

  protected async iniciar(): Promise<void> {
    this.fallo.set('');
    // Sin cámara usable no se abre la sesión: no se consume cupo ni se descartan los clips de la sesión previa.
    if (this.camaraBloqueada()) {
      this.fallo.set(this.tituloCamara());
      return;
    }
    this.sesion.iniciar();
    if (this.sesion.limiteDiario()) return;
    // La sesión efectivamente arrancó: recién aquí se descartan los clips anteriores.
    this.revocarClips();
    this.clips.set([]);
    this.abandonando.set(false);
    this.clipActivo.set(false);
  }

  /** Enciende la cámara (al abrir el modo o al reintentar tras un permiso denegado). No arranca el anillo. */
  protected async encender(): Promise<void> {
    const video = this.video()?.nativeElement;
    if (!video) return;
    await this.camara.iniciar(video);
  }

  /** Recupera la cámara durante la vigilancia: descarta el clip en curso (no suma) y vuelve a encenderla. */
  private reiniciarCamaraVigilancia(): void {
    this.grabador.detenerAnillo();
    if (this.clipActivo()) this.abandonando.set(true);
    this.clipActivo.set(false);
    void this.encender();
  }

  /** true cuando el estado de la cámara no permite abrir una sesión (permiso denegado, ocupada o sin dispositivo). */
  private camaraBloqueada(): boolean {
    const estado = this.camara.estado();
    return estado === 'denegada' || estado === 'ocupada' || estado === 'no_disponible';
  }

  protected medirVideo(): void {
    const video = this.video()?.nativeElement;
    if (!video) return;
    this.fotograma.set({ ancho: video.videoWidth, alto: video.videoHeight });
  }

  /**
   * Cambió la selección (toque confirmado o seguimiento del objetivo fijado). Solo actualiza el estado: el clip
   * se dispara con `onConfirmado`, porque mover la caja fijada no es un toque nuevo.
   */
  protected onSeleccion(r: ResultadoSeleccion | null): void {
    this.seleccion.set(r);
  }

  /**
   * Toque confirmado (tap en caja, marca manual o Intro). Durante la vigilancia dispara un clip, salvo que ya
   * haya uno abierto o falte cupo.
   */
  protected onConfirmado(r: ResultadoSeleccion | null): void {
    this.seleccion.set(r);
    if (!r) return;
    if (this.sesion.estado() !== 'vigilando' || this.camara.estado() !== 'activa') return;
    if (this.clipActivo() || this.clips().length >= MAX_CLIPS_SESION || this.sesion.limiteDiario()) return;
    void this.disparar();
  }

  protected async disparar(): Promise<void> {
    const seleccion = this.selector()?.resultado() ?? this.seleccion();
    if (!seleccion) return;
    this.objetivo.set(
      seleccion.objetivo
        ? { bbox: [...seleccion.objetivo.bbox] as unknown as Caja, clase: seleccion.objetivo.clase, confianza: seleccion.objetivo.confianza }
        : null,
    );
    this.clipActivo.set(true);
    this.fallo.set('');
    this.falloCodigo.set(null);
    try {
      const resultado = await this.grabador.dispararClip({ preS: 3, maxPostS: 20, seguirVisible: () => this.objetivoVisible() });
      // La sesión se cerró (Terminar vigilancia): el clip en curso se descarta y no se suma a la lista.
      if (this.abandonando()) return;
      if (esFalloClip(resultado)) {
        this.fallo.set(resultado.mensaje);
        this.falloCodigo.set(resultado.codigo);
        return;
      }
      this.clips.update((clips) => [...clips, resultado]);
      this.sesion.registrarClip();
      this.selector()?.limpiar();
      this.seleccion.set(null);
      this.clipListo.emit(resultado);
      if (this.clips().length >= MAX_CLIPS_SESION) this.sesionCompleta.emit();
    } catch (error) {
      if (this.abandonando()) return;
      // Una excepción no es el gate ni un trozo vacío: se distingue (código `inesperado`) y se registra la causa.
      console.error('Vigilancia: fallo inesperado al armar el clip', error);
      this.falloCodigo.set('inesperado');
      this.fallo.set(MENSAJE_FALLO_INESPERADO);
    } finally {
      this.clipActivo.set(false);
      // El clip descartado (terminar o interrupción) ya resolvió: se rearma para no descartar los siguientes de la sesión.
      this.abandonando.set(false);
    }
  }

  /** Corta el clip actual sin detener la sesión; el resultado reproducible se suma en `disparar()`. */
  protected cortar(): void {
    this.grabador.cortarClip();
  }

  /** Cierra la sesión sin confirmación: descarta el clip en curso, consume el cupo ya registrado y abre la revisión. */
  protected terminar(): void {
    this.abandonando.set(true);
    this.grabador.detenerAnillo();
    this.sesion.finalizar('manual');
    this.clipActivo.set(false);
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

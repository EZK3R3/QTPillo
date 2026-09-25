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
  viewChild,
} from '@angular/core';
import { NgIcon, provideIcons } from '@ng-icons/core';
import { lucideCameraOff, lucideClock, lucideLocateFixed, lucideLocateOff, lucideRefreshCw } from '@ng-icons/lucide';

import { SeleccionVehiculoComponent } from '../../compartido/ui/seleccion-vehiculo.component';
import type { ResultadoSeleccion } from './deteccion/deteccion';
import { DetectorVehiculosService } from './deteccion/detector-vehiculos.service';
import { formatearHora } from './formato';
import type { DisparoVisor } from './modelo';
import { CamaraService, instruccionesPermisoCamara } from './servicios/camara.service';
import { espejoExif, type DatosExifEscritura } from './servicios/exif-escritura';
import { GpsService } from './servicios/gps.service';
import { ImagenService } from './servicios/imagen.service';
import { camaraDesdeAjustes, construirMetadatosCamara, leerDispositivo, marcaYModelo, type NavegadorDispositivo } from './servicios/metadatos-captura';
import type { Tamano } from './servicios/tap';

/**
 * Visor en vivo (§8.1): cámara trasera a pantalla completa, vehículo marcado obligatorio (fijado con el detector en el
 * dispositivo o con un tap manual), GPS visible antes de disparar, disparador de 72 px abajo y centrado, contador «n de 3».
 * La foto es un fotograma del <video> pintado en <canvas>: nunca un archivo del sistema. El detector se pausa durante el
 * disparo y con el cupo lleno.
 */
@Component({
  selector: 'qx-visor-camara',
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [NgIcon, SeleccionVehiculoComponent],
  providers: [CamaraService, GpsService, DetectorVehiculosService],
  viewProviders: [provideIcons({ lucideCameraOff, lucideClock, lucideLocateFixed, lucideLocateOff, lucideRefreshCw })],
  template: `
    <div class="visor" data-testid="visor-camara" [attr.data-camara]="camara.estado()">
      <video #video playsinline muted autoplay disablepictureinpicture aria-hidden="true" (loadedmetadata)="medirVideo()" (resize)="medirVideo()"></video>
      @if (camara.estado() === 'activa') {
        <qx-seleccion-vehiculo
          [detecciones]="detector.detecciones()"
          [fotograma]="fotograma()"
          [estadoDetector]="detector.estado()"
          [fuente]="video"
          (seleccion)="seleccion.set($event)"
        />
        <div class="destello" [class.activo]="destello()"></div>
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

    <div class="fila">
      <span class="gps" data-testid="estado-gps" [attr.data-estado]="gps.estado()" aria-live="polite">
        <ng-icon [name]="gps.estado() === 'listo' ? 'lucideLocateFixed' : 'lucideLocateOff'" size="16" strokeWidth="1.5" aria-hidden="true" />
        {{ textoGps() }}
      </span>
      <span class="hora"><ng-icon name="lucideClock" size="16" strokeWidth="1.5" aria-hidden="true" />{{ hora() }}</span>
    </div>

    <div class="controles">
      @if (miniatura(); as url) {
        <button type="button" class="miniatura" aria-label="Revisar las fotos tomadas" (click)="revisar.emit()">
          <img [src]="url" alt="" />
        </button>
      } @else {
        <span></span>
      }
      <button
        type="button"
        class="disparador"
        data-testid="btn-disparar"
        aria-label="Tomar foto"
        [disabled]="!puedeDisparar()"
        [attr.aria-busy]="capturando() ? 'true' : null"
        (click)="disparar()"
      >
        <span aria-hidden="true"></span>
      </button>
      <div class="contador">
        <span data-testid="contador-fotos" aria-live="polite">{{ fotosTomadas() }} de {{ limite() }}</span>
        <span class="pips" aria-hidden="true">
          @for (i of indices(); track i) {
            <span class="pip" [class.lleno]="i < fotosTomadas()"></span>
          }
        </span>
      </div>
    </div>

    <p class="instruccion" data-testid="instruccion-captura" aria-live="polite">{{ instruccion() }}</p>
    @if (fallo()) {
      <p class="fallo" role="alert">{{ fallo() }}</p>
    }
  `,
  styles: `
    :host { display: flex; flex-direction: column; gap: var(--qx-space-3); }
    .visor { position: relative; overflow: hidden; border-radius: var(--qx-radius-lg); background: var(--qx-dark); height: min(62dvh, 600px); min-height: 300px; }
    video { position: absolute; inset: 0; width: 100%; height: 100%; object-fit: cover; }
    .destello { position: absolute; inset: 0; background: var(--qx-white); opacity: 0; pointer-events: none; transition: opacity 160ms ease-out; }
    .destello.activo { opacity: 0.55; transition: none; }
    .aviso { position: absolute; inset: 0; display: flex; flex-direction: column; align-items: center; justify-content: center; gap: var(--qx-space-3); padding: var(--qx-space-5); text-align: center; color: var(--qx-white); }
    .aviso p { margin: 0; max-width: 34ch; color: var(--qx-white); }
    .aviso .titulo { font-weight: var(--qx-weight-bold); }
    .reintentar { display: inline-flex; align-items: center; gap: var(--qx-space-2); min-height: var(--qx-tap-min); padding: 0 var(--qx-space-4); border: 1px solid var(--qx-white); border-radius: var(--qx-radius); background: transparent; color: var(--qx-white); font-weight: var(--qx-weight-bold); cursor: pointer; }
    .fila { display: flex; justify-content: space-between; gap: var(--qx-space-2); font-size: var(--qx-size-sm); color: var(--qx-text-muted); }
    .fila span { display: inline-flex; align-items: center; gap: var(--qx-space-1); }
    .gps[data-estado='listo'] { color: var(--qx-success); }
    .gps[data-estado='sin_permiso'] { color: var(--qx-danger); }
    .controles { display: grid; grid-template-columns: 1fr auto 1fr; align-items: center; }
    .miniatura { justify-self: start; width: 52px; height: 52px; padding: 0; overflow: hidden; border: 2px solid var(--qx-border-soft); border-radius: var(--qx-radius); background: var(--qx-bg-sunken); cursor: pointer; }
    .miniatura img { width: 100%; height: 100%; object-fit: contain; }
    .disparador { width: 72px; height: 72px; display: grid; place-items: center; border: 4px solid var(--qx-bg); border-radius: 50%; background: var(--qx-dark); box-shadow: 0 0 0 2px var(--qx-border); cursor: pointer; transition: transform 120ms ease-out; }
    .disparador span { width: 54px; height: 54px; border: 2px solid var(--qx-white); border-radius: 50%; }
    .disparador:active:not(:disabled) { transform: scale(0.94); }
    .disparador:disabled { opacity: 0.45; cursor: not-allowed; }
    .disparador:focus-visible { border-radius: 50%; box-shadow: 0 0 0 2px var(--qx-border), var(--qx-focus-ring); }
    .contador { justify-self: end; display: flex; flex-direction: column; align-items: flex-end; gap: var(--qx-space-1); font-weight: var(--qx-weight-bold); color: var(--qx-text); }
    .pips { display: flex; gap: var(--qx-space-1); }
    .pip { width: 8px; height: 8px; border: 1.5px solid var(--qx-border); border-radius: 50%; }
    .pip.lleno { background: var(--qx-text-link); border-color: var(--qx-text-link); animation: latido 180ms ease-out; }
    @keyframes latido { from { transform: scale(1.7); } to { transform: scale(1); } }
    .instruccion { margin: 0; text-align: center; color: var(--qx-text); }
    .fallo { margin: 0; text-align: center; color: var(--qx-danger); }
  `,
})
export class VisorCamaraComponent {
  readonly fotosTomadas = input(0);
  readonly limite = input(3);
  /** Object URL de la última foto, para volver a la revisión. */
  readonly miniatura = input<string | null>(null);

  readonly disparo = output<DisparoVisor>();
  readonly revisar = output<void>();

  protected readonly camara = inject(CamaraService);
  protected readonly gps = inject(GpsService);
  protected readonly detector = inject(DetectorVehiculosService);
  private readonly imagen = inject(ImagenService);
  private readonly video = viewChild.required<ElementRef<HTMLVideoElement>>('video');
  private readonly selector = viewChild(SeleccionVehiculoComponent);
  /** Plataforma y modelo por UA Client Hints, pedidos una vez al montar (nunca el User-Agent completo). */
  private readonly dispositivo = leerDispositivo(typeof navigator === 'undefined' ? null : (navigator as unknown as NavegadorDispositivo));

  protected readonly ayudaPermiso = instruccionesPermisoCamara(navigator.userAgent);
  /** Vehículo fijado o marca manual, en coordenadas del fotograma. */
  protected readonly seleccion = signal<ResultadoSeleccion | null>(null);
  protected readonly fotograma = signal<Tamano>({ ancho: 0, alto: 0 });
  protected readonly capturando = signal(false);
  protected readonly destello = signal(false);
  protected readonly fallo = signal('');
  protected readonly hora = signal(formatearHora());
  protected readonly indices = computed(() => Array.from({ length: this.limite() }, (_, i) => i));
  protected readonly lleno = computed(() => this.fotosTomadas() >= this.limite());

  protected readonly puedeDisparar = computed(
    () =>
      this.camara.estado() === 'activa' &&
      this.gps.estado() === 'listo' &&
      this.seleccion() !== null &&
      !this.lleno() &&
      !this.capturando(),
  );

  protected readonly instruccion = computed(() => {
    if (this.lleno()) return `Ya tienes ${this.limite()} fotos. Revisa y envía tu reporte`;
    const camara = this.camara.estado();
    if (camara === 'inactiva' || camara === 'solicitando') return 'Activando la cámara';
    if (camara !== 'activa') return 'Necesitamos la cámara para tomar la foto';
    const gps = this.gps.estado();
    if (gps === 'sin_permiso') return 'Activa la ubicación del navegador para continuar';
    if (gps !== 'listo') return 'Esperando la ubicación del GPS';
    if (!this.seleccion()) return 'Toca el vehículo antes de disparar';
    return 'Listo. Toma la foto';
  });

  protected readonly textoGps = computed(() => {
    const posicion = this.gps.posicion();
    switch (this.gps.estado()) {
      case 'listo':
        return `GPS ±${Math.max(1, Math.round(posicion?.precision_m ?? 0))} m`;
      case 'sin_permiso':
        return 'Sin permiso de ubicación';
      case 'no_disponible':
        return 'GPS no disponible';
      default:
        return 'Buscando GPS';
    }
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
    afterNextRender(() => {
      void this.encender();
      this.gps.iniciar();
    });
    // El detector corre mientras la cámara está activa y quedan fotos por tomar; carga diferida la primera vez.
    effect(() => {
      if (this.camara.estado() === 'activa' && !this.lleno()) {
        void this.detector.iniciar(this.video().nativeElement);
      } else {
        this.detector.pausar();
      }
    });
    const reloj = setInterval(() => this.hora.set(formatearHora()), 15_000);
    inject(DestroyRef).onDestroy(() => clearInterval(reloj));
  }

  protected encender(): Promise<void> {
    return this.camara.iniciar(this.video().nativeElement);
  }

  protected medirVideo(): void {
    const video = this.video().nativeElement;
    this.fotograma.set({ ancho: video.videoWidth, alto: video.videoHeight });
  }

  protected async disparar(): Promise<void> {
    // La selección se recalcula en el instante del disparo: tap y caja del objetivo con el tamaño actual.
    const seleccion = this.selector()?.resultado() ?? this.seleccion();
    const posicion = this.gps.posicion();
    if (!this.puedeDisparar() || !seleccion || !posicion) return;
    const video = this.video().nativeElement;
    this.capturando.set(true);
    this.detector.pausar();
    this.fallo.set('');
    try {
      const capturada_en = new Date().toISOString();
      const ajustes = this.camara.ajustes();
      const dispositivo = await this.dispositivo;
      // EXIF del original: lista blanca con el GPS de este instante (el GPS nunca va a los metadatos del contrato).
      const exif: DatosExifEscritura = {
        ...marcaYModelo(dispositivo),
        fecha: new Date(capturada_en),
        gps: {
          lat: posicion.lat,
          lon: posicion.lon,
          precision_m: posicion.precision_m,
          ...(posicion.altitud_m !== undefined && { altitud_m: posicion.altitud_m }),
        },
      };
      const imagen = await this.imagen.capturarFotograma(video, exif);
      const metadatos = construirMetadatosCamara({
        dispositivo,
        camara: camaraDesdeAjustes(ajustes, { ancho: video.videoWidth || imagen.ancho, alto: video.videoHeight || imagen.alto }),
        exif: espejoExif(exif),
      });
      this.destello.set(true);
      setTimeout(() => this.destello.set(false), 160);
      this.selector()?.limpiar();
      this.seleccion.set(null);
      this.disparo.emit({
        imagen,
        tap: seleccion.tap,
        posicion,
        capturada_en,
        metadatos,
        ...(seleccion.objetivo && { objetivo: seleccion.objetivo }),
      });
    } catch {
      this.fallo.set('No pudimos tomar la foto. Inténtalo de nuevo.');
    } finally {
      this.capturando.set(false);
      if (!this.lleno()) this.detector.reanudar();
    }
  }
}

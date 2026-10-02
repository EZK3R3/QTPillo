import {
  ChangeDetectionStrategy,
  Component,
  DestroyRef,
  ElementRef,
  InjectionToken,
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

import { AvisoComponent } from '../../../compartido/ui/aviso.component';
import { BotonComponent } from '../../../compartido/ui/boton.component';
import { EsqueletoComponent } from '../../../compartido/ui/esqueleto.component';
import { EstadoVacioComponent } from '../../../compartido/ui/estado-vacio.component';
import { EnvioClipComponent, type ContextoEnvioClip } from '../vigilancia/envio-clip.component';
import type { ClipLocal } from '../vigilancia/grabador-clip.service';
import { detectarMimeVideo } from './galeria.logica';
import {
  ACEPTA_TESTIMONIO_VIDEO,
  MAX_TESTIMONIO_S,
  formatearDuracion,
  validarTestimonio,
  type RechazoTestimonio,
} from './testimonio.logica';

/** Resultado de medir un video local: duración (NaN si no se pudo) y si es reproducible. */
export interface MedidaTestimonio {
  readonly duracionS: number;
  readonly reproducible: boolean;
}

export type MedirTestimonio = (archivo: File) => Promise<MedidaTestimonio>;

/**
 * Medición real en el navegador: crea un `<video preload="metadata">` con el `blob:`, espera `loadedmetadata` y exige
 * `duration` finita > 0 y `videoWidth` > 0. Sin evento, con `error` o tras 3 s resuelve no verificable. Nunca lanza.
 */
export function medirTestimonioConVideo(archivo: File): Promise<MedidaTestimonio> {
  return new Promise<MedidaTestimonio>((resolve) => {
    if (typeof document === 'undefined' || typeof URL?.createObjectURL !== 'function') {
      resolve({ duracionS: Number.NaN, reproducible: false });
      return;
    }
    const video = document.createElement('video');
    let url: string | null = null;
    let cerrado = false;
    const terminar = (medida: MedidaTestimonio): void => {
      if (cerrado) return;
      cerrado = true;
      clearTimeout(temporizador);
      if (url) URL.revokeObjectURL(url);
      resolve(medida);
    };
    const temporizador = setTimeout(() => terminar({ duracionS: Number.NaN, reproducible: false }), 3000);
    video.addEventListener('loadedmetadata', () => {
      const duracion = video.duration;
      const finita = Number.isFinite(duracion) && duracion > 0;
      terminar({ duracionS: finita ? duracion : Number.NaN, reproducible: finita && video.videoWidth > 0 });
    });
    video.addEventListener('error', () => terminar({ duracionS: Number.NaN, reproducible: false }));
    try {
      url = URL.createObjectURL(archivo);
      video.preload = 'metadata';
      video.src = url;
    } catch {
      terminar({ duracionS: Number.NaN, reproducible: false });
    }
  });
}

/** Se dobla en las pruebas: `jsdom` no decodifica video. */
export const MEDIR_TESTIMONIO = new InjectionToken<MedirTestimonio>('MEDIR_TESTIMONIO', {
  factory: () => medirTestimonioConVideo,
});

type Estado = 'midiendo' | 'lista' | 'error';

/**
 * Testimonio (CA-captura-unificada-modos): aportar un video preexistente de la galería. Mide la duración en el
 * dispositivo, valida (≤ 30 s, mp4/webm, peso local, reproducible) y muestra una vista previa con la procedencia bien
 * rotulada. Nunca ofrece una acción de reporte, nunca construye payload de ingesta y no hay transporte en este CA:
 * el video queda en el dispositivo. «Elegir otro video» reabre el selector (video) y «Volver a la cámara» sale sin
 * tocar las fotos ya tomadas del contenedor.
 */
@Component({
  selector: 'qx-testimonio-galeria',
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [AvisoComponent, BotonComponent, EsqueletoComponent, EstadoVacioComponent, EnvioClipComponent],
  template: `
    <section class="testimonio" data-testid="paso-testimonio" [attr.data-estado]="estado()" aria-labelledby="titulo-testimonio">
      <h2 id="titulo-testimonio" class="qx-visually-hidden" tabindex="-1" #titulo>Testimonio · video de galería</h2>

      @switch (estado()) {
        @case ('midiendo') {
          <div aria-busy="true" data-testid="testimonio-cargando"><qx-esqueleto [lineas]="4" /></div>
        }
        @case ('error') {
          <qx-estado-vacio titulo="No pudimos usar este video" [frase]="rechazo()?.mensaje ?? ''" data-testid="error-testimonio">
            <div accion class="accion-error">
              <qx-boton testid="btn-elegir-otro" (pulsado)="reabrir()">Elegir otro video</qx-boton>
              <qx-boton variante="fantasma" testid="btn-volver-camara" (pulsado)="cancelar.emit()">Volver a la cámara</qx-boton>
              <span class="codigo">Código {{ rechazo()?.codigo }}</span>
            </div>
          </qx-estado-vacio>
        }
        @default {
          <div class="lienzo">
            <video controls playsinline preload="metadata" [src]="url()" [attr.aria-label]="ariaVideo()" data-testid="testimonio-video"></video>
          </div>
          <p class="placa" data-testid="placa-testimonio">Testimonio · video existente de galería</p>
          <p class="duracion" data-testid="duracion-testimonio" aria-live="polite">Duración {{ duracionTexto() }} (máximo {{ MAX }} s)</p>
          @if (clipEnvio(); as c) {
            <qx-envio-clip [clip]="c" [contexto]="contexto()!" [indice]="1" (recibido)="enviado.emit($event)" (descartado)="clipEnvio.set(null)" />
          } @else if (contexto()) {
            <qx-aviso tono="info" testid="aviso-envio-testimonio">Se enviará 1 reporte con sus momentos clave.</qx-aviso>
            <div class="acciones">
              <qx-boton testid="btn-enviar-testimonio" (pulsado)="prepararEnvio()">Enviar como reporte</qx-boton>
              <qx-boton variante="fantasma" testid="btn-elegir-otro" (pulsado)="reabrir()">Elegir otro video</qx-boton>
              <qx-boton variante="fantasma" testid="btn-volver-camara" (pulsado)="cancelar.emit()">Volver a la cámara</qx-boton>
            </div>
          } @else {
            <qx-aviso tono="warning" testid="aviso-no-envio">
              Este video queda en tu dispositivo. Todavía no se envía como reporte.
            </qx-aviso>
            <div class="acciones">
              <qx-boton testid="btn-elegir-otro" (pulsado)="reabrir()">Elegir otro video</qx-boton>
              <qx-boton variante="fantasma" testid="btn-volver-camara" (pulsado)="cancelar.emit()">Volver a la cámara</qx-boton>
            </div>
          }
        }
      }

      <input #entrada hidden type="file" [accept]="acepta" data-testid="input-testimonio" (change)="alElegirArchivo($event)" />
      <p class="qx-visually-hidden" aria-live="polite">{{ anuncio() }}</p>
    </section>
  `,
  styles: `
    :host { display: block; }
    .testimonio { display: flex; flex-direction: column; gap: var(--qx-space-4); }
    .lienzo { overflow: hidden; border-radius: var(--qx-radius-lg); background: var(--qx-dark); }
    .lienzo video { display: block; width: 100%; max-height: min(50dvh, 460px); background: var(--qx-dark); }
    .placa {
      margin: 0; align-self: flex-start; padding: 2px var(--qx-space-2);
      border-radius: var(--qx-radius-pill); background: var(--qx-bg-subtle);
      color: var(--qx-text); font-size: var(--qx-size-sm); font-weight: var(--qx-weight-bold);
    }
    .duracion { margin: 0; color: var(--qx-text-body); }
    .acciones { display: flex; flex-direction: column; gap: var(--qx-space-2); }
    .accion-error { display: flex; flex-direction: column; align-items: center; gap: var(--qx-space-2); }
    .codigo { font-family: var(--qx-font-mono); font-size: var(--qx-size-sm); color: var(--qx-text-muted); }
  `,
})
export class TestimonioGaleriaComponent {
  /** Video elegido en el selector (solo sus bytes; nunca su nombre). */
  readonly archivo = input.required<File>();
  /** Contexto de envío que aporta `/reportar`; sin él el video queda solo en el dispositivo. */
  readonly contexto = input<ContextoEnvioClip | null>(null);
  /** Salir sin elegir (vuelve a la cámara). */
  readonly cancelar = output<void>();
  /** Otro video elegido desde esta pantalla. */
  readonly elegirOtro = output<File>();
  /** El video se confirmó recibido como reporte. */
  readonly enviado = output<{ readonly reporte_id: string; readonly numero_expediente?: string }>();

  /** Clip listo para enviar por el pipeline del clip (origen `galeria`), armado desde el video elegido. */
  protected readonly clipEnvio = signal<ClipLocal | null>(null);

  /** Prepara el envío del video elegido por el mismo pipeline del clip (T1–T6). */
  protected prepararEnvio(): void {
    const archivo = this.archivo();
    this.clipEnvio.set({
      id: crypto.randomUUID(),
      blob: archivo,
      url: this.url() ?? '',
      mime: archivo.type,
      duracionS: this.duracionS(),
      preRollS: 0,
      creadoEn: new Date().toISOString(),
    });
  }

  private readonly medir = inject(MEDIR_TESTIMONIO);
  private readonly titulo = viewChild<ElementRef<HTMLElement>>('titulo');
  private readonly entrada = viewChild.required<ElementRef<HTMLInputElement>>('entrada');

  protected readonly MAX = MAX_TESTIMONIO_S;
  protected readonly acepta = ACEPTA_TESTIMONIO_VIDEO;
  protected readonly estado = signal<Estado>('midiendo');
  protected readonly rechazo = signal<RechazoTestimonio | null>(null);
  protected readonly duracionS = signal(0);
  protected readonly url = signal<string | null>(null);
  protected readonly anuncio = signal('');

  protected readonly duracionTexto = computed(() => `${formatearDuracion(this.duracionS())} s`);
  protected readonly ariaVideo = computed(() => `Video de galería Testimonio, ${formatearDuracion(this.duracionS())} segundos`);

  constructor() {
    const destroy = inject(DestroyRef);
    let generacion = 0;
    effect(() => {
      const archivo = this.archivo();
      untracked(() => void this.validar(archivo, ++generacion, () => generacion));
    });
    afterNextRender(() => this.titulo()?.nativeElement.focus());
    destroy.onDestroy(() => {
      generacion++;
      this.soltar();
    });
  }

  /** Reabre el selector de video sin salir de la pantalla. */
  protected reabrir(): void {
    const entrada = this.entrada().nativeElement;
    entrada.value = '';
    entrada.click();
  }

  protected alElegirArchivo(evento: Event): void {
    const entrada = evento.target as HTMLInputElement;
    const archivo = entrada.files?.[0];
    if (archivo) this.elegirOtro.emit(archivo);
  }

  private async validar(archivo: File, generacion: number, vigente: () => number): Promise<void> {
    this.soltar();
    this.estado.set('midiendo');
    this.rechazo.set(null);
    const medida = await this.medir(archivo);
    if (generacion !== vigente()) return;
    const mime = (await this.mimeReal(archivo)) ?? archivo.type;
    if (generacion !== vigente()) return;
    const resultado = validarTestimonio({ mime, duracionS: medida.duracionS, tamanoBytes: archivo.size, reproducible: medida.reproducible });
    if (!resultado.ok) {
      this.rechazo.set(resultado);
      this.estado.set('error');
      this.anuncio.set(resultado.mensaje);
      return;
    }
    this.duracionS.set(resultado.duracionS);
    this.url.set(URL.createObjectURL(archivo));
    this.estado.set('lista');
    this.anuncio.set(`Testimonio listo. Dura ${formatearDuracion(resultado.duracionS)} segundos.`);
  }

  /** MIME real por cabecera (WebM/MP4/QuickTime); null si no se reconoce y se usa el declarado. */
  private async mimeReal(archivo: File): Promise<string | null> {
    try {
      const cabecera = new Uint8Array(await archivo.slice(0, 16).arrayBuffer());
      return detectarMimeVideo(cabecera);
    } catch {
      return null;
    }
  }

  private soltar(): void {
    const url = this.url();
    if (url) URL.revokeObjectURL(url);
    this.url.set(null);
  }
}

import {
  ChangeDetectionStrategy,
  Component,
  DestroyRef,
  computed,
  effect,
  inject,
  input,
  signal,
  untracked,
} from '@angular/core';

import { traducirErrorApi } from '../../../../compartido/clientes/api-custodia.logica';
import { AvisoComponent } from '../../../../compartido/ui/aviso.component';
import { EsqueletoComponent } from '../../../../compartido/ui/esqueleto.component';
import { formatearMilisegundos } from '../../../../compartido/ui/formato-es-co';
import {
  VideoTemporalService,
  type FotogramaSecuencia,
  type VideoTemporalAbierto,
} from '../../../../compartido/clientes/video-temporal.service';

type EstadoCarga = 'cargando' | 'listo' | 'sin_fotogramas' | 'error';
type EstadoVideo = 'inactivo' | 'solicitando' | 'generando' | 'listo' | 'error' | 'vencido';

/** [DEFAULT] Velocidad de avance del play; el CA la deja a implementación. */
export const INTERVALO_PLAY_MS = 800;

/**
 * Visor de secuencia (CA-backoffice-visor-secuencia, D8): muestra los fotogramas anonimizados en orden temporal,
 * permite seleccionar uno, y reproduce/pausa la secuencia. El video completo anonimizado solo se genera ante un
 * clic expreso, se espera por polling y se abre como `blob:` revocado al vencer o al salir. NUNCA pide el original.
 */
@Component({
  selector: 'qx-visor-secuencia',
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [AvisoComponent, EsqueletoComponent],
  host: { '(keydown)': 'alTecla($event)' },
  template: `
    <div class="visor" data-testid="visor-secuencia">
      <h3 class="titulo" id="visor-secuencia-titulo">Secuencia anonimizada</h3>
      @switch (estadoCarga()) {
        @case ('cargando') {
          <div data-testid="secuencia-cargando"><qx-esqueleto [lineas]="3" alto="72px" /></div>
        }
        @case ('sin_fotogramas') {
          <qx-aviso tono="info" titulo="Sin fotogramas disponibles" testid="secuencia-sin-fotogramas">
            Este reporte todavía no tiene fotogramas anonimizados listos para revisar. No se ofrece el clip original.
          </qx-aviso>
        }
        @case ('error') {
          <qx-aviso tono="danger" titulo="No pudimos cargar la secuencia" testid="secuencia-error">
            Revisa tu conexión e inténtalo de nuevo (VIS-RED).
          </qx-aviso>
        }
        @case ('listo') {
          @if (seleccionado(); as sel) {
            <figure class="cuadro" data-testid="fotograma-seleccionado">
              <img [src]="sel.url_firmada" [attr.alt]="'Fotograma ' + (indiceSeleccionado() + 1) + ' de ' + fotogramas().length" />
              <figcaption>
                <span data-testid="fotograma-posicion">Fotograma {{ indiceSeleccionado() + 1 }} de {{ fotogramas().length }}</span>
                @if (sel.t_ms !== null) {
                  <span class="tiempo" data-testid="fotograma-tiempo">{{ ms(sel.t_ms) }}</span>
                } @else {
                  <span class="tiempo" data-testid="fotograma-sin-tiempo">Recibido con el clip</span>
                }
              </figcaption>
            </figure>
          }
          <div class="controles">
            <button type="button" data-testid="play" [attr.aria-label]="reproduciendo() ? 'Pausar la secuencia' : 'Reproducir la secuencia'" (click)="alternarPlay()">
              {{ reproduciendo() ? 'Pausar' : 'Reproducir' }}
            </button>
            <span class="nota">Avanza sola cada {{ intervalo }} ms.</span>
          </div>
          <ol class="linea-tiempo" role="listbox" aria-labelledby="visor-secuencia-titulo" data-testid="linea-tiempo">
            @for (f of fotogramas(); track f.id; let i = $index) {
              <li>
                <button
                  type="button"
                  role="option"
                  [attr.aria-selected]="f.id === seleccionado()?.id"
                  [attr.data-testid]="'fotograma-' + i"
                  [class.activo]="f.id === seleccionado()?.id"
                  (click)="seleccionar(f)"
                >
                  <img [src]="f.url_firmada" alt="" />
                  <span class="marca">{{ i + 1 }}</span>
                </button>
              </li>
            }
          </ol>
        }
      }

      <section class="video" aria-label="Video completo anonimizado">
        @switch (estadoVideo()) {
          @case ('inactivo') {
            <button type="button" data-testid="pedir-video" [disabled]="estadoCarga() !== 'listo'" (click)="pedirVideo()">
              Ver video completo anonimizado
            </button>
          }
          @case ('solicitando') {
            <p class="nota" data-testid="video-solicitando">Solicitando el video…</p>
          }
          @case ('generando') {
            <p class="nota" data-testid="video-generando">Generando el video anonimizado. Puede tardar unos segundos…</p>
          }
          @case ('listo') {
            @if (videoAbierto(); as v) {
              <video [src]="v.objectUrl" controls preload="none" data-testid="video-temporal"></video>
              <button type="button" data-testid="cerrar-video" (click)="cerrarVideo()">Cerrar video</button>
            }
          }
          @case ('vencido') {
            <qx-aviso tono="warning" titulo="La copia temporal venció" testid="video-vencido">
              El video ya no está disponible. Vuelve a pedirlo para generar una copia nueva.
              <button type="button" data-testid="reintentar-video" (click)="pedirVideo()">Volver a pedir</button>
            </qx-aviso>
          }
          @case ('error') {
            <qx-aviso tono="danger" titulo="No pudimos preparar el video" testid="video-error">
              {{ mensajeVideo() }}
              <button type="button" data-testid="reintentar-video" (click)="pedirVideo()">Reintentar</button>
            </qx-aviso>
          }
        }
      </section>
    </div>
  `,
  styles: `
    :host { display: block; }
    .visor { display: flex; flex-direction: column; gap: var(--qx-space-3); }
    .titulo { margin: 0; font-size: var(--qx-size-h3); }
    .cuadro { margin: 0; display: flex; flex-direction: column; gap: var(--qx-space-1); }
    .cuadro img { width: 100%; max-height: 360px; object-fit: contain; background: var(--qx-bg-sunken); border-radius: var(--qx-radius); }
    figcaption { display: flex; gap: var(--qx-space-2); font-size: var(--qx-size-sm); color: var(--qx-text-muted); }
    .controles { display: flex; align-items: center; gap: var(--qx-space-2); }
    .nota { margin: 0; font-size: var(--qx-size-sm); color: var(--qx-text-muted); }
    .linea-tiempo { display: flex; gap: var(--qx-space-1); margin: 0; padding: 4px; overflow-x: auto; list-style: none; }
    .linea-tiempo button { position: relative; padding: 0; border: 2px solid transparent; border-radius: var(--qx-radius-sm); background: none; cursor: pointer; }
    .linea-tiempo button.activo { border-color: var(--qx-text-link); }
    .linea-tiempo img { display: block; width: 96px; height: 64px; object-fit: cover; border-radius: var(--qx-radius-sm); }
    .marca { position: absolute; right: 2px; bottom: 2px; padding: 0 4px; border-radius: var(--qx-radius-sm); background: rgba(0, 0, 0, 0.6); color: #fff; font-size: var(--qx-size-xs); }
    video { width: 100%; max-height: 420px; background: #000; border-radius: var(--qx-radius); }
  `,
})
export class VisorSecuenciaComponent {
  /** Reporte cuyo clip se revisa. */
  readonly reporteId = input.required<string>();

  private readonly servicio = inject(VideoTemporalService);
  private readonly destroyRef = inject(DestroyRef);

  protected readonly intervalo = INTERVALO_PLAY_MS;
  protected readonly ms = formatearMilisegundos;

  protected readonly estadoCarga = signal<EstadoCarga>('cargando');
  protected readonly fotogramas = signal<readonly FotogramaSecuencia[]>([]);
  protected readonly seleccionadoId = signal<string | null>(null);
  protected readonly reproduciendo = signal(false);
  protected readonly estadoVideo = signal<EstadoVideo>('inactivo');
  protected readonly mensajeVideo = signal('');
  protected readonly videoAbierto = signal<VideoTemporalAbierto | null>(null);

  private temporizador: ReturnType<typeof setInterval> | null = null;
  private solicitudTurno = 0;

  protected readonly seleccionado = computed(() => this.fotogramas().find((f) => f.id === this.seleccionadoId()) ?? null);
  protected readonly indiceSeleccionado = computed(() => {
    const id = this.seleccionadoId();
    return Math.max(0, this.fotogramas().findIndex((f) => f.id === id));
  });

  constructor() {
    effect(() => {
      const id = this.reporteId();
      untracked(() => void this.cargar(id));
    });
    this.destroyRef.onDestroy(() => {
      this.detener();
      this.cerrarVideo();
    });
  }

  private async cargar(reporteId: string): Promise<void> {
    this.estadoCarga.set('cargando');
    this.detener();
    try {
      const secuencia = await this.servicio.secuencia(reporteId);
      if (reporteId !== this.reporteId()) return;
      this.fotogramas.set(secuencia.fotogramas);
      this.seleccionadoId.set(secuencia.fotogramas[0]?.id ?? null);
      this.estadoCarga.set(secuencia.fotogramas.length ? 'listo' : 'sin_fotogramas');
    } catch {
      if (reporteId === this.reporteId()) this.estadoCarga.set('error');
    }
  }

  protected seleccionar(f: FotogramaSecuencia): void {
    this.detener();
    this.seleccionadoId.set(f.id);
  }

  protected alternarPlay(): void {
    if (this.reproduciendo()) this.detener();
    else this.reproducir();
  }

  private reproducir(): void {
    if (this.fotogramas().length < 2) return;
    this.reproduciendo.set(true);
    this.temporizador = setInterval(() => this.avanzar(), INTERVALO_PLAY_MS);
  }

  private avanzar(): void {
    const lista = this.fotogramas();
    if (!lista.length) return;
    const siguiente = (this.indiceSeleccionado() + 1) % lista.length;
    this.seleccionadoId.set(lista[siguiente].id);
  }

  private detener(): void {
    this.reproduciendo.set(false);
    if (this.temporizador !== null) {
      clearInterval(this.temporizador);
      this.temporizador = null;
    }
  }

  /** Solo material anonimizado: el video se genera en servidor bajo demanda y se abre como blob revocable. */
  protected async pedirVideo(): Promise<void> {
    if (this.estadoVideo() === 'solicitando' || this.estadoVideo() === 'generando') return;
    const reporteId = this.reporteId();
    const turno = ++this.solicitudTurno;
    this.estadoVideo.set('solicitando');
    this.mensajeVideo.set('');
    try {
      const solicitud = await this.servicio.solicitar(reporteId);
      if (turno !== this.solicitudTurno) return;
      this.estadoVideo.set(solicitud.estado === 'listo' ? 'listo' : 'generando');
      const estado = solicitud.estado === 'listo' ? { solicitud_id: solicitud.solicitud_id, estado: 'listo', expira_en: null } : await this.servicio.esperarListo(reporteId, solicitud.solicitud_id);
      if (turno !== this.solicitudTurno) return;
      if (estado.estado === 'vencido') {
        this.estadoVideo.set('vencido');
        return;
      }
      if (estado.estado !== 'listo') {
        this.estadoVideo.set('error');
        this.mensajeVideo.set('El video no quedó disponible (VIS-VIDEO). Vuelve a intentarlo.');
        return;
      }
      const abierto = await this.servicio.abrirVideo(reporteId, solicitud.solicitud_id, () => {
        if (this.videoAbierto() === abierto) {
          this.videoAbierto.set(null);
          this.estadoVideo.set('vencido');
        }
      });
      if (turno !== this.solicitudTurno) {
        abierto.cerrar();
        return;
      }
      this.videoAbierto.set(abierto);
      this.estadoVideo.set('listo');
    } catch (e) {
      if (turno !== this.solicitudTurno) return;
      const t = traducirErrorApi(e);
      if (t.codigo === 'API-VENCIDO') {
        this.estadoVideo.set('vencido');
        return;
      }
      this.estadoVideo.set('error');
      this.mensajeVideo.set(`${t.mensaje} (${t.codigo})`);
    }
  }

  protected cerrarVideo(): void {
    this.solicitudTurno++;
    this.videoAbierto()?.cerrar();
    this.videoAbierto.set(null);
    this.estadoVideo.set('inactivo');
  }

  /**
   * Teclas del visor, solo con el foco dentro de él: en el expediente conviven el motivo de la decisión y el visor de
   * evidencias, así que nunca se escucha en `document`. Las flechas mueven la secuencia; el espacio reproduce o pausa
   * salvo sobre un control que ya lo usa (botón, video o campo de texto).
   */
  protected alTecla(evento: KeyboardEvent): void {
    if (this.estadoCarga() !== 'listo' || evento.defaultPrevented || evento.ctrlKey || evento.metaKey || evento.altKey) return;
    const destino = evento.target instanceof Element ? evento.target : null;
    if (destino?.closest('input, textarea, select, video, [contenteditable="true"]')) return;
    if (evento.key === ' ') {
      if (destino?.closest('button')) return;
      evento.preventDefault();
      this.alternarPlay();
    } else if (evento.key === 'ArrowRight') {
      evento.preventDefault();
      this.mover(1);
    } else if (evento.key === 'ArrowLeft') {
      evento.preventDefault();
      this.mover(-1);
    }
  }

  private mover(paso: number): void {
    const lista = this.fotogramas();
    if (!lista.length) return;
    this.detener();
    const siguiente = (this.indiceSeleccionado() + paso + lista.length) % lista.length;
    this.seleccionadoId.set(lista[siguiente].id);
  }
}

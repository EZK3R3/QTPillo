import { ChangeDetectionStrategy, Component, DestroyRef, computed, effect, inject, input, signal, untracked } from '@angular/core';
import { RouterLink } from '@angular/router';
import { NgIcon, provideIcons } from '@ng-icons/core';
import { lucideChevronLeft } from '@ng-icons/lucide';

import { SesionService } from '../../compartido/clientes/sesion.service';
import { AvisoComponent } from '../../compartido/ui/aviso.component';
import { EsqueletoComponent } from '../../compartido/ui/esqueleto.component';
import { EstadoVacioComponent } from '../../compartido/ui/estado-vacio.component';
import { HashComponent } from '../../compartido/ui/hash.component';
import { QrCodigoComponent } from '../../compartido/ui/qr-codigo.component';
import { StateBadgeComponent } from '../../compartido/ui/state-badge.component';
import { VideoTemporalService } from '../../compartido/clientes/video-temporal.service';
import { formatearFechaHora } from '../captura/formato';
import { MENSAJE_CORREO_CONFIRMADO } from '../cuenta/cuenta.logica';
import { InvitacionCuentaComponent } from '../cuenta/invitacion-cuenta.component';
import { alTransitarCuenta } from '../cuenta/transicion-cuenta';
import { explicarEstado } from './linea-tiempo';
import { PreferenciaEntrenamientoComponent } from './preferencia-entrenamiento.component';
import { ErrorLectura, ReportesService, type DetalleReporte } from './reportes.service';

/**
 * `/mis-reportes/:id`: estado con su explicación, línea de tiempo de la lista blanca, la derivada
 * (redactada o miniatura) si existe y el número de expediente (asignado al recibir) en mono con su QR de verificación;
 * una fila sin número (respaldo para datos anteriores) lo dice sin QR.
 * Es de solo lectura: nunca crea una sesión. Sin sesión dice que el reporte se ve desde la sesión con la que se envió
 * (o ingresando a la cuenta); si la sesión aparece o cambia, vuelve a leer.
 * Con la sesión anónima invita a crear una cuenta (`qx-invitacion-cuenta`, DA-76) y vuelve a este reporte; si la
 * conversión se confirma en otra pestaña, la invitación desaparece con la sesión anónima y la pantalla muestra
 * «Correo confirmado» (`alTransitarCuenta`).
 */
@Component({
  selector: 'qx-detalle-reporte',
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [RouterLink, NgIcon, AvisoComponent, EsqueletoComponent, EstadoVacioComponent, HashComponent, QrCodigoComponent, StateBadgeComponent, InvitacionCuentaComponent, PreferenciaEntrenamientoComponent],
  viewProviders: [provideIcons({ lucideChevronLeft })],
  template: `
    <section class="qx-container-narrow" data-testid="pantalla-detalle-reporte" [attr.data-estado-carga]="carga()">
      <a routerLink="/mis-reportes" class="volver"><ng-icon name="lucideChevronLeft" size="20" strokeWidth="1.5" aria-hidden="true" />Mis reportes</a>

      @switch (carga()) {
        @case ('cargando') {
          <div aria-busy="true"><qx-esqueleto [lineas]="6" /></div>
        }
        @case ('sin_sesion') {
          <h1 class="qx-visually-hidden">Reporte no disponible</h1>
          <qx-estado-vacio
            titulo="Ingresa para ver este reporte"
            frase="Tus reportes se ven desde el dispositivo con el que los enviaste o ingresando a tu cuenta."
            data-testid="detalle-sin-sesion"
          >
            <a accion routerLink="/ingresar" [queryParams]="{ volver: '/mis-reportes/' + id() }" class="cta" data-testid="lnk-ingresar-detalle">Ingresar</a>
          </qx-estado-vacio>
        }
        @case ('no_encontrado') {
          <h1 class="qx-visually-hidden">Reporte no disponible</h1>
          <qx-estado-vacio titulo="No encontramos este reporte" frase="Puede que el enlace esté incompleto o que el reporte pertenezca a otra sesión." data-testid="detalle-no-encontrado" />
        }
        @case ('error') {
          <h1 class="qx-visually-hidden">Reporte no disponible</h1>
          <qx-estado-vacio titulo="No pudimos cargar este reporte" [frase]="'Lo intentamos de nuevo en un momento. Código ' + codigo()" />
        }
        @default {
          @if (detalle(); as d) {
            <header class="cabeza">
              <h1>Tu reporte</h1>
              <qx-state-badge [estado]="d.fila.estado" />
            </header>
            <p class="numero-cabeza" data-testid="detalle-numero-expediente">
              @if (d.fila.numero_expediente; as numero) {
                Expediente <span class="qx-mono">{{ numero }}</span>
              } @else {
                Número de expediente pendiente
              }
            </p>
            <p class="explicacion" data-testid="explicacion-estado">{{ explicacion() }}</p>
            @if (d.fila.estado === 'aprobado' && d.fila.decision_codigo_confirmado) {
              <p class="confirmado">Reporte aprobado con el código <span class="qx-mono">{{ d.fila.decision_codigo_confirmado }}</span></p>
            }

            @if (imagenUrl()) {
              <figure class="evidencia">
                <img [src]="imagenUrl()" alt="Foto de tu reporte, en su versión protegida" data-testid="imagen-derivada" />
                <figcaption>Difuminamos rostros y placas de terceros antes de mostrarla.</figcaption>
              </figure>
            }

            @if (estadoClip()) {
              <section class="clip" data-testid="clip-derivada" aria-labelledby="titulo-clip">
                <h2 id="titulo-clip">Video de tu reporte</h2>
                @if (videoUrl(); as url) {
                  <video controls playsinline [src]="url" data-testid="video-protegido" aria-label="Video de tu reporte, en su versión protegida"></video>
                  <button type="button" class="qx-boton-secundario" data-testid="btn-cerrar-video" (click)="cerrarVideo()">Cerrar video</button>
                } @else {
                  <p data-testid="mensaje-clip">{{ mensajeClip() }}</p>
                  <button type="button" class="qx-boton-secundario" data-testid="btn-ver-protegido" [disabled]="preparandoVideo()" (click)="verProtegida()">
                    Ver versión protegida
                  </button>
                }
                @if (videoError()) {
                  <p role="alert" data-testid="error-video">{{ videoError() }}</p>
                }
              </section>
            }

            @if (d.fila.numero_expediente; as numero) {
              <div class="expediente" data-testid="expediente">
                <div>
                  <h2>Expediente</h2>
                  <qx-hash [valor]="numero" etiqueta="número de expediente" />
                  <p>Cualquier persona puede comprobar que no se modificó.</p>
                  <span class="enlaces">
                    <a [routerLink]="['/verificar', numero]">Verificar este expediente</a>
                    <a [routerLink]="['/mis-reportes', d.fila.reporte_id, 'comprobante']" data-testid="lnk-comprobante" [attr.data-reporte-id]="d.fila.reporte_id">Ver comprobante</a>
                  </span>
                </div>
                <qx-qr-codigo [valor]="urlVerificacion(numero)" [tamano]="136" etiqueta="Código QR para verificar el expediente" />
              </div>
            }

            <h2>Qué ha pasado</h2>
            <ol class="linea" data-testid="linea-tiempo">
              @for (hito of d.hitos; track hito.secuencia) {
                <li [attr.data-accion]="hito.accion">
                  <span class="marca" aria-hidden="true"></span>
                  <span class="texto">{{ hito.texto }}</span>
                  <time [attr.datetime]="hito.ocurrido_en">{{ fecha(hito.ocurrido_en) }}</time>
                </li>
              } @empty {
                <li><span class="marca" aria-hidden="true"></span><span class="texto">Aún no hay movimientos que mostrar.</span></li>
              }
            </ol>

            @if (d.fila.reporte_id; as reporteId) {
              <qx-preferencia-entrenamiento [reporteId]="reporteId" />
            }
          }
        }
      }

      @if (sesion.esAnonimo() && sesion.tieneSesion() && carga() === 'listo') {
        <qx-invitacion-cuenta class="invitacion" [volver]="'/mis-reportes/' + id()" />
      } @else if (correoConfirmado()) {
        <qx-aviso class="aviso-confirmado" tono="success" testid="aviso-correo-confirmado">{{ mensajeConfirmado }}</qx-aviso>
      }
    </section>
  `,
  styles: `
    :host { display: block; }
    .volver { display: inline-flex; align-items: center; gap: var(--qx-space-1); min-height: var(--qx-tap-min); margin-bottom: var(--qx-space-3); font-weight: var(--qx-weight-bold); text-decoration: none; }
    .cabeza { display: flex; flex-wrap: wrap; align-items: center; gap: var(--qx-space-3); }
    .cta { display: inline-flex; align-items: center; min-height: var(--qx-tap-min); padding: 0 var(--qx-space-5); border-radius: var(--qx-radius); background: var(--qx-btn-bg); color: var(--qx-btn-fg); font-weight: var(--qx-weight-bold); text-decoration: none; }
    h1 { margin: 0; }
    .numero-cabeza { margin: var(--qx-space-2) 0 0; font-size: var(--qx-size-sm); color: var(--qx-text-muted); }
    .numero-cabeza .qx-mono { color: var(--qx-text); font-weight: var(--qx-weight-bold); }
    h2 { margin: var(--qx-space-6) 0 var(--qx-space-3); font-size: var(--qx-size-h3); line-height: var(--qx-lh-h3); }
    .explicacion { margin: var(--qx-space-3) 0 0; }
    .confirmado { margin: var(--qx-space-2) 0 0; }
    .evidencia { margin: var(--qx-space-5) 0 0; }
    .evidencia img { display: block; width: 100%; max-height: 420px; object-fit: contain; border-radius: var(--qx-radius); background: var(--qx-bg-sunken); }
    figcaption { margin-top: var(--qx-space-1); font-size: var(--qx-size-sm); color: var(--qx-text-muted); }
    .expediente { display: flex; flex-wrap: wrap; align-items: center; justify-content: space-between; gap: var(--qx-space-4); margin-top: var(--qx-space-5); padding: var(--qx-space-4); border: 1px solid var(--qx-border-soft); border-radius: var(--qx-radius-lg); background: var(--qx-bg-subtle); }
    .expediente h2 { margin: 0 0 var(--qx-space-1); font-size: var(--qx-size-body); }
    .expediente p { margin: var(--qx-space-1) 0; font-size: var(--qx-size-sm); color: var(--qx-text-muted); }
    .enlaces { display: flex; flex-wrap: wrap; gap: 0 var(--qx-space-4); }
    .expediente a { display: inline-flex; align-items: center; min-height: var(--qx-tap-min); font-weight: var(--qx-weight-bold); }
    .linea { position: relative; margin: 0; padding: 0; list-style: none; }
    .linea li { position: relative; display: flex; flex-direction: column; padding: 0 0 var(--qx-space-4) var(--qx-space-6); }
    .linea li::before { content: ''; position: absolute; left: 7px; top: 14px; bottom: -2px; width: 2px; background: var(--qx-border-soft); }
    .linea li:last-child::before { display: none; }
    .marca { position: absolute; left: 2px; top: 5px; width: 12px; height: 12px; border: 2px solid var(--qx-text-link); border-radius: 50%; background: var(--qx-bg); }
    .linea li:last-child .marca { background: var(--qx-text-link); }
    .texto { color: var(--qx-text); }
    time { font-size: var(--qx-size-sm); color: var(--qx-text-muted); }
    .aviso-confirmado, .invitacion { margin-top: var(--qx-space-6); }
    .invitacion:empty { display: none; }
  `,
})
export class DetalleReporteComponent {
  /** Parámetro `:id` de la ruta (withComponentInputBinding). */
  readonly id = input.required<string>();

  protected readonly sesion = inject(SesionService);
  private readonly reportes = inject(ReportesService);
  private readonly videoTemporal = inject(VideoTemporalService);

  protected readonly carga = signal<'cargando' | 'listo' | 'sin_sesion' | 'no_encontrado' | 'error'>('cargando');
  protected readonly detalle = signal<DetalleReporte | null>(null);
  protected readonly imagenUrl = signal<string | null>(null);
  /** Estado del clip (`secuencia`): solo se llena si el reporte tiene video; nunca promete procesamiento. */
  protected readonly estadoClip = signal<string | null>(null);
  protected readonly videoUrl = signal<string | null>(null);
  protected readonly preparandoVideo = signal(false);
  protected readonly videoError = signal<string | null>(null);
  protected readonly mensajeClip = computed(() =>
    this.estadoClip() === 'listo' ? 'La versión protegida está lista para ver.' : 'Recibido — video en procesamiento. La versión protegida aparecerá aquí.',
  );
  private cerrarVideoFn: (() => void) | null = null;
  protected readonly codigo = signal('');
  protected readonly correoConfirmado = signal(false);
  protected readonly mensajeConfirmado = MENSAJE_CORREO_CONFIRMADO;
  protected readonly explicacion = computed(() => explicarEstado(this.detalle()?.fila.estado));
  private solicitud = 0;
  /** Reporte y uid de la última lectura: un cambio de sesión que no cambia el uid no vuelve a leer. */
  private leido: { readonly id: string; readonly uid: string | null } | null = null;

  constructor() {
    effect(() => {
      const id = this.id();
      this.sesion.uid();
      untracked(() => void this.cargar(id));
    });
    inject(DestroyRef).onDestroy(() => this.liberarImagen());
    alTransitarCuenta(this.sesion, (transicion) => {
      if (transicion === 'correo_confirmado') this.correoConfirmado.set(true);
    });
  }

  private async cargar(id: string): Promise<void> {
    const n = ++this.solicitud;
    try {
      await this.sesion.listo();
      if (n !== this.solicitud) return;
      const uid = this.sesion.uid();
      if (this.leido?.id === id && this.leido.uid === uid) return;
      this.leido = { id, uid };
      this.carga.set('cargando');
      this.liberarImagen();
      this.detalle.set(null);
      if (!uid) {
        this.carga.set('sin_sesion');
        return;
      }
      const detalle = await this.reportes.detalle(id);
      if (n !== this.solicitud) return;
      this.detalle.set(detalle);
      this.carga.set(detalle ? 'listo' : 'no_encontrado');
      if (detalle?.derivada) {
        const blob = await this.reportes.descargarDerivada(detalle.derivada);
        if (blob && n === this.solicitud) this.imagenUrl.set(URL.createObjectURL(blob));
      }
      if (detalle) void this.consultarClip(id, n);
    } catch (e) {
      if (n !== this.solicitud) return;
      this.leido = null;
      this.codigo.set(e instanceof ErrorLectura ? e.codigo : 'LEC-RED');
      this.carga.set('error');
    }
  }

  protected fecha(iso: string): string {
    return formatearFechaHora(iso) ?? '';
  }

  protected urlVerificacion(numero: string): string {
    return `${location.origin}/verificar/${encodeURIComponent(numero)}`;
  }

  /** Consulta la secuencia del clip: si el reporte no tiene video (o la sesión no accede), no cambia nada. */
  private async consultarClip(id: string, solicitud: number): Promise<void> {
    if (!this.videoTemporal.disponible) return;
    try {
      const secuencia = await this.videoTemporal.secuencia(id);
      if (solicitud === this.solicitud) this.estadoClip.set(secuencia.estado_clip);
    } catch {
      /* sin clip o sin acceso: la pantalla queda como la de una foto */
    }
  }

  /**
   * «Ver versión protegida»: solicita el video a demanda, espera (polling) y lo abre como `blob:` revocado al
   * cerrar. Nunca anuncia anonimización ni infracción: solo entrega la derivada cuando existe.
   */
  protected async verProtegida(): Promise<void> {
    const id = this.id();
    if (!this.videoTemporal.disponible || this.preparandoVideo()) return;
    this.preparandoVideo.set(true);
    this.videoError.set(null);
    try {
      const solicitud = await this.videoTemporal.solicitar(id);
      const estado = await this.videoTemporal.esperarListo(id, solicitud.solicitud_id);
      if (estado.estado !== 'listo') {
        this.videoError.set('La versión protegida todavía no está lista. Probá de nuevo en un momento.');
        return;
      }
      const abierto = await this.videoTemporal.abrirVideo(id, solicitud.solicitud_id, () => this.cerrarVideo());
      this.cerrarVideoFn = abierto.cerrar;
      this.videoUrl.set(abierto.objectUrl);
    } catch {
      this.videoError.set('No pudimos abrir la versión protegida. Probá de nuevo en un momento.');
    } finally {
      this.preparandoVideo.set(false);
    }
  }

  protected cerrarVideo(): void {
    this.cerrarVideoFn?.();
    this.cerrarVideoFn = null;
    this.videoUrl.set(null);
  }

  private liberarImagen(): void {
    const url = this.imagenUrl();
    if (url) URL.revokeObjectURL(url);
    this.imagenUrl.set(null);
    this.cerrarVideo();
  }
}

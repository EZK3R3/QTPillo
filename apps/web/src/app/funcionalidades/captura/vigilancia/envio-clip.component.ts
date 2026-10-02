import { ChangeDetectionStrategy, Component, computed, inject, input, output, signal } from '@angular/core';
import { RouterLink } from '@angular/router';
import type { IngestaClipV1 } from '@contratos/generated/ts/ingesta_clip.v1';

import { BotonComponent } from '../../../compartido/ui/boton.component';
import { VERSION_CLIENTE } from '../modelo';
import { sha256Hex } from '../servicios/hash.service';
import { MEDIR_DURACION_CLIP } from './clip-duracion.logica';
import { validarClip } from './clip-validacion.logica';
import { ColaClipsService } from './cola-clips.service';
import { EXTRAER_FOTOGRAMAS } from './fotogramas-clip.logica';
import type { ClipLocal } from './grabador-clip.service';
import type { EstadoClipCola } from './almacen-clips';
import { construirPayloadClip } from './payload-clip.logica';

/** Contexto que `/reportar` aporta al envío de un clip (sesión, consentimiento vigente y ubicación). */
export interface ContextoEnvioClip {
  readonly uid: string;
  readonly aviso_legal_id: string;
  readonly consentimiento_hash: string;
  readonly fingerprint: string;
  readonly ubicacion: { readonly lat: number; readonly lon: number };
  readonly precision_m: number;
  readonly capturado_en: string;
  /** Procedencia real: `live` (Vigilancia) o `galeria` (video de galería). */
  readonly origen_captura: 'live' | 'galeria';
  readonly tipo_vehiculo?: IngestaClipV1['tipo_vehiculo'];
  readonly descripcion?: string;
  /** true solo si la persona excluyó sus fotos del entrenamiento en el consentimiento vigente. */
  readonly excluir_fotos_entrenamiento?: boolean;
}

const ETIQUETAS: Readonly<Record<EstadoClipCola, string>> = {
  listo: 'Listo para enviar',
  preparando: 'Preparando evidencias…',
  en_cola: 'En cola. Se enviará cuando haya conexión.',
  enviando_clip: 'Enviando el clip…',
  enviando_fotogramas: 'Enviando los momentos clave…',
  creando_reporte: 'Creando el reporte…',
  recibido: 'Recibido',
  error_recuperable: 'No pudimos enviarlo. Reintentá.',
  error_definitivo: 'No pudimos aceptar este clip.',
  no_reintentable: 'Este clip no se puede reintentar en este dispositivo.',
};

/**
 * Envío de UN clip de Vigilancia (CA-vigilancia-envio-clips, T6): mide la duración real, valida límites,
 * extrae 1–3 fotogramas, arma el payload `ingesta_clip.v1` y encola el envío. Muestra un estado por clip y
 * permite reintentar o descartar sin tocar los demás. Nunca anuncia anonimización ni derivada: solo la
 * recepción del reporte.
 */
@Component({
  selector: 'qx-envio-clip',
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [RouterLink, BotonComponent],
  template: `
    <div class="envio" [attr.data-estado]="estado()" [attr.data-testid]="'envio-clip-' + indice()">
      @if (estado() === 'recibido') {
        <p class="recibido" role="status" data-testid="envio-clip-recibido">
          Recibido{{ entrada()?.numero_expediente ? ' · Expediente ' + entrada()?.numero_expediente : '' }}.
        </p>
        <a routerLink="/mis-reportes/{{ reporteId() }}" class="ver-recibo" data-testid="lnk-ver-recibo">Ver recibo</a>
      } @else {
        <p class="estado" aria-live="polite" data-testid="envio-clip-estado">{{ etiqueta() }}</p>
        @if (mensaje()) {
          <p class="mensaje" role="alert" data-testid="envio-clip-mensaje">{{ mensaje() }}</p>
        }
        @if (codigo()) {
          <span class="codigo" data-testid="envio-clip-codigo">Código {{ codigo() }}</span>
        }
        <div class="acciones">
          @if (estado() === 'listo') {
            <qx-boton testid="btn-enviar-clip" (pulsado)="enviar()">Enviar clip {{ indice() }}</qx-boton>
          } @else if (estado() === 'error_recuperable') {
            <qx-boton testid="btn-reintentar-clip" (pulsado)="reintentar()">Reintentar</qx-boton>
          }
          <qx-boton variante="fantasma" testid="btn-descartar-clip" (pulsado)="descartar()">Descartar</qx-boton>
        </div>
      }
    </div>
  `,
  styles: `
    :host { display: block; }
    .envio { display: flex; flex-direction: column; gap: var(--qx-space-2); }
    .estado, .recibido { margin: 0; font-weight: var(--qx-weight-bold); }
    .mensaje { margin: 0; color: var(--qx-danger); }
    .codigo { font-family: var(--qx-font-mono); font-size: var(--qx-size-sm); color: var(--qx-text-muted); }
    .acciones { display: flex; flex-wrap: wrap; gap: var(--qx-space-2); }
    .ver-recibo { display: inline-flex; align-items: center; min-height: var(--qx-tap-min); font-weight: var(--qx-weight-bold); }
  `,
})
export class EnvioClipComponent {
  readonly clip = input.required<ClipLocal>();
  readonly contexto = input.required<ContextoEnvioClip>();
  readonly indice = input(1);

  /** El clip se descartó desde aquí: el dueño debe quitarlo de su lista y revocar su URL. */
  readonly descartado = output<string>();
  /** El clip se confirmó recibido por la ingesta. */
  readonly recibido = output<{ readonly reporte_id: string; readonly numero_expediente?: string }>();

  private readonly cola = inject(ColaClipsService);
  private readonly medir = inject(MEDIR_DURACION_CLIP);
  private readonly extraer = inject(EXTRAER_FOTOGRAMAS);

  protected readonly reporteId = signal<string | null>(null);
  protected readonly local = signal<EstadoClipCola>('listo');
  protected readonly mensaje = signal('');
  protected readonly codigo = signal('');
  private readonly preparando = signal(false);

  protected readonly entrada = computed(() => {
    const id = this.reporteId();
    return id ? this.cola.entradas().find((e) => e.reporte_id === id) : undefined;
  });
  protected readonly estado = computed<EstadoClipCola>(() => this.entrada()?.estado ?? this.local());
  protected readonly etiqueta = computed(() => ETIQUETAS[this.estado()]);

  protected async enviar(): Promise<void> {
    if (this.preparando() || this.estado() !== 'listo') return;
    this.preparando.set(true);
    this.local.set('preparando');
    this.mensaje.set('');
    this.codigo.set('');
    try {
      const clip = this.clip();
      const ctx = this.contexto();
      const medida = await this.medir(clip.blob);
      const validacion = validarClip({ mime: clip.mime, tamanoBytes: clip.blob.size, duracionS: medida.duracionS, reproducible: medida.reproducible });
      if (!validacion.ok) {
        this.fallar(validacion.codigo, validacion.mensaje);
        return;
      }
      const extraidos = await this.extraer(clip.blob, validacion.duracionS);
      if ('error' in extraidos) {
        this.fallar(extraidos.codigo, extraidos.mensaje);
        return;
      }
      const sha = await sha256Hex(clip.blob);
      const fotogramas = await Promise.all(
        extraidos.fotogramas.map(async (f) => ({
          evidencia_id: crypto.randomUUID(),
          mime: 'image/jpeg',
          tamanoBytes: f.tamanoBytes,
          ancho: f.ancho,
          alto: f.alto,
          hash: f.sha256 ?? (await sha256Hex(f.blob)),
          orden: f.orden,
        })),
      );
      const reporte_id = crypto.randomUUID();
      const { payload, errores } = construirPayloadClip({
        reporte_id,
        uid: ctx.uid,
        clip: { evidencia_id: crypto.randomUUID(), mime: clip.mime, tamanoBytes: clip.blob.size, duracionS: validacion.duracionS, sha256: sha },
        fotogramas,
        ubicacion: ctx.ubicacion,
        precision_m: ctx.precision_m,
        capturado_en: ctx.capturado_en,
        aviso_legal_id: ctx.aviso_legal_id,
        consentimiento_hash: ctx.consentimiento_hash,
        cliente_version: VERSION_CLIENTE,
        origen_captura: ctx.origen_captura,
        fingerprint: ctx.fingerprint,
        ...(ctx.tipo_vehiculo && { tipo_vehiculo: ctx.tipo_vehiculo }),
        ...(ctx.descripcion && { descripcion: ctx.descripcion }),
        ...(ctx.excluir_fotos_entrenamiento === true && { excluir_fotos_entrenamiento: true }),
      });
      if (!payload) {
        this.fallar(errores[0] ?? 'CLI-DATOS', 'No pudimos preparar el envío del clip. Reintentá o descartalo.');
        return;
      }
      const encolado = await this.cola.encolar({
        reporte_id,
        uid: ctx.uid,
        clipBlob: clip.blob,
        clipMime: clip.mime,
        clipDuracionS: validacion.duracionS,
        clipSha256: sha,
        fotogramas: fotogramas.map((f, i) => ({
          evidencia_id: f.evidencia_id,
          ruta_storage: payload.evidencias[i]?.ruta_storage ?? '',
          mime: f.mime,
          blob: extraidos.fotogramas[i]!.blob,
          subido: false,
        })),
        payload,
      });
      if (!encolado.ok) {
        this.local.set('no_reintentable');
        this.mensaje.set('No pudimos guardar el clip en este dispositivo. No se puede reintentar después de cerrar.');
        return;
      }
      this.reporteId.set(reporte_id);
      this.local.set('en_cola');
      await this.cola.procesar({ ignorarEspera: true });
      const entrada = this.entrada();
      if (entrada?.estado === 'recibido') this.recibido.emit({ reporte_id, ...(entrada.numero_expediente && { numero_expediente: entrada.numero_expediente }) });
    } finally {
      this.preparando.set(false);
    }
  }

  protected async reintentar(): Promise<void> {
    const id = this.reporteId();
    if (!id) {
      this.local.set('listo');
      this.mensaje.set('');
      this.codigo.set('');
      return;
    }
    this.mensaje.set('');
    this.codigo.set('');
    await this.cola.reintentar(id);
  }

  protected descartar(): void {
    const id = this.reporteId();
    if (id) void this.cola.descartar(id);
    this.descartado.emit(this.clip().id);
  }

  private fallar(codigo: string, mensaje: string): void {
    this.local.set('error_recuperable');
    this.codigo.set(codigo);
    this.mensaje.set(mensaje);
  }
}

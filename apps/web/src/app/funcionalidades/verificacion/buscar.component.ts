import { ChangeDetectionStrategy, Component, DestroyRef, ElementRef, inject, signal, viewChild } from '@angular/core';
import { Router } from '@angular/router';
import { NgIcon, provideIcons } from '@ng-icons/core';
import { lucideScanQrCode } from '@ng-icons/lucide';

import { BotonComponent } from '../../compartido/ui/boton.component';
import { CONTEXTO_VERIFICACION } from './contexto-verificacion';
import { QrService } from './qr.service';
import { EJEMPLO_EXPEDIENTE, esExpedienteValido, normalizarExpediente } from './verificacion.logica';

/**
 * `/verificar` (y `/backoffice/verificar`) — explica qué comprueba la verificación pública y qué no, y lleva al
 * documento `<base>/<número>` del contexto (`CONTEXTO_VERIFICACION`): sin salir de la interfaz desde la que se
 * busca. Acepta el número o el enlace pegado. El lector QR solo aparece si el navegador lo soporta; del QR solo
 * se toma el número. No hay selector de archivos.
 */
@Component({
  selector: 'qx-buscar-expediente',
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [NgIcon, BotonComponent],
  viewProviders: [provideIcons({ lucideScanQrCode })],
  template: `
    <section class="qx-container-narrow" data-testid="pantalla-verificar">
      <h1>Verificar un expediente</h1>
      <p>
        Comprueba que la evidencia y el historial de un expediente no se alteraron desde que llegaron a
        QTPillo. No necesitas cuenta ni dar tus datos personales.
      </p>

      <form class="formulario" (submit)="buscar($event)" novalidate>
        <label for="expediente">Número de expediente</label>
        <p id="expediente-formato" class="ayuda">
          El número aparece en el recibo del reporte y en su código QR. Ejemplo: <span class="qx-mono">{{ ejemplo }}</span>.
          También puedes pegar aquí el enlace de verificación.
        </p>
        <div class="campo">
          <input
            id="expediente"
            name="expediente"
            type="text"
            class="qx-mono"
            inputmode="text"
            autocomplete="off"
            autocapitalize="characters"
            spellcheck="false"
            [placeholder]="ejemplo"
            [value]="texto()"
            (input)="escribir($event)"
            [attr.aria-invalid]="error() ? 'true' : null"
            aria-describedby="expediente-formato expediente-error"
            data-testid="input-expediente"
          />
          <qx-boton tipo="submit" testid="btn-verificar">Verificar</qx-boton>
        </div>
        <p id="expediente-error" class="error" aria-live="polite" data-testid="error-expediente">{{ error() }}</p>
      </form>

      @if (qrDisponible()) {
        <div class="qr">
          @if (leyendo()) {
            <div class="visor" data-testid="visor-qr">
              <video #video class="video" aria-label="Vista de la cámara para leer el código QR"></video>
              <p aria-live="polite">{{ estadoQr() }}</p>
              <qx-boton variante="secundaria" testid="btn-cerrar-qr" (pulsado)="cerrarQr()">Cerrar la cámara</qx-boton>
            </div>
          } @else {
            <qx-boton variante="secundaria" testid="btn-leer-qr" (pulsado)="abrirQr()">
              <ng-icon name="lucideScanQrCode" size="20" strokeWidth="1.5" aria-hidden="true" />Leer el código QR
            </qx-boton>
            @if (estadoQr()) {
              <p aria-live="polite" class="ayuda">{{ estadoQr() }}</p>
            }
          }
        </div>
      }

      <div class="alcance">
        <section aria-labelledby="que-comprueba" data-testid="que-comprueba">
          <h2 id="que-comprueba">Qué comprueba esta consulta</h2>
          <ul>
            <li>Que la cadena de custodia está completa: cada movimiento se enlaza con el anterior.</li>
            <li>Que la huella de cada evidencia coincide con la que informó el dispositivo.</li>
            <li>Los sellos de tiempo y las firmas registradas, cuando existen.</li>
          </ul>
        </section>
        <section aria-labelledby="que-no" data-testid="que-no-comprueba">
          <h2 id="que-no">Qué no muestra esta consulta</h2>
          <ul>
            <li>Quién reportó, dónde ocurrió ni los datos del vehículo: esta consulta pública no expone datos personales.</li>
            <li>Las fotos ni el detalle del análisis automático.</li>
          </ul>
        </section>
      </div>
    </section>
  `,
  styles: `
    .formulario { display: flex; flex-direction: column; gap: var(--qx-space-2); margin-block: var(--qx-space-5) 0; }
    label { font-weight: var(--qx-weight-bold); color: var(--qx-text); }
    /* Apoyos subordinados: se indentan respecto de su referente (label/campo), sin marcas ni decoración. */
    .ayuda { margin: 0; padding-inline-start: var(--qx-space-4); font-size: var(--qx-size-sm); color: var(--qx-text-muted); }
    .campo { display: flex; flex-wrap: wrap; gap: var(--qx-space-2); }
    input { flex: 1 1 18ch; min-height: var(--qx-tap-min); padding: 0 var(--qx-space-3); border: 1px solid var(--qx-border); border-radius: var(--qx-radius); background: var(--qx-bg); color: var(--qx-text-body); letter-spacing: 0.04em; }
    input[aria-invalid='true'] { border-color: var(--qx-danger); }
    .error { margin: 0; min-height: 1.45em; font-size: var(--qx-size-sm); color: var(--qx-danger); }
    /* Bloques: ritmo próximo dentro (gap) y separación mayor entre bloques (margin-top). */
    .qr { display: flex; flex-direction: column; gap: var(--qx-space-2); align-items: flex-start; margin-top: var(--qx-space-6); }
    .visor { align-self: stretch; display: flex; flex-direction: column; gap: var(--qx-space-2); align-items: flex-start; }
    .video { width: 100%; max-width: 320px; aspect-ratio: 1; object-fit: cover; border-radius: var(--qx-radius); background: var(--qx-bg-sunken); }
    .alcance { display: grid; gap: var(--qx-space-5); grid-template-columns: repeat(auto-fit, minmax(16rem, 1fr)); margin-top: var(--qx-space-6); }
    .alcance h2 { font-size: var(--qx-size-h3); line-height: var(--qx-lh-h3); margin: 0 0 var(--qx-space-2); }
    .alcance ul { margin: 0; padding-inline-start: var(--qx-space-4); display: grid; gap: var(--qx-space-2); }
  `,
})
export class BuscarComponent {
  private readonly router = inject(Router);
  private readonly qr = inject(QrService);
  private readonly contexto = inject(CONTEXTO_VERIFICACION);

  protected readonly ejemplo = EJEMPLO_EXPEDIENTE;
  protected readonly texto = signal('');
  protected readonly error = signal('');
  protected readonly qrDisponible = signal(false);
  protected readonly leyendo = signal(false);
  protected readonly estadoQr = signal('');

  private readonly video = viewChild<ElementRef<HTMLVideoElement>>('video');
  private lectura: AbortController | null = null;

  constructor() {
    void this.qr.soportado().then((si) => this.qrDisponible.set(si));
    inject(DestroyRef).onDestroy(() => this.lectura?.abort());
  }

  protected escribir(evento: Event): void {
    this.texto.set((evento.target as HTMLInputElement).value);
    if (this.error()) this.error.set('');
  }

  protected buscar(evento: Event): void {
    evento.preventDefault();
    const numero = normalizarExpediente(this.texto());
    if (!esExpedienteValido(numero)) {
      this.error.set('Escribe el número completo con el formato QTP-AAAA-NNNNNN');
      return;
    }
    this.error.set('');
    void this.router.navigate([this.contexto.base, numero]);
  }

  protected async abrirQr(): Promise<void> {
    this.lectura?.abort();
    const lectura = new AbortController();
    this.lectura = lectura;
    this.estadoQr.set('Apunta la cámara al código QR del recibo');
    this.leyendo.set(true);
    // Espera a que el <video> exista en la vista.
    await new Promise((resolver) => setTimeout(resolver, 0));
    const video = this.video()?.nativeElement;
    if (!video) return;
    try {
      const numero = await this.qr.leerExpediente(video, lectura.signal);
      if (numero && !lectura.signal.aborted) {
        this.leyendo.set(false);
        void this.router.navigate([this.contexto.base, numero]);
      }
    } catch {
      this.leyendo.set(false);
      this.estadoQr.set('No pudimos abrir la cámara. Revisa el permiso de cámara del navegador o escribe el número');
    }
  }

  protected cerrarQr(): void {
    this.lectura?.abort();
    this.lectura = null;
    this.leyendo.set(false);
    this.estadoQr.set('');
  }
}

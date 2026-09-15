import { DestroyRef, Injectable, inject, signal } from '@angular/core';

export type EstadoCamara = 'inactiva' | 'solicitando' | 'activa' | 'denegada' | 'no_disponible' | 'ocupada';

/** Cómo conceder el permiso de cámara, según el navegador (texto accionable, sin jerga). */
export function instruccionesPermisoCamara(userAgent: string): string {
  if (/iPhone|iPad|iPod/i.test(userAgent)) {
    return 'En tu iPhone abre Ajustes › Safari › Cámara, elige «Permitir» y vuelve a esta página.';
  }
  if (/Firefox/i.test(userAgent)) {
    return 'Toca el ícono de la cámara tachada junto a la dirección, quita el bloqueo y vuelve a intentarlo.';
  }
  if (/Android/i.test(userAgent)) {
    return 'Toca el ícono junto a la dirección › Permisos › Cámara › Permitir, y vuelve a intentarlo.';
  }
  if (/Safari/i.test(userAgent) && !/Chrome|Edg/i.test(userAgent)) {
    return 'Abre Safari › Ajustes para este sitio web › Cámara › Permitir, y vuelve a intentarlo.';
  }
  return 'Haz clic en el ícono de la cámara en la barra de direcciones, elige «Permitir» y vuelve a intentarlo.';
}

/**
 * Cámara trasera en vivo con `getUserMedia`. No hay alternativa de archivo: sin cámara no hay
 * reporte. Se provee por componente y apaga las pistas al destruirse (salir de la ruta).
 */
@Injectable()
export class CamaraService {
  private readonly _estado = signal<EstadoCamara>('inactiva');
  readonly estado = this._estado.asReadonly();
  private flujo: MediaStream | null = null;

  constructor() {
    inject(DestroyRef).onDestroy(() => this.detener());
  }

  async iniciar(video: HTMLVideoElement): Promise<void> {
    if (!navigator.mediaDevices?.getUserMedia) {
      this._estado.set('no_disponible');
      return;
    }
    this.detener();
    this._estado.set('solicitando');
    try {
      this.flujo = await navigator.mediaDevices.getUserMedia({
        video: { facingMode: { ideal: 'environment' }, width: { ideal: 1920 }, height: { ideal: 1080 } },
        audio: false,
      });
      video.srcObject = this.flujo;
      video.muted = true;
      await video.play().catch(() => undefined);
      this._estado.set('activa');
    } catch (e) {
      const nombre = (e as { name?: string }).name ?? '';
      if (nombre === 'NotAllowedError' || nombre === 'SecurityError') this._estado.set('denegada');
      else if (nombre === 'NotReadableError' || nombre === 'AbortError') this._estado.set('ocupada');
      else this._estado.set('no_disponible');
    }
  }

  detener(): void {
    for (const pista of this.flujo?.getTracks() ?? []) pista.stop();
    this.flujo = null;
    if (this._estado() === 'activa' || this._estado() === 'solicitando') this._estado.set('inactiva');
  }
}

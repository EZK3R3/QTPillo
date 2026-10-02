import { DestroyRef, Injectable, inject, signal } from '@angular/core';

import { PUERTO_MEDICION } from '../../../compartido/medicion/puerto-medicion';
import type { AjustesPista } from './metadatos-captura';

export type EstadoCamara = 'inactiva' | 'solicitando' | 'activa' | 'denegada' | 'no_disponible' | 'ocupada' | 'interrumpida';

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
  /** Pista de video vigilada: `mute`/`unmute`/`ended` reflejan la interrupción real de la cámara. */
  private pista: MediaStreamTrack | null = null;
  /** Medición anónima del embudo: permiso de cámara concedido o denegado (solo con permiso de medición). */
  private readonly medicion = inject(PUERTO_MEDICION);

  constructor() {
    inject(DestroyRef).onDestroy(() => this.detener());
  }

  /** La pista se silenció (el sistema o otra app tomó la cámara): no hay imagen aunque el visor siga vivo. */
  private readonly alSilenciarPista = (): void => {
    if (this._estado() === 'activa') this._estado.set('interrumpida');
  };

  /** La pista volvió: la cámara se recupera sin re-adquirirla. */
  private readonly alReanudarPista = (): void => {
    if (this._estado() === 'interrumpida') this._estado.set('activa');
  };

  /** La pista terminó (la cámara dejó de existir): estado recuperable, no `'activa'` con un visor negro. */
  private readonly alTerminarPista = (): void => {
    if (this._estado() !== 'inactiva') this._estado.set('interrumpida');
  };

  async iniciar(video: HTMLVideoElement): Promise<void> {
    if (!navigator.mediaDevices?.getUserMedia) {
      this._estado.set('no_disponible');
      return;
    }
    this.detener();
    this._estado.set('solicitando');
    let flujo: MediaStream;
    try {
      flujo = await navigator.mediaDevices.getUserMedia({
        video: { facingMode: { ideal: 'environment' }, width: { ideal: 1920 }, height: { ideal: 1080 } },
        audio: false,
      });
    } catch (e) {
      const nombre = (e as { name?: string }).name ?? '';
      if (nombre === 'NotAllowedError' || nombre === 'SecurityError') {
        this._estado.set('denegada');
        this.medicion.registrar({ tipo: 'captura', paso: 'camara_denegada' });
      } else if (nombre === 'NotReadableError' || nombre === 'AbortError') this._estado.set('ocupada');
      else this._estado.set('no_disponible');
      return;
    }
    this.flujo = flujo;
    video.srcObject = flujo;
    video.muted = true;
    try {
      await video.play();
    } catch {
      // El navegador no pudo mostrar la imagen (`play()` rechazado): no hay cámara útil, pero se puede reintentar.
      this.soltarFlujo();
      this._estado.set('interrumpida');
      return;
    }
    const pista = flujo.getVideoTracks?.()[0] ?? null;
    if (pista?.readyState === 'ended') {
      this.soltarFlujo();
      this._estado.set('interrumpida');
      return;
    }
    if (pista && typeof pista.addEventListener === 'function') this.vigilarPista(pista);
    this._estado.set('activa');
    this.medicion.registrar({ tipo: 'captura', paso: 'camara_concedida' });
  }

  /** Suscribe los eventos de la pista de video y limpia cualquier suscripción anterior. */
  private vigilarPista(pista: MediaStreamTrack): void {
    this.dejarDeVigilarPista();
    this.pista = pista;
    pista.addEventListener('mute', this.alSilenciarPista);
    pista.addEventListener('unmute', this.alReanudarPista);
    pista.addEventListener('ended', this.alTerminarPista);
  }

  private dejarDeVigilarPista(): void {
    const pista = this.pista;
    if (!pista) return;
    pista.removeEventListener('mute', this.alSilenciarPista);
    pista.removeEventListener('unmute', this.alReanudarPista);
    pista.removeEventListener('ended', this.alTerminarPista);
    this.pista = null;
  }

  /** Apaga el flujo actual y sus listeners (nunca deja una pista vigilada colgada). */
  private soltarFlujo(): void {
    this.dejarDeVigilarPista();
    for (const pista of this.flujo?.getTracks() ?? []) pista.stop();
    this.flujo = null;
  }

  /**
   * Ajustes efectivos de la pista de video (`MediaStreamTrack.getSettings()`) en este instante, para
   * `metadatos_captura.v1.camara`: ancho, alto, fps, facing_mode y, si el navegador los expone (Image Capture), zoom y
   * torch. `null` sin pista activa.
   */
  ajustes(): AjustesPista | null {
    const pista = this.flujo?.getVideoTracks?.()[0];
    if (!pista || typeof pista.getSettings !== 'function') return null;
    const s = pista.getSettings() as MediaTrackSettings & { zoom?: number; torch?: boolean };
    return {
      ...(s.width !== undefined && { width: s.width }),
      ...(s.height !== undefined && { height: s.height }),
      ...(s.frameRate !== undefined && { frameRate: s.frameRate }),
      ...(s.facingMode !== undefined && { facingMode: s.facingMode }),
      ...(typeof s.zoom === 'number' && { zoom: s.zoom }),
      ...(typeof s.torch === 'boolean' && { torch: s.torch }),
    };
  }

  detener(): void {
    this.soltarFlujo();
    const estado = this._estado();
    if (estado === 'activa' || estado === 'solicitando' || estado === 'interrumpida') this._estado.set('inactiva');
  }
}

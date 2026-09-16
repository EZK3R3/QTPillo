import { Injectable } from '@angular/core';

import { esExpedienteValido, normalizarExpediente } from './verificacion.logica';

/** Subconjunto de la Barcode Detection API (no está en lib.dom de TypeScript). */
interface CodigoDetectado {
  readonly rawValue: string;
}
interface DetectorCodigos {
  detect(fuente: HTMLVideoElement): Promise<readonly CodigoDetectado[]>;
}
interface ConstructorDetector {
  new (opciones: { formats: string[] }): DetectorCodigos;
  getSupportedFormats(): Promise<string[]>;
}

const INTERVALO_MS = 250;

function detector(): ConstructorDetector | undefined {
  return (globalThis as { BarcodeDetector?: ConstructorDetector }).BarcodeDetector;
}

/** Detiene todas las pistas de un stream (la luz de la cámara se apaga). */
export function detenerPistas(stream: MediaStream | null | undefined): void {
  for (const pista of stream?.getTracks() ?? []) pista.stop();
}

function esperar(ms: number, senal: AbortSignal): Promise<void> {
  return new Promise((resolver) => {
    const t = setTimeout(resolver, ms);
    senal.addEventListener('abort', () => {
      clearTimeout(t);
      resolver();
    }, { once: true });
  });
}

/**
 * Lector QR opcional de `/verificar`. Solo existe si el navegador trae `BarcodeDetector` con `qr_code`
 * y `getUserMedia`; nunca hay selector de archivos. Del QR solo se extrae un número de expediente
 * válido: el enlace leído no se sigue.
 */
@Injectable({ providedIn: 'root' })
export class QrService {
  async soportado(): Promise<boolean> {
    const Detector = detector();
    if (!Detector || typeof navigator === 'undefined' || typeof navigator.mediaDevices?.getUserMedia !== 'function') return false;
    try {
      return (await Detector.getSupportedFormats()).includes('qr_code');
    } catch {
      return false;
    }
  }

  /**
   * Abre la cámara trasera en `video` y busca un QR con un número de expediente válido. Resuelve con
   * el número o con `null` si se aborta. Siempre detiene las pistas al terminar.
   */
  async leerExpediente(video: HTMLVideoElement, senal: AbortSignal): Promise<string | null> {
    const Detector = detector();
    if (!Detector) return null;
    const stream = await navigator.mediaDevices.getUserMedia({ video: { facingMode: 'environment' }, audio: false });
    try {
      if (senal.aborted) return null;
      video.muted = true;
      video.setAttribute('playsinline', '');
      video.srcObject = stream;
      await video.play();
      const lector = new Detector({ formats: ['qr_code'] });
      while (!senal.aborted) {
        const codigos = await lector.detect(video).catch(() => [] as readonly CodigoDetectado[]);
        for (const codigo of codigos) {
          const numero = normalizarExpediente(codigo.rawValue);
          if (esExpedienteValido(numero)) return numero;
        }
        await esperar(INTERVALO_MS, senal);
      }
      return null;
    } finally {
      detenerPistas(stream);
      video.srcObject = null;
    }
  }
}

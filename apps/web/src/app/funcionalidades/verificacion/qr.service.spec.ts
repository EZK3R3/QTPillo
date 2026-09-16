import { TestBed } from '@angular/core/testing';
import { vi } from 'vitest';

import { QrService, detenerPistas } from './qr.service';

interface GlobalConDetector {
  BarcodeDetector?: unknown;
}

function instalarDetector(formatos: string[], lecturas: string[][]) {
  let llamada = 0;
  class DetectorFalso {
    static getSupportedFormats = vi.fn(async () => formatos);
    detect = vi.fn(async () => (lecturas[Math.min(llamada++, lecturas.length - 1)] ?? []).map((rawValue) => ({ rawValue })));
  }
  (globalThis as GlobalConDetector).BarcodeDetector = DetectorFalso;
}

function instalarCamara() {
  const pista = { stop: vi.fn() };
  const stream = { getTracks: () => [pista] } as unknown as MediaStream;
  const getUserMedia = vi.fn(async () => stream);
  Object.defineProperty(navigator, 'mediaDevices', { value: { getUserMedia }, configurable: true });
  return { pista, getUserMedia };
}

function video(): HTMLVideoElement {
  const v = document.createElement('video');
  v.play = vi.fn(async () => undefined);
  return v;
}

describe('QrService', () => {
  afterEach(() => {
    delete (globalThis as GlobalConDetector).BarcodeDetector;
    Object.defineProperty(navigator, 'mediaDevices', { value: undefined, configurable: true });
  });

  it('no está soportado sin BarcodeDetector, sin qr_code o sin getUserMedia', async () => {
    const qr = TestBed.inject(QrService);
    expect(await qr.soportado()).toBe(false);
    instalarDetector(['ean_13'], []);
    instalarCamara();
    expect(await qr.soportado()).toBe(false);
    instalarDetector(['qr_code'], []);
    Object.defineProperty(navigator, 'mediaDevices', { value: undefined, configurable: true });
    expect(await qr.soportado()).toBe(false);
  });

  it('está soportado con qr_code y cámara', async () => {
    instalarDetector(['qr_code', 'ean_13'], []);
    instalarCamara();
    expect(await TestBed.inject(QrService).soportado()).toBe(true);
  });

  it('ignora QR ajenos, extrae el número de la URL leída y detiene las pistas', async () => {
    instalarDetector(['qr_code'], [['https://ejemplo.invalid/otra-cosa'], ['https://qtpillo.quipux.com/verificar/QTP-2026-000342']]);
    const { pista, getUserMedia } = instalarCamara();
    const v = video();
    const numero = await TestBed.inject(QrService).leerExpediente(v, new AbortController().signal);
    expect(numero).toBe('QTP-2026-000342');
    expect(getUserMedia).toHaveBeenCalledWith({ video: { facingMode: 'environment' }, audio: false });
    expect(pista.stop).toHaveBeenCalled();
    expect(v.srcObject).toBeNull();
  });

  it('al cerrar (abort) resuelve null y apaga la cámara', async () => {
    instalarDetector(['qr_code'], [[]]);
    const { pista } = instalarCamara();
    const control = new AbortController();
    const lectura = TestBed.inject(QrService).leerExpediente(video(), control.signal);
    setTimeout(() => control.abort(), 20);
    expect(await lectura).toBeNull();
    expect(pista.stop).toHaveBeenCalled();
  });

  it('detenerPistas tolera un stream nulo', () => {
    expect(() => detenerPistas(null)).not.toThrow();
  });
});

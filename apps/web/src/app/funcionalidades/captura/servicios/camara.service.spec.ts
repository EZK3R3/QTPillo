import { TestBed } from '@angular/core/testing';
import { vi } from 'vitest';

import { PUERTO_MEDICION, type EventoPantalla } from '../../../compartido/medicion/puerto-medicion';
import { CamaraService, instruccionesPermisoCamara } from './camara.service';

/** E5 — visor en vivo: getUserMedia con la cámara trasera, sin alternativa de archivo, y mensaje accionable sin cámara. */

type PedirCamara = (restricciones: MediaStreamConstraints) => Promise<MediaStream>;

const descriptorOriginal = Object.getOwnPropertyDescriptor(navigator, 'mediaDevices');

function instalarCamara(pedir: PedirCamara | null) {
  const getUserMedia = pedir ? vi.fn(pedir) : null;
  Object.defineProperty(navigator, 'mediaDevices', { configurable: true, value: getUserMedia ? { getUserMedia } : undefined });
  return getUserMedia;
}

function flujoFalso() {
  const pistas = [{ stop: vi.fn() }, { stop: vi.fn() }];
  return { pistas, flujo: { getTracks: () => pistas } as unknown as MediaStream };
}

function visor(): HTMLVideoElement {
  const video = document.createElement('video');
  Object.defineProperty(video, 'play', { configurable: true, value: vi.fn(async () => undefined) });
  return video;
}

function crear(): CamaraService {
  TestBed.configureTestingModule({ providers: [CamaraService] });
  return TestBed.inject(CamaraService);
}

describe('CamaraService', () => {
  afterEach(() => {
    if (descriptorOriginal) Object.defineProperty(navigator, 'mediaDevices', descriptorOriginal);
    else delete (navigator as unknown as Record<string, unknown>)['mediaDevices'];
  });

  it('pide la cámara trasera (facingMode environment) sin audio y la conecta al visor', async () => {
    const { flujo } = flujoFalso();
    const getUserMedia = instalarCamara(async () => flujo);
    const camara = crear();
    const video = visor();

    await camara.iniciar(video);

    expect(getUserMedia).toHaveBeenCalledTimes(1);
    expect(getUserMedia).toHaveBeenCalledWith(
      expect.objectContaining({ audio: false, video: expect.objectContaining({ facingMode: { ideal: 'environment' } }) }),
    );
    expect(camara.estado()).toBe('activa');
    expect(video.srcObject).toBe(flujo);
    expect(video.muted).toBe(true);
  });

  it('sin API de cámara queda «no disponible» sin pedir nada', async () => {
    instalarCamara(null);
    const camara = crear();
    await camara.iniciar(visor());
    expect(camara.estado()).toBe('no_disponible');
  });

  it.each([
    ['NotAllowedError', 'denegada'],
    ['SecurityError', 'denegada'],
    ['NotReadableError', 'ocupada'],
    ['AbortError', 'ocupada'],
    ['NotFoundError', 'no_disponible'],
    ['OverconstrainedError', 'no_disponible'],
  ])('%s se presenta como «%s»', async (nombre, estado) => {
    instalarCamara(async () => {
      throw Object.assign(new Error('sintético'), { name: nombre });
    });
    const camara = crear();
    await camara.iniciar(visor());
    expect(camara.estado()).toBe(estado);
  });

  it('detener apaga todas las pistas; al salir de la ruta (destruir) también', async () => {
    const primero = flujoFalso();
    instalarCamara(async () => primero.flujo);
    const camara = crear();
    await camara.iniciar(visor());
    camara.detener();
    expect(primero.pistas.every((p) => p.stop.mock.calls.length === 1)).toBe(true);
    expect(camara.estado()).toBe('inactiva');

    const segundo = flujoFalso();
    instalarCamara(async () => segundo.flujo);
    await camara.iniciar(visor());
    TestBed.resetTestingModule();
    expect(segundo.pistas.every((p) => p.stop.mock.calls.length === 1)).toBe(true);
  });

  it('con la medición permitida registra el permiso concedido o denegado; otros fallos no son un paso del embudo', async () => {
    const eventos: EventoPantalla[] = [];
    const conMedicion = (): CamaraService => {
      TestBed.resetTestingModule();
      TestBed.configureTestingModule({ providers: [CamaraService, { provide: PUERTO_MEDICION, useValue: { registrar: (e: EventoPantalla) => eventos.push(e) } }] });
      return TestBed.inject(CamaraService);
    };
    instalarCamara(async () => flujoFalso().flujo);
    await conMedicion().iniciar(visor());
    for (const nombre of ['NotAllowedError', 'NotReadableError']) {
      instalarCamara(async () => {
        throw Object.assign(new Error('sintético'), { name: nombre });
      });
      await conMedicion().iniciar(visor());
    }
    expect(eventos).toEqual([
      { tipo: 'captura', paso: 'camara_concedida' },
      { tipo: 'captura', paso: 'camara_denegada' },
    ]);
  });

  it('el mensaje de permiso denegado dice cómo concederlo en cada navegador', () => {
    const agentes = {
      iphone: 'Mozilla/5.0 (iPhone; CPU iPhone OS 17_0 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/17.0 Mobile/15E148 Safari/604.1',
      firefox: 'Mozilla/5.0 (Android 14; Mobile; rv:128.0) Gecko/128.0 Firefox/128.0',
      android: 'Mozilla/5.0 (Linux; Android 14; Pixel 7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/126.0 Mobile Safari/537.36',
      safari: 'Mozilla/5.0 (Macintosh; Intel Mac OS X 14_0) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/17.0 Safari/605.1.15',
      chrome: 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/126.0 Safari/537.36',
    };
    const mensajes = Object.values(agentes).map(instruccionesPermisoCamara);
    expect(new Set(mensajes).size).toBe(mensajes.length);
    for (const mensaje of mensajes) {
      expect(mensaje).toMatch(/Permitir|quita el bloqueo/);
      expect(mensaje).not.toMatch(/galería|archivo/i);
    }
    expect(instruccionesPermisoCamara(agentes.iphone)).toContain('Ajustes');
  });
});

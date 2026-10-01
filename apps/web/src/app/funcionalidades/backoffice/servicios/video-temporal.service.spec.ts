import { TestBed } from '@angular/core/testing';
import { vi } from 'vitest';

import { ApiCustodiaCliente } from '../../../compartido/clientes/api-custodia.cliente';
import { ErrorApi } from '../../../compartido/clientes/api-custodia.logica';
import {
  INTERVALO_POLL_MS,
  VideoTemporalService,
  esSecuenciaClip,
  rutaSecuencia,
  rutaVideoTemporal,
} from './video-temporal.service';

/**
 * T5 — `VideoTemporalService`: lee la secuencia, pide/espera/abre el video temporal como `blob:` revocado, y traduce
 * los fallos. `ApiCustodiaCliente` y `fetch` simulados; nada se persiste.
 */

const REPORTE = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa';
const SOLICITUD = 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb';
const FOTO = 'cccccccc-cccc-4ccc-8ccc-cccccccccccc';
const URL_FIRMADA = 'https://storage.example.test/videos/temporal.mp4?token=firma';
const AHORA = Date.parse('2026-09-15T10:00:00Z');

const secuencia = {
  reporte_id: REPORTE,
  estado_clip: 'procesado',
  mensaje: null,
  fotogramas: [
    { id: FOTO, tipo: 'clave', indice: 0, origen: 'clave', t_ms: 1000, ancho_px: 640, alto_px: 480, url_firmada: 'https://x/f0.jpg' },
  ],
};

function urlVideo(parcial: Record<string, unknown> = {}) {
  return { url: URL_FIRMADA, ttl_segundos: 300, expira_en: new Date(AHORA + 60_000).toISOString(), ...parcial };
}

function respuestaBinaria(status = 200): Response {
  return { ok: status >= 200 && status < 300, status, blob: async () => new Blob(['mp4'], { type: 'video/mp4' }) } as unknown as Response;
}

function montar(
  get: (ruta: string, esForma?: unknown) => Promise<unknown>,
  post: (ruta: string, cuerpo?: unknown, esForma?: unknown) => Promise<unknown> = async () => ({ solicitud_id: SOLICITUD, estado: 'pendiente' }),
  configurado = true,
) {
  const api = { configurado, get: vi.fn(get), post: vi.fn(post) };
  TestBed.configureTestingModule({ providers: [{ provide: ApiCustodiaCliente, useValue: api }] });
  return { servicio: TestBed.inject(VideoTemporalService), api };
}

describe('VideoTemporalService', () => {
  const crear = vi.fn(() => 'blob:video-sintetico');
  const revocar = vi.fn();
  const originales = { crear: URL.createObjectURL, revocar: URL.revokeObjectURL };

  beforeEach(() => {
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout', 'Date'] });
    vi.setSystemTime(AHORA);
    crear.mockClear();
    revocar.mockClear();
    Object.defineProperty(URL, 'createObjectURL', { configurable: true, writable: true, value: crear });
    Object.defineProperty(URL, 'revokeObjectURL', { configurable: true, writable: true, value: revocar });
  });

  afterEach(() => {
    vi.useRealTimers();
    vi.unstubAllGlobals();
    Object.defineProperty(URL, 'createObjectURL', { configurable: true, writable: true, value: originales.crear });
    Object.defineProperty(URL, 'revokeObjectURL', { configurable: true, writable: true, value: originales.revocar });
  });

  it('lee la secuencia validando la forma del contrato', async () => {
    const { servicio, api } = montar(async () => secuencia);
    const salida = await servicio.secuencia(REPORTE);
    expect(salida.fotogramas).toHaveLength(1);
    expect(api.get.mock.calls[0][0]).toBe(rutaSecuencia(REPORTE));
    expect(api.get.mock.calls[0][1]).toBe(esSecuenciaClip);
  });

  it('solicita el video y espera el estado por polling hasta listo', async () => {
    let llamadas = 0;
    const { servicio } = montar(async () => {
      llamadas += 1;
      return { solicitud_id: SOLICITUD, estado: llamadas >= 2 ? 'listo' : 'generando', expira_en: null };
    });
    const promesa = servicio.esperarListo(REPORTE, SOLICITUD);
    await vi.advanceTimersByTimeAsync(INTERVALO_POLL_MS + 1);
    const estado = await promesa;
    expect(estado.estado).toBe('listo');
    expect(llamadas).toBeGreaterThanOrEqual(2);
  });

  it('abre el video como blob y lo revoca en min(ttl, expira_en − ahora)', async () => {
    const fetchEspia = vi.fn(async () => respuestaBinaria());
    vi.stubGlobal('fetch', fetchEspia);
    const { servicio } = montar(async () => urlVideo());
    const alRevocar = vi.fn();
    const abierto = await servicio.abrirVideo(REPORTE, SOLICITUD, alRevocar);
    expect(fetchEspia).toHaveBeenCalledWith(URL_FIRMADA, expect.objectContaining({ credentials: 'omit' }));
    expect(abierto).toMatchObject({ solicitudId: SOLICITUD, objectUrl: 'blob:video-sintetico', revocarEn: 60_000 });

    vi.advanceTimersByTime(60_000);
    expect(revocar).toHaveBeenCalledWith('blob:video-sintetico');
    expect(alRevocar).toHaveBeenCalledTimes(1);
    abierto.cerrar();
    expect(revocar).toHaveBeenCalledTimes(1);
  });

  it('una URL ya vencida no se descarga', async () => {
    const fetchEspia = vi.fn(async () => respuestaBinaria());
    vi.stubGlobal('fetch', fetchEspia);
    const { servicio } = montar(async () => urlVideo({ expira_en: new Date(AHORA - 1000).toISOString() }));
    await expect(servicio.abrirVideo(REPORTE, SOLICITUD)).rejects.toBeInstanceOf(ErrorApi);
    expect(fetchEspia).not.toHaveBeenCalled();
  });

  it('una ruta con reporte no-uuid no llega a la API', () => {
    expect(() => rutaSecuencia('no-uuid')).toThrow(ErrorApi);
    expect(() => rutaVideoTemporal('no-uuid')).toThrow(ErrorApi);
  });
});

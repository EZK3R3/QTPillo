import { TestBed } from '@angular/core/testing';
import type { UrlEvidenciaV1 } from '@contratos/generated/ts/url_evidencia.v1';
import { vi } from 'vitest';

import { ApiCustodiaCliente } from '../../../compartido/clientes/api-custodia.cliente';
import { ErrorApi, esUrlEvidenciaV1, traducirErrorApi } from '../../../compartido/clientes/api-custodia.logica';
import { EvidenciaOriginalService } from './evidencia-original.service';

/**
 * E10.1 — original con motivo: `GET /v1/evidencias/{id}/url?motivo=` con la respuesta `url_evidencia.v1`, fallo
 * cerrado si `original !== true` o la evidencia no coincide, `fetch(url)` → `blob:` revocado en
 * `min(ttl_segundos, expira_en − ahora)` o al cerrar; 403/404/422 llegan como `API-ACCESO`, `API-SIN-EVIDENCIA`
 * y `API-MOTIVO`. `ApiCustodiaCliente` y `fetch` simulados; nada se guarda.
 */

const EVIDENCIA = '11111111-1111-4111-8111-111111111111';
const OTRA = '22222222-2222-4222-8222-222222222222';
const AHORA = Date.parse('2026-09-15T10:00:00Z');
const URL_FIRMADA = 'https://storage.example.test/originales/sintetico.jpg?token=firma';

function urlEvidencia(parcial: Partial<UrlEvidenciaV1> = {}): UrlEvidenciaV1 {
  return { evidencia_id: EVIDENCIA, original: true, url: URL_FIRMADA, ttl_segundos: 60, expira_en: new Date(AHORA + 60_000).toISOString(), ...parcial };
}

const originales = { crear: URL.createObjectURL, revocar: URL.revokeObjectURL };

/** Respuesta mínima de `fetch(url)` con el binario: evita los flujos internos de undici bajo temporizadores falsos. */
function respuestaBinaria(status = 200): Response {
  return { ok: status >= 200 && status < 300, status, blob: async () => new Blob(['jpeg sintetico'], { type: 'image/jpeg' }) } as unknown as Response;
}

function montar(get: (ruta: string, esForma: (v: unknown) => boolean) => Promise<unknown>, configurado = true) {
  const api = { configurado, get: vi.fn(get) };
  const fetchEspia = vi.fn(async () => respuestaBinaria());
  vi.stubGlobal('fetch', fetchEspia);
  TestBed.configureTestingModule({ providers: [{ provide: ApiCustodiaCliente, useValue: api }] });
  return { servicio: TestBed.inject(EvidenciaOriginalService), api, fetchEspia };
}

async function fallo(promesa: Promise<unknown>): Promise<ErrorApi> {
  const e = await promesa.then(
    () => null,
    (error: unknown) => error,
  );
  expect(e).toBeInstanceOf(ErrorApi);
  return e as ErrorApi;
}

describe('EvidenciaOriginalService', () => {
  const crear = vi.fn(() => 'blob:original-sintetico');
  const revocar = vi.fn();

  beforeEach(() => {
    // Solo se falsean el reloj y setTimeout: las promesas y los flujos de fetch siguen reales.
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

  it('pide la URL con el motivo, exige la forma del contrato, descarga el binario y programa la revocación', async () => {
    const { servicio, api, fetchEspia } = montar(async () => urlEvidencia());
    expect(servicio.disponible).toBe(true);
    const alRevocar = vi.fn();

    const abierto = await servicio.abrirOriginal(EVIDENCIA, 'peritaje_judicial', alRevocar);

    expect(api.get).toHaveBeenCalledTimes(1);
    const [ruta, esForma] = api.get.mock.calls[0] as [string, (v: unknown) => boolean];
    expect(ruta).toBe(`/v1/evidencias/${EVIDENCIA}/url?motivo=peritaje_judicial`);
    expect(esForma).toBe(esUrlEvidenciaV1);
    expect(fetchEspia).toHaveBeenCalledWith(URL_FIRMADA, expect.objectContaining({ credentials: 'omit' }));
    expect(abierto).toMatchObject({ evidenciaId: EVIDENCIA, motivo: 'peritaje_judicial', objectUrl: 'blob:original-sintetico', revocarEn: 60_000 });
    expect(crear).toHaveBeenCalledTimes(1);
    expect(revocar).not.toHaveBeenCalled();

    vi.advanceTimersByTime(59_999);
    expect(revocar).not.toHaveBeenCalled();
    vi.advanceTimersByTime(1);
    expect(revocar).toHaveBeenCalledWith('blob:original-sintetico');
    expect(alRevocar).toHaveBeenCalledTimes(1);

    abierto.cerrar();
    expect(revocar).toHaveBeenCalledTimes(1);
  });

  it('revoca en expira_en − ahora cuando es menor que el ttl, y cerrar() revoca ya, cancela el temporizador y es idempotente', async () => {
    const { servicio } = montar(async () => urlEvidencia({ ttl_segundos: 300, expira_en: new Date(AHORA + 20_000).toISOString() }));
    const alRevocar = vi.fn();
    const abierto = await servicio.abrirOriginal(EVIDENCIA, 'auditoria_custodia', alRevocar);
    expect(abierto.revocarEn).toBe(20_000);

    abierto.cerrar();
    abierto.cerrar();
    expect(revocar).toHaveBeenCalledTimes(1);
    vi.advanceTimersByTime(60_000);
    expect(revocar).toHaveBeenCalledTimes(1);
    expect(alRevocar).not.toHaveBeenCalled();
  });

  it('fallo cerrado API-FORMA: original === false o evidencia distinta no descargan nada', async () => {
    const otra = montar(async () => urlEvidencia({ original: false }));
    let e = await fallo(otra.servicio.abrirOriginal(EVIDENCIA, 'peritaje_judicial'));
    expect(e.code).toBe('respuesta_invalida');
    expect(traducirErrorApi(e).codigo).toBe('API-FORMA');
    expect(otra.fetchEspia).not.toHaveBeenCalled();

    TestBed.resetTestingModule();
    const ajena = montar(async () => urlEvidencia({ evidencia_id: OTRA }));
    e = await fallo(ajena.servicio.abrirOriginal(EVIDENCIA, 'peritaje_judicial'));
    expect(traducirErrorApi(e).codigo).toBe('API-FORMA');
    expect(ajena.fetchEspia).not.toHaveBeenCalled();
    expect(crear).not.toHaveBeenCalled();
  });

  it.each([
    ['acceso_denegado', 403, 'API-ACCESO'],
    ['evidencia_no_encontrada', 404, 'API-SIN-EVIDENCIA'],
    ['motivo_invalido', 422, 'API-MOTIVO'],
    ['token_invalido', 401, 'API-SESION'],
    ['storage_no_disponible', 502, 'API-SERVIDOR'],
  ])('%s (%i) de la API → %s sin descargar', async (code, status, esperado) => {
    const { servicio, fetchEspia } = montar(async () => {
      throw new ErrorApi(code, status);
    });
    const e = await fallo(servicio.abrirOriginal(EVIDENCIA, 'investigacion_fraude'));
    expect(traducirErrorApi(e).codigo).toBe(esperado);
    expect(fetchEspia).not.toHaveBeenCalled();
  });

  it('un motivo fuera del contrato no llega a la API (API-MOTIVO) y una URL ya vencida no se descarga', async () => {
    const { servicio, api } = montar(async () => urlEvidencia());
    const e = await fallo(servicio.abrirOriginal(EVIDENCIA, 'consulta' as never));
    expect(traducirErrorApi(e).codigo).toBe('API-MOTIVO');
    expect(api.get).not.toHaveBeenCalled();

    TestBed.resetTestingModule();
    const vencida = montar(async () => urlEvidencia({ expira_en: new Date(AHORA - 1_000).toISOString() }));
    expect((await fallo(vencida.servicio.abrirOriginal(EVIDENCIA, 'peritaje_judicial'))).code).toBe('descarga_fallida');
    expect(vencida.fetchEspia).not.toHaveBeenCalled();
  });

  it('si la URL temporal no entrega el binario o la red falla, no hay blob', async () => {
    const { servicio, fetchEspia } = montar(async () => urlEvidencia());
    fetchEspia.mockResolvedValueOnce(respuestaBinaria(403));
    expect((await fallo(servicio.abrirOriginal(EVIDENCIA, 'peritaje_judicial'))).code).toBe('descarga_fallida');
    fetchEspia.mockRejectedValueOnce(new TypeError('Failed to fetch'));
    expect((await fallo(servicio.abrirOriginal(EVIDENCIA, 'peritaje_judicial'))).code).toBe('red');
    expect(crear).not.toHaveBeenCalled();
  });

  it('sin PUBLIC_API_URL el servicio no está disponible', () => {
    const { servicio } = montar(async () => urlEvidencia(), false);
    expect(servicio.disponible).toBe(false);
  });
});

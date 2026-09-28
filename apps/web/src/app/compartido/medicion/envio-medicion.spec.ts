import loteValido from '@contratos/examples/eventos_uso.v1.valido.json';
import type { EventosUsoV1 } from '@contratos/generated/ts/eventos_uso.v1';
import { vi } from 'vitest';

import { crearEnvioMedicion, type PedirMedicion } from './envio-medicion';

const LOTE = loteValido.value as EventosUsoV1;
const URL_PROYECTO = 'https://sintetico.supabase.co';
const PUBLICABLE = 'sb_publishable_sintetica123';
const JWT_ANON = 'eyJhbGciOiJIUzI1NiJ9.eyJyb2xlIjoiYW5vbiJ9.firma_sintetica-1';
/** Token de sesión de una persona (sintético): nunca debe aparecer en una petición de medición. */
const JWT_PERSONA = 'eyJhbGciOiJIUzI1NiJ9.eyJzdWIiOiJwZXJzb25hIiwicm9sZSI6ImF1dGhlbnRpY2F0ZWQifQ.otra_firma';

describe('crearEnvioMedicion', () => {
  it('POST keepalive a rpc/registrar_eventos_uso con { p_lote }, sin credenciales ni Referer; la publishable solo en apikey', () => {
    const pedir = vi.fn<PedirMedicion>(async () => undefined);
    const enviar = crearEnvioMedicion({ supabaseUrl: `${URL_PROYECTO}/`, clave: PUBLICABLE, pedir });
    enviar?.(LOTE);
    expect(pedir).toHaveBeenCalledTimes(1);
    const [url, init] = pedir.mock.calls[0] as [string, RequestInit];
    expect(url).toBe(`${URL_PROYECTO}/rest/v1/rpc/registrar_eventos_uso`);
    expect(init).toMatchObject({ method: 'POST', keepalive: true, credentials: 'omit', referrerPolicy: 'no-referrer' });
    expect(init.headers).toEqual({ apikey: PUBLICABLE, 'Content-Type': 'application/json' });
    expect(JSON.parse(String(init.body))).toEqual({ p_lote: LOTE });
  });

  it('con la clave anon heredada (JWT) añade Authorization con esa misma clave y nunca el JWT de la persona', () => {
    const pedir = vi.fn<PedirMedicion>(async () => undefined);
    crearEnvioMedicion({ supabaseUrl: URL_PROYECTO, clave: JWT_ANON, pedir })?.(LOTE);
    const init = pedir.mock.calls[0]?.[1] as RequestInit;
    expect(init.headers).toEqual({ apikey: JWT_ANON, Authorization: `Bearer ${JWT_ANON}`, 'Content-Type': 'application/json' });
    expect(JSON.stringify(init)).not.toContain(JWT_PERSONA);
  });

  it('un lote que no cumple eventos_uso.v1 no sale', () => {
    const pedir = vi.fn<PedirMedicion>(async () => undefined);
    const enviar = crearEnvioMedicion({ supabaseUrl: URL_PROYECTO, clave: PUBLICABLE, pedir });
    enviar?.({ ...LOTE, eventos: [] });
    enviar?.({ ...LOTE, visita_id: 'no-es-un-uuid' });
    expect(pedir).not.toHaveBeenCalled();
  });

  it('descarta en silencio el rechazo de la red y el error síncrono de fetch', async () => {
    const rechaza = vi.fn<PedirMedicion>(() => Promise.reject(new TypeError('Failed to fetch')));
    expect(() => crearEnvioMedicion({ supabaseUrl: URL_PROYECTO, clave: PUBLICABLE, pedir: rechaza })?.(LOTE)).not.toThrow();
    const lanza = vi.fn<PedirMedicion>(() => {
      throw new TypeError('keepalive demasiado grande');
    });
    expect(() => crearEnvioMedicion({ supabaseUrl: URL_PROYECTO, clave: PUBLICABLE, pedir: lanza })?.(LOTE)).not.toThrow();
    await Promise.resolve();
    expect(rechaza).toHaveBeenCalledTimes(1);
    expect(lanza).toHaveBeenCalledTimes(1);
  });

  it('sin URL, sin clave o sin fetch no hay envío', () => {
    const pedir = vi.fn<PedirMedicion>(async () => undefined);
    expect(crearEnvioMedicion({ supabaseUrl: '', clave: PUBLICABLE, pedir })).toBeNull();
    expect(crearEnvioMedicion({ supabaseUrl: URL_PROYECTO, clave: '', pedir })).toBeNull();
    expect(crearEnvioMedicion({ supabaseUrl: URL_PROYECTO, clave: PUBLICABLE, pedir: null })).toBeNull();
  });

  it('por defecto usa el fetch del navegador en el momento del envío', () => {
    const pedir = vi.spyOn(globalThis, 'fetch').mockResolvedValue(new Response(null, { status: 204 }));
    try {
      crearEnvioMedicion({ supabaseUrl: URL_PROYECTO, clave: PUBLICABLE })?.(LOTE);
      expect(pedir).toHaveBeenCalledWith(`${URL_PROYECTO}/rest/v1/rpc/registrar_eventos_uso`, expect.objectContaining({ keepalive: true }));
    } finally {
      pedir.mockRestore();
    }
  });
});

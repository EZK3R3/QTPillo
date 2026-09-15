import { TestBed } from '@angular/core/testing';
import type { IngestaReporteV1 } from '@contratos/generated/ts/ingesta_reporte.v1';
import { vi } from 'vitest';

import fixtureValido from '@contratos/examples/ingesta_reporte.v1.valido.json';
import { SupabaseService } from '../../../compartido/clientes/supabase.service';
import { IngestaApiAdapter } from './ingesta-api.adapter';

/** E5 — PuertoIngesta por services/api: POST /v1/reportes con el payload intacto y el JWT; 409 confirma sin duplicar. */

const payload = fixtureValido.value as IngestaReporteV1;

function montar(opciones: { token?: string | null; filaVista?: { reporte_id: string; estado: string } | null } = {}) {
  const maybeSingle = vi.fn(async () => ({ data: opciones.filaVista ?? null, error: null }));
  const eq = vi.fn(() => ({ maybeSingle }));
  const select = vi.fn(() => ({ eq }));
  const from = vi.fn(() => ({ select }));
  const token = opciones.token === undefined ? 'jwt-sintetico-de-prueba' : opciones.token;
  const auth = { getSession: vi.fn(async () => ({ data: { session: token ? { access_token: token } : null } })) };
  TestBed.configureTestingModule({
    providers: [IngestaApiAdapter, { provide: SupabaseService, useValue: { configurado: true, cliente: { auth, from } } }],
  });
  return { adaptador: TestBed.inject(IngestaApiAdapter), from, eq };
}

function respuesta(status: number, cuerpo?: unknown, tipo = 'application/json'): Response {
  return new Response(cuerpo === undefined ? null : JSON.stringify(cuerpo), { status, headers: { 'content-type': tipo } });
}

function instalarFetch(implementacion: () => Promise<Response>) {
  const espia = vi.fn(implementacion);
  vi.stubGlobal('fetch', espia);
  return espia;
}

describe('IngestaApiAdapter', () => {
  afterEach(() => vi.unstubAllGlobals());

  it('envía el payload intacto a /v1/reportes con el JWT de la sesión y devuelve lo que fija la base', async () => {
    const fetch = instalarFetch(async () => respuesta(201, { reporte_id: payload.reporte_id, estado: 'recibido', recibido_en: '2026-09-14T13:42:09Z' }));
    const r = await montar().adaptador.ingerir(payload);
    expect(r).toEqual({ reporte_id: payload.reporte_id, estado: 'recibido', recibido_en: '2026-09-14T13:42:09Z', ya_recibido: false });

    const [url, init] = fetch.mock.calls[0] as unknown as [string, RequestInit];
    expect(url).toMatch(/\/v1\/reportes$/);
    expect(init.method).toBe('POST');
    expect(init.headers).toMatchObject({ Authorization: 'Bearer jwt-sintetico-de-prueba', 'Content-Type': 'application/json' });
    expect(JSON.parse(String(init.body))).toEqual(payload);
  });

  it('sin sesión no llama a la API', async () => {
    const fetch = instalarFetch(async () => respuesta(201, {}));
    await expect(montar({ token: null }).adaptador.ingerir(payload)).rejects.toMatchObject({ tipo: 'sesion', codigo: 'ING-SES-TOKEN' });
    expect(fetch).not.toHaveBeenCalled();
  });

  it('un fallo de red es reintentable', async () => {
    instalarFetch(async () => {
      throw new TypeError('Failed to fetch');
    });
    await expect(montar().adaptador.ingerir(payload)).rejects.toMatchObject({ tipo: 'red', reintentable: true });
  });

  it('409 (reporte_id repetido) se confirma en v_mis_reportes sin duplicar', async () => {
    instalarFetch(async () => respuesta(409, { code: 'reporte_existente' }));
    const f = montar({ filaVista: { reporte_id: payload.reporte_id, estado: 'en_analisis' } });
    expect(await f.adaptador.ingerir(payload)).toEqual({ reporte_id: payload.reporte_id, estado: 'en_analisis', recibido_en: null, ya_recibido: true });
    expect(f.from).toHaveBeenCalledWith('v_mis_reportes');
    expect(f.eq).toHaveBeenCalledWith('reporte_id', payload.reporte_id);
  });

  it.each([
    [422, { type: 'https://qtpillo.quipux.com/problemas/consentimiento-invalido' }, 'application/problem+json', 'consentimiento', false],
    [422, { code: 'evidencias_invalidas', detail: 'texto interno' }, 'application/problem+json', 'validacion', false],
    [422, 'no es json', 'text/plain', 'validacion', false],
    [401, undefined, 'application/json', 'sesion', true],
    [503, undefined, 'application/json', 'servidor', true],
  ])('HTTP %i (%o) → %s', async (status, cuerpo, tipo, esperado, reintentable) => {
    instalarFetch(async () => respuesta(status, cuerpo, tipo));
    const error = await montar().adaptador.ingerir(payload).catch((e: unknown) => e);
    expect(error).toMatchObject({ tipo: esperado, reintentable });
    expect(String((error as { mensajeHumano?: string }).mensajeHumano)).not.toContain('texto interno');
  });
});

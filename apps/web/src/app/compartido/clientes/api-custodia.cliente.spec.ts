import { TestBed } from '@angular/core/testing';
import type { UrlEvidenciaV1 } from '@contratos/generated/ts/url_evidencia.v1';
import { vi } from 'vitest';

import { API_CUSTODIA_URL, ApiCustodiaCliente } from './api-custodia.cliente';
import { ErrorApi, esUrlEvidenciaV1, rutaUrlEvidencia } from './api-custodia.logica';
import { SupabaseService } from './supabase.service';

/**
 * E10 — `ApiCustodiaCliente`: Bearer del JWT de la sesión Supabase (nunca la clave anon), sin credenciales,
 * `problem+json` → `ErrorApi`, fallo cerrado si un 2xx no cumple el tipo generado y `api_no_configurada`
 * sin `PUBLIC_API_URL`. `fetch` simulado; datos sintéticos.
 */

const EVIDENCIA = '11111111-1111-4111-8111-111111111111';
const BASE = 'https://api.example.test/';
const TOKEN = 'jwt.sintetico.de-prueba';

function urlEvidencia(): UrlEvidenciaV1 {
  return { evidencia_id: EVIDENCIA, original: true, url: 'https://storage.example.test/o?token=x', ttl_segundos: 60, expira_en: '2026-09-15T10:01:00Z' };
}

function respuesta(status: number, cuerpo: unknown, cabeceras: Record<string, string> = {}): Response {
  return new Response(cuerpo === undefined ? null : JSON.stringify(cuerpo), {
    status,
    headers: { 'content-type': status >= 400 ? 'application/problem+json' : 'application/json', ...cabeceras },
  });
}

function montar(opciones: { base?: string; token?: string | null; fetch?: (entrada: RequestInfo | URL, init?: RequestInit) => Promise<Response> } = {}) {
  const fetchEspia = vi.fn(opciones.fetch ?? (async () => respuesta(200, urlEvidencia())));
  vi.stubGlobal('fetch', fetchEspia);
  const getSession = vi.fn(async () => ({ data: { session: opciones.token === null ? null : { access_token: opciones.token ?? TOKEN } }, error: null }));
  TestBed.configureTestingModule({
    providers: [
      { provide: API_CUSTODIA_URL, useValue: opciones.base ?? BASE },
      { provide: SupabaseService, useValue: { configurado: true, cliente: { auth: { getSession } } } },
    ],
  });
  return { cliente: TestBed.inject(ApiCustodiaCliente), fetchEspia, getSession };
}

async function fallo(promesa: Promise<unknown>): Promise<ErrorApi> {
  const e = await promesa.then(
    () => null,
    (error: unknown) => error,
  );
  expect(e).toBeInstanceOf(ErrorApi);
  return e as ErrorApi;
}

describe('ApiCustodiaCliente', () => {
  afterEach(() => vi.unstubAllGlobals());

  it('sin PUBLIC_API_URL no está configurado y falla cerrado sin tocar la red', async () => {
    const { cliente, fetchEspia } = montar({ base: '   ' });
    expect(cliente.configurado).toBe(false);
    expect((await fallo(cliente.get(rutaUrlEvidencia(EVIDENCIA, 'peritaje_judicial'), esUrlEvidenciaV1))).code).toBe('api_no_configurada');
    expect(fetchEspia).not.toHaveBeenCalled();
  });

  it('GET: URL absoluta sin barras dobles, Bearer del JWT de la sesión, Accept con problem+json, sin credenciales', async () => {
    const { cliente, fetchEspia } = montar();
    expect(cliente.configurado).toBe(true);
    expect(cliente.baseUrl).toBe('https://api.example.test');

    const datos = await cliente.get(rutaUrlEvidencia(EVIDENCIA, 'auditoria_custodia'), esUrlEvidenciaV1);
    expect(datos).toEqual(urlEvidencia());

    expect(fetchEspia).toHaveBeenCalledTimes(1);
    const [url, init] = fetchEspia.mock.calls[0] as [string, RequestInit];
    expect(url).toBe(`https://api.example.test/v1/evidencias/${EVIDENCIA}/url?motivo=auditoria_custodia`);
    expect(init.method).toBe('GET');
    expect(init.credentials).toBe('omit');
    expect(init.body).toBeUndefined();
    const cabeceras = init.headers as Record<string, string>;
    expect(cabeceras['Authorization']).toBe(`Bearer ${TOKEN}`);
    expect(cabeceras['Accept']).toContain('application/problem+json');
    expect(cabeceras['Content-Type']).toBeUndefined();
    // Solo viaja el JWT de la sesión: ni la clave anon ni ninguna clave de servicio.
    expect(JSON.stringify(init)).not.toMatch(/anon|sin-configurar|role/);
  });

  it('POST: cuerpo JSON con Content-Type y acepta 201 (y 200) como éxito', async () => {
    const esEco = (v: unknown): v is { ok: true } => typeof v === 'object' && v !== null && (v as { ok?: unknown }).ok === true;
    const { cliente, fetchEspia } = montar({ fetch: async () => respuesta(201, { ok: true }) });
    expect(await cliente.post('/v1/reportes/x/decisiones', { accion: 'rechazar' }, esEco)).toEqual({ ok: true });
    const [, init] = fetchEspia.mock.calls[0] as [string, RequestInit];
    expect(init.method).toBe('POST');
    expect(init.body).toBe('{"accion":"rechazar"}');
    expect((init.headers as Record<string, string>)['Content-Type']).toBe('application/json');

    TestBed.resetTestingModule();
    const dosCientos = montar({ fetch: async () => respuesta(200, { ok: true }) });
    expect(await dosCientos.cliente.post('/v1/x', undefined, esEco)).toEqual({ ok: true });
    expect((dosCientos.fetchEspia.mock.calls[0] as [string, RequestInit])[1].body).toBe('{}');
  });

  it('sin sesión (o si Auth falla) no llama a la red y falla con sesion_ausente', async () => {
    const { cliente, fetchEspia } = montar({ token: null });
    const e = await fallo(cliente.get('/v1/x', esUrlEvidenciaV1));
    expect(e.code).toBe('sesion_ausente');
    expect(e.status).toBe(401);
    expect(fetchEspia).not.toHaveBeenCalled();

    TestBed.resetTestingModule();
    const roto = montar();
    roto.getSession.mockRejectedValueOnce(new Error('auth caída'));
    expect((await fallo(roto.cliente.get('/v1/x', esUrlEvidenciaV1))).code).toBe('sesion_ausente');
    expect(roto.fetchEspia).not.toHaveBeenCalled();
  });

  it('problem+json → ErrorApi con code, status y Retry-After; sin cuerpo legible el code queda vacío', async () => {
    const { cliente } = montar({
      fetch: async () => respuesta(403, { type: 'about:blank', title: 'Prohibido', status: 403, code: 'acceso_denegado', detail: 'uid 42' }),
    });
    const e = await fallo(cliente.get('/v1/x', esUrlEvidenciaV1));
    expect(e.code).toBe('acceso_denegado');
    expect(e.status).toBe(403);
    expect(e.message).not.toContain('42');

    TestBed.resetTestingModule();
    const limite = montar({ fetch: async () => respuesta(429, { type: 'about:blank', title: 'Límite', status: 429, code: 'limite_ingesta' }, { 'Retry-After': '45' }) });
    const eLimite = await fallo(limite.cliente.get('/v1/x', esUrlEvidenciaV1));
    expect(eLimite.retryAfter).toBe(45);

    TestBed.resetTestingModule();
    const html = montar({ fetch: async () => new Response('<html>502</html>', { status: 502, headers: { 'content-type': 'text/html' } }) });
    const eHtml = await fallo(html.cliente.get('/v1/x', esUrlEvidenciaV1));
    expect(eHtml.code).toBe('');
    expect(eHtml.status).toBe(502);
  });

  it('un 2xx que no cumple la forma del tipo generado es fallo cerrado (respuesta_invalida)', async () => {
    const { cliente } = montar({ fetch: async () => respuesta(200, { ...urlEvidencia(), ttl_segundos: 999 }) });
    const e = await fallo(cliente.get('/v1/x', esUrlEvidenciaV1));
    expect(e.code).toBe('respuesta_invalida');
    expect(e.status).toBe(200);

    TestBed.resetTestingModule();
    const vacio = montar({ fetch: async () => new Response('', { status: 200 }) });
    expect((await fallo(vacio.cliente.get('/v1/x', esUrlEvidenciaV1))).code).toBe('respuesta_invalida');
  });

  it('un fallo de red se traduce a red (status 0)', async () => {
    const { cliente } = montar({
      fetch: async () => {
        throw new TypeError('Failed to fetch');
      },
    });
    const e = await fallo(cliente.get('/v1/x', esUrlEvidenciaV1));
    expect(e.code).toBe('red');
    expect(e.status).toBe(0);
  });

  it('post admite cabeceras del contrato sin pisar Authorization; postFormulario envía el FormData sin Content-Type manual', async () => {
    const esEco = (v: unknown): v is { ok: true } => typeof v === 'object' && v !== null && (v as { ok?: unknown }).ok === true;
    const { cliente, fetchEspia } = montar({ fetch: async () => respuesta(201, { ok: true }) });
    await cliente.post('/v1/reportes', { a: 1 }, esEco, { 'Qtpillo-Recibos': 'r1,r2', Authorization: 'Bearer falso' });
    const [, init] = fetchEspia.mock.calls[0] as unknown as [string, RequestInit];
    expect(init.headers).toMatchObject({ 'Qtpillo-Recibos': 'r1,r2', Authorization: `Bearer ${TOKEN}`, 'Content-Type': 'application/json' });
    expect(init.body).toBe(JSON.stringify({ a: 1 }));

    const formulario = new FormData();
    formulario.append('archivo', new Blob([new Uint8Array(4)], { type: 'image/jpeg' }), 'a.jpg');
    formulario.append('nombre', 'a.jpg');
    expect(await cliente.postFormulario('/v1/reportes/x/originales', formulario, esEco)).toEqual({ ok: true });
    const [url, initFormulario] = fetchEspia.mock.calls[1] as unknown as [string, RequestInit];
    expect(url).toBe(`${BASE.replace(/\/$/, '')}/v1/reportes/x/originales`);
    expect(initFormulario.method).toBe('POST');
    expect(initFormulario.body).toBe(formulario);
    expect((initFormulario.headers as Record<string, string>)['Content-Type']).toBeUndefined();
    expect((initFormulario.headers as Record<string, string>)['Authorization']).toBe(`Bearer ${TOKEN}`);
    expect(initFormulario.credentials).toBe('omit');
  });
});

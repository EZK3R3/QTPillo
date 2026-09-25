import { TestBed } from '@angular/core/testing';
import type { IngestaReporteV1 } from '@contratos/generated/ts/ingesta_reporte.v1';
import type { ReciboOriginalV1 } from '@contratos/generated/ts/recibo_original.v1';
import { vi } from 'vitest';

import fixtureValido from '@contratos/examples/ingesta_reporte.v1.valido.json';
import { API_CUSTODIA_URL } from '../../../compartido/clientes/api-custodia.cliente';
import { SupabaseService } from '../../../compartido/clientes/supabase.service';
import type { EntradaCola } from '../servicios/almacen-cola';
import { IngestaApiAdapter, RELOJ_INGESTA } from './ingesta-api.adapter';
import { PATRON_NOMBRE } from './ingesta-api.logica';
import { ErrorIngesta, type PersistirEntrada } from './puerto-ingesta';

/**
 * E10.3 / E9.5 — PuertoIngesta por services/api (DA-20, DA-21): `POST /v1/reportes/{id}/originales` por foto con
 * nombre estable y recibo guardado en el dispositivo ANTES del siguiente paso de red, `POST /v1/reportes` con
 * `Qtpillo-Recibos`, y las reglas de reintento por 200/201/409/422/429/413/403/502. `fetch` simulado; sin PII.
 */

const payload = fixtureValido.value as IngestaReporteV1;
const UID = '5e8d1c2b-7a6f-4e3d-9c1b-0a2f3e4d5c6b';
const BASE = 'https://api.qtpillo.test';
const AHORA = Date.parse('2026-09-16T12:00:00Z');
const DIA = 24 * 60 * 60_000;
const NOMBRES = ['7c1e2d3f-4a5b-4c6d-8e9f-0a1b2c3d4e5f.jpg', '8d2f3e4a-5b6c-4d7e-9f0a-1b2c3d4e5f60.webp'];
const CREADO = { reporte_id: payload.reporte_id, estado: 'recibido', recibido_en: '2026-09-16T12:00:01Z' };

function reciboDe(ruta: string, mime: ReciboOriginalV1['mime'], recibo = `r-${ruta.split('/').pop()}`): ReciboOriginalV1 {
  return { ruta_storage: ruta, sha256_servidor: 'a'.repeat(64), tamano_bytes: 8, mime, recibo, expira_en: new Date(AHORA + 7 * DIA).toISOString() };
}

function entrada(extra: Partial<EntradaCola> = {}): EntradaCola {
  return {
    reporte_id: payload.reporte_id,
    uid: UID,
    payload,
    blobs: payload.evidencias.map((e, i) => ({
      evidencia_id: `e${i}`,
      ruta_storage: e.ruta_storage,
      mime: e.mime,
      blob: new Blob([new Uint8Array(8)], { type: e.mime }),
      subido: false,
    })),
    nombres_objeto: NOMBRES,
    estado: 'enviando',
    intentos: 0,
    ultimo_codigo: null,
    ultimo_tipo: null,
    ultimo_mensaje: null,
    proximo_intento_en: 0,
    creado_en: '2026-09-16T11:59:00Z',
    ...extra,
  };
}

function problema(status: number, code: string, headers: Record<string, string> = {}): Response {
  return new Response(JSON.stringify({ type: 'about:blank', title: code, status, code, detail: 'texto interno' }), {
    status,
    headers: { 'content-type': 'application/problem+json', ...headers },
  });
}

function json(status: number, cuerpo: unknown): Response {
  return new Response(JSON.stringify(cuerpo), { status, headers: { 'content-type': 'application/json' } });
}

interface Peticion {
  readonly url: string;
  readonly init: RequestInit;
  /** Campos del multipart (`archivo` como File, `nombre`) cuando la petición es de originales. */
  readonly nombre: string | null;
  readonly archivo: File | null;
  readonly recibos: string | null;
}

type Guion = (p: Peticion, vez: number) => Response | Promise<Response>;

/**
 * Instala un `fetch` guiado: `originales(p, vez)` responde a `POST /v1/reportes/{id}/originales` (vez = n.º de
 * subida de ESE nombre) y `reportes(p, vez)` a `POST /v1/reportes`. Además anota en `orden` cada paso de red.
 */
function instalarFetch(guion: { originales?: Guion; reportes?: Guion }, orden: string[]) {
  const veces = new Map<string, number>();
  const espia = vi.fn(async (entradaFetch: RequestInfo | URL, init: RequestInit = {}) => {
    const url = String(entradaFetch);
    const cuerpo = init.body;
    const formulario = cuerpo instanceof FormData ? cuerpo : null;
    const cabeceras = (init.headers ?? {}) as Record<string, string>;
    const peticion: Peticion = {
      url,
      init,
      nombre: formulario ? String(formulario.get('nombre') ?? '') : null,
      archivo: formulario ? (formulario.get('archivo') as File | null) : null,
      recibos: cabeceras['Qtpillo-Recibos'] ?? null,
    };
    if (/\/originales$/.test(url)) {
      const clave = `o:${peticion.nombre}`;
      const vez = (veces.get(clave) ?? 0) + 1;
      veces.set(clave, vez);
      orden.push(`subir:${peticion.nombre}`);
      return (guion.originales ?? (async () => problema(500, 'sin_guion')))(peticion, vez);
    }
    const vez = (veces.get('r') ?? 0) + 1;
    veces.set('r', vez);
    orden.push(`ingerir:${peticion.recibos ?? ''}`);
    return (guion.reportes ?? (async () => json(201, CREADO)))(peticion, vez);
  });
  vi.stubGlobal('fetch', espia);
  return espia;
}

/** Recibo 201 coherente con la petición: ruta `<uid>/<reporte_id>/<nombre>` y el MIME del archivo. */
const reciboCoherente = (status = 201): Guion => (p) => {
  const reporteId = /\/v1\/reportes\/([^/]+)\/originales$/.exec(p.url)?.[1] ?? '';
  return json(status, reciboDe(`${UID}/${reporteId}/${p.nombre}`, (p.archivo?.type ?? 'image/jpeg') as ReciboOriginalV1['mime'], `${status}-${p.nombre}`));
};

function montar(opciones: { token?: string | null; filaVista?: { reporte_id: string; estado: string } | null; ahora?: number } = {}) {
  const maybeSingle = vi.fn(async () => ({ data: opciones.filaVista ?? null, error: null }));
  const eq = vi.fn(() => ({ maybeSingle }));
  const select = vi.fn(() => ({ eq }));
  const from = vi.fn(() => ({ select }));
  const token = opciones.token === undefined ? 'jwt-sintetico-de-prueba' : opciones.token;
  const auth = { getSession: vi.fn(async () => ({ data: { session: token ? { access_token: token } : null } })) };
  TestBed.configureTestingModule({
    providers: [
      IngestaApiAdapter,
      { provide: API_CUSTODIA_URL, useValue: BASE },
      { provide: RELOJ_INGESTA, useValue: () => opciones.ahora ?? AHORA },
      { provide: SupabaseService, useValue: { configurado: true, cliente: { auth, from } } },
    ],
  });
  const persistidas: EntradaCola[] = [];
  const orden: string[] = [];
  const persistir: PersistirEntrada = vi.fn(async (e: EntradaCola) => {
    persistidas.push(e);
    orden.push(`persistir:recibos=${(e.recibos ?? []).map((r) => r.orden).join('+') || '-'}:nombres=${(e.nombres_objeto ?? []).join(',')}`);
  });
  return { adaptador: TestBed.inject(IngestaApiAdapter), from, eq, persistir, persistidas, orden };
}

async function fallo(promesa: Promise<unknown>): Promise<ErrorIngesta> {
  const e = await promesa.then(
    () => null,
    (error: unknown) => error,
  );
  expect(e).toBeInstanceOf(ErrorIngesta);
  return e as ErrorIngesta;
}

describe('IngestaApiAdapter.enviar — camino feliz (DA-20)', () => {
  afterEach(() => vi.unstubAllGlobals());

  it('sube cada foto con su nombre estable, guarda cada recibo antes del siguiente paso y después ingiere con Qtpillo-Recibos', async () => {
    const f = montar();
    const fetch = instalarFetch({ originales: reciboCoherente(201) }, f.orden);

    const r = await f.adaptador.enviar(entrada(), f.persistir);
    expect(r).toEqual({ reporte_id: payload.reporte_id, estado: 'recibido', recibido_en: '2026-09-16T12:00:01Z', ya_recibido: false });

    // Persistencia previa a la red (E10.3): cada recibo queda en el dispositivo antes de la siguiente petición.
    expect(f.orden).toEqual([
      `subir:${NOMBRES[0]}`,
      `persistir:recibos=1:nombres=${NOMBRES.join(',')}`,
      `subir:${NOMBRES[1]}`,
      `persistir:recibos=1+2:nombres=${NOMBRES.join(',')}`,
      `ingerir:201-${NOMBRES[0]},201-${NOMBRES[1]}`,
    ]);

    const [subida1, subida2, ingesta] = fetch.mock.calls as unknown as [string, RequestInit][];
    expect(subida1?.[0]).toBe(`${BASE}/v1/reportes/${payload.reporte_id}/originales`);
    expect(subida2?.[0]).toBe(`${BASE}/v1/reportes/${payload.reporte_id}/originales`);
    expect(ingesta?.[0]).toBe(`${BASE}/v1/reportes`);
    for (const [, init] of [subida1, subida2, ingesta] as [string, RequestInit][]) {
      expect(init.method).toBe('POST');
      expect(init.credentials).toBe('omit');
      expect((init.headers as Record<string, string>)['Authorization']).toBe('Bearer jwt-sintetico-de-prueba');
    }
    // Multipart: `archivo` con el MIME del blob y el nombre como filename; `nombre` como campo; sin Content-Type manual.
    const formulario = subida2?.[1].body as FormData;
    const archivo = formulario.get('archivo') as File;
    expect(archivo.name).toBe(NOMBRES[1]);
    expect(archivo.type).toBe('image/webp');
    expect(archivo.size).toBe(8);
    expect(formulario.get('nombre')).toBe(NOMBRES[1]);
    expect((subida2?.[1].headers as Record<string, string>)['Content-Type']).toBeUndefined();
    // Ingesta: payload intacto + recibos en el orden de las fotos.
    expect(JSON.parse(String(ingesta?.[1].body))).toEqual(payload);
    expect((ingesta?.[1].headers as Record<string, string>)['Content-Type']).toBe('application/json');

    const ultima = f.persistidas.at(-1);
    expect(ultima?.blobs.map((b) => b.subido)).toEqual([true, true]);
    expect(ultima?.recibos?.map((r) => [r.orden, r.nombre, r.recibo.ruta_storage])).toEqual([
      [1, NOMBRES[0], payload.evidencias[0]?.ruta_storage],
      [2, NOMBRES[1], payload.evidencias[1]?.ruta_storage],
    ]);
  });

  it('un recibo vigente no se vuelve a pedir; uno a punto de vencer se repone con el MISMO nombre (200) antes de ingerir', async () => {
    const f = montar();
    const fetch = instalarFetch({ originales: reciboCoherente(200) }, f.orden);
    const vigente = { orden: 1, nombre: NOMBRES[0] ?? '', recibo: reciboDe(payload.evidencias[0]?.ruta_storage ?? '', 'image/jpeg', 'vigente') };
    const casiVencido = {
      orden: 2,
      nombre: NOMBRES[1] ?? '',
      recibo: { ...reciboDe(payload.evidencias[1]?.ruta_storage ?? '', 'image/webp', 'viejo'), expira_en: new Date(AHORA + 4 * 60_000).toISOString() },
    };
    const con = entrada({ recibos: [vigente, casiVencido], blobs: entrada().blobs.map((b) => ({ ...b, subido: true })) });

    await f.adaptador.enviar(con, f.persistir);
    expect(fetch).toHaveBeenCalledTimes(2);
    expect(f.orden).toEqual([`subir:${NOMBRES[1]}`, `persistir:recibos=1+2:nombres=${NOMBRES.join(',')}`, `ingerir:vigente,200-${NOMBRES[1]}`]);
  });

  it('una entrada guardada sin nombres_objeto deriva el nombre del último segmento de ruta_storage', async () => {
    const f = montar();
    instalarFetch({ originales: reciboCoherente(201) }, f.orden);
    await f.adaptador.enviar(entrada({ nombres_objeto: undefined }), f.persistir);
    expect(f.orden[0]).toBe(`subir:${NOMBRES[0]}`);
    expect(f.persistidas[0]?.nombres_objeto).toEqual(NOMBRES);
  });

  it('ingerir(payload) sigue enviando el payload intacto con el JWT y devuelve lo que fija la base', async () => {
    const f = montar();
    const fetch = instalarFetch({}, f.orden);
    const r = await f.adaptador.ingerir(payload);
    expect(r).toEqual({ reporte_id: payload.reporte_id, estado: 'recibido', recibido_en: '2026-09-16T12:00:01Z', ya_recibido: false });
    const [url, init] = fetch.mock.calls[0] as unknown as [string, RequestInit];
    expect(url).toBe(`${BASE}/v1/reportes`);
    expect(JSON.parse(String(init.body))).toEqual(payload);
    expect((init.headers as Record<string, string>)['Qtpillo-Recibos']).toBeUndefined();
  });

  it('T09 — lee numero_expediente de reporte_creado.v1 y lo devuelve; uno fuera del patrón es respuesta inválida', async () => {
    const f = montar();
    instalarFetch({ reportes: async () => json(201, { ...CREADO, numero_expediente: 'QTP-2026-000123' }) }, f.orden);
    expect(await f.adaptador.ingerir(payload)).toEqual({
      reporte_id: payload.reporte_id,
      estado: 'recibido',
      recibido_en: '2026-09-16T12:00:01Z',
      ya_recibido: false,
      numero_expediente: 'QTP-2026-000123',
    });
    instalarFetch({ reportes: async () => json(201, { ...CREADO, numero_expediente: 'QTP-26-1' }) }, f.orden);
    const error = await fallo(f.adaptador.ingerir(payload));
    expect(error.codigo).toBe('ING-SRV-FORMA');
  });

  it('T10 — los 422 de metadatos y contrato llegan como validación con mensaje propio, sin detalle técnico ni reintento', async () => {
    const f = montar();
    instalarFetch({ reportes: async () => problema(422, 'metadatos_incoherentes') }, f.orden);
    const incoherentes = await fallo(f.adaptador.ingerir(payload));
    expect(incoherentes).toMatchObject({ tipo: 'validacion', codigo: 'ING-VAL-METADATOS', reintentable: false });
    expect(incoherentes.mensajeHumano).toContain('cámara');
    instalarFetch({ reportes: async () => problema(422, 'contrato_invalido') }, f.orden);
    const contrato = await fallo(f.adaptador.ingerir(payload));
    expect(contrato).toMatchObject({ tipo: 'validacion', codigo: 'ING-VAL-CONTRATO' });
    expect(contrato.mensajeHumano).toContain('Recarga la página');
    instalarFetch({ reportes: async () => problema(422, 'aviso_legal_no_vigente') }, f.orden);
    expect(await fallo(f.adaptador.ingerir(payload))).toMatchObject({ tipo: 'consentimiento' });
    instalarFetch({ reportes: async () => problema(422, 'consentimiento_invalido') }, f.orden);
    expect(await fallo(f.adaptador.ingerir(payload))).toMatchObject({ tipo: 'consentimiento' });
    for (const e of [incoherentes, contrato]) expect(e.mensajeHumano).not.toMatch(/texto interno|metadatos_|contrato_|422/);
  });
});

describe('IngestaApiAdapter.enviar — recibos rechazados o vencidos (422)', () => {
  afterEach(() => vi.unstubAllGlobals());

  it('422 recibo_original_invalido una vez: borra los recibos, vuelve a subir con el mismo nombre (200) y reintenta', async () => {
    const f = montar();
    const fetch = instalarFetch(
      {
        originales: (p, vez) => reciboCoherente(vez === 1 ? 201 : 200)(p, vez),
        reportes: (_p, vez) => (vez === 1 ? problema(422, 'recibo_original_invalido') : json(201, CREADO)),
      },
      f.orden,
    );
    const r = await f.adaptador.enviar(entrada(), f.persistir);
    expect(r.ya_recibido).toBe(false);
    // 2 subidas + reporte (422) + 2 re-subidas con el mismo nombre + reporte (201).
    expect(fetch).toHaveBeenCalledTimes(6);
    expect(f.orden).toEqual([
      `subir:${NOMBRES[0]}`,
      `persistir:recibos=1:nombres=${NOMBRES.join(',')}`,
      `subir:${NOMBRES[1]}`,
      `persistir:recibos=1+2:nombres=${NOMBRES.join(',')}`,
      `ingerir:201-${NOMBRES[0]},201-${NOMBRES[1]}`,
      `persistir:recibos=-:nombres=${NOMBRES.join(',')}`,
      `subir:${NOMBRES[0]}`,
      `persistir:recibos=1:nombres=${NOMBRES.join(',')}`,
      `subir:${NOMBRES[1]}`,
      `persistir:recibos=1+2:nombres=${NOMBRES.join(',')}`,
      `ingerir:200-${NOMBRES[0]},200-${NOMBRES[1]}`,
    ]);
  });

  it('si el 422 se repite tras reponer los recibos, es validación definitiva (ING-VAL-RECIBO) sin más subidas', async () => {
    const f = montar();
    const fetch = instalarFetch({ originales: reciboCoherente(200), reportes: () => problema(422, 'recibo_original_invalido') }, f.orden);
    const e = await fallo(f.adaptador.enviar(entrada(), f.persistir));
    expect(e).toMatchObject({ tipo: 'validacion', codigo: 'ING-VAL-RECIBO', reintentable: false });
    expect(e.mensajeHumano).not.toContain('texto interno');
    expect(fetch).toHaveBeenCalledTimes(6);
    expect(f.orden.filter((x) => x.startsWith('ingerir')).length).toBe(2);
  });
});

describe('IngestaApiAdapter.enviar — 409 original_ya_subido', () => {
  afterEach(() => vi.unstubAllGlobals());

  it('nombre nuevo escrito en el dispositivo (nombres_objeto, blob y payload) ANTES de volver a subir, una sola vez', async () => {
    const f = montar();
    let primerNombre = '';
    const fetch = instalarFetch(
      {
        originales: (p, vez) => {
          if (p.nombre === NOMBRES[0] && vez === 1) {
            primerNombre = p.nombre;
            return problema(409, 'original_ya_subido');
          }
          return reciboCoherente(201)(p, vez);
        },
      },
      f.orden,
    );
    await f.adaptador.enviar(entrada(), f.persistir);
    expect(primerNombre).toBe(NOMBRES[0]);
    expect(fetch).toHaveBeenCalledTimes(4);

    const renombrada = f.persistidas[0];
    const nuevo = renombrada?.nombres_objeto?.[0] ?? '';
    expect(nuevo).toMatch(PATRON_NOMBRE);
    expect(nuevo.endsWith('.jpg')).toBe(true);
    expect(nuevo).not.toBe(NOMBRES[0]);
    const ruta = `${UID}/${payload.reporte_id}/${nuevo}`;
    expect(renombrada?.blobs[0]).toMatchObject({ ruta_storage: ruta, subido: false });
    expect(renombrada?.payload.evidencias[0]?.ruta_storage).toBe(ruta);
    expect(renombrada?.recibos).toEqual([]);
    // El nombre nuevo se guardó antes de la segunda subida y la ingesta lleva la ruta nueva.
    expect(f.orden.slice(0, 3)).toEqual([`subir:${NOMBRES[0]}`, `persistir:recibos=-:nombres=${nuevo},${NOMBRES[1]}`, `subir:${nuevo}`]);
    const ingesta = fetch.mock.calls.at(-1) as unknown as [string, RequestInit];
    const enviado = JSON.parse(String(ingesta[1].body)) as IngestaReporteV1;
    expect(enviado.evidencias[0]?.ruta_storage).toBe(ruta);
    expect(enviado.evidencias[1]?.ruta_storage).toBe(payload.evidencias[1]?.ruta_storage);
    expect((ingesta[1].headers as Record<string, string>)['Qtpillo-Recibos']).toBe(`201-${nuevo},201-${NOMBRES[1]}`);
  });

  it('el cambio de nombre vale para toda la vida de la entrada: en otra ejecución, el 409 de esa foto es ING-VAL-ORIGINAL sin subir nada nuevo (DA-20)', async () => {
    const f = montar();
    // Primera ejecución: 409 con el nombre inicial → nombre nuevo persistido → 502 auditoria_no_disponible (reintentable).
    let fetch = instalarFetch(
      {
        originales: (p) => (p.nombre === NOMBRES[0] ? problema(409, 'original_ya_subido') : problema(502, 'auditoria_no_disponible')),
      },
      f.orden,
    );
    const primera = await fallo(f.adaptador.enviar(entrada(), f.persistir));
    expect(primera).toMatchObject({ tipo: 'servidor', codigo: 'ING-SRV-AUDITORIA', reintentable: true });
    const guardada = f.persistidas.at(-1);
    expect(guardada?.renombradas).toEqual([1]);
    const nuevo = guardada?.nombres_objeto?.[0] ?? '';
    expect(nuevo).not.toBe(NOMBRES[0]);
    expect(fetch).toHaveBeenCalledTimes(2);

    // Segunda ejecución sobre la entrada persistida: el nombre nuevo también responde 409.
    vi.unstubAllGlobals();
    const orden: string[] = [];
    fetch = instalarFetch({ originales: () => problema(409, 'original_ya_subido') }, orden);
    const persistidasAntes = f.persistidas.length;
    const segunda = await fallo(f.adaptador.enviar(guardada as EntradaCola, f.persistir));
    expect(segunda).toMatchObject({ tipo: 'validacion', codigo: 'ING-VAL-ORIGINAL', reintentable: false });
    expect(orden).toEqual([`subir:${nuevo}`]);
    expect(fetch).toHaveBeenCalledTimes(1);
    expect(f.persistidas).toHaveLength(persistidasAntes);
  });

  it('con 502 auditoria_no_disponible repetido, las ejecuciones sucesivas no suben más de un original nuevo por foto', async () => {
    const f = montar();
    const subidos = new Set<string>();
    const guion: Guion = (p, vez) => {
      if (p.nombre !== null) {
        // La primera subida de un nombre crea el objeto y falla la constancia; las siguientes ven el objeto sin recibo.
        if (vez === 1) {
          subidos.add(p.nombre);
          return problema(502, 'auditoria_no_disponible');
        }
        return problema(409, 'original_ya_subido');
      }
      return problema(500, 'sin_guion');
    };
    let actual = entrada({ blobs: entrada().blobs.slice(0, 1), nombres_objeto: NOMBRES.slice(0, 1), payload: { ...payload, evidencias: payload.evidencias.slice(0, 1) } });
    instalarFetch({ originales: guion }, f.orden);
    const codigos: string[] = [];
    for (let ejecucion = 0; ejecucion < 5; ejecucion++) {
      const e = await fallo(f.adaptador.enviar(actual, f.persistir));
      codigos.push(e.codigo);
      actual = f.persistidas.at(-1) ?? actual;
    }
    // Objeto inicial + un solo nombre nuevo: nunca un tercero, por muchas ejecuciones que haya.
    expect(subidos.size).toBe(2);
    expect(codigos).toEqual(['ING-SRV-AUDITORIA', 'ING-SRV-AUDITORIA', 'ING-VAL-ORIGINAL', 'ING-VAL-ORIGINAL', 'ING-VAL-ORIGINAL']);
    expect(actual.renombradas).toEqual([1]);
    expect(f.orden.some((x) => x.startsWith('ingerir'))).toBe(false);
  });

  it('si el 409 se repite con el nombre nuevo, es validación definitiva (ING-VAL-ORIGINAL) y no se ingiere', async () => {
    const f = montar();
    const fetch = instalarFetch({ originales: () => problema(409, 'original_ya_subido') }, f.orden);
    const e = await fallo(f.adaptador.enviar(entrada(), f.persistir));
    expect(e).toMatchObject({ tipo: 'validacion', codigo: 'ING-VAL-ORIGINAL', reintentable: false });
    expect(fetch).toHaveBeenCalledTimes(2);
    expect(f.orden.some((x) => x.startsWith('ingerir'))).toBe(false);
    expect(f.persistidas).toHaveLength(1);
  });
});

describe('IngestaApiAdapter.enviar — fallos cerrados y errores de originales', () => {
  afterEach(() => vi.unstubAllGlobals());

  it('un recibo con otra ruta es ING-VAL-RUTA: no se guarda ni se ingiere', async () => {
    const f = montar();
    const fetch = instalarFetch({ originales: (p) => json(201, reciboDe(`00000000-0000-4000-8000-000000000000/${payload.reporte_id}/${p.nombre}`, 'image/jpeg')) }, f.orden);
    const e = await fallo(f.adaptador.enviar(entrada(), f.persistir));
    expect(e).toMatchObject({ tipo: 'validacion', codigo: 'ING-VAL-RUTA', reintentable: false });
    expect(fetch).toHaveBeenCalledTimes(1);
    expect(f.persistidas).toEqual([]);
  });

  it('una respuesta 2xx fuera del tipo generado es fallo cerrado (ING-SRV-FORMA)', async () => {
    const f = montar();
    instalarFetch({ originales: (p) => json(201, { ...reciboDe(`${UID}/${payload.reporte_id}/${p.nombre}`, 'image/jpeg'), sha256_servidor: 'no-hex' }) }, f.orden);
    expect(await fallo(f.adaptador.enviar(entrada(), f.persistir))).toMatchObject({ tipo: 'servidor', codigo: 'ING-SRV-FORMA' });

    TestBed.resetTestingModule();
    vi.unstubAllGlobals();
    const g = montar();
    instalarFetch({ reportes: () => json(201, { ...CREADO, estado: 'inventado' }) }, g.orden);
    expect(await fallo(g.adaptador.ingerir(payload, ['r1', 'r2']))).toMatchObject({ tipo: 'servidor', codigo: 'ING-SRV-FORMA' });

    TestBed.resetTestingModule();
    vi.unstubAllGlobals();
    const h = montar();
    instalarFetch({ reportes: () => json(201, { ...CREADO, reporte_id: '11111111-1111-4111-8111-111111111111' }) }, h.orden);
    expect(await fallo(h.adaptador.ingerir(payload, ['r1', 'r2']))).toMatchObject({ tipo: 'servidor', codigo: 'ING-SRV-FORMA' });
  });

  it.each([
    [403, 'ruta_ajena', 'validacion', 'ING-VAL-RUTA-AJENA', false],
    [413, 'original_demasiado_grande', 'validacion', 'ING-VAL-413', false],
    [415, 'mime_no_permitido', 'validacion', 'ING-VAL-415', false],
    [400, 'contrato_invalido', 'validacion', 'ING-VAL-400', false],
    [502, 'storage_no_disponible', 'servidor', 'ING-SRV-STORAGE', true],
    [502, 'auditoria_no_disponible', 'servidor', 'ING-SRV-AUDITORIA', true],
    [401, 'token_invalido', 'sesion', 'ING-SES-401', true],
  ])('POST /originales %i %s → %s (%s, reintentable %s) sin ingerir', async (status, code, tipo, codigo, reintentable) => {
    const f = montar();
    const fetch = instalarFetch({ originales: () => problema(status, code) }, f.orden);
    const e = await fallo(f.adaptador.enviar(entrada(), f.persistir));
    expect(e).toMatchObject({ tipo, codigo, reintentable });
    expect(e.mensajeHumano).not.toContain('texto interno');
    expect(fetch).toHaveBeenCalledTimes(1);
    expect(f.persistidas).toEqual([]);
  });

  it('sin sesión no llama a la API; un fallo de red es reintentable', async () => {
    const f = montar({ token: null });
    const fetch = instalarFetch({}, f.orden);
    expect(await fallo(f.adaptador.enviar(entrada(), f.persistir))).toMatchObject({ tipo: 'sesion', codigo: 'ING-SES-TOKEN' });
    expect(fetch).not.toHaveBeenCalled();

    TestBed.resetTestingModule();
    vi.unstubAllGlobals();
    const g = montar();
    vi.stubGlobal(
      'fetch',
      vi.fn(async () => {
        throw new TypeError('Failed to fetch');
      }),
    );
    expect(await fallo(g.adaptador.enviar(entrada(), g.persistir))).toMatchObject({ tipo: 'red', reintentable: true });
  });
});

describe('IngestaApiAdapter — respuestas de POST /v1/reportes', () => {
  afterEach(() => vi.unstubAllGlobals());

  it('409 (reporte ya recibido) se confirma en v_mis_reportes sin duplicar', async () => {
    const f = montar({ filaVista: { reporte_id: payload.reporte_id, estado: 'en_analisis' } });
    instalarFetch({ originales: reciboCoherente(200), reportes: () => problema(409, 'reporte_ya_recibido') }, f.orden);
    expect(await f.adaptador.enviar(entrada(), f.persistir)).toEqual({ reporte_id: payload.reporte_id, estado: 'en_analisis', recibido_en: null, ya_recibido: true });
    expect(f.from).toHaveBeenCalledWith('v_mis_reportes');
    expect(f.eq).toHaveBeenCalledWith('reporte_id', payload.reporte_id);
  });

  it('429 limite_ingesta lee Retry-After y deja la espera para la cola (DA-08); los recibos ya quedaron guardados', async () => {
    const f = montar();
    instalarFetch({ originales: reciboCoherente(201), reportes: () => problema(429, 'limite_ingesta', { 'retry-after': '900' }) }, f.orden);
    const e = await fallo(f.adaptador.enviar(entrada(), f.persistir));
    expect(e).toMatchObject({ tipo: 'limite', codigo: 'ING-LIM-429', reintentable: false, limite: { espera_ms: 900_000 } });
    expect(e.mensajeHumano).not.toContain('texto interno');
    expect(f.persistidas.at(-1)?.recibos).toHaveLength(2);
  });

  it.each([
    [413, 'cuerpo_demasiado_grande', 'validacion', false],
    [422, 'contrato_invalido', 'validacion', false],
    [422, 'consentimiento_invalido', 'consentimiento', false],
    [401, 'token_invalido', 'sesion', true],
    [503, 'base_datos_no_disponible', 'servidor', true],
  ])('POST /v1/reportes %i %s → %s (reintentable %s)', async (status, code, tipo, reintentable) => {
    const f = montar();
    instalarFetch({ originales: reciboCoherente(201), reportes: () => problema(status, code) }, f.orden);
    const e = await fallo(f.adaptador.enviar(entrada(), f.persistir));
    expect(e).toMatchObject({ tipo, reintentable });
    expect(e.mensajeHumano).not.toContain('texto interno');
  });

  it('un 422 que no es JSON también es validación', async () => {
    const f = montar();
    instalarFetch({ originales: reciboCoherente(201), reportes: () => new Response('no es json', { status: 422, headers: { 'content-type': 'text/plain' } }) }, f.orden);
    expect(await fallo(f.adaptador.enviar(entrada(), f.persistir))).toMatchObject({ tipo: 'validacion', reintentable: false });
  });
});

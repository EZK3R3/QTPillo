import { createHash, randomUUID } from 'node:crypto';

import { expect, type Page, type Route } from '@playwright/test';

/**
 * Fixtures e2e de la captura de `/reportar` sin el remoto (grupo B1). Se usan con la sesión sintética de
 * `portal-ciudadano.ts` (`interceptarPortal` con `restoVacio` e `inyectarSesion`) y la cámara falsa de Chromium.
 *
 * `interceptarCaptura` hace de base y de Storage: responde el aviso vigente (`avisos_legales`), acepta la subida del
 * original y responde `crear_reporte` con las dos comprobaciones de consentimiento de `reportes_antes_insert`: el aviso
 * enviado debe ser el vigente (si no, P0001 `aviso_legal_no_vigente`) y el hash, el suyo (si no, P0001
 * `consentimiento_invalido`). Cambiar `servidor.vigente` publica otro aviso y deja el anterior sin vigencia;
 * `servidor.red = 'caida'` hace fallar la subida y la ingesta como sin conexión. Ninguna captura llega a Storage ni a la
 * base, y el detector de vehículos queda sin modelo (el visor pide el toque, como en un teléfono sin él).
 */

export interface AvisoSintetico {
  readonly id: string;
  readonly version: string;
  readonly titulo: string;
  readonly contenido_md: string;
  readonly sha256: string;
}

/** Aviso con su huella real: el paso 1 de `/reportar` la recalcula con WebCrypto antes de mostrarlo. */
export function avisoSintetico(version: string): AvisoSintetico {
  const contenido_md = `## Aviso de privacidad ${version} (sintético e2e)\n\nTratamos los datos del reporte para verificar la infracción. Texto de prueba ${version}.`;
  return {
    id: randomUUID(),
    version,
    titulo: `Aviso de privacidad sintético ${version}`,
    contenido_md,
    sha256: createHash('sha256').update(contenido_md, 'utf8').digest('hex'),
  };
}

/** Argumentos de `crear_reporte` que miran estas pruebas (el adaptador rpc los envía como `p_*`). */
export interface CuerpoIngesta {
  readonly p_reporte_id: string;
  readonly p_aviso_legal_id: string;
  readonly p_consentimiento_hash: string;
  readonly p_origen_captura: string;
  readonly p_evidencias: readonly { readonly ruta_storage: string; readonly hash_cliente: string; readonly orden: number }[];
}

export type MotivoIngesta = 'aceptado' | 'aviso_legal_no_vigente' | 'consentimiento_invalido' | 'sin_red';

/** Cada `crear_reporte` que recibió la base simulada y cómo respondió (0 = sin red). */
export interface RespuestaIngesta {
  readonly cuerpo: CuerpoIngesta;
  readonly estado: 200 | 400 | 0;
  readonly motivo: MotivoIngesta;
}

export interface ServidorCaptura {
  /** Aviso vigente: el que devuelve `avisos_legales` y el único con el que `crear_reporte` acepta un reporte. */
  vigente: AvisoSintetico;
  /** `caida`: toda subida a Storage y toda ingesta fallan como sin conexión. */
  red: 'normal' | 'caida';
  readonly respuestas: RespuestaIngesta[];
  /** Ruta de cada original que Storage aceptó. */
  readonly subidas: string[];
  /** Toda petición a `rpc/registrar_eventos_uso` que salió de la página (la medición anónima). */
  readonly medicion: string[];
}

/** Número de expediente sintético con el formato `QTP-AAAA-NNNNNN` que asigna la base. */
export const EXPEDIENTE_SINTETICO = 'QTP-2026-990001';
const CLAVE_CONSENTIMIENTO = 'qtpillo.consentimiento';
const CORS = { 'access-control-allow-origin': '*' };

/** Preflight CORS: permite las cabeceras que pide el navegador (apikey, authorization, x-upsert…). */
function preflight(route: Route) {
  const pedidas = route.request().headers()['access-control-request-headers'] ?? 'apikey, authorization, content-type, x-client-info, x-upsert, cache-control';
  return route.fulfill({
    status: 204,
    headers: { ...CORS, 'access-control-allow-headers': pedidas, 'access-control-allow-methods': 'GET, POST, HEAD, OPTIONS' },
  });
}

function json(route: Route, status: number, cuerpo: unknown) {
  return route.fulfill({ status, contentType: 'application/json; charset=utf-8', headers: CORS, body: JSON.stringify(cuerpo) });
}

/** Rechazo P0001 de `reportes_antes_insert`, con la forma en que PostgREST lo devuelve (HTTP 400). */
function rechazo(route: Route, mensaje: string) {
  return json(route, 400, { code: 'P0001', details: null, hint: null, message: mensaje });
}

/**
 * Base y Storage simulados para la captura (ver el comentario del archivo). Registrar DESPUÉS de `interceptarPortal`:
 * la última ruta registrada tiene prioridad sobre el `restoVacio` de PostgREST.
 */
export async function interceptarCaptura(page: Page, inicial: { readonly vigente: AvisoSintetico }): Promise<ServidorCaptura> {
  const servidor: ServidorCaptura = { vigente: inicial.vigente, red: 'normal', respuestas: [], subidas: [], medicion: [] };

  page.on('request', (r) => {
    if (r.method() !== 'OPTIONS' && new URL(r.url()).pathname.endsWith('/rest/v1/rpc/registrar_eventos_uso')) servidor.medicion.push(`${r.method()} ${r.url()}`);
  });

  await page.route('**/modelos/detector/estado.json', (route) => json(route, 200, { disponible: false }));

  await page.route('**/rest/v1/avisos_legales**', (route) => {
    const peticion = route.request();
    if (peticion.method() === 'OPTIONS') return preflight(route);
    const { id, version, titulo, contenido_md, sha256 } = servidor.vigente;
    const fila = { id, version, titulo, contenido_md, sha256 };
    const objeto = (peticion.headers()['accept'] ?? '').includes('vnd.pgrst.object');
    return json(route, 200, objeto ? fila : [fila]);
  });

  await page.route('**/storage/v1/object/evidencias-originales/**', (route) => {
    const peticion = route.request();
    if (peticion.method() === 'OPTIONS') return preflight(route);
    if (servidor.red === 'caida') return route.abort('internetdisconnected');
    const ruta = decodeURIComponent(new URL(peticion.url()).pathname.split('/object/evidencias-originales/')[1] ?? '');
    servidor.subidas.push(ruta);
    return json(route, 200, { Key: `evidencias-originales/${ruta}`, Id: randomUUID() });
  });

  await page.route('**/rest/v1/rpc/crear_reporte', (route) => {
    const peticion = route.request();
    if (peticion.method() === 'OPTIONS') return preflight(route);
    const cuerpo = peticion.postDataJSON() as CuerpoIngesta;
    if (servidor.red === 'caida') {
      servidor.respuestas.push({ cuerpo, estado: 0, motivo: 'sin_red' });
      return route.abort('internetdisconnected');
    }
    const vigente = servidor.vigente;
    if (cuerpo.p_aviso_legal_id !== vigente.id) {
      servidor.respuestas.push({ cuerpo, estado: 400, motivo: 'aviso_legal_no_vigente' });
      return rechazo(route, `aviso_legal_no_vigente: el aviso ${cuerpo.p_aviso_legal_id} no existe o ya fue cerrado`);
    }
    if (cuerpo.p_consentimiento_hash !== vigente.sha256) {
      servidor.respuestas.push({ cuerpo, estado: 400, motivo: 'consentimiento_invalido' });
      return rechazo(route, 'consentimiento_invalido: el hash enviado no corresponde al aviso vigente');
    }
    servidor.respuestas.push({ cuerpo, estado: 200, motivo: 'aceptado' });
    return json(route, 200, [
      { reporte_id: cuerpo.p_reporte_id, estado: 'recibido', recibido_en: new Date().toISOString(), numero_expediente: EXPEDIENTE_SINTETICO },
    ]);
  });

  return servidor;
}

/** Registro de la aceptación que guarda la PWA (`qtpillo.consentimiento`), o `null`. */
export async function consentimientoGuardado(page: Page): Promise<Record<string, string> | null> {
  return JSON.parse((await page.evaluate((clave) => localStorage.getItem(clave), CLAVE_CONSENTIMIENTO)) ?? 'null') as Record<string, string> | null;
}

/**
 * Deja en el dispositivo el registro de aceptación de `aviso` con la forma que escribe la PWA al aceptarlo (id,
 * huella, versión, fecha y la sesión que aceptó): el estado de un dispositivo en el que la persona de la sesión abierta
 * ya aceptó ese aviso. El uid sale de la sesión persistida (`sb-<ref>-auth-token`); sin sesión no cuenta como aceptado.
 */
export async function registrarAceptacion(page: Page, aviso: AvisoSintetico): Promise<void> {
  await page.evaluate(
    ([clave, avisoId, sha256, version]) => {
      const claveSesion = Object.keys(localStorage).find((k) => /^sb-.+-auth-token$/.test(k));
      const sesion = claveSesion ? (JSON.parse(localStorage.getItem(claveSesion) ?? 'null') as { user?: { id?: string } } | null) : null;
      const registro = { aviso_legal_id: avisoId, sha256, version, aceptado_en: new Date().toISOString(), uid: sesion?.user?.id ?? '' };
      localStorage.setItem(clave, JSON.stringify(registro));
    },
    [CLAVE_CONSENTIMIENTO, aviso.id, aviso.sha256, aviso.version] as const,
  );
}

/** Paso 1: el aviso vigente se muestra con su versión; «Acepto y continúo» guarda su id y su huella y abre el visor. */
export async function aceptarAviso(page: Page, aviso: AvisoSintetico): Promise<void> {
  await expect(page.getByTestId('paso-consentimiento')).toHaveAttribute('data-version', aviso.version, { timeout: 30_000 });
  await page.getByTestId('btn-consentir').click();
  await expect(page.getByTestId('indicador-pasos')).toHaveAttribute('data-paso', '2');
  expect(await consentimientoGuardado(page)).toMatchObject({ aviso_legal_id: aviso.id, sha256: aviso.sha256, version: aviso.version });
}

/** Paso 2 → 3: cámara activa y GPS listo, toque sobre el vehículo, una foto y la revisión con su descripción. */
export async function tomarFotoYRevisar(page: Page): Promise<void> {
  await expect(page.getByTestId('visor-camara')).toHaveAttribute('data-camara', 'activa', { timeout: 20_000 });
  await expect(page.getByTestId('estado-gps')).toHaveAttribute('data-estado', 'listo', { timeout: 20_000 });
  await page.getByTestId('zona-tap').click({ position: { x: 140, y: 160 } });
  await expect(page.getByTestId('btn-disparar')).toBeEnabled();
  await page.getByTestId('btn-disparar').click();
  await expect(page.getByTestId('contador-fotos')).toHaveText(/^1 de \d$/);
  await page.getByTestId('btn-revisar').click();
  await expect(page.getByTestId('indicador-pasos')).toHaveAttribute('data-paso', '3');
  await page.getByTestId('input-descripcion').fill('e2e sintético');
}

/** Lo que estas pruebas leen de una entrada de la cola del dispositivo (`qtpillo-cola/entradas`). */
export interface EntradaColaLeida {
  readonly estado: string;
  readonly ultimo_tipo: string | null;
  readonly ultimo_codigo: string | null;
  readonly proximo_intento_en: number;
  readonly creado_en: string;
  readonly payload: {
    readonly reporte_id: string;
    readonly aviso_legal_id: string;
    readonly consentimiento_hash: string;
    readonly evidencias: readonly { readonly ruta_storage: string; readonly hash_cliente: string }[];
  };
}

/**
 * Entrada `reporteId` de la cola en IndexedDB, o `null` si no está. No abre la base si la app todavía no la creó:
 * abrirla antes crearía una versión 1 sin el almacén `entradas`.
 */
export async function leerEntradaCola(page: Page, reporteId: string): Promise<EntradaColaLeida | null> {
  return page.evaluate(async (id) => {
    if (!(await indexedDB.databases()).some((d) => d.name === 'qtpillo-cola')) return null;
    const bd = await new Promise<IDBDatabase>((ok, mal) => {
      const apertura = indexedDB.open('qtpillo-cola');
      apertura.onsuccess = () => ok(apertura.result);
      apertura.onerror = () => mal(apertura.error);
    });
    try {
      if (!bd.objectStoreNames.contains('entradas')) return null;
      const entrada = await new Promise<unknown>((ok, mal) => {
        const lectura = bd.transaction('entradas', 'readonly').objectStore('entradas').get(id);
        lectura.onsuccess = () => ok(lectura.result);
        lectura.onerror = () => mal(lectura.error);
      });
      if (!entrada) return null;
      const e = entrada as {
        estado: string;
        ultimo_tipo: string | null;
        ultimo_codigo: string | null;
        proximo_intento_en: number;
        creado_en: string;
        payload: { reporte_id: string; aviso_legal_id: string; consentimiento_hash: string; evidencias: { ruta_storage: string; hash_cliente: string }[] };
      };
      return {
        estado: e.estado,
        ultimo_tipo: e.ultimo_tipo,
        ultimo_codigo: e.ultimo_codigo,
        proximo_intento_en: e.proximo_intento_en,
        creado_en: e.creado_en,
        payload: {
          reporte_id: e.payload.reporte_id,
          aviso_legal_id: e.payload.aviso_legal_id,
          consentimiento_hash: e.payload.consentimiento_hash,
          evidencias: e.payload.evidencias.map((x) => ({ ruta_storage: x.ruta_storage, hash_cliente: x.hash_cliente })),
        },
      };
    } finally {
      bd.close();
    }
  }, reporteId);
}

/**
 * Espera a que la entrada esté `pendiente` con su próximo intento a `margenMs` o más (reloj de la página): durante ese
 * margen ningún temporizador de la cola la envía, así que lo que la prueba haga enseguida no coincide con un envío.
 */
export async function esperarEntradaEnEspera(page: Page, reporteId: string, margenMs = 1500): Promise<void> {
  await expect
    .poll(
      async () => {
        const entrada = await leerEntradaCola(page, reporteId);
        const ahora = await page.evaluate(() => Date.now());
        return entrada?.estado === 'pendiente' && entrada.proximo_intento_en - ahora >= margenMs;
      },
      { message: `la entrada ${reporteId} queda en espera con ${margenMs} ms de margen`, timeout: 30_000, intervals: [100, 250, 500] },
    )
    .toBe(true);
}

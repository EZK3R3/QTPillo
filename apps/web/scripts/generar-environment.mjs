#!/usr/bin/env node
/**
 * Genera src/environments/environment.ts, environment.development.ts, environment.captura.ts y src/index.desarrollo.html a partir
 * de variables PUBLIC_*. Precedencia única (también la usa servir-dist.mjs): la variable del proceso manda sobre
 * apps/web/.env aunque esté vacía (`PUBLIC_API_URL= pnpm … check` aísla un gate); sin ella, el valor de .env; vacío
 * o ausente en ambos, el predeterminado. Sin dependencias.
 *
 * Nunca lee ni escribe secretos: solo la URL y la clave anon/publishable de Supabase, los adaptadores de
 * ingesta y decisión, la URL de la API, el proveedor y la clave pública del CAPTCHA, el intervalo de polling, la
 * superficie del despliegue, los orígenes públicos del portal y del backoffice y el modo de la galería de la captura.
 *
 * Guardas (exit 1):
 * - PUBLIC_SUPABASE_ANON_KEY es una clave pública: un JWT cuyo payload trae `role: anon` o una clave
 *   `sb_publishable_`; `sb_secret_`, un JWT con otro rol o un formato desconocido terminan con exit 1.
 * - src/index.html nunca contiene `http://` ni `unsafe-eval` (DA-30).
 * - PUBLIC_API_URL `https://` debe estar en `connect-src` de src/index.html. Con `http://localhost` o
 *   `http://127.0.0.1` (API local) el origen entra SOLO en src/index.desarrollo.html, que usa la configuración
 *   `development` de angular.json; con `--produccion` (build y check) una API local termina con exit 1.
 * - PUBLIC_MCP_URL (servidor MCP de la consola de integración) sigue exactamente la misma regla que la API:
 *   es otro origen, así que `connect-src` debe autorizarlo aparte. Vacía = transporte MCP deshabilitado.
 * - PUBLIC_CAPTCHA_PROVEEDOR ('' | turnstile) y PUBLIC_CAPTCHA_SITE_KEY van juntas; con clave, los orígenes
 *   del proveedor deben estar en `script-src` y `frame-src` de src/index.html y, sin clave, no deben estar (DA-19).
 * - PUBLIC_DECISION_ADAPTADOR (insert | api): sin definir toma `api` cuando hay PUBLIC_API_URL y, sin ninguna de
 *   las dos, cae en `insert` con aviso para que el build de CI sin API siga en verde; `api` explícito sin
 *   PUBLIC_API_URL es exit 1 (DA-22; la decisión exige la API de custodia: con la migración 50 `insert` falla con
 *   DEC-SOLO-API).
 * - PUBLIC_SUPERFICIE (portal | backoffice | todo, por defecto todo; DA-54): `portal` exige PUBLIC_BACKOFFICE_URL y
 *   `backoffice` exige PUBLIC_PORTAL_URL, ambas un origen `https://` sin ruta (loopback solo sin `--produccion`, como la
 *   API; DA-30) y distintas entre sí. En `todo` son opcionales y, si están, cumplen la misma regla. Navegar al otro
 *   origen con `location.assign` no exige tocar `connect-src` ni `form-action`.
 * - PUBLIC_CAPTURA_GALERIA ('' | demo, por defecto vacía; DA-61): `demo` muestra «Subir desde galería» en la captura
 *   ciudadana; cualquier otro valor es exit 1. Se escribe en src/environments/environment.captura.ts, que solo importa
 *   la captura (chunk lazy): el valor no suma bytes al bundle inicial.
 */
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const raiz = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const rutaEnv = resolve(raiz, '.env');
const rutaIndex = resolve(raiz, 'src', 'index.html');
const rutaIndexDesarrollo = resolve(raiz, 'src', 'index.desarrollo.html');
const rutaIndexBackoffice = resolve(raiz, 'src', 'index.backoffice.html');
const destino = resolve(raiz, 'src', 'environments');

export const PROVEEDORES_CAPTCHA = ['', 'turnstile'];
/** Orígenes que cada proveedor de CAPTCHA necesita en `script-src` y `frame-src` (copia verificada en la web). */
export const ORIGENES_CAPTCHA = { turnstile: ['https://challenges.cloudflare.com'] };
export const ADAPTADORES_INGESTA = ['rpc', 'api'];
export const ADAPTADORES_DECISION = ['insert', 'api'];
/** Superficies de despliegue de la única app (DA-54); `todo` es el predeterminado. */
export const SUPERFICIES = ['portal', 'backoffice', 'todo'];
/** Modos de la galería de la captura (DA-61): vacío = oculta (por defecto); `demo` = botón «Subir desde galería». */
export const MODOS_GALERIA = ['', 'demo'];
export const LOOPBACK = /^http:\/\/(localhost|127\.0\.0\.1)(:\d+)?(\/|$)/i;

/** Parseo mínimo de .env: KEY=valor, comentarios con #, comillas simples o dobles opcionales. */
export function leerEnv(ruta) {
  if (!existsSync(ruta)) return {};
  const valores = {};
  for (const linea of readFileSync(ruta, 'utf8').split(/\r?\n/)) {
    const limpia = linea.trim();
    if (!limpia || limpia.startsWith('#')) continue;
    const igual = limpia.indexOf('=');
    if (igual < 1) continue;
    const clave = limpia.slice(0, igual).trim();
    let valor = limpia.slice(igual + 1).trim();
    if ((valor.startsWith('"') && valor.endsWith('"')) || (valor.startsWith("'") && valor.endsWith("'"))) {
      valor = valor.slice(1, -1);
    }
    valores[clave] = valor;
  }
  return valores;
}

/**
 * Valor de una variable con la precedencia única de los scripts: el proceso manda sobre `.env` (si la variable
 * existe en el proceso, aunque esté vacía, se usa esa); si no, el archivo; vacío en la fuente elegida → `porDefecto`.
 */
export function valorEntorno(clave, { archivo = {}, proceso = {} } = {}, porDefecto = '') {
  const fuente = Object.prototype.hasOwnProperty.call(proceso, clave) ? proceso[clave] : archivo[clave];
  const valor = String(fuente ?? '').trim();
  return valor === '' ? porDefecto : valor;
}

/** Payload de un JWT (segundo segmento en base64url) como objeto; `null` si no es un JWT legible. */
export function payloadJwt(token) {
  const partes = String(token ?? '').split('.');
  if (partes.length !== 3 || partes.some((p) => !/^[A-Za-z0-9_-]+$/.test(p))) return null;
  try {
    const payload = JSON.parse(Buffer.from(partes[1], 'base64url').toString('utf8'));
    return payload && typeof payload === 'object' && !Array.isArray(payload) ? payload : null;
  } catch {
    return null;
  }
}

/**
 * La clave del cliente debe ser pública: `sb_publishable_…` o un JWT con `role = anon`. Una `sb_secret_…`, un JWT
 * con otro rol (`service_role`, `authenticated`) o cualquier otro formato es error. Vacía: sin error (CI sin secretos).
 */
export function validarClaveAnon(clave) {
  const valor = String(clave ?? '').trim();
  if (!valor) return [];
  if (valor.startsWith('sb_secret_')) return ['PUBLIC_SUPABASE_ANON_KEY es una clave secreta (sb_secret_): usa la clave publishable o anon'];
  if (valor.startsWith('sb_publishable_')) return [];
  const payload = payloadJwt(valor);
  if (!payload) return ['PUBLIC_SUPABASE_ANON_KEY no es un JWT legible ni una clave sb_publishable_'];
  if (payload.role !== 'anon') return [`PUBLIC_SUPABASE_ANON_KEY no es la clave anon (role=${JSON.stringify(payload.role ?? null)})`];
  return [];
}

/** Fuentes de una directiva de la CSP declarada en `<meta http-equiv="Content-Security-Policy">`. */
export function fuentesCsp(html, directiva = 'connect-src') {
  for (const etiqueta of html.match(/<meta\b[^>]*>/gi) ?? []) {
    if (!/http-equiv\s*=\s*["']content-security-policy["']/i.test(etiqueta)) continue;
    const contenido = /\bcontent\s*=\s*"([^"]*)"|\bcontent\s*=\s*'([^']*)'/i.exec(etiqueta);
    const politica = contenido?.[1] ?? contenido?.[2] ?? '';
    for (const bloque of politica.split(';')) {
      const [nombre, ...fuentes] = bloque.trim().split(/\s+/);
      if (nombre?.toLowerCase() === directiva) return fuentes;
    }
  }
  return [];
}

/** true si alguna fuente CSP (origen exacto, `*.dominio`, esquema o `*`) cubre `origen`. */
export function origenCubierto(origen, fuentes) {
  const url = new URL(origen);
  for (const fuente of fuentes) {
    if (fuente.startsWith("'")) continue;
    if (fuente === '*') return true;
    if (/^[a-z][a-z0-9+.-]*:$/i.test(fuente)) {
      if (fuente.toLowerCase() === url.protocol) return true;
      continue;
    }
    const m = /^(?:([a-z][a-z0-9+.-]*):\/\/)?(\*\.)?([^:/]+)(?::(\d+|\*))?(?:\/.*)?$/i.exec(fuente);
    if (!m) continue;
    const [, esquema, comodin, host, puerto] = m;
    if (esquema ? `${esquema.toLowerCase()}:` !== url.protocol : url.protocol !== 'https:') continue;
    const hostOk = comodin ? url.hostname.endsWith(`.${host.toLowerCase()}`) : url.hostname === host.toLowerCase();
    const puertoOk = puerto === '*' || (puerto ? puerto === url.port : url.port === '');
    if (hostOk && puertoOk) return true;
  }
  return false;
}

/** true para http://localhost o http://127.0.0.1 (API local, solo desarrollo). */
export function esLoopback(url) {
  return LOOPBACK.test(url ?? '');
}

/** El adaptador de ingesta es válido y, con `api`, hay URL de API. La forma de la URL la revisa `validarApi`. */
export function validarIngesta({ adaptador, apiUrl }) {
  if (!ADAPTADORES_INGESTA.includes(adaptador)) return ["PUBLIC_INGESTA_ADAPTADOR debe ser 'rpc' o 'api'"];
  if (adaptador === 'api' && !apiUrl) return ['PUBLIC_API_URL es obligatoria con PUBLIC_INGESTA_ADAPTADOR=api'];
  return [];
}

/**
 * Forma y CSP de PUBLIC_API_URL. Vacía: nada que revisar. `https://`: su origen debe estar en `connect-src`
 * de src/index.html. Loopback: válida en desarrollo (entra en src/index.desarrollo.html) y prohibida con
 * `produccion` (DA-30). Cualquier otra forma es error.
 */
export function validarApi({ apiUrl, html, produccion = false }) {
  return validarOrigenConectable({ nombre: 'PUBLIC_API_URL', que: 'la API', url: apiUrl, html, produccion });
}

/**
 * Forma y CSP de PUBLIC_MCP_URL (servidor MCP, otro origen que el de la API): misma regla que `validarApi`.
 * Vacía: el transporte MCP de la consola de integración queda deshabilitado con aviso, sin error.
 */
export function validarMcp({ mcpUrl, html, produccion = false }) {
  return validarOrigenConectable({ nombre: 'PUBLIC_MCP_URL', que: 'el servidor MCP', url: mcpUrl, html, produccion });
}

/**
 * Regla común de un origen al que el navegador se CONECTA (`fetch`): vacío no se revisa; `https://` exige su
 * origen en `connect-src` de src/index.html; loopback vale en desarrollo (entra en src/index.desarrollo.html)
 * y termina con exit 1 con `--produccion` (DA-30); cualquier otra forma es error.
 */
export function validarOrigenConectable({ nombre, que, url, html, produccion = false }) {
  if (!url) return [];
  if (!/^https:\/\//i.test(url) && !esLoopback(url)) {
    return [`${nombre} debe empezar por https:// (solo se admite http://localhost o http://127.0.0.1 en desarrollo)`];
  }
  let origen;
  try {
    origen = new URL(url).origin;
  } catch {
    return [`${nombre} no es una URL válida`];
  }
  if (esLoopback(url)) {
    return produccion
      ? [`${nombre}=${url} es un origen local y el build de producción no lo admite (DA-30): usa ng serve o --configuration development, o deja la variable vacía`]
      : [];
  }
  if (!origenCubierto(origen, fuentesCsp(html, 'connect-src'))) {
    return [`Añade ${origen} a connect-src en apps/web/src/index.html antes de usar ${que} ${origen}`];
  }
  return [];
}

/**
 * CAPTCHA (DA-19): proveedor y clave van juntos; con clave, los orígenes del proveedor deben estar en
 * `script-src` y `frame-src` de src/index.html; sin clave, ningún origen de proveedor debe estar.
 */
export function validarCaptcha({ proveedor, clave, html }) {
  if (!PROVEEDORES_CAPTCHA.includes(proveedor)) return ["PUBLIC_CAPTCHA_PROVEEDOR debe ser vacío o 'turnstile'"];
  if (proveedor && !clave) return [`PUBLIC_CAPTCHA_PROVEEDOR=${proveedor} exige PUBLIC_CAPTCHA_SITE_KEY`];
  if (clave && !proveedor) return ['PUBLIC_CAPTCHA_SITE_KEY exige PUBLIC_CAPTCHA_PROVEEDOR'];
  const errores = [];
  for (const [nombre, origenes] of Object.entries(ORIGENES_CAPTCHA)) {
    const exigido = proveedor === nombre;
    for (const origen of origenes) {
      for (const directiva of ['script-src', 'frame-src']) {
        const presente = origenCubierto(origen, fuentesCsp(html, directiva));
        if (exigido && !presente) {
          errores.push(`Añade ${origen} a ${directiva} en apps/web/src/index.html: PUBLIC_CAPTCHA_SITE_KEY está definida para ${nombre}`);
        }
        if (!exigido && presente) {
          errores.push(`Quita ${origen} de ${directiva} en apps/web/src/index.html: la CSP añade el proveedor de CAPTCHA solo con clave`);
        }
      }
    }
  }
  return errores;
}

const AVISO_SIN_API =
  'la decisión exige la API de custodia: con la migración 50 (INSERT directo revocado) insert no registra decisiones y falla con DEC-SOLO-API';

/**
 * Adaptador de decisiones (DA-22). `api` es el predeterminado: sin definir, toma `api` cuando hay PUBLIC_API_URL.
 * Sin definir y sin API cae en `insert` con aviso para no romper el build de CI. `api` explícito sin PUBLIC_API_URL
 * es una mala configuración (un backoffice que no puede decidir): error.
 */
export function validarDecision({ adaptador, apiUrl }) {
  const leido = (adaptador ?? '').trim();
  if (!leido) {
    return apiUrl
      ? { errores: [], avisos: [], adaptador: 'api' }
      : { errores: [], avisos: [`PUBLIC_DECISION_ADAPTADOR sin definir y sin PUBLIC_API_URL: se usa insert (${AVISO_SIN_API})`], adaptador: 'insert' };
  }
  if (!ADAPTADORES_DECISION.includes(leido)) {
    return { errores: ["PUBLIC_DECISION_ADAPTADOR debe ser 'insert' o 'api'"], avisos: [], adaptador: leido };
  }
  if (leido === 'api' && !apiUrl) {
    return { errores: ['PUBLIC_DECISION_ADAPTADOR=api exige PUBLIC_API_URL: define la URL de la API de custodia o deja la variable sin definir'], avisos: [], adaptador: leido };
  }
  return { errores: [], avisos: [], adaptador: leido };
}

/**
 * Origen normalizado (`https://host[:puerto]`, sin barra final) de PUBLIC_BACKOFFICE_URL o PUBLIC_PORTAL_URL, con los
 * errores de forma: `https://` o loopback (este solo sin `produccion`), sin ruta, consulta ni fragmento.
 */
export function validarOrigenSuperficie(nombre, url, produccion = false) {
  const valor = String(url ?? '').trim();
  if (!valor) return { origen: '', errores: [] };
  if (!/^https:\/\//i.test(valor) && !esLoopback(valor)) {
    return { origen: '', errores: [`${nombre} debe empezar por https:// (solo se admite http://localhost o http://127.0.0.1 en desarrollo)`] };
  }
  let u;
  try {
    u = new URL(valor);
  } catch {
    return { origen: '', errores: [`${nombre} no es una URL válida`] };
  }
  if ((u.pathname !== '/' && u.pathname !== '') || u.search || u.hash || u.username || u.password) {
    return { origen: '', errores: [`${nombre} debe ser solo un origen (https://host[:puerto]), sin ruta, consulta ni credenciales: usa ${u.origin}`] };
  }
  if (esLoopback(valor) && produccion) {
    return { origen: '', errores: [`${nombre}=${valor} es un origen local y el build de producción no lo admite (DA-30): usa https:// o --configuration development`] };
  }
  return { origen: u.origin, errores: [] };
}

/**
 * Superficie del despliegue y orígenes cruzados (DA-54). Devuelve los orígenes normalizados que se emiten en el
 * entorno y los errores accionables. `portal` sin backoffice, `backoffice` sin portal o ambos orígenes iguales: error.
 */
export function validarSuperficie({ superficie, backofficeUrl, portalUrl, produccion = false }) {
  const leida = String(superficie ?? '').trim() || 'todo';
  if (!SUPERFICIES.includes(leida)) {
    return { superficie: leida, backofficeUrl: '', portalUrl: '', errores: [`PUBLIC_SUPERFICIE debe ser 'portal', 'backoffice' o 'todo' (llegó ${JSON.stringify(leida)})`] };
  }
  const backoffice = validarOrigenSuperficie('PUBLIC_BACKOFFICE_URL', backofficeUrl, produccion);
  const portal = validarOrigenSuperficie('PUBLIC_PORTAL_URL', portalUrl, produccion);
  const errores = [...backoffice.errores, ...portal.errores];
  if (leida === 'portal' && !String(backofficeUrl ?? '').trim()) {
    errores.push('PUBLIC_SUPERFICIE=portal exige PUBLIC_BACKOFFICE_URL (origen https:// del backoffice): «Ir al backoffice», /backoffice y /entrar salen a ese origen');
  }
  if (leida === 'backoffice' && !String(portalUrl ?? '').trim()) {
    errores.push('PUBLIC_SUPERFICIE=backoffice exige PUBLIC_PORTAL_URL (origen https:// del portal ciudadano): «Ir al portal ciudadano» y «Volver al portal» llevan a ese origen');
  }
  if (backoffice.origen && portal.origen && backoffice.origen === portal.origen) {
    errores.push(`PUBLIC_BACKOFFICE_URL y PUBLIC_PORTAL_URL son el mismo origen (${portal.origen}): con un solo origen usa PUBLIC_SUPERFICIE=todo y deja vacías las dos`);
  }
  return { superficie: leida, backofficeUrl: backoffice.origen, portalUrl: portal.origen, errores };
}

/**
 * Galería de la captura (DA-61): vacía (oculta, el valor por defecto) o `demo`. Un valor desconocido es error con el
 * mensaje de qué hace cada uno; nunca se interpreta como «activada».
 */
export function validarGaleria(valor) {
  const leido = String(valor ?? '').trim();
  if (MODOS_GALERIA.includes(leido)) return [];
  return [
    `PUBLIC_CAPTURA_GALERIA debe ser vacía o 'demo' (llegó ${JSON.stringify(leido)}): 'demo' muestra «Subir desde galería» en la captura ciudadana (reporte con origen galeria); vacía la oculta`,
  ];
}

/** src/index.html de producción: nunca `http://` ni `unsafe-eval` (DA-30, DA-29). */
export function validarIndexProduccion(html) {
  const errores = [];
  if (/http:\/\//i.test(html)) errores.push('apps/web/src/index.html no puede contener http:// (DA-30): la API local entra solo por src/index.desarrollo.html');
  if (/'unsafe-eval'/i.test(html)) errores.push("apps/web/src/index.html no puede contener 'unsafe-eval' (DA-29)");
  return errores;
}

const COMENTARIO_GENERADO =
  '<!-- GENERADO por scripts/generar-environment.mjs a partir de src/index.html: no editar ni versionar. -->';
const COMENTARIO_GENERADO_BACKOFFICE =
  "<!-- GENERADO por scripts/generar-environment.mjs a partir de src/index.html, sin 'wasm-unsafe-eval' (superficie backoffice): no editar ni versionar. -->";

function anadirOrigenConnectSrc(politica, origen) {
  const bloques = politica
    .split(';')
    .map((b) => b.trim())
    .filter(Boolean);
  const indice = bloques.findIndex((b) => /^connect-src(\s|$)/i.test(b));
  if (indice < 0) bloques.push(`connect-src 'self' ${origen}`);
  else if (!origenCubierto(origen, bloques[indice].split(/\s+/).slice(1))) bloques[indice] = `${bloques[indice]} ${origen}`;
  return bloques.join('; ');
}

/**
 * Índice de desarrollo: copia de src/index.html que añade a `connect-src` de la meta CSP los orígenes locales
 * (loopback) de PUBLIC_API_URL y PUBLIC_MCP_URL. Lo usa `configurations.development.index` de angular.json.
 * Acepta una URL suelta o varias; los orígenes `https://` ya deben estar en src/index.html (lo exigen las guardas).
 */
export function generarIndexDesarrollo(html, urls) {
  const conMarca = html.replace(/^(\s*<!doctype html>)/i, `$1\n${COMENTARIO_GENERADO}`);
  const origenes = [...new Set((Array.isArray(urls) ? urls : [urls]).filter((u) => esLoopback(u)).map((u) => new URL(u).origin))];
  if (!origenes.length) return conMarca;
  return conMarca.replace(/<meta\b[^>]*>/gi, (etiqueta) => {
    if (!/http-equiv\s*=\s*["']content-security-policy["']/i.test(etiqueta)) return etiqueta;
    return etiqueta.replace(/(\bcontent\s*=\s*")([^"]*)(")/i, (_, antes, politica, despues) => {
      const conOrigenes = origenes.reduce((acumulada, origen) => anadirOrigenConnectSrc(acumulada, origen), politica);
      return `${antes}${conOrigenes}${despues}`;
    });
  });
}

/**
 * Índice de la superficie `backoffice` (A-06): el mismo que el de desarrollo (src/index.html más los orígenes loopback
 * que admita el modo) sin `'wasm-unsafe-eval'` en la meta CSP. El backoffice no ejecuta WebAssembly (el detector de
 * vehículos es de la captura ciudadana), así que su documento queda protegido aunque el hosting no envíe la cabecera
 * CSP. Lo usa `configurations.backoffice.index` de angular.json; `portal` y `todo` siguen con src/index.html.
 */
export function generarIndexBackoffice(htmlDesarrollo) {
  const sinMarca = htmlDesarrollo.replace(COMENTARIO_GENERADO, COMENTARIO_GENERADO_BACKOFFICE);
  return sinMarca.replace(/<meta\b[^>]*>/gi, (etiqueta) => {
    if (!/http-equiv\s*=\s*["']content-security-policy["']/i.test(etiqueta)) return etiqueta;
    return etiqueta.replace(/(\bcontent\s*=\s*")([^"]*)(")/i, (_, antes, politica, despues) => {
      const bloques = politica
        .split(';')
        .map((b) => b.trim())
        .filter(Boolean)
        .map((b) => (/^script-src(\s|$)/i.test(b) ? b.split(/\s+/).filter((f) => f.toLowerCase() !== "'wasm-unsafe-eval'").join(' ') : b));
      return `${antes}${bloques.join('; ')}${despues}`;
    });
  });
}

/**
 * environment.captura.ts: lo que solo lee la captura ciudadana. Vive fuera de environment.ts para que el valor viaje
 * en el chunk lazy de `/reportar` y no en el bundle inicial. Igual en producción y en desarrollo.
 */
export function cuerpoCaptura(capturaGaleria) {
  return `// GENERADO por scripts/generar-environment.mjs — no editar ni versionar.
// Fuente: PUBLIC_CAPTURA_GALERIA. Solo lo importa la captura (chunk lazy), nunca el bundle inicial.
import type { EntornoCaptura } from './environment.tipo';

export const entornoCaptura: EntornoCaptura = {
  capturaGaleria: ${JSON.stringify(capturaGaleria)},
};
`;
}

function principal(argumentos) {
  const produccion = argumentos.includes('--produccion');
  const archivo = leerEnv(rutaEnv);
  const leer = (clave, porDefecto = '') => valorEntorno(clave, { archivo, proceso: process.env }, porDefecto);

  const prohibidas = Object.keys({ ...archivo, ...process.env }).filter((k) =>
    /SERVICE_ROLE|DB_URL|SECRET|PRIVATE/i.test(k) && /^PUBLIC_/.test(k),
  );
  if (prohibidas.length) {
    console.error(`generar-environment: variables PUBLIC_* con nombre de secreto: ${prohibidas.join(', ')}`);
    process.exit(1);
  }

  const supabaseUrl = leer('PUBLIC_SUPABASE_URL');
  const supabaseAnonKey = leer('PUBLIC_SUPABASE_ANON_KEY');
  const ingestaAdaptador = leer('PUBLIC_INGESTA_ADAPTADOR', 'rpc');
  const apiUrl = leer('PUBLIC_API_URL');
  const mcpUrl = leer('PUBLIC_MCP_URL').replace(/\/+$/, '');
  const pollingMs = Number.parseInt(leer('PUBLIC_POLLING_MS', '30000'), 10);
  const captchaProveedor = leer('PUBLIC_CAPTCHA_PROVEEDOR');
  const captchaSiteKey = leer('PUBLIC_CAPTCHA_SITE_KEY');
  // Sin definir: `api` cuando hay API, `insert` con aviso cuando no (validarDecision).
  const decisionLeido = leer('PUBLIC_DECISION_ADAPTADOR', '');
  const capturaGaleria = leer('PUBLIC_CAPTURA_GALERIA');
  const html = existsSync(rutaIndex) ? readFileSync(rutaIndex, 'utf8') : '';
  const superficie = validarSuperficie({
    superficie: leer('PUBLIC_SUPERFICIE', 'todo'),
    backofficeUrl: leer('PUBLIC_BACKOFFICE_URL'),
    portalUrl: leer('PUBLIC_PORTAL_URL'),
    produccion,
  });

  const errores = [];
  const avisos = [];
  if (supabaseUrl && !/^https:\/\//.test(supabaseUrl)) errores.push('PUBLIC_SUPABASE_URL debe empezar por https://');
  errores.push(...validarClaveAnon(supabaseAnonKey));
  if (!Number.isFinite(pollingMs) || pollingMs < 1000) errores.push('PUBLIC_POLLING_MS debe ser un entero >= 1000');
  errores.push(...validarIndexProduccion(html));
  errores.push(...validarIngesta({ adaptador: ingestaAdaptador, apiUrl }));
  errores.push(...validarApi({ apiUrl, html, produccion }));
  errores.push(...validarMcp({ mcpUrl, html, produccion }));
  errores.push(...validarCaptcha({ proveedor: captchaProveedor, clave: captchaSiteKey, html }));
  const decision = validarDecision({ adaptador: decisionLeido, apiUrl });
  errores.push(...decision.errores);
  errores.push(...superficie.errores);
  errores.push(...validarGaleria(capturaGaleria));
  avisos.push(...decision.avisos);
  if (errores.length) {
    for (const e of errores) console.error(`generar-environment: ${e}`);
    process.exit(1);
  }

  const cuerpo = (esProduccion) => `// GENERADO por scripts/generar-environment.mjs — no editar ni versionar.
// Fuente: apps/web/.env (o variables PUBLIC_* del entorno). Solo valores públicos.
import type { Environment } from './environment.tipo';

export const environment: Environment = {
  produccion: ${esProduccion},
  supabaseUrl: ${JSON.stringify(supabaseUrl)},
  supabaseAnonKey: ${JSON.stringify(supabaseAnonKey)},
  ingestaAdaptador: ${JSON.stringify(ingestaAdaptador)},
  apiUrl: ${JSON.stringify(apiUrl)},
  pollingMs: ${pollingMs},
  captchaProveedor: ${JSON.stringify(captchaProveedor)},
  captchaSiteKey: ${JSON.stringify(captchaSiteKey)},
  decisionAdaptador: ${JSON.stringify(decision.adaptador)},
  superficie: ${JSON.stringify(superficie.superficie)},
  backofficeUrl: ${JSON.stringify(superficie.backofficeUrl)},
  portalUrl: ${JSON.stringify(superficie.portalUrl)},
  mcpUrl: ${JSON.stringify(mcpUrl)},
};
`;

  mkdirSync(destino, { recursive: true });
  writeFileSync(resolve(destino, 'environment.ts'), cuerpo(true), 'utf8');
  writeFileSync(resolve(destino, 'environment.development.ts'), cuerpo(false), 'utf8');
  writeFileSync(resolve(destino, 'environment.captura.ts'), cuerpoCaptura(capturaGaleria), 'utf8');
  const indexDesarrollo = generarIndexDesarrollo(html, [apiUrl, mcpUrl]);
  writeFileSync(rutaIndexDesarrollo, indexDesarrollo, 'utf8');
  writeFileSync(rutaIndexBackoffice, generarIndexBackoffice(indexDesarrollo), 'utf8');

  for (const aviso of avisos) console.warn(`generar-environment: AVISO: ${aviso}`);
  const origen = existsSync(rutaEnv) ? 'variables del proceso y apps/web/.env (el proceso manda)' : 'variables del proceso';
  console.log(
    `generar-environment: environment.ts, environment.development.ts, environment.captura.ts, index.desarrollo.html e index.backoffice.html escritos desde ${origen} ` +
      `(supabaseUrl ${supabaseUrl ? 'definida' : 'VACÍA'}, anonKey ${supabaseAnonKey ? 'definida' : 'VACÍA'}, ` +
      `ingesta=${ingestaAdaptador}, decision=${decision.adaptador}, api=${apiUrl ? (esLoopback(apiUrl) ? 'loopback (solo desarrollo)' : 'definida') : 'sin definir'}, ` +
      `captcha=${captchaSiteKey ? captchaProveedor : 'desactivado'}, superficie=${superficie.superficie}, ` +
      `galeria=${capturaGaleria || 'oculta'}, ` +
      `mcp=${mcpUrl ? (esLoopback(mcpUrl) ? 'loopback (solo desarrollo)' : 'definido') : 'sin definir'}, ` +
      `pollingMs=${pollingMs}${produccion ? ', modo producción' : ''}).`,
  );
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  principal(process.argv.slice(2));
}

#!/usr/bin/env node
/**
 * Genera src/environments/environment.ts y environment.development.ts a partir de
 * variables PUBLIC_* (apps/web/.env si existe, después process.env). Sin dependencias.
 *
 * Nunca lee ni escribe secretos: solo la URL y la clave anon/publishable de Supabase,
 * el adaptador de ingesta, la URL de la API y el intervalo de polling.
 *
 * Guarda de CSP: con PUBLIC_INGESTA_ADAPTADOR=api, el origen de PUBLIC_API_URL debe estar en
 * `connect-src` de src/index.html; si no, el navegador bloquearía el POST /v1/reportes.
 */
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const raiz = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const rutaEnv = resolve(raiz, '.env');
const rutaIndex = resolve(raiz, 'src', 'index.html');
const destino = resolve(raiz, 'src', 'environments');

/** Parseo mínimo de .env: KEY=valor, comentarios con #, comillas simples o dobles opcionales. */
function leerEnv(ruta) {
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

const LOOPBACK = /^http:\/\/(localhost|127\.0\.0\.1)(:\d+)?(\/|$)/i;

/**
 * Errores de la configuración de ingesta. Con `rpc` solo se exige https si hay URL de API.
 * Con `api`: URL obligatoria, https (o http://localhost / http://127.0.0.1 para desarrollo local) y
 * su origen presente en `connect-src` de index.html.
 */
export function validarIngesta({ adaptador, apiUrl, html }) {
  const errores = [];
  if (!['rpc', 'api'].includes(adaptador)) return ["PUBLIC_INGESTA_ADAPTADOR debe ser 'rpc' o 'api'"];
  if (adaptador !== 'api') {
    if (apiUrl && !/^https:\/\//.test(apiUrl)) errores.push('PUBLIC_API_URL debe empezar por https://');
    return errores;
  }
  if (!apiUrl) return ['PUBLIC_API_URL es obligatoria con PUBLIC_INGESTA_ADAPTADOR=api'];
  if (!/^https:\/\//i.test(apiUrl) && !LOOPBACK.test(apiUrl)) {
    return ['PUBLIC_API_URL debe empezar por https:// (solo se admite http://localhost o http://127.0.0.1 en desarrollo)'];
  }
  let origen;
  try {
    origen = new URL(apiUrl).origin;
  } catch {
    return ['PUBLIC_API_URL no es una URL válida'];
  }
  if (!origenCubierto(origen, fuentesCsp(html, 'connect-src'))) {
    errores.push(`Añade ${origen} a connect-src en apps/web/src/index.html antes de usar el adaptador api`);
  }
  return errores;
}

function principal() {
  const archivo = leerEnv(rutaEnv);
  const leer = (clave, porDefecto = '') => {
    const valor = archivo[clave] ?? process.env[clave] ?? porDefecto;
    return String(valor).trim();
  };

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
  const pollingMs = Number.parseInt(leer('PUBLIC_POLLING_MS', '30000'), 10);

  const errores = [];
  if (supabaseUrl && !/^https:\/\//.test(supabaseUrl)) errores.push('PUBLIC_SUPABASE_URL debe empezar por https://');
  errores.push(...validarIngesta({ adaptador: ingestaAdaptador, apiUrl, html: existsSync(rutaIndex) ? readFileSync(rutaIndex, 'utf8') : '' }));
  if (!Number.isFinite(pollingMs) || pollingMs < 1000) errores.push('PUBLIC_POLLING_MS debe ser un entero >= 1000');
  if (/service_role/i.test(supabaseAnonKey)) errores.push('PUBLIC_SUPABASE_ANON_KEY parece una clave service_role');
  if (errores.length) {
    for (const e of errores) console.error(`generar-environment: ${e}`);
    process.exit(1);
  }

  const cuerpo = (produccion) => `// GENERADO por scripts/generar-environment.mjs — no editar ni versionar.
// Fuente: apps/web/.env (o variables PUBLIC_* del entorno). Solo valores públicos.
import type { Environment } from './environment.tipo';

export const environment: Environment = {
  produccion: ${produccion},
  supabaseUrl: ${JSON.stringify(supabaseUrl)},
  supabaseAnonKey: ${JSON.stringify(supabaseAnonKey)},
  ingestaAdaptador: ${JSON.stringify(ingestaAdaptador)},
  apiUrl: ${JSON.stringify(apiUrl)},
  pollingMs: ${pollingMs},
};
`;

  mkdirSync(destino, { recursive: true });
  writeFileSync(resolve(destino, 'environment.ts'), cuerpo(true), 'utf8');
  writeFileSync(resolve(destino, 'environment.development.ts'), cuerpo(false), 'utf8');

  const origen = existsSync(rutaEnv) ? 'apps/web/.env' : 'variables del proceso';
  console.log(
    `generar-environment: environment.ts y environment.development.ts escritos desde ${origen} ` +
      `(supabaseUrl ${supabaseUrl ? 'definida' : 'VACÍA'}, anonKey ${supabaseAnonKey ? 'definida' : 'VACÍA'}, ` +
      `ingesta=${ingestaAdaptador}, pollingMs=${pollingMs}).`,
  );
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  principal();
}

/**
 * Servidor estático mínimo (solo node:http, sin dependencias) para el gate de producción
 * `pnpm --filter web e2e:produccion`: sirve `dist/web/browser` tal como sale de `ng build` con las
 * cabeceras de `cabeceras-hosting.mjs` para la superficie de `PUBLIC_SUPERFICIE` (DA-54; el proceso manda sobre
 * apps/web/.env) y fallback SPA a index.html. Escucha solo en 127.0.0.1.
 *
 * Uso: node scripts/servir-dist.mjs [--puerto 4321]
 */
import { existsSync } from 'node:fs';
import { readFile, stat } from 'node:fs/promises';
import { createServer } from 'node:http';
import { extname, join, resolve, sep } from 'node:path';
import { fileURLToPath } from 'node:url';

import { cabecerasHosting, robotsDeSuperficie } from './cabeceras-hosting.mjs';
import { ORIGENES_CAPTCHA, leerEnv, valorEntorno } from './generar-environment.mjs';

const RAIZ_WEB = resolve(fileURLToPath(new URL('..', import.meta.url)));
const DIST = join(RAIZ_WEB, 'dist', 'web', 'browser');
const INDICE = join(DIST, 'index.html');

const TIPOS = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.mjs': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.webmanifest': 'application/manifest+json; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.ico': 'image/x-icon',
  '.txt': 'text/plain; charset=utf-8',
  // Tipografía del propio origen (@fontsource): woff2 y su respaldo woff con su tipo registrado (RFC 8081).
  '.woff2': 'font/woff2',
  '.woff': 'font/woff',
  // Detector de la captura: el wasm con su tipo para que WebAssembly.instantiateStreaming no caiga al respaldo.
  '.wasm': 'application/wasm',
  '.tflite': 'application/octet-stream',
};

const argumentos = process.argv.slice(2);
const indicePuerto = argumentos.indexOf('--puerto');
const puerto = Number(indicePuerto >= 0 ? argumentos[indicePuerto + 1] : 4321);

if (!existsSync(INDICE)) {
  console.error('servir-dist: falta dist/web/browser/index.html; ejecuta antes pnpm --filter web build');
  process.exit(1);
}

// Misma precedencia que generar-environment.mjs: el proceso manda sobre apps/web/.env.
const fuentes = { archivo: leerEnv(join(RAIZ_WEB, '.env')), proceso: process.env };
const variable = (clave) => valorEntorno(clave, fuentes);
const captchaOrigenes = variable('PUBLIC_CAPTCHA_SITE_KEY') ? ORIGENES_CAPTCHA[variable('PUBLIC_CAPTCHA_PROVEEDOR')] ?? [] : [];
const superficie = variable('PUBLIC_SUPERFICIE') || 'todo';
const cabeceras = cabecerasHosting({
  superficie,
  supabaseUrl: variable('PUBLIC_SUPABASE_URL'),
  apiUrl: variable('PUBLIC_API_URL'),
  mcpUrl: variable('PUBLIC_MCP_URL'),
  captchaOrigenes,
});

const robots = robotsDeSuperficie(superficie);

async function resolverArchivo(rutaUrl) {
  const candidato = resolve(DIST, `.${rutaUrl}`);
  // Nada fuera de dist/web/browser (../ codificado incluido).
  if (candidato !== DIST && !candidato.startsWith(DIST + sep)) return null;
  try {
    if ((await stat(candidato)).isFile()) return candidato;
  } catch {
    /* no existe */
  }
  // Fallback SPA solo para rutas de la app (sin extensión): /infracciones, /verificar/QTP-…
  return extname(rutaUrl) ? null : INDICE;
}

const servidor = createServer(async (peticion, respuesta) => {
  let rutaUrl;
  try {
    rutaUrl = decodeURIComponent(new URL(peticion.url ?? '/', 'http://127.0.0.1').pathname);
  } catch {
    respuesta.writeHead(400).end();
    return;
  }
  // Superficie sin indexar (backoffice): su robots.txt reemplaza al de dist, igual que en nginx (generar-nginx.mjs).
  if (rutaUrl === '/robots.txt' && robots) {
    respuesta.writeHead(200, { ...cabeceras, 'Content-Type': 'text/plain; charset=utf-8', 'Cache-Control': 'no-store' });
    respuesta.end(peticion.method === 'HEAD' ? undefined : robots);
    return;
  }
  const archivo = rutaUrl === '/' ? INDICE : await resolverArchivo(rutaUrl);
  if (!archivo) {
    respuesta.writeHead(404, { ...cabeceras, 'Content-Type': 'text/plain; charset=utf-8' }).end('No encontrado');
    return;
  }
  const cuerpo = await readFile(archivo);
  respuesta.writeHead(200, {
    ...cabeceras,
    'Content-Type': TIPOS[extname(archivo)] ?? 'application/octet-stream',
    'Cache-Control': 'no-store',
  });
  respuesta.end(peticion.method === 'HEAD' ? undefined : cuerpo);
});

servidor.listen(puerto, '127.0.0.1', () => {
  console.log(`servir-dist: dist/web/browser en http://127.0.0.1:${puerto} (superficie ${superficie})`);
});

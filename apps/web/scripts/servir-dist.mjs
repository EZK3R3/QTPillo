/**
 * Servidor estático mínimo (solo node:http, sin dependencias) para el gate de producción
 * `pnpm --filter web e2e:produccion`: sirve `dist/web/browser` tal como sale de `ng build` con las
 * cabeceras de `cabeceras-hosting.mjs` y fallback SPA a index.html. Escucha solo en 127.0.0.1.
 *
 * Uso: node scripts/servir-dist.mjs [--puerto 4321]
 */
import { existsSync, readFileSync } from 'node:fs';
import { readFile, stat } from 'node:fs/promises';
import { createServer } from 'node:http';
import { extname, join, resolve, sep } from 'node:path';
import { fileURLToPath } from 'node:url';

import { cabecerasHosting } from './cabeceras-hosting.mjs';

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
};

function leerEnv(ruta) {
  if (!existsSync(ruta)) return {};
  const valores = {};
  for (const linea of readFileSync(ruta, 'utf8').split(/\r?\n/)) {
    const limpia = linea.trim();
    const igual = limpia.indexOf('=');
    if (!limpia || limpia.startsWith('#') || igual < 1) continue;
    valores[limpia.slice(0, igual).trim()] = limpia.slice(igual + 1).trim().replace(/^['"]|['"]$/g, '');
  }
  return valores;
}

const argumentos = process.argv.slice(2);
const indicePuerto = argumentos.indexOf('--puerto');
const puerto = Number(indicePuerto >= 0 ? argumentos[indicePuerto + 1] : 4321);

if (!existsSync(INDICE)) {
  console.error('servir-dist: falta dist/web/browser/index.html; ejecuta antes pnpm --filter web build');
  process.exit(1);
}

const env = { ...leerEnv(join(RAIZ_WEB, '.env')), ...process.env };
const cabeceras = cabecerasHosting({ supabaseUrl: env.PUBLIC_SUPABASE_URL, apiUrl: env.PUBLIC_API_URL });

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
  console.log(`servir-dist: dist/web/browser en http://127.0.0.1:${puerto}`);
});

#!/usr/bin/env node
/**
 * Configuración de nginx con la que el contenedor web de producción (`infra/contenedores/web.Dockerfile`) sirve
 * `dist/web/browser`. Las cabeceras salen de `cabeceras-hosting.mjs` para la superficie de `PUBLIC_SUPERFICIE`, la
 * misma fuente que usa `servir-dist.mjs` en el gate `e2e:produccion` (docs/arquitectura/web.md §10). El fallback SPA
 * es el mismo: una ruta sin extensión devuelve index.html y un archivo con extensión que no existe responde 404.
 *
 * Caché: index.html, el service worker y el manifiesto se revalidan siempre (el service worker de Angular decide
 * qué versión sirve); lo que lleva hash de contenido en el nombre es inmutable: los bundles y chunks de esbuild
 * (`main-XXXXXXXX.js`, `chunk-XXXXXXXX.js`, `styles-XXXXXXXX.css`: 8 o más caracteres de `[A-Za-z0-9_-]`) y las fuentes que
 * el build copia a `media/` con su hash (`lato-latin-400-normal-XXXXXXXX.woff2`); el resto, una hora.
 *
 * robots: en la superficie `backoffice` `/robots.txt` responde `ROBOTS_BACKOFFICE` (todo prohibido) en lugar del archivo
 * de `dist`, que es el del portal; con las mismas cabeceras (incluida `X-Robots-Tag`).
 *
 * Uso: node scripts/generar-nginx.mjs --salida <archivo.conf> [--puerto 8080]
 */
import { writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

import { cabecerasHosting, robotsDeSuperficie } from './cabeceras-hosting.mjs';
import { ORIGENES_CAPTCHA, leerEnv, valorEntorno } from './generar-environment.mjs';

const NOMBRE_CABECERA = /^[A-Za-z0-9-]+$/;

/** Bundles y chunks de esbuild con hash de contenido (`nombre-HASH.js|css`; el hash usa `[A-Za-z0-9_-]`). */
export const REGEX_INMUTABLE = '~-[A-Za-z0-9_-]{8,}\\.(js|css)$';
/** Fuentes que el build copia a `media/` con su hash (`lato-latin-400-normal-HASH.woff2`). */
export const REGEX_FUENTES_INMUTABLES = '~^/media/.+-[A-Za-z0-9_-]{8,}\\.woff2?$';

/** `location` exacta de `/robots.txt` con el texto dado (sin `add_header`: hereda las cabeceras del server). */
function locationRobots(robots) {
  if (/["$\\]/.test(robots)) throw new Error('generar-nginx: robots.txt contiene comillas, $ o barras invertidas');
  const literal = robots.replace(/\r?\n/g, '\\n');
  return `
  # Superficie sin indexar: este robots.txt reemplaza al de dist (el del portal).
  location = /robots.txt {
    default_type text/plain;
    return 200 "${literal}";
  }
`;
}

/**
 * Bloque `map` + `server` de nginx (va en conf.d, dentro de `http`). Lanza si una cabecera no se puede escribir tal cual.
 * `robots` (opcional) es el texto de `/robots.txt` que reemplaza al archivo de `dist`.
 */
export function configuracionNginx({ cabeceras, puerto = 8080, robots = null }) {
  const lineas = Object.entries(cabeceras).map(([nombre, valor]) => {
    if (!NOMBRE_CABECERA.test(nombre)) throw new Error(`generar-nginx: nombre de cabecera inválido ${JSON.stringify(nombre)}`);
    // nginx interpola `$` y termina la cadena en `"`: una cabecera así no se puede copiar literal.
    if (/["$\\\r\n]/.test(valor)) throw new Error(`generar-nginx: ${nombre} contiene comillas, $ o saltos de línea`);
    return `  add_header ${nombre} "${valor}" always;`;
  });
  return `# GENERADO por apps/web/scripts/generar-nginx.mjs desde cabeceras-hosting.mjs: no editar.
map $uri $qx_cache {
  default                                                                     "public, max-age=3600";
  "~^/(index\\.html|ngsw\\.json|ngsw-worker\\.js|safety-worker\\.js|worker-basic\\.min\\.js|manifest\\.webmanifest)$"  "no-cache";
  "${REGEX_INMUTABLE}"                                          "public, max-age=31536000, immutable";
  "${REGEX_FUENTES_INMUTABLES}"                               "public, max-age=31536000, immutable";
}

server {
  listen ${puerto};
  server_name _;
  root /usr/share/nginx/html;
  server_tokens off;
  charset utf-8;

  gzip on;
  gzip_vary on;
  gzip_min_length 1024;
  gzip_types text/plain text/css text/javascript application/javascript application/json application/manifest+json image/svg+xml application/wasm;

${lineas.join('\n')}
  add_header Cache-Control $qx_cache always;

${robots ? locationRobots(robots) : ''}
  # mime.types de nginx no declara el manifiesto de la PWA. Va antes que la genérica: gana la primera regex.
  location ~ \\.webmanifest$ {
    types { }
    default_type application/manifest+json;
    try_files $uri =404;
  }

  # Archivos con extensión: existen o 404 (sin fallback a index.html).
  location ~ \\.[^/]+$ {
    try_files $uri =404;
  }

  # Rutas de la app (sin extensión): /, /reportar, /verificar/QTP-…
  location / {
    try_files $uri /index.html;
  }
}
`;
}

function leerArgumento(argumentos, nombre) {
  const i = argumentos.indexOf(nombre);
  return i >= 0 ? argumentos[i + 1] : undefined;
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const argumentos = process.argv.slice(2);
  const salida = leerArgumento(argumentos, '--salida');
  if (!salida) {
    console.error('uso: node scripts/generar-nginx.mjs --salida <archivo.conf> [--puerto 8080]');
    process.exit(2);
  }
  const raizWeb = resolve(fileURLToPath(new URL('..', import.meta.url)));
  // Misma precedencia que generar-environment.mjs y servir-dist.mjs: el proceso manda sobre apps/web/.env.
  const fuentes = { archivo: leerEnv(join(raizWeb, '.env')), proceso: process.env };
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
  const puerto = Number(leerArgumento(argumentos, '--puerto') ?? 8080);
  writeFileSync(salida, configuracionNginx({ cabeceras, puerto, robots: robotsDeSuperficie(superficie) }), 'utf8');
  console.log(`generar-nginx: ${salida} (superficie ${superficie}, puerto ${puerto})`);
}

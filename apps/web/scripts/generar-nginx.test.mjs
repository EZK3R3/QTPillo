import assert from 'node:assert/strict';
import { test } from 'node:test';

import { cabecerasHosting, robotsDeSuperficie } from './cabeceras-hosting.mjs';
import { REGEX_FUENTES_INMUTABLES, REGEX_INMUTABLE, configuracionNginx } from './generar-nginx.mjs';

const SUPABASE = 'https://abcdefgh.supabase.co';

/** Valor de cada `add_header <nombre> "<valor>" always;` del bloque server. */
function cabecerasDe(conf) {
  const mapa = new Map();
  for (const [, nombre, valor] of conf.matchAll(/^\s*add_header\s+(\S+)\s+"([^"]*)"\s+always;$/gm)) mapa.set(nombre, valor);
  return mapa;
}

test('nginx: envía todas las cabeceras de cabeceras-hosting.mjs, con always, para cada superficie', () => {
  for (const superficie of ['portal', 'backoffice', 'todo']) {
    const cabeceras = cabecerasHosting({ superficie, supabaseUrl: SUPABASE, apiUrl: 'https://api.qtpillo.example' });
    const enviadas = cabecerasDe(configuracionNginx({ cabeceras }));
    for (const [nombre, valor] of Object.entries(cabeceras)) {
      assert.equal(enviadas.get(nombre), valor, `${superficie}: ${nombre}`);
    }
  }
});

test('nginx: el portal compila WebAssembly y usa cámara; el backoffice no', () => {
  const portal = cabecerasDe(configuracionNginx({ cabeceras: cabecerasHosting({ superficie: 'portal', supabaseUrl: SUPABASE }) }));
  const backoffice = cabecerasDe(configuracionNginx({ cabeceras: cabecerasHosting({ superficie: 'backoffice', supabaseUrl: SUPABASE }) }));
  assert.match(portal.get('Content-Security-Policy'), /script-src 'self' 'wasm-unsafe-eval'/);
  assert.match(portal.get('Permissions-Policy'), /camera=\(self\)/);
  assert.doesNotMatch(backoffice.get('Content-Security-Policy'), /wasm-unsafe-eval/);
  assert.match(backoffice.get('Permissions-Policy'), /camera=\(\)/);
});

test('nginx: mismo fallback SPA que servir-dist (sin extensión → index.html; con extensión inexistente → 404)', () => {
  const conf = configuracionNginx({ cabeceras: cabecerasHosting({ supabaseUrl: SUPABASE }) });
  assert.match(conf, /location ~ \\\.\[\^\/\]\+\$ \{\s*try_files \$uri =404;/);
  assert.match(conf, /location \/ \{\s*try_files \$uri \/index\.html;/);
  assert.match(conf, /listen 8080;/);
  assert.match(conf, /server_tokens off;/);
});

test('nginx: tipos que mime.types no trae y caché que no congela index.html ni el service worker', () => {
  const conf = configuracionNginx({ cabeceras: cabecerasHosting({ supabaseUrl: SUPABASE }), puerto: 9090 });
  assert.match(conf, /listen 9090;/);
  assert.match(conf, /default_type application\/manifest\+json;/);
  assert.match(conf, /index\\\.html\|ngsw\\\.json\|ngsw-worker\\\.js/);
  assert.match(conf, /"no-cache"/);
  assert.match(conf, /immutable/);
  assert.match(conf, /add_header Cache-Control \$qx_cache always;/);
});

test('nginx: toda regex del map va entre comillas (nginx corta en `{` sin comillas: [emerg] unexpected "{")', () => {
  const conf = configuracionNginx({ cabeceras: cabecerasHosting({ supabaseUrl: SUPABASE }) });
  const mapa = /map \$uri \$qx_cache \{([\s\S]*?)\n\}/.exec(conf)[1];
  const regex = mapa.split('\n').map((l) => l.trim()).filter((l) => l && !l.startsWith('default'));
  assert.ok(regex.length >= 2);
  for (const linea of regex) assert.match(linea, /^"~[^"]+"\s+"[^"]+";$/, linea);
});

test('nginx: rechaza valores que romperían la sintaxis o se interpolarían', () => {
  assert.throws(() => configuracionNginx({ cabeceras: { 'X-Prueba': 'con "comillas"' } }), /comillas|\$/);
  assert.throws(() => configuracionNginx({ cabeceras: { 'X-Prueba': 'con $variable' } }), /comillas|\$/);
  assert.throws(() => configuracionNginx({ cabeceras: { 'X Prueba': 'ok' } }), /nombre/);
});

/** RegExp de JavaScript equivalente a una regex del map de nginx (`~patrón`). */
const regexNginx = (patron) => new RegExp(patron.replace(/^~/, ''));

test('nginx: inmutables los bundles y chunks de esbuild (hash con minúsculas, _ y -) y las fuentes de media/ con hash', () => {
  const conf = configuracionNginx({ cabeceras: cabecerasHosting({ supabaseUrl: SUPABASE }) });
  assert.ok(conf.includes(`"${REGEX_INMUTABLE}"`));
  assert.ok(conf.includes(`"${REGEX_FUENTES_INMUTABLES}"`));
  const bundles = regexNginx(REGEX_INMUTABLE);
  const fuentes = regexNginx(REGEX_FUENTES_INMUTABLES);
  for (const ruta of ['/main-ABCD1234.js', '/chunk-a1b2_c3d.js', '/chunk-Zx_9-qWe.js', '/styles-k3j-2h_Q.css', '/polyfills-ABCDEFGHIJ.js']) {
    assert.ok(bundles.test(ruta), ruta);
  }
  for (const ruta of ['/ngsw-worker.js', '/safety-worker.js', '/worker-basic.min.js', '/index.html', '/mediapipe/wasm/vision_wasm_internal.js', '/chunk-abc.js']) {
    assert.ok(!bundles.test(ruta), ruta);
  }
  assert.ok(fuentes.test('/media/lato-latin-400-normal-AbC_12-z.woff2'));
  assert.ok(fuentes.test('/media/jetbrains-mono-latin-400-normal-ABCDEFGH.woff'));
  assert.ok(!fuentes.test('/fuentes/lato-latin-400-normal-ABCDEFGH.woff2'));
  assert.ok(!fuentes.test('/media/logo.svg'));
});

test('nginx: el backoffice sirve su propio robots.txt (todo prohibido) sin perder las cabeceras; portal y todo, el de dist', () => {
  const backoffice = configuracionNginx({ cabeceras: cabecerasHosting({ superficie: 'backoffice', supabaseUrl: SUPABASE }), robots: robotsDeSuperficie('backoffice') });
  const bloque = /location = \/robots\.txt \{([\s\S]*?)\n {2}\}/.exec(backoffice);
  assert.ok(bloque, 'location = /robots.txt');
  assert.match(bloque[1], /default_type text\/plain;/);
  // nginx convierte `\n` de la cadena en salto de línea: el archivo de configuración lleva la barra literal.
  assert.match(bloque[1], /return 200 "User-agent: \*\\nDisallow: \/\\n";/);
  // Sin add_header propio: hereda las del server (nginx no mezcla niveles).
  assert.doesNotMatch(bloque[1], /add_header/);
  assert.equal(cabecerasDe(backoffice).get('X-Robots-Tag'), 'noindex, nofollow');
  // Va antes de la regex genérica de archivos con extensión (las location exactas ganan igual; el orden ayuda a leer).
  assert.ok(backoffice.indexOf('location = /robots.txt') < backoffice.indexOf('location ~ \\.[^/]+$'));
  for (const superficie of ['portal', 'todo']) {
    const conf = configuracionNginx({ cabeceras: cabecerasHosting({ superficie, supabaseUrl: SUPABASE }), robots: robotsDeSuperficie(superficie) });
    assert.doesNotMatch(conf, /location = \/robots\.txt/);
    assert.equal(cabecerasDe(conf).get('X-Robots-Tag'), undefined);
  }
  assert.throws(() => configuracionNginx({ cabeceras: {}, robots: 'con "comillas"' }), /robots/);
});

test('nginx: COOP y CORP same-origin salen con always en todas las superficies', () => {
  for (const superficie of ['portal', 'backoffice', 'todo']) {
    const enviadas = cabecerasDe(configuracionNginx({ cabeceras: cabecerasHosting({ superficie, supabaseUrl: SUPABASE }) }));
    assert.equal(enviadas.get('Cross-Origin-Opener-Policy'), 'same-origin', superficie);
    assert.equal(enviadas.get('Cross-Origin-Resource-Policy'), 'same-origin', superficie);
  }
});


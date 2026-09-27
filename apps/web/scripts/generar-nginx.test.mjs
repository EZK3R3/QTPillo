import assert from 'node:assert/strict';
import { test } from 'node:test';

import { cabecerasHosting } from './cabeceras-hosting.mjs';
import { configuracionNginx } from './generar-nginx.mjs';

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

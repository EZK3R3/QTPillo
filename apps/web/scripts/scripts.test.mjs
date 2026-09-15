// Pruebas de los scripts sin dependencias de apps/web: `node --test scripts/` (encadenado en `check`).
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';

import { auditar, contraste, leerTemas, pares } from './auditar-contraste.mjs';
import { fuentesCsp, origenCubierto, validarIngesta } from './generar-environment.mjs';
import { cumpleVersion, mensajeError } from './requerir-node.mjs';

const indexCon = (connectSrc) => `<!doctype html><html><head>
  <meta http-equiv="Content-Security-Policy"
        content="default-src 'self'; connect-src ${connectSrc}; img-src 'self' blob:">
</head><body></body></html>`;

test('guarda de CSP: con el adaptador rpc no cambia nada', () => {
  assert.deepEqual(validarIngesta({ adaptador: 'rpc', apiUrl: '', html: indexCon("'self'") }), []);
  assert.deepEqual(validarIngesta({ adaptador: 'rpc', apiUrl: 'https://api.qtpillo.example', html: indexCon("'self'") }), []);
  assert.deepEqual(validarIngesta({ adaptador: 'rpc', apiUrl: 'http://api.qtpillo.example', html: '' }), ['PUBLIC_API_URL debe empezar por https://']);
});

test('guarda de CSP: api con el origen presente en connect-src', () => {
  const html = indexCon("'self' https://*.supabase.co wss://*.supabase.co https://api.qtpillo.example");
  assert.deepEqual(validarIngesta({ adaptador: 'api', apiUrl: 'https://api.qtpillo.example/v1', html }), []);
  assert.deepEqual(validarIngesta({ adaptador: 'api', apiUrl: 'http://localhost:8000', html: indexCon("'self' http://localhost:8000") }), []);
});

test('guarda de CSP: api con el origen ausente termina con un mensaje accionable', () => {
  const html = indexCon("'self' https://*.supabase.co wss://*.supabase.co");
  assert.deepEqual(validarIngesta({ adaptador: 'api', apiUrl: 'https://api.qtpillo.example/v1', html }), [
    'Añade https://api.qtpillo.example a connect-src en apps/web/src/index.html antes de usar el adaptador api',
  ]);
  assert.match(validarIngesta({ adaptador: 'api', apiUrl: '', html })[0], /obligatoria/);
  assert.match(validarIngesta({ adaptador: 'api', apiUrl: 'http://api.qtpillo.example', html })[0], /https:\/\//);
  // El index.html vigente no autoriza ninguna API propia.
  const vigente = readFileSync(resolve(dirname(fileURLToPath(import.meta.url)), '..', 'src', 'index.html'), 'utf8');
  assert.equal(validarIngesta({ adaptador: 'api', apiUrl: 'https://api.qtpillo.example', html: vigente }).length, 1);
});

test('guarda de CSP: lectura de connect-src y coincidencia de orígenes', () => {
  assert.deepEqual(fuentesCsp(indexCon("'self' https://a.example")), ["'self'", 'https://a.example']);
  assert.equal(origenCubierto('https://ref.supabase.co', ['https://*.supabase.co']), true);
  assert.equal(origenCubierto('https://supabase.co', ['https://*.supabase.co']), false);
  assert.equal(origenCubierto('https://api.example:8443', ['https://api.example']), false);
  assert.equal(origenCubierto('https://api.example:8443', ['https://api.example:8443']), true);
  assert.equal(origenCubierto('http://api.example', ['https://api.example']), false);
  assert.equal(origenCubierto('https://api.example', ["'self'"]), false);
});

test('contraste WCAG 2.1: extremos y valores de referencia', () => {
  assert.equal(contraste('#000000', '#FFFFFF'), 21);
  assert.equal(contraste('#FFFFFF', '#FFFFFF'), 1);
  assert.equal(contraste('#FFFFFF', '#000000'), contraste('#000000', '#FFFFFF'));
  assert.equal(contraste('#767676', '#FFFFFF').toFixed(2), '4.54');
  assert.equal(contraste('#211C33', '#FFFFFF').toFixed(1), '16.4');
});

test('auditar marca como fallo un par por debajo de 4,5:1', () => {
  const tokens = Object.fromEntries(pares().flat().map((t) => [t, '#FFFFFF']));
  for (const t of Object.keys(tokens)) if (!t.endsWith('-bg') && !t.startsWith('--qx-bg')) tokens[t] = '#000000';
  tokens['--qx-warning'] = '#A66000';
  tokens['--qx-warning-bg'] = '#FDF0DE';
  const fallos = auditar(tokens).filter((f) => !f.ok);
  assert.deepEqual(fallos.map((f) => `${f.texto}/${f.fondo}`), ['--qx-warning/--qx-warning-bg']);
});

test('tokens.css vigente: bloques oscuros idénticos y todos los pares ≥ 4,5:1', () => {
  const css = readFileSync(resolve(dirname(fileURLToPath(import.meta.url)), '..', 'src', 'styles', 'tokens.css'), 'utf8');
  const temas = leerTemas(css);
  assert.deepEqual(temas.oscuroMedia, temas.oscuroManual);
  for (const tokens of [temas.claro, temas.oscuro]) assert.deepEqual(auditar(tokens).filter((f) => !f.ok), []);
});

test('requerir-node: rango de Angular CLI 22', () => {
  for (const v of ['v22.22.3', 'v22.23.2', '22.30.0', 'v24.15.0', 'v24.20.1', 'v26.0.0', 'v27.1.0']) assert.equal(cumpleVersion(v), true, v);
  for (const v of ['v20.19.0', 'v22.22.2', 'v22.0.0', 'v23.5.0', 'v24.14.9', 'v25.9.0', 'basura']) assert.equal(cumpleVersion(v), false, v);
});

test('requerir-node: el mensaje es accionable', () => {
  const texto = mensajeError('v20.19.0', 'C:\\nvm4w\\nodejs\\node.exe');
  assert.match(texto, /v20\.19\.0/);
  assert.match(texto, /nvm use 22\.23\.2/);
  assert.match(texto, /setup-node/);
});

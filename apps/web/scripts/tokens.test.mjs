import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';

import { MAPA_TOKENS, RUTA_CSS, RUTA_JSON, compararTokens, leerRuta, normalizarHex } from './comparar-tokens.mjs';

const json = JSON.parse(readFileSync(RUTA_JSON, 'utf8'));
const css = readFileSync(RUTA_CSS, 'utf8');

test('comparar-tokens: quipux-tokens.json y tokens.css coinciden en los tokens del tema claro (E9.4)', () => {
  const diferencias = compararTokens(json, css);
  assert.deepEqual(diferencias, [], JSON.stringify(diferencias, null, 2));
});

test('comparar-tokens: el mapa cubre brand, text, surface, border y los 5 estados (fg, bg, fill) y todos existen en ambos archivos', () => {
  const rutas = Object.keys(MAPA_TOKENS);
  assert.equal(rutas.filter((r) => r.startsWith('color.brand.')).length, 6);
  assert.equal(rutas.filter((r) => r.startsWith('color.text.')).length, 5);
  assert.equal(rutas.filter((r) => r.startsWith('color.surface.')).length, 3);
  assert.equal(rutas.filter((r) => r.startsWith('color.border.')).length, 2);
  assert.equal(rutas.filter((r) => r.startsWith('color.state.')).length, 15);
  for (const ruta of rutas) assert.ok(normalizarHex(leerRuta(json, ruta)), `${ruta} no está en quipux-tokens.json`);
  // Varias declaraciones comparten línea en tokens.css: se busca `--token:` sin anclar al inicio de línea.
  for (const token of Object.values(MAPA_TOKENS)) assert.ok(new RegExp(`${token}\\s*:`).test(css), `${token} no está en tokens.css`);
});

test('comparar-tokens: un valor distinto, un token ausente en el JSON o en el CSS aparecen en la lista con ambos lados', () => {
  const jsonAlterado = structuredClone(json);
  jsonAlterado.color.brand.blue = '#0000ff';
  delete jsonAlterado.color.state.info.fill;
  const cssSinBorde = css.replace(/^\s*--qx-border-soft:\s*#[0-9A-Fa-f]{6};.*$/m, '');

  const diferencias = compararTokens(jsonAlterado, cssSinBorde);
  assert.deepEqual(
    diferencias.map((d) => d.token).sort(),
    ['--qx-blue', '--qx-border-soft', '--qx-info-fill'],
  );
  const azul = diferencias.find((d) => d.token === '--qx-blue');
  assert.deepEqual(azul, { ruta: 'color.brand.blue', token: '--qx-blue', json: '#0000FF', css: '#2E13F5' });
  assert.equal(diferencias.find((d) => d.token === '--qx-info-fill').json, null);
  assert.equal(diferencias.find((d) => d.token === '--qx-border-soft').css, null);
});

test('comparar-tokens: solo mira el tema claro (un cambio en el bloque oscuro no cuenta) y normaliza mayúsculas', () => {
  const cssOscuroAlterado = css.replace(/(:root\[data-theme="dark"\]\s*\{[^}]*--qx-bg:\s*)#16121F/, '$1#000000');
  assert.notEqual(cssOscuroAlterado, css, 'la prueba debe alterar el bloque oscuro');
  assert.deepEqual(compararTokens(json, cssOscuroAlterado), []);

  const jsonMinusculas = structuredClone(json);
  jsonMinusculas.color.brand.dark = '#211c33';
  assert.deepEqual(compararTokens(jsonMinusculas, css), []);

  assert.equal(normalizarHex('#ABCDEF'), '#ABCDEF');
  assert.equal(normalizarHex(' #abcdef '), '#ABCDEF');
  assert.equal(normalizarHex('#abc'), null);
  assert.equal(normalizarHex('rgb(0,0,0)'), null);
  assert.equal(normalizarHex(undefined), null);
  assert.equal(leerRuta({ a: { b: 1 } }, 'a.b'), 1);
  assert.equal(leerRuta({ a: null }, 'a.b'), undefined);
});

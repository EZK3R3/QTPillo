#!/usr/bin/env node
/**
 * E9.4: `packages/contracts/design/quipux-tokens.json` (fuente de la marca, diseno-marca.md §3.2) y
 * `src/styles/tokens.css` (§3.1) declaran los mismos colores. Este script compara el tema claro token por
 * token con `MAPA_TOKENS` (color.brand, text, surface, border y state → `--qx-*`) y termina con exit 1 si
 * algún valor difiere o falta en alguno de los dos archivos. Solo el tema claro: el oscuro (§12) no está en
 * el JSON y lo audita auditar-contraste.mjs. Sin dependencias; encadenado en `pnpm --filter web check`.
 *
 * Uso: node scripts/comparar-tokens.mjs [--json <ruta>] [--css <ruta>]
 */
import { readFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

import { leerTemas } from './auditar-contraste.mjs';

const raizWeb = resolve(dirname(fileURLToPath(import.meta.url)), '..');
export const RUTA_JSON = resolve(raizWeb, '..', '..', 'packages', 'contracts', 'design', 'quipux-tokens.json');
export const RUTA_CSS = resolve(raizWeb, 'src', 'styles', 'tokens.css');

/** Ruta en el JSON (`color.<grupo>.<nombre>[.<parte>]`) → variable CSS del tema claro. */
export const MAPA_TOKENS = Object.freeze({
  'color.brand.dark': '--qx-dark',
  'color.brand.cyan': '--qx-cyan',
  'color.brand.blue': '--qx-blue',
  'color.brand.purple': '--qx-purple',
  'color.brand.green': '--qx-green',
  'color.brand.orange': '--qx-orange',
  'color.text.default': '--qx-text',
  'color.text.body': '--qx-text-body',
  'color.text.muted': '--qx-text-muted',
  'color.text.link': '--qx-text-link',
  'color.text.invert': '--qx-text-invert',
  'color.surface.base': '--qx-bg',
  'color.surface.subtle': '--qx-bg-subtle',
  'color.surface.sunken': '--qx-bg-sunken',
  'color.border.default': '--qx-border',
  'color.border.soft': '--qx-border-soft',
  'color.state.success.fg': '--qx-success',
  'color.state.success.bg': '--qx-success-bg',
  'color.state.success.fill': '--qx-success-fill',
  'color.state.warning.fg': '--qx-warning',
  'color.state.warning.bg': '--qx-warning-bg',
  'color.state.warning.fill': '--qx-warning-fill',
  'color.state.danger.fg': '--qx-danger',
  'color.state.danger.bg': '--qx-danger-bg',
  'color.state.danger.fill': '--qx-danger-fill',
  'color.state.info.fg': '--qx-info',
  'color.state.info.bg': '--qx-info-bg',
  'color.state.info.fill': '--qx-info-fill',
  'color.state.neutral.fg': '--qx-neutral',
  'color.state.neutral.bg': '--qx-neutral-bg',
  'color.state.neutral.fill': '--qx-neutral-fill',
});

/** Valor en `objeto` de la ruta con puntos; `undefined` si falta un tramo. */
export function leerRuta(objeto, ruta) {
  return ruta.split('.').reduce((actual, tramo) => (actual !== null && typeof actual === 'object' ? actual[tramo] : undefined), objeto);
}

/** `#rrggbb` en mayúsculas; `null` si no es un color hexadecimal de 6 dígitos. */
export function normalizarHex(valor) {
  return typeof valor === 'string' && /^#[0-9a-f]{6}$/i.test(valor.trim()) ? valor.trim().toUpperCase() : null;
}

/**
 * Compara el JSON de marca (objeto ya parseado) con el CSS (texto). Devuelve las diferencias:
 * `{ ruta, token, json, css }` con `null` donde falta el valor. Vacío = ambos archivos coinciden.
 */
export function compararTokens(json, css, mapa = MAPA_TOKENS) {
  const claro = leerTemas(css).claro;
  const diferencias = [];
  for (const [ruta, token] of Object.entries(mapa)) {
    const enJson = normalizarHex(leerRuta(json, ruta));
    const enCss = claro[token] ?? null;
    if (enJson === null || enCss === null || enJson !== enCss) diferencias.push({ ruta, token, json: enJson, css: enCss });
  }
  return diferencias;
}

function leerArgumento(argumentos, nombre) {
  const indice = argumentos.indexOf(nombre);
  return indice >= 0 && argumentos[indice + 1] ? resolve(raizWeb, argumentos[indice + 1]) : null;
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const argumentos = process.argv.slice(2);
  const rutaJson = leerArgumento(argumentos, '--json') ?? RUTA_JSON;
  const rutaCss = leerArgumento(argumentos, '--css') ?? RUTA_CSS;
  const json = JSON.parse(readFileSync(rutaJson, 'utf8'));
  const css = readFileSync(rutaCss, 'utf8');
  const diferencias = compararTokens(json, css);
  if (diferencias.length) {
    console.error(`comparar-tokens: ${diferencias.length} token(es) difieren entre quipux-tokens.json y tokens.css (tema claro):`);
    for (const d of diferencias) console.error(`  ${d.ruta.padEnd(30)} ${d.token.padEnd(20)} json ${d.json ?? '—'}  css ${d.css ?? '—'}`);
    console.error('comparar-tokens: un cambio de color actualiza diseno-marca.md §3 y los dos archivos a la vez (E9.4).');
    process.exit(1);
  }
  console.log(`comparar-tokens: ${Object.keys(MAPA_TOKENS).length} tokens del tema claro coinciden entre quipux-tokens.json y tokens.css.`);
}

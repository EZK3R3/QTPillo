#!/usr/bin/env node
/**
 * E9.4: `packages/contracts/design/quipux-tokens.json` (fuente de la marca, diseno-marca.md §3.2) y
 * `src/styles/tokens.css` (§3.1) declaran los mismos colores. Este script compara token por token:
 *   - el tema claro con `MAPA_TOKENS` (color.brand, text, surface, border, state, mapa y grafica → `--qx-*`);
 *   - la paleta de gráficas en oscuro con `MAPA_TOKENS_OSCURO` (`color.grafica.oscuro.*` con lo que declara
 *     `:root[data-theme="dark"]`) y los alias con `MAPA_ALIAS` (`{color.text.muted}` ↔ `var(--qx-text-muted)`);
 *   - el alto contraste (§11) con `MAPA_TOKENS_ALTO`: `color.contraste_alto.claro.*` con lo que declara
 *     `:root[data-contraste="alto"]` y `color.contraste_alto.oscuro.*` con `:root[data-theme="dark"][data-contraste="alto"]`
 *     (auditar-contraste.mjs exige que el bloque de `@media` sea idéntico). Aquí también cuenta al revés: un color
 *     del alto contraste sin ruta en el JSON es una diferencia.
 * Termina con exit 1 si algún valor difiere o falta en alguno de los dos archivos. Del oscuro por defecto (§12) el JSON
 * solo declara la paleta de gráficas; el resto lo audita auditar-contraste.mjs. Sin dependencias; encadenado en
 * `pnpm --filter web check`.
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
  'color.mapa.sec.1': '--qx-mapa-sec-1',
  'color.mapa.sec.2': '--qx-mapa-sec-2',
  'color.mapa.sec.3': '--qx-mapa-sec-3',
  'color.mapa.sec.4': '--qx-mapa-sec-4',
  'color.mapa.sec.5': '--qx-mapa-sec-5',
  'color.mapa.sec.6': '--qx-mapa-sec-6',
  'color.mapa.div.neg_3': '--qx-mapa-div-neg-3',
  'color.mapa.div.neg_2': '--qx-mapa-div-neg-2',
  'color.mapa.div.neg_1': '--qx-mapa-div-neg-1',
  'color.mapa.div.cero': '--qx-mapa-div-cero',
  'color.mapa.div.pos_1': '--qx-mapa-div-pos-1',
  'color.mapa.div.pos_2': '--qx-mapa-div-pos-2',
  'color.mapa.div.pos_3': '--qx-mapa-div-pos-3',
  'color.mapa.suprimido.fill': '--qx-mapa-suprimido',
  'color.mapa.suprimido.trama': '--qx-mapa-suprimido-trama',
  'color.mapa.sin_datos': '--qx-mapa-sin-datos',
  'color.mapa.cero': '--qx-mapa-cero',
  'color.mapa.borde.default': '--qx-mapa-borde',
  'color.mapa.borde.seleccion': '--qx-mapa-borde-seleccion',
  'color.mapa.resalte': '--qx-mapa-resalte',
  'color.grafica.1': '--qx-grafica-1',
  'color.grafica.2': '--qx-grafica-2',
  'color.grafica.3': '--qx-grafica-3',
  'color.grafica.4': '--qx-grafica-4',
  'color.grafica.5': '--qx-grafica-5',
});

/**
 * Ruta en el JSON → variable CSS del tema oscuro, comparada con lo que declara `:root[data-theme="dark"]`
 * (auditar-contraste.mjs exige que el bloque de `@media` sea idéntico). Solo la paleta de gráficas vive en el JSON
 * con su variante oscura.
 */
export const MAPA_TOKENS_OSCURO = Object.freeze({
  'color.grafica.oscuro.1': '--qx-grafica-1',
  'color.grafica.oscuro.2': '--qx-grafica-2',
  'color.grafica.oscuro.3': '--qx-grafica-3',
  'color.grafica.oscuro.4': '--qx-grafica-4',
  'color.grafica.oscuro.5': '--qx-grafica-5',
});

/**
 * Alias: la ruta del JSON vale `{color.<ruta>}` (otro token) y la variable CSS del tema claro debe declarar
 * `var(<variable de esa ruta>)`. El contexto de las gráficas es el texto secundario en todos los temas.
 */
export const MAPA_ALIAS = Object.freeze({
  'color.grafica.contexto': '--qx-grafica-contexto',
});

/** Temas del alto contraste en el JSON (`color.contraste_alto.<tema>`). */
export const TEMAS_ALTO = Object.freeze(['claro', 'oscuro']);

/** Ruta dentro de `color.contraste_alto.<tema>` → variable CSS que redefine el alto contraste (del mapa, solo trama, borde, núcleo y halo). */
export const MAPA_TOKENS_ALTO = Object.freeze({
  'text.default': '--qx-text',
  'text.body': '--qx-text-body',
  'text.muted': '--qx-text-muted',
  'text.link': '--qx-text-link',
  'surface.base': '--qx-bg',
  'surface.subtle': '--qx-bg-subtle',
  'surface.sunken': '--qx-bg-sunken',
  'border.default': '--qx-border',
  'border.soft': '--qx-border-soft',
  'state.success.fg': '--qx-success',
  'state.success.bg': '--qx-success-bg',
  'state.success.fill': '--qx-success-fill',
  'state.warning.fg': '--qx-warning',
  'state.warning.bg': '--qx-warning-bg',
  'state.warning.fill': '--qx-warning-fill',
  'state.danger.fg': '--qx-danger',
  'state.danger.bg': '--qx-danger-bg',
  'state.danger.fill': '--qx-danger-fill',
  'state.info.fg': '--qx-info',
  'state.info.bg': '--qx-info-bg',
  'state.info.fill': '--qx-info-fill',
  'state.neutral.fg': '--qx-neutral',
  'state.neutral.bg': '--qx-neutral-bg',
  'state.neutral.fill': '--qx-neutral-fill',
  'mapa.suprimido.trama': '--qx-mapa-suprimido-trama',
  'mapa.borde.default': '--qx-mapa-borde',
  'mapa.borde.seleccion': '--qx-mapa-borde-seleccion',
  'mapa.resalte': '--qx-mapa-resalte',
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

/**
 * Compara las rutas oscuras del JSON (`MAPA_TOKENS_OSCURO`) con lo que declara `:root[data-theme="dark"]`. Mismas
 * diferencias `{ ruta, token, json, css }`.
 */
export function compararTokensOscuro(json, css, mapa = MAPA_TOKENS_OSCURO) {
  const oscuro = leerTemas(css).oscuroManual;
  const diferencias = [];
  for (const [ruta, token] of Object.entries(mapa)) {
    const enJson = normalizarHex(leerRuta(json, ruta));
    const enCss = oscuro[token] ?? null;
    if (enJson === null || enCss === null || enJson !== enCss) diferencias.push({ ruta, token, json: enJson, css: enCss });
  }
  return diferencias;
}

/**
 * Compara los alias del JSON (`{color.text.muted}`) con la variable CSS del tema claro (`var(--qx-text-muted)`): la ruta
 * apuntada debe estar en `MAPA_TOKENS`. Diferencias `{ ruta, token, json, css }` con el alias y el valor crudo.
 */
export function compararAlias(json, css, mapa = MAPA_ALIAS) {
  const claro = leerTemas(css).crudos.claro;
  const diferencias = [];
  for (const [ruta, token] of Object.entries(mapa)) {
    const alias = leerRuta(json, ruta);
    const destino = typeof alias === 'string' ? /^\{(color\.[a-z0-9_.]+)\}$/.exec(alias.trim())?.[1] : undefined;
    const esperado = destino && MAPA_TOKENS[destino] ? `var(${MAPA_TOKENS[destino]})` : null;
    const enCss = claro[token] ?? null;
    if (esperado === null || enCss !== esperado) diferencias.push({ ruta, token, json: typeof alias === 'string' ? alias : null, css: enCss });
  }
  return diferencias;
}

/**
 * Compara `color.contraste_alto` del JSON con los bloques de alto contraste del CSS (lo que cada bloque declara,
 * no la cascada). Mismas diferencias `{ ruta, token, json, css }`; un color del CSS sin ruta en `mapa` sale con
 * `ruta` = `color.contraste_alto.<tema>` y `json: null`.
 */
export function compararTokensAlto(json, css, mapa = MAPA_TOKENS_ALTO) {
  const { propios } = leerTemas(css).alto;
  const bloques = { claro: propios.claro, oscuro: propios.oscuroManual };
  const mapeados = new Set(Object.values(mapa));
  const diferencias = [];
  for (const tema of TEMAS_ALTO) {
    const grupo = `color.contraste_alto.${tema}`;
    for (const [subruta, token] of Object.entries(mapa)) {
      const ruta = `${grupo}.${subruta}`;
      const enJson = normalizarHex(leerRuta(json, ruta));
      const enCss = bloques[tema][token] ?? null;
      if (enJson === null || enCss === null || enJson !== enCss) diferencias.push({ ruta, token, json: enJson, css: enCss });
    }
    for (const [token, valor] of Object.entries(bloques[tema])) {
      if (!mapeados.has(token)) diferencias.push({ ruta: grupo, token, json: null, css: valor });
    }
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
  const diferencias = [...compararTokens(json, css), ...compararTokensOscuro(json, css), ...compararAlias(json, css), ...compararTokensAlto(json, css)];
  if (diferencias.length) {
    console.error(`comparar-tokens: ${diferencias.length} token(es) difieren entre quipux-tokens.json y tokens.css (tema claro, gráficas en oscuro, alias y alto contraste):`);
    for (const d of diferencias) console.error(`  ${d.ruta.padEnd(48)} ${d.token.padEnd(22)} json ${d.json ?? '—'}  css ${d.css ?? '—'}`);
    console.error('comparar-tokens: un cambio de color actualiza diseno-marca.md (§3 o §11) y los dos archivos a la vez (E9.4).');
    process.exit(1);
  }
  const alto = Object.keys(MAPA_TOKENS_ALTO).length;
  console.log(
    `comparar-tokens: ${Object.keys(MAPA_TOKENS).length} tokens del tema claro, ${Object.keys(MAPA_TOKENS_OSCURO).length} de las gráficas en oscuro, ${Object.keys(MAPA_ALIAS).length} alias y ${alto * TEMAS_ALTO.length} del alto contraste (${alto} en claro y ${alto} en oscuro) coinciden entre quipux-tokens.json y tokens.css.`,
  );
}

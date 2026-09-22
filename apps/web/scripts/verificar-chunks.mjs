#!/usr/bin/env node
/**
 * DA-15: echarts, zrender, ngx-echarts y @cfworker/json-schema viajan solo en los chunks lazy de métricas,
 * mapa y administración. Lee el metafile de esbuild que `ng build --stats-json` escribe en dist/web/stats.json
 * y termina con exit 1 si un archivo del bundle inicial incluye alguno de esos paquetes. Sin dependencias.
 *
 * Bundle inicial = los scripts que carga dist/web/browser/index.html (`<script src>` y `<link rel="modulepreload">`)
 * más todo lo que importan con `import-statement`. No sirve `entryPoint` del metafile: el builder de Angular
 * marca también cada chunk lazy como punto de entrada. Sin index.html (pruebas) se parte de `src/main.ts` y de
 * los polyfills.
 *
 * DA-38: con `PUBLIC_SUPERFICIE=portal` ningún archivo de `dist` (inicial o lazy) contiene las rutas del backoffice ni
 * `/entrar`; con `backoffice`, ninguno contiene la portada ni las rutas ciudadanas. Misma precedencia de variables que
 * generar-environment.mjs; `--superficie <s>` la fija a mano.
 *
 * Uso: node scripts/verificar-chunks.mjs [--stats <ruta a stats.json>] [--index <ruta a index.html>] [--superficie <s>]
 */
import { existsSync, readFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

import { leerEnv, valorEntorno } from './generar-environment.mjs';

const raiz = resolve(dirname(fileURLToPath(import.meta.url)), '..');

export const PATRONES_PROHIBIDOS = ['node_modules/echarts/', 'node_modules/zrender/', 'node_modules/ngx-echarts/', 'node_modules/@cfworker/'];

const CANDIDATOS_STATS = ['dist/web/stats.json', 'dist/web/browser/stats.json'];
const INDEX_DIST = 'dist/web/browser/index.html';
const ENTRADAS_INICIALES = /^(src\/main\.ts|angular:polyfills|src\/polyfills\.ts)$/;

const posix = (ruta) => ruta.replace(/\\/g, '/');

/** Scripts que el index construido carga de entrada: `<script src>` y `<link rel="modulepreload" href>`. */
export function raicesDesdeIndex(html) {
  const raices = new Set();
  for (const etiqueta of html.match(/<script\b[^>]*>/gi) ?? []) {
    const src = /\bsrc\s*=\s*["']([^"']+)["']/i.exec(etiqueta);
    if (src) raices.add(src[1].replace(/^\.?\//, ''));
  }
  for (const etiqueta of html.match(/<link\b[^>]*>/gi) ?? []) {
    if (!/\brel\s*=\s*["']modulepreload["']/i.test(etiqueta)) continue;
    const href = /\bhref\s*=\s*["']([^"']+)["']/i.exec(etiqueta);
    if (href) raices.add(href[1].replace(/^\.?\//, ''));
  }
  return [...raices];
}

/** Clave del metafile que corresponde a un archivo del index (con o sin prefijo `browser/`). */
function claveDeSalida(salidas, archivo) {
  if (salidas[archivo]) return archivo;
  const conPrefijo = Object.keys(salidas).find((k) => k === `browser/${archivo}` || k.endsWith(`/${archivo}`));
  return conPrefijo ?? null;
}

/**
 * Salidas JS del bundle inicial: las raíces (del index o, sin él, `src/main.ts` y polyfills) y todo lo que
 * importan con `import-statement`; las importaciones `dynamic-import` son los chunks lazy y no cuentan.
 */
export function chunksIniciales(stats, raices = null) {
  const salidas = stats.outputs ?? {};
  const pendientes = raices
    ? raices.map((r) => claveDeSalida(salidas, r)).filter(Boolean)
    : Object.keys(salidas).filter((s) => /\.m?js$/i.test(s) && ENTRADAS_INICIALES.test(posix(salidas[s].entryPoint ?? '')));
  const vistos = new Set(pendientes);
  while (pendientes.length) {
    const actual = pendientes.pop();
    for (const importacion of salidas[actual]?.imports ?? []) {
      if (importacion.kind === 'dynamic-import' || importacion.external) continue;
      if (!salidas[importacion.path] || vistos.has(importacion.path)) continue;
      vistos.add(importacion.path);
      pendientes.push(importacion.path);
    }
  }
  return [...vistos].filter((s) => /\.m?js$/i.test(s)).sort();
}

/** Chunks iniciales que incluyen alguna entrada prohibida, con las entradas que lo delatan. */
export function violacionesChunks(stats, raices = null, patrones = PATRONES_PROHIBIDOS) {
  const salidas = stats.outputs ?? {};
  const violaciones = [];
  for (const chunk of chunksIniciales(stats, raices)) {
    const entradas = Object.keys(salidas[chunk].inputs ?? {})
      .map(posix)
      .filter((entrada) => patrones.some((patron) => entrada.includes(patron)));
    if (entradas.length) violaciones.push({ chunk, entradas });
  }
  return violaciones;
}

/** Bytes del bundle inicial (suma de las salidas JS iniciales). */
export function bytesIniciales(stats, raices = null) {
  const salidas = stats.outputs ?? {};
  return chunksIniciales(stats, raices).reduce((total, chunk) => total + (salidas[chunk].bytes ?? 0), 0);
}

/** Módulos de ruta que no pueden estar en ningún archivo del build de cada superficie (DA-38). */
export const MODULOS_AJENOS = {
  portal: [
    'src/app/funcionalidades/backoffice/backoffice.routes.ts',
    'src/app/funcionalidades/acceso/entrar.component.ts',
    'src/app/funcionalidades/acceso/sin-acceso.component.ts',
  ],
  backoffice: [
    'src/app/inicio/inicio.component.ts',
    'src/app/funcionalidades/captura/captura.routes.ts',
    'src/app/funcionalidades/seguimiento/seguimiento.routes.ts',
    'src/app/funcionalidades/cuenta/cuenta.routes.ts',
    'src/app/funcionalidades/infracciones/infracciones.routes.ts',
  ],
  todo: [],
};

/** Archivos JS del build (todos, no solo los iniciales) que incluyen un módulo ajeno a la superficie. */
export function modulosAjenos(stats, superficie) {
  const ajenos = MODULOS_AJENOS[superficie] ?? [];
  const hallazgos = [];
  for (const [salida, datos] of Object.entries(stats.outputs ?? {})) {
    // Solo JS: las salidas CSS de los componentes son intermedias (el builder las incrusta en su chunk) y no llegan a dist.
    if (!/\.m?js$/i.test(salida)) continue;
    const entradas = Object.keys(datos.inputs ?? {}).map(posix).filter((e) => ajenos.some((a) => e.endsWith(a)));
    if (entradas.length) hallazgos.push({ chunk: salida, entradas });
  }
  return hallazgos;
}

function leerArgumento(argumentos, nombre) {
  const indice = argumentos.indexOf(nombre);
  return indice >= 0 && argumentos[indice + 1] ? resolve(raiz, argumentos[indice + 1]) : null;
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const argumentos = process.argv.slice(2);
  const rutaStats = leerArgumento(argumentos, '--stats') ?? CANDIDATOS_STATS.map((c) => resolve(raiz, c)).find((c) => existsSync(c)) ?? null;
  if (!rutaStats || !existsSync(rutaStats)) {
    console.error(`verificar-chunks: no encuentro stats.json (${CANDIDATOS_STATS.join(' | ')}); ejecuta antes ng build --configuration=production --stats-json`);
    process.exit(1);
  }
  const rutaIndex = leerArgumento(argumentos, '--index') ?? resolve(raiz, INDEX_DIST);
  const raices = existsSync(rutaIndex) ? raicesDesdeIndex(readFileSync(rutaIndex, 'utf8')) : null;
  const stats = JSON.parse(readFileSync(rutaStats, 'utf8'));
  const iniciales = chunksIniciales(stats, raices);
  if (iniciales.length === 0) {
    console.error('verificar-chunks: no identifico ningún chunk inicial; revisa dist/web/browser/index.html y stats.json');
    process.exit(1);
  }
  const violaciones = violacionesChunks(stats, raices);
  const kb = (bytesIniciales(stats, raices) / 1024).toFixed(2);
  console.log(`verificar-chunks: bundle inicial (${raices ? 'según index.html' : 'según src/main.ts y polyfills'}) = ${iniciales.length} archivos JS, ${kb} kB sin comprimir:`);
  for (const chunk of iniciales) console.log(`  - ${chunk} (${((stats.outputs[chunk].bytes ?? 0) / 1024).toFixed(2)} kB)`);
  if (violaciones.length) {
    for (const { chunk, entradas } of violaciones) {
      console.error(`verificar-chunks: ${chunk} incluye ${entradas.length} entradas prohibidas en el bundle inicial (DA-15):`);
      for (const entrada of entradas.slice(0, 8)) console.error(`    ${entrada}`);
      if (entradas.length > 8) console.error(`    … y ${entradas.length - 8} más`);
    }
    console.error('verificar-chunks: echarts, zrender, ngx-echarts y @cfworker/json-schema solo pueden importarse desde rutas lazy (metricas, mapa, admin).');
    process.exit(1);
  }
  console.log('verificar-chunks: ningún chunk inicial incluye echarts, zrender, ngx-echarts ni @cfworker/json-schema.');

  const indiceSuperficie = argumentos.indexOf('--superficie');
  const superficie =
    indiceSuperficie >= 0 && argumentos[indiceSuperficie + 1]
      ? argumentos[indiceSuperficie + 1]
      : valorEntorno('PUBLIC_SUPERFICIE', { archivo: leerEnv(resolve(raiz, '.env')), proceso: process.env }, 'todo');
  const ajenos = modulosAjenos(stats, superficie);
  if (ajenos.length) {
    for (const { chunk, entradas } of ajenos) console.error(`verificar-chunks: ${chunk} incluye ${entradas.join(', ')}, ajeno a la superficie ${superficie} (DA-38)`);
    console.error('verificar-chunks: construye con scripts/construir.mjs para que la configuración de la superficie fije QX_SUPERFICIE.');
    process.exit(1);
  }
  console.log(`verificar-chunks: superficie ${superficie}: ningún archivo del build incluye rutas de otra superficie.`);
}

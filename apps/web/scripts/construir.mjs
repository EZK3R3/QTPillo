#!/usr/bin/env node
/**
 * `pnpm --filter web build [opciones de ng build]`: decide el modo de la guarda de entorno según la
 * configuración pedida (producción por defecto, como `defaultConfiguration` en angular.json) y después ejecuta
 * `ng build` con las mismas opciones. Existe porque generar-environment.mjs debe saber si el build es de
 * producción (DA-30: una API local hace fallar el build de producción) y pnpm añade las opciones extra solo
 * al último comando del script. Sin dependencias.
 */
import { spawnSync } from 'node:child_process';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const carpetaScripts = dirname(fileURLToPath(import.meta.url));
const raiz = resolve(carpetaScripts, '..');

/** Valor de `--configuration=x`, `--configuration x` o `-c x`; null si no se pasó. */
export function leerConfiguracion(argumentos) {
  for (let i = 0; i < argumentos.length; i++) {
    const arg = argumentos[i];
    const conIgual = /^(?:--configuration|-c)=(.+)$/.exec(arg);
    if (conIgual) return conIgual[1];
    if ((arg === '--configuration' || arg === '-c') && argumentos[i + 1]) return argumentos[i + 1];
  }
  return null;
}

/** Sin configuración explícita el build es de producción; con varias (`a,b`), lo es si alguna es `production`. */
export function esProduccion(argumentos) {
  const configuracion = leerConfiguracion(argumentos);
  if (configuracion === null) return true;
  return configuracion.split(',').includes('production');
}

function ejecutar(argumentos) {
  const resultado = spawnSync(process.execPath, argumentos, { stdio: 'inherit', cwd: raiz });
  return resultado.status ?? 1;
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const argumentos = process.argv.slice(2);
  const modo = esProduccion(argumentos) ? ['--produccion'] : [];
  const entorno = ejecutar([resolve(carpetaScripts, 'generar-environment.mjs'), ...modo]);
  if (entorno !== 0) process.exit(entorno);
  process.exit(ejecutar([resolve(raiz, 'node_modules', '@angular', 'cli', 'bin', 'ng.js'), 'build', ...argumentos]));
}

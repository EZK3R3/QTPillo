#!/usr/bin/env node
/**
 * `pnpm --filter web build [opciones de ng build]`: decide el modo de la guarda de entorno según la
 * configuración pedida (producción por defecto, como `defaultConfiguration` en angular.json) y después ejecuta
 * `ng build` con las mismas opciones. Existe porque generar-environment.mjs debe saber si el build es de
 * producción (DA-30: una API local hace fallar el build de producción) y pnpm añade las opciones extra solo
 * al último comando del script. Antes de `ng build` deja el modelo del detector con `descargar-detector.mjs`. Sin dependencias.
 *
 * Superficie (DA-54): con `PUBLIC_SUPERFICIE=portal` o `backoffice` (misma precedencia que generar-environment.mjs)
 * añade la configuración homónima de angular.json (`production,portal`), cuyo `define` fija `QX_SUPERFICIE`: esbuild
 * descarta en el análisis los `import()` de la otra superficie y sus chunks no existen en `dist`. `todo` no añade nada.
 */
import { spawnSync } from 'node:child_process';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

import { leerEnv, valorEntorno } from './generar-environment.mjs';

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

/**
 * Argumentos de `ng build` con la configuración de la superficie. `todo` (o vacío) los deja igual; `portal` o
 * `backoffice` la añaden a la configuración pedida o, sin configuración, a `production` (la predeterminada).
 */
export function argumentosConSuperficie(argumentos, superficie) {
  if (!superficie || superficie === 'todo') return [...argumentos];
  const salida = [];
  let puesta = false;
  for (let i = 0; i < argumentos.length; i++) {
    const arg = argumentos[i];
    const conIgual = /^(--configuration|-c)=(.+)$/.exec(arg);
    if (conIgual) {
      salida.push(`${conIgual[1]}=${anadir(conIgual[2], superficie)}`);
      puesta = true;
    } else if ((arg === '--configuration' || arg === '-c') && argumentos[i + 1]) {
      salida.push(arg, anadir(argumentos[i + 1], superficie));
      i++;
      puesta = true;
    } else {
      salida.push(arg);
    }
  }
  return puesta ? salida : [`--configuration=production,${superficie}`, ...salida];
}

function anadir(configuracion, superficie) {
  const partes = configuracion.split(',').filter(Boolean);
  return partes.includes(superficie) ? partes.join(',') : [...partes, superficie].join(',');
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
  // Modelo del detector de vehículos (public/modelos/detector, ignorado): sin red avisa y sigue, salvo QX_DETECTOR_OBLIGATORIO.
  const detector = ejecutar([resolve(carpetaScripts, 'descargar-detector.mjs')]);
  if (detector !== 0) process.exit(detector);
  const superficie = valorEntorno('PUBLIC_SUPERFICIE', { archivo: leerEnv(resolve(raiz, '.env')), proceso: process.env }, 'todo');
  const ng = resolve(raiz, 'node_modules', '@angular', 'cli', 'bin', 'ng.js');
  process.exit(ejecutar([ng, 'build', ...argumentosConSuperficie(argumentos, superficie)]));
}

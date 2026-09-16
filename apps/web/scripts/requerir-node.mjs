#!/usr/bin/env node
/**
 * Comprueba que el Node que ejecuta los scripts de apps/web cumple lo que exige Angular CLI 22
 * (^22.22.3 || ^24.15.0 || >=26). pnpm ejecuta los scripts con el primer `node` del PATH; en máquinas
 * donde el Node por defecto es otro, falla aquí con un mensaje accionable en vez de a mitad de `ng`.
 * Sin dependencias.
 */
import { fileURLToPath } from 'node:url';
import { resolve } from 'node:path';

export const RANGO = '^22.22.3 || ^24.15.0 || >=26';
export const VERSION_RECOMENDADA = '22.23.2';

/** true si `version` (con o sin «v») cumple ^22.22.3 || ^24.15.0 || >=26. */
export function cumpleVersion(version) {
  const m = /^v?(\d+)\.(\d+)\.(\d+)/.exec(String(version));
  if (!m) return false;
  const [mayor, menor, parche] = m.slice(1).map(Number);
  const alMenos = (a, b, c) => menor > b || (menor === b && parche >= c) || a < 0;
  if (mayor === 22) return alMenos(22, 22, 3);
  if (mayor === 24) return alMenos(24, 15, 0);
  return mayor >= 26;
}

export function mensajeError(version, rutaNode) {
  return [
    `apps/web necesita Node ${RANGO} (Angular CLI 22); este script corre con ${version} (${rutaNode}).`,
    `  · En esta sesión, sin cambiar el Node por defecto: export PATH="/c/Users/<usuario>/AppData/Local/nvm/v${VERSION_RECOMENDADA}:$PATH"`,
    `    (PowerShell: $env:PATH = "$env:LOCALAPPDATA\\nvm\\v${VERSION_RECOMENDADA};$env:PATH").`,
    `  · Con nvm: nvm install ${VERSION_RECOMENDADA} && nvm use ${VERSION_RECOMENDADA}.`,
    `  · En CI: actions/setup-node con node-version ${VERSION_RECOMENDADA}.`,
  ].join('\n');
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  if (!cumpleVersion(process.version)) {
    console.error(mensajeError(process.version, process.execPath));
    process.exit(1);
  }
}

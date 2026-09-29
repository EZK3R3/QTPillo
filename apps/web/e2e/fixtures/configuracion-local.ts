import { existsSync, readFileSync } from 'node:fs';
import { resolve } from 'node:path';

/**
 * Configuración local de los e2e, sin imprimir ningún valor. En el árbol principal viene de `apps/web/.env` (valores
 * públicos del build) y de `.env.web-e2e.local` en la raíz (usuarios e2e). Un worktree no tiene esos archivos: sus
 * valores llegan por el entorno del proceso, las `PUBLIC_*` con que se construyó la app y las `E2E_*` que exporta
 * `source scripts/entorno.sh e2e` (que resuelve el archivo del árbol principal).
 */

/** Parseo mínimo de un `.env`: `CLAVE=valor`, comentarios con `#` y comillas opcionales. Sin archivo, vacío. */
export function leerArchivoEnv(ruta: string): Record<string, string> {
  if (!existsSync(ruta)) return {};
  const valores: Record<string, string> = {};
  for (const linea of readFileSync(ruta, 'utf8').split(/\r?\n/)) {
    const limpia = linea.trim();
    const igual = limpia.indexOf('=');
    if (!limpia || limpia.startsWith('#') || igual < 1) continue;
    valores[limpia.slice(0, igual).trim()] = limpia.slice(igual + 1).trim().replace(/^['"]|['"]$/g, '');
  }
  return valores;
}

/** Variables del proceso que empiezan por `prefijo` y tienen valor. */
function delProceso(prefijo: string): Record<string, string> {
  const valores: Record<string, string> = {};
  for (const [clave, valor] of Object.entries(process.env)) {
    if (clave.startsWith(prefijo) && valor !== undefined) valores[clave] = valor;
  }
  return valores;
}

/**
 * `apps/web/.env` con las `PUBLIC_*` del proceso por encima: la precedencia de `scripts/generar-environment.mjs`, así los
 * specs ven la misma configuración que la app servida.
 */
export function entornoWeb(): Record<string, string> {
  return { ...leerArchivoEnv(resolve(process.cwd(), '.env')), ...delProceso('PUBLIC_') };
}

/** Usuarios e2e: `.env.web-e2e.local` de la raíz del monorepo y, si no está, las `E2E_*` del proceso. */
export function credencialesE2e(): Record<string, string> {
  const archivo = leerArchivoEnv(resolve(process.cwd(), '..', '..', '.env.web-e2e.local'));
  return Object.keys(archivo).length ? archivo : delProceso('E2E_');
}

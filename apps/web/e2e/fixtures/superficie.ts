import { existsSync, readFileSync } from 'node:fs';
import { resolve } from 'node:path';

/**
 * Superficie del build que sirve el gate de producción (DA-54), con la precedencia de scripts/generar-environment.mjs:
 * la variable del proceso manda sobre apps/web/.env aunque esté vacía; vacía en la fuente elegida → predeterminado.
 */
function leerEnv(ruta: string): Record<string, string> {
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

const archivo = leerEnv(resolve(process.cwd(), '.env'));

/** Valor de una variable PUBLIC_* del build servido (también la usa `fixtures/galeria.ts`). */
export function variable(clave: string, porDefecto = ''): string {
  const fuente = Object.prototype.hasOwnProperty.call(process.env, clave) ? process.env[clave] : archivo[clave];
  const valor = String(fuente ?? '').trim();
  return valor === '' ? porDefecto : valor;
}

export type SuperficieE2e = 'portal' | 'backoffice' | 'todo';

export const SUPERFICIE = variable('PUBLIC_SUPERFICIE', 'todo') as SuperficieE2e;
/** Origen del backoffice (sin barra final) en el build del portal; vacío en todo sin la variable. */
export const BACKOFFICE_URL = variable('PUBLIC_BACKOFFICE_URL').replace(/\/+$/, '');
/** Origen del portal en el build del backoffice. */
export const PORTAL_URL = variable('PUBLIC_PORTAL_URL').replace(/\/+$/, '');

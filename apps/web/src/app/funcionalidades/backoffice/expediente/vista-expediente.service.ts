import { Injectable, signal } from '@angular/core';

/**
 * Vista del expediente (DA-82): «Simplificada» (por defecto: la mesa de decisión y los apartados plegados) o
 * «Detallada» (todos los apartados abiertos y el resumen del caso). La preferencia es del navegador del personal y se
 * guarda en `localStorage` como `{ esquema: 1, modo }`; se lee con fallo cerrado: cualquier otra forma, o un
 * almacenamiento inaccesible, deja la Simplificada (y un valor con otra forma se borra).
 */

export type ModoVista = 'simplificada' | 'detallada';

export const MODOS_VISTA: readonly ModoVista[] = ['simplificada', 'detallada'];
export const CLAVE_VISTA_EXPEDIENTE = 'qtpillo.backoffice.vista-expediente';
export const VISTA_POR_DEFECTO: ModoVista = 'simplificada';

export const ETIQUETA_VISTA: Readonly<Record<ModoVista, string>> = { simplificada: 'Simplificada', detallada: 'Detallada' };

/** Preferencia guardada → modo; `null` si no es exactamente `{ esquema: 1, modo }` con un modo conocido. */
export function leerPreferenciaVista(texto: string | null): ModoVista | null {
  if (texto === null) return null;
  let valor: unknown;
  try {
    valor = JSON.parse(texto);
  } catch {
    return null;
  }
  if (!valor || typeof valor !== 'object' || Array.isArray(valor)) return null;
  const objeto = valor as Record<string, unknown>;
  const claves = Object.keys(objeto).sort();
  if (claves.length !== 2 || claves[0] !== 'esquema' || claves[1] !== 'modo') return null;
  if (objeto['esquema'] !== 1) return null;
  const modo = objeto['modo'];
  return typeof modo === 'string' && (MODOS_VISTA as readonly string[]).includes(modo) ? (modo as ModoVista) : null;
}

export function serializarPreferenciaVista(modo: ModoVista): string {
  return JSON.stringify({ esquema: 1, modo });
}

function almacen(): Storage | null {
  try {
    return typeof localStorage === 'undefined' ? null : localStorage;
  } catch {
    return null;
  }
}

function leerGuardada(): ModoVista {
  const local = almacen();
  if (!local) return VISTA_POR_DEFECTO;
  try {
    const texto = local.getItem(CLAVE_VISTA_EXPEDIENTE);
    const modo = leerPreferenciaVista(texto);
    if (modo) return modo;
    if (texto !== null) local.removeItem(CLAVE_VISTA_EXPEDIENTE);
  } catch {
    // Almacenamiento bloqueado: se usa la vista por defecto.
  }
  return VISTA_POR_DEFECTO;
}

@Injectable({ providedIn: 'root' })
export class VistaExpedienteService {
  private readonly _modo = signal<ModoVista>(leerGuardada());
  readonly modo = this._modo.asReadonly();

  /** Cambia la vista y la guarda; sin almacenamiento la vista cambia igual, solo no se recuerda. */
  cambiar(modo: ModoVista): void {
    if (!(MODOS_VISTA as readonly string[]).includes(modo)) return;
    this._modo.set(modo);
    try {
      almacen()?.setItem(CLAVE_VISTA_EXPEDIENTE, serializarPreferenciaVista(modo));
    } catch {
      // Modo privado o cuota llena: no se recuerda.
    }
  }

  alternar(): ModoVista {
    const siguiente: ModoVista = this._modo() === 'simplificada' ? 'detallada' : 'simplificada';
    this.cambiar(siguiente);
    return siguiente;
  }
}

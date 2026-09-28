import type { EventosUsoV1 } from '@contratos/generated/ts/eventos_uso.v1';

import { cabecerasMedicion, esLoteValido, urlRegistro } from './medicion.logica';

/** Envía un lote sin esperar respuesta: nunca lanza y nunca devuelve una promesa que alguien deba atender. */
export type EnvioMedicion = (lote: EventosUsoV1) => void;

/** Lo mínimo de `fetch` que usa el envío (inyectable en las pruebas). */
export type PedirMedicion = (url: string, init: RequestInit) => Promise<unknown>;

export interface ConfiguracionEnvio {
  readonly supabaseUrl: string;
  /** Clave anon o publishable del proyecto. Nunca el JWT de la sesión de la persona. */
  readonly clave: string;
  readonly pedir?: PedirMedicion | null;
}

const pedirPorDefecto = (): PedirMedicion | null =>
  typeof globalThis.fetch === 'function' ? (url, init) => globalThis.fetch(url, init) : null;

/**
 * Adaptador de envío de la medición: `POST <supabaseUrl>/rest/v1/rpc/registrar_eventos_uso` con `keepalive` (llega
 * aunque la página se esté cerrando), la clave pública en las cabeceras (`cabecerasMedicion`) y el cuerpo
 * `{ p_lote }`. No usa `SupabaseService.cliente`, que adjuntaría el JWT de la sesión: la base recibe el lote como `anon`
 * y no puede ligarlo a una persona. Sin credenciales (`credentials: 'omit'`) ni `Referer` (`no-referrer`): la URL de la
 * página podría llevar un identificador. Un lote que no cumple `eventos_uso.v1` no sale; todo error se descarta en
 * silencio. `null` si no hay proyecto configurado o el navegador no tiene `fetch`.
 */
export function crearEnvioMedicion(config: ConfiguracionEnvio): EnvioMedicion | null {
  const url = urlRegistro(config.supabaseUrl);
  const pedir = config.pedir === undefined ? pedirPorDefecto() : config.pedir;
  if (!url || !config.clave || !pedir) return null;
  const headers = cabecerasMedicion(config.clave);
  return (lote) => {
    if (!esLoteValido(lote)) return;
    try {
      pedir(url, {
        method: 'POST',
        keepalive: true,
        credentials: 'omit',
        referrerPolicy: 'no-referrer',
        headers,
        body: JSON.stringify({ p_lote: lote }),
      }).catch(() => undefined);
    } catch {
      // `fetch` puede lanzar de forma síncrona (cuerpo keepalive demasiado grande): el lote se pierde.
    }
  };
}

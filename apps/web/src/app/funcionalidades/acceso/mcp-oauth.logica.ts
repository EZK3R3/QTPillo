import type { OauthTransaccionV1 } from '@contratos/generated/ts/oauth_transaccion.v1';

/**
 * Destino del consentimiento OAuth del MCP (lógica pura). `GET /oauth/transaccion/{id}` (`oauth_transaccion.v1`) dice
 * a qué host volverá el código (`redirect_host`, sin esquema, puerto ni ruta) y si es este equipo
 * (`redirect_loopback`); la pantalla lo muestra antes de conectar y, al aprobar, solo navega a un `redirect_uri` de ese
 * mismo host. El nombre del cliente lo declaró quien lo registró (no está verificado): se muestra como texto y nunca
 * decide nada.
 */
export type TransaccionMcp = OauthTransaccionV1;

const LOOPBACK = /^(localhost|127(?:\.\d{1,3}){3}|\[::1\]|::1)$/i;

/** Host sin puerto (`hostname`) de una URL absoluta http(s), en minúsculas; `null` si no lo es. */
export function hostDe(url: string): string | null {
  try {
    const u = new URL(url);
    return u.protocol === 'https:' || u.protocol === 'http:' ? u.hostname.toLowerCase() : null;
  } catch {
    return null;
  }
}

/** Host normalizado para comparar: minúsculas, sin espacios y sin corchetes de IPv6. */
function normalizar(host: string): string {
  return host.trim().toLowerCase().replace(/^\[(.*)\]$/, '$1');
}

/** true si el host es este equipo: `localhost`, `127.x.x.x` o `::1` (con o sin corchetes). */
export function esHostLoopback(host: string): boolean {
  const h = normalizar(host);
  return LOOPBACK.test(h) || h === '::1';
}

/**
 * true si se puede navegar a `redirectUri`: es http(s), su host (sin puerto) es exactamente el mostrado y, si es
 * `http:`, es de este equipo (un destino remoto sin TLS nunca recibe el código).
 */
export function destinoPermitido(redirectUri: string, hostMostrado: string): boolean {
  const host = hostDe(redirectUri);
  if (!host || normalizar(host) !== normalizar(hostMostrado)) return false;
  return new URL(redirectUri).protocol === 'https:' || esHostLoopback(host);
}

/** Lo que muestra la pantalla: nombre declarado (o `null`), host y si es remoto. */
export interface DestinoMostrado {
  readonly cliente: string | null;
  readonly host: string;
  readonly remoto: boolean;
}

/** `null` si la transacción no trae host de destino (la redirección no se admite): no se puede conectar. */
export function destinoMostrado(transaccion: Pick<TransaccionMcp, 'cliente_nombre' | 'redirect_host' | 'redirect_loopback'>): DestinoMostrado | null {
  const host = transaccion.redirect_host?.trim().toLowerCase();
  if (!host) return null;
  const nombre = transaccion.cliente_nombre?.trim();
  // Remoto si el servidor lo dice o si el host no es de este equipo (se toma el lado prudente).
  const remoto = transaccion.redirect_loopback !== true || !esHostLoopback(host);
  return { cliente: nombre ? nombre.slice(0, 80) : null, host, remoto };
}

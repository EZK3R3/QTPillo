/**
 * Cabeceras HTTP que el hosting de producción debe enviar con cada respuesta de apps/web
 * (docs/arquitectura/web.md §10). Son la fuente única del bloque de ejemplo de la documentación y
 * del servidor estático del gate de producción (`scripts/servir-dist.mjs`).
 *
 * La CSP por cabecera repite la de `<meta>` de src/index.html y añade lo que una meta no admite
 * (`frame-ancestors`), con `connect-src` e `img-src` limitados al host exacto del proyecto Supabase
 * en lugar de `*.supabase.co`. Nunca lleva `'unsafe-inline'` en `script-src`. Los orígenes del proveedor de
 * CAPTCHA (`captchaOrigenes`) entran en `script-src` y `frame-src` solo cuando hay clave (DA-19).
 */

/** Origen `https://host[:puerto]` de una URL, o null si no es una URL absoluta válida. */
export function origenDe(url) {
  if (!url) return null;
  try {
    const u = new URL(url);
    return `${u.protocol}//${u.host}`;
  } catch {
    return null;
  }
}

/**
 * CSP completa para producción. `supabaseUrl` fija el host exacto; `apiUrl` (API de custodia) añade su origen
 * a `connect-src`; `captchaOrigenes` añade el proveedor a `script-src` y `frame-src`.
 */
export function politicaContenido({ supabaseUrl = '', apiUrl = '', captchaOrigenes = [] } = {}) {
  const supabase = origenDe(supabaseUrl);
  const api = origenDe(apiUrl);
  const scripts = ["'self'", ...captchaOrigenes];
  const conexion = ["'self'"];
  const imagenes = ["'self'", 'blob:', 'data:'];
  if (supabase) {
    conexion.push(supabase, supabase.replace(/^https:/, 'wss:'));
    imagenes.push(supabase);
  }
  if (api && api !== supabase) conexion.push(api);
  return [
    "default-src 'self'",
    `script-src ${scripts.join(' ')}`,
    "style-src 'self' 'unsafe-inline' https://fonts.googleapis.com",
    'font-src https://fonts.gstatic.com',
    `img-src ${imagenes.join(' ')}`,
    `connect-src ${conexion.join(' ')}`,
    ...(captchaOrigenes.length ? [`frame-src ${captchaOrigenes.join(' ')}`] : []),
    "worker-src 'self'",
    "manifest-src 'self'",
    "object-src 'none'",
    "base-uri 'self'",
    "form-action 'self'",
    "frame-ancestors 'none'",
  ].join('; ');
}

/** Todas las cabeceras de seguridad que el hosting debe poner. */
export function cabecerasHosting(opciones = {}) {
  return {
    'Content-Security-Policy': politicaContenido(opciones),
    'Strict-Transport-Security': 'max-age=63072000; includeSubDomains',
    'X-Content-Type-Options': 'nosniff',
    'Referrer-Policy': 'no-referrer',
    'Permissions-Policy': 'camera=(self), geolocation=(self), microphone=(), payment=(), usb=()',
  };
}

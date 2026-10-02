/**
 * Cabeceras HTTP que el hosting de producción debe enviar con cada respuesta de apps/web
 * (docs/arquitectura/web.md §10). Son la fuente única del bloque de ejemplo de la documentación y
 * del servidor estático del gate de producción (`scripts/servir-dist.mjs`).
 *
 * La CSP por cabecera repite la de `<meta>` de src/index.html y añade lo que una meta no admite
 * (`frame-ancestors`), con `connect-src` e `img-src` limitados al host exacto del proyecto Supabase
 * en lugar de `*.supabase.co`. Nunca lleva `'unsafe-inline'` en `script-src`. Los orígenes del proveedor de
 * CAPTCHA (`captchaOrigenes`) entran en `script-src` y `frame-src` solo cuando hay clave (DA-19). El origen del
 * servidor MCP (`mcpUrl`) entra en `connect-src` porque la consola de integración lo llama con `fetch`.
 *
 * Fuentes (D3, R2.14): Lato y JetBrains Mono salen del propio origen (@fontsource, `src/styles/fuentes.css`), así que
 * `font-src` y `style-src` solo admiten `'self'` (más `'unsafe-inline'` en estilos, que usan los componentes) y ninguna
 * visita contacta a un tercero por defecto. `X-Frame-Options: DENY` repite `frame-ancestors 'none'` para los navegadores
 * que no aplican esa directiva (endurecimiento de la Res. MinTIC 1519 de 2020, Anexo 3, tomada como modelo).
 *
 * Por superficie (DA-54): el backoffice no captura, así que su `Permissions-Policy` niega también cámara y ubicación;
 * portal y todo las permiten al propio origen. El otro origen (portal ↔ backoffice) nunca entra en `connect-src` ni en
 * `form-action`: se llega a él navegando con `location.assign` o un enlace. `Referrer-Policy: no-referrer` en todas: el
 * fragmento del traspaso no viaja en la URL de la petición y ninguna ruta envía la URL de origen a terceros (DA-40).
 *
 * `'wasm-unsafe-eval'` (G4): solo portal y todo lo llevan en `script-src`, porque el detector de vehículos de la captura
 * (MediaPipe Tasks Vision) compila WebAssembly propio (`/mediapipe/wasm/`, mismo origen). Autoriza compilar wasm, no
 * `eval` ni `new Function`. El backoffice no captura y no lo lleva; la `<meta>` de src/index.html (común a las tres
 * superficies) sí lo declara, y como el navegador aplica la intersección de meta y cabecera, en el backoffice manda la
 * cabecera. MediaPipe corre en el hilo principal (sin workers ni blobs): `worker-src` no cambia.
 *
 * Aislamiento entre orígenes, en las tres superficies: `Cross-Origin-Opener-Policy: same-origin` (ninguna ventana de
 * otro origen conserva una referencia a esta: el traspaso portal → backoffice navega en la misma pestaña con
 * `location.assign`, sin `window.open` ni `window.opener`, y el consentimiento OAuth del MCP también) y
 * `Cross-Origin-Resource-Policy: same-origin` (otro origen no puede incrustar los recursos de este: el detector y su
 * WebAssembly, las fuentes, los blobs y el service worker salen del propio origen; ningún correo ni página de terceros
 * enlaza imágenes de la app). Sin `Cross-Origin-Embedder-Policy`: no hace falta aislamiento completo.
 *
 * Backoffice fuera de los buscadores: `X-Robots-Tag: noindex, nofollow` en cada respuesta y un `robots.txt` propio que
 * lo niega todo (`ROBOTS_BACKOFFICE`), servido por nginx (`generar-nginx.mjs`) y por `servir-dist.mjs` en lugar del
 * `public/robots.txt` común, que es el del portal.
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
 * a `connect-src`; `captchaOrigenes` añade el proveedor a `script-src` y `frame-src`; `wasm` añade `'wasm-unsafe-eval'`
 * a `script-src` (solo superficies que capturan).
 */
export function politicaContenido({ supabaseUrl = '', apiUrl = '', mcpUrl = '', captchaOrigenes = [], wasm = false } = {}) {
  const supabase = origenDe(supabaseUrl);
  const api = origenDe(apiUrl);
  const mcp = origenDe(mcpUrl);
  const scripts = ["'self'", ...(wasm ? ["'wasm-unsafe-eval'"] : []), ...captchaOrigenes];
  const conexion = ["'self'"];
  const imagenes = ["'self'", 'blob:', 'data:'];
  if (supabase) {
    conexion.push(supabase, supabase.replace(/^https:/, 'wss:'));
    imagenes.push(supabase);
  }
  if (api && api !== supabase) conexion.push(api);
  if (mcp && !conexion.includes(mcp)) conexion.push(mcp);
  return [
    "default-src 'self'",
    `script-src ${scripts.join(' ')}`,
    "style-src 'self' 'unsafe-inline'",
    "font-src 'self'",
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

/** Superficies con captura en vivo y detector de vehículos en el dispositivo (WebAssembly). */
export const SUPERFICIES_CON_WASM = ['portal', 'todo'];

/** `Permissions-Policy` por superficie: solo el portal (y todo) usan cámara y ubicación, y solo en su origen. */
export const PERMISOS_POR_SUPERFICIE = {
  portal: 'camera=(self), geolocation=(self), microphone=(), payment=(), usb=()',
  todo: 'camera=(self), geolocation=(self), microphone=(), payment=(), usb=()',
  backoffice: 'camera=(), geolocation=(), microphone=(), payment=(), usb=()',
};

/** `robots.txt` de la superficie del backoffice: nada se indexa. Portal y todo usan `public/robots.txt`. */
export const ROBOTS_BACKOFFICE = 'User-agent: *\nDisallow: /\n';

/** El `robots.txt` que reemplaza al de `dist` en la superficie, o `null` si se sirve el archivo. */
export function robotsDeSuperficie(superficie = 'todo') {
  return superficie === 'backoffice' ? ROBOTS_BACKOFFICE : null;
}

/** Todas las cabeceras de seguridad que el hosting debe poner. `superficie` (por defecto `todo`) fija los permisos. */
export function cabecerasHosting({ superficie = 'todo', ...opciones } = {}) {
  const permisos = PERMISOS_POR_SUPERFICIE[superficie];
  if (!permisos) throw new Error(`cabecerasHosting: superficie desconocida ${JSON.stringify(superficie)}`);
  return {
    'Content-Security-Policy': politicaContenido({ ...opciones, wasm: SUPERFICIES_CON_WASM.includes(superficie) }),
    'Strict-Transport-Security': 'max-age=63072000; includeSubDomains',
    'X-Frame-Options': 'DENY',
    'X-Content-Type-Options': 'nosniff',
    'Referrer-Policy': 'no-referrer',
    'Permissions-Policy': permisos,
    'Cross-Origin-Opener-Policy': 'same-origin',
    'Cross-Origin-Resource-Policy': 'same-origin',
    ...(superficie === 'backoffice' ? { 'X-Robots-Tag': 'noindex, nofollow' } : {}),
  };
}

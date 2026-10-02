import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { dirname, resolve } from 'node:path';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';

import { Generator } from '@angular/service-worker/config';

import { PERMISOS_POR_SUPERFICIE, ROBOTS_BACKOFFICE, SUPERFICIES_CON_WASM, cabecerasHosting, origenDe, politicaContenido, robotsDeSuperficie } from './cabeceras-hosting.mjs';
import { fuentesCsp } from './generar-environment.mjs';
import { verificarManifiesto } from './verificar-ngsw.mjs';

const directivas = (csp) => new Map(csp.split(';').map((d) => d.trim().split(/\s+/)).map(([n, ...f]) => [n, f]));

const raizWeb = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const leer = (ruta) => readFileSync(resolve(raizWeb, ruta), 'utf8');
const requerir = createRequire(import.meta.url);
const SUPERFICIES = ['portal', 'backoffice', 'todo'];

test('cabeceras de hosting: CSP con frame-ancestors, sin unsafe-inline en scripts y host exacto de Supabase', () => {
  const csp = directivas(politicaContenido({ supabaseUrl: 'https://abcdefgh.supabase.co' }));
  assert.deepEqual(csp.get('frame-ancestors'), ["'none'"]);
  assert.deepEqual(csp.get('script-src'), ["'self'"]);
  assert.deepEqual(csp.get('object-src'), ["'none'"]);
  assert.deepEqual(csp.get('base-uri'), ["'self'"]);
  assert.deepEqual(csp.get('form-action'), ["'self'"]);
  assert.deepEqual(csp.get('connect-src'), ["'self'", 'https://abcdefgh.supabase.co', 'wss://abcdefgh.supabase.co']);
  assert.ok(!csp.get('connect-src').some((f) => f.includes('*')), 'connect-src sin comodines');
  assert.ok(csp.get('img-src').includes('https://abcdefgh.supabase.co'));
  assert.equal(csp.has('frame-src'), false, 'sin CAPTCHA no hay frame-src: los marcos caen en default-src self');
});

test('cabeceras de hosting: el origen de la API entra en connect-src; sin Supabase no hay orígenes remotos', () => {
  const conApi = directivas(politicaContenido({ supabaseUrl: 'https://abcdefgh.supabase.co', apiUrl: 'https://api.qtpillo.example/v1' }));
  assert.ok(conApi.get('connect-src').includes('https://api.qtpillo.example'));
  const sinNada = directivas(politicaContenido());
  assert.deepEqual(sinNada.get('connect-src'), ["'self'"]);
  assert.equal(origenDe('no es url'), null);
});

test('cabeceras de hosting: el origen del servidor MCP entra en connect-src y solo una vez', () => {
  const con = directivas(
    politicaContenido({ supabaseUrl: 'https://abcdefgh.supabase.co', apiUrl: 'https://api.qtpillo.example', mcpUrl: 'https://mcp.qtpillo.example/mcp' }),
  );
  assert.deepEqual(con.get('connect-src'), [
    "'self'",
    'https://abcdefgh.supabase.co',
    'wss://abcdefgh.supabase.co',
    'https://api.qtpillo.example',
    'https://mcp.qtpillo.example',
  ]);
  const mismoOrigen = directivas(politicaContenido({ apiUrl: 'https://api.qtpillo.example', mcpUrl: 'https://api.qtpillo.example/mcp' }));
  assert.deepEqual(mismoOrigen.get('connect-src'), ["'self'", 'https://api.qtpillo.example']);
  assert.ok(!politicaContenido({ supabaseUrl: 'https://abcdefgh.supabase.co' }).includes('mcp.'), 'sin PUBLIC_MCP_URL no aparece ningún origen del MCP');
});

test('cabeceras de hosting: el proveedor de CAPTCHA entra en script-src y frame-src solo cuando se pasa (con clave)', () => {
  const con = directivas(politicaContenido({ supabaseUrl: 'https://abcdefgh.supabase.co', captchaOrigenes: ['https://challenges.cloudflare.com'] }));
  assert.deepEqual(con.get('script-src'), ["'self'", 'https://challenges.cloudflare.com']);
  assert.deepEqual(con.get('frame-src'), ['https://challenges.cloudflare.com']);
  assert.ok(!con.get('script-src').includes("'unsafe-inline'"));
  const sin = politicaContenido({ supabaseUrl: 'https://abcdefgh.supabase.co', captchaOrigenes: [] });
  assert.ok(!sin.includes('challenges.cloudflare.com'));
});

test('cabeceras de hosting: HSTS, nosniff, Referrer-Policy y Permissions-Policy de cámara y ubicación', () => {
  const c = cabecerasHosting({ supabaseUrl: 'https://abcdefgh.supabase.co' });
  assert.match(c['Strict-Transport-Security'], /max-age=\d{8,}; includeSubDomains/);
  assert.equal(c['X-Content-Type-Options'], 'nosniff');
  assert.equal(c['Referrer-Policy'], 'no-referrer');
  assert.match(c['Permissions-Policy'], /camera=\(self\), geolocation=\(self\)/);
});

test('cabeceras por superficie (DA-54): el backoffice niega cámara y ubicación; portal y todo las permiten a su origen', () => {
  const backoffice = cabecerasHosting({ superficie: 'backoffice', supabaseUrl: 'https://abcdefgh.supabase.co' });
  assert.equal(backoffice['Permissions-Policy'], 'camera=(), geolocation=(), microphone=(), payment=(), usb=()');
  assert.equal(backoffice['Referrer-Policy'], 'no-referrer');
  for (const superficie of ['portal', 'todo']) {
    assert.match(cabecerasHosting({ superficie })['Permissions-Policy'], /^camera=\(self\), geolocation=\(self\), microphone=\(\)/);
  }
  assert.equal(cabecerasHosting()['Permissions-Policy'], PERMISOS_POR_SUPERFICIE.todo);
  assert.throws(() => cabecerasHosting({ superficie: 'admin' }), /superficie desconocida/);
});

test('cabeceras por superficie: la CSP solo difiere en wasm-unsafe-eval y nunca lleva el otro origen, http:// ni form-action ajeno', () => {
  const base = { supabaseUrl: 'https://abcdefgh.supabase.co', apiUrl: 'https://api.qtpillo.test' };
  const csp = ['portal', 'backoffice', 'todo'].map((superficie) => cabecerasHosting({ superficie, ...base })['Content-Security-Policy']);
  assert.equal(new Set(csp.map((c) => c.replace(" 'wasm-unsafe-eval'", ''))).size, 1);
  for (const politica of csp) {
    assert.ok(!/portal\.qtpillo\.test|backoffice\.qtpillo\.test/.test(politica), 'sin el otro origen');
    assert.ok(!/http:\/\//.test(politica), 'sin http://');
    assert.deepEqual(directivas(politica).get('form-action'), ["'self'"]);
    assert.deepEqual(directivas(politica).get('frame-ancestors'), ["'none'"]);
  }
});

test("cabeceras por superficie (G4): 'wasm-unsafe-eval' solo en portal y todo, nunca 'unsafe-eval' ni en el backoffice", () => {
  assert.deepEqual(SUPERFICIES_CON_WASM, ['portal', 'todo']);
  const base = { supabaseUrl: 'https://abcdefgh.supabase.co', captchaOrigenes: ['https://challenges.cloudflare.com'] };
  for (const superficie of ['portal', 'todo']) {
    const scripts = directivas(cabecerasHosting({ superficie, ...base })['Content-Security-Policy']).get('script-src');
    assert.deepEqual(scripts, ["'self'", "'wasm-unsafe-eval'", 'https://challenges.cloudflare.com'], superficie);
  }
  const backoffice = cabecerasHosting({ superficie: 'backoffice', ...base })['Content-Security-Policy'];
  assert.deepEqual(directivas(backoffice).get('script-src'), ["'self'", 'https://challenges.cloudflare.com']);
  for (const superficie of ['portal', 'backoffice', 'todo']) {
    const politica = cabecerasHosting({ superficie, ...base })['Content-Security-Policy'];
    assert.ok(!/(^|\s)'unsafe-eval'/.test(politica), `${superficie} sin 'unsafe-eval'`);
    assert.deepEqual(directivas(politica).get('worker-src'), ["'self'"], `${superficie}: MediaPipe no usa workers blob:`);
  }
  assert.deepEqual(directivas(politicaContenido()).get('script-src'), ["'self'"], 'sin superficie explícita, politicaContenido no añade wasm');
});

test("fuentes propias (R2.14): font-src 'self' y style-src sin terceros en las tres superficies, con y sin CAPTCHA", () => {
  for (const captchaOrigenes of [[], ['https://challenges.cloudflare.com']]) {
    for (const superficie of SUPERFICIES) {
      const csp = cabecerasHosting({ superficie, supabaseUrl: 'https://abcdefgh.supabase.co', captchaOrigenes })['Content-Security-Policy'];
      assert.deepEqual(directivas(csp).get('font-src'), ["'self'"], superficie);
      assert.deepEqual(directivas(csp).get('style-src'), ["'self'", "'unsafe-inline'"], superficie);
      assert.doesNotMatch(csp, /fonts\.(googleapis|gstatic)\.com/, superficie);
    }
  }
});

test('X-Frame-Options: DENY en las tres superficies, junto a frame-ancestors none', () => {
  for (const superficie of SUPERFICIES) {
    const cabeceras = cabecerasHosting({ superficie, supabaseUrl: 'https://abcdefgh.supabase.co' });
    assert.equal(cabeceras['X-Frame-Options'], 'DENY', superficie);
    assert.deepEqual(directivas(cabeceras['Content-Security-Policy']).get('frame-ancestors'), ["'none'"], superficie);
  }
});

test('costura productiva (E6.2): el diagrama de Simulación es SVG inline y no obliga a relajar la CSP del backoffice', () => {
  const cabeceras = cabecerasHosting({
    superficie: 'backoffice',
    supabaseUrl: 'https://abcdefgh.supabase.co',
    apiUrl: 'https://api.qtpillo.example',
  });
  const csp = directivas(cabeceras['Content-Security-Policy']);
  assert.deepEqual(csp.get('script-src'), ["'self'"], 'el SVG inline no añade orígenes ni unsafe-inline a script-src');
  assert.equal(csp.has('frame-src'), false, 'sin CAPTCHA el diagrama no necesita frame-src');
  assert.deepEqual(csp.get('frame-ancestors'), ["'none'"], 'el diagrama no se embebe: frame-ancestors sigue en none');
  assert.deepEqual(csp.get('font-src'), ["'self'"], 'el diagrama no introduce fuentes data: ni externas');
  assert.equal(cabeceras['X-Frame-Options'], 'DENY');

  // La costura real: el markup que se sirve sale de estos archivos; si alguno metiera un script, un iframe, una fuente
  // data: o un HEX, la CSP de producción lo bloquearía y este test lo delata antes que la consola del navegador.
  const componente = leer('src/app/funcionalidades/backoffice/admin/admin-simulacion.component.ts');
  const modelo = leer('src/app/funcionalidades/backoffice/admin/simulacion-diagrama.logica.ts');
  const candidate = leer('src/app/funcionalidades/backoffice/admin/simulacion-candidate.json');
  for (const [nombre, fuente] of [['componente', componente], ['modelo', modelo], ['candidate', candidate]]) {
    assert.doesNotMatch(fuente, /<script/i, `${nombre}: sin scripts inline`);
    assert.doesNotMatch(fuente, /foreignObject/i, `${nombre}: sin foreignObject`);
    assert.doesNotMatch(fuente, /\son[a-z]+\s*=/i, `${nombre}: sin manejadores en línea`);
    assert.doesNotMatch(fuente, /xlink:href|https?:\/\//i, `${nombre}: sin recursos externos`);
    assert.doesNotMatch(fuente, /@font-face/i, `${nombre}: sin @font-face (font-src 'self')`);
    assert.doesNotMatch(fuente, /data:(font|application)/i, `${nombre}: sin fuentes data:`);
    assert.doesNotMatch(fuente, /#[0-9a-fA-F]{3,6}\b/, `${nombre}: sin HEX, solo tokens`);
  }
  assert.match(componente, /data-testid="diagrama-pipeline"/, 'el diagrama se identifica con su testid');
  assert.match(componente, /var\(--qx-/, 'el SVG se pinta solo con tokens de la marca');
});

test('meta CSP de src/index.html: sin Google Fonts y con las mismas fuentes que la cabecera en las directivas comunes', () => {
  const index = leer('src/index.html');
  assert.doesNotMatch(index, /fonts\.g/, 'ni preconnect ni hoja de Google Fonts');
  assert.doesNotMatch(index, /<link\b[^>]*rel="(preconnect|stylesheet)"[^>]*https:/, 'ninguna hoja ni conexión previa a otro origen');
  const cabecera = directivas(cabecerasHosting({ superficie: 'todo', supabaseUrl: 'https://abcdefgh.supabase.co' })['Content-Security-Policy']);
  for (const directiva of ['default-src', 'script-src', 'style-src', 'font-src', 'object-src', 'base-uri', 'form-action']) {
    assert.deepEqual(fuentesCsp(index, directiva), cabecera.get(directiva), directiva);
  }
  // Producción (DA-54): la meta conserva la API y el MCP propios en connect-src.
  const conexion = fuentesCsp(index, 'connect-src');
  for (const origen of ['https://api.qtpillo.com', 'https://mcp.qtpillo.com']) assert.ok(conexion.includes(origen), origen);
});

test('ngsw: precarga en el grupo app los .woff2 que el build copia a media/ y deja el respaldo .woff en un grupo lazy', async () => {
  const config = JSON.parse(leer('ngsw-config.json'));
  // Nombres como los escribe @angular/build con outputHashing all: media/[name]-[hash].[ext].
  const fuentes = ['/media/lato-latin-400-normal-ABCDEFGH.woff2', '/media/lato-latin-700-normal-IJKLMNOP.woff2', '/media/jetbrains-mono-latin-400-normal-QRSTUVWX.woff2'];
  const respaldo = '/media/lato-latin-400-normal-YZ234567.woff';
  const archivos = ['/index.html', '/main-ABCDEFGH.js', '/styles-ABCDEFGH.css', '/icons/isologo.svg', ...fuentes, respaldo];
  const sistema = { list: async () => archivos, read: async () => '', hash: async () => '0' };
  const manifiesto = await new Generator(sistema, '/').process(config);
  const grupo = (nombre) => manifiesto.assetGroups.find((g) => g.name === nombre);
  assert.equal(grupo('app').installMode, 'prefetch');
  for (const fuente of fuentes) assert.ok(grupo('app').urls.includes(fuente), fuente);
  assert.ok(!grupo('app').urls.includes(respaldo), 'el .woff no se precarga: los navegadores con woff2 no lo piden');
  assert.equal(grupo('assets').installMode, 'lazy');
  assert.ok(grupo('assets').urls.includes(respaldo));
  assert.deepEqual(verificarManifiesto(manifiesto).errores, []);
});

test('fuentes.css: solo @fontsource (OFL-1.1) latin de Lato 400 y 700 y JetBrains Mono 400, con font-display swap y archivos locales', () => {
  const css = leer('src/styles/fuentes.css');
  const importadas = [...css.matchAll(/@import\s+'([^']+)';/g)].map((m) => m[1]);
  assert.deepEqual(importadas, ['@fontsource/lato/latin-400.css', '@fontsource/lato/latin-700.css', '@fontsource/jetbrains-mono/latin-400.css']);
  assert.doesNotMatch(css, /url\(|https?:/, 'fuentes.css no trae URLs propias ni remotas');
  for (const hoja of importadas) {
    const contenido = readFileSync(requerir.resolve(hoja), 'utf8');
    assert.match(contenido, /font-display: swap;/, hoja);
    const urls = [...contenido.matchAll(/url\(([^)]+)\)/g)].map((m) => m[1]);
    assert.ok(urls.length > 0 && urls.every((u) => u.startsWith('./files/') && /-latin-\d{3}-normal\.woff2?$/.test(u)), `${hoja}: ${urls.join(', ')}`);
  }
  for (const paquete of ['@fontsource/lato', '@fontsource/jetbrains-mono']) {
    assert.equal(requerir(`${paquete}/package.json`).license, 'OFL-1.1', paquete);
  }
});

test('aislamiento entre orígenes: COOP y CORP same-origin en las tres superficies, sin COEP', () => {
  for (const superficie of SUPERFICIES) {
    const c = cabecerasHosting({ superficie, supabaseUrl: 'https://abcdefgh.supabase.co' });
    assert.equal(c['Cross-Origin-Opener-Policy'], 'same-origin', superficie);
    assert.equal(c['Cross-Origin-Resource-Policy'], 'same-origin', superficie);
    assert.equal(c['Cross-Origin-Embedder-Policy'], undefined, superficie);
  }
});

test('COOP same-origin no rompe el traspaso ni el OAuth: ningún código de la app abre ventanas ni usa window.opener', () => {
  const { readdirSync, statSync } = requerir('node:fs');
  const archivos = [];
  const recorrer = (carpeta) => {
    for (const nombre of readdirSync(carpeta)) {
      const ruta = resolve(carpeta, nombre);
      if (statSync(ruta).isDirectory()) recorrer(ruta);
      else if (nombre.endsWith('.ts') && !nombre.endsWith('.spec.ts')) archivos.push(ruta);
    }
  };
  recorrer(resolve(raizWeb, 'src/app'));
  assert.ok(archivos.length > 50);
  for (const archivo of archivos) {
    const codigo = readFileSync(archivo, 'utf8');
    assert.ok(!/\b(window|globalThis)\.open\(|\.opener\b/.test(codigo), archivo);
  }
});

test('backoffice fuera de los buscadores: X-Robots-Tag y robots.txt propio solo en esa superficie', () => {
  assert.equal(cabecerasHosting({ superficie: 'backoffice' })['X-Robots-Tag'], 'noindex, nofollow');
  assert.equal(cabecerasHosting({ superficie: 'portal' })['X-Robots-Tag'], undefined);
  assert.equal(cabecerasHosting({ superficie: 'todo' })['X-Robots-Tag'], undefined);
  assert.equal(robotsDeSuperficie('backoffice'), ROBOTS_BACKOFFICE);
  assert.equal(ROBOTS_BACKOFFICE, 'User-agent: *\nDisallow: /\n');
  assert.equal(robotsDeSuperficie('portal'), null);
  assert.equal(robotsDeSuperficie('todo'), null);
  assert.equal(robotsDeSuperficie(), null);
  // El robots.txt de dist (público) es el del portal: el backoffice nunca lo sirve.
  assert.match(leer('public/robots.txt'), /Disallow: \/backoffice/);
});


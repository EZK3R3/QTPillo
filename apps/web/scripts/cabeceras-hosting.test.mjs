import assert from 'node:assert/strict';
import { test } from 'node:test';

import { PERMISOS_POR_SUPERFICIE, SUPERFICIES_CON_WASM, cabecerasHosting, origenDe, politicaContenido } from './cabeceras-hosting.mjs';

const directivas = (csp) => new Map(csp.split(';').map((d) => d.trim().split(/\s+/)).map(([n, ...f]) => [n, f]));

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

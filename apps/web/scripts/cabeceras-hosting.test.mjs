import assert from 'node:assert/strict';
import { test } from 'node:test';

import { cabecerasHosting, origenDe, politicaContenido } from './cabeceras-hosting.mjs';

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

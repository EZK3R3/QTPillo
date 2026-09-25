// Pruebas de los scripts sin dependencias de apps/web: `node --test scripts/*.test.mjs` (encadenado en `check`).
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';

import { auditar, contraste, leerTemas, pares } from './auditar-contraste.mjs';
import { argumentosConSuperficie, esProduccion, leerConfiguracion } from './construir.mjs';
import {
  MODOS_GALERIA,
  ORIGENES_CAPTCHA,
  SUPERFICIES,
  cuerpoCaptura,
  fuentesCsp,
  generarIndexBackoffice,
  generarIndexDesarrollo,
  origenCubierto,
  payloadJwt,
  validarApi,
  validarCaptcha,
  validarClaveAnon,
  validarDecision,
  validarGaleria,
  validarIndexProduccion,
  validarIngesta,
  validarMcp,
  validarOrigenSuperficie,
  validarSuperficie,
  valorEntorno,
} from './generar-environment.mjs';
import { cumpleVersion, mensajeError } from './requerir-node.mjs';

const raizWeb = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const indexVigente = readFileSync(resolve(raizWeb, 'src', 'index.html'), 'utf8');

const indexCon = (connectSrc, extra = '') => `<!doctype html><html><head>
  <meta http-equiv="Content-Security-Policy"
        content="default-src 'self'; script-src 'self'; connect-src ${connectSrc}; img-src 'self' blob:${extra}">
</head><body></body></html>`;

const TURNSTILE = 'https://challenges.cloudflare.com';
const indexConCaptcha = `<!doctype html><html><head>
  <meta http-equiv="Content-Security-Policy"
        content="default-src 'self'; script-src 'self' ${TURNSTILE}; frame-src ${TURNSTILE}; connect-src 'self' https://*.supabase.co">
</head><body></body></html>`;

test('guarda de ingesta: adaptador válido y URL obligatoria solo con api', () => {
  assert.deepEqual(validarIngesta({ adaptador: 'rpc', apiUrl: '' }), []);
  assert.deepEqual(validarIngesta({ adaptador: 'api', apiUrl: 'https://api.qtpillo.example' }), []);
  assert.match(validarIngesta({ adaptador: 'api', apiUrl: '' })[0], /obligatoria/);
  assert.match(validarIngesta({ adaptador: 'sql', apiUrl: '' })[0], /'rpc' o 'api'/);
});

test('guarda de la API: https exige el origen en connect-src de src/index.html con un mensaje accionable', () => {
  const html = indexCon("'self' https://*.supabase.co wss://*.supabase.co https://api.qtpillo.example");
  assert.deepEqual(validarApi({ apiUrl: '', html }), []);
  assert.deepEqual(validarApi({ apiUrl: 'https://api.qtpillo.example/v1', html }), []);
  assert.deepEqual(validarApi({ apiUrl: 'https://api.qtpillo.example/v1', html: indexCon("'self'") }), [
    'Añade https://api.qtpillo.example a connect-src en apps/web/src/index.html antes de usar la API https://api.qtpillo.example',
  ]);
  assert.match(validarApi({ apiUrl: 'http://api.qtpillo.example', html })[0], /https:\/\//);
  assert.match(validarApi({ apiUrl: 'https://', html })[0], /no es una URL válida/);
  // El index.html vigente no autoriza ninguna API propia.
  assert.equal(validarApi({ apiUrl: 'https://api.qtpillo.example', html: indexVigente }).length, 1);
});

test('guarda de la API (DA-30): loopback pasa en desarrollo sin tocar src/index.html y falla en producción', () => {
  for (const url of ['http://localhost:8000', 'http://127.0.0.1:8000/v1', 'http://localhost']) {
    assert.deepEqual(validarApi({ apiUrl: url, html: indexVigente }), [], url);
    const errores = validarApi({ apiUrl: url, html: indexVigente, produccion: true });
    assert.equal(errores.length, 1, url);
    assert.match(errores[0], /origen local/);
    assert.match(errores[0], /DA-30/);
  }
  assert.deepEqual(validarApi({ apiUrl: 'https://api.qtpillo.example', html: indexCon("'self' https://api.qtpillo.example"), produccion: true }), []);
});

test('guarda del MCP: misma regla que la API, con su propio nombre de variable y sin error cuando está vacía', () => {
  assert.deepEqual(validarMcp({ mcpUrl: '', html: indexVigente }), [], 'vacía = transporte MCP deshabilitado');
  assert.deepEqual(validarMcp({ mcpUrl: 'http://localhost:8765', html: indexVigente }), [], 'loopback vale en desarrollo');
  assert.match(validarMcp({ mcpUrl: 'http://localhost:8765', html: indexVigente, produccion: true })[0], /PUBLIC_MCP_URL/);
  assert.match(validarMcp({ mcpUrl: 'ws://mcp.qtpillo.example', html: indexVigente })[0], /PUBLIC_MCP_URL debe empezar por https/);
  assert.deepEqual(validarMcp({ mcpUrl: 'https://mcp.qtpillo.example', html: indexVigente }), [
    'Añade https://mcp.qtpillo.example a connect-src en apps/web/src/index.html antes de usar el servidor MCP https://mcp.qtpillo.example',
  ]);
  assert.deepEqual(validarMcp({ mcpUrl: 'https://mcp.qtpillo.example', html: indexCon("'self' https://mcp.qtpillo.example") }), []);
});

test('índice de desarrollo: admite varios orígenes loopback (API y MCP) sin repetirlos', () => {
  const conDos = generarIndexDesarrollo(indexVigente, ['http://localhost:8000/v1', 'http://127.0.0.1:8765']);
  const conexion = fuentesCsp(conDos, 'connect-src');
  assert.ok(conexion.includes('http://localhost:8000') && conexion.includes('http://127.0.0.1:8765'), conexion.join(' '));
  const repetido = generarIndexDesarrollo(indexVigente, ['http://localhost:8000', 'http://localhost:8000/mcp']);
  assert.equal((repetido.match(/http:\/\/localhost:8000/g) ?? []).length, 1);
  assert.deepEqual(fuentesCsp(generarIndexDesarrollo(indexVigente, ['', '']), 'connect-src'), fuentesCsp(indexVigente, 'connect-src'));
});

test('índice de desarrollo: solo con loopback añade el origen a connect-src; siempre lleva la marca de generado', () => {
  const sinApi = generarIndexDesarrollo(indexVigente, '');
  assert.match(sinApi, /GENERADO por scripts\/generar-environment\.mjs/);
  assert.deepEqual(fuentesCsp(sinApi, 'connect-src'), fuentesCsp(indexVigente, 'connect-src'));
  assert.ok(!/http:\/\//.test(sinApi));

  const conLoopback = generarIndexDesarrollo(indexVigente, 'http://localhost:8000/v1');
  const conexion = fuentesCsp(conLoopback, 'connect-src');
  assert.ok(conexion.includes('http://localhost:8000'), conexion.join(' '));
  assert.ok(origenCubierto('http://localhost:8000', conexion));
  assert.deepEqual(fuentesCsp(conLoopback, 'script-src'), fuentesCsp(indexVigente, 'script-src'), 'las demás directivas no cambian');
  assert.equal((conLoopback.match(/http:\/\/localhost:8000/g) ?? []).length, 1);

  const conHttps = generarIndexDesarrollo(indexVigente, 'https://api.qtpillo.example');
  assert.deepEqual(fuentesCsp(conHttps, 'connect-src'), fuentesCsp(indexVigente, 'connect-src'), 'una API https no entra por el índice de desarrollo');
  const sinConnect = generarIndexDesarrollo(`<!doctype html><meta http-equiv="Content-Security-Policy" content="default-src 'self'">`, 'http://127.0.0.1:8000');
  assert.deepEqual(fuentesCsp(sinConnect, 'connect-src'), ["'self'", 'http://127.0.0.1:8000']);
});

test('src/index.html de producción: nunca http:// ni unsafe-eval; el vigente cumple', () => {
  assert.deepEqual(validarIndexProduccion(indexVigente), []);
  assert.match(validarIndexProduccion(indexCon("'self' http://localhost:8000"))[0], /http:\/\//);
  assert.match(validarIndexProduccion(indexCon("'self'", "; script-src 'self' 'unsafe-eval'"))[0], /unsafe-eval/);
  assert.equal((indexVigente.match(/http:\/\//g) ?? []).length, 0);
  // El detector de la captura compila WebAssembly propio: 'wasm-unsafe-eval' no es 'unsafe-eval' (G4).
  assert.deepEqual(fuentesCsp(indexVigente, 'script-src'), ["'self'", "'wasm-unsafe-eval'"]);
});

test('guarda de CAPTCHA (DA-19): proveedor y clave van juntos; sin ellos el vigente no lleva el origen del proveedor', () => {
  assert.deepEqual(ORIGENES_CAPTCHA, { turnstile: [TURNSTILE] });
  assert.deepEqual(validarCaptcha({ proveedor: '', clave: '', html: indexVigente }), []);
  assert.match(validarCaptcha({ proveedor: 'hcaptcha', clave: 'x', html: indexVigente })[0], /vacío o 'turnstile'/);
  assert.match(validarCaptcha({ proveedor: 'turnstile', clave: '', html: indexVigente })[0], /exige PUBLIC_CAPTCHA_SITE_KEY/);
  assert.match(validarCaptcha({ proveedor: '', clave: '1x00000000000000000000AA', html: indexVigente })[0], /exige PUBLIC_CAPTCHA_PROVEEDOR/);
});

test('guarda de CAPTCHA (E8.3): con clave exige el origen en script-src y frame-src; sin clave exige que no esté', () => {
  const conClave = { proveedor: 'turnstile', clave: '1x00000000000000000000AA' };
  const faltan = validarCaptcha({ ...conClave, html: indexVigente });
  assert.equal(faltan.length, 2);
  assert.match(faltan[0], /Añade https:\/\/challenges\.cloudflare\.com a script-src/);
  assert.match(faltan[1], /Añade https:\/\/challenges\.cloudflare\.com a frame-src/);
  assert.deepEqual(validarCaptcha({ ...conClave, html: indexConCaptcha }), []);
  const soloScript = `<!doctype html><meta http-equiv="Content-Security-Policy" content="default-src 'self'; script-src 'self' ${TURNSTILE}; connect-src 'self'">`;
  const faltaFrame = validarCaptcha({ ...conClave, html: soloScript });
  assert.equal(faltaFrame.length, 1);
  assert.match(faltaFrame[0], /frame-src/);

  const sobran = validarCaptcha({ proveedor: '', clave: '', html: indexConCaptcha });
  assert.equal(sobran.length, 2);
  assert.match(sobran[0], /Quita https:\/\/challenges\.cloudflare\.com de script-src/);
  assert.match(sobran[1], /Quita https:\/\/challenges\.cloudflare\.com de frame-src/);
});

test('guarda de decisión (DA-22): insert|api; api explícito sin URL es error, no un insert silencioso (DA-22)', () => {
  assert.deepEqual(validarDecision({ adaptador: 'insert', apiUrl: '' }), { errores: [], avisos: [], adaptador: 'insert' });
  assert.deepEqual(validarDecision({ adaptador: 'api', apiUrl: 'https://api.qtpillo.example' }), { errores: [], avisos: [], adaptador: 'api' });
  const sinUrl = validarDecision({ adaptador: 'api', apiUrl: '' });
  assert.equal(sinUrl.errores.length, 1);
  assert.match(sinUrl.errores[0], /PUBLIC_DECISION_ADAPTADOR=api exige PUBLIC_API_URL/);
  assert.deepEqual(sinUrl.avisos, []);
  assert.equal(validarDecision({ adaptador: ' api ', apiUrl: '' }).errores.length, 1);
  assert.match(validarDecision({ adaptador: 'rpc', apiUrl: '' }).errores[0], /'insert' o 'api'/);
});

test('guarda de decisión (DA-22): api es el predeterminado con API; sin API el predeterminado es insert con aviso (CI sigue en verde)', () => {
  for (const apiUrl of ['https://api.qtpillo.example', 'http://localhost:8000']) {
    assert.deepEqual(validarDecision({ adaptador: '', apiUrl }), { errores: [], avisos: [], adaptador: 'api' }, apiUrl);
    assert.deepEqual(validarDecision({ adaptador: undefined, apiUrl }), { errores: [], avisos: [], adaptador: 'api' }, apiUrl);
  }
  const sinNada = validarDecision({ adaptador: '', apiUrl: '' });
  assert.deepEqual(sinNada.errores, []);
  assert.equal(sinNada.adaptador, 'insert');
  assert.equal(sinNada.avisos.length, 1);
  assert.match(sinNada.avisos[0], /sin definir y sin PUBLIC_API_URL: se usa insert/);
  assert.match(sinNada.avisos[0], /exige la API de custodia/);
  assert.match(sinNada.avisos[0], /migración 50/);
  assert.match(sinNada.avisos[0], /DEC-SOLO-API/);
  // Un valor explícito sigue mandando aunque haya API.
  assert.deepEqual(validarDecision({ adaptador: 'insert', apiUrl: 'https://api.qtpillo.example' }), { errores: [], avisos: [], adaptador: 'insert' });
});

/** JWT sintético (firma falsa): solo importa el payload, que es lo que la guarda lee. */
const jwt = (payload) => ['eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9', Buffer.from(JSON.stringify(payload)).toString('base64url'), 'firma-sintetica'].join('.');

test('guarda de la clave del cliente: solo anon o publishable; service_role, authenticated, sb_secret_ y formatos desconocidos fallan', () => {
  assert.deepEqual(validarClaveAnon(''), []);
  assert.deepEqual(validarClaveAnon(jwt({ iss: 'supabase', ref: 'abcdefghijklmnop', role: 'anon' })), []);
  assert.deepEqual(validarClaveAnon('sb_publishable_AbCdEf123'), []);

  const servicio = validarClaveAnon(jwt({ iss: 'supabase', role: 'service_role' }));
  assert.equal(servicio.length, 1);
  assert.match(servicio[0], /no es la clave anon \(role="service_role"\)/);
  // La palabra no aparece en el texto de la clave: solo se ve al decodificar el payload.
  assert.ok(!/service_role/i.test(jwt({ role: 'service_role' })));

  assert.match(validarClaveAnon(jwt({ role: 'authenticated' }))[0], /role="authenticated"/);
  assert.match(validarClaveAnon(jwt({ iss: 'supabase' }))[0], /role=null/);
  assert.match(validarClaveAnon('sb_secret_x')[0], /clave secreta \(sb_secret_\)/);
  assert.match(validarClaveAnon('clave-cualquiera')[0], /no es un JWT legible ni una clave sb_publishable_/);
  assert.match(validarClaveAnon('a.b.c')[0], /no es un JWT legible/);
  assert.equal(payloadJwt('x.' + Buffer.from('[1]').toString('base64url') + '.y'), null);
});

test('precedencia única del entorno: el proceso manda sobre .env, incluso vacío; sin proceso, el archivo; sin ambos, el predeterminado', () => {
  const archivo = { PUBLIC_API_URL: 'http://localhost:8000', PUBLIC_INGESTA_ADAPTADOR: 'api' };
  assert.equal(valorEntorno('PUBLIC_API_URL', { archivo, proceso: { PUBLIC_API_URL: 'https://api.qtpillo.example' } }), 'https://api.qtpillo.example');
  assert.equal(valorEntorno('PUBLIC_API_URL', { archivo, proceso: { PUBLIC_API_URL: '' } }), '');
  assert.equal(valorEntorno('PUBLIC_API_URL', { archivo, proceso: {} }), 'http://localhost:8000');
  assert.equal(valorEntorno('PUBLIC_INGESTA_ADAPTADOR', { archivo, proceso: { PUBLIC_INGESTA_ADAPTADOR: '  ' } }, 'rpc'), 'rpc');
  assert.equal(valorEntorno('PUBLIC_POLLING_MS', { archivo, proceso: {} }, '30000'), '30000');

  // servir-dist.mjs (cabeceras del gate de producción) usa la misma función y no mezcla el entorno a mano.
  const servir = readFileSync(resolve(raizWeb, 'scripts', 'servir-dist.mjs'), 'utf8');
  assert.match(servir, /import \{[^}]*\bvalorEntorno\b[^}]*\} from '\.\/generar-environment\.mjs'/);
  assert.ok(!/\.\.\.process\.env/.test(servir), 'servir-dist no combina process.env con .env por su cuenta');
  assert.ok(!/function leerEnv/.test(servir), 'servir-dist no tiene un lector de .env propio');
});

test('galería de la captura (DA-61): vacía o demo; cualquier otro valor es error con un mensaje accionable', () => {
  assert.deepEqual(MODOS_GALERIA, ['', 'demo']);
  assert.deepEqual(validarGaleria(''), []);
  assert.deepEqual(validarGaleria(undefined), []);
  assert.deepEqual(validarGaleria('demo'), []);
  assert.deepEqual(validarGaleria('  demo  '), []);
  for (const valor of ['Demo', 'DEMO', 'si', 'true', '1', 'activa', 'produccion']) {
    const errores = validarGaleria(valor);
    assert.equal(errores.length, 1, valor);
    assert.match(errores[0], /PUBLIC_CAPTURA_GALERIA debe ser vacía o 'demo'/);
    assert.match(errores[0], new RegExp(`llegó ${JSON.stringify(valor)}`));
    assert.match(errores[0], /'demo' muestra «Subir desde galería»/);
  }
});

test('galería de la captura (DA-61): el valor viaja en environment.captura.ts (chunk lazy), nunca en environment.ts', () => {
  const generador = readFileSync(resolve(raizWeb, 'scripts', 'generar-environment.mjs'), 'utf8');
  assert.ok(generador.includes("leer('PUBLIC_CAPTURA_GALERIA')"));
  assert.ok(generador.includes("writeFileSync(resolve(destino, 'environment.captura.ts'), cuerpoCaptura(capturaGaleria)"));
  assert.ok(generador.includes('errores.push(...validarGaleria(capturaGaleria))'));
  const cuerpoEnvironment = generador.slice(generador.indexOf('const cuerpo = (esProduccion)'), generador.indexOf('mkdirSync(destino'));
  assert.ok(cuerpoEnvironment.length > 0 && !/capturaGaleria/.test(cuerpoEnvironment), 'environment.ts (bundle inicial) no lleva la galería');
  assert.equal(
    cuerpoCaptura('demo'),
    `// GENERADO por scripts/generar-environment.mjs — no editar ni versionar.
// Fuente: PUBLIC_CAPTURA_GALERIA. Solo lo importa la captura (chunk lazy), nunca el bundle inicial.
import type { EntornoCaptura } from './environment.tipo';

export const entornoCaptura: EntornoCaptura = {
  capturaGaleria: "demo",
};
`,
  );
  assert.match(cuerpoCaptura(''), /capturaGaleria: "",/);
  const tipo = readFileSync(resolve(raizWeb, 'src', 'environments', 'environment.tipo.ts'), 'utf8');
  assert.ok(tipo.includes("export type ModoGaleria = '' | 'demo';"));
  assert.ok(tipo.includes('readonly capturaGaleria: ModoGaleria;'));
  const ignorados = readFileSync(resolve(raizWeb, '.gitignore'), 'utf8').split(/\r?\n/);
  assert.ok(ignorados.includes('/src/environments/environment.captura.ts'));
});

test('galería de la captura (DA-61): el generador termina con exit 1 y el mensaje accionable ante un valor desconocido', () => {
  const r = spawnSync(process.execPath, [resolve(raizWeb, 'scripts', 'generar-environment.mjs')], {
    cwd: raizWeb,
    env: { ...process.env, PUBLIC_CAPTURA_GALERIA: 'activada' },
    encoding: 'utf8',
  });
  assert.equal(r.status, 1);
  assert.ok(r.stderr.includes(`generar-environment: PUBLIC_CAPTURA_GALERIA debe ser vacía o 'demo' (llegó "activada")`), r.stderr);
});

test('superficie (DA-54): portal exige el origen del backoffice, backoffice el del portal; todo los admite opcionales', () => {
  assert.deepEqual(SUPERFICIES, ['portal', 'backoffice', 'todo']);
  const todo = validarSuperficie({ superficie: '', backofficeUrl: '', portalUrl: '' });
  assert.deepEqual(todo, { superficie: 'todo', backofficeUrl: '', portalUrl: '', errores: [] });
  assert.match(validarSuperficie({ superficie: 'admin' }).errores[0], /PUBLIC_SUPERFICIE debe ser 'portal', 'backoffice' o 'todo'/);
  assert.match(validarSuperficie({ superficie: 'portal', backofficeUrl: '' }).errores.join(), /PUBLIC_SUPERFICIE=portal exige PUBLIC_BACKOFFICE_URL/);
  assert.match(validarSuperficie({ superficie: 'backoffice', portalUrl: '' }).errores.join(), /PUBLIC_SUPERFICIE=backoffice exige PUBLIC_PORTAL_URL/);
  const portal = validarSuperficie({ superficie: 'portal', backofficeUrl: 'https://backoffice.qtpillo.test/', portalUrl: 'https://portal.qtpillo.test', produccion: true });
  assert.deepEqual(portal, { superficie: 'portal', backofficeUrl: 'https://backoffice.qtpillo.test', portalUrl: 'https://portal.qtpillo.test', errores: [] });
  const backoffice = validarSuperficie({ superficie: 'backoffice', backofficeUrl: '', portalUrl: 'https://portal.qtpillo.test' });
  assert.deepEqual(backoffice.errores, []);
  assert.equal(backoffice.portalUrl, 'https://portal.qtpillo.test');
});

test('superficie (DA-54): ambas URL iguales, http:// remoto, rutas y loopback en producción terminan con error', () => {
  assert.match(
    validarSuperficie({ superficie: 'portal', backofficeUrl: 'https://qtpillo.test', portalUrl: 'https://qtpillo.test/' }).errores.join(),
    /son el mismo origen \(https:\/\/qtpillo\.test\)/,
  );
  assert.match(validarOrigenSuperficie('PUBLIC_BACKOFFICE_URL', 'http://backoffice.qtpillo.test').errores[0], /debe empezar por https:\/\//);
  assert.match(validarOrigenSuperficie('PUBLIC_BACKOFFICE_URL', 'https://b.test/entrar').errores[0], /solo un origen .* usa https:\/\/b\.test/);
  assert.match(validarOrigenSuperficie('PUBLIC_PORTAL_URL', 'https://p.test/?x=1').errores[0], /solo un origen/);
  assert.match(validarOrigenSuperficie('PUBLIC_PORTAL_URL', 'https://usuario:clave@p.test').errores[0], /sin ruta, consulta ni credenciales/);
  assert.match(validarOrigenSuperficie('PUBLIC_PORTAL_URL', 'https://[mal').errores[0], /no es una URL válida/);
  assert.deepEqual(validarOrigenSuperficie('PUBLIC_BACKOFFICE_URL', 'http://localhost:4210'), { origen: 'http://localhost:4210', errores: [] });
  assert.match(validarOrigenSuperficie('PUBLIC_BACKOFFICE_URL', 'http://127.0.0.1:4210', true).errores[0], /build de producción no lo admite \(DA-30\)/);
  assert.deepEqual(validarOrigenSuperficie('PUBLIC_PORTAL_URL', '  '), { origen: '', errores: [] });
});

test('superficie: el generador lee PUBLIC_SUPERFICIE, PUBLIC_BACKOFFICE_URL y PUBLIC_PORTAL_URL y emite los orígenes normalizados', () => {
  const generador = readFileSync(resolve(raizWeb, 'scripts', 'generar-environment.mjs'), 'utf8');
  for (const variable of ['PUBLIC_SUPERFICIE', 'PUBLIC_BACKOFFICE_URL', 'PUBLIC_PORTAL_URL']) assert.ok(generador.includes(`leer('${variable}'`), variable);
  assert.match(generador, /superficie: \$\{JSON\.stringify\(superficie\.superficie\)\}/);
  assert.match(generador, /backofficeUrl: \$\{JSON\.stringify\(superficie\.backofficeUrl\)\}/);
  assert.match(generador, /portalUrl: \$\{JSON\.stringify\(superficie\.portalUrl\)\}/);
  const tipo = readFileSync(resolve(raizWeb, 'src', 'environments', 'environment.tipo.ts'), 'utf8');
  assert.match(tipo, /readonly superficie: 'portal' \| 'backoffice' \| 'todo';/);
  assert.match(tipo, /readonly backofficeUrl: string;/);
  assert.match(tipo, /readonly portalUrl: string;/);
});

test('construir (DA-54): portal y backoffice añaden su configuración de angular.json; todo no toca los argumentos', () => {
  assert.deepEqual(argumentosConSuperficie(['--stats-json'], 'todo'), ['--stats-json']);
  assert.deepEqual(argumentosConSuperficie([], ''), []);
  assert.deepEqual(argumentosConSuperficie(['--stats-json'], 'portal'), ['--configuration=production,portal', '--stats-json']);
  assert.deepEqual(argumentosConSuperficie(['--configuration=production', '--stats-json'], 'backoffice'), ['--configuration=production,backoffice', '--stats-json']);
  assert.deepEqual(argumentosConSuperficie(['-c', 'development'], 'portal'), ['-c', 'development,portal']);
  assert.deepEqual(argumentosConSuperficie(['-c=production,portal'], 'portal'), ['-c=production,portal']);
  const angular = JSON.parse(readFileSync(resolve(raizWeb, 'angular.json'), 'utf8'));
  const configuraciones = angular.projects.web.architect.build.configurations;
  assert.deepEqual(configuraciones.portal, { define: { QX_SUPERFICIE: "'portal'" } });
  // A-06: el backoffice además usa el índice generado sin 'wasm-unsafe-eval'.
  assert.deepEqual(configuraciones.backoffice, {
    define: { QX_SUPERFICIE: "'backoffice'" },
    index: { input: 'src/index.backoffice.html', output: 'index.html' },
  });
});

test('construir: producción por defecto; development con --configuration, -c o =', () => {
  assert.equal(esProduccion([]), true);
  assert.equal(esProduccion(['--stats-json']), true);
  assert.equal(esProduccion(['--configuration', 'production']), true);
  assert.equal(esProduccion(['--configuration=development']), false);
  assert.equal(esProduccion(['--configuration', 'development']), false);
  assert.equal(esProduccion(['-c', 'development']), false);
  assert.equal(esProduccion(['-c=development,es']), false);
  assert.equal(esProduccion(['--configuration=production,es']), true);
  assert.equal(leerConfiguracion(['--watch']), null);
});

test('guarda de CSP: lectura de directivas y coincidencia de orígenes', () => {
  assert.deepEqual(fuentesCsp(indexCon("'self' https://a.example")), ["'self'", 'https://a.example']);
  assert.deepEqual(fuentesCsp(indexVigente, 'frame-src'), []);
  assert.equal(origenCubierto('https://ref.supabase.co', ['https://*.supabase.co']), true);
  assert.equal(origenCubierto('https://supabase.co', ['https://*.supabase.co']), false);
  assert.equal(origenCubierto('https://api.example:8443', ['https://api.example']), false);
  assert.equal(origenCubierto('https://api.example:8443', ['https://api.example:8443']), true);
  assert.equal(origenCubierto('http://api.example', ['https://api.example']), false);
  assert.equal(origenCubierto('https://api.example', ["'self'"]), false);
});

test('contraste WCAG 2.1: extremos y valores de referencia', () => {
  assert.equal(contraste('#000000', '#FFFFFF'), 21);
  assert.equal(contraste('#FFFFFF', '#FFFFFF'), 1);
  assert.equal(contraste('#FFFFFF', '#000000'), contraste('#000000', '#FFFFFF'));
  assert.equal(contraste('#767676', '#FFFFFF').toFixed(2), '4.54');
  assert.equal(contraste('#211C33', '#FFFFFF').toFixed(1), '16.4');
});

test('auditar marca como fallo un par por debajo de 4,5:1', () => {
  const tokens = Object.fromEntries(pares().flat().map((t) => [t, '#FFFFFF']));
  const fondos = new Set(pares().map(([, fondo]) => fondo));
  for (const t of Object.keys(tokens)) if (!fondos.has(t)) tokens[t] = '#000000';
  tokens['--qx-warning'] = '#A66000';
  tokens['--qx-warning-bg'] = '#FDF0DE';
  const fallos = auditar(tokens).filter((f) => !f.ok);
  assert.deepEqual(fallos.map((f) => `${f.texto}/${f.fondo}`), ['--qx-warning/--qx-warning-bg']);
});

test('tokens.css vigente: bloques oscuros idénticos y todos los pares ≥ 4,5:1', () => {
  const css = readFileSync(resolve(raizWeb, 'src', 'styles', 'tokens.css'), 'utf8');
  const temas = leerTemas(css);
  assert.deepEqual(temas.oscuroMedia, temas.oscuroManual);
  for (const tokens of [temas.claro, temas.oscuro]) assert.deepEqual(auditar(tokens).filter((f) => !f.ok), []);
});

test('requerir-node: rango de Angular CLI 22', () => {
  for (const v of ['v22.22.3', 'v22.23.2', '22.30.0', 'v24.15.0', 'v24.20.1', 'v26.0.0', 'v27.1.0']) assert.equal(cumpleVersion(v), true, v);
  for (const v of ['v20.19.0', 'v22.22.2', 'v22.0.0', 'v23.5.0', 'v24.14.9', 'v25.9.0', 'basura']) assert.equal(cumpleVersion(v), false, v);
});

test('requerir-node: el mensaje es accionable', () => {
  const texto = mensajeError('v20.19.0', 'C:\\nvm4w\\nodejs\\node.exe');
  assert.match(texto, /v20\.19\.0/);
  assert.match(texto, /nvm use 22\.23\.2/);
  assert.match(texto, /setup-node/);
});

test("índice del backoffice (A-06): el de desarrollo sin 'wasm-unsafe-eval' en script-src, con su marca y el resto intacto", () => {
  const desarrollo = generarIndexDesarrollo(indexVigente, 'http://127.0.0.1:8010');
  const backoffice = generarIndexBackoffice(desarrollo);
  assert.ok(fuentesCsp(indexVigente, 'script-src').includes("'wasm-unsafe-eval'"), 'src/index.html sigue sirviendo a portal y todo');
  assert.deepEqual(fuentesCsp(backoffice, 'script-src'), fuentesCsp(desarrollo, 'script-src').filter((f) => f !== "'wasm-unsafe-eval'"));
  assert.deepEqual(fuentesCsp(backoffice, 'connect-src'), fuentesCsp(desarrollo, 'connect-src'));
  assert.deepEqual(fuentesCsp(backoffice, 'img-src'), fuentesCsp(desarrollo, 'img-src'));
  assert.match(backoffice, /sin 'wasm-unsafe-eval' \(superficie backoffice\)/);
  assert.doesNotMatch(backoffice, /wasm-unsafe-eval'[^(]*;/);
  assert.equal(backoffice.replace(/<meta http-equiv="Content-Security-Policy"[\s\S]*?>/, '').replace(/<!-- GENERADO[^>]*-->/, ''), desarrollo.replace(/<meta http-equiv="Content-Security-Policy"[\s\S]*?>/, '').replace(/<!-- GENERADO[^>]*-->/, ''));
});

test('angular.json: portal y todo parten de src/index.html (con wasm); solo backoffice cambia de índice', () => {
  const angular = JSON.parse(readFileSync(resolve(raizWeb, 'angular.json'), 'utf8'));
  assert.equal(angular.projects.web.architect.build.options.index, 'src/index.html');
  assert.equal(angular.projects.web.architect.build.configurations.portal.index, undefined);
});

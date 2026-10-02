import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';

import {
  RUTA_REGISTRO,
  analizarFuente,
  archivosFuente,
  claveDeclarada,
  expresionDeClave,
  validarRegistro,
  verificarFuentes,
} from './verificar-almacenamiento.mjs';

const raizWeb = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const SCRIPT = resolve(raizWeb, 'scripts', 'verificar-almacenamiento.mjs');
const registroVigente = JSON.parse(readFileSync(resolve(raizWeb, RUTA_REGISTRO), 'utf8'));

const entrada = (clave, almacen = 'localStorage', extra = {}) => ({
  clave,
  patron: /[<*]/.test(clave),
  almacen,
  categoria: 'preferencia',
  finalidad: 'Recordar una elección de prueba.',
  conservacion: 'Hasta que borres los datos del sitio.',
  superficie: ['portal'],
  valor_visible: true,
  ...extra,
});

const REGISTRO_PRUEBA = {
  version: 1,
  entradas: [
    entrada('qtpillo.tema'),
    entrada('qtpillo-cola', 'indexedDB', { categoria: 'necesaria', valor_visible: false }),
    entrada('qtpillo.cache.<id>'),
    entrada('ngsw:*', 'cacheStorage', { categoria: 'necesaria', valor_visible: false }),
  ],
};

/** Errores del gate para un único archivo de `src/app`. */
const errores = (codigo, registro = REGISTRO_PRUEBA) => verificarFuentes([{ archivo: 'src/app/x.ts', texto: codigo }], registro).errores;

test('registro vigente: forma válida; declara H1, qtpillo.privacidad y qtpillo.accesibilidad con su almacén y categoría', () => {
  assert.deepEqual(validarRegistro(registroVigente), []);
  const declaradas = registroVigente.entradas.map((e) => `${e.clave} ${e.almacen} ${e.categoria}`).sort();
  assert.deepEqual(
    declaradas,
    [
      'sb-<ref>-auth-token localStorage necesaria',
      'sb-<ref>-auth-token broadcastChannel coordinacion',
      'qtpillo.consentimiento localStorage necesaria',
      'qtpillo.privacidad localStorage necesaria',
      'qtpillo-cola indexedDB necesaria',
      'qtpillo-cola-clips indexedDB necesaria',
      'ngsw:* cacheStorage necesaria',
      'qtpillo-cola-envios webLocks coordinacion',
      'qtpillo-cola broadcastChannel coordinacion',
      'qtpillo-actividad-personal broadcastChannel coordinacion',
      'qtpillo.tema localStorage preferencia',
      'qtpillo.accesibilidad localStorage preferencia',
      'qtpillo.pwa.instalacion localStorage preferencia',
      'qtpillo.picoplaca.recordatorio localStorage preferencia',
      'qtpillo.backoffice.vista-expediente localStorage preferencia',
      'qtpillo.vigilancia.v2.sesiones.<fecha> localStorage necesaria',
      'qtpillo.vigilancia.v2.clips.<fecha> localStorage necesaria',
    ].sort(),
  );
  // La sesión, la cola (fotos y ubicación), las cachés y la coordinación nunca muestran su valor.
  for (const e of registroVigente.entradas) {
    const oculta = e.clave.startsWith('sb-') || !['localStorage', 'sessionStorage'].includes(e.almacen);
    if (oculta) assert.equal(e.valor_visible, false, `${e.clave} (${e.almacen})`);
  }
  // R5.3: la medición no guarda nada en el dispositivo; por eso ninguna entrada es de medición.
  assert.equal(registroVigente.entradas.some((e) => e.categoria === 'medicion'), false);
  assert.ok(claveDeclarada(registroVigente, 'sb-abcdefghijklmnop-auth-token', 'localStorage'));
  assert.ok(claveDeclarada(registroVigente, 'ngsw:/:db:control', 'cacheStorage'));
  assert.ok(!claveDeclarada(registroVigente, 'sb-abcdefghijklmnop-auth-token', 'sessionStorage'));
});

test('src vigente: todos los usos de almacenamiento están declarados y no hay escrituras de cookies', () => {
  const fuentes = archivosFuente(resolve(raizWeb, 'src')).map((ruta) => ({ archivo: ruta, texto: readFileSync(ruta, 'utf8') }));
  assert.ok(fuentes.length > 100, 'recorre src');
  assert.ok(fuentes.every(({ archivo }) => !archivo.endsWith('.spec.ts')), 'sin specs');
  const { errores: encontrados, usos } = verificarFuentes(fuentes, registroVigente);
  assert.deepEqual(encontrados, []);
  assert.ok(usos > 0);
});

test('vigilancia: las claves qtpillo.vigilancia.v2.* se arman por plantilla, sin `:`, y están declaradas (E1/DA-64)', () => {
  const fuente = readFileSync(resolve(raizWeb, 'src/app/funcionalidades/captura/vigilancia/limites-vigilancia.ts'), 'utf8');
  const { formas } = analizarFuente(fuente, 'limites-vigilancia.ts');
  const claves = formas.map((f) => f.forma);
  assert.ok(claves.includes('qtpillo.vigilancia.v2.sesiones.<valor>'), `formas: ${claves.join(', ')}`);
  assert.ok(claves.includes('qtpillo.vigilancia.v2.clips.<valor>'), `formas: ${claves.join(', ')}`);
  for (const forma of claves) assert.ok(claveDeclarada(registroVigente, forma), `${forma} sin patrón declarado en ${RUTA_REGISTRO}`);
  assert.equal((fuente.match(/qtpillo:vigilancia/g) ?? []).length, 0, 'la fuente no arma claves con `:`');
});

test('patrones del registro: <nombre> es uno o más caracteres, * cualquier resto y lo demás es literal', () => {
  assert.ok(expresionDeClave('sb-<ref>-auth-token').test('sb-abc-auth-token'));
  assert.ok(!expresionDeClave('sb-<ref>-auth-token').test('sb--auth-token'));
  assert.ok(expresionDeClave('ngsw:*').test('ngsw:'));
  assert.ok(!expresionDeClave('qtpillo.tema').test('qtpilloXtema'), 'el punto es literal');
  assert.ok(!expresionDeClave('qtpillo.tema').test('qtpillo.tema.x'), 'anclada');
});

test('registro: rechaza una forma distinta del esquema, con la causa', () => {
  const con = (cambio) => {
    const copia = structuredClone(REGISTRO_PRUEBA);
    cambio(copia);
    return validarRegistro(copia).join(' | ');
  };
  assert.deepEqual(validarRegistro(REGISTRO_PRUEBA), []);
  assert.match(validarRegistro([]).join(), /no es un objeto JSON/);
  assert.match(con((r) => (r.version = 2)), /version = 2/);
  assert.match(con((r) => (r.extra = true)), /campos no admitidos: extra/);
  assert.match(con((r) => (r.entradas = [])), /al menos una entrada/);
  assert.match(con((r) => delete r.entradas[0].finalidad), /faltan finalidad/);
  assert.match(con((r) => (r.entradas[0].color = 'rojo')), /campos no admitidos color/);
  assert.match(con((r) => (r.entradas[0].almacen = 'cookie')), /almacen "cookie"/);
  assert.match(con((r) => (r.entradas[0].categoria = 'analitica')), /categoria "analitica"/);
  assert.match(con((r) => (r.entradas[0].superficie = ['todo'])), /superficie/);
  assert.match(con((r) => (r.entradas[0].superficie = [])), /superficie/);
  assert.match(con((r) => (r.entradas[0].superficie = ['portal', 'portal'])), /superficie/);
  assert.match(con((r) => (r.entradas[0].finalidad = 'Tema')), /finalidad debe ser un texto/);
  assert.match(con((r) => (r.entradas[0].conservacion = '¡Para siempre y sin excepción!')), /admiración/);
  assert.match(con((r) => (r.entradas[0].patron = true)), /un patrón necesita/);
  assert.match(con((r) => (r.entradas[2].patron = false)), /una clave exacta no lleva/);
  assert.match(con((r) => (r.entradas[0].clave = 'qtpillo tema')), /sin espacios/);
  assert.match(con((r) => (r.entradas[0].valor_visible = 'si')), /valor_visible/);
  assert.match(con((r) => r.entradas.push(entrada('qtpillo.tema'))), /repite la clave en el mismo almacén/);
  assert.equal(con((r) => r.entradas.push(entrada('qtpillo.tema', 'sessionStorage'))), '', 'la misma clave en otro almacén es otra entrada');
});

test('literales: una clave propia sin declarar falla; comentarios, prefijos y el nombre del cliente no cuentan', () => {
  assert.deepEqual(errores(`const CLAVE = 'qtpillo.tema';\nlocalStorage.setItem(CLAVE, 'oscuro');`), []);
  assert.deepEqual(errores(`localStorage.setItem('qtpillo.nueva', '1');`), [
    `src/app/x.ts:1 usa «qtpillo.nueva» y no está declarada en ${RUTA_REGISTRO}`,
  ]);
  assert.match(errores(`\n\nexport const X = "qtpillo-otra-bd";`).join(), /x\.ts:3 usa «qtpillo-otra-bd»/);
  assert.match(errores('type Clave = `qtpillo.otra`;').join(), /«qtpillo\.otra»/);
  assert.deepEqual(errores(`// localStorage.setItem('qtpillo.nueva', '1');\n/** Guarda en \`qtpillo.otra\`. */\nconst a = 1;`), []);
  assert.deepEqual(errores("const cliente = `qtpillo-pwa/${version}`;\nconst fijo = 'qtpillo-pwa/1.2.3';"), []);
  assert.deepEqual(errores(`const propias = Object.keys(localStorage).filter((c) => c.startsWith('qtpillo.') || c.startsWith('qtpillo.cache.'));`), []);
  assert.deepEqual(errores(`const titulo = 'QTPillo — Foto-detección'; const marca = 'qtpillo';`), []);
});

test('claves armadas: una plantilla o una concatenación qtpillo* debe casar con un patrón declarado', () => {
  assert.deepEqual(errores('localStorage.setItem(`qtpillo.cache.${id}`, v);'), []);
  assert.deepEqual(errores(`localStorage.setItem('qtpillo.cache.' + id, v);`), []);
  assert.match(errores('localStorage.setItem(`qtpillo.otra.${id}`, v);').join(), /arma la clave «qtpillo\.otra\.<valor>»/);
  assert.match(errores(`sessionStorage.setItem('qtpillo-' + nombre, v);`).join(), /«qtpillo-<valor>»/);
  assert.deepEqual(errores(`const k = 'qtpillo.' + 'tema';`), []);
  assert.match(errores(`const k = ('qtpillo.' + 'nueva');`).join(), /usa «qtpillo\.nueva»/);
  assert.deepEqual(errores(`const url = 'qtpillo-' + 'pwa/' + version;`), [], 'un tramo con / no es una clave');
});

test('IndexedDB: openDB e indexedDB.open solo con bases declaradas y nombres que se reducen a un literal', () => {
  assert.deepEqual(errores(`import { openDB } from 'idb';\nexport const NOMBRE_BD = 'qtpillo-cola';\nopenDB<Esquema>(NOMBRE_BD, 1, {});`), []);
  assert.deepEqual(errores(`import { openDB } from 'idb';\nopenDB('borradores', 1);`), [
    `src/app/x.ts:2 openDB usa «borradores» y no está declarada en indexedDB en ${RUTA_REGISTRO}`,
  ]);
  assert.match(errores(`import { openDB as abrir } from 'idb';\nabrir('borradores', 1);`).join(), /openDB usa «borradores»/);
  assert.match(errores(`import { openDB } from 'idb';\nexport function abrir(nombre: string) { return openDB(nombre, 1); }`).join(), /no se reduce a un literal/);
  assert.match(errores(`const peticion = indexedDB.open('borradores');`).join(), /indexedDB\.open usa «borradores»/);
  assert.deepEqual(errores(`const peticion = window.indexedDB.open('qtpillo-cola', 1);`), []);
  assert.match(errores(`localStorage.setItem('qtpillo-cola', '1');`).join(), /localStorage\.setItem usa «qtpillo-cola» y no está declarada en localStorage/);
  const importada = verificarFuentes(
    [
      { archivo: 'src/a.ts', texto: `export const NOMBRE_BD_COLA = 'qtpillo-cola';` },
      { archivo: 'src/b.ts', texto: `import { openDB } from 'idb';\nimport { NOMBRE_BD_COLA as NOMBRE } from './a';\nopenDB(NOMBRE, 1);` },
    ],
    REGISTRO_PRUEBA,
  );
  assert.deepEqual(importada.errores, [], 'constante importada con alias');
});

test('caches.open y setItem directos: un nombre literal sin declarar falla; por parámetro no se puede comprobar aquí', () => {
  assert.match(errores(`caches.open('mi-cache');`).join(), /caches\.open usa «mi-cache» y no está declarada en cacheStorage/);
  assert.deepEqual(errores(`caches.open('ngsw:/:db:control');`), []);
  assert.match(errores(`localStorage.setItem('tema', 'oscuro');`).join(), /localStorage\.setItem usa «tema»/);
  assert.match(errores(`this.documento.defaultView?.sessionStorage.setItem('tema', 'x');`).join(), /sessionStorage\.setItem usa «tema»/);
  assert.deepEqual(errores(`export function guardar(clave: string, valor: string) { localStorage.setItem(clave, valor); void caches.open(clave); }`), []);
  assert.deepEqual(errores(`const v = localStorage.getItem('otra');\nlocalStorage.removeItem('otra');`), [], 'leer y borrar no crean almacenamiento');
});

test('escrituras por propiedad o índice en localStorage/sessionStorage: se comprueban como setItem', () => {
  // Positivos: guardan una clave sin declarar en ese almacén.
  assert.deepEqual(errores(`localStorage['tema'] = 'oscuro';`), [
    `src/app/x.ts:1 la escritura localStorage['tema'] usa «tema» y no está declarada en localStorage en ${RUTA_REGISTRO}`,
  ]);
  assert.match(errores(`localStorage.tema = 'oscuro';`).join(), /la escritura localStorage\.tema usa «tema» y no está declarada en localStorage/);
  assert.match(errores(`window.sessionStorage['qtpillo.tema'] = '1';`).join(), /usa «qtpillo\.tema» y no está declarada en sessionStorage/);
  assert.match(errores(`this.ventana?.localStorage.visitas++;`).join(), /x\.ts:1 la escritura this\.ventana\?\.localStorage\.visitas usa «visitas»/);
  assert.match(errores(`--sessionStorage['contador'];`).join(), /usa «contador» y no está declarada en sessionStorage/);
  assert.match(errores(`localStorage.tema ??= 'claro';`).join(), /usa «tema»/);
  assert.match(errores(`(localStorage as Storage)['tema'] += 'x';`).join(), /usa «tema»/);
  assert.match(errores(`const CLAVE = 'otra';\nlocalStorage[CLAVE] = '1';`).join(), /x\.ts:2 la escritura localStorage\[CLAVE\] usa «otra»/);
  // Una clave propia sin declarar en ningún almacén se informa una sola vez, donde nace el literal.
  assert.deepEqual(errores(`localStorage['qtpillo.nueva'] = '1';`), [`src/app/x.ts:1 usa «qtpillo.nueva» y no está declarada en ${RUTA_REGISTRO}`]);

  // Negativos: declarada en ese almacén, lecturas, borrados, nombre por parámetro y otros objetos.
  assert.deepEqual(errores(`localStorage['qtpillo.tema'] = 'oscuro';\nconst CLAVE = 'qtpillo.tema';\nlocalStorage[CLAVE] ||= 'claro';`), []);
  assert.deepEqual(errores(`const a = localStorage['tema'];\nconst b = sessionStorage.tema;\nconst n = localStorage.length;`), [], 'leer no guarda');
  assert.deepEqual(errores(`delete localStorage.tema;\ndelete sessionStorage['tema'];`), [], 'borrar no guarda');
  assert.deepEqual(errores(`export function guardar(clave: string, v: string) { localStorage[clave] = v; }`), []);
  assert.deepEqual(errores(`datos.tema = 'x';\ndatos['tema'] = 'y';\nthis.cache.localStorage = 1;\nwindow.localStorage = otro;`), []);
});

test('cookies: cualquier escritura falla; leerlas para contarlas no', () => {
  for (const codigo of [
    `document.cookie = 'a=b';`,
    `document.cookie += '; b=c';`,
    `window.document['cookie'] = 'a=b';`,
    `this.documento.cookie = valor;`,
    `await cookieStore.set('a', 'b');`,
    `void window.cookieStore.delete('a');`,
  ]) {
    assert.match(errores(codigo).join(), /x\.ts:1 escribe en .+: QTPillo no usa cookies/, codigo);
  }
  assert.deepEqual(errores(`const cuantas = document.cookie ? document.cookie.split(';').length : 0;\n// document.cookie = 'a=b';`), []);
});

test('CLI: exit 1 con una línea por causa (sin mirar specs); exit 0 sobre el src vigente', () => {
  const carpeta = mkdtempSync(join(tmpdir(), 'qx-almacenamiento-'));
  try {
    mkdirSync(join(carpeta, 'src'));
    writeFileSync(join(carpeta, 'src', 'malo.ts'), `localStorage.setItem('qtpillo.sin-declarar', '1');\ndocument.cookie = 'a=b';\n`);
    writeFileSync(join(carpeta, 'src', 'malo.spec.ts'), `localStorage.setItem('qtpillo.solo-en-spec', '1');\n`);
    const registro = join(carpeta, 'registro.json');
    writeFileSync(registro, JSON.stringify(REGISTRO_PRUEBA));
    const conFallos = spawnSync(process.execPath, [SCRIPT, '--src', join(carpeta, 'src'), '--registro', registro], { encoding: 'utf8' });
    assert.equal(conFallos.status, 1, conFallos.stdout);
    assert.match(conFallos.stderr, /malo\.ts:1 usa «qtpillo\.sin-declarar»/);
    assert.match(conFallos.stderr, /malo\.ts:2 escribe en document\.cookie: QTPillo no usa cookies/);
    assert.doesNotMatch(conFallos.stderr, /solo-en-spec/);

    writeFileSync(registro, JSON.stringify({ version: 2, entradas: [entrada('qtpillo.tema')] }));
    const invalido = spawnSync(process.execPath, [SCRIPT, '--src', join(carpeta, 'src'), '--registro', registro], { encoding: 'utf8' });
    assert.equal(invalido.status, 1);
    assert.match(invalido.stderr, /version = 2/);
  } finally {
    rmSync(carpeta, { recursive: true, force: true });
  }
  const vigente = spawnSync(process.execPath, [SCRIPT], { encoding: 'utf8', cwd: raizWeb });
  assert.equal(vigente.status, 0, vigente.stderr);
  assert.match(vigente.stdout, /todos declarados en las \d+ entradas del registro; ninguna escritura de cookies/);
});

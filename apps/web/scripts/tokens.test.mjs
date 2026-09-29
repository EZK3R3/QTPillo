import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';

import {
  MINIMO_AAA,
  MINIMO_COMPONENTE,
  MINIMO_RAMPA_MAPA,
  RAMPAS_MAPA,
  RELLENOS_MAPA,
  SERIES_GRAFICAS,
  SUPERFICIES_GRAFICAS,
  auditar,
  auditarGraficas,
  auditarMapa,
  auditarAlto,
  auditarAnillo,
  colorAnillo,
  luminancia as luminanciaDe,
  leerTemas,
  pares,
  paresComponentesAlto,
  paresTextoAlto,
  problemasEstructura,
  problemasGraficas,
  problemasRampasMapa,
  reglas,
  resultado,
} from './auditar-contraste.mjs';
import {
  MAPA_ALIAS,
  MAPA_TOKENS,
  MAPA_TOKENS_ALTO,
  MAPA_TOKENS_OSCURO,
  RUTA_CSS,
  RUTA_JSON,
  TEMAS_ALTO,
  compararAlias,
  compararTokens,
  compararTokensAlto,
  compararTokensOscuro,
  leerRuta,
  normalizarHex,
} from './comparar-tokens.mjs';

const json = JSON.parse(readFileSync(RUTA_JSON, 'utf8'));
const css = readFileSync(RUTA_CSS, 'utf8');

/** Cabeceras literales de los tres bloques de alto contraste en tokens.css. */
const ALTO_CLARO = ':root[data-contraste="alto"] {';
const ALTO_OSCURO_MEDIA = ':root:not([data-theme="light"])[data-contraste="alto"] {';
const ALTO_OSCURO_MANUAL = ':root[data-theme="dark"][data-contraste="alto"] {';

/** Aplica `cambio` solo al cuerpo del bloque que abre con `cabecera` (los bloques de tokens no anidan llaves). */
function editarBloque(texto, cabecera, cambio) {
  const inicio = texto.indexOf(cabecera);
  assert.ok(inicio >= 0, `tokens.css no tiene «${cabecera}»`);
  const abre = inicio + cabecera.length - 1;
  const cierre = texto.indexOf('}', abre);
  const cuerpo = texto.slice(abre + 1, cierre);
  const nuevo = cambio(cuerpo);
  assert.notEqual(nuevo, cuerpo, `el cambio no alteró «${cabecera}»`);
  return texto.slice(0, abre + 1) + nuevo + texto.slice(cierre);
}

/** Cambia el valor de `token` dentro del bloque `cabecera`. */
const conValor = (texto, cabecera, token, valor) =>
  editarBloque(texto, cabecera, (cuerpo) => cuerpo.replace(new RegExp(`(${token}\\s*:\\s*)[^;]+;`), `$1${valor};`));

/** Quita la declaración de `token` del bloque `cabecera`. */
const sinToken = (texto, cabecera, token) => editarBloque(texto, cabecera, (cuerpo) => cuerpo.replace(new RegExp(`${token}\\s*:\\s*[^;]+;`), ''));

const fallos = (filas) => filas.filter((f) => !f.ok);

test('comparar-tokens: quipux-tokens.json y tokens.css coinciden en los tokens del tema claro (E9.4)', () => {
  const diferencias = compararTokens(json, css);
  assert.deepEqual(diferencias, [], JSON.stringify(diferencias, null, 2));
});

test('comparar-tokens: el mapa cubre brand, text, surface, border y los 5 estados (fg, bg, fill) y todos existen en ambos archivos', () => {
  const rutas = Object.keys(MAPA_TOKENS);
  assert.equal(rutas.filter((r) => r.startsWith('color.brand.')).length, 6);
  assert.equal(rutas.filter((r) => r.startsWith('color.text.')).length, 5);
  assert.equal(rutas.filter((r) => r.startsWith('color.surface.')).length, 3);
  assert.equal(rutas.filter((r) => r.startsWith('color.border.')).length, 2);
  assert.equal(rutas.filter((r) => r.startsWith('color.state.')).length, 15);
  for (const ruta of rutas) assert.ok(normalizarHex(leerRuta(json, ruta)), `${ruta} no está en quipux-tokens.json`);
  // Varias declaraciones comparten línea en tokens.css: se busca `--token:` sin anclar al inicio de línea.
  for (const token of Object.values(MAPA_TOKENS)) assert.ok(new RegExp(`${token}\\s*:`).test(css), `${token} no está en tokens.css`);
});

test('comparar-tokens: un valor distinto, un token ausente en el JSON o en el CSS aparecen en la lista con ambos lados', () => {
  const jsonAlterado = structuredClone(json);
  jsonAlterado.color.brand.blue = '#0000ff';
  delete jsonAlterado.color.state.info.fill;
  const cssSinBorde = css.replace(/^\s*--qx-border-soft:\s*#[0-9A-Fa-f]{6};.*$/m, '');

  const diferencias = compararTokens(jsonAlterado, cssSinBorde);
  assert.deepEqual(
    diferencias.map((d) => d.token).sort(),
    ['--qx-blue', '--qx-border-soft', '--qx-info-fill'],
  );
  const azul = diferencias.find((d) => d.token === '--qx-blue');
  assert.deepEqual(azul, { ruta: 'color.brand.blue', token: '--qx-blue', json: '#0000FF', css: '#2E13F5' });
  assert.equal(diferencias.find((d) => d.token === '--qx-info-fill').json, null);
  assert.equal(diferencias.find((d) => d.token === '--qx-border-soft').css, null);
});

test('comparar-tokens: solo mira el tema claro (un cambio en el bloque oscuro no cuenta) y normaliza mayúsculas', () => {
  const cssOscuroAlterado = css.replace(/(:root\[data-theme="dark"\]\s*\{[^}]*--qx-bg:\s*)#16121F/, '$1#000000');
  assert.notEqual(cssOscuroAlterado, css, 'la prueba debe alterar el bloque oscuro');
  assert.deepEqual(compararTokens(json, cssOscuroAlterado), []);

  const jsonMinusculas = structuredClone(json);
  jsonMinusculas.color.brand.dark = '#211c33';
  assert.deepEqual(compararTokens(jsonMinusculas, css), []);

  assert.equal(normalizarHex('#ABCDEF'), '#ABCDEF');
  assert.equal(normalizarHex(' #abcdef '), '#ABCDEF');
  assert.equal(normalizarHex('#abc'), null);
  assert.equal(normalizarHex('rgb(0,0,0)'), null);
  assert.equal(normalizarHex(undefined), null);
  assert.equal(leerRuta({ a: { b: 1 } }, 'a.b'), 1);
  assert.equal(leerRuta({ a: null }, 'a.b'), undefined);
});

// ── Alto contraste (R3.2): JSON ↔ CSS ─────────────────────────────────────────

test('comparar-tokens: color.contraste_alto (claro y oscuro) coincide con los bloques de alto contraste de tokens.css', () => {
  const diferencias = compararTokensAlto(json, css);
  assert.deepEqual(diferencias, [], JSON.stringify(diferencias, null, 2));
});

test('comparar-tokens: el mapa del alto contraste cubre texto, superficies, bordes y los 5 estados, en el JSON y en los tres bloques', () => {
  const rutas = Object.keys(MAPA_TOKENS_ALTO);
  assert.equal(rutas.filter((r) => r.startsWith('text.')).length, 4);
  assert.equal(rutas.filter((r) => r.startsWith('surface.')).length, 3);
  assert.equal(rutas.filter((r) => r.startsWith('border.')).length, 2);
  assert.equal(rutas.filter((r) => r.startsWith('state.')).length, 15);
  assert.deepEqual(TEMAS_ALTO, ['claro', 'oscuro']);
  for (const tema of TEMAS_ALTO) {
    for (const ruta of rutas) assert.ok(normalizarHex(leerRuta(json, `color.contraste_alto.${tema}.${ruta}`)), `color.contraste_alto.${tema}.${ruta} no está en quipux-tokens.json`);
  }
  const { crudos } = leerTemas(css);
  for (const bloque of ['altoClaro', 'altoOscuroManual', 'altoOscuroMedia']) {
    for (const token of Object.values(MAPA_TOKENS_ALTO)) assert.match(crudos[bloque][token] ?? '', /^#[0-9A-F]{6}$/, `${token} no está en ${bloque}`);
    assert.equal(crudos[bloque]['--qx-focus-ring'], '0 0 0 3px var(--qx-text-link)', `anillo de ${bloque}`);
  }
});

test('comparar-tokens: en el alto contraste cuentan el valor distinto, la ruta ausente, el token ausente del CSS y el color sin ruta en el JSON', () => {
  const jsonAlterado = structuredClone(json);
  jsonAlterado.color.contraste_alto.claro.text.link = '#0000ff';
  delete jsonAlterado.color.contraste_alto.oscuro.state.neutral.fill;
  let cssAlterado = sinToken(css, ALTO_CLARO, '--qx-border-soft');
  cssAlterado = editarBloque(cssAlterado, ALTO_OSCURO_MANUAL, (cuerpo) => `${cuerpo}  --qx-text-invert: #000000;\n`);

  const diferencias = compararTokensAlto(jsonAlterado, cssAlterado);
  assert.deepEqual(diferencias, [
    { ruta: 'color.contraste_alto.claro.text.link', token: '--qx-text-link', json: '#0000FF', css: '#2E13F5' },
    { ruta: 'color.contraste_alto.claro.border.soft', token: '--qx-border-soft', json: '#7C768D', css: null },
    { ruta: 'color.contraste_alto.oscuro.state.neutral.fill', token: '--qx-neutral-fill', json: null, css: '#B2ADC1' },
    { ruta: 'color.contraste_alto.oscuro', token: '--qx-text-invert', json: null, css: '#000000' },
  ]);
  // El tema claro por defecto no se entera: cada comparador mira lo suyo.
  assert.deepEqual(compararTokens(jsonAlterado, cssAlterado), []);
});

// ── Alto contraste (R3.2): contraste y estructura ─────────────────────────────

test('auditar-contraste: con el alto contraste, texto ≥ 7:1 y bordes, rellenos y anillo ≥ 3:1 en claro y en oscuro', () => {
  const temas = leerTemas(css);
  assert.deepEqual(problemasEstructura(temas), []);
  for (const tema of ['claro', 'oscuro']) {
    const filas = auditarAlto(temas.alto[tema], temas.alto.anillo[tema]);
    assert.deepEqual(fallos(filas), [], `${tema}: ${fallos(filas).map(resultado).join(' | ')}`);
    assert.equal(filas.filter((f) => f.tipo === 'texto' && f.minimo === MINIMO_AAA).length, pares().length + paresTextoAlto().length);
    assert.equal(filas.filter((f) => f.tipo === 'componente' && f.minimo === MINIMO_COMPONENTE).length, paresComponentesAlto().length);
    assert.equal(filas.filter((f) => f.tipo === 'anillo').length, 3);
  }
  assert.equal(pares().length + paresTextoAlto().length, 34);
  assert.equal(paresComponentesAlto().length, 26);
});

test('auditar-contraste: la cascada del alto contraste (fondo puro, secundario al nivel del cuerpo, lo no redefinido sigue al tema)', () => {
  const { alto } = leerTemas(css);
  assert.equal(alto.claro['--qx-bg'], '#FFFFFF');
  assert.equal(alto.oscuro['--qx-bg'], '#000000');
  for (const tema of ['claro', 'oscuro']) {
    assert.equal(alto[tema]['--qx-text-muted'], alto[tema]['--qx-text-body'], `${tema}: secundario al nivel del cuerpo`);
    for (const e of ['success', 'warning', 'danger', 'info', 'neutral']) assert.equal(alto[tema][`--qx-${e}-fill`], alto[tema][`--qx-${e}`], `${tema}: relleno de ${e}`);
    assert.equal(colorAnillo(alto.anillo[tema], alto[tema]), alto[tema]['--qx-text-link']);
  }
  // El tarjetero oscuro sigue siendo el azul oscuro de marca (fondo autorizado del logo negativo, §12).
  assert.equal(alto.oscuro['--qx-bg-subtle'], '#211C33');
  // Lo que el alto contraste no redefine viene del tema: el texto invertido del botón sólido oscuro.
  assert.equal(alto.claro['--qx-text-invert'], '#FFFFFF');
  assert.equal(alto.oscuro['--qx-text-invert'], '#211C33');
  // Los tres bloques declaran lo mismo (el oscuro podría declarar más, nunca menos).
  const { crudos } = leerTemas(css);
  assert.deepEqual(Object.keys(crudos.altoOscuroManual).sort(), Object.keys(crudos.altoClaro).sort());
});

test('auditar-contraste: un par que pasa AA (4,5:1) pero baja de 7:1 falla solo en el alto contraste, con un mensaje por par', () => {
  const cssAlterado = conValor(css, ALTO_CLARO, '--qx-text-muted', '#6B6B6B');
  const temas = leerTemas(cssAlterado);
  const filas = fallos(auditarAlto(temas.alto.claro, temas.alto.anillo.claro));
  assert.deepEqual(
    filas.map((f) => `${f.texto}/${f.fondo}`),
    ['--qx-text-muted/--qx-bg', '--qx-text-muted/--qx-bg-subtle', '--qx-text-muted/--qx-bg-sunken'],
  );
  assert.equal(resultado(filas[0]), 'FALLA: --qx-text-muted sobre --qx-bg da 5,33:1, menos de 7:1');
  // El mismo color cumple AA: el umbral estricto es lo que falla.
  assert.deepEqual(fallos(auditar(temas.alto.claro)), []);
  // El oscuro del alto contraste redefine el secundario: el cambio del claro no lo alcanza.
  assert.deepEqual(fallos(auditarAlto(temas.alto.oscuro, temas.alto.anillo.oscuro)), []);
});

test('auditar-contraste: bordes o rellenos por debajo de 3:1 y un anillo translúcido fallan como componentes', () => {
  let cssAlterado = conValor(css, ALTO_CLARO, '--qx-border-soft', '#E3E3E9');
  cssAlterado = conValor(cssAlterado, ALTO_CLARO, '--qx-success-fill', '#5DC99A');
  cssAlterado = conValor(cssAlterado, ALTO_CLARO, '--qx-focus-ring', '0 0 0 3px rgba(46, 19, 245, .35)');
  const temas = leerTemas(cssAlterado);
  const filas = fallos(auditarAlto(temas.alto.claro, temas.alto.anillo.claro));
  assert.deepEqual(
    filas.map((f) => `${f.tipo} ${f.texto}/${f.fondo}`),
    [
      'componente --qx-border-soft/--qx-bg',
      'componente --qx-border-soft/--qx-bg-subtle',
      'componente --qx-border-soft/--qx-bg-sunken',
      'componente --qx-success-fill/--qx-bg',
      'componente --qx-success-fill/--qx-bg-subtle',
      'componente --qx-success-fill/--qx-bg-sunken',
      'componente --qx-success-fill/--qx-success-bg',
      'anillo --qx-focus-ring/--qx-bg',
      'anillo --qx-focus-ring/--qx-bg-subtle',
      'anillo --qx-focus-ring/--qx-bg-sunken',
    ],
  );
  assert.match(resultado(filas.at(-1)), /el anillo debe ser «0 0 0 3px» con un color opaco .*hay «0 0 0 3px rgba\(46, 19, 245, \.35\)»/);
});

test('auditar-contraste: el anillo de foco por defecto es opaco y ≥ 3:1 en claro y en oscuro; uno translúcido falla con su causa', () => {
  const temas = leerTemas(css);
  for (const tema of ['claro', 'oscuro']) {
    assert.equal(temas.anillo[tema], '0 0 0 3px var(--qx-text-link)', tema);
    const filas = auditarAnillo(temas[tema], temas.anillo[tema]);
    assert.deepEqual(filas.map((f) => f.fondo), ['--qx-bg', '--qx-bg-subtle', '--qx-bg-sunken']);
    assert.deepEqual(fallos(filas), [], `${tema}: ${fallos(filas).map(resultado).join(' | ')}`);
  }
  // El caso más ajustado: el azul eléctrico aclarado sobre la tarjeta oscura (#9B8CFF sobre #211C33).
  assert.equal(Math.min(...auditarAnillo(temas.oscuro, temas.anillo.oscuro).map((f) => f.ratio)).toFixed(2), '5.94');

  const translucido = leerTemas(css.replace('--qx-focus-ring: 0 0 0 3px var(--qx-text-link);', '--qx-focus-ring: 0 0 0 3px rgba(46, 19, 245, .35);'));
  const filas = fallos(auditarAnillo(translucido.claro, translucido.anillo.claro));
  assert.equal(filas.length, 3);
  assert.match(resultado(filas[0]), /el anillo debe ser «0 0 0 3px» con un color opaco .*hay «0 0 0 3px rgba\(46, 19, 245, \.35\)»/);
  // Los bloques oscuros declaran su propio anillo: el cambio del claro no los alcanza.
  assert.deepEqual(fallos(auditarAnillo(translucido.oscuro, translucido.anillo.oscuro)), []);
});

test('auditar-contraste: colorAnillo acepta 3 px con #hex o var(--qx-…) resuelta y rechaza lo demás', () => {
  const tokens = { '--qx-text-link': '#2E13F5' };
  assert.equal(colorAnillo('0 0 0 3px var(--qx-text-link)', tokens), '#2E13F5');
  assert.equal(colorAnillo('  0  0 0 3px   #aea5fe ', tokens), '#AEA5FE');
  assert.equal(colorAnillo('0 0 0 3px var(--qx-no-existe)', tokens), null);
  assert.equal(colorAnillo('0 0 0 2px #2E13F5', tokens), null);
  assert.equal(colorAnillo('0 0 0 3px rgba(46, 19, 245, .35)', tokens), null);
  assert.equal(colorAnillo(null, tokens), null);
});

test('auditar-contraste: bloques oscuros del alto contraste divergentes, tokens heredados del claro, bloque ausente y selector no reconocido', () => {
  const divergente = conValor(css, ALTO_OSCURO_MEDIA, '--qx-bg', '#050505');
  assert.deepEqual(problemasEstructura(leerTemas(divergente)), [
    'los bloques oscuros del alto contraste (@media y [data-theme="dark"]) divergen en --qx-bg',
  ]);

  const heredado = sinToken(sinToken(css, ALTO_OSCURO_MANUAL, '--qx-text-muted'), ALTO_OSCURO_MEDIA, '--qx-text-muted');
  const temasHeredado = leerTemas(heredado);
  assert.deepEqual(problemasEstructura(temasHeredado), [
    'el alto contraste oscuro no redefine --qx-text-muted: en modo oscuro heredaría el valor del alto contraste claro',
  ]);
  // Por eso el secundario oscuro se mediría con la tinta clara (#211C33) sobre fondo negro, y fallaría.
  assert.equal(temasHeredado.alto.oscuro['--qx-text-muted'], '#211C33');
  assert.ok(fallos(auditarAlto(temasHeredado.alto.oscuro, temasHeredado.alto.anillo.oscuro)).some((f) => f.texto === '--qx-text-muted'));

  const inicio = css.indexOf(ALTO_CLARO);
  const sinClaro = css.slice(0, inicio) + css.slice(css.indexOf('}', inicio) + 1);
  assert.deepEqual(problemasEstructura(leerTemas(sinClaro)), ['falta el alto contraste claro (:root[data-contraste="alto"])']);

  const conOrdenInvertido = `${css}\n:root[data-contraste='alto'][data-theme='dark'] { --qx-bg: #111111; }\n@media (prefers-contrast: more) { :root { --qx-text: #000000; } }\n`;
  assert.deepEqual(problemasEstructura(leerTemas(conOrdenInvertido)), [
    'reglas de color con un selector no reconocido: :root[data-contraste="alto"][data-theme="dark"] · @media (prefers-contrast: more) { :root }',
  ]);

  // La regla de siempre sigue en pie: los bloques oscuros por defecto también deben coincidir.
  const oscuroDivergente = css.replace(/(:root\[data-theme="dark"\]\s*\{[^}]*--qx-bg:\s*)#16121F/, '$1#000000');
  assert.deepEqual(problemasEstructura(leerTemas(oscuroDivergente)), ['los bloques oscuros (@media y [data-theme="dark"]) divergen en --qx-bg']);
});

test('auditar-contraste: reglas() separa selectores de primer nivel y de @media, sin comentarios ni sentencias @', () => {
  const hoja = `@import 'x.css';\n/* :root { --qx-bg: #000000; } */\n:root { --qx-bg: #FFFFFF; }\n@media (prefers-color-scheme: dark) {\n  :root:not([data-theme='light']) { --qx-bg: #16121F; }\n}\n`;
  assert.deepEqual(
    reglas(hoja).map(({ media, selector }) => ({ media, selector })),
    [
      { media: null, selector: ':root' },
      { media: '(prefers-color-scheme: dark)', selector: ':root:not([data-theme="light"])' },
    ],
  );
  assert.throws(() => reglas(':root { --qx-bg: #FFFFFF;'), /bloque CSS sin cerrar/);
  assert.throws(() => leerTemas('.x { --qx-bg: #FFFFFF; }'), /no se encontró el bloque :root claro/);
});

// ── Escala de texto (R3.3) ─────────────────────────────────────────────────────

const TAMANOS = ['display', 'h1', 'h2', 'h3', 'body', 'sm', 'xs'];
const FACTORES = { grande: 1.125, muy_grande: 1.25, maximo: 1.5 };

/** `--qx-size-*` en px de la regla de primer nivel con `selector`. */
function tamanos(selector) {
  const regla = reglas(css).find((r) => r.media === null && r.selector === selector);
  assert.ok(regla, `tokens.css no tiene ${selector}`);
  return Object.fromEntries([...regla.cuerpo.matchAll(/--qx-size-([a-z0-9]+)\s*:\s*(\d+)px\s*;/g)].map((m) => [m[1], Number(m[2])]));
}

test('escala de texto: data-texto grande, muy_grande y maximo redefinen los 7 tamaños ×1,125, ×1,25 y ×1,5 en px enteros', () => {
  const base = tamanos(':root');
  assert.deepEqual(base, { display: 40, h1: 32, h2: 24, h3: 20, body: 16, sm: 14, xs: 12 }, 'los tamaños por defecto no cambian');
  for (const [nivel, factor] of Object.entries(FACTORES)) {
    const escala = tamanos(`:root[data-texto="${nivel}"]`);
    assert.deepEqual(Object.keys(escala).sort(), [...TAMANOS].sort(), nivel);
    for (const t of TAMANOS) assert.equal(escala[t], Math.round(base[t] * factor), `${nivel} ${t}`);
  }
  assert.deepEqual(tamanos(':root[data-texto="maximo"]'), { display: 60, h1: 48, h2: 36, h3: 30, body: 24, sm: 21, xs: 18 });
});

test('escala de texto: los bloques data-texto solo declaran tamaños (ni colores ni alturas de línea) y no hay otro nivel', () => {
  const bloques = reglas(css).filter((r) => r.selector.startsWith(':root[data-texto='));
  assert.deepEqual(bloques.map((r) => r.selector).sort(), Object.keys(FACTORES).map((n) => `:root[data-texto="${n}"]`).sort());
  for (const r of bloques) {
    assert.equal(r.media, null);
    const declarados = [...r.cuerpo.matchAll(/(--[a-z0-9-]+)\s*:/g)].map((m) => m[1]);
    assert.deepEqual(declarados.sort(), TAMANOS.map((t) => `--qx-size-${t}`).sort(), r.selector);
  }
});

// ── Mapa territorial (diseno-marca §3.4) ──────────────────────────────────────

test('mapa territorial: 20 tokens --qx-mapa-* en claro y oscuro; el alto contraste redefine solo trama, borde, núcleo y halo', () => {
  const claro = Object.entries(MAPA_TOKENS).filter(([ruta]) => ruta.startsWith('color.mapa.'));
  const alto = Object.entries(MAPA_TOKENS_ALTO).filter(([ruta]) => ruta.startsWith('mapa.'));
  assert.equal(claro.length, 20);
  for (const [, token] of claro) assert.ok(token.startsWith('--qx-mapa-'), token);
  assert.deepEqual(
    alto.map(([, token]) => token),
    ['--qx-mapa-suprimido-trama', '--qx-mapa-borde', '--qx-mapa-borde-seleccion', '--qx-mapa-resalte'],
  );
  const { crudos } = leerTemas(css);
  // Claro y los dos bloques oscuros declaran los 20 (el oscuro por defecto no está en el JSON y lo mide la auditoría).
  for (const bloque of ['claro', 'oscuroManual', 'oscuroMedia']) {
    for (const [, token] of claro) assert.match(crudos[bloque][token] ?? '', /^#[0-9A-F]{6}$/, `${token} no está en ${bloque}`);
  }
  // El alto contraste redefine los cuatro en sus tres bloques y hereda las rampas del tema: ningún otro --qx-mapa-*.
  for (const bloque of ['altoClaro', 'altoOscuroManual', 'altoOscuroMedia']) {
    const propios = Object.keys(crudos[bloque]).filter((t) => t.startsWith('--qx-mapa-')).sort();
    assert.deepEqual(propios, alto.map(([, token]) => token).sort(), bloque);
  }
  const temas = leerTemas(css);
  assert.equal(temas.alto.oscuro['--qx-mapa-sec-1'], temas.oscuro['--qx-mapa-sec-1']);
  assert.equal(temas.alto.claro['--qx-mapa-sec-1'], temas.claro['--qx-mapa-sec-1']);
});

test('mapa territorial: anillo doble, trama y clases cercanas al fondo pasan en los cuatro temas y las rampas se alejan del fondo', () => {
  const temas = leerTemas(css);
  for (const [nombre, tokens] of [['claro', temas.claro], ['oscuro', temas.oscuro], ['alto claro', temas.alto.claro], ['alto oscuro', temas.alto.oscuro]]) {
    const filas = auditarMapa(tokens);
    assert.deepEqual(fallos(filas), [], `${nombre}: ${fallos(filas).map(resultado).join(' | ')}`);
    assert.equal(filas.length, 2 + RELLENOS_MAPA.length + 1 + Object.keys(RAMPAS_MAPA).length);
    assert.equal(filas.filter((f) => f.tipo === 'rampa' && f.minimo === MINIMO_RAMPA_MAPA).length, 3);
    assert.deepEqual(problemasRampasMapa(tokens), [], nombre);
  }
  // En oscuro el ancla se invierte: la clase baja es la más oscura y la alta la más clara.
  assert.ok(luminanciaDe(temas.oscuro['--qx-mapa-sec-1']) < luminanciaDe(temas.oscuro['--qx-mapa-sec-6']));
  assert.ok(luminanciaDe(temas.claro['--qx-mapa-sec-1']) > luminanciaDe(temas.claro['--qx-mapa-sec-6']));
});

test('mapa territorial: un anillo de un solo tono, una trama sin contraste y una rampa desordenada fallan con su causa', () => {
  const temas = leerTemas(css);
  const unTono = { ...temas.claro, '--qx-mapa-resalte': temas.claro['--qx-mapa-borde-seleccion'] };
  const filas = fallos(auditarMapa(unTono));
  // Con un solo tono oscuro, las clases oscuras de las rampas y el núcleo contra el halo quedan por debajo de 3:1.
  assert.ok(filas.some((f) => f.texto === '--qx-mapa-borde-seleccion' && f.fondo === '--qx-mapa-resalte'));
  assert.ok(filas.some((f) => f.fondo === '--qx-mapa-sec-6'));

  const tramaPlana = { ...temas.claro, '--qx-mapa-suprimido-trama': temas.claro['--qx-mapa-suprimido'] };
  assert.deepEqual(fallos(auditarMapa(tramaPlana)).map((f) => `${f.texto}/${f.fondo}`), ['--qx-mapa-suprimido-trama/--qx-mapa-suprimido']);

  const desordenada = { ...temas.claro, '--qx-mapa-sec-2': temas.claro['--qx-mapa-sec-5'] };
  assert.deepEqual(problemasRampasMapa(desordenada), ['la rampa secuencial del mapa no se aleja del fondo clase a clase']);
  const incompleta = { ...temas.claro };
  delete incompleta['--qx-mapa-div-pos-3'];
  assert.deepEqual(problemasRampasMapa(incompleta), ['la rampa sube del mapa no declara --qx-mapa-div-pos-3']);
  assert.throws(() => auditarMapa(incompleta), /token ausente: --qx-mapa-div-pos-3/);
});

// ── Gráficas (diseno-marca §3.5) ───────────────────────────────────────────────

/** Inicio literal del bloque `:root[data-theme="dark"]` de la paleta (el oscuro general usa el mismo selector). */
const GRAFICAS_OSCURO_MANUAL = ':root[data-theme="dark"] {\n  --qx-grafica-1';

/** Aplica `cambio` al cuerpo del bloque oscuro del conmutador que declara la paleta de gráficas. */
function editarGraficasOscuro(texto, cambio) {
  const inicio = texto.indexOf(GRAFICAS_OSCURO_MANUAL);
  assert.ok(inicio >= 0, 'tokens.css no tiene el bloque oscuro de las gráficas');
  const abre = texto.indexOf('{', inicio);
  const cierre = texto.indexOf('}', abre);
  const cuerpo = texto.slice(abre + 1, cierre);
  const nuevo = cambio(cuerpo);
  assert.notEqual(nuevo, cuerpo, 'el cambio no alteró el bloque oscuro de las gráficas');
  return texto.slice(0, abre + 1) + nuevo + texto.slice(cierre);
}

test('gráficas: la paleta de 5 series y el alias del contexto coinciden entre quipux-tokens.json y tokens.css (claro y oscuro)', () => {
  const claro = Object.entries(MAPA_TOKENS).filter(([ruta]) => ruta.startsWith('color.grafica.'));
  assert.deepEqual(claro.map(([, token]) => token), SERIES_GRAFICAS);
  assert.deepEqual(Object.values(MAPA_TOKENS_OSCURO), SERIES_GRAFICAS);
  assert.deepEqual(MAPA_ALIAS, { 'color.grafica.contexto': '--qx-grafica-contexto' });
  assert.deepEqual(compararTokensOscuro(json, css), []);
  assert.deepEqual(compararAlias(json, css), []);
  const { crudos } = leerTemas(css);
  assert.equal(crudos.claro['--qx-grafica-contexto'], 'var(--qx-text-muted)');
  // Orden fijo validado con la skill dataviz: azul, naranja, turquesa, morado, verde.
  assert.deepEqual(SERIES_GRAFICAS.map((t) => crudos.claro[t]), ['#3D2BF0', '#C96A12', '#0E9AA0', '#A044D8', '#2F9C5F']);
  assert.deepEqual(SERIES_GRAFICAS.map((t) => crudos.oscuroManual[t]), ['#7B6CFF', '#C97524', '#1F9CA1', '#A462DE', '#379A62']);
});

test('gráficas: un color oscuro distinto, una ruta oscura ausente y un alias roto aparecen como diferencias', () => {
  const jsonAlterado = structuredClone(json);
  jsonAlterado.color.grafica.oscuro['2'] = '#000000';
  delete jsonAlterado.color.grafica.oscuro['5'];
  assert.deepEqual(compararTokensOscuro(jsonAlterado, css), [
    { ruta: 'color.grafica.oscuro.2', token: '--qx-grafica-2', json: '#000000', css: '#C97524' },
    { ruta: 'color.grafica.oscuro.5', token: '--qx-grafica-5', json: null, css: '#379A62' },
  ]);
  const cssSinOscuro = editarGraficasOscuro(css, (cuerpo) => cuerpo.replace(/--qx-grafica-1\s*:\s*[^;]+;/, ''));
  assert.equal(compararTokensOscuro(json, cssSinOscuro)[0].css, null);

  jsonAlterado.color.grafica.contexto = '{color.text.no_existe}';
  assert.deepEqual(compararAlias(jsonAlterado, css), [
    { ruta: 'color.grafica.contexto', token: '--qx-grafica-contexto', json: '{color.text.no_existe}', css: 'var(--qx-text-muted)' },
  ]);
  jsonAlterado.color.grafica.contexto = 7;
  assert.equal(compararAlias(jsonAlterado, css)[0].json, null);
  const cssOtroAlias = css.replace('--qx-grafica-contexto: var(--qx-text-muted);', '--qx-grafica-contexto: var(--qx-neutral);');
  assert.deepEqual(compararAlias(json, cssOtroAlias)[0].css, 'var(--qx-neutral)');
  // El comparador del tema claro no mira el oscuro.
  assert.deepEqual(compararTokens(jsonAlterado, css).filter((d) => d.ruta.startsWith('color.grafica.')), []);
});

test('gráficas: las 5 series pasan 3:1 sobre la página y la tarjeta en los cuatro temas; el alto contraste hereda la paleta', () => {
  const temas = leerTemas(css);
  assert.deepEqual(SUPERFICIES_GRAFICAS, ['--qx-bg', '--qx-bg-subtle']);
  for (const [nombre, tokens] of [['claro', temas.claro], ['oscuro', temas.oscuro], ['alto claro', temas.alto.claro], ['alto oscuro', temas.alto.oscuro]]) {
    assert.deepEqual(problemasGraficas(tokens), [], nombre);
    const filas = auditarGraficas(tokens);
    assert.equal(filas.length, 10, nombre);
    assert.ok(filas.every((f) => f.tipo === 'grafica' && f.minimo === MINIMO_COMPONENTE), nombre);
    assert.deepEqual(fallos(filas), [], `${nombre}: ${fallos(filas).map(resultado).join(' | ')}`);
  }
  assert.equal(temas.alto.claro['--qx-grafica-1'], temas.claro['--qx-grafica-1']);
  assert.equal(temas.alto.oscuro['--qx-grafica-1'], temas.oscuro['--qx-grafica-1']);
  // El alto contraste no redefine la paleta en ninguno de sus tres bloques.
  for (const bloque of ['altoClaro', 'altoOscuroManual', 'altoOscuroMedia']) {
    assert.deepEqual(Object.keys(temas.crudos[bloque]).filter((t) => t.startsWith('--qx-grafica-')), [], bloque);
  }
  // El caso más ajustado: el turquesa claro sobre la tarjeta (#0E9AA0 sobre #F7F7FA).
  assert.equal(Math.min(...auditarGraficas(temas.claro).map((f) => f.ratio)).toFixed(2), '3.19');
});

test('gráficas: un tono de relleno sin contraste, una serie ausente y un color repetido fallan con su causa', () => {
  const temas = leerTemas(css);
  const conRelleno = { ...temas.claro, '--qx-grafica-3': temas.claro['--qx-cyan'] };
  assert.deepEqual(fallos(auditarGraficas(conRelleno)).map((f) => `${f.texto}/${f.fondo}`), ['--qx-grafica-3/--qx-bg', '--qx-grafica-3/--qx-bg-subtle']);
  assert.match(resultado(fallos(auditarGraficas(conRelleno))[0]), /^FALLA: --qx-grafica-3 sobre --qx-bg da 1,9\d:1, menos de 3:1$/);

  const incompleta = { ...temas.oscuro };
  delete incompleta['--qx-grafica-4'];
  assert.deepEqual(problemasGraficas(incompleta), ['la paleta de gráficas no declara --qx-grafica-4']);
  assert.throws(() => auditarGraficas(incompleta), /token ausente: --qx-grafica-4/);

  const repetida = { ...temas.claro, '--qx-grafica-5': temas.claro['--qx-grafica-1'] };
  assert.deepEqual(problemasGraficas(repetida), ['la paleta de gráficas repite color en --qx-grafica-5']);
  // Los bloques oscuros de la paleta también deben coincidir entre sí.
  const divergente = editarGraficasOscuro(css, (cuerpo) => cuerpo.replace('#C97524', '#C97525'));
  assert.deepEqual(problemasEstructura(leerTemas(divergente)), ['los bloques oscuros (@media y [data-theme="dark"]) divergen en --qx-grafica-2']);
});

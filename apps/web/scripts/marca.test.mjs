/**
 * El símbolo de QTPillo se dibuja en siete sitios (el SVG fuente de los íconos, el favicon generado, `qx-isologo`,
 * `qx-logo`, el símbolo animado de la portada, la pantalla de arranque de `index.html` y el ícono del asistente), y las
 * letras en dos (`qx-logo` y la pantalla de arranque); todo sale de
 * `docs/marca/qtpillo-logo-positivo.svg`. Estas pruebas comprueban que todos usan exactamente los mismos trazos: si
 * alguien retoca uno, fallan hasta que se retoquen todos.
 */
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';

const web = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const leer = (...ruta) => readFileSync(resolve(web, ...ruta), 'utf8');

/** Estructura (ojo, ceja, nariz, guiño y sonrisa) y acento (los tres trazos de captura) del símbolo. */
const ESTRUCTURA =
  'M66.6 290.6a107.1 107.1 0 1 0 214.2 0a107.1 107.1 0 1 0-214.2 0M64 133.1A147.7 147.7 0 0 1 158.9 98.6H539.2A147.7 147.7 0 0 0 634.2 64M350.9 98.6V382.9M421.1 300.5A103.4 103.4 0 0 1 583.6 300.5M182.1 397.3A195.7 195.7 0 0 0 476.5 404.6';
const TRAZOS = 'M637.1 193.9L664.8 145.9M675.4 252.9L730.5 247.1M650.2 318.6L687.3 359.8';
const PUPILA = 'cx="173.7" cy="290.6" r="51.7"';

const FUENTES = {
  'public/icons/isologo.svg': leer('public', 'icons', 'isologo.svg'),
  'public/icons/favicon.svg': leer('public', 'icons', 'favicon.svg'),
  'isologo.component.ts': leer('src', 'app', 'compartido', 'ui', 'isologo.component.ts'),
  'logo.component.ts': leer('src', 'app', 'compartido', 'ui', 'logo.component.ts'),
  'src/index.html (pantalla de arranque)': leer('src', 'index.html'),
};

for (const [nombre, texto] of Object.entries(FUENTES)) {
  test(`${nombre} dibuja la estructura, los trazos de captura y la pupila del símbolo`, () => {
    assert.ok(texto.includes(ESTRUCTURA), 'estructura');
    assert.ok(texto.includes(TRAZOS), 'trazos de captura');
    assert.ok(texto.includes(PUPILA), 'pupila');
  });
}

test('el ícono del asistente es el símbolo a una tinta', () => {
  const iconos = leer('src', 'app', 'compartido', 'asistente', 'iconos-asistente.ts');
  const asistente = iconos.match(/export const qxAsistente = '([^']+)'/)?.[1] ?? '';
  assert.ok(asistente.includes(`${ESTRUCTURA}${TRAZOS}`));
  assert.ok(asistente.includes(PUPILA));
  assert.doesNotMatch(asistente, /#[0-9a-f]{3,6}/i, 'sin colores: currentColor');
});

test('las trazas coinciden con el logo oficial de docs/marca (círculos y líneas del original)', () => {
  const oficial = readFileSync(resolve(web, '..', '..', 'docs', 'marca', 'qtpillo-logo-positivo.svg'), 'utf8');
  for (const pieza of [
    '<circle cx="173.7" cy="290.6" r="107.1"/>',
    'M64 133.1 A147.7 147.7 0 0 1 158.9 98.6 L539.2 98.6 A147.7 147.7 0 0 0 634.2 64',
    '<line x1="350.9" y1="98.6" x2="350.9" y2="382.9"/>',
    'M421.1 300.5 A103.4 103.4 0 0 1 583.6 300.5',
    'M182.1 397.3 A195.7 195.7 0 0 0 476.5 404.6',
    '<circle cx="173.7" cy="290.6" r="51.7" fill="#2E13F5"/>',
    '<line x1="637.1" y1="193.9" x2="664.8" y2="145.9"/>',
    '<line x1="675.4" y1="252.9" x2="730.5" y2="247.1"/>',
    '<line x1="650.2" y1="318.6" x2="687.3" y2="359.8"/>',
  ]) {
    assert.ok(oficial.includes(pieza), pieza);
  }
});

test('el símbolo animado (qx-simbolo-vivo) dibuja las mismas piezas por separado', () => {
  const vivo = leer('src', 'app', 'compartido', 'ui', 'simbolo-vivo.component.ts');
  for (const pieza of [...ESTRUCTURA.split(/(?=M)/), ...TRAZOS.split(/(?=M)/)]) {
    assert.ok(vivo.includes(`d="${pieza}"`), pieza);
  }
  assert.ok(vivo.includes(PUPILA), 'pupila');
});

/** Las letras «QTPillo» (trazo de 30 unidades) en las coordenadas del logo horizontal. */
const LETRAS =
  'M894.5 245.9a135 135 0 1 0 270 0a135 135 0 1 0-270 0M1064.5 376.3L1119.5 461.3M1224.5 110.9H1384.5M1304.5 110.9V380.9M1469.5 380.9V110.9H1544.5A70 70 0 0 1 1544.5 250.9H1469.5M1706.5 225.9V380.9M1796.5 110.9V380.9M1886.5 110.9V380.9M1948.5 299.9a81 81 0 1 0 162 0a81 81 0 1 0-162 0';

test('las letras de qx-logo y de la pantalla de arranque son las del logo oficial', () => {
  assert.ok(FUENTES['logo.component.ts'].includes(LETRAS), 'qx-logo');
  assert.ok(FUENTES['src/index.html (pantalla de arranque)'].includes(LETRAS), 'index.html');
  const oficial = readFileSync(resolve(web, '..', '..', 'docs', 'marca', 'qtpillo-logo-positivo.svg'), 'utf8');
  for (const pieza of [
    '<circle cx="1029.5" cy="245.9" r="135"/>',
    '<line x1="1064.5" y1="376.3" x2="1119.5" y2="461.3"/>',
    'M1469.5 380.9 L1469.5 110.9 L1544.5 110.9 A70 70 0 0 1 1544.5 250.9 L1469.5 250.9',
    '<circle cx="2029.5" cy="299.9" r="81"/>',
    '<circle cx="1706.5" cy="133.9" r="20" fill="#211C33"/>',
  ]) {
    assert.ok(oficial.includes(pieza), pieza);
  }
});

test('el favicon cambia a negativo con el navegador en oscuro y el índice lo enlaza', () => {
  assert.match(FUENTES['public/icons/favicon.svg'], /@media \(prefers-color-scheme: dark\)/);
  assert.match(leer('src', 'index.html'), /<link rel="icon" type="image\/svg\+xml" href="icons\/favicon\.svg">/);
});

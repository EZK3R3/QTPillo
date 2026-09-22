// Pruebas de verificar-manifest.mjs (S1): el manifest vigente pasa y cada incumplimiento sale con exit 1 y su causa.
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { after, test } from 'node:test';
import { fileURLToPath } from 'node:url';

import {
  ATAJOS,
  RUTA_MANIFEST,
  RUTA_PUBLICO,
  RUTA_TOKENS,
  dimensionesPng,
  leerSizes,
  leerThemeColor,
  lectorPublico,
  verificarManifest,
} from './verificar-manifest.mjs';

const script = resolve(dirname(fileURLToPath(import.meta.url)), 'verificar-manifest.mjs');
const vigente = JSON.parse(readFileSync(RUTA_MANIFEST, 'utf8'));
const themeColor = leerThemeColor(RUTA_TOKENS);

/** PNG mínimo: firma + bloque IHDR con el ancho y el alto dados (lo único que lee el gate). */
function png(ancho, alto) {
  const b = Buffer.alloc(33);
  Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]).copy(b, 0);
  b.writeUInt32BE(13, 8);
  b.write('IHDR', 12, 'latin1');
  b.writeUInt32BE(ancho, 16);
  b.writeUInt32BE(alto, 20);
  b[24] = 8;
  b[25] = 6;
  return b;
}

const temporales = [];
after(() => temporales.forEach((d) => rmSync(d, { recursive: true, force: true })));

/**
 * Carpeta con `manifest.webmanifest`, `tokens.json` y un `public/` con PNG sintéticos del tamaño que declara el
 * manifest vigente (o el de `medidas[src]`), para que cada caso cambie una sola cosa.
 */
function escenario({ mutar = () => {}, medidas = {}, omitir = [], tokens = themeColor } = {}) {
  const dir = mkdtempSync(join(tmpdir(), 'qx-manifest-'));
  temporales.push(dir);
  const manifest = structuredClone(vigente);
  const imagenes = [...manifest.icons, ...manifest.screenshots, ...manifest.shortcuts.flatMap((a) => a.icons)];
  for (const img of imagenes) {
    if (omitir.includes(img.src)) continue;
    const [ancho, alto] = (medidas[img.src] ?? img.sizes).split('x').map(Number);
    const ruta = join(dir, 'public', img.src);
    mkdirSync(dirname(ruta), { recursive: true });
    writeFileSync(ruta, png(ancho, alto));
  }
  mutar(manifest);
  writeFileSync(join(dir, 'manifest.webmanifest'), JSON.stringify(manifest));
  writeFileSync(join(dir, 'tokens.json'), JSON.stringify({ color: { brand: { dark: tokens } } }));
  return dir;
}

function correr(dir) {
  const r = spawnSync(process.execPath, [script, '--manifest', join(dir, 'manifest.webmanifest'), '--publico', join(dir, 'public'), '--tokens', join(dir, 'tokens.json')], {
    encoding: 'utf8',
  });
  return { codigo: r.status, salida: r.stdout, errores: r.stderr };
}

/** Exit 1 y la causa esperada en stderr. */
function fallaCon(dir, causa) {
  const r = correr(dir);
  assert.equal(r.codigo, 1, `debía fallar: ${r.salida}`);
  assert.match(r.errores, causa);
}

test('verificar-manifest: el manifest vigente y los PNG reales de public/ cumplen S1 (exit 0)', () => {
  assert.equal(themeColor, '#211C33');
  assert.deepEqual(verificarManifest(vigente, { leer: lectorPublico(RUTA_PUBLICO), themeColor }), []);
  const r = spawnSync(process.execPath, [script], { encoding: 'utf8' });
  assert.equal(r.status, 0, r.stderr);
  assert.match(r.stdout, /sin share_target/);
});

test('verificar-manifest: un escenario sintético idéntico al vigente pasa (exit 0)', () => {
  const r = correr(escenario());
  assert.equal(r.codigo, 0, r.errores);
});

test('verificar-manifest: cada campo fijo distinto o ausente → exit 1 con el campo', () => {
  fallaCon(escenario({ mutar: (m) => delete m.id }), /id = undefined; se esperaba "\/"/);
  fallaCon(escenario({ mutar: (m) => (m.start_url = '/inicio') }), /start_url = "\/inicio"/);
  fallaCon(escenario({ mutar: (m) => (m.scope = '/app/') }), /scope = "\/app\/"/);
  fallaCon(escenario({ mutar: (m) => (m.display = 'browser') }), /display = "browser"; se esperaba "standalone"/);
  fallaCon(escenario({ mutar: (m) => (m.display_override = ['minimal-ui']) }), /display_override = \["minimal-ui"\]/);
  fallaCon(escenario({ mutar: (m) => (m.lang = 'es') }), /lang = "es"; se esperaba "es-CO"/);
  fallaCon(escenario({ mutar: (m) => delete m.short_name }), /falta short_name/);
});

test('verificar-manifest: theme_color distinto de color.brand.dark → exit 1; mayúsculas no importan', () => {
  fallaCon(escenario({ mutar: (m) => (m.theme_color = '#000000') }), /theme_color = "#000000"; se esperaba color.brand.dark #211C33/);
  fallaCon(escenario({ tokens: '#61C7D0' }), /se esperaba color.brand.dark #61C7D0/);
  assert.equal(correr(escenario({ mutar: (m) => (m.theme_color = '#211c33') })).codigo, 0);
});

test('verificar-manifest: share_target presente → exit 1 (R5)', () => {
  fallaCon(escenario({ mutar: (m) => (m.share_target = { action: '/reportar', method: 'GET', params: { title: 't' } }) }), /share_target presente/);
});

test('verificar-manifest: íconos con dimensión falsa, inexistentes o sin maskable → exit 1', () => {
  fallaCon(escenario({ medidas: { '/icons/isologo-192.png': '180x180' } }), /icons\[0\]: \/icons\/isologo-192.png mide 180x180 y declara 192x192/);
  fallaCon(escenario({ omitir: ['/icons/isologo-512.png'] }), /icons\[1\]: \/icons\/isologo-512.png no existe en public\/[\s\S]*falta un ícono 512x512/);
  fallaCon(escenario({ mutar: (m) => (m.icons = m.icons.filter((i) => i.purpose !== 'maskable')) }), /falta un ícono maskable/);
  fallaCon(escenario({ mutar: (m) => (m.icons[0].src = '/../secreto.png') }), /sale de public\//);
});

test('verificar-manifest: screenshot inexistente, dimensión falsa, sin sizes o sin wide → exit 1', () => {
  fallaCon(escenario({ omitir: ['/capturas/escritorio.png'] }), /screenshots\[1\]: \/capturas\/escritorio.png no existe[\s\S]*falta un screenshot wide/);
  fallaCon(escenario({ medidas: { '/capturas/portada-movil.png': '1080x1080' } }), /mide 1080x1080 y declara 1080x1920/);
  fallaCon(escenario({ mutar: (m) => delete m.screenshots[0].sizes }), /screenshots\[0\]: sizes undefined/);
  fallaCon(escenario({ mutar: (m) => (m.screenshots = m.screenshots.filter((s) => s.form_factor !== 'wide')) }), /falta un screenshot wide válido/);
  fallaCon(
    escenario({ mutar: (m) => (m.screenshots[0].sizes = '1920x1080'), medidas: { '/capturas/portada-movil.png': '1920x1080' } }),
    /narrow debe ser vertical/,
  );
});

test('verificar-manifest: shortcut desconocido, repetido, faltante o sin ícono 96 → exit 1', () => {
  fallaCon(escenario({ mutar: (m) => (m.shortcuts[0].url = '/backoffice') }), /shortcuts\[0\]: url "\/backoffice" desconocida[\s\S]*falta el atajo \/reportar/);
  fallaCon(escenario({ mutar: (m) => (m.shortcuts[2].url = '/reportar') }), /el atajo \/reportar aparece 2 veces[\s\S]*falta el atajo \/verificar/);
  fallaCon(escenario({ mutar: (m) => m.shortcuts.pop() }), /falta el atajo \/verificar/);
  fallaCon(escenario({ medidas: { '/icons/atajo-reportes-96.png': '48x48' } }), /shortcuts\[1\]\.icons\[0\]: .* mide 48x48[\s\S]*shortcuts\[1\]: falta un ícono 96x96/);
});

test('verificar-manifest: JSON ilegible → exit 1 con la causa', () => {
  const dir = escenario();
  writeFileSync(join(dir, 'manifest.webmanifest'), '{ "id": ');
  fallaCon(dir, /no puedo leer .* como JSON/);
});

test('verificar-manifest: dimensionesPng lee el IHDR y rechaza lo que no es PNG; leerSizes exige una medida', () => {
  assert.deepEqual(dimensionesPng(png(1080, 1920)), { ancho: 1080, alto: 1920 });
  assert.deepEqual(dimensionesPng(readFileSync(join(RUTA_PUBLICO, 'icons', 'isologo-512.png'))), { ancho: 512, alto: 512 });
  assert.equal(dimensionesPng(Buffer.from('GIF89a' + ' '.repeat(40))), null);
  assert.equal(dimensionesPng(Buffer.alloc(10)), null);
  assert.deepEqual(leerSizes('96x96'), { ancho: 96, alto: 96 });
  assert.equal(leerSizes('48x48 96x96'), null);
  assert.equal(leerSizes('any'), null);
  assert.deepEqual([...ATAJOS], ['/reportar', '/mis-reportes', '/verificar']);
});

#!/usr/bin/env node
/**
 * Genera los íconos de la PWA en public/icons/ desde public/icons/isologo.svg (el símbolo de QTPillo) con sharp
 * (devDependency). Colores desde packages/contracts/design/quipux-tokens.json (ningún hex escrito aquí):
 *   - isologo-192/512/180 y maskable: el símbolo en positivo (estructura azul oscuro, pupila y trazos en azul
 *     eléctrico) sobre blanco (diseno-marca.md §6.2, §6.3). El maskable lo reduce para que todo el símbolo quede dentro
 *     del círculo seguro de Android (radio 40 %).
 *   - favicon.svg: el símbolo en positivo sobre un lienzo cuadrado y, con el navegador en oscuro, en negativo (blanco).
 *   - favicon-32.png: el símbolo en positivo sobre blanco.
 *   - public/compartir/qtpillo.png (1200 × 630): la vista previa al compartir un enlace (Open Graph), con el símbolo
 *     y las letras en negativo sobre el azul oscuro de marca. Fuera de icons/, que el service worker precarga.
 *   - atajo-{reportar,reportes,verificar}-96.png: íconos de los `shortcuts` del manifest, con el
 *     glifo Lucide de cada destino (el mismo que usa la navegación) en blanco sobre el azul oscuro,
 *     dentro de la zona segura (60 %) para que Android pueda recortarlos en círculo.
 * Uso: pnpm --filter web iconos
 */
import { readFileSync, writeFileSync, mkdirSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import sharp from 'sharp';
import { lucideCamera, lucideListChecks, lucideShieldCheck } from '@ng-icons/lucide';

const raiz = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const tokens = JSON.parse(
  readFileSync(resolve(raiz, '..', '..', 'packages', 'contracts', 'design', 'quipux-tokens.json'), 'utf8'),
);
const fondoOscuro = tokens.color.brand.dark;
const blanco = tokens.color.text.invert;
const azul = tokens.color.brand.blue;
const surface = tokens.color.surface.base;

const carpeta = resolve(raiz, 'public', 'icons');
mkdirSync(carpeta, { recursive: true });
const fuente = readFileSync(resolve(carpeta, 'isologo.svg'), 'utf8');

/** Recorte del símbolo (viewBox de isologo.svg) y su proporción. */
const CAJA = { x: 40, y: 40, ancho: 715, alto: 452 };

/** Trazos del símbolo sin comentarios, con la tinta de la estructura y la del acento (pupila y trazos de captura). */
function simbolo(tinta, acento) {
  return fuente
    .replace(/^[\s\S]*?<svg[^>]*>/, '')
    .replace(/<\/svg>\s*$/, '')
    .replace(/<!--[\s\S]*?-->/g, '')
    .replace(/(class="tinta" stroke=)"[^"]*"/g, `$1"${tinta}"`)
    .replace(/(class="acento" (?:stroke|fill)=)"[^"]*"/g, `$1"${acento}"`)
    .trim();
}

/** Compone el símbolo centrado, ocupando `anchoRelativo` del lado, sobre un fondo sólido. */
function componer(tamano, anchoRelativo, fondo, tinta, acento) {
  const ancho = tamano * anchoRelativo;
  const alto = (ancho * CAJA.alto) / CAJA.ancho;
  const x = (tamano - ancho) / 2;
  const y = (tamano - alto) / 2;
  return `<svg xmlns="http://www.w3.org/2000/svg" width="${tamano}" height="${tamano}" viewBox="0 0 ${tamano} ${tamano}">
  <rect width="${tamano}" height="${tamano}" fill="${fondo}"/>
  <svg x="${x}" y="${y}" width="${ancho}" height="${alto}" viewBox="${CAJA.x} ${CAJA.y} ${CAJA.ancho} ${CAJA.alto}" fill="none" stroke-width="48" stroke-linecap="round" stroke-linejoin="round">${simbolo(tinta, acento)}</svg>
</svg>`;
}

/**
 * Ancho relativo del maskable: la semidiagonal del símbolo (en unidades del viewBox) cabe en el 40 % del lado, con un
 * margen del 5 %.
 */
const semidiagonal = Math.hypot(CAJA.ancho / 2, CAJA.alto / 2);
const anchoMaskable = (0.4 * 0.95 * CAJA.ancho) / semidiagonal;

const salidas = [
  { nombre: 'isologo-192.png', tamano: 192, ancho: 0.76, fondo: surface },
  { nombre: 'isologo-512.png', tamano: 512, ancho: 0.76, fondo: surface },
  { nombre: 'isologo-maskable.png', tamano: 512, ancho: anchoMaskable, fondo: surface },
  { nombre: 'isologo-180.png', tamano: 180, ancho: 0.76, fondo: surface },
  { nombre: 'favicon-32.png', tamano: 32, ancho: 0.94, fondo: surface },
];

for (const s of salidas) {
  const svg = componer(s.tamano, s.ancho, s.fondo, fondoOscuro, azul);
  const png = await sharp(Buffer.from(svg), { density: 384 }).resize(s.tamano, s.tamano).png().toBuffer();
  writeFileSync(resolve(carpeta, s.nombre), png);
  console.log(`generar-iconos: ${s.nombre} (${s.tamano}px, ${png.length} bytes)`);
}

/** Glifo Lucide (24×24, trazo) centrado al 60 % sobre un fondo sólido. */
function componerGlifo(tamano, glifo, fondo, tinta) {
  const lado = Math.round(tamano * 0.6);
  const desplazamiento = Math.round((tamano - lado) / 2);
  const cuerpo = glifo.replace(/^[\s\S]*?<svg[^>]*>/, '').replace(/<\/svg>\s*$/, '');
  return `<svg xmlns="http://www.w3.org/2000/svg" width="${tamano}" height="${tamano}" viewBox="0 0 ${tamano} ${tamano}">
  <rect width="${tamano}" height="${tamano}" fill="${fondo}"/>
  <svg x="${desplazamiento}" y="${desplazamiento}" width="${lado}" height="${lado}" viewBox="0 0 24 24" fill="none" stroke="${tinta}" stroke-width="2" stroke-linecap="round" stroke-linejoin="round">${cuerpo}</svg>
</svg>`;
}

const ATAJOS = [
  { nombre: 'atajo-reportar-96.png', glifo: lucideCamera },
  { nombre: 'atajo-reportes-96.png', glifo: lucideListChecks },
  { nombre: 'atajo-verificar-96.png', glifo: lucideShieldCheck },
];

for (const a of ATAJOS) {
  const svg = componerGlifo(96, a.glifo, fondoOscuro, blanco);
  const png = await sharp(Buffer.from(svg), { density: 384 }).resize(96, 96).png().toBuffer();
  writeFileSync(resolve(carpeta, a.nombre), png);
  console.log(`generar-iconos: ${a.nombre} (96px, ${png.length} bytes)`);
}

// Vista previa al compartir (Open Graph): símbolo sobre las letras, en negativo, centrados sobre el azul oscuro.
const letras = readFileSync(resolve(raiz, '..', '..', 'docs', 'marca', 'qtpillo-letras-negativo.svg'), 'utf8')
  .replace(/^[\s\S]*?<svg[^>]*>/, '')
  .replace(/<\/svg>\s*$/, '');
const compartir = `<svg xmlns="http://www.w3.org/2000/svg" width="1200" height="630" viewBox="0 0 1200 630">
  <rect width="1200" height="630" fill="${fondoOscuro}"/>
  <svg x="410" y="120" width="380" height="${(380 * CAJA.alto) / CAJA.ancho}" viewBox="${CAJA.x} ${CAJA.y} ${CAJA.ancho} ${CAJA.alto}" fill="none" stroke-width="48" stroke-linecap="round" stroke-linejoin="round">${simbolo(blanco, blanco)}</svg>
  <svg x="445" y="400" width="310" height="${(310 * 381) / 1246}" viewBox="40 40 1246 381">${letras}</svg>
</svg>`;
mkdirSync(resolve(raiz, 'public', 'compartir'), { recursive: true });
const pngCompartir = await sharp(Buffer.from(compartir), { density: 144 }).resize(1200, 630).png({ compressionLevel: 9 }).toBuffer();
writeFileSync(resolve(raiz, 'public', 'compartir', 'qtpillo.png'), pngCompartir);
console.log(`generar-iconos: compartir/qtpillo.png (1200×630, ${pngCompartir.length} bytes)`);

// Favicon SVG: lienzo cuadrado con el símbolo centrado; en positivo y, con el navegador en oscuro, en negativo.
const lado = CAJA.ancho;
const yCuadrado = CAJA.y + CAJA.alto / 2 - lado / 2;
const favicon = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="${CAJA.x} ${yCuadrado} ${lado} ${lado}" fill="none" stroke-width="48" stroke-linecap="round" stroke-linejoin="round">
  <style>@media (prefers-color-scheme: dark) { .tinta { stroke: ${blanco}; } .acento[stroke] { stroke: ${blanco}; } .acento[fill] { fill: ${blanco}; } }</style>
  ${simbolo(fondoOscuro, azul)}
</svg>
`;
writeFileSync(resolve(carpeta, 'favicon.svg'), favicon, 'utf8');
console.log('generar-iconos: favicon.svg');

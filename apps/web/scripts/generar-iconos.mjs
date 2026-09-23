#!/usr/bin/env node
/**
 * Genera los íconos de la PWA en public/icons/ desde public/icons/isologo.svg con sharp (devDependency).
 * Colores desde packages/contracts/design/quipux-tokens.json (ningún hex escrito aquí):
 *   - isologo-192/512/180 y maskable: isologo blanco sobre el azul oscuro de marca (§6.2, §6.3).
 *     El maskable lleva 20 % de margen para la zona segura de Android.
 *   - favicon.svg / favicon-32.png: isologo en azul eléctrico sobre blanco (favicon claro).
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
const interior = fuente.replace(/^[\s\S]*?<svg[^>]*>/, '').replace(/<\/svg>\s*$/, '');

/** Compone el isologo centrado con un margen proporcional sobre un fondo sólido. */
function componer(tamano, margen, fondo, tinta) {
  const lado = tamano - 2 * Math.round(tamano * margen);
  const desplazamiento = Math.round(tamano * margen);
  return `<svg xmlns="http://www.w3.org/2000/svg" width="${tamano}" height="${tamano}" viewBox="0 0 ${tamano} ${tamano}">
  <rect width="${tamano}" height="${tamano}" fill="${fondo}"/>
  <svg x="${desplazamiento}" y="${desplazamiento}" width="${lado}" height="${lado}" viewBox="0 0 64 64" fill="none" stroke="${tinta}" stroke-width="2.5" stroke-linecap="round" stroke-linejoin="round" color="${tinta}">${interior}</svg>
</svg>`;
}

const salidas = [
  { nombre: 'isologo-192.png', tamano: 192, margen: 0.12, fondo: fondoOscuro, tinta: blanco },
  { nombre: 'isologo-512.png', tamano: 512, margen: 0.12, fondo: fondoOscuro, tinta: blanco },
  { nombre: 'isologo-maskable.png', tamano: 512, margen: 0.2, fondo: fondoOscuro, tinta: blanco },
  { nombre: 'isologo-180.png', tamano: 180, margen: 0.12, fondo: fondoOscuro, tinta: blanco },
  { nombre: 'favicon-32.png', tamano: 32, margen: 0.04, fondo: surface, tinta: azul },
];

for (const s of salidas) {
  const svg = componer(s.tamano, s.margen, s.fondo, s.tinta);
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

// Favicon SVG positivo (azul eléctrico sobre transparente): el navegador no aplica currentColor.
const favicon = fuente
  .replace('stroke="currentColor"', `stroke="${azul}"`)
  .replaceAll('fill="currentColor"', `fill="${azul}"`);
writeFileSync(resolve(carpeta, 'favicon.svg'), favicon, 'utf8');
console.log('generar-iconos: favicon.svg');

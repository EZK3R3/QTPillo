#!/usr/bin/env node
/**
 * R1/R4 de la PWA instalable (DA-45): `src/manifest.webmanifest` cumple la instalabilidad de Chromium y la
 * ficha enriquecida de instalación. Termina con exit 1, nombrando cada causa, si:
 *   - `id`, `start_url` o `scope` no son `/`, `display` no es `standalone`, `display_override` no es
 *     `["standalone","minimal-ui"]`, `lang` no es `es-CO` o faltan `name`/`short_name`;
 *   - `theme_color` difiere de `color.brand.dark` de `packages/contracts/design/quipux-tokens.json`;
 *   - faltan los íconos 192×192 y 512×512 de propósito `any` o el `maskable`, o algún ícono no es un PNG de
 *     `public/` con las dimensiones que declara;
 *   - no hay al menos un screenshot `narrow` (vertical) y uno `wide` (horizontal), o alguno no existe, no declara
 *     `sizes`, sus dimensiones reales difieren de las declaradas o salen de 320–3840 px con relación ≤ 2,3;
 *   - los `shortcuts` no son exactamente `/reportar`, `/mis-reportes` y `/verificar`, o alguno carece de nombre o
 *     de un ícono PNG 96×96 real;
 *   - existe `share_target` (R5: la app no recibe contenido compartido).
 * Las dimensiones se leen del bloque IHDR de cada PNG (bytes 16–23), sin dependencias. Encadenado en
 * `pnpm --filter web check` tras `comparar-tokens`.
 *
 * Uso: node scripts/verificar-manifest.mjs [--manifest <ruta>] [--publico <carpeta>] [--tokens <ruta>]
 */
import { existsSync, readFileSync, statSync } from 'node:fs';
import { dirname, relative, resolve, sep } from 'node:path';
import { fileURLToPath } from 'node:url';

const raizWeb = resolve(dirname(fileURLToPath(import.meta.url)), '..');
export const RUTA_MANIFEST = resolve(raizWeb, 'src', 'manifest.webmanifest');
export const RUTA_PUBLICO = resolve(raizWeb, 'public');
export const RUTA_TOKENS = resolve(raizWeb, '..', '..', 'packages', 'contracts', 'design', 'quipux-tokens.json');

export const CAMPOS_FIJOS = Object.freeze({ id: '/', start_url: '/', scope: '/', display: 'standalone', lang: 'es-CO' });
export const DISPLAY_OVERRIDE = Object.freeze(['standalone', 'minimal-ui']);
export const ATAJOS = Object.freeze(['/reportar', '/mis-reportes', '/verificar']);
export const LADO_ATAJO = 96;
const FIRMA_PNG = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);

/** `{ ancho, alto }` del IHDR de un PNG, o null si el buffer no es un PNG con IHDR. */
export function dimensionesPng(buffer) {
  if (!Buffer.isBuffer(buffer) || buffer.length < 24) return null;
  if (!buffer.subarray(0, 8).equals(FIRMA_PNG)) return null;
  if (buffer.toString('latin1', 12, 16) !== 'IHDR') return null;
  const ancho = buffer.readUInt32BE(16);
  const alto = buffer.readUInt32BE(20);
  return ancho > 0 && alto > 0 ? { ancho, alto } : null;
}

/** `"192x192"` → `{ ancho: 192, alto: 192 }`; `sizes` con varias medidas o `any` no se admite. */
export function leerSizes(sizes) {
  const m = typeof sizes === 'string' ? /^(\d+)x(\d+)$/.exec(sizes.trim()) : null;
  return m ? { ancho: Number(m[1]), alto: Number(m[2]) } : null;
}

/** Lector de imágenes sobre una carpeta pública: `src` absoluto (`/icons/x.png`) sin salir de ella. */
export function lectorPublico(carpeta) {
  return (src) => {
    if (typeof src !== 'string' || !src.startsWith('/') || src.startsWith('//')) return { error: `src ${JSON.stringify(src)} no es una ruta absoluta del sitio` };
    const ruta = resolve(carpeta, '.' + decodeURIComponent(src.split(/[?#]/, 1)[0]));
    const rel = relative(carpeta, ruta);
    if (!rel || rel.startsWith('..') || rel.split(sep).includes('..')) return { error: `src ${src} sale de public/` };
    if (!existsSync(ruta) || !statSync(ruta).isFile()) return { error: `${src} no existe en public/` };
    const dim = dimensionesPng(readFileSync(ruta));
    return dim ?? { error: `${src} no es un PNG legible (sin firma o sin IHDR)` };
  };
}

/** Comprueba una imagen declarada: PNG, `sizes` único y dimensiones reales iguales. Devuelve errores y dimensiones. */
function comprobarImagen(etiqueta, img, leer) {
  const errores = [];
  if (img?.type !== undefined && img.type !== 'image/png') errores.push(`${etiqueta}: type ${JSON.stringify(img.type)}; se esperaba image/png`);
  const declarada = leerSizes(img?.sizes);
  if (!declarada) errores.push(`${etiqueta}: sizes ${JSON.stringify(img?.sizes)} no declara una medida ANCHOxALTO`);
  const real = leer(img?.src);
  if (real.error) errores.push(`${etiqueta}: ${real.error}`);
  else if (declarada && (real.ancho !== declarada.ancho || real.alto !== declarada.alto)) {
    errores.push(`${etiqueta}: ${img.src} mide ${real.ancho}x${real.alto} y declara ${img.sizes}`);
  }
  return { errores, declarada, real: real.error ? null : real };
}

const proposito = (img) => (typeof img?.purpose === 'string' ? img.purpose.split(/\s+/).filter(Boolean) : ['any']);

/**
 * Evalúa el manifest. `leer(src)` devuelve `{ ancho, alto }` o `{ error }`; `themeColor` es `color.brand.dark`.
 * Devuelve la lista de causas; vacía = cumple S1.
 */
export function verificarManifest(manifest, { leer, themeColor }) {
  const errores = [];
  if (typeof manifest !== 'object' || manifest === null || Array.isArray(manifest)) return ['el manifest no es un objeto JSON'];

  for (const [campo, esperado] of Object.entries(CAMPOS_FIJOS)) {
    if (manifest[campo] !== esperado) errores.push(`${campo} = ${JSON.stringify(manifest[campo])}; se esperaba ${JSON.stringify(esperado)}`);
  }
  for (const campo of ['name', 'short_name']) {
    if (typeof manifest[campo] !== 'string' || !manifest[campo].trim()) errores.push(`falta ${campo}`);
  }
  if (JSON.stringify(manifest.display_override) !== JSON.stringify(DISPLAY_OVERRIDE)) {
    errores.push(`display_override = ${JSON.stringify(manifest.display_override)}; se esperaba ${JSON.stringify(DISPLAY_OVERRIDE)}`);
  }
  if (typeof themeColor !== 'string' || !/^#[0-9a-f]{6}$/i.test(themeColor)) errores.push(`color.brand.dark de los tokens ilegible (${JSON.stringify(themeColor)})`);
  else if (typeof manifest.theme_color !== 'string' || manifest.theme_color.toLowerCase() !== themeColor.toLowerCase()) {
    errores.push(`theme_color = ${JSON.stringify(manifest.theme_color)}; se esperaba color.brand.dark ${themeColor}`);
  }
  if ('share_target' in manifest) errores.push('share_target presente: la app no recibe contenido compartido (R5)');

  // Íconos: 192 y 512 de propósito any, y al menos un maskable; todos PNG reales con las dimensiones declaradas.
  const iconos = Array.isArray(manifest.icons) ? manifest.icons : [];
  if (!iconos.length) errores.push('falta icons');
  const lados = { any: new Set(), maskable: false };
  iconos.forEach((img, i) => {
    const { errores: e, declarada, real } = comprobarImagen(`icons[${i}]`, img, leer);
    errores.push(...e);
    if (!declarada || !real || e.length) return;
    if (declarada.ancho !== declarada.alto) errores.push(`icons[${i}]: ${img.sizes} no es cuadrado`);
    if (proposito(img).includes('any')) lados.any.add(declarada.ancho);
    if (proposito(img).includes('maskable')) lados.maskable = true;
  });
  for (const lado of [192, 512]) if (!lados.any.has(lado)) errores.push(`falta un ícono ${lado}x${lado} de propósito any con PNG real`);
  if (!lados.maskable) errores.push('falta un ícono maskable con PNG real');

  // Screenshots: al menos uno narrow (vertical) y uno wide (horizontal), dentro de los límites de Chromium.
  const capturas = Array.isArray(manifest.screenshots) ? manifest.screenshots : [];
  const formatos = new Set();
  capturas.forEach((img, i) => {
    const etiqueta = `screenshots[${i}]`;
    const { errores: e, declarada, real } = comprobarImagen(etiqueta, img, leer);
    errores.push(...e);
    if (!['narrow', 'wide'].includes(img?.form_factor)) errores.push(`${etiqueta}: form_factor ${JSON.stringify(img?.form_factor)}; se esperaba narrow o wide`);
    if (!declarada || !real || e.length) return;
    const { ancho, alto } = declarada;
    if (Math.min(ancho, alto) < 320 || Math.max(ancho, alto) > 3840) errores.push(`${etiqueta}: ${img.sizes} fuera de 320–3840 px`);
    if (Math.max(ancho, alto) / Math.min(ancho, alto) > 2.3) errores.push(`${etiqueta}: ${img.sizes} con relación mayor que 2,3`);
    if (img.form_factor === 'narrow' && !(alto > ancho)) errores.push(`${etiqueta}: narrow debe ser vertical (${img.sizes})`);
    else if (img.form_factor === 'wide' && !(ancho > alto)) errores.push(`${etiqueta}: wide debe ser horizontal (${img.sizes})`);
    else formatos.add(img.form_factor);
  });
  for (const f of ['narrow', 'wide']) if (!formatos.has(f)) errores.push(`falta un screenshot ${f} válido`);

  // Atajos: exactamente las tres rutas, cada una con nombre e ícono PNG 96×96 real.
  const atajos = Array.isArray(manifest.shortcuts) ? manifest.shortcuts : [];
  const urls = atajos.map((a) => a?.url);
  atajos.forEach((a, i) => {
    const etiqueta = `shortcuts[${i}]`;
    if (!ATAJOS.includes(a?.url)) errores.push(`${etiqueta}: url ${JSON.stringify(a?.url)} desconocida; se admiten ${ATAJOS.join(', ')}`);
    if (typeof a?.name !== 'string' || !a.name.trim()) errores.push(`${etiqueta}: falta name`);
    const iconosAtajo = Array.isArray(a?.icons) ? a.icons : [];
    let con96 = false;
    iconosAtajo.forEach((img, j) => {
      const { errores: e, declarada } = comprobarImagen(`${etiqueta}.icons[${j}]`, img, leer);
      errores.push(...e);
      if (!e.length && declarada?.ancho === LADO_ATAJO && declarada.alto === LADO_ATAJO) con96 = true;
    });
    if (!con96) errores.push(`${etiqueta}: falta un ícono ${LADO_ATAJO}x${LADO_ATAJO} con PNG real`);
  });
  for (const url of ATAJOS) {
    const n = urls.filter((u) => u === url).length;
    if (n === 0) errores.push(`falta el atajo ${url}`);
    if (n > 1) errores.push(`el atajo ${url} aparece ${n} veces`);
  }
  return errores;
}

/** `color.brand.dark` del JSON de tokens. */
export function leerThemeColor(rutaTokens) {
  return JSON.parse(readFileSync(rutaTokens, 'utf8'))?.color?.brand?.dark;
}

function leerArgumento(argumentos, nombre, defecto) {
  const indice = argumentos.indexOf(nombre);
  return indice >= 0 && argumentos[indice + 1] ? resolve(process.cwd(), argumentos[indice + 1]) : defecto;
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const argumentos = process.argv.slice(2);
  const rutaManifest = leerArgumento(argumentos, '--manifest', RUTA_MANIFEST);
  const carpetaPublica = leerArgumento(argumentos, '--publico', RUTA_PUBLICO);
  const rutaTokens = leerArgumento(argumentos, '--tokens', RUTA_TOKENS);
  let manifest;
  let themeColor;
  try {
    manifest = JSON.parse(readFileSync(rutaManifest, 'utf8'));
  } catch (e) {
    console.error(`verificar-manifest: no puedo leer ${rutaManifest} como JSON (${e.message})`);
    process.exit(1);
  }
  try {
    themeColor = leerThemeColor(rutaTokens);
  } catch (e) {
    console.error(`verificar-manifest: no puedo leer los tokens ${rutaTokens} (${e.message})`);
    process.exit(1);
  }
  const errores = verificarManifest(manifest, { leer: lectorPublico(carpetaPublica), themeColor });
  if (errores.length) {
    for (const e of errores) console.error(`verificar-manifest: ${e}`);
    console.error('verificar-manifest: el manifest no cumple la instalabilidad de la PWA (R1, S1).');
    process.exit(1);
  }
  console.log(
    `verificar-manifest: id/start_url/scope /, standalone, es-CO, theme_color ${themeColor}; ${manifest.icons.length} íconos, ` +
      `${manifest.screenshots.length} capturas (narrow y wide) y ${manifest.shortcuts.length} atajos con PNG reales; sin share_target.`,
  );
}

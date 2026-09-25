#!/usr/bin/env node
/**
 * Auditoría de contraste WCAG 2.1 de los tokens de src/styles/tokens.css. Sin dependencias.
 *
 * Lee el bloque `:root` claro y el bloque `:root[data-theme="dark"]` (que se superpone al claro),
 * comprueba que el bloque `@media (prefers-color-scheme: dark)` declara exactamente los mismos
 * valores que el conmutador manual, y mide cada par texto/fondo que pintan los componentes:
 *   - `--qx-{success,warning,danger,info,neutral}` sobre su `-bg`, sobre `--qx-bg` y sobre `--qx-bg-subtle`;
 *   - `--qx-text-muted` y `--qx-text-link` sobre `--qx-bg` y `--qx-bg-subtle`.
 * Imprime una tabla por tema y termina con exit 1 si algún par baja de 4,5:1 (AA texto normal)
 * o si los dos bloques oscuros divergen.
 */
import { readFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

export const MINIMO_AA = 4.5;
export const ESTADOS = ['success', 'warning', 'danger', 'info', 'neutral'];

/** Luminancia relativa WCAG 2.1 de un color `#RRGGBB`. */
export function luminancia(hex) {
  const m = /^#([0-9a-f]{6})$/i.exec(hex.trim());
  if (!m) throw new Error(`color no soportado: ${hex}`);
  const canal = (i) => {
    const c = Number.parseInt(m[1].slice(i, i + 2), 16) / 255;
    return c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4;
  };
  return 0.2126 * canal(0) + 0.7152 * canal(2) + 0.0722 * canal(4);
}

/** Relación de contraste WCAG 2.1 entre dos colores `#RRGGBB`. */
export function contraste(a, b) {
  const [claro, oscuro] = [luminancia(a), luminancia(b)].sort((x, y) => y - x);
  return (claro + 0.05) / (oscuro + 0.05);
}

/** Declaraciones `--qx-*: #hex` de un fragmento CSS (ignora comentarios). */
function declaraciones(css) {
  const sinComentarios = css.replace(/\/\*[\s\S]*?\*\//g, '');
  const valores = {};
  for (const m of sinComentarios.matchAll(/(--qx-[a-z0-9-]+)\s*:\s*(#[0-9a-fA-F]{6})\s*;/g)) {
    valores[m[1]] = m[2].toUpperCase();
  }
  return valores;
}

/** Contenido entre la llave que abre en `desde` y su llave de cierre. */
function bloque(css, desde) {
  const abre = css.indexOf('{', desde);
  let profundidad = 0;
  for (let i = abre; i < css.length; i++) {
    if (css[i] === '{') profundidad++;
    else if (css[i] === '}' && --profundidad === 0) return css.slice(abre + 1, i);
  }
  throw new Error('bloque CSS sin cerrar');
}

/** Tokens claros, oscuros (conmutador) y oscuros (media query) de tokens.css. */
export function leerTemas(css) {
  const primero = css.search(/^:root\s*\{/m);
  if (primero < 0) throw new Error('no se encontró el bloque :root claro');
  const claro = declaraciones(bloque(css, primero));
  const oscuroManual = {};
  for (const m of css.matchAll(/^:root\[data-theme="dark"\]\s*\{/gm)) Object.assign(oscuroManual, declaraciones(bloque(css, m.index)));
  const oscuroMedia = {};
  for (const m of css.matchAll(/@media\s*\(prefers-color-scheme:\s*dark\)\s*\{/g)) Object.assign(oscuroMedia, declaraciones(bloque(css, m.index)));
  return { claro, oscuro: { ...claro, ...oscuroManual }, oscuroManual, oscuroMedia };
}

/** Pares [texto, fondo] auditados. */
export function pares() {
  const lista = [];
  for (const e of ESTADOS) {
    lista.push([`--qx-${e}`, `--qx-${e}-bg`], [`--qx-${e}`, '--qx-bg'], [`--qx-${e}`, '--qx-bg-subtle']);
  }
  for (const t of ['--qx-text-muted', '--qx-text-link']) lista.push([t, '--qx-bg'], [t, '--qx-bg-subtle']);
  // Etiqueta «Vehículo marcado» de la captura: blanco sobre el azul eléctrico del objetivo fijado (igual en claro y oscuro).
  lista.push(['--qx-white', '--qx-blue']);
  return lista;
}

/** Mide todos los pares de un tema; devuelve filas con `ok`. */
export function auditar(tokens) {
  return pares().map(([texto, fondo]) => {
    if (!tokens[texto] || !tokens[fondo]) throw new Error(`token ausente: ${tokens[texto] ? fondo : texto}`);
    const ratio = contraste(tokens[texto], tokens[fondo]);
    return { texto, fondo, colorTexto: tokens[texto], colorFondo: tokens[fondo], ratio, ok: ratio >= MINIMO_AA };
  });
}

function imprimir(tema, filas) {
  console.log(`\n${tema}`);
  console.log(`${'texto'.padEnd(18)} ${'fondo'.padEnd(18)} ${'hex texto'.padEnd(9)} ${'hex fondo'.padEnd(9)} ${'ratio'.padStart(7)}  AA`);
  for (const f of filas) {
    const ratio = `${f.ratio.toFixed(2).replace('.', ',')}:1`;
    console.log(`${f.texto.padEnd(18)} ${f.fondo.padEnd(18)} ${f.colorTexto.padEnd(9)} ${f.colorFondo.padEnd(9)} ${ratio.padStart(7)}  ${f.ok ? 'ok' : 'FALLA'}`);
  }
}

function principal() {
  const ruta = resolve(dirname(fileURLToPath(import.meta.url)), '..', 'src', 'styles', 'tokens.css');
  const temas = leerTemas(readFileSync(ruta, 'utf8'));
  let fallos = 0;

  const divergentes = Object.keys({ ...temas.oscuroManual, ...temas.oscuroMedia }).filter(
    (k) => temas.oscuroManual[k] !== temas.oscuroMedia[k],
  );
  if (divergentes.length) {
    console.error(`auditar-contraste: los bloques oscuros (media query y data-theme) divergen en ${divergentes.join(', ')}`);
    fallos += divergentes.length;
  }

  for (const [tema, tokens] of [['claro', temas.claro], ['oscuro', temas.oscuro]]) {
    const filas = auditar(tokens);
    imprimir(tema, filas);
    fallos += filas.filter((f) => !f.ok).length;
  }

  if (fallos) {
    console.error(`\nauditar-contraste: ${fallos} fallo(s); mínimo AA ${MINIMO_AA}:1 para texto normal.`);
    process.exit(1);
  }
  console.log(`\nauditar-contraste: ${pares().length * 2} pares por encima de ${MINIMO_AA}:1.`);
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) principal();

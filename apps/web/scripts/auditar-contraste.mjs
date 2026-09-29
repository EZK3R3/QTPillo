#!/usr/bin/env node
/**
 * Auditoría de contraste WCAG 2.1 de los tokens de src/styles/tokens.css. Sin dependencias.
 *
 * Lee las reglas de tokens.css por selector (también dentro de `@media (prefers-color-scheme: dark)`):
 *   - `:root` (claro) y `:root[data-theme="dark"]` (se superpone al claro); el bloque
 *     `@media (prefers-color-scheme: dark) { :root:not([data-theme="light"]) }` debe declarar exactamente lo mismo;
 *   - el alto contraste: `:root[data-contraste="alto"]` (claro) y su variante oscura, declarada igual en
 *     `@media (prefers-color-scheme: dark) { :root:not([data-theme="light"])[data-contraste="alto"] }` y en
 *     `:root[data-theme="dark"][data-contraste="alto"]`, que además redefine todo lo que redefine el claro
 *     (si no, en modo oscuro heredaría un valor del alto contraste claro).
 *
 * Temas por defecto (claro y oscuro), texto ≥ 4,5:1 (AA) en los pares de `pares()`:
 *   - `--qx-{success,warning,danger,info,neutral}` sobre su `-bg`, sobre `--qx-bg` y sobre `--qx-bg-subtle`;
 *   - `--qx-text-muted` y `--qx-text-link` sobre `--qx-bg` y `--qx-bg-subtle`; `--qx-white` sobre `--qx-blue`;
 *   - y el anillo de foco (WCAG 1.4.11): `0 0 0 3px` con un color opaco, ≥ 3:1 sobre las tres superficies.
 * Alto contraste (claro y oscuro):
 *   - texto ≥ 7:1 (AAA): los mismos pares más `paresTextoAlto()` (títulos, cuerpo, secundario y enlaces sobre las
 *     tres superficies, cuerpo sobre cada `-bg`, texto invertido sobre `--qx-text`);
 *   - componentes ≥ 3:1: `paresComponentesAlto()` (bordes sobre las tres superficies; relleno de cada estado sobre
 *     las tres superficies y sobre su `-bg`) y el anillo de foco, que debe ser `0 0 0 3px` con un color opaco.
 * Mapa territorial (los cuatro temas, `auditarMapa` y `problemasRampasMapa`): anillo doble de selección y trama de lo oculto
 *   ≥ 3:1, clase de cada rampa más cercana al fondo ≥ 2:1 y rampas que se alejan del fondo clase a clase.
 * Gráficas (los cuatro temas, `auditarGraficas` y `problemasGraficas`): las 5 series de `--qx-grafica-*` declaradas, sin
 *   repetir color y ≥ 3:1 sobre `--qx-bg` y `--qx-bg-subtle`; el alto contraste hereda la paleta del tema.
 * Imprime una tabla por tema y termina con exit 1 si algún par baja de su mínimo o si la estructura de bloques falla.
 */
import { readFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

export const MINIMO_AA = 4.5;
export const MINIMO_AAA = 7;
export const MINIMO_COMPONENTE = 3;
export const ESTADOS = ['success', 'warning', 'danger', 'info', 'neutral'];
export const SUPERFICIES = ['--qx-bg', '--qx-bg-subtle', '--qx-bg-sunken'];

/** Selectores (normalizados) de los bloques de tema de tokens.css. */
export const SELECTORES = Object.freeze({
  claro: ':root',
  oscuroManual: ':root[data-theme="dark"]',
  oscuroMedia: ':root:not([data-theme="light"])',
  altoClaro: ':root[data-contraste="alto"]',
  altoOscuroManual: ':root[data-theme="dark"][data-contraste="alto"]',
  altoOscuroMedia: ':root:not([data-theme="light"])[data-contraste="alto"]',
});

const MEDIA_OSCURO = /prefers-color-scheme\s*:\s*dark/;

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

/** Selector con espacios eliminados y comillas dobles: `:root[data-theme='dark']` → `:root[data-theme="dark"]`. */
export function normalizarSelector(selector) {
  return selector.replace(/\s+/g, '').replace(/'/g, '"');
}

/**
 * Reglas `selector { … }` de una hoja: las de primer nivel (`media: null`) y las anidadas en un `@media`
 * (`media` = su condición). Sin comentarios; ignora sentencias `@…;` sin bloque.
 */
export function reglas(css, media = null) {
  const texto = css.replace(/\/\*[\s\S]*?\*\//g, '');
  const lista = [];
  let inicio = 0;
  while (inicio < texto.length) {
    const abre = texto.indexOf('{', inicio);
    if (abre < 0) break;
    const preludio = texto.slice(inicio, abre).split(';').pop().trim();
    let profundidad = 0;
    let cierre = -1;
    for (let i = abre; i < texto.length; i++) {
      if (texto[i] === '{') profundidad++;
      else if (texto[i] === '}' && --profundidad === 0) {
        cierre = i;
        break;
      }
    }
    if (cierre < 0) throw new Error('bloque CSS sin cerrar');
    const cuerpo = texto.slice(abre + 1, cierre);
    if (preludio.startsWith('@media')) lista.push(...reglas(cuerpo, preludio.slice('@media'.length).trim()));
    else if (!preludio.startsWith('@')) lista.push({ media, selector: normalizarSelector(preludio), cuerpo });
    inicio = cierre + 1;
  }
  return lista;
}

/** Declaraciones `--qx-*: valor;` de un cuerpo CSS, con el valor en crudo y los espacios colapsados. */
function declaracionesCrudas(cuerpo) {
  const valores = {};
  for (const m of cuerpo.matchAll(/(--qx-[a-z0-9-]+)\s*:\s*([^;{}]+);/g)) valores[m[1]] = m[2].trim().replace(/\s+/g, ' ');
  return valores;
}

/** Solo las declaraciones de color `#RRGGBB`, en mayúsculas. */
function soloHex(crudas) {
  return Object.fromEntries(
    Object.entries(crudas)
      .filter(([, v]) => /^#[0-9a-f]{6}$/i.test(v))
      .map(([k, v]) => [k, v.toUpperCase()]),
  );
}

/**
 * Tokens de tokens.css por tema. Los mapas `claro`, `oscuro`, `oscuroManual` y `oscuroMedia` son de colores hex;
 * `alto.claro` y `alto.oscuro` son los valores efectivos con el alto contraste activo (cascada completa);
 * `alto.propios` y `crudos` guardan lo que declara cada bloque; `anillo` y `alto.anillo` son el `--qx-focus-ring`
 * efectivo (en crudo) de cada tema.
 */
export function leerTemas(css) {
  const todas = reglas(css);
  const juntar = (enMedia, selector) =>
    Object.assign(
      {},
      ...todas.filter((r) => (enMedia ? r.media !== null && MEDIA_OSCURO.test(r.media) : r.media === null) && r.selector === selector).map((r) => declaracionesCrudas(r.cuerpo)),
    );
  if (!todas.some((r) => r.media === null && r.selector === SELECTORES.claro)) throw new Error('no se encontró el bloque :root claro');

  const crudos = {
    claro: juntar(false, SELECTORES.claro),
    oscuroManual: juntar(false, SELECTORES.oscuroManual),
    oscuroMedia: juntar(true, SELECTORES.oscuroMedia),
    altoClaro: juntar(false, SELECTORES.altoClaro),
    altoOscuroManual: juntar(false, SELECTORES.altoOscuroManual),
    altoOscuroMedia: juntar(true, SELECTORES.altoOscuroMedia),
  };
  const claro = soloHex(crudos.claro);
  const oscuroManual = soloHex(crudos.oscuroManual);
  const propios = { claro: soloHex(crudos.altoClaro), oscuroManual: soloHex(crudos.altoOscuroManual), oscuroMedia: soloHex(crudos.altoOscuroMedia) };
  const anillo = (...bloques) => bloques.map((b) => b['--qx-focus-ring']).find((v) => v !== undefined) ?? null;

  // Una regla con colores fuera de las seis combinaciones conocidas escaparía a la auditoría.
  const primerNivel = new Set([SELECTORES.claro, SELECTORES.oscuroManual, SELECTORES.altoClaro, SELECTORES.altoOscuroManual]);
  const enMediaOscura = new Set([SELECTORES.oscuroMedia, SELECTORES.altoOscuroMedia]);
  const conocida = (r) => (r.media === null ? primerNivel.has(r.selector) : MEDIA_OSCURO.test(r.media) && enMediaOscura.has(r.selector));
  const desconocidos = todas
    .filter((r) => !conocida(r) && Object.keys(soloHex(declaracionesCrudas(r.cuerpo))).length > 0)
    .map((r) => (r.media === null ? r.selector : `@media ${r.media} { ${r.selector} }`));

  return {
    claro,
    oscuro: { ...claro, ...oscuroManual },
    oscuroManual,
    oscuroMedia: soloHex(crudos.oscuroMedia),
    anillo: { claro: anillo(crudos.claro), oscuro: anillo(crudos.oscuroManual, crudos.claro) },
    alto: {
      claro: { ...claro, ...propios.claro },
      oscuro: { ...claro, ...oscuroManual, ...propios.claro, ...propios.oscuroManual },
      propios,
      anillo: {
        claro: anillo(crudos.altoClaro, crudos.claro),
        oscuro: anillo(crudos.altoOscuroManual, crudos.altoClaro, crudos.oscuroManual, crudos.claro),
      },
    },
    crudos,
    desconocidos,
  };
}

/** Claves cuyo valor difiere entre dos mapas de declaraciones. */
function divergentes(a, b) {
  return Object.keys({ ...a, ...b }).filter((k) => a[k] !== b[k]);
}

/**
 * Fallos de estructura: bloques oscuros que divergen (por defecto y alto contraste), alto contraste ausente,
 * tokens del alto contraste claro que el oscuro no redefine y reglas de color con un selector no reconocido.
 */
export function problemasEstructura(temas) {
  const { crudos } = temas;
  const problemas = [];
  const oscuros = divergentes(crudos.oscuroManual, crudos.oscuroMedia);
  if (oscuros.length) problemas.push(`los bloques oscuros (@media y [data-theme="dark"]) divergen en ${oscuros.join(', ')}`);
  if (!Object.keys(crudos.altoClaro).length) problemas.push(`falta el alto contraste claro (${SELECTORES.altoClaro})`);
  if (!Object.keys(crudos.altoOscuroManual).length) problemas.push(`falta el alto contraste oscuro del conmutador (${SELECTORES.altoOscuroManual})`);
  if (!Object.keys(crudos.altoOscuroMedia).length) problemas.push(`falta el alto contraste oscuro del sistema (@media (prefers-color-scheme: dark) { ${SELECTORES.altoOscuroMedia} })`);
  const altos = divergentes(crudos.altoOscuroManual, crudos.altoOscuroMedia);
  if (altos.length) problemas.push(`los bloques oscuros del alto contraste (@media y [data-theme="dark"]) divergen en ${altos.join(', ')}`);
  const heredados = Object.keys(crudos.altoClaro).filter((k) => !(k in crudos.altoOscuroManual));
  if (heredados.length) problemas.push(`el alto contraste oscuro no redefine ${heredados.join(', ')}: en modo oscuro heredaría el valor del alto contraste claro`);
  if (temas.desconocidos.length) problemas.push(`reglas de color con un selector no reconocido: ${temas.desconocidos.join(' · ')}`);
  return problemas;
}

/** Pares [texto, fondo] auditados en los dos temas por defecto (≥ 4,5:1) y en el alto contraste (≥ 7:1). */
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

/** Pares de texto que el alto contraste exige además de `pares()`, también a ≥ 7:1. */
export function paresTextoAlto() {
  const lista = [];
  for (const t of ['--qx-text', '--qx-text-body']) for (const f of SUPERFICIES) lista.push([t, f]);
  lista.push(['--qx-text-muted', '--qx-bg-sunken'], ['--qx-text-link', '--qx-bg-sunken']);
  // Cuerpo de qx-aviso sobre el fondo del estado; texto invertido del botón sólido en modo oscuro.
  for (const e of ESTADOS) lista.push(['--qx-text-body', `--qx-${e}-bg`]);
  lista.push(['--qx-text-invert', '--qx-text']);
  return lista;
}

/** Pares de componentes (WCAG 1.4.11) que el alto contraste exige a ≥ 3:1: bordes y rellenos de estado. */
export function paresComponentesAlto() {
  const lista = [];
  for (const b of ['--qx-border', '--qx-border-soft']) for (const f of SUPERFICIES) lista.push([b, f]);
  for (const e of ESTADOS) for (const f of [...SUPERFICIES, `--qx-${e}-bg`]) lista.push([`--qx-${e}-fill`, f]);
  return lista;
}

/** Mide `lista` en un tema; cada fila lleva su `minimo` y `ok`. */
export function auditar(tokens, { minimo = MINIMO_AA, lista = pares(), tipo = 'texto' } = {}) {
  return lista.map(([texto, fondo]) => {
    if (!tokens[texto] || !tokens[fondo]) throw new Error(`token ausente: ${tokens[texto] ? fondo : texto}`);
    const ratio = contraste(tokens[texto], tokens[fondo]);
    return { tipo, texto, fondo, colorTexto: tokens[texto], colorFondo: tokens[fondo], ratio, minimo, ok: ratio >= minimo };
  });
}

/** Color opaco de un anillo `0 0 0 3px <#hex | var(--qx-…)>` resuelto con `tokens`; `null` si no tiene esa forma. */
export function colorAnillo(valor, tokens) {
  const m = /^0 0 0 3px (?:(#[0-9a-f]{6})|var\((--qx-[a-z0-9-]+)\))$/i.exec((valor ?? '').trim().replace(/\s+/g, ' '));
  if (!m) return null;
  return m[1] ? m[1].toUpperCase() : (tokens[m[2]] ?? null);
}

/** El anillo de foco (por defecto y en alto contraste): 3 px opacos y ≥ 3:1 sobre las tres superficies. */
export function auditarAnillo(tokens, valor) {
  const color = colorAnillo(valor, tokens);
  return SUPERFICIES.map((fondo) => {
    const ratio = color ? contraste(color, tokens[fondo]) : 0;
    return { tipo: 'anillo', texto: '--qx-focus-ring', fondo, colorTexto: color ?? '—', colorFondo: tokens[fondo], ratio, minimo: MINIMO_COMPONENTE, ok: ratio >= MINIMO_COMPONENTE, valor };
  });
}

/** Todas las filas del alto contraste de un tema: texto ≥ 7:1, componentes y anillo ≥ 3:1. */
export function auditarAlto(tokens, anillo) {
  return [
    ...auditar(tokens, { minimo: MINIMO_AAA, lista: [...pares(), ...paresTextoAlto()] }),
    ...auditar(tokens, { minimo: MINIMO_COMPONENTE, lista: paresComponentesAlto(), tipo: 'componente' }),
    ...auditarAnillo(tokens, anillo),
  ];
}

// ── Mapa territorial (diseno-marca §3.4) ──────────────────────────────────────────────────

/** Piso de la clase más cercana al fondo en cada rampa del mapa (rampa ordinal de la skill dataviz). */
export const MINIMO_RAMPA_MAPA = 2;

/** Rampas del mapa, de la clase más cercana al fondo a la más lejana (en oscuro el ancla se invierte). */
export const RAMPAS_MAPA = Object.freeze({
  secuencial: ['--qx-mapa-sec-1', '--qx-mapa-sec-2', '--qx-mapa-sec-3', '--qx-mapa-sec-4', '--qx-mapa-sec-5', '--qx-mapa-sec-6'],
  baja: ['--qx-mapa-div-neg-1', '--qx-mapa-div-neg-2', '--qx-mapa-div-neg-3'],
  sube: ['--qx-mapa-div-pos-1', '--qx-mapa-div-pos-2', '--qx-mapa-div-pos-3'],
});

/** Todo relleno que puede tener un territorio: las tres rampas, el cero divergente, «Sin reportes», lo oculto y el sin dato. */
export const RELLENOS_MAPA = Object.freeze([
  ...RAMPAS_MAPA.secuencial,
  ...RAMPAS_MAPA.baja,
  '--qx-mapa-div-cero',
  ...RAMPAS_MAPA.sube,
  '--qx-mapa-suprimido',
  '--qx-mapa-sin-datos',
  '--qx-mapa-cero',
]);

const NUCLEO = '--qx-mapa-borde-seleccion';
const HALO = '--qx-mapa-resalte';

/**
 * Mapa territorial en un tema (WCAG 1.4.11, componentes ≥ 3:1):
 *   - el anillo de selección es doble: núcleo (`--qx-mapa-borde-seleccion`) y halo (`--qx-mapa-resalte`) ≥ 3:1 entre sí,
 *     el núcleo ≥ 3:1 sobre `--qx-bg` y cada relleno ≥ 3:1 frente al mejor de los dos (ninguna rampa legible cabe entera a
 *     3:1 de un solo color);
 *   - la trama de lo oculto ≥ 3:1 sobre su relleno (lo oculto se distingue por trama, no solo por color);
 *   - la clase de cada rampa más cercana al fondo ≥ 2:1 sobre `--qx-bg`.
 * Filas con la forma de `auditar()`; en la de «mejor de los dos» `texto` es el tono que gana.
 */
export function auditarMapa(tokens) {
  const fila = (tipo, texto, fondo, minimo) => {
    if (!tokens[texto] || !tokens[fondo]) throw new Error(`token ausente: ${tokens[texto] ? fondo : texto}`);
    const ratio = contraste(tokens[texto], tokens[fondo]);
    return { tipo, texto, fondo, colorTexto: tokens[texto], colorFondo: tokens[fondo], ratio, minimo, ok: ratio >= minimo };
  };
  const filas = [fila('mapa', NUCLEO, HALO, MINIMO_COMPONENTE), fila('mapa', NUCLEO, '--qx-bg', MINIMO_COMPONENTE)];
  for (const relleno of RELLENOS_MAPA) {
    const [mejor] = [fila('mapa', NUCLEO, relleno, MINIMO_COMPONENTE), fila('mapa', HALO, relleno, MINIMO_COMPONENTE)].sort((a, b) => b.ratio - a.ratio);
    filas.push(mejor);
  }
  filas.push(fila('mapa', '--qx-mapa-suprimido-trama', '--qx-mapa-suprimido', MINIMO_COMPONENTE));
  for (const rampa of Object.values(RAMPAS_MAPA)) filas.push(fila('rampa', rampa[0], '--qx-bg', MINIMO_RAMPA_MAPA));
  return filas;
}

/**
 * Cada rampa del mapa se lee como rampa: la luminancia sube o baja en un solo sentido, y en el mismo sentido en que
 * se aleja del fondo (la clase 1 es la más cercana). Devuelve los problemas; vacío = en orden.
 */
export function problemasRampasMapa(tokens) {
  const problemas = [];
  const lum = (token) => luminancia(tokens[token]);
  for (const [nombre, rampa] of Object.entries(RAMPAS_MAPA)) {
    const faltan = rampa.filter((t) => !tokens[t]);
    if (faltan.length) {
      problemas.push(`la rampa ${nombre} del mapa no declara ${faltan.join(', ')}`);
      continue;
    }
    const fondo = lum('--qx-bg');
    const distancias = rampa.map((t) => Math.abs(lum(t) - fondo));
    if (!distancias.every((d, i) => i === 0 || d > distancias[i - 1])) problemas.push(`la rampa ${nombre} del mapa no se aleja del fondo clase a clase`);
  }
  return problemas;
}

// ── Gráficas (diseno-marca §3.5) ─────────────────────────────────────────────────────────

/** Paleta categórica de las gráficas, en su orden fijo (azul, naranja, turquesa, morado, verde). */
export const SERIES_GRAFICAS = Object.freeze(['--qx-grafica-1', '--qx-grafica-2', '--qx-grafica-3', '--qx-grafica-4', '--qx-grafica-5']);

/** Superficies sobre las que se dibuja una gráfica: la página y la tarjeta (nunca la zona embebida). */
export const SUPERFICIES_GRAFICAS = Object.freeze(['--qx-bg', '--qx-bg-subtle']);

/** Cada serie ≥ 3:1 (WCAG 1.4.11, marcas de datos) sobre las superficies de las gráficas. Filas con la forma de `auditar()`. */
export function auditarGraficas(tokens) {
  const lista = SERIES_GRAFICAS.flatMap((serie) => SUPERFICIES_GRAFICAS.map((fondo) => [serie, fondo]));
  return auditar(tokens, { minimo: MINIMO_COMPONENTE, lista, tipo: 'grafica' });
}

/** Problemas de la paleta en un tema: series sin declarar o repetidas (el color identifica a la serie). Vacío = en orden. */
export function problemasGraficas(tokens) {
  const faltan = SERIES_GRAFICAS.filter((t) => !tokens[t]);
  if (faltan.length) return [`la paleta de gráficas no declara ${faltan.join(', ')}`];
  const colores = SERIES_GRAFICAS.map((t) => tokens[t]);
  const repetidos = SERIES_GRAFICAS.filter((_, i) => colores.indexOf(colores[i]) !== i);
  return repetidos.length ? [`la paleta de gráficas repite color en ${repetidos.join(', ')}`] : [];
}

/** `7.2345` → `7,23:1`; `4.5` → `4,5:1` (mínimos con sus decimales exactos). */
const razon = (n, exacta = false) => `${exacta ? String(n) : n.toFixed(2)}`.replace('.', ',') + ':1';

/** Texto de la columna «resultado»: `ok` o la causa del fallo, legible sin mirar las demás columnas. */
export function resultado(f) {
  if (f.ok) return 'ok';
  if (f.tipo === 'anillo' && f.colorTexto === '—') return `FALLA: el anillo debe ser «0 0 0 3px» con un color opaco (#hex o var(--qx-…)); hay «${f.valor ?? 'nada'}»`;
  return `FALLA: ${f.texto} sobre ${f.fondo} da ${razon(f.ratio)}, menos de ${razon(f.minimo, true)}`;
}

function imprimir(titulo, filas) {
  console.log(`\n${titulo}`);
  console.log(`${'tipo'.padEnd(10)} ${'token'.padEnd(18)} ${'sobre'.padEnd(18)} ${'hex'.padEnd(9)} ${'hex fondo'.padEnd(9)} ${'ratio'.padStart(8)} ${'mínimo'.padStart(6)}  resultado`);
  for (const f of filas) {
    console.log(
      `${f.tipo.padEnd(10)} ${f.texto.padEnd(18)} ${f.fondo.padEnd(18)} ${f.colorTexto.padEnd(9)} ${f.colorFondo.padEnd(9)} ${razon(f.ratio).padStart(8)} ${razon(f.minimo, true).padStart(6)}  ${resultado(f)}`,
    );
  }
}

function principal() {
  const ruta = resolve(dirname(fileURLToPath(import.meta.url)), '..', 'src', 'styles', 'tokens.css');
  const temas = leerTemas(readFileSync(ruta, 'utf8'));
  const problemas = problemasEstructura(temas);
  for (const p of problemas) console.error(`auditar-contraste: ${p}`);
  let fallos = problemas.length;

  const tablas = [
    ['claro · texto ≥ 4,5:1 (AA), anillo de foco ≥ 3:1', [...auditar(temas.claro), ...auditarAnillo(temas.claro, temas.anillo.claro)]],
    ['oscuro · texto ≥ 4,5:1 (AA), anillo de foco ≥ 3:1', [...auditar(temas.oscuro), ...auditarAnillo(temas.oscuro, temas.anillo.oscuro)]],
    ['alto contraste claro · texto ≥ 7:1 (AAA), componentes ≥ 3:1', auditarAlto(temas.alto.claro, temas.alto.anillo.claro)],
    ['alto contraste oscuro · texto ≥ 7:1 (AAA), componentes ≥ 3:1', auditarAlto(temas.alto.oscuro, temas.alto.anillo.oscuro)],
  ];
  const temasMapa = [
    ['claro', temas.claro],
    ['oscuro', temas.oscuro],
    ['alto contraste claro', temas.alto.claro],
    ['alto contraste oscuro', temas.alto.oscuro],
  ];
  for (const [nombre, tokens] of temasMapa) {
    tablas.push([`mapa territorial ${nombre} · anillo doble, rellenos y trama ≥ 3:1, clase cercana al fondo ≥ 2:1`, auditarMapa(tokens)]);
    for (const p of problemasRampasMapa(tokens)) {
      console.error(`auditar-contraste: ${nombre}: ${p}`);
      fallos++;
    }
  }
  for (const [nombre, tokens] of temasMapa) {
    const problemasPaleta = problemasGraficas(tokens);
    for (const p of problemasPaleta) console.error(`auditar-contraste: ${nombre}: ${p}`);
    fallos += problemasPaleta.length;
    if (!problemasPaleta.length) tablas.push([`gráficas ${nombre} · 5 series ≥ 3:1 sobre la página y la tarjeta`, auditarGraficas(tokens)]);
  }
  for (const [titulo, filas] of tablas) {
    imprimir(titulo, filas);
    fallos += filas.filter((f) => !f.ok).length;
  }

  if (fallos) {
    console.error(
      `\nauditar-contraste: ${fallos} fallo(s). Mínimos: 4,5:1 para texto y 3:1 para el anillo de foco en los temas por defecto; en alto contraste, 7:1 para texto y 3:1 para bordes, rellenos y el anillo de foco.`,
    );
    process.exit(1);
  }
  const texto = [...pares(), ...paresTextoAlto()].length * 2;
  const componentes = (paresComponentesAlto().length + SUPERFICIES.length) * 2;
  console.log(
    `\nauditar-contraste: ${pares().length * 2} pares ≥ 4,5:1 y ${SUPERFICIES.length * 2} medidas del anillo de foco ≥ 3:1 en claro y oscuro; alto contraste: ${texto} pares de texto ≥ 7:1 y ${componentes} de componentes ≥ 3:1 en claro y oscuro; mapa territorial: ${auditarMapa(temas.claro).length * temasMapa.length} medidas en los cuatro temas; gráficas: ${SERIES_GRAFICAS.length * SUPERFICIES_GRAFICAS.length * temasMapa.length} medidas ≥ 3:1 en los cuatro temas; bloques oscuros idénticos.`,
  );
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) principal();

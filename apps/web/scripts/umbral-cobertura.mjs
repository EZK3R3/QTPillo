#!/usr/bin/env node
/**
 * DA-31: umbrales de cobertura de líneas por capa que solo pueden subir. Lee el resumen `json-summary` que
 * escribe `ng test --coverage` (coverage/web/coverage-summary.json) y scripts/umbrales-cobertura.json:
 * - `global.lineas`: porcentaje de líneas de todo src/app (fila `total` del resumen);
 * - capas `agregada`: líneas cubiertas / líneas totales de los archivos que casan con sus patrones;
 * - capas `por_archivo`: cada archivo que casa debe alcanzar el umbral por sí mismo.
 * Una capa sin archivos, o un patrón que no casa con ninguno, falla (un archivo renombrado dejaría de estar
 * protegido sin avisar), salvo `"permitir_sin_archivos": true` en la capa.
 * «Solo suben»: falla si un umbral del JSON baja respecto a los pisos de DA-31 codificados aquí o respecto al
 * JSON commiteado en origin/development (o HEAD si esa referencia no existe), si una capa de la referencia pierde
 * patrones o cambia de modo. Sin dependencias.
 *
 * Uso: node scripts/umbral-cobertura.mjs [--capa <nombre|global>] [--resumen <ruta>] [--umbrales <ruta>] [--sin-referencia]
 */
import { execFileSync } from 'node:child_process';
import { existsSync, readFileSync } from 'node:fs';
import { dirname, relative, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const raiz = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const RUTA_UMBRALES_REPO = 'apps/web/scripts/umbrales-cobertura.json';

/** Pisos de DA-31: ningún JSON puede declarar menos. */
export const PISOS_DA31 = { global: 75, capas: { cola: 80, captura: 80, administracion: 80, logica_pura_nueva: 95 } };

const posix = (ruta) => ruta.replace(/\\/g, '/');

/** Glob → RegExp anclada: `**` cruza carpetas, `*` no, `{a,b}` alterna. Todo lo demás es literal. */
export function globARegex(patron) {
  let salida = '';
  for (let i = 0; i < patron.length; i++) {
    const c = patron[i];
    if (c === '*') {
      if (patron[i + 1] === '*') {
        const cruzaBarra = patron[i + 2] === '/';
        salida += cruzaBarra ? '(?:.*/)?' : '.*';
        i += cruzaBarra ? 2 : 1;
      } else {
        salida += '[^/]*';
      }
    } else if (c === '{') {
      const cierre = patron.indexOf('}', i);
      if (cierre < 0) {
        salida += '\\{';
        continue;
      }
      salida += `(?:${patron
        .slice(i + 1, cierre)
        .split(',')
        .map((alt) => alt.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'))
        .join('|')})`;
      i = cierre;
    } else {
      salida += /[.+?^${}()|[\]\\]/.test(c) ? `\\${c}` : c;
    }
  }
  return new RegExp(`^${salida}$`);
}

/** Ruta del resumen (absoluta o relativa, con cualquier separador) → relativa a apps/web en POSIX. */
export function normalizarRuta(ruta, base = raiz) {
  const limpia = posix(ruta);
  const rel = posix(relative(base, ruta));
  return rel && !rel.startsWith('..') && !/^[a-z]:/i.test(rel) ? rel : limpia.replace(/^\/+/, '');
}

/** Archivos del resumen (sin `total`) que casan con alguno de los patrones. */
export function seleccionarArchivos(resumen, patrones, base = raiz) {
  const expresiones = patrones.map(globARegex);
  return Object.entries(resumen)
    .filter(([clave]) => clave !== 'total')
    .map(([clave, datos]) => [normalizarRuta(clave, base), datos])
    .filter(([ruta]) => expresiones.some((re) => re.test(ruta)))
    .sort(([a], [b]) => a.localeCompare(b));
}

const redondear = (valor) => Math.round(valor * 100) / 100;

export function porcentaje(cubiertas, totales) {
  return totales === 0 ? null : redondear((cubiertas / totales) * 100);
}

export function evaluarCapa(nombre, capa, resumen, base = raiz) {
  const archivos = seleccionarArchivos(resumen, capa.patrones ?? [], base);
  const detalles = archivos.map(([ruta, datos]) => ({
    ruta,
    pct: porcentaje(datos.lines?.covered ?? 0, datos.lines?.total ?? 0),
  }));
  const permitirSinArchivos = capa.permitir_sin_archivos === true;
  const patronesSinArchivos = permitirSinArchivos ? [] : (capa.patrones ?? []).filter((p) => seleccionarArchivos(resumen, [p], base).length === 0);
  if (archivos.length === 0) {
    return { nombre, modo: capa.modo, umbral: capa.lineas, archivos: 0, medido: null, cumple: permitirSinArchivos, detalles, patronesSinArchivos, nota: 'sin archivos' };
  }
  const notaPatrones = patronesSinArchivos.length ? { nota: `patrones sin archivos: ${patronesSinArchivos.join(', ')}` } : {};
  if (capa.modo === 'por_archivo') {
    const conDetalle = detalles.map((d) => ({ ...d, cumple: d.pct !== null && d.pct >= capa.lineas }));
    const medidos = conDetalle.map((d) => d.pct).filter((p) => p !== null);
    return {
      nombre,
      modo: capa.modo,
      umbral: capa.lineas,
      archivos: archivos.length,
      medido: medidos.length ? Math.min(...medidos) : null,
      cumple: conDetalle.every((d) => d.cumple) && patronesSinArchivos.length === 0,
      detalles: conDetalle,
      patronesSinArchivos,
      ...notaPatrones,
    };
  }
  const cubiertas = archivos.reduce((s, [, d]) => s + (d.lines?.covered ?? 0), 0);
  const totales = archivos.reduce((s, [, d]) => s + (d.lines?.total ?? 0), 0);
  const medido = porcentaje(cubiertas, totales);
  return {
    nombre,
    modo: 'agregada',
    umbral: capa.lineas,
    archivos: archivos.length,
    medido,
    cumple: medido !== null && medido >= capa.lineas && patronesSinArchivos.length === 0,
    detalles,
    patronesSinArchivos,
    ...notaPatrones,
  };
}

export function evaluarGlobal(resumen, umbral) {
  const medido = resumen.total?.lines?.pct ?? porcentaje(resumen.total?.lines?.covered ?? 0, resumen.total?.lines?.total ?? 0);
  return { nombre: 'global', modo: 'global', umbral, archivos: Object.keys(resumen).length - 1, medido, cumple: medido !== null && medido >= umbral, detalles: [] };
}

/** Evalúa todo (o una capa con `capa`). `cumple` es el veredicto conjunto. */
export function evaluar(resumen, umbrales, { capa = null, base = raiz } = {}) {
  const resultados = [];
  if (capa === null || capa === 'global') resultados.push(evaluarGlobal(resumen, umbrales.global.lineas));
  for (const [nombre, definicion] of Object.entries(umbrales.capas ?? {})) {
    if (capa === null || capa === nombre) resultados.push(evaluarCapa(nombre, definicion, resumen, base));
  }
  if (capa !== null && resultados.length === 0) throw new Error(`Capa desconocida: ${capa}`);
  return { resultados, cumple: resultados.every((r) => r.cumple) };
}

/**
 * Errores si algún umbral baja respecto a los pisos de DA-31 o al JSON de referencia (null si no hay), o si una capa
 * de la referencia pierde patrones, cambia de modo o pasa a admitir capas sin archivos. Añadir patrones sí se permite.
 */
export function verificarSoloSube(umbrales, referencia) {
  const errores = [];
  if ((umbrales.global?.lineas ?? 0) < PISOS_DA31.global) errores.push(`global.lineas ${umbrales.global?.lineas} < piso DA-31 ${PISOS_DA31.global}`);
  for (const [nombre, piso] of Object.entries(PISOS_DA31.capas)) {
    const valor = umbrales.capas?.[nombre]?.lineas;
    if (valor === undefined) errores.push(`falta la capa ${nombre} exigida por DA-31`);
    else if (valor < piso) errores.push(`capas.${nombre}.lineas ${valor} < piso DA-31 ${piso}`);
  }
  if (referencia) {
    if ((umbrales.global?.lineas ?? 0) < (referencia.global?.lineas ?? 0)) {
      errores.push(`global.lineas ${umbrales.global?.lineas} baja respecto a la referencia ${referencia.global?.lineas}`);
    }
    for (const [nombre, capa] of Object.entries(referencia.capas ?? {})) {
      const actual = umbrales.capas?.[nombre]?.lineas;
      const definicion = umbrales.capas?.[nombre];
      if (actual === undefined) {
        errores.push(`la capa ${nombre} desaparece respecto a la referencia`);
        continue;
      }
      if (actual < capa.lineas) errores.push(`capas.${nombre}.lineas ${actual} baja respecto a la referencia ${capa.lineas}`);
      if ((capa.modo ?? 'agregada') !== (definicion.modo ?? 'agregada')) {
        errores.push(`capas.${nombre}.modo ${definicion.modo} cambia respecto a la referencia ${capa.modo}`);
      }
      const perdidos = (capa.patrones ?? []).filter((p) => !(definicion.patrones ?? []).includes(p));
      if (perdidos.length) errores.push(`capas.${nombre} pierde patrones respecto a la referencia: ${perdidos.join(', ')}`);
      if (definicion.permitir_sin_archivos === true && capa.permitir_sin_archivos !== true) {
        errores.push(`capas.${nombre}.permitir_sin_archivos se activa respecto a la referencia`);
      }
    }
  }
  return errores;
}

/** JSON de umbrales en origin/development o, si no existe allí, en HEAD; null si no está en ninguno. */
export function leerReferencia(rutaRepo = RUTA_UMBRALES_REPO, cwd = raiz) {
  for (const ref of ['origin/development', 'HEAD']) {
    try {
      const texto = execFileSync('git', ['show', `${ref}:${rutaRepo}`], { cwd, stdio: ['ignore', 'pipe', 'ignore'], encoding: 'utf8' });
      return { ref, umbrales: JSON.parse(texto) };
    } catch {
      /* la referencia o el archivo no existen: se prueba la siguiente */
    }
  }
  return null;
}

function leerArgumento(argumentos, nombre) {
  const indice = argumentos.indexOf(nombre);
  return indice >= 0 ? argumentos[indice + 1] : undefined;
}

const formato = (valor) => (valor === null ? '—' : `${valor.toFixed(2).replace('.', ',')} %`);

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const argumentos = process.argv.slice(2);
  const rutaResumen = resolve(raiz, leerArgumento(argumentos, '--resumen') ?? 'coverage/web/coverage-summary.json');
  const rutaUmbrales = resolve(raiz, leerArgumento(argumentos, '--umbrales') ?? 'scripts/umbrales-cobertura.json');
  const capa = leerArgumento(argumentos, '--capa') ?? null;

  const umbrales = JSON.parse(readFileSync(rutaUmbrales, 'utf8'));
  const referencia = argumentos.includes('--sin-referencia') ? null : leerReferencia();
  const bajadas = verificarSoloSube(umbrales, referencia?.umbrales ?? null);
  if (bajadas.length) {
    for (const b of bajadas) console.error(`umbral-cobertura: ${b}`);
    console.error('umbral-cobertura: los umbrales solo pueden subir (DA-31).');
    process.exit(1);
  }
  console.log(`umbral-cobertura: umbrales válidos frente a los pisos de DA-31${referencia ? ` y a ${referencia.ref}` : ' (sin JSON de referencia en git)'}.`);

  if (!existsSync(rutaResumen)) {
    console.error(`umbral-cobertura: no encuentro ${posix(relative(raiz, rutaResumen))}; ejecuta antes ng test --coverage (reporter json-summary)`);
    process.exit(1);
  }
  const resumen = JSON.parse(readFileSync(rutaResumen, 'utf8'));
  const { resultados, cumple } = evaluar(resumen, umbrales, { capa });
  for (const r of resultados) {
    const estado = r.cumple ? 'OK  ' : 'FALLA';
    const nota = r.nota ? ` (${r.nota})` : ` (${r.archivos} archivos)`;
    console.log(`umbral-cobertura: ${estado} ${r.nombre.padEnd(20)} ${r.modo.padEnd(11)} medido ${formato(r.medido).padStart(9)}  umbral ${r.umbral} %${nota}`);
    if (r.modo === 'por_archivo') {
      for (const d of r.detalles) console.log(`    ${d.cumple ? 'ok   ' : 'falta'} ${formato(d.pct).padStart(9)}  ${d.ruta}`);
    }
    for (const p of r.patronesSinArchivos ?? []) console.log(`    falta  patrón sin archivos: ${p}`);
    if (!r.cumple && r.modo === 'agregada') {
      for (const d of [...r.detalles].sort((a, b) => (a.pct ?? 0) - (b.pct ?? 0)).slice(0, 10)) console.log(`    ${formato(d.pct).padStart(9)}  ${d.ruta}`);
    }
  }
  process.exit(cumple ? 0 : 1);
}

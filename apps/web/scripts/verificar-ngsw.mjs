#!/usr/bin/env node
/**
 * DA-32: el service worker solo cachea catálogos públicos. Lee el manifiesto que `ng build` escribe en
 * dist/web/browser/ngsw.json y aplica una LISTA BLANCA; termina con exit 1 si:
 *   - existe cualquier `dataGroup` distinto de `catalogos-publicos` (o ese grupo falta o está repetido);
 *   - el grupo no usa `freshness`, `timeoutMs` 4000, `maxAge` 7 d y `maxSize` 40;
 *   - el grupo no tiene exactamente 8 patrones, uno por tabla del catálogo (cada patrón cubre una sola tabla y
 *     entre todos cubren las 8);
 *   - algún patrón casa con una URL fuera de `https://<ref>.supabase.co/rest/v1/<una de las 8 tablas>`: las sondas
 *     fijas (otra tabla, RPC, vistas, GraphQL, Storage, Functions, Auth, Realtime, otro host, `http://`, la API de
 *     custodia) y cada tabla o vista declarada en `supabase/migrations` que no sea del catálogo;
 *   - algún `assetGroup` declara patrones de URL (`resources.urls`): los recursos de la app son archivos propios;
 *   - un `assetGroup` con `installMode: prefetch` incluye el detector (`/modelos/**`, `/mediapipe/**`): ~30 MB que
 *     solo necesita quien abre la captura se descargan bajo demanda (grupo `detector`, lazy).
 * Los patrones se evalúan como los aplica el worker: la RegExp que compila el Generator de
 * `@angular/service-worker` (sin anclar), así el gate mide lo que el navegador va a usar y no el JSON fuente.
 * Sin dependencias.
 *
 * Uso: node scripts/verificar-ngsw.mjs [--manifiesto <ruta a ngsw.json>] [--migraciones <carpeta>]
 */
import { existsSync, readFileSync, readdirSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const raiz = resolve(dirname(fileURLToPath(import.meta.url)), '..');

export const NOMBRE_GRUPO = 'catalogos-publicos';
export const TABLAS_CATALOGO = [
  'infracciones',
  'infraccion_literales',
  'parametros_anuales',
  'valores_comparendo',
  'ciudades',
  'reglas_pico_placa',
  'dias_no_habiles',
  'avisos_legales',
];
export const CACHE_ESPERADA = { strategy: 'freshness', timeoutMs: 4_000, maxAge: 7 * 24 * 60 * 60 * 1000, maxSize: 40 };

/** Archivos del detector de vehículos: nunca en un grupo `prefetch` (se instalan al usarlos). */
export const PREFIJOS_BAJO_DEMANDA = ['/modelos/', '/mediapipe/'];

const REF = 'abcdefghijklmnop';
const HOST = `https://${REF}.supabase.co`;

/** URL de una tabla del catálogo tal como la pide supabase-js. */
export const urlCatalogo = (tabla) => `${HOST}/rest/v1/${tabla}?select=*&order=codigo.asc`;

/** URL de PostgREST de cualquier relación (tabla o vista) con la forma que usa supabase-js. */
export const urlRelacion = (nombre) => `${HOST}/rest/v1/${nombre}?select=*`;

/**
 * Sondas fuera de la lista blanca: ningún patrón de `catalogos-publicos` puede casar con ellas. Cubren otras
 * relaciones de PostgREST (incluidas las de datos personales, custodia y antifraude), RPC, vistas, la raíz de
 * PostgREST, GraphQL, Storage (objetos, firmadas y render), Functions, Auth, Realtime, otro host con la misma ruta,
 * el esquema `http://` y la API de custodia.
 */
export const SONDAS_FUERA_DE_CATALOGO = [
  urlRelacion('zz_no_catalogo'),
  urlRelacion('reportes'),
  urlRelacion('evidencias'),
  urlRelacion('analisis'),
  urlRelacion('custodia_eventos'),
  urlRelacion('decisiones'),
  urlRelacion('perfiles'),
  urlRelacion('detecciones'),
  urlRelacion('auditoria_log'),
  urlRelacion('clientes_integracion'),
  urlRelacion('configuraciones'),
  urlRelacion('evaluaciones_corridas'),
  urlRelacion('sellos_tiempo'),
  urlRelacion('clasificaciones'),
  urlRelacion('scores'),
  `${HOST}/rest/v1/`,
  `${HOST}/rest/v1/rpc/crear_reporte`,
  `${HOST}/rest/v1/rpc/verificar_expediente?p_numero=eq.x`,
  `${HOST}/rest/v1/rpc/limites_captura`,
  `${HOST}/rest/v1/v_mis_reportes?select=*`,
  `${HOST}/rest/v1/v_bandeja_validacion?select=*`,
  `${HOST}/graphql/v1`,
  `${HOST}/auth/v1/token?grant_type=refresh_token`,
  `${HOST}/auth/v1/user`,
  `${HOST}/storage/v1/object/evidencias-originales/uid/reporte/evidencia.jpg`,
  `${HOST}/storage/v1/object/sign/evidencias-derivadas/x.jpg`,
  `${HOST}/storage/v1/render/image/public/evidencias-derivadas/x.jpg`,
  `${HOST}/functions/v1/zz`,
  `${HOST}/realtime/v1/websocket?apikey=x`,
  `http://${REF}.supabase.co/rest/v1/infracciones?select=*`,
  'https://otro-host.example/rest/v1/infracciones?select=*',
  'https://api.qtpillo.co/v1/reportes',
  'https://api.qtpillo.example/v1/evidencias/x/original',
  'http://localhost:8000/v1/reportes',
];

/** Palabras de SQL que el patrón podría capturar en un texto que no declara una relación (p. ej. en comentarios). */
const PALABRAS_SQL = new Set(['if', 'as', 'on', 'or', 'not', 'exists']);

/**
 * Tablas y vistas declaradas en el SQL de las migraciones (`create table`, `create [or replace] [materialized] view`),
 * sin esquema y en minúsculas. Sirven de sondas: una relación real que comparta prefijo con una tabla del catálogo
 * haría que su patrón la cacheara.
 */
export function relacionesDeSql(sql) {
  const nombres = new Set();
  const patron = /\bcreate\s+(?:or\s+replace\s+)?(?:(?:unlogged|materialized)\s+)?(?:table|view)\s+(?:if\s+not\s+exists\s+)?(?:"?[a-z_][a-z0-9_]*"?\.)?"?([a-z_][a-z0-9_]*)"?/gi;
  for (const m of sql.matchAll(patron)) {
    const nombre = m[1].toLowerCase();
    if (!PALABRAS_SQL.has(nombre)) nombres.add(nombre);
  }
  return [...nombres].sort();
}

/** Relaciones de todas las migraciones de `carpeta` (vacío si no existe). */
export function relacionesDeMigraciones(carpeta) {
  if (!existsSync(carpeta)) return [];
  const nombres = new Set();
  for (const archivo of readdirSync(carpeta).filter((a) => a.endsWith('.sql')).sort()) {
    for (const nombre of relacionesDeSql(readFileSync(join(carpeta, archivo), 'utf8'))) nombres.add(nombre);
  }
  return [...nombres].sort();
}

function compilar(patron) {
  try {
    return new RegExp(patron);
  } catch {
    return null;
  }
}

/**
 * Evalúa el manifiesto con la lista blanca. `relaciones` son tablas y vistas reales del esquema (de las migraciones);
 * las que no son del catálogo se añaden a las sondas. Devuelve `{ errores, grupo }`; `errores` vacío = cumple DA-32.
 */
export function verificarManifiesto(manifiesto, { relaciones = [] } = {}) {
  const errores = [];
  const grupos = Array.isArray(manifiesto?.dataGroups) ? manifiesto.dataGroups : [];

  for (const g of grupos) {
    if (g?.name !== NOMBRE_GRUPO) errores.push(`dataGroup no permitido ${JSON.stringify(g?.name)}: solo se admite ${NOMBRE_GRUPO} (DA-32)`);
  }
  const propios = grupos.filter((g) => g?.name === NOMBRE_GRUPO);
  if (propios.length > 1) errores.push(`${NOMBRE_GRUPO} aparece ${propios.length} veces; se admite uno`);
  const grupo = propios[0] ?? null;

  const sondas = [...SONDAS_FUERA_DE_CATALOGO, ...relaciones.filter((r) => !TABLAS_CATALOGO.includes(r)).map(urlRelacion)];

  if (!grupo) {
    errores.push(`falta el dataGroup ${NOMBRE_GRUPO}`);
  } else {
    for (const [clave, esperado] of Object.entries(CACHE_ESPERADA)) {
      if (grupo[clave] !== esperado) errores.push(`${NOMBRE_GRUPO}.${clave} = ${JSON.stringify(grupo[clave])}; se esperaba ${JSON.stringify(esperado)}`);
    }
    const patrones = (Array.isArray(grupo.patterns) ? grupo.patterns : []).map((p) => ({ fuente: p, regex: compilar(p) }));
    if (patrones.length !== TABLAS_CATALOGO.length) {
      errores.push(`${NOMBRE_GRUPO}: ${patrones.length} patrones; se esperaban exactamente ${TABLAS_CATALOGO.length} (una URL por tabla)`);
    }
    const cubiertas = new Set();
    for (const { fuente, regex } of patrones) {
      if (!regex) {
        errores.push(`${NOMBRE_GRUPO}: patrón ilegible ${fuente}`);
        continue;
      }
      const tablas = TABLAS_CATALOGO.filter((t) => regex.test(urlCatalogo(t)));
      if (tablas.length !== 1) {
        errores.push(`${NOMBRE_GRUPO}: el patrón ${fuente} cubre ${tablas.length ? tablas.join(', ') : 'ninguna tabla del catálogo'}; debe cubrir exactamente una`);
      }
      for (const t of tablas) cubiertas.add(t);
      for (const url of sondas) {
        if (regex.test(url)) errores.push(`${NOMBRE_GRUPO}: el patrón ${fuente} cachearía ${url}, fuera de la lista blanca`);
      }
    }
    for (const tabla of TABLAS_CATALOGO) {
      if (!cubiertas.has(tabla)) errores.push(`${NOMBRE_GRUPO}: ninguna URL cubre la tabla ${tabla} (${urlCatalogo(tabla)})`);
    }
  }

  for (const a of Array.isArray(manifiesto?.assetGroups) ? manifiesto.assetGroups : []) {
    const patrones = Array.isArray(a?.patterns) ? a.patterns : [];
    if (patrones.length) errores.push(`assetGroup ${JSON.stringify(a?.name)} declara patrones de URL (${patrones.join(', ')}); los recursos de la app son archivos propios`);
    const pesados = a?.installMode === 'prefetch' ? (Array.isArray(a?.urls) ? a.urls : []).filter((u) => PREFIJOS_BAJO_DEMANDA.some((p) => u.startsWith(p))) : [];
    if (pesados.length) errores.push(`assetGroup ${JSON.stringify(a?.name)} precarga el detector (${pesados.slice(0, 3).join(', ')}…); va en un grupo lazy`);
  }
  return { errores, grupo };
}

function leerArgumento(argumentos, nombre) {
  const indice = argumentos.indexOf(nombre);
  return indice >= 0 && argumentos[indice + 1] ? resolve(raiz, argumentos[indice + 1]) : null;
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const argumentos = process.argv.slice(2);
  const rutaManifiesto = leerArgumento(argumentos, '--manifiesto') ?? resolve(raiz, 'dist/web/browser/ngsw.json');
  const carpetaMigraciones = leerArgumento(argumentos, '--migraciones') ?? resolve(raiz, '..', '..', 'supabase', 'migrations');
  if (!existsSync(rutaManifiesto)) {
    console.error('verificar-ngsw: no encuentro dist/web/browser/ngsw.json; ejecuta antes ng build --configuration=production');
    process.exit(1);
  }
  const relaciones = relacionesDeMigraciones(carpetaMigraciones);
  if (!relaciones.length) {
    console.error(`verificar-ngsw: no encuentro tablas ni vistas en ${carpetaMigraciones}; indica la carpeta con --migraciones`);
    process.exit(1);
  }
  const manifiesto = JSON.parse(readFileSync(rutaManifiesto, 'utf8'));
  const { errores, grupo } = verificarManifiesto(manifiesto, { relaciones });
  if (errores.length) {
    for (const e of errores) console.error(`verificar-ngsw: ${e}`);
    console.error('verificar-ngsw: el service worker solo puede cachear los 8 catálogos públicos con freshness (DA-32).');
    process.exit(1);
  }
  console.log(
    `verificar-ngsw: solo ${NOMBRE_GRUPO}, ${grupo.patterns.length} patrones (${grupo.strategy}, ${grupo.timeoutMs} ms, ${grupo.maxAge / 86_400_000} d, ` +
      `${grupo.maxSize} entradas), uno por tabla; ninguno casa con ${SONDAS_FUERA_DE_CATALOGO.length} sondas ni con las ${relaciones.filter((r) => !TABLAS_CATALOGO.includes(r)).length} relaciones del esquema fuera del catálogo.`,
  );
}

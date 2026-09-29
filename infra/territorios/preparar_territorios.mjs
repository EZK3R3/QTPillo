#!/usr/bin/env node
// =============================================================================
// QTPillo · territorios del Valle de Aburrá → migración de datos 112
// =============================================================================
// Uso, desde la raíz del repo (Node >= 20.19):
//   node infra/territorios/preparar_territorios.mjs                       # escribe la migración
//   node infra/territorios/preparar_territorios.mjs --verificar           # la regenera y la compara
//   node infra/territorios/preparar_territorios.mjs --actualizar-fuentes  # vuelve a descargar
//
// Sin opciones: usa los crudos de crudos/ (descarga los que falten), exige que su SHA-256
// sea el de fuentes.json y escribe supabase/migrations/<112>. --verificar hace lo mismo
// pero, en vez de escribir, compara byte a byte con la migración existente y termina con
// código 1 si difiere. --actualizar-fuentes descarga de nuevo las tres fuentes, registra
// en fuentes.json su huella y la fecha de consulta (America/Bogota) y regenera la
// migración: es el único camino para aceptar una versión nueva de los datos oficiales.
//
// mapshaper se instala fijado en node_modules/.cache/qtpillo-territorios/ (ignorado por git),
// fuera del lockfile del monorepo. --consulta-validez escribe en la salida estándar un SELECT
// de solo lectura que comprueba con el PostGIS de un proyecto la validez de las geometrías
// antes de aplicarle la migración. Procesamiento, licencias y límites: README.md.
// =============================================================================
import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { dirname, join, relative } from 'node:path';
import { fileURLToPath } from 'node:url';

const DIR = dirname(fileURLToPath(import.meta.url));
const RAIZ = join(DIR, '..', '..');
const CRUDOS = join(DIR, 'crudos');
const HERRAMIENTAS = join(RAIZ, 'node_modules', '.cache', 'qtpillo-territorios');
const FUENTES = join(DIR, 'fuentes.json');
const MIGRACION = join(RAIZ, 'supabase', 'migrations', '20261003001100_112_datos_territorios_valle_aburra.sql');
const MAPSHAPER_VERSION = '0.6.121';
const LAEA = '+proj=laea +lat_0=6.25 +lon_0=-75.58 +ellps=GRS80 +units=m';
const CIUDAD = '05001';
const TAMANO_MAXIMO = Math.round(1.2 * 1024 * 1024);
const ID = /^M[0-9]{5}(-C[0-9A-Z]{2,4}(-B[0-9A-Z]{1,8})?)?$/;

// Nombres propios de los municipios; el DANE los publica en mayúsculas.
const MUNICIPIOS = {
  '05001': 'Medellín',
  '05079': 'Barbosa',
  '05088': 'Bello',
  '05129': 'Caldas',
  '05212': 'Copacabana',
  '05266': 'Envigado',
  '05308': 'Girardota',
  '05360': 'Itagüí',
  '05380': 'La Estrella',
  '05631': 'Sabaneta',
};
const CONTEOS = { nivel1: 10, nivel2: 23, nivel3: 332 };
const CONTEOS_TIPO_NIVEL3 = { barrio: 249, vereda: 53, area_institucional: 20, area_especial: 10 };
const TIPO_BARRIO = { BARRIO: 'barrio', VEREDA: 'vereda', VEREDA2: 'vereda', A_INST: 'area_institucional', '': 'area_especial' };

class ErrorDatos extends Error {}
const falla = (mensaje) => {
  throw new ErrorDatos(mensaje);
};
const sha256 = (buffer) => createHash('sha256').update(buffer).digest('hex');
const texto = (valor) => (typeof valor === 'string' ? valor : Buffer.from(valor).toString('utf8'));
const limpiar = (nombre) => String(nombre ?? '').normalize('NFC').replace(/\s+/g, ' ').trim();
const sqlTexto = (valor) => `'${String(valor).replace(/'/g, "''")}'`;

function hoyBogota() {
  return new Intl.DateTimeFormat('en-CA', { timeZone: 'America/Bogota' }).format(new Date());
}

function leerFuentes() {
  const fuentes = JSON.parse(readFileSync(FUENTES, 'utf8'));
  const codigos = fuentes.fuentes.map((f) => f.codigo);
  for (const esperado of ['dane_mgn2024_municipios', 'geomedellin_barrios_veredas', 'geomedellin_comunas_corregimientos']) {
    if (!codigos.includes(esperado)) falla(`fuentes.json no declara la fuente ${esperado}`);
  }
  return fuentes;
}

async function descargar(fuente) {
  const respuesta = await fetch(fuente.url, { headers: { 'user-agent': 'qtpillo-territorios' } });
  if (!respuesta.ok) falla(`${fuente.codigo}: HTTP ${respuesta.status} al descargar ${fuente.url}`);
  const cuerpo = Buffer.from(await respuesta.arrayBuffer());
  mkdirSync(CRUDOS, { recursive: true });
  writeFileSync(join(CRUDOS, fuente.archivo), cuerpo);
  return cuerpo;
}

async function obtenerCrudos(fuentes, actualizar) {
  const crudos = {};
  for (const fuente of fuentes.fuentes) {
    const ruta = join(CRUDOS, fuente.archivo);
    const cuerpo = actualizar || !existsSync(ruta) ? await descargar(fuente) : readFileSync(ruta);
    const huella = sha256(cuerpo);
    if (actualizar) {
      fuente.sha256 = huella;
      fuente.consultado_en = hoyBogota();
    } else if (huella !== fuente.sha256) {
      falla(
        `${fuente.codigo}: el SHA-256 de ${relative(RAIZ, ruta)} (${huella}) no es el de fuentes.json ` +
          `(${fuente.sha256}). Si la fuente oficial cambió, usa --actualizar-fuentes y revisa el diff.`,
      );
    }
    crudos[fuente.codigo] = cuerpo.toString('utf8');
  }
  if (actualizar) writeFileSync(FUENTES, `${JSON.stringify(fuentes, null, 2)}\n`);
  return crudos;
}

function cargarMapshaper() {
  const require = createRequire(join(HERRAMIENTAS, 'package.json'));
  const instalada = () => {
    try {
      return JSON.parse(readFileSync(join(HERRAMIENTAS, 'node_modules', 'mapshaper', 'package.json'), 'utf8')).version;
    } catch {
      return null;
    }
  };
  if (instalada() !== MAPSHAPER_VERSION) {
    mkdirSync(HERRAMIENTAS, { recursive: true });
    const npm = process.platform === 'win32' ? 'npm.cmd' : 'npm';
    // Argumentos fijos: shell solo porque Windows no ejecuta .cmd sin ella.
    execFileSync(
      npm,
      ['install', '--prefix', HERRAMIENTAS, '--no-save', '--no-package-lock', '--no-audit', '--no-fund',
        `mapshaper@${MAPSHAPER_VERSION}`],
      { stdio: 'inherit', shell: process.platform === 'win32' },
    );
    if (instalada() !== MAPSHAPER_VERSION) falla(`no se pudo instalar mapshaper@${MAPSHAPER_VERSION}`);
  }
  return require('mapshaper');
}

async function aplicar(mapshaper, comandos, entradas) {
  const salida = await mapshaper.applyCommands(comandos, entradas);
  const resultado = {};
  for (const [nombre, contenido] of Object.entries(salida)) resultado[nombre] = JSON.parse(texto(contenido));
  return resultado;
}

function multipoligono(geometria, id) {
  if (!geometria) falla(`${id}: sin geometría`);
  const poligonos = geometria.type === 'Polygon' ? [geometria.coordinates]
    : geometria.type === 'MultiPolygon' ? geometria.coordinates
      : falla(`${id}: geometría ${geometria.type}, se esperaba un polígono`);
  if (poligonos.length === 0) falla(`${id}: geometría vacía`);
  for (const anillos of poligonos) {
    if (anillos.length === 0) falla(`${id}: polígono sin anillos`);
    for (const anillo of anillos) if (anillo.length < 4) falla(`${id}: anillo con menos de cuatro posiciones`);
  }
  return { type: 'MultiPolygon', coordinates: poligonos };
}

// Regla par-impar sobre todos los anillos de todos los polígonos.
function contienePunto(geometria, [x, y]) {
  let dentro = false;
  for (const anillos of geometria.coordinates) {
    for (const anillo of anillos) {
      for (let i = 0, j = anillo.length - 1; i < anillo.length; j = i++) {
        const [xi, yi] = anillo[i];
        const [xj, yj] = anillo[j];
        if ((yi > y) !== (yj > y) && x < ((xj - xi) * (y - yi)) / (yj - yi) + xi) dentro = !dentro;
      }
    }
  }
  return dentro;
}

async function procesar(mapshaper, crudos) {
  const barriosCrudos = JSON.parse(crudos.geomedellin_barrios_veredas);
  const municipiosCrudos = JSON.parse(crudos.dane_mgn2024_municipios);
  const comunasOficiales = JSON.parse(crudos.geomedellin_comunas_corregimientos);
  if (barriosCrudos.features?.length !== CONTEOS.nivel3) falla(`GeoMedellín trae ${barriosCrudos.features?.length} barrios y veredas, se esperaban ${CONTEOS.nivel3}`);
  if (municipiosCrudos.features?.length !== CONTEOS.nivel1) falla(`el DANE trae ${municipiosCrudos.features?.length} municipios, se esperaban ${CONTEOS.nivel1}`);

  // 1. Geometrías: barrios limpios y simplificados a 10 m; comunas y Medellín como su
  //    disolución (bordes idénticos a los de sus barrios); vecinos del DANE a 20 m y sin la
  //    parte que se solapa con Medellín. Coordenadas con 5 decimales (~1 m).
  const capas = await aplicar(
    mapshaper,
    [
      '-i barrios.json name=barrios',
      '-clean',
      '-simplify interval=10 keep-shapes',
      '-filter-fields codigo,nombre,limitecomu,BARR_DIST',
      '-dissolve limitecomu target=barrios + name=comunas',
      '-dissolve target=barrios + name=medellin',
      '-i municipios.json name=municipios',
      `-filter "mpio_cdpmp !== '${CIUDAD}'" target=municipios`,
      '-simplify interval=20 keep-shapes target=municipios',
      '-erase medellin target=municipios',
      '-o format=geojson geojson-type=FeatureCollection precision=0.00001 target=barrios,comunas,medellin,municipios',
    ].join(' '),
    { 'barrios.json': crudos.geomedellin_barrios_veredas, 'municipios.json': crudos.dane_mgn2024_municipios },
  );

  // 2. Filas por nivel.
  const nombresComuna = new Map(
    comunasOficiales.features.map((f) => [limpiar(f.attributes.codigo), limpiar(f.attributes.nombre)]),
  );
  const nombreDane = new Map(municipiosCrudos.features.map((f) => [f.properties.mpio_cdpmp, f.properties.mpio_cnmbr]));
  const filas = [];

  for (const [codigo, nombre] of Object.entries(MUNICIPIOS)) {
    const oficial = nombreDane.get(codigo);
    if (oficial !== nombre.toLocaleUpperCase('es-CO')) falla(`el DANE nombra ${codigo} como ${oficial}, se esperaba ${nombre}`);
  }

  const medellin = capas['medellin.json'].features;
  if (medellin.length !== 1) falla(`la disolución de Medellín produjo ${medellin.length} geometrías`);
  // fuente_codigo: GeoMedellín para Medellín y sus divisiones (barrios y veredas para el
  // municipio, cuya geometría es su disolución, y para el nivel 3; la capa de comunas y
  // corregimientos, que da el nombre oficial, para el nivel 2); el MGN del DANE para los vecinos.
  filas.push({
    id: `M${CIUDAD}`, nivel: 1, tipo: 'municipio', codigo_fuente: CIUDAD, nombre: MUNICIPIOS[CIUDAD],
    padre_id: null, municipio_dane: CIUDAD, fuente_codigo: 'geomedellin_barrios_veredas', geometria: medellin[0].geometry,
  });
  for (const f of capas['municipios.json'].features) {
    const codigo = f.properties.mpio_cdpmp;
    if (!MUNICIPIOS[codigo]) falla(`municipio inesperado ${codigo}`);
    filas.push({
      id: `M${codigo}`, nivel: 1, tipo: 'municipio', codigo_fuente: codigo, nombre: MUNICIPIOS[codigo],
      padre_id: null, municipio_dane: codigo, fuente_codigo: 'dane_mgn2024_municipios', geometria: f.geometry,
    });
  }

  for (const f of capas['comunas.json'].features) {
    const codigo = limpiar(f.properties.limitecomu);
    if (!nombresComuna.has(codigo)) falla(`la comuna o corregimiento ${codigo} no está en la capa oficial de nombres`);
    const tipo = /^SN[0-9]{2}$/.test(codigo) ? 'area_especial'
      : /^[0-9]{2}$/.test(codigo) && Number(codigo) >= 50 ? 'corregimiento'
        : /^[0-9]{2}$/.test(codigo) ? 'comuna'
          : falla(`código de comuna inesperado ${codigo}`);
    filas.push({
      id: `M${CIUDAD}-C${codigo}`, nivel: 2, tipo, codigo_fuente: codigo,
      nombre: nombresComuna.get(codigo) || `Sin nombre (${codigo})`,
      padre_id: `M${CIUDAD}`, municipio_dane: CIUDAD, fuente_codigo: 'geomedellin_comunas_corregimientos', geometria: f.geometry,
    });
  }

  for (const f of capas['barrios.json'].features) {
    const { codigo, nombre, limitecomu, BARR_DIST: clase } = f.properties;
    const tipo = TIPO_BARRIO[limpiar(clase)] ?? falla(`clase de barrio inesperada «${clase}» en ${codigo}`);
    const nombreLimpio = limpiar(nombre);
    filas.push({
      id: `M${CIUDAD}-C${limpiar(limitecomu)}-B${String(codigo).replace(/[^0-9A-Za-z]/g, '').toUpperCase()}`,
      nivel: 3, tipo, codigo_fuente: limpiar(codigo),
      nombre: /^sin nombre$/i.test(nombreLimpio) ? `Sin nombre (${limpiar(codigo)})` : nombreLimpio,
      padre_id: `M${CIUDAD}-C${limpiar(limitecomu)}`, municipio_dane: CIUDAD,
      fuente_codigo: 'geomedellin_barrios_veredas', geometria: f.geometry,
    });
  }

  for (const fila of filas) fila.geometria = multipoligono(fila.geometria, fila.id);
  filas.sort((a, b) => (a.id < b.id ? -1 : a.id > b.id ? 1 : 0));

  // 3. Área en una proyección de áreas iguales centrada en el valle y punto de etiqueta
  //    interior, ambos sobre la geometría publicada.
  const coleccion = JSON.stringify({
    type: 'FeatureCollection',
    features: filas.map((fila) => ({ type: 'Feature', properties: { id: fila.id }, geometry: fila.geometria })),
  });
  const areas = await aplicar(
    mapshaper,
    `-i territorios.json -proj ${LAEA} init=wgs84 -each "area_m2=this.area" -o format=json territorios_area.json`,
    { 'territorios.json': coleccion },
  );
  const etiquetas = await aplicar(
    mapshaper,
    '-i territorios.json -points inner -o format=geojson geojson-type=FeatureCollection precision=0.000001 territorios_cp.json',
    { 'territorios.json': coleccion },
  );
  const area = new Map(areas['territorios_area.json'].map((r) => [r.id, r.area_m2]));
  const cp = new Map(etiquetas['territorios_cp.json'].features.map((f) => [f.properties.id, f.geometry?.coordinates]));
  for (const fila of filas) {
    const m2 = area.get(fila.id);
    if (!(m2 > 500)) falla(`${fila.id}: área ${m2} m²`);
    fila.area_km2 = (m2 / 1e6).toFixed(3);
    const punto = cp.get(fila.id);
    if (!punto) falla(`${fila.id}: sin punto de etiqueta`);
    fila.etiqueta_lon = punto[0].toFixed(6);
    fila.etiqueta_lat = punto[1].toFixed(6);
    if (!contienePunto(fila.geometria, [Number(fila.etiqueta_lon), Number(fila.etiqueta_lat)])) {
      falla(`${fila.id}: el punto de etiqueta queda fuera del polígono`);
    }
  }

  validar(filas);
  return filas;
}

function validar(filas) {
  const porNivel = { 1: 0, 2: 0, 3: 0 };
  const porTipo = {};
  const ids = new Set(filas.map((f) => f.id));
  if (ids.size !== filas.length) falla('hay ids de territorio repetidos');
  for (const f of filas) {
    porNivel[f.nivel] += 1;
    if (f.nivel === 3) porTipo[f.tipo] = (porTipo[f.tipo] ?? 0) + 1;
    if (!ID.test(f.id)) falla(`id inválido ${f.id}`);
    if (f.padre_id && (!ids.has(f.padre_id) || !f.id.startsWith(`${f.padre_id}-`))) falla(`${f.id} no desciende de ${f.padre_id}`);
    if (f.nombre.length < 1 || f.nombre.length > 120) falla(`${f.id}: nombre de ${f.nombre.length} caracteres`);
    if (/[�]|Ã|Â/.test(f.nombre)) falla(`${f.id}: nombre con codificación dañada «${f.nombre}»`);
    if (f.codigo_fuente.length < 1 || f.codigo_fuente.length > 20) falla(`${f.id}: código de fuente «${f.codigo_fuente}»`);
  }
  if (porNivel[1] !== CONTEOS.nivel1 || porNivel[2] !== CONTEOS.nivel2 || porNivel[3] !== CONTEOS.nivel3) {
    falla(`conteos por nivel ${JSON.stringify(porNivel)}, se esperaban 10/23/332`);
  }
  for (const [tipo, n] of Object.entries(CONTEOS_TIPO_NIVEL3)) {
    if (porTipo[tipo] !== n) falla(`nivel 3: ${porTipo[tipo] ?? 0} de tipo ${tipo}, se esperaban ${n}`);
  }
}

function sqlFila(f) {
  return [
    `  (${sqlTexto(f.id)}, ${f.nivel}, ${sqlTexto(f.tipo)}, ${sqlTexto(f.codigo_fuente)}, ${sqlTexto(f.nombre)}, `
      + `${f.padre_id ? sqlTexto(f.padre_id) : 'null'}, ${sqlTexto(f.municipio_dane)}, ${f.area_km2}, `
      + `${f.etiqueta_lon}, ${f.etiqueta_lat}, ${sqlTexto(f.fuente_codigo)},`,
    `   ${sqlTexto(JSON.stringify(f.geometria))})`,
  ].join('\n');
}

function sqlInsercionNivel(titulo, filas) {
  return [
    `-- ${titulo}`,
    'insert into public.territorios as t',
    '  (id, nivel, tipo, codigo_fuente, nombre, padre_id, ciudad_id, municipio_dane,',
    '   area_km2, etiqueta_lon, etiqueta_lat, fuente_codigo, geom)',
    'select v.id, v.nivel::smallint, v.tipo::public.tipo_territorio, v.codigo_fuente, v.nombre,',
    `       v.padre_id, '${CIUDAD}', v.municipio_dane, v.area_km2, v.etiqueta_lon, v.etiqueta_lat,`,
    '       v.fuente_codigo,',
    '       extensions.st_multi(extensions.st_collectionextract(',
    '         extensions.st_makevalid(extensions.st_geomfromgeojson(v.geojson)), 3))',
    '  from (values',
    filas.map(sqlFila).join(',\n'),
    '  ) as v (id, nivel, tipo, codigo_fuente, nombre, padre_id, municipio_dane,',
    '          area_km2, etiqueta_lon, etiqueta_lat, fuente_codigo, geojson)',
    'on conflict (id) do update',
    '   set nivel = excluded.nivel, tipo = excluded.tipo, codigo_fuente = excluded.codigo_fuente,',
    '       nombre = excluded.nombre, padre_id = excluded.padre_id, ciudad_id = excluded.ciudad_id,',
    '       municipio_dane = excluded.municipio_dane, area_km2 = excluded.area_km2,',
    '       etiqueta_lon = excluded.etiqueta_lon, etiqueta_lat = excluded.etiqueta_lat,',
    '       fuente_codigo = excluded.fuente_codigo, geom = excluded.geom',
    // La geometría se compara por su EWKB en texto: el cast no depende del search_path, a
    // diferencia del operador = de PostGIS, que vive en el esquema extensions.
    ' where (t.nivel, t.tipo, t.codigo_fuente, t.nombre, t.padre_id, t.ciudad_id, t.municipio_dane,',
    '        t.area_km2, t.etiqueta_lon, t.etiqueta_lat, t.fuente_codigo, t.geom::text)',
    '       is distinct from',
    '       (excluded.nivel, excluded.tipo, excluded.codigo_fuente, excluded.nombre, excluded.padre_id,',
    '        excluded.ciudad_id, excluded.municipio_dane, excluded.area_km2, excluded.etiqueta_lon,',
    '        excluded.etiqueta_lat, excluded.fuente_codigo, excluded.geom::text);',
  ].join('\n');
}

function generarSql(fuentes, filas) {
  const fuentesOrdenadas = [...fuentes.fuentes].sort((a, b) => (a.codigo < b.codigo ? -1 : 1));
  const nivel = (n) => filas.filter((f) => f.nivel === n);
  const cabecera = `-- =============================================================================
-- QTPillo · lote 112 · datos: territorios del Valle de Aburrá
-- Fuente: infra/territorios/ (README.md, fuentes.json, preparar_territorios.mjs)
--         · GeoMedellín barrios y veredas; GeoMedellín comunas y corregimientos (CC BY-SA 4.0)
--         · DANE, Marco Geoestadístico Nacional 2024, municipios (CC BY 4.0)
-- Depende de: 21 (ciudad ${CIUDAD}), 111 (tipo_territorio, fuentes_geograficas, territorios)
-- Idempotente: sí (insert … on conflict … do update solo si la fila cambió)
-- =============================================================================
-- Archivo generado por infra/territorios/preparar_territorios.mjs con mapshaper
-- ${MAPSHAPER_VERSION}; no se edita a mano. \`node infra/territorios/preparar_territorios.mjs
-- --verificar\` lo regenera desde los crudos (SHA-256 de fuentes.json) y lo compara byte a
-- byte.
-- Qué garantiza:
--   1. Las ${fuentes.fuentes.length} fuentes con entidad, conjunto, URL, licencia, atribución, fecha de
--      consulta y SHA-256 del archivo descargado. El conjunto derivado es CC BY-SA 4.0.
--   2. ${filas.length} territorios de la ciudad ${CIUDAD}: ${CONTEOS.nivel1} municipios (Medellín es la disolución de
--      sus barrios y veredas; los vecinos, el MGN del DANE sin la parte que se solapa con
--      Medellín), ${CONTEOS.nivel2} comunas, corregimientos y áreas sin comuna (disolución de sus barrios
--      y veredas, con el nombre oficial) y ${CONTEOS.nivel3} barrios, veredas, áreas institucionales y
--      áreas especiales. Polígonos simplificados para visualización (10 m en Medellín, 20 m
--      en los vecinos), no límites jurídicos.
--   3. Cada geometría se repara de forma determinista en la base (st_makevalid, solo sus
--      polígonos, MultiPolygon 4326) y cumple el CHECK territorios_geom_valida.
--   4. El bloque final aborta con 23514 territorios_conteo_inesperado si la ciudad no queda
--      con ${CONTEOS.nivel1}/${CONTEOS.nivel2}/${CONTEOS.nivel3} territorios por nivel, ${Object.values(CONTEOS_TIPO_NIVEL3).join('/')} barrios, veredas, áreas
--      institucionales y áreas especiales, y ${fuentes.fuentes.length} fuentes.
-- =============================================================================`;

  const insercionFuentes = [
    '-- -----------------------------------------------------------------------------',
    '-- 1. Fuentes',
    '-- -----------------------------------------------------------------------------',
    'insert into public.fuentes_geograficas as f',
    '  (codigo, entidad, conjunto, url, licencia, atribucion, consultado_en, huella_sha256)',
    'values',
    fuentesOrdenadas
      .map((f) => [
        `  (${sqlTexto(f.codigo)},`,
        `   ${sqlTexto(f.entidad)},`,
        `   ${sqlTexto(f.conjunto)},`,
        `   ${sqlTexto(f.url)},`,
        `   ${sqlTexto(f.licencia)},`,
        `   ${sqlTexto(f.atribucion)},`,
        `   date ${sqlTexto(f.consultado_en)}, ${sqlTexto(f.sha256)})`,
      ].join('\n'))
      .join(',\n'),
    'on conflict (codigo) do update',
    '   set entidad = excluded.entidad, conjunto = excluded.conjunto, url = excluded.url,',
    '       licencia = excluded.licencia, atribucion = excluded.atribucion,',
    '       consultado_en = excluded.consultado_en, huella_sha256 = excluded.huella_sha256',
    ' where (f.entidad, f.conjunto, f.url, f.licencia, f.atribucion, f.consultado_en, f.huella_sha256)',
    '       is distinct from',
    '       (excluded.entidad, excluded.conjunto, excluded.url, excluded.licencia, excluded.atribucion,',
    '        excluded.consultado_en, excluded.huella_sha256);',
  ].join('\n');

  const verificacion = `-- -----------------------------------------------------------------------------
-- 3. Conteos
-- -----------------------------------------------------------------------------
do $$
declare
  v_nivel1 integer;
  v_nivel2 integer;
  v_nivel3 integer;
  v_barrio integer;
  v_vereda integer;
  v_institucional integer;
  v_especial integer;
  v_fuentes integer;
begin
  select count(*) filter (where t.nivel = 1),
         count(*) filter (where t.nivel = 2),
         count(*) filter (where t.nivel = 3),
         count(*) filter (where t.nivel = 3 and t.tipo = 'barrio'),
         count(*) filter (where t.nivel = 3 and t.tipo = 'vereda'),
         count(*) filter (where t.nivel = 3 and t.tipo = 'area_institucional'),
         count(*) filter (where t.nivel = 3 and t.tipo = 'area_especial')
    into v_nivel1, v_nivel2, v_nivel3, v_barrio, v_vereda, v_institucional, v_especial
    from public.territorios t
   where t.ciudad_id = '${CIUDAD}';
  select count(*) into v_fuentes
    from public.fuentes_geograficas f
   where f.codigo in (${fuentesOrdenadas.map((f) => sqlTexto(f.codigo)).join(', ')});
  if (v_nivel1, v_nivel2, v_nivel3) is distinct from (${CONTEOS.nivel1}, ${CONTEOS.nivel2}, ${CONTEOS.nivel3})
     or (v_barrio, v_vereda, v_institucional, v_especial) is distinct from (${Object.values(CONTEOS_TIPO_NIVEL3).join(', ')})
     or v_fuentes <> ${fuentes.fuentes.length} then
    raise exception using errcode = '23514',
      message = format('territorios_conteo_inesperado: niveles %s/%s/%s, nivel 3 %s/%s/%s/%s, fuentes %s',
                       v_nivel1, v_nivel2, v_nivel3, v_barrio, v_vereda, v_institucional, v_especial, v_fuentes);
  end if;
end
$$;`;

  return [
    cabecera,
    '',
    insercionFuentes,
    '',
    '-- -----------------------------------------------------------------------------',
    '-- 2. Territorios, por nivel: cada padre existe antes que sus hijos',
    '-- -----------------------------------------------------------------------------',
    sqlInsercionNivel('Nivel 1: municipios', nivel(1)),
    '',
    sqlInsercionNivel('Nivel 2: comunas, corregimientos y áreas sin comuna de Medellín', nivel(2)),
    '',
    sqlInsercionNivel('Nivel 3: barrios, veredas, áreas institucionales y áreas especiales de Medellín', nivel(3)),
    '',
    verificacion,
    '',
  ].join('\n');
}

// Consulta de solo lectura (un SELECT, sin escribir nada) que repite en una base con PostGIS
// la reparación de la migración y cuenta las geometrías que no quedarían válidas: comprueba
// el GEOS de un proyecto antes de aplicarle la migración.
function generarConsultaValidez(filas) {
  return [
    '-- Validez de las geometrías de la migración 112 con el PostGIS de esta base. Solo lectura.',
    '-- Generada por: node infra/territorios/preparar_territorios.mjs --consulta-validez',
    'begin transaction read only;',
    'select count(*) as geometrias,',
    '       count(*) filter (where not s.valida) as invalidas,',
    '       count(*) filter (where s.tipo <> \'MULTIPOLYGON\' or s.vacia) as no_multipoligono_o_vacias,',
    '       coalesce(string_agg(s.id, \', \' order by s.id) filter (where not s.valida or s.vacia), \'ninguna\') as ids,',
    '       extensions.postgis_lib_version() as postgis, extensions.postgis_geos_version() as geos',
    '  from (select v.id, extensions.st_isvalid(g.geom) as valida, extensions.geometrytype(g.geom) as tipo,',
    '               extensions.st_isempty(g.geom) as vacia',
    '          from (values',
    filas.map((f) => `    (${sqlTexto(f.id)}, ${sqlTexto(JSON.stringify(f.geometria))})`).join(',\n'),
    '               ) as v (id, geojson)',
    '         cross join lateral (select extensions.st_multi(extensions.st_collectionextract(',
    '                   extensions.st_makevalid(extensions.st_geomfromgeojson(v.geojson)), 3)) as geom) g) s;',
    'rollback;',
    '',
  ].join('\n');
}

async function main() {
  const argumentos = process.argv.slice(2);
  const opciones = ['--verificar', '--actualizar-fuentes', '--consulta-validez'];
  for (const a of argumentos) if (!opciones.includes(a)) falla(`argumento desconocido ${a}`);
  if (argumentos.length > 1) falla(`${opciones.join(', ')} son excluyentes`);
  const verificar = argumentos.includes('--verificar');
  const actualizar = argumentos.includes('--actualizar-fuentes');

  const fuentes = leerFuentes();
  const crudos = await obtenerCrudos(fuentes, actualizar);
  const mapshaper = cargarMapshaper();
  const filas = await procesar(mapshaper, crudos);
  if (argumentos.includes('--consulta-validez')) {
    process.stdout.write(generarConsultaValidez(filas));
    return;
  }
  const sql = generarSql(fuentes, filas);
  const bytes = Buffer.byteLength(sql, 'utf8');
  if (bytes > TAMANO_MAXIMO) falla(`la migración ocupa ${bytes} bytes, el máximo es ${TAMANO_MAXIMO}`);
  const destino = relative(RAIZ, MIGRACION).replaceAll('\\', '/');
  const resumen = `${filas.length} territorios (10/23/332), ${fuentes.fuentes.length} fuentes, ${bytes} bytes`;

  if (verificar) {
    if (!existsSync(MIGRACION)) falla(`no existe ${destino}`);
    const actual = readFileSync(MIGRACION);
    if (!actual.equals(Buffer.from(sql, 'utf8'))) {
      falla(`${destino} no coincide con la regeneración desde los crudos (${resumen}, sha256 ${sha256(Buffer.from(sql, 'utf8'))})`);
    }
    console.log(`OK ${destino} coincide byte a byte: ${resumen}, sha256 ${sha256(actual)}`);
    return;
  }
  writeFileSync(MIGRACION, sql, 'utf8');
  console.log(`Escrita ${destino}: ${resumen}, sha256 ${sha256(Buffer.from(sql, 'utf8'))}`);
}

main().catch((error) => {
  console.error(error instanceof ErrorDatos ? `ERROR: ${error.message}` : error);
  process.exit(1);
});

import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';

import { Generator } from '@angular/service-worker/config';

import {
  CACHE_ESPERADA,
  NOMBRE_GRUPO,
  SONDAS_FUERA_DE_CATALOGO,
  TABLAS_CATALOGO,
  relacionesDeMigraciones,
  relacionesDeSql,
  urlCatalogo,
  verificarManifiesto,
} from './verificar-ngsw.mjs';

const raizWeb = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const configFuente = JSON.parse(readFileSync(resolve(raizWeb, 'ngsw-config.json'), 'utf8'));
const relacionesReales = relacionesDeMigraciones(resolve(raizWeb, '..', '..', 'supabase', 'migrations'));

/** Sistema de archivos vacío: el Generator solo necesita listar y leer para los assetGroups de archivos. */
const sistemaVacio = { list: async () => [], read: async () => '', hash: async () => '0' };

/** Manifiesto que escribe el Generator real de `@angular/service-worker` para una configuración (mutada o no). */
async function generar(mutar = () => {}) {
  const config = structuredClone(configFuente);
  mutar(config);
  return new Generator(sistemaVacio, '/').process(config);
}

const grupoExtra = (urls) => ({ name: 'otro', urls, cacheConfig: { strategy: 'performance', maxAge: '7d', maxSize: 10 } });

test('verificar-ngsw: ngsw-config.json declara el grupo literal de DA-32 (8 tablas, freshness, 4 s, 7 d, 40)', () => {
  assert.equal(configFuente.dataGroups.length, 1);
  const [grupo] = configFuente.dataGroups;
  assert.equal(grupo.name, NOMBRE_GRUPO);
  assert.deepEqual(
    grupo.urls,
    TABLAS_CATALOGO.map((t) => `https://*.supabase.co/rest/v1/${t}**`),
  );
  assert.deepEqual(grupo.cacheConfig, { strategy: 'freshness', timeout: '4s', maxAge: '7d', maxSize: 40 });
  assert.deepEqual(CACHE_ESPERADA, { strategy: 'freshness', timeoutMs: 4000, maxAge: 604800000, maxSize: 40 });
});

test('verificar-ngsw: el manifiesto del Generator real cumple la lista blanca con las relaciones de las migraciones', async () => {
  assert.ok(relacionesReales.length > TABLAS_CATALOGO.length, 'las migraciones declaran relaciones');
  for (const tabla of TABLAS_CATALOGO) assert.ok(relacionesReales.includes(tabla), tabla);
  const manifiesto = await generar();
  const { errores, grupo } = verificarManifiesto(manifiesto, { relaciones: relacionesReales });
  assert.deepEqual(errores, []);
  assert.equal(grupo.patterns.length, TABLAS_CATALOGO.length);
  for (const tabla of TABLAS_CATALOGO) {
    assert.equal(grupo.patterns.filter((p) => new RegExp(p).test(urlCatalogo(tabla))).length, 1, tabla);
  }
});

test('verificar-ngsw: cualquier dataGroup distinto de catalogos-publicos falla, cachee lo que cachee (DA-32)', async () => {
  const casos = [
    'https://*.supabase.co/rest/v1/evaluaciones_corridas**',
    'https://*.supabase.co/rest/v1/sellos_tiempo**',
    'https://*.supabase.co/rest/v1/clasificaciones**',
    'https://*.supabase.co/rest/v1/scores**',
    'https://*.supabase.co/graphql/v1**',
    'https://*.supabase.co/storage/v1/render/**',
    'https://*.supabase.co/rest/v1/rpc/**',
    'https://api.qtpillo.co/v1/**',
    // Incluso un grupo con una tabla del catálogo: la lista blanca es de grupos, no solo de URLs.
    'https://*.supabase.co/rest/v1/ciudades**',
  ];
  for (const url of casos) {
    const manifiesto = await generar((c) => c.dataGroups.push(grupoExtra([url])));
    const { errores } = verificarManifiesto(manifiesto, { relaciones: relacionesReales });
    assert.ok(errores.some((e) => /dataGroup no permitido "otro"/.test(e)), `${url} → ${errores.join(' | ')}`);
  }
});

test('verificar-ngsw: un patrón del grupo que salga de las 8 tablas falla con la sonda que alcanza', async () => {
  const casos = [
    ['reemplazar ciudades por reportes', (c) => (c.dataGroups[0].urls[4] = 'https://*.supabase.co/rest/v1/reportes**'), /rest\/v1\/reportes\?select|cubre ninguna tabla|ninguna URL cubre la tabla ciudades/],
    ['avisos_legales como comodín de rest/v1', (c) => (c.dataGroups[0].urls[7] = 'https://*.supabase.co/rest/v1/**'), /zz_no_catalogo/],
    ['cualquier host', (c) => (c.dataGroups[0].urls[0] = 'https://**/rest/v1/infracciones**'), /otro-host\.example/],
    ['cualquier esquema', (c) => (c.dataGroups[0].urls[0] = '*://*.supabase.co/rest/v1/infracciones**'), /http:\/\/abcdefghijklmnop/],
    ['un patrón que cubre dos tablas', (c) => (c.dataGroups[0].urls[1] = 'https://*.supabase.co/rest/v1/infraccion*'), /cubre infracciones, infraccion_literales/],
  ];
  for (const [nombre, mutar, esperado] of casos) {
    const { errores } = verificarManifiesto(await generar(mutar), { relaciones: relacionesReales });
    assert.ok(errores.length > 0 && errores.some((e) => esperado.test(e)), `${nombre} → ${errores.join(' | ')}`);
  }
});

test('verificar-ngsw: una relación real que comparta prefijo con una tabla del catálogo hace fallar su patrón', async () => {
  const manifiesto = await generar();
  const { errores } = verificarManifiesto(manifiesto, { relaciones: [...relacionesReales, 'infracciones_historial'] });
  assert.ok(errores.some((e) => /cachearía .*rest\/v1\/infracciones_historial/.test(e)), errores.join(' | '));
});

test('verificar-ngsw: un assetGroup con URLs externas falla', async () => {
  const manifiesto = await generar((c) => c.assetGroups.push({ name: 'externo', installMode: 'lazy', resources: { urls: ['https://*.supabase.co/**'] } }));
  const { errores } = verificarManifiesto(manifiesto, { relaciones: relacionesReales });
  assert.ok(errores.some((e) => /assetGroup "externo" declara patrones de URL/.test(e)), errores.join(' | '));
});

test('verificar-ngsw: sin el grupo, repetido, con otra estrategia o con menos tablas falla y dice por qué', async () => {
  assert.ok(verificarManifiesto({ dataGroups: [] }).errores.some((e) => /falta el dataGroup catalogos-publicos/.test(e)));
  assert.ok(verificarManifiesto({}).errores.some((e) => /falta el dataGroup/.test(e)));

  const repetido = await generar((c) => c.dataGroups.push(structuredClone(c.dataGroups[0])));
  assert.ok(verificarManifiesto(repetido).errores.some((e) => /aparece 2 veces/.test(e)));

  const performance = await generar((c) => (c.dataGroups[0].cacheConfig.strategy = 'performance'));
  assert.ok(verificarManifiesto(performance).errores.some((e) => /strategy = "performance"; se esperaba "freshness"/.test(e)));

  const sinAvisos = await generar((c) => (c.dataGroups[0].urls = c.dataGroups[0].urls.slice(0, 7)));
  const errores = verificarManifiesto(sinAvisos).errores;
  assert.ok(errores.some((e) => /7 patrones; se esperaban exactamente 8/.test(e)));
  assert.ok(errores.some((e) => /ninguna URL cubre la tabla avisos_legales/.test(e)));

  const otroTimeout = await generar((c) => (c.dataGroups[0].cacheConfig = { strategy: 'freshness', timeout: '10s', maxAge: '1s', maxSize: 100 }));
  assert.equal(verificarManifiesto(otroTimeout).errores.length, 3);
});

test('verificar-ngsw: un patrón ilegible se reporta sin tumbar el script', async () => {
  const manifiesto = await generar();
  manifiesto.dataGroups[0].patterns[7] = '([';
  const { errores } = verificarManifiesto(manifiesto);
  assert.ok(errores.some((e) => /patrón ilegible/.test(e)));
});

test('verificar-ngsw: las sondas quedan fuera de los patrones vigentes y las relaciones salen del SQL', async () => {
  const [grupo] = (await generar()).dataGroups;
  const vigentes = grupo.patterns.map((p) => new RegExp(p));
  for (const url of SONDAS_FUERA_DE_CATALOGO) assert.ok(!vigentes.some((re) => re.test(url)), url);
  assert.deepEqual(
    relacionesDeSql(`create table if not exists public.reportes (id uuid);
      CREATE TABLE antifraude.scores (x int);
      create or replace view public.v_mis_reportes as select 1;
      create materialized view if not exists "public"."v_zz" as select 1;
      -- create table if the comment says so`),
    ['reportes', 'scores', 'v_mis_reportes', 'v_zz'],
  );
});

test('verificar-ngsw: el detector (/modelos, /mediapipe) va en un grupo lazy; precargado falla', async () => {
  const detector = configFuente.assetGroups.find((g) => g.name === 'detector');
  assert.equal(detector?.installMode, 'lazy');
  assert.deepEqual(detector?.resources.files, ['/modelos/**', '/mediapipe/**']);
  const lleno = { list: async () => ['/index.html', '/modelos/detector/efficientdet_lite0.tflite', '/mediapipe/wasm/vision_wasm_internal.wasm'], read: async () => '', hash: async () => '0' };
  const bien = await new Generator(lleno, '/').process(structuredClone(configFuente));
  assert.deepEqual(verificarManifiesto(bien, { relaciones: relacionesReales }).errores, []);
  const mal = structuredClone(configFuente);
  mal.assetGroups.find((g) => g.name === 'app').resources.files.push('/modelos/**');
  mal.assetGroups = mal.assetGroups.filter((g) => g.name !== 'detector');
  const { errores } = verificarManifiesto(await new Generator(lleno, '/').process(mal), { relaciones: relacionesReales });
  assert.ok(errores.some((e) => /assetGroup "app" precarga el detector/.test(e)), errores.join(' | '));
});

import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { existsSync } from 'node:fs';
import { mkdtemp, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';

import { PATRONES_PROHIBIDOS, bytesIniciales, chunksIniciales, problemaWasmIndex, raicesDesdeIndex, violacionesChunks } from './verificar-chunks.mjs';

const raizWeb = resolve(dirname(fileURLToPath(import.meta.url)), '..');

/**
 * Metafile mínimo como el de Angular: claves sin prefijo, main importa chunk-comun estáticamente y
 * chunk-metricas de forma dinámica; el chunk lazy también trae `entryPoint` (así lo marca el builder).
 */
function stats({ echartsEn } = {}) {
  const echarts = { '../../node_modules/.pnpm/echarts@6.1.0/node_modules/echarts/lib/echarts.js': { bytesInOutput: 100 } };
  return {
    outputs: {
      'main-ABC.js': {
        entryPoint: 'src/main.ts',
        bytes: 1000,
        imports: [
          { path: 'chunk-comun.js', kind: 'import-statement' },
          { path: 'chunk-metricas.js', kind: 'dynamic-import' },
        ],
        inputs: { 'src/main.ts': { bytesInOutput: 10 }, ...(echartsEn === 'main' ? echarts : {}) },
      },
      'polyfills-DEF.js': { entryPoint: 'angular:polyfills', bytes: 500, imports: [], inputs: { 'angular:polyfills': { bytesInOutput: 5 } } },
      'chunk-comun.js': { bytes: 200, imports: [], inputs: { 'src/app/compartido/ui/aviso.component.ts': { bytesInOutput: 5 }, ...(echartsEn === 'comun' ? echarts : {}) } },
      'chunk-metricas.js': {
        entryPoint: 'src/app/funcionalidades/backoffice/metricas/metricas.routes.ts',
        bytes: 3000,
        imports: [{ path: 'chunk-echarts.js', kind: 'import-statement' }],
        inputs: { 'src/app/funcionalidades/backoffice/metricas/metricas.component.ts': { bytesInOutput: 5 } },
      },
      'chunk-echarts.js': { bytes: 900000, imports: [], inputs: { ...echarts, '../../node_modules/.pnpm/zrender@6.1.0/node_modules/zrender/lib/zrender.js': { bytesInOutput: 5 } } },
      'styles-XYZ.css': { entryPoint: 'angular:styles/global:styles', bytes: 100, imports: [], inputs: {} },
    },
  };
}

const indexDist = `<!doctype html><html><head>
<link rel="stylesheet" href="styles-XYZ.css"><link rel="modulepreload" href="chunk-comun.js">
</head><body><qx-root></qx-root><script src="main-ABC.js" type="module"></script></body></html>`;

test('verificar-chunks: las raíces salen del index construido (script src y modulepreload)', () => {
  assert.deepEqual(raicesDesdeIndex(indexDist), ['main-ABC.js', 'chunk-comun.js']);
  assert.deepEqual(raicesDesdeIndex('<html></html>'), []);
});

test('verificar-chunks: el bundle inicial sigue las importaciones estáticas, no las dinámicas, y un chunk lazy con entryPoint no es raíz', () => {
  assert.deepEqual(chunksIniciales(stats(), raicesDesdeIndex(indexDist)), ['chunk-comun.js', 'main-ABC.js']);
  assert.deepEqual(chunksIniciales(stats()), ['chunk-comun.js', 'main-ABC.js', 'polyfills-DEF.js'], 'sin index: main y polyfills');
  assert.equal(bytesIniciales(stats(), ['main-ABC.js']), 1200);
});

test('verificar-chunks: echarts en un chunk lazy pasa; en main o en un chunk compartido estático falla', () => {
  const raices = raicesDesdeIndex(indexDist);
  assert.deepEqual(violacionesChunks(stats(), raices), []);
  const enMain = violacionesChunks(stats({ echartsEn: 'main' }), raices);
  assert.equal(enMain.length, 1);
  assert.equal(enMain[0].chunk, 'main-ABC.js');
  assert.match(enMain[0].entradas[0], /node_modules\/echarts\//);
  assert.deepEqual(violacionesChunks(stats({ echartsEn: 'comun' }), raices).map((v) => v.chunk), ['chunk-comun.js']);
});

test('verificar-chunks: los patrones cubren echarts, zrender, ngx-echarts y @cfworker con rutas de pnpm o planas', () => {
  for (const ruta of [
    'node_modules/.pnpm/echarts@6.1.0/node_modules/echarts/core.js',
    'node_modules/zrender/lib/zrender.js',
    'node_modules/.pnpm/ngx-echarts@22.0.0_@angular_11794684edcda0a3a70fc515ad97f4db/node_modules/ngx-echarts/fesm2022/ngx-echarts.mjs',
    'node_modules/@cfworker/json-schema/dist/esm/index.js',
    'node_modules/.pnpm/@mediapipe+tasks-vision@1.0.1/node_modules/@mediapipe/tasks-vision/vision_bundle.mjs',
  ]) {
    assert.ok(PATRONES_PROHIBIDOS.some((p) => ruta.includes(p)), ruta);
  }
  assert.ok(!PATRONES_PROHIBIDOS.some((p) => 'node_modules/@angular/core/fesm2022/core.mjs'.includes(p)));
});

test('DA-54: modulosAjenos encuentra las rutas de la otra superficie en cualquier archivo del build, inicial o lazy', async () => {
  const { MODULOS_AJENOS, modulosAjenos } = await import('./verificar-chunks.mjs');
  const build = {
    outputs: {
      'main.js': { inputs: { 'src/main.ts': {}, 'src/app/app.routes.ts': {} } },
      'chunk-bo.js': { inputs: { 'src/app/funcionalidades/backoffice/backoffice.routes.ts': {} } },
      'chunk-cap.js': { inputs: { 'src\\app\\funcionalidades\\captura\\captura.routes.ts': {} } },
      // Salida CSS intermedia del componente: no llega a dist y no cuenta.
      'entrar.component-X.css': { inputs: { 'angular:styles/component:css;abc;D:/w/src/app/funcionalidades/acceso/entrar.component.ts': {} } },
    },
  };
  assert.deepEqual(modulosAjenos(build, 'portal'), [{ chunk: 'chunk-bo.js', entradas: ['src/app/funcionalidades/backoffice/backoffice.routes.ts'] }]);
  assert.deepEqual(modulosAjenos(build, 'backoffice'), [{ chunk: 'chunk-cap.js', entradas: ['src/app/funcionalidades/captura/captura.routes.ts'] }]);
  assert.deepEqual(modulosAjenos(build, 'todo'), []);
  assert.deepEqual(modulosAjenos(build, 'desconocida'), []);
  assert.deepEqual(modulosAjenos({}, 'portal'), []);
  assert.ok(MODULOS_AJENOS.portal.every((m) => m.startsWith('src/app/')));
});

test('DA-54: la detección es por prefijo de directorio, no por lista de archivos', async () => {
  const { COMPARTIDOS, MODULOS_AJENOS, entradaAjena, modulosAjenos } = await import('./verificar-chunks.mjs');
  // Un archivo cualquiera del backoffice —ninguno nombrado en la lista— en el build del portal hace fallar el gate.
  const build = {
    outputs: {
      'chunk-int.js': {
        inputs: {
          'src/app/funcionalidades/backoffice/integracion/playground.component.ts': {},
          'src/app/funcionalidades/backoffice/integracion/escenarios.logica.ts': {},
          'src/app/compartido/ui/aviso.component.ts': {},
        },
      },
    },
  };
  assert.deepEqual(modulosAjenos(build, 'portal'), [
    {
      chunk: 'chunk-int.js',
      entradas: [
        'src/app/funcionalidades/backoffice/integracion/playground.component.ts',
        'src/app/funcionalidades/backoffice/integracion/escenarios.logica.ts',
      ],
    },
  ]);
  assert.deepEqual(modulosAjenos(build, 'backoffice'), []);
  // Rutas absolutas del metafile y separadores de Windows también caen bajo el prefijo.
  const enWindows = String.raw`D:\w\apps\web\src\app\funcionalidades\cuenta\panel-acceso.component.ts`;
  const absoluto = { outputs: { 'chunk-cuenta.js': { inputs: { [enWindows]: {} } } } };
  assert.equal(modulosAjenos(absoluto, 'backoffice').length, 1);
  assert.equal(modulosAjenos(absoluto, 'portal').length, 0);
  // Cada excepción nominal existe de verdad y cae bajo un prefijo ajeno (si no, sobra y hay que quitarla).
  for (const [superficie, archivos] of Object.entries(COMPARTIDOS)) {
    for (const archivo of archivos) {
      assert.ok(existsSync(resolve(raizWeb, archivo)), `${archivo} no existe`);
      assert.ok(MODULOS_AJENOS[superficie].some((a) => entradaAjena(archivo, a)), `${archivo} no cae bajo ningún prefijo de ${superficie}`);
    }
  }
  // Un servicio de la cola que el backoffice sí usa («Cerrar sesión» y la purga al arrancar) no hace fallar el gate…
  const cola = { outputs: { 'main.js': { inputs: { 'src/app/funcionalidades/captura/servicios/salida-sesion.service.ts': {} } } } };
  assert.deepEqual(modulosAjenos(cola, 'backoffice'), []);
  // …pero una pantalla de captura sí.
  const paso = { outputs: { 'main.js': { inputs: { 'src/app/funcionalidades/captura/pasos/revision.component.ts': {} } } } };
  assert.equal(modulosAjenos(paso, 'backoffice').length, 1);
  // La excepción nominal: lógica pura que el portal usa de verdad (guard de salida y cuenta ciudadana).
  const compartida = { outputs: { 'chunk-main.js': { inputs: { 'src/app/funcionalidades/acceso/acceso.logica.ts': {} } } } };
  assert.deepEqual(modulosAjenos(compartida, 'portal'), []);
  const pantalla = { outputs: { 'chunk-main.js': { inputs: { 'src/app/funcionalidades/acceso/entrar.component.ts': {} } } } };
  assert.equal(modulosAjenos(pantalla, 'portal').length, 1);
  // Un archivo suelto (caso nominal) sigue funcionando y no atrapa a un vecino de nombre parecido.
  assert.ok(entradaAjena('x/src/app/inicio/inicio.component.ts', 'src/app/inicio/inicio.component.ts'));
  assert.ok(!entradaAjena('src/app/inicio-alterno/algo.ts', 'src/app/inicio/'));
  assert.ok(!entradaAjena('src/app/compartido/pwa/captura-instalacion.ts', 'src/app/funcionalidades/captura/'));
});

test('DA-54: el build backoffice no trae las páginas institucionales del portal; compartido/ sí puede viajar', async () => {
  const { MODULOS_AJENOS, modulosAjenos } = await import('./verificar-chunks.mjs');
  const areas = ['privacidad', 'legal', 'accesibilidad', 'como-funciona', 'transparencia', 'institucional'];
  for (const area of areas) {
    assert.ok(MODULOS_AJENOS.backoffice.includes(`src/app/funcionalidades/${area}/`), area);
    assert.ok(!MODULOS_AJENOS.portal.some((m) => m.includes(`/${area}/`)), `${area} es del portal`);
    // Cualquier archivo del área, también uno que todavía no existe, en cualquier chunk del backoffice hace fallar el gate.
    const build = { outputs: { [`chunk-${area}.js`]: { inputs: { [`src/app/funcionalidades/${area}/pieza-futura.component.ts`]: {} } } } };
    assert.equal(modulosAjenos(build, 'backoffice').length, 1, area);
    assert.deepEqual(modulosAjenos(build, 'portal'), [], area);
    assert.deepEqual(modulosAjenos(build, 'todo'), [], area);
  }
  // Lo compartido (pie del personal, documento legal, contratos de privacidad, accesibilidad y medición) no es ajeno.
  const compartido = {
    outputs: {
      'main.js': {
        inputs: {
          'src/app/compartido/institucional/pie-personal.component.ts': {},
          'src/app/compartido/ui/documento-legal.component.ts': {},
          'src/app/compartido/privacidad/preferencias-privacidad.service.ts': {},
          'src/app/compartido/accesibilidad/proveedores-accesibilidad.ts': {},
          'src/app/compartido/medicion/puerto-medicion.ts': {},
        },
      },
    },
  };
  assert.deepEqual(modulosAjenos(compartido, 'backoffice'), []);
  // Un nombre parecido fuera del prefijo no se confunde con un área; `infracciones/transparencia` (otra pantalla, con
  // nombre parecido al área `transparencia`) cae bajo el prefijo de `infracciones`.
  const vecinos = {
    outputs: {
      'chunk-x.js': {
        inputs: {
          'src/app/funcionalidades/legales-otros/algo.ts': {},
          'src/app/funcionalidades/infracciones/transparencia.component.ts': {},
        },
      },
    },
  };
  assert.deepEqual(modulosAjenos(vecinos, 'backoffice'), [
    { chunk: 'chunk-x.js', entradas: ['src/app/funcionalidades/infracciones/transparencia.component.ts'] },
  ]);
});

test('DA-54: como orden, con un módulo de backoffice/integracion en el build del portal, termina en exit 1', async () => {
  // La prueba del gate de verdad: no la función, sino el proceso que `construir.mjs` y CI ejecutan. Un stats.json
  // sintético con un chunk lazy de `backoffice/integracion` tiene que hacer fallar la corrida con `--superficie portal`
  // y pasar con `--superficie backoffice`, para que un exit 1 por otra causa (stats ausente, sin chunks iniciales)
  // no se confunda con el hallazgo.
  const build = {
    outputs: {
      'main-ABC.js': {
        entryPoint: 'src/main.ts',
        bytes: 1000,
        imports: [{ path: 'chunk-int.js', kind: 'dynamic-import' }],
        inputs: { 'src/main.ts': { bytesInOutput: 10 } },
      },
      'chunk-int.js': {
        bytes: 200,
        imports: [],
        inputs: {
          'src/app/funcionalidades/backoffice/integracion/playground.component.ts': { bytesInOutput: 5 },
          'src/app/compartido/ui/aviso.component.ts': { bytesInOutput: 5 },
        },
      },
    },
  };
  const rutaStats = join(await mkdtemp(join(tmpdir(), 'qtpillo-chunks-')), 'stats.json');
  await writeFile(rutaStats, JSON.stringify(build), 'utf8');
  // `--index` a un archivo inexistente: las raíces salen de `src/main.ts`, sin depender de que exista `dist/`.
  const correr = (superficie) =>
    spawnSync(process.execPath, [resolve(raizWeb, 'scripts/verificar-chunks.mjs'), '--stats', rutaStats, '--index', join(dirname(rutaStats), 'no-hay-index.html'), '--superficie', superficie], {
      encoding: 'utf8',
      cwd: raizWeb,
    });

  const portal = correr('portal');
  assert.equal(portal.status, 1, `salida:\n${portal.stdout}${portal.stderr}`);
  assert.match(portal.stderr, /chunk-int\.js incluye 1 entradas ajenas a la superficie portal \(DA-54\)/);
  assert.match(portal.stderr, /backoffice\/integracion\/playground\.component\.ts/);
  // El aviso.component compartido no se delata como ajeno.
  assert.doesNotMatch(portal.stderr, /aviso\.component\.ts/);

  const backoffice = correr('backoffice');
  assert.equal(backoffice.status, 0, `salida:\n${backoffice.stdout}${backoffice.stderr}`);
  assert.match(backoffice.stdout, /superficie backoffice: ningún archivo del build incluye rutas de otra superficie/);
});

test("A-06: 'wasm-unsafe-eval' en la meta CSP solo para portal y todo; el backoffice no lo lleva", () => {
  const meta = (script) => `<!doctype html><meta http-equiv="Content-Security-Policy" content="default-src 'self'; script-src ${script}; object-src 'none'">`;
  const conWasm = meta("'self' 'wasm-unsafe-eval'");
  const sinWasm = meta("'self'");
  assert.equal(problemaWasmIndex(conWasm, 'todo'), null);
  assert.equal(problemaWasmIndex(conWasm, 'portal'), null);
  assert.equal(problemaWasmIndex(sinWasm, 'backoffice'), null);
  assert.match(problemaWasmIndex(conWasm, 'backoffice') ?? '', /backoffice no ejecuta WebAssembly/);
  assert.match(problemaWasmIndex(sinWasm, 'portal') ?? '', /necesita 'wasm-unsafe-eval'/);
  assert.match(problemaWasmIndex('<!doctype html><p>sin meta</p>', 'todo') ?? '', /no declara script-src/);
});

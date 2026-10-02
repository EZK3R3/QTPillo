import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';

import { PISOS_DA31, evaluar, evaluarCapa, globARegex, normalizarRuta, seleccionarArchivos, verificarSoloSube } from './umbral-cobertura.mjs';

const raizWeb = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const lineas = (covered, total) => ({ lines: { total, covered, skipped: 0, pct: (covered / total) * 100 } });

/** Resumen json-summary sintético con rutas absolutas de Windows, como las escribe Vitest en esta máquina. */
const resumen = {
  total: lineas(760, 1000),
  [resolve(raizWeb, 'src/app/funcionalidades/captura/servicios/cola-offline.service.ts')]: lineas(90, 100),
  [resolve(raizWeb, 'src/app/funcionalidades/captura/servicios/almacen-cola.ts')]: lineas(60, 100),
  [resolve(raizWeb, 'src/app/funcionalidades/captura/reportar.component.ts')]: lineas(50, 100),
  [resolve(raizWeb, 'src/app/funcionalidades/backoffice/metricas/metricas.logica.ts')]: lineas(98, 100),
  [resolve(raizWeb, 'src/app/funcionalidades/backoffice/mapa/fechas-mapa.logica.ts')]: lineas(90, 100),
  [resolve(raizWeb, 'src/app/compartido/graficas/tema-graficas.ts')]: lineas(20, 20),
  [resolve(raizWeb, 'src/app/inicio/inicio.component.ts')]: lineas(10, 100),
};

const umbrales = {
  global: { lineas: 75 },
  capas: {
    cola: { modo: 'agregada', lineas: 80, patrones: ['src/app/funcionalidades/captura/servicios/{cola-offline.service,almacen-cola}.ts'] },
    captura: { modo: 'agregada', lineas: 80, patrones: ['src/app/funcionalidades/captura/**'] },
    administracion: { modo: 'agregada', lineas: 80, patrones: ['src/app/funcionalidades/backoffice/admin/**'] },
    logica_pura_nueva: { modo: 'por_archivo', lineas: 95, patrones: ['src/app/funcionalidades/backoffice/*/*.logica.ts', 'src/app/compartido/graficas/tema-graficas.ts'] },
  },
};

test('umbral-cobertura: glob → regex con **, * y {a,b}', () => {
  assert.ok(globARegex('src/app/funcionalidades/captura/**').test('src/app/funcionalidades/captura/servicios/x.ts'));
  assert.ok(globARegex('src/app/funcionalidades/captura/**').test('src/app/funcionalidades/captura/x.ts'));
  assert.ok(!globARegex('src/app/funcionalidades/captura/**').test('src/app/funcionalidades/capturas/x.ts'));
  assert.ok(globARegex('src/app/*/x.logica.ts').test('src/app/mapa/x.logica.ts'));
  assert.ok(!globARegex('src/app/*/x.logica.ts').test('src/app/a/b/x.logica.ts'));
  assert.ok(globARegex('a/{b,c}.ts').test('a/c.ts'));
  assert.ok(!globARegex('a/{b,c}.ts').test('a/d.ts'));
  assert.ok(!globARegex('a/b.ts').test('a/bxts'), 'el punto es literal');
});

test('umbral-cobertura: las rutas absolutas del resumen se vuelven relativas a apps/web en POSIX', () => {
  assert.equal(normalizarRuta(resolve(raizWeb, 'src\\app\\x.ts')), 'src/app/x.ts');
  assert.equal(normalizarRuta('src/app/x.ts', raizWeb), 'src/app/x.ts');
  assert.deepEqual(seleccionarArchivos(resumen, ['src/app/inicio/**']).map(([r]) => r), ['src/app/inicio/inicio.component.ts']);
});

test('umbral-cobertura: capa agregada suma líneas; por_archivo exige cada archivo; sin archivos falla (DA-31)', () => {
  const cola = evaluarCapa('cola', umbrales.capas.cola, resumen);
  assert.equal(cola.archivos, 2);
  assert.equal(cola.medido, 75);
  assert.equal(cola.cumple, false);

  const logica = evaluarCapa('logica_pura_nueva', umbrales.capas.logica_pura_nueva, resumen);
  assert.equal(logica.archivos, 3);
  assert.equal(logica.medido, 90);
  assert.equal(logica.cumple, false);
  assert.deepEqual(
    logica.detalles.map((d) => [d.ruta.split('/').pop(), d.cumple]),
    [
      ['tema-graficas.ts', true],
      ['fechas-mapa.logica.ts', false],
      ['metricas.logica.ts', true],
    ],
  );

  const admin = evaluarCapa('administracion', umbrales.capas.administracion, resumen);
  assert.equal(admin.archivos, 0);
  assert.equal(admin.cumple, false);
  assert.equal(admin.nota, 'sin archivos');
  assert.equal(evaluarCapa('administracion', { ...umbrales.capas.administracion, permitir_sin_archivos: true }, resumen).cumple, true);
});

test('umbral-cobertura: un patrón que no casa con ningún archivo hace fallar la capa aunque el resto cumpla (DA-31)', () => {
  const capa = { modo: 'agregada', lineas: 50, patrones: ['src/app/funcionalidades/captura/**', 'src/app/funcionalidades/captura/renombrado.ts'] };
  const r = evaluarCapa('captura', capa, resumen);
  assert.equal(r.archivos, 3);
  assert.ok(r.medido >= 50);
  assert.equal(r.cumple, false);
  assert.deepEqual(r.patronesSinArchivos, ['src/app/funcionalidades/captura/renombrado.ts']);
  assert.equal(r.nota, 'patrones sin archivos: src/app/funcionalidades/captura/renombrado.ts');
  const porArchivo = evaluarCapa('logica', { modo: 'por_archivo', lineas: 10, patrones: ['src/app/compartido/graficas/tema-graficas.ts', 'src/app/zz/*.logica.ts'] }, resumen);
  assert.equal(porArchivo.cumple, false);
  assert.equal(evaluarCapa('captura', { ...capa, permitir_sin_archivos: true }, resumen).cumple, true);
});

test('umbral-cobertura: evaluar completo y por capa; el global sale de la fila total', () => {
  const todo = evaluar(resumen, umbrales);
  assert.deepEqual(todo.resultados.map((r) => [r.nombre, r.cumple]), [
    ['global', true],
    ['cola', false],
    ['captura', false],
    ['administracion', false],
    ['logica_pura_nueva', false],
  ]);
  assert.equal(todo.cumple, false);
  const soloGlobal = evaluar(resumen, umbrales, { capa: 'global' });
  assert.deepEqual(soloGlobal.resultados.map((r) => r.nombre), ['global']);
  assert.equal(soloGlobal.resultados[0].medido, 76);
  assert.equal(evaluar(resumen, umbrales, { capa: 'administracion' }).cumple, false);
  assert.equal(evaluar(resumen, umbrales, { capa: 'global' }).cumple, true);
  assert.throws(() => evaluar(resumen, umbrales, { capa: 'inexistente' }), /Capa desconocida/);
});

test('umbral-cobertura: solo suben — pisos de DA-31 y JSON de referencia', () => {
  assert.deepEqual(verificarSoloSube(umbrales, null), []);
  const bajo = { global: { lineas: 70 }, capas: { ...umbrales.capas, cola: { ...umbrales.capas.cola, lineas: 79 } } };
  const errores = verificarSoloSube(bajo, null);
  assert.match(errores[0], /global\.lineas 70 < piso DA-31 75/);
  assert.match(errores[1], /capas\.cola\.lineas 79 < piso DA-31 80/);
  const sinCapa = { global: { lineas: 75 }, capas: { cola: umbrales.capas.cola } };
  assert.ok(verificarSoloSube(sinCapa, null).some((e) => /falta la capa captura/.test(e)));
  const referencia = { global: { lineas: 80 }, capas: { ...umbrales.capas, cola: { ...umbrales.capas.cola, lineas: 85 } } };
  const respectoARef = verificarSoloSube(umbrales, referencia);
  assert.ok(respectoARef.some((e) => /global\.lineas 75 baja respecto a la referencia 80/.test(e)));
  assert.ok(respectoARef.some((e) => /capas\.cola\.lineas 80 baja respecto a la referencia 85/.test(e)));
  assert.deepEqual(verificarSoloSube(referencia, umbrales), []);
});

test('umbral-cobertura: solo suben — también los patrones, el modo y la marca sin archivos frente a la referencia (DA-31)', () => {
  const referencia = structuredClone(umbrales);
  referencia.capas.logica_pura_nueva.patrones = [...umbrales.capas.logica_pura_nueva.patrones, 'src/app/funcionalidades/captura/ingesta/*.logica.ts'];

  const sinUnPatron = verificarSoloSube(umbrales, referencia);
  assert.equal(sinUnPatron.length, 1);
  assert.equal(sinUnPatron[0], 'capas.logica_pura_nueva pierde patrones respecto a la referencia: src/app/funcionalidades/captura/ingesta/*.logica.ts');

  // Añadir patrones sí se permite.
  assert.deepEqual(verificarSoloSube(referencia, umbrales), []);

  const otroModo = structuredClone(referencia);
  otroModo.capas.logica_pura_nueva.modo = 'agregada';
  assert.ok(verificarSoloSube(otroModo, referencia).includes('capas.logica_pura_nueva.modo agregada cambia respecto a la referencia por_archivo'));

  const conMarca = structuredClone(referencia);
  conMarca.capas.cola.permitir_sin_archivos = true;
  assert.ok(verificarSoloSube(conMarca, referencia).includes('capas.cola.permitir_sin_archivos se activa respecto a la referencia'));
});

test('umbral-cobertura: el JSON commiteado respeta los pisos y cubre las cuatro capas de DA-31', () => {
  const json = JSON.parse(readFileSync(resolve(raizWeb, 'scripts', 'umbrales-cobertura.json'), 'utf8'));
  assert.deepEqual(verificarSoloSube(json, null), []);
  assert.deepEqual(Object.keys(json.capas).sort(), Object.keys(PISOS_DA31.capas).sort());
  assert.equal(json.capas.logica_pura_nueva.modo, 'por_archivo');
  for (const capa of Object.values(json.capas)) {
    assert.ok(capa.patrones.length > 0);
    assert.notEqual(capa.permitir_sin_archivos, true, 'ninguna capa del JSON admite quedarse sin archivos');
  }
});

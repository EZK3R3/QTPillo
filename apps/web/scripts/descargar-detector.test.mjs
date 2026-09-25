import assert from 'node:assert/strict';
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';

import { asegurarDetector, esObligatorio, leerManifiesto, sha256, sha256Archivo } from './descargar-detector.mjs';

const BYTES = Buffer.from('modelo sintetico de prueba');
const manifiestoDe = (extra = {}) => ({
  url: 'https://modelos.example/efficientdet_lite0.tflite',
  sha256: sha256(BYTES),
  bytes: BYTES.length,
  destino: 'public/modelos/detector/efficientdet_lite0.tflite',
  licencia: 'Apache-2.0',
  fuente_licencia: ['https://example/licencia'],
  variante: 'float16',
  ...extra,
});

function conCarpeta(fn) {
  const carpeta = mkdtempSync(join(tmpdir(), 'qx-detector-'));
  return Promise.resolve(fn(carpeta)).finally(() => rmSync(carpeta, { recursive: true, force: true }));
}

const estadoDe = (carpeta) => JSON.parse(readFileSync(join(carpeta, 'public/modelos/detector/estado.json'), 'utf8'));

test('manifiesto versionado: https, sha256 de 64 hex, bytes, licencia con fuente (o «por confirmar» con evidencia) y destino bajo public/modelos', () => {
  const m = leerManifiesto();
  assert.match(m.url, /^https:\/\/storage\.googleapis\.com\/mediapipe-models\/object_detector\/efficientdet_lite0\//);
  assert.match(m.sha256, /^[0-9a-f]{64}$/);
  assert.ok(m.bytes > 1_000_000);
  // Una licencia sin fuente oficial que la asigne a los pesos no se afirma: se declara «por confirmar» con su evidencia.
  if (m.licencia_confirmada === true) {
    assert.equal(m.licencia, 'Apache-2.0');
  } else {
    assert.equal(m.licencia_confirmada, false);
    assert.match(m.licencia, /^Apache-2\.0 \(por confirmar: .{20,}\)$/);
    assert.ok(m.evidencia_licencia.conclusion.length > 40);
    assert.ok(m.evidencia_licencia.hallazgos.every((h) => /^https:\/\//.test(h.url) && (h.fragmento || h.observacion)));
  }
  assert.ok(m.fuente_licencia.length >= 1);
  assert.equal(m.destino, 'public/modelos/detector/efficientdet_lite0.tflite');
});

test('manifiesto inválido: lanza con el campo que falta o la regla que incumple', () =>
  conCarpeta((c) => {
    const ruta = join(c, 'm.json');
    writeFileSync(ruta, JSON.stringify({ ...manifiestoDe(), sha256: '' }));
    assert.throws(() => leerManifiesto(ruta), /sin sha256/);
    writeFileSync(ruta, JSON.stringify(manifiestoDe({ url: 'http://x.example/m.tflite' })));
    assert.throws(() => leerManifiesto(ruta), /https/);
    writeFileSync(ruta, JSON.stringify(manifiestoDe({ destino: 'src/m.tflite' })));
    assert.throws(() => leerManifiesto(ruta), /public\/modelos/);
  }));

test('descarga, verifica la huella y escribe estado.json disponible', () =>
  conCarpeta(async (c) => {
    let llamadas = 0;
    const r = await asegurarDetector({ manifiesto: manifiestoDe(), raizWeb: c, descargar: async () => (llamadas++, BYTES) });
    assert.equal(r.estado, 'descargado');
    assert.equal(llamadas, 1);
    assert.equal(sha256Archivo(join(c, 'public/modelos/detector/efficientdet_lite0.tflite')), sha256(BYTES));
    assert.deepEqual(estadoDe(c), { disponible: true, variante: 'float16', sha256: sha256(BYTES) });
    assert.equal(existsSync(join(c, 'public/modelos/detector/efficientdet_lite0.tflite.tmp')), false);
  }));

test('idempotente: con el archivo correcto no vuelve a descargar', () =>
  conCarpeta(async (c) => {
    await asegurarDetector({ manifiesto: manifiestoDe(), raizWeb: c, descargar: async () => BYTES });
    const r = await asegurarDetector({
      manifiesto: manifiestoDe(),
      raizWeb: c,
      descargar: async () => assert.fail('no debía descargar'),
    });
    assert.equal(r.estado, 'presente');
    assert.equal(estadoDe(c).disponible, true);
  }));

test('huella distinta: no instala, borra un modelo previo alterado y deja estado.json no disponible', () =>
  conCarpeta(async (c) => {
    const destino = join(c, 'public/modelos/detector/efficientdet_lite0.tflite');
    await asegurarDetector({ manifiesto: manifiestoDe(), raizWeb: c, descargar: async () => BYTES });
    writeFileSync(destino, 'alterado');
    const r = await asegurarDetector({ manifiesto: manifiestoDe(), raizWeb: c, descargar: async () => Buffer.from('otro') });
    assert.equal(r.estado, 'hash_distinto');
    assert.equal(existsSync(destino), false);
    assert.deepEqual(estadoDe(c), { disponible: false, variante: 'float16', sha256: null });
  }));

test('sin red: avisa sin lanzar y la PWA sabe que no hay modelo', () =>
  conCarpeta(async (c) => {
    const r = await asegurarDetector({
      manifiesto: manifiestoDe(),
      raizWeb: c,
      descargar: async () => {
        throw new Error('getaddrinfo ENOTFOUND');
      },
    });
    assert.equal(r.estado, 'sin_red');
    assert.match(r.mensaje, /ENOTFOUND/);
    assert.equal(estadoDe(c).disponible, false);
  }));

test('QX_DETECTOR_OBLIGATORIO: 1/true lo exige; vacío o 0 no', () => {
  assert.equal(esObligatorio({ QX_DETECTOR_OBLIGATORIO: '1' }), true);
  assert.equal(esObligatorio({ QX_DETECTOR_OBLIGATORIO: 'true' }), true);
  assert.equal(esObligatorio({ QX_DETECTOR_OBLIGATORIO: '0' }), false);
  assert.equal(esObligatorio({}), false);
});

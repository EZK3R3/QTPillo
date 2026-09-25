#!/usr/bin/env node
/**
 * Modelo del detector de vehículos en el dispositivo (EfficientDet-Lite0 para MediaPipe Tasks Vision). Los pesos no
 * entran en Git (regla dura del repo): este script los descarga a `public/modelos/detector/` (ignorado) desde la URL
 * de `detector.manifiesto.json` (versionado: URL, SHA-256, bytes, licencia y su fuente) y verifica la huella.
 *
 * - Idempotente: si el archivo ya existe con el SHA-256 del manifiesto no descarga nada.
 * - Descarga a `<destino>.tmp`, verifica y renombra: nunca deja un modelo a medias con el nombre final.
 * - Sin red o con una huella distinta avisa y NO falla (la captura cae en la selección manual por tap), salvo con
 *   `QX_DETECTOR_OBLIGATORIO=1`, que convierte el aviso en error (para un build de demo o de CI que lo exija).
 * - Siempre escribe `public/modelos/detector/estado.json` ({ disponible, sha256, variante }): la PWA lo lee antes de
 *   cargar los 11 MB del wasm y, si el modelo no está, pasa a «Selección manual» sin pedir nada más a la red.
 *
 * Lo invocan `scripts/construir.mjs` (build y check) y `pnpm --filter web start`. Sin dependencias.
 *
 * Uso: node scripts/descargar-detector.mjs
 */
import { createHash } from 'node:crypto';
import { existsSync, mkdirSync, readFileSync, renameSync, rmSync, writeFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const raiz = resolve(dirname(fileURLToPath(import.meta.url)), '..');
export const RUTA_MANIFIESTO = resolve(raiz, 'detector.manifiesto.json');
export const TIEMPO_MAXIMO_MS = 90_000;

const HEX64 = /^[0-9a-f]{64}$/;

/** Lee y valida el manifiesto; lanza con un mensaje accionable si le falta algo. */
export function leerManifiesto(ruta = RUTA_MANIFIESTO) {
  const m = JSON.parse(readFileSync(ruta, 'utf8'));
  const faltan = ['url', 'sha256', 'bytes', 'destino', 'licencia', 'fuente_licencia', 'variante'].filter((c) => m[c] === undefined || m[c] === '');
  if (faltan.length) throw new Error(`detector.manifiesto.json sin ${faltan.join(', ')}`);
  if (!/^https:\/\//.test(m.url)) throw new Error('detector.manifiesto.json: la url debe ser https://');
  if (!HEX64.test(m.sha256)) throw new Error('detector.manifiesto.json: sha256 debe ser 64 hex en minúsculas');
  if (!Number.isInteger(m.bytes) || m.bytes <= 0) throw new Error('detector.manifiesto.json: bytes debe ser un entero positivo');
  if (!/^public\/modelos\//.test(m.destino)) throw new Error('detector.manifiesto.json: el destino debe estar bajo public/modelos/');
  return m;
}

export const sha256 = (bytes) => createHash('sha256').update(bytes).digest('hex');

/** SHA-256 del archivo o null si no existe. */
export function sha256Archivo(ruta) {
  return existsSync(ruta) ? sha256(readFileSync(ruta)) : null;
}

/** Descarga con tiempo máximo; devuelve los bytes o lanza. */
export async function descargarBytes(url, { tiempoMs = TIEMPO_MAXIMO_MS } = {}) {
  const respuesta = await fetch(url, { signal: AbortSignal.timeout(tiempoMs) });
  if (!respuesta.ok) throw new Error(`HTTP ${respuesta.status}`);
  return Buffer.from(await respuesta.arrayBuffer());
}

/**
 * Deja el modelo del manifiesto en su destino (bajo `raizWeb`). `descargar` se inyecta en las pruebas.
 * Devuelve `{ estado, disponible, mensaje }` con estado `presente` | `descargado` | `sin_red` | `hash_distinto`.
 */
export async function asegurarDetector({ manifiesto, raizWeb = raiz, descargar = descargarBytes }) {
  const destino = resolve(raizWeb, manifiesto.destino);
  const carpeta = dirname(destino);
  mkdirSync(carpeta, { recursive: true });
  let resultado;
  if (sha256Archivo(destino) === manifiesto.sha256) {
    resultado = { estado: 'presente', disponible: true, mensaje: `modelo ${manifiesto.variante} presente y verificado` };
  } else {
    const temporal = `${destino}.tmp`;
    try {
      const bytes = await descargar(manifiesto.url);
      const huella = sha256(bytes);
      if (huella !== manifiesto.sha256) {
        rmSync(temporal, { force: true });
        resultado = {
          estado: 'hash_distinto',
          disponible: false,
          mensaje: `la descarga de ${manifiesto.url} tiene SHA-256 ${huella} y el manifiesto exige ${manifiesto.sha256}; no se instala`,
        };
      } else {
        writeFileSync(temporal, bytes);
        renameSync(temporal, destino);
        resultado = { estado: 'descargado', disponible: true, mensaje: `modelo ${manifiesto.variante} descargado (${bytes.length} bytes) y verificado` };
      }
    } catch (e) {
      rmSync(temporal, { force: true });
      resultado = { estado: 'sin_red', disponible: false, mensaje: `no se pudo descargar ${manifiesto.url} (${e?.message ?? e})` };
    }
    // Un archivo previo con otra huella no se sirve nunca.
    if (!resultado.disponible) rmSync(destino, { force: true });
  }
  const estado = { disponible: resultado.disponible, variante: manifiesto.variante, sha256: resultado.disponible ? manifiesto.sha256 : null };
  writeFileSync(resolve(carpeta, 'estado.json'), `${JSON.stringify(estado)}\n`);
  return resultado;
}

/** `QX_DETECTOR_OBLIGATORIO=1` (o `true`) hace fallar el script si el modelo no quedó disponible. */
export const esObligatorio = (entorno = process.env) => /^(1|true|si|sí)$/i.test(String(entorno.QX_DETECTOR_OBLIGATORIO ?? '').trim());

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const manifiesto = leerManifiesto();
  const r = await asegurarDetector({ manifiesto });
  if (r.disponible) {
    console.log(`descargar-detector: ${r.mensaje}.`);
  } else if (esObligatorio()) {
    console.error(`descargar-detector: ${r.mensaje}. QX_DETECTOR_OBLIGATORIO exige el modelo.`);
    process.exit(1);
  } else {
    console.warn(`descargar-detector: AVISO: ${r.mensaje}. La captura usará la selección manual por tap.`);
  }
}

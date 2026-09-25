import type { MetadatosCapturaV1 } from '@contratos/generated/ts/metadatos_captura.v1';

import type { Punto } from '../servicios/tap';

/** Forma de `metadatos_captura.v1.objetivo`: el vehículo que el ciudadano eligió en la PWA. */
export type ObjetivoCaptura = NonNullable<MetadatosCapturaV1['objetivo']>;
export type ClaseVehiculo = ObjetivoCaptura['clase'];

/** Clases de COCO que el detector deja pasar (`categoryAllowlist`). */
export const CLASES_VEHICULO: readonly ClaseVehiculo[] = ['car', 'truck', 'bus', 'motorcycle', 'bicycle'];

export const ETIQUETAS_CLASE: Readonly<Record<ClaseVehiculo, string>> = {
  car: 'Carro',
  truck: 'Camión',
  bus: 'Bus',
  motorcycle: 'Moto',
  bicycle: 'Bicicleta',
};

/** Identificador del detector que viaja en `objetivo.detector`. */
export const DETECTOR_ID: ObjetivoCaptura['detector'] = 'efficientdet-lite0';

/** `[x, y, ancho, alto]` normalizados 0..1 desde la esquina superior izquierda DEL FOTOGRAMA. */
export type Caja = readonly [number, number, number, number];

/** Un vehículo detectado en un fotograma: caja normalizada, clase de COCO y confianza 0..1. */
export interface Deteccion {
  readonly bbox: Caja;
  readonly clase: ClaseVehiculo;
  readonly confianza: number;
}

export type EstadoDetector = 'inactivo' | 'cargando' | 'listo' | 'no_disponible';

const limitar = (v: number) => Math.min(1, Math.max(0, v));
const r4 = (v: number) => Math.round(v * 10_000) / 10_000;

/** «Carro · 87 %». */
export function etiquetaDeteccion(d: Pick<Deteccion, 'clase' | 'confianza'>): string {
  return `${ETIQUETAS_CLASE[d.clase]} · ${Math.round(d.confianza * 100)} %`;
}

/** Subconjunto de `ObjectDetectorResult` de MediaPipe que se lee (sin importar el paquete). */
export interface ResultadoCrudo {
  readonly detections: readonly {
    readonly categories: readonly { readonly score: number; readonly categoryName: string }[];
    readonly boundingBox?: { readonly originX: number; readonly originY: number; readonly width: number; readonly height: number };
  }[];
}

/**
 * Normaliza la salida de MediaPipe (píxeles del fotograma) a cajas 0..1 recortadas al fotograma, solo de las clases de
 * vehículo, ordenadas por confianza y como mucho `maximo`. Las cajas degeneradas (ancho o alto 0 tras recortar) se descartan.
 */
export function normalizarDetecciones(resultado: ResultadoCrudo, fotograma: { ancho: number; alto: number }, maximo = 6): Deteccion[] {
  if (fotograma.ancho <= 0 || fotograma.alto <= 0) return [];
  const salida: Deteccion[] = [];
  for (const d of resultado.detections) {
    const categoria = d.categories[0];
    const caja = d.boundingBox;
    if (!categoria || !caja || !(CLASES_VEHICULO as readonly string[]).includes(categoria.categoryName)) continue;
    const x0 = limitar(caja.originX / fotograma.ancho);
    const y0 = limitar(caja.originY / fotograma.alto);
    const x1 = limitar((caja.originX + caja.width) / fotograma.ancho);
    const y1 = limitar((caja.originY + caja.height) / fotograma.alto);
    if (x1 - x0 <= 0 || y1 - y0 <= 0) continue;
    salida.push({
      bbox: [r4(x0), r4(y0), r4(x1 - x0), r4(y1 - y0)],
      clase: categoria.categoryName as ClaseVehiculo,
      confianza: r4(limitar(categoria.score)),
    });
  }
  return salida.sort((a, b) => b.confianza - a.confianza).slice(0, maximo);
}

/** Intersección sobre unión de dos cajas normalizadas. */
export function iou(a: Caja, b: Caja): number {
  const ix = Math.max(0, Math.min(a[0] + a[2], b[0] + b[2]) - Math.max(a[0], b[0]));
  const iy = Math.max(0, Math.min(a[1] + a[3], b[1] + b[3]) - Math.max(a[1], b[1]));
  const inter = ix * iy;
  const union = a[2] * a[3] + b[2] * b[3] - inter;
  return union > 0 ? inter / union : 0;
}

/**
 * La detección nueva que corresponde a `anterior` (misma clase de preferencia, IoU ≥ `umbral`), o null si el
 * vehículo no aparece en este fotograma. Así el objetivo marcado sigue al vehículo cuando se mueve la cámara.
 */
export function seguirObjetivo(anterior: Deteccion, nuevas: readonly Deteccion[], umbral = 0.3): Deteccion | null {
  let mejor: Deteccion | null = null;
  let puntaje = umbral;
  for (const d of nuevas) {
    const s = iou(anterior.bbox, d.bbox) + (d.clase === anterior.clase ? 0.05 : 0);
    if (s >= puntaje) {
      mejor = d;
      puntaje = s;
    }
  }
  return mejor;
}

/**
 * Suaviza el movimiento de las cajas entre dos pasadas del detector: cada caja nueva que casa con una previa (IoU ≥
 * 0,3) avanza solo `factor` hacia su posición medida. Las nuevas sin pareja entran tal cual. Evita el temblor.
 */
export function suavizarCajas(previas: readonly Deteccion[], nuevas: readonly Deteccion[], factor = 0.6): Deteccion[] {
  return nuevas.map((d) => {
    const previa = seguirObjetivo(d, previas);
    if (!previa) return d;
    const bbox = d.bbox.map((v, i) => r4(previa.bbox[i]! + (v - previa.bbox[i]!) * factor)) as unknown as Caja;
    return { ...d, bbox };
  });
}

/** Objetivo del contrato a partir de una detección elegida con el detector o de la caja bajo el tap. */
export function aObjetivo(d: Deteccion, seleccion: ObjetivoCaptura['seleccion']): ObjetivoCaptura {
  return { bbox: d.bbox.map(r4), clase: d.clase, confianza: r4(d.confianza), detector: DETECTOR_ID, seleccion };
}

/**
 * Resultado de la selección en el visor, en coordenadas del FOTOGRAMA: `tap` (4 decimales, el que viaja en
 * `ingesta_reporte.v1.tap`) y, si el ciudadano fijó un vehículo detectado, `objetivo` con la forma de
 * `metadatos_captura.v1.objetivo`. Sin `objetivo` la marca es manual (modo tap clásico).
 */
export interface ResultadoSeleccion {
  readonly tap: Punto;
  readonly objetivo?: ObjetivoCaptura;
}

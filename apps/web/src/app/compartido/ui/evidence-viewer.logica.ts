import type { DeteccionesV1 } from '@contratos/generated/ts/detecciones.v1';

export type Deteccion = DeteccionesV1[number];

/** Rectángulo en píxeles del lienzo. */
export interface Rect {
  readonly x: number;
  readonly y: number;
  readonly ancho: number;
  readonly alto: number;
}

/**
 * `objetivo`/`vehiculo`: `vehiculos_reporte`; `deteccion`: `evidencias.detecciones`; `dispositivo`: la caja que eligió
 * la PWA (`metadatos_captura.objetivo`); `hecho`: la región de un hecho visual de NeuroCNT (`hechos_evidencias`).
 */
export type TipoCaja = 'objetivo' | 'vehiculo' | 'deteccion' | 'dispositivo' | 'hecho';

/** Capas conmutables del visor, cada una con su leyenda. */
export type CapaOverlay = 'punto' | 'dispositivo' | 'hechos' | 'analisis';

export const CAPAS: readonly CapaOverlay[] = ['punto', 'dispositivo', 'hechos', 'analisis'];

export const ETIQUETA_CAPA: Readonly<Record<CapaOverlay, string>> = {
  punto: 'Punto marcado por el ciudadano',
  dispositivo: 'Vehículo señalado al capturar',
  hechos: 'Hallazgos visuales del análisis',
  analisis: 'Detecciones del análisis',
};

export function capaDeCaja(tipo: TipoCaja): CapaOverlay {
  if (tipo === 'dispositivo') return 'dispositivo';
  if (tipo === 'hecho') return 'hechos';
  return 'analisis';
}

/** Una caja dibujable: detección de `evidencias.detecciones` o vehículo de `vehiculos_reporte`. */
export interface CajaOverlay {
  readonly id: string;
  readonly tipo: TipoCaja;
  readonly etiqueta: string;
  /** Normalizada 0..1: `[x, y, ancho, alto]`. */
  readonly bbox: readonly number[];
  readonly confianza: number | null;
}

/** Punto normalizado 0..1 (el tap del ciudadano sobre la foto). */
export interface PuntoOverlay {
  readonly x: number;
  readonly y: number;
}

/** Caja que la PWA eligió como vehículo objetivo (`metadatos_captura.objetivo`). */
export interface CajaDispositivo {
  readonly bbox: unknown;
  readonly clase: string;
  readonly confianza: number | null;
}

/** Región de un hecho visual de NeuroCNT sobre la evidencia. */
export interface CajaHecho {
  readonly id: string;
  readonly etiqueta: string;
  readonly bbox: unknown;
  readonly confianza: number | null;
}

export interface CajasExtra {
  readonly dispositivo?: CajaDispositivo | null;
  readonly hechos?: readonly CajaHecho[];
}

/** Punto válido (dos números en 0..1) o `null`. */
export function leerPunto(x: unknown, y: unknown): PuntoOverlay | null {
  return esNumero01(x) && esNumero01(y) ? { x, y } : null;
}

/** Vehículo mínimo para construir cajas (sin placa: la caja no necesita el dato). */
export interface VehiculoCaja {
  readonly id: string;
  readonly bbox: unknown;
  readonly esObjetivo: boolean;
  readonly tipoVehiculo: string | null;
}

const esNumero01 = (v: unknown): v is number => typeof v === 'number' && Number.isFinite(v) && v >= 0 && v <= 1;

/**
 * Lee una bbox `[x, y, ancho, alto]` normalizada 0..1. La convención es la del worker
 * (`services/worker/src/neuralmask/deteccion.py`); `detecciones.v1` solo fija «4 números 0..1»
 * (verificar en docs). Devuelve null si no son 4 números válidos o el ancho/alto es 0.
 */
export function leerBbox(valor: unknown): number[] | null {
  if (!Array.isArray(valor) || valor.length !== 4 || !valor.every(esNumero01)) return null;
  const [, , ancho, alto] = valor as number[];
  if ((ancho ?? 0) <= 0 || (alto ?? 0) <= 0) return null;
  return [...(valor as number[])];
}

/** Convierte la bbox normalizada a píxeles del lienzo, recortada a sus bordes. */
export function bboxARect(bbox: readonly number[], anchoPx: number, altoPx: number): Rect | null {
  const valida = leerBbox(bbox);
  if (!valida || anchoPx <= 0 || altoPx <= 0) return null;
  const [x = 0, y = 0, w = 0, h = 0] = valida;
  const x1 = Math.min(1, x + w);
  const y1 = Math.min(1, y + h);
  return { x: x * anchoPx, y: y * altoPx, ancho: (x1 - x) * anchoPx, alto: (y1 - y) * altoPx };
}

/** Parseo tolerante del JSONB `evidencias.detecciones`: descarta los elementos que no cumplen `detecciones.v1`. */
export function leerDetecciones(valor: unknown): Deteccion[] {
  if (!Array.isArray(valor)) return [];
  const salida: Deteccion[] = [];
  for (const item of valor) {
    if (!item || typeof item !== 'object') continue;
    const d = item as Record<string, unknown>;
    const bbox = leerBbox(d['bbox']);
    if (typeof d['clase'] !== 'string' || !bbox || !esNumero01(d['confianza'])) continue;
    salida.push({
      clase: d['clase'].slice(0, 40),
      bbox,
      confianza: d['confianza'],
      ...(typeof d['vehiculo_id'] === 'string' ? { vehiculo_id: d['vehiculo_id'] } : {}),
    });
  }
  return salida;
}

/**
 * Cajas de una evidencia: primero los vehículos (el objetivo antes que los demás), luego la caja que eligió el
 * dispositivo, las regiones de los hechos visuales y, al final, las detecciones que no son ya un vehículo listado
 * (`vehiculo_id`).
 */
export function construirCajas(detecciones: readonly Deteccion[], vehiculos: readonly VehiculoCaja[], extra: CajasExtra = {}): CajaOverlay[] {
  const cajas: CajaOverlay[] = [];
  const idsVehiculos = new Set<string>();
  const ordenados = [...vehiculos].sort((a, b) => Number(b.esObjetivo) - Number(a.esObjetivo));
  for (const v of ordenados) {
    const bbox = leerBbox(v.bbox);
    if (!bbox) continue;
    idsVehiculos.add(v.id);
    cajas.push({
      id: `vehiculo:${v.id}`,
      tipo: v.esObjetivo ? 'objetivo' : 'vehiculo',
      etiqueta: `${v.esObjetivo ? 'Vehículo objetivo' : 'Vehículo'}${v.tipoVehiculo ? ` · ${v.tipoVehiculo}` : ''}`,
      bbox,
      confianza: null,
    });
  }
  const dispositivo = extra.dispositivo ? leerBbox(extra.dispositivo.bbox) : null;
  if (extra.dispositivo && dispositivo) {
    cajas.push({
      id: 'dispositivo',
      tipo: 'dispositivo',
      etiqueta: `Vehículo elegido en el dispositivo · ${extra.dispositivo.clase}`,
      bbox: dispositivo,
      confianza: extra.dispositivo.confianza,
    });
  }
  for (const h of extra.hechos ?? []) {
    const bbox = leerBbox(h.bbox);
    if (bbox) cajas.push({ id: `hecho:${h.id}`, tipo: 'hecho', etiqueta: h.etiqueta, bbox, confianza: h.confianza });
  }
  detecciones.forEach((d, i) => {
    if (d.vehiculo_id && idsVehiculos.has(d.vehiculo_id)) return;
    cajas.push({ id: `deteccion:${i}`, tipo: 'deteccion', etiqueta: d.clase, bbox: d.bbox, confianza: d.confianza });
  });
  return cajas;
}

/**
 * Índice de la caja bajo un punto normalizado (0..1). Si varias lo contienen, gana la de menor
 * área (la más específica). -1 si ninguna.
 */
export function indiceEnPunto(cajas: readonly CajaOverlay[], nx: number, ny: number): number {
  let mejor = -1;
  let mejorArea = Number.POSITIVE_INFINITY;
  cajas.forEach((caja, i) => {
    const [x = 0, y = 0, w = 0, h = 0] = caja.bbox;
    if (nx >= x && nx <= x + w && ny >= y && ny <= y + h && w * h < mejorArea) {
      mejor = i;
      mejorArea = w * h;
    }
  });
  return mejor;
}

/** Zoom acotado a [1, 4] en pasos de 0,25. */
export function acotarZoom(zoom: number): number {
  return Math.min(4, Math.max(1, Math.round(zoom * 4) / 4));
}

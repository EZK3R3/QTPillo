import type { Database } from '@contratos/generated/database.types';
import type { IngestaReporteV1 } from '@contratos/generated/ts/ingesta_reporte.v1';

import { version } from '../../../../package.json';
import type { EstadoReporte } from './ingesta/puerto-ingesta';
import type { BlobEnCola } from './servicios/almacen-cola';
import type { ConsentimientoGuardado } from './servicios/consentimiento.service';
import type { PosicionGps } from './servicios/gps.service';
import type { ImagenCodificada } from './servicios/imagen.service';
import type { Punto } from './servicios/tap';

export type TipoVehiculo = Database['public']['Enums']['tipo_vehiculo'];

/** Versión de la PWA que viaja en `cliente_version` (≤ 40 caracteres). */
export const VERSION_CLIENTE = `pwa-${version}`.slice(0, 40);
export const MAX_DESCRIPCION = 500;

export const TIPOS_VEHICULO: readonly { readonly valor: TipoVehiculo; readonly etiqueta: string }[] = [
  { valor: 'carro', etiqueta: 'Carro' },
  { valor: 'moto', etiqueta: 'Moto' },
  { valor: 'taxi', etiqueta: 'Taxi' },
  { valor: 'bus', etiqueta: 'Bus' },
  { valor: 'camion', etiqueta: 'Camión' },
  { valor: 'bicicleta', etiqueta: 'Bicicleta' },
  { valor: 'otro', etiqueta: 'Otro' },
];

/** Lo que entrega el visor al disparar: el fotograma ya codificado, el tap y la posición de ese instante. */
export interface DisparoVisor {
  readonly imagen: ImagenCodificada;
  readonly tap: Punto;
  readonly posicion: PosicionGps;
  readonly capturada_en: string;
}

/** Una foto lista para enviar: bytes finales, su huella y su identificador. */
export interface FotoCapturada extends DisparoVisor {
  readonly evidencia_id: string;
  readonly sha256: string;
  /** Object URL para la miniatura; se revoca al quitar la foto o salir. */
  readonly url: string;
}

export interface DatosRevision {
  readonly tipo_vehiculo: TipoVehiculo | null;
  readonly descripcion: string;
}

export interface Recibo {
  readonly reporte_id: string;
  readonly envio: 'enviado' | 'pendiente';
  readonly estado: EstadoReporte | null;
  readonly recibido_en: string | null;
  readonly fotos: number;
  readonly precision_m: number | null;
  /** Mensaje humano cuando el reporte quedó en el dispositivo por algo distinto de la red. */
  readonly aviso: string | null;
}

export interface EntradaConstruccion {
  readonly reporte_id: string;
  readonly uid: string;
  readonly fotos: readonly FotoCapturada[];
  readonly consentimiento: Pick<ConsentimientoGuardado, 'aviso_legal_id' | 'sha256'>;
  readonly fingerprint: string;
  readonly revision: DatosRevision;
}

const EXTENSION: Readonly<Record<string, string>> = {
  'image/jpeg': 'jpg',
  'image/webp': 'webp',
  'image/png': 'png',
  'image/heic': 'heic',
};

const redondear = (v: number, decimales: number) => Math.round(v * 10 ** decimales) / 10 ** decimales;

/**
 * Construye el payload `ingesta_reporte.v1` y los blobs de la cola. Ubicación, precisión y tap
 * son los de la primera foto (la evidencia principal); `capturado_en` es la hora de ese disparo.
 * La ruta de cada original es `<uid>/<reporte_id>/<evidencia_id>.<ext>`.
 */
export function construirPayload(e: EntradaConstruccion): { payload: IngestaReporteV1; blobs: BlobEnCola[] } {
  const principal = e.fotos[0];
  if (!principal) throw new Error('sin_fotos');
  const blobs: BlobEnCola[] = e.fotos.map((f) => {
    const mime = f.imagen.blob.type || 'image/jpeg';
    return {
      evidencia_id: f.evidencia_id,
      ruta_storage: `${e.uid}/${e.reporte_id}/${f.evidencia_id}.${EXTENSION[mime] ?? 'jpg'}`,
      mime,
      blob: f.imagen.blob,
      subido: false,
    };
  });
  const descripcion = e.revision.descripcion.trim().slice(0, MAX_DESCRIPCION);
  const payload: IngestaReporteV1 = {
    reporte_id: e.reporte_id,
    ubicacion: { lat: redondear(principal.posicion.lat, 7), lon: redondear(principal.posicion.lon, 7) },
    precision_gps_m: redondear(Math.max(0, principal.posicion.precision_m), 1),
    capturado_en: principal.capturada_en,
    tap: principal.tap,
    aviso_legal_id: e.consentimiento.aviso_legal_id,
    consentimiento_hash: e.consentimiento.sha256,
    cliente_version: VERSION_CLIENTE,
    origen_captura: 'live',
    fingerprint_dispositivo: e.fingerprint,
    evidencias: e.fotos.map((f, i) => ({
      ruta_storage: blobs[i]?.ruta_storage ?? '',
      mime: (blobs[i]?.mime ?? 'image/jpeg') as IngestaReporteV1['evidencias'][number]['mime'],
      tamano_bytes: f.imagen.blob.size,
      ancho_px: f.imagen.ancho,
      alto_px: f.imagen.alto,
      hash_cliente: f.sha256,
      orden: i + 1,
    })),
    ...(e.revision.tipo_vehiculo && { tipo_vehiculo: e.revision.tipo_vehiculo }),
    ...(descripcion && { descripcion }),
  };
  return { payload, blobs };
}

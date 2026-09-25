import { formatearFechaHora, formatearNumero } from '../../../compartido/ui/formato-es-co';
import type { EvidenciaOriginal, ReporteExpediente } from '../servicios/expediente.service';
import type { Procedencia } from './modelo';

/**
 * Metadatos de la captura con su procedencia (T14): de dónde salió cada dato —el sensor en vivo, el EXIF del archivo,
 * la geolocalización del dispositivo, completado por la PWA o escrito por la persona— para que quien revisa distinga lo
 * que midió un sensor de lo que se declaró o se completó. Son declaraciones del cliente, no pruebas: el análisis las
 * contrasta con la evidencia. Sin coordenadas.
 */

export type ProcedenciaVista = Procedencia | 'servidor' | 'ausente';

/** Voz del personal (el portal ciudadano dice «Escrito por ti»). */
export const ETIQUETA_PROCEDENCIA: Readonly<Record<ProcedenciaVista, string>> = {
  camara: 'Cámara en vivo',
  exif_archivo: 'Del archivo',
  gps_dispositivo: 'Del dispositivo',
  generado: 'Generado por la PWA',
  manual: 'Escrito por la persona',
  servidor: 'Medido en el servidor',
  ausente: 'No declarado',
};

/** Mismos tonos que el panel «Lo que trae tu foto» de la captura: un sensor es fuerte; lo completado, un aviso. */
export const TONO_PROCEDENCIA: Readonly<Record<ProcedenciaVista, 'success' | 'info' | 'warning' | 'manual' | 'neutral'>> = {
  camara: 'success',
  exif_archivo: 'success',
  gps_dispositivo: 'info',
  generado: 'warning',
  manual: 'manual',
  servidor: 'info',
  ausente: 'neutral',
};

export interface FilaCaptura {
  readonly clave: string;
  readonly etiqueta: string;
  readonly valor: string;
  readonly procedencia: ProcedenciaVista | null;
  readonly nota: string | null;
  readonly alerta: boolean;
}

const ORIENTACION: Readonly<Record<number, string>> = {
  1: 'Normal',
  2: 'Espejo horizontal',
  3: 'Rotada 180°',
  4: 'Espejo vertical',
  5: 'Espejo y 90° a la izquierda',
  6: 'Rotada 90° a la derecha',
  7: 'Espejo y 90° a la derecha',
  8: 'Rotada 90° a la izquierda',
};

const CAMPO: Readonly<Record<string, string>> = {
  capturado_en: 'fecha y hora',
  ubicacion: 'ubicación',
  make: 'marca',
  model: 'modelo',
  orientacion: 'orientación',
};

const MIME: Readonly<Record<string, string>> = {
  'image/jpeg': 'JPEG',
  'image/png': 'PNG',
  'image/webp': 'WebP',
  'image/heic': 'HEIC',
  'image/heif': 'HEIF',
};

/** Distancia entre el GPS del EXIF y la ubicación del reporte por encima de la cual se avisa. */
export function umbralDistanciaM(precisionM: number | null): number {
  return Math.max(50, 3 * (precisionM ?? 0));
}

export function tamanoHumano(bytes: number | null | undefined): string | null {
  if (bytes === null || bytes === undefined) return null;
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${formatearNumero(bytes / 1024, 1)} KB`;
  return `${formatearNumero(bytes / (1024 * 1024), 1)} MB`;
}

const unir = (...partes: (string | null | undefined)[]) => partes.filter((p) => !!p).join(' · ');

/**
 * Filas de la tabla de metadatos. `original` es la evidencia principal (la del tap). Sin `metadatos_captura` (una
 * integración que no captura, o un reporte anterior al contrato) la procedencia queda «No declarado».
 */
export function filasCaptura(reporte: ReporteExpediente, original: EvidenciaOriginal | null): FilaCaptura[] {
  const m = reporte.metadatos ?? null;
  const campos: Partial<Record<string, Procedencia>> = m?.campos ?? {};
  const completados = new Set<string>(m?.campos_completados ?? []);
  const proc = (clave: string): ProcedenciaVista => campos[clave] ?? 'ausente';
  const nota = (clave: string) => (completados.has(clave) ? 'Completado por la PWA: el origen no lo traía' : null);
  const exif = original?.exif ?? null;
  const escrito = m?.exif_escrito;
  const filas: FilaCaptura[] = [];

  filas.push({
    clave: 'via',
    etiqueta: 'Cómo se tomó',
    valor: m ? (m.via === 'camara' ? 'Cámara en vivo en la PWA' : 'Archivo elegido en la galería (modo demo)') : 'No declarado',
    procedencia: null,
    nota: m?.escenario_demo ? `Escenario de demostración «${m.escenario_demo}»` : null,
    alerta: false,
  });
  filas.push({
    clave: 'capturado_en',
    etiqueta: 'Fecha y hora de captura',
    valor: reporte.capturadoEn ? formatearFechaHora(reporte.capturadoEn) : 'No declarada',
    procedencia: proc('capturado_en'),
    nota: nota('capturado_en') ?? 'Hora del dispositivo: una señal, no un hecho. La probatoria es la de recepción.',
    alerta: completados.has('capturado_en'),
  });

  const distancia = original?.distanciaExifM ?? null;
  const lejos = distancia !== null && distancia > umbralDistanciaM(reporte.precisionGpsM);
  filas.push({
    clave: 'ubicacion',
    etiqueta: 'Ubicación',
    valor: unir(
      reporte.precisionGpsM !== null ? `Precisión ± ${formatearNumero(reporte.precisionGpsM, 0)} m` : 'Sin precisión declarada',
      escrito ? (escrito.gps ? 'el JPEG lleva GPS' : 'el JPEG no lleva GPS') : null,
    ),
    procedencia: proc('ubicacion'),
    nota:
      unir(
        nota('ubicacion'),
        distancia !== null
          ? `El GPS del EXIF está a ${formatearNumero(distancia, 0)} m de la ubicación del reporte${lejos ? ': más de lo que explica la precisión' : ''}`
          : null,
      ) || null,
    alerta: lejos || completados.has('ubicacion'),
  });

  const marca = unir(escrito?.make, escrito?.model) || unir(exif?.make, exif?.model) || null;
  const coincideMarca = !escrito?.make || !exif?.make || escrito.make === exif.make;
  filas.push({
    clave: 'marca',
    etiqueta: 'Marca y modelo',
    valor: marca ?? 'No disponible',
    procedencia: proc('make'),
    nota: coincideMarca ? nota('make') : `El EXIF analizado dice «${unir(exif?.make, exif?.model)}»: no coincide con lo declarado`,
    alerta: !coincideMarca,
  });
  const orientacion = escrito?.orientation ?? exif?.orientation ?? null;
  filas.push({
    clave: 'orientacion',
    etiqueta: 'Orientación',
    valor: orientacion !== null ? (ORIENTACION[orientacion] ?? `EXIF ${orientacion}`) : 'No disponible',
    procedencia: proc('orientacion'),
    nota: nota('orientacion'),
    alerta: false,
  });
  filas.push({
    clave: 'software',
    etiqueta: 'Software que escribió el JPEG',
    valor: escrito?.software ?? exif?.software ?? 'No disponible',
    procedencia: escrito?.software ? 'generado' : exif?.software ? 'exif_archivo' : null,
    nota: null,
    alerta: false,
  });
  if (m) {
    filas.push({
      clave: 'dispositivo',
      etiqueta: 'Dispositivo',
      valor: unir(m.dispositivo.plataforma, m.dispositivo.modelo, m.dispositivo.movil === true ? 'móvil' : m.dispositivo.movil === false ? 'escritorio' : null) || 'No declarado',
      procedencia: null,
      nota: 'Declarado por el navegador (Client Hints), sin el User-Agent completo',
      alerta: false,
    });
  }
  if (m?.camara) {
    filas.push({
      clave: 'camara',
      etiqueta: 'Cámara',
      valor: unir(
        `${m.camara.ancho_px} × ${m.camara.alto_px} px`,
        m.camara.fps ? `${formatearNumero(m.camara.fps, 0)} fps` : null,
        m.camara.facing_mode === 'environment' ? 'cámara trasera' : m.camara.facing_mode === 'user' ? 'cámara frontal' : null,
      ),
      procedencia: 'camara',
      nota: null,
      alerta: m.camara.facing_mode === 'user',
    });
  }
  if (m?.archivo) {
    filas.push({
      clave: 'archivo',
      etiqueta: 'Archivo de origen',
      valor: unir(
        MIME[m.archivo.mime_origen] ?? m.archivo.mime_origen,
        m.archivo.exif_presente ? 'traía EXIF' : 'sin EXIF',
        m.archivo.convertido ? 'convertido a JPEG en la PWA' : null,
      ),
      procedencia: 'exif_archivo',
      nota: null,
      alerta: !m.archivo.exif_presente,
    });
  }
  if (completados.size) {
    filas.push({
      clave: 'completados',
      etiqueta: 'Completado por la PWA',
      valor: [...completados].map((c) => CAMPO[c] ?? c).join(', '),
      procedencia: 'generado',
      nota: 'El origen no traía estos datos; la PWA los completó y lo declaró',
      alerta: true,
    });
  }
  if (original) {
    filas.push({
      clave: 'imagen',
      etiqueta: 'Imagen recibida',
      valor: unir(
        original.mime ? (MIME[original.mime] ?? original.mime) : null,
        original.anchoPx && original.altoPx ? `${original.anchoPx} × ${original.altoPx} px` : null,
        tamanoHumano(original.tamanoBytes),
      ),
      procedencia: 'servidor',
      nota: original.c2paPresente === true ? 'Trae credenciales de contenido C2PA' : original.c2paPresente === false ? 'Sin credenciales de contenido C2PA' : null,
      alerta: false,
    });
  }
  return filas;
}

export interface HuellaVista {
  readonly servidor: string;
  readonly cliente: string | null;
  readonly estado: 'coincide' | 'no_coincide' | 'sin_huella';
  readonly texto: string;
}

export function huellaEvidencia(o: EvidenciaOriginal): HuellaVista {
  if (o.hashCoincide === true) return { servidor: o.sha256, cliente: o.hashCliente ?? null, estado: 'coincide', texto: 'La huella del teléfono coincide con la del servidor' };
  if (o.hashCoincide === false) {
    return { servidor: o.sha256, cliente: o.hashCliente ?? null, estado: 'no_coincide', texto: 'La huella del teléfono NO coincide: el archivo cambió en el camino' };
  }
  return { servidor: o.sha256, cliente: o.hashCliente ?? null, estado: 'sin_huella', texto: 'El teléfono no declaró huella o aún no se cotejó' };
}

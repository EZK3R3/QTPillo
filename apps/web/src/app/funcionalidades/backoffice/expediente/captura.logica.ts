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
  generado: 'Completado por la aplicación',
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
  /** Nota visible bajo el valor: discrepancias y advertencias que nunca deben ocultarse. */
  readonly nota: string | null;
  /** Aclaración fija del dato, disponible desde el indicador de información; `null` si no aplica. */
  readonly ayuda: string | null;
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
  const nota = (clave: string) => (completados.has(clave) ? 'Datos completados por la aplicación porque no venían en el origen' : null);
  const exif = original?.exif ?? null;
  const escrito = m?.exif_escrito;
  const filas: FilaCaptura[] = [];

  filas.push({
    clave: 'via',
    etiqueta: 'Cómo se tomó',
    valor: m ? (m.via === 'camara' ? 'Cámara en vivo' : 'Archivo de galería') : 'No declarado',
    procedencia: null,
    nota: null,
    ayuda: null,
    alerta: false,
  });
  filas.push({
    clave: 'capturado_en',
    etiqueta: 'Hora informada por el dispositivo',
    valor: reporte.capturadoEn ? formatearFechaHora(reporte.capturadoEn) : 'No declarada',
    procedencia: proc('capturado_en'),
    nota: nota('capturado_en'),
    ayuda: 'Hora informada por el dispositivo; comparala con la hora de recepción del sistema.',
    alerta: completados.has('capturado_en'),
  });

  const distancia = original?.distanciaExifM ?? null;
  const lejos = distancia !== null && distancia > umbralDistanciaM(reporte.precisionGpsM);
  filas.push({
    clave: 'ubicacion',
    etiqueta: 'Ubicación',
    valor: escrito ? (escrito.gps ? 'La foto incluye ubicación' : 'La foto no incluye ubicación') : 'Sin información de ubicación en la foto',
    procedencia: proc('ubicacion'),
    nota:
      unir(
        nota('ubicacion'),
        distancia !== null ? `Difiere ${formatearNumero(distancia, 0)} m de la ubicación declarada${lejos ? ': más de lo que explica la precisión' : ''}` : null,
      ) || null,
    ayuda: reporte.precisionGpsM !== null ? `Margen de precisión de la ubicación: ± ${formatearNumero(reporte.precisionGpsM, 0)} m` : null,
    alerta: lejos || completados.has('ubicacion'),
  });

  const marca = unir(escrito?.make, escrito?.model) || unir(exif?.make, exif?.model) || null;
  const coincideMarca = !escrito?.make || !exif?.make || escrito.make === exif.make;
  filas.push({
    clave: 'marca',
    etiqueta: 'Marca y modelo',
    valor: marca ?? 'No disponible',
    procedencia: proc('make'),
    nota: coincideMarca ? nota('make') : 'Los datos detectados en el archivo no coinciden con los declarados',
    ayuda: null,
    alerta: !coincideMarca,
  });
  const orientacion = escrito?.orientation ?? exif?.orientation ?? null;
  filas.push({
    clave: 'orientacion',
    etiqueta: 'Orientación',
    valor: orientacion !== null ? (ORIENTACION[orientacion] ?? 'Orientación no reconocida') : 'No disponible',
    procedencia: proc('orientacion'),
    nota: nota('orientacion'),
    ayuda: null,
    alerta: false,
  });
  if (m) {
    filas.push({
      clave: 'dispositivo',
      etiqueta: 'Dispositivo',
      valor: unir(m.dispositivo.plataforma, m.dispositivo.modelo, m.dispositivo.movil === true ? 'móvil' : m.dispositivo.movil === false ? 'escritorio' : null) || 'No declarado',
      procedencia: null,
      nota: null,
      ayuda: 'Información comunicada por el navegador; no verifica por sí sola el dispositivo',
      alerta: false,
    });
  }
  if (m?.camara) {
    filas.push({
      clave: 'camara',
      etiqueta: 'Cámara',
      valor: m.camara.facing_mode === 'environment' ? 'cámara trasera' : m.camara.facing_mode === 'user' ? 'cámara frontal' : 'Cámara',
      procedencia: 'camara',
      nota: null,
      ayuda: null,
      alerta: m.camara.facing_mode === 'user',
    });
  }
  if (m?.archivo) {
    filas.push({
      clave: 'archivo',
      etiqueta: 'Archivo de origen',
      valor: `Foto seleccionada: ${MIME[m.archivo.mime_origen] ?? m.archivo.mime_origen} · ${
        m.archivo.exif_presente ? 'con' : 'sin'
      } metadatos de origen${m.archivo.convertido ? ' · convertida para enviarla' : ''}`,
      procedencia: 'exif_archivo',
      nota: null,
      ayuda: null,
      alerta: !m.archivo.exif_presente,
    });
  }
  if (completados.size) {
    filas.push({
      clave: 'completados',
      etiqueta: 'Datos completados por la aplicación',
      valor: [...completados].map((c) => CAMPO[c] ?? c).join(', '),
      procedencia: 'generado',
      nota: 'El origen no traía estos datos; la aplicación los completó y lo declaró',
      ayuda: null,
      alerta: true,
    });
  }
  if (original) {
    filas.push({
      clave: 'imagen',
      etiqueta: 'Imagen recibida',
      valor: unir(original.mime ? (MIME[original.mime] ?? original.mime) : null, tamanoHumano(original.tamanoBytes)),
      procedencia: 'servidor',
      nota: null,
      ayuda:
        original.c2paPresente === true
          ? 'Con credenciales de origen de contenido'
          : original.c2paPresente === false
            ? 'Sin credenciales de origen de contenido; su ausencia no prueba manipulación'
            : null,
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
  if (o.hashCoincide === true) return { servidor: o.sha256, cliente: o.hashCliente ?? null, estado: 'coincide', texto: 'coincide' };
  if (o.hashCoincide === false) {
    return { servidor: o.sha256, cliente: o.hashCliente ?? null, estado: 'no_coincide', texto: 'no coincide: detené la revisión y escalá' };
  }
  return { servidor: o.sha256, cliente: o.hashCliente ?? null, estado: 'sin_huella', texto: 'no hay comparación disponible' };
}

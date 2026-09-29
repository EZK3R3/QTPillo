import type {
  CapacidadOmitida,
  ContextoHecho,
  ExifSaneado,
  FuenteContexto,
  HechoVisual,
  MetadatosCaptura,
  Procedencia,
  RegionHecho,
} from './modelo';

/**
 * Lectores tolerantes de los JSONB del expediente (T14). Copian solo campos conocidos con su tipo: una forma
 * inesperada no rompe la pantalla, se presenta como «no disponible». Nunca devuelven coordenadas.
 */

type Objeto = Readonly<Record<string, unknown>>;

const esObjeto = (v: unknown): v is Objeto => !!v && typeof v === 'object' && !Array.isArray(v);
const texto = (v: unknown, max = 200): string | null => (typeof v === 'string' && v.trim() ? v.trim().slice(0, max) : null);
const numero = (v: unknown): number | null => (typeof v === 'number' && Number.isFinite(v) ? v : null);
const booleano = (v: unknown): boolean | null => (typeof v === 'boolean' ? v : null);

const PROCEDENCIAS: readonly Procedencia[] = ['camara', 'exif_archivo', 'gps_dispositivo', 'generado', 'manual'];
const CAMPOS = ['capturado_en', 'ubicacion', 'make', 'model', 'orientacion'] as const;
const CLASES = ['car', 'truck', 'bus', 'motorcycle', 'bicycle'] as const;
const MIMES = ['image/jpeg', 'image/png', 'image/webp', 'image/heic', 'image/heif'] as const;

function enumerado<T extends string>(v: unknown, valores: readonly T[]): T | null {
  return typeof v === 'string' && (valores as readonly string[]).includes(v) ? (v as T) : null;
}

/** 4 números en 0..1 con ancho y alto positivos, o `null`. */
export function leerCaja(v: unknown): [number, number, number, number] | null {
  if (!Array.isArray(v) || v.length !== 4 || !v.every((n) => typeof n === 'number' && Number.isFinite(n) && n >= 0 && n <= 1)) return null;
  const [x, y, w, h] = v as [number, number, number, number];
  return w > 0 && h > 0 ? [x, y, w, h] : null;
}

/**
 * `reportes.metadatos_captura` (metadatos_captura.v1). La base ya lo valida con su CHECK; aquí se copia campo a campo
 * y cualquier forma distinta en lo obligatorio (vía, campos) devuelve `null`.
 */
export function leerMetadatosCaptura(valor: unknown): MetadatosCaptura | null {
  if (!esObjeto(valor) || valor['version'] !== 1) return null;
  const via = enumerado(valor['via'], ['camara', 'galeria'] as const);
  const campos = esObjeto(valor['campos']) ? valor['campos'] : null;
  const capturado = enumerado(campos?.['capturado_en'], PROCEDENCIAS);
  const ubicacion = enumerado(campos?.['ubicacion'], PROCEDENCIAS);
  if (!via || !campos || !capturado || !ubicacion) return null;

  const camposLeidos: MetadatosCaptura['campos'] = { capturado_en: capturado, ubicacion };
  for (const clave of ['make', 'model', 'orientacion'] as const) {
    const p = enumerado(campos[clave], PROCEDENCIAS);
    if (p) (camposLeidos as Record<string, Procedencia>)[clave] = p;
  }
  const disp = esObjeto(valor['dispositivo']) ? valor['dispositivo'] : {};
  const exif = esObjeto(valor['exif_escrito']) ? valor['exif_escrito'] : {};
  const cam = esObjeto(valor['camara']) ? valor['camara'] : null;
  const arch = esObjeto(valor['archivo']) ? valor['archivo'] : null;
  const obj = esObjeto(valor['objetivo']) ? valor['objetivo'] : null;
  const bbox = leerCaja(obj?.['bbox']);
  const clase = enumerado(obj?.['clase'], CLASES);
  const mime = enumerado(arch?.['mime_origen'], MIMES);

  const salida: MetadatosCaptura = {
    version: 1,
    via,
    dispositivo: {
      ...(texto(disp['plataforma'], 40) ? { plataforma: texto(disp['plataforma'], 40) as string } : {}),
      ...(texto(disp['modelo'], 60) ? { modelo: texto(disp['modelo'], 60) as string } : {}),
      ...(booleano(disp['movil']) !== null ? { movil: disp['movil'] as boolean } : {}),
    },
    exif_escrito: {
      gps: exif['gps'] === true,
      ...(texto(exif['make'], 60) ? { make: texto(exif['make'], 60) as string } : {}),
      ...(texto(exif['model'], 60) ? { model: texto(exif['model'], 60) as string } : {}),
      ...(texto(exif['datetime_original'], 19) ? { datetime_original: texto(exif['datetime_original'], 19) as string } : {}),
      ...(numero(exif['orientation']) !== null ? { orientation: exif['orientation'] as number } : {}),
      ...(texto(exif['software'], 60) ? { software: texto(exif['software'], 60) as string } : {}),
    },
    campos: camposLeidos,
    campos_completados: Array.isArray(valor['campos_completados'])
      ? (valor['campos_completados'] as unknown[]).filter((c): c is (typeof CAMPOS)[number] => enumerado(c, CAMPOS) !== null)
      : [],
    ...(cam && numero(cam['ancho_px']) && numero(cam['alto_px'])
      ? {
          camara: {
            ancho_px: cam['ancho_px'] as number,
            alto_px: cam['alto_px'] as number,
            ...(numero(cam['fps']) !== null ? { fps: cam['fps'] as number } : {}),
            ...(enumerado(cam['facing_mode'], ['user', 'environment', 'left', 'right'] as const)
              ? { facing_mode: cam['facing_mode'] as 'user' | 'environment' | 'left' | 'right' }
              : {}),
          },
        }
      : {}),
    ...(arch && mime
      ? { archivo: { mime_origen: mime, exif_presente: arch['exif_presente'] === true, convertido: arch['convertido'] === true } }
      : {}),
    ...(texto(valor['escenario_demo'], 40) ? { escenario_demo: texto(valor['escenario_demo'], 40) as string } : {}),
    ...(obj && bbox && clase
      ? {
          objetivo: {
            bbox,
            clase,
            confianza: numero(obj['confianza']) ?? 0,
            detector: 'efficientdet-lite0' as const,
            seleccion: enumerado(obj['seleccion'], ['detector', 'tap'] as const) ?? 'detector',
          },
        }
      : {}),
  };
  return salida;
}

/** `evidencias.exif_saneado` sin coordenadas: solo si trae GPS. */
export function leerExif(valor: unknown): ExifSaneado | null {
  if (!esObjeto(valor)) return null;
  const exif: ExifSaneado = {
    make: texto(valor['make'], 60),
    model: texto(valor['model'], 60),
    datetimeOriginal: texto(valor['datetime_original'], 25),
    orientation: numero(valor['orientation']),
    software: texto(valor['software'], 60),
    gps: numero(valor['gps_lat']) !== null && numero(valor['gps_lon']) !== null,
  };
  return Object.values(exif).some((v) => v !== null && v !== false) ? exif : null;
}

/** Coordenadas del EXIF saneado (solo para calcular una distancia; nunca salen del servicio). */
export function coordenadasExif(valor: unknown): { readonly lat: number; readonly lon: number } | null {
  if (!esObjeto(valor)) return null;
  const lat = numero(valor['gps_lat']);
  const lon = numero(valor['gps_lon']);
  return lat !== null && lon !== null && Math.abs(lat) <= 90 && Math.abs(lon) <= 180 ? { lat, lon } : null;
}

/** Distancia de gran círculo (haversine) en metros. */
export function distanciaMetros(a: { lat: number; lon: number }, b: { lat: number; lon: number }): number {
  const R = 6_371_000;
  const rad = (g: number) => (g * Math.PI) / 180;
  const dLat = rad(b.lat - a.lat);
  const dLon = rad(b.lon - a.lon);
  const h = Math.sin(dLat / 2) ** 2 + Math.cos(rad(a.lat)) * Math.cos(rad(b.lat)) * Math.sin(dLon / 2) ** 2;
  return 2 * R * Math.asin(Math.min(1, Math.sqrt(h)));
}

/** `c2pa.presente` de la evidencia (null si no se evaluó). */
export function leerC2pa(valor: unknown): boolean | null {
  return esObjeto(valor) ? booleano(valor['presente']) : null;
}

/** Fila de `contexto_reporte` (sin coordenadas) → vista. */
export function leerContexto(fila: Objeto | null): ContextoHecho | null {
  if (!fila) return null;
  const clima = esObjeto(fila['clima']) ? fila['clima'] : null;
  const osm = esObjeto(fila['osm_tags']) ? fila['osm_tags'] : null;
  const fuentes: FuenteContexto[] = Array.isArray(fila['fuentes'])
    ? (fila['fuentes'] as unknown[]).filter(esObjeto).map((f) => ({
        nombre: texto(f['nombre'], 40) ?? 'fuente',
        estado: texto(f['estado'], 20) ?? 'desconocido',
        proveedor: texto(f['proveedor'], 40),
      }))
    : [];
  return {
    direccion: texto(fila['direccion_aproximada']),
    barrio: texto(fila['barrio'], 80),
    comuna: texto(fila['comuna'], 80),
    horaLocal: texto(fila['hora_local'], 8),
    instante: texto(fila['instante_objetivo'], 40),
    esDiaHabil: booleano(fila['es_dia_habil']),
    esFestivo: booleano(fila['es_festivo']),
    posicionSol: texto(fila['posicion_sol'], 20),
    elevacionSolarDeg: numero(fila['elevacion_solar_deg']),
    clima: clima
      ? { codigo: numero(clima['weather_code']), nubosidad: numero(clima['cloud_cover']), precipitacionMm: numero(clima['precipitation']) }
      : null,
    via: osm ? { nombre: texto(osm['name'], 80), tipo: texto(osm['highway'], 40), superficie: texto(osm['surface'], 40) } : null,
    fuentes,
    origenDato: fila['origen_dato'] === 'simulado' ? 'simulado' : 'real',
    // Sin transformación: se pasa íntegro (sin recorte ni corrección). Solo `null`/vacío/solo-espacios → `null`.
    // No se usa `texto()` porque recorta a 200; el relato puede llegar a 500 en captura.
    relatoCiudadano: typeof fila['descripcion_ciudadano'] === 'string' && fila['descripcion_ciudadano'].trim() !== '' ? fila['descripcion_ciudadano'] : null,
  };
}

export function leerCapacidades(valor: unknown): CapacidadOmitida[] {
  if (!Array.isArray(valor)) return [];
  return valor
    .filter(esObjeto)
    .map((c) => ({ capacidad: texto(c['capacidad'], 60) ?? '', motivo: texto(c['motivo'], 60) ?? '' }))
    .filter((c) => c.capacidad);
}

export interface FilaHecho {
  readonly id: string;
  readonly clave: string;
  readonly valor_texto: string | null;
  readonly valor_numero: number | null;
  readonly valor_booleano: boolean | null;
  readonly confianza: number;
  readonly indeterminado: boolean;
  readonly orden: number;
  readonly hechos_evidencias?: readonly {
    readonly evidencia_id: string;
    readonly descripcion: string;
    readonly bbox_x: number;
    readonly bbox_y: number;
    readonly bbox_ancho: number;
    readonly bbox_alto: number;
  }[];
}

/** Hechos visuales con sus regiones y las clasificaciones que sustentan (`clasificacion_hechos`). */
export function leerHechos(
  filas: readonly FilaHecho[],
  enlaces: readonly { readonly clasificacion_id: string; readonly hecho_id: string }[],
): HechoVisual[] {
  const porHecho = new Map<string, string[]>();
  for (const e of enlaces) porHecho.set(e.hecho_id, [...(porHecho.get(e.hecho_id) ?? []), e.clasificacion_id]);
  return [...filas]
    .sort((a, b) => a.orden - b.orden)
    .map((f) => ({
      id: f.id,
      clave: f.clave,
      valor: f.indeterminado ? null : (f.valor_texto ?? f.valor_numero ?? f.valor_booleano ?? null),
      indeterminado: f.indeterminado,
      confianza: f.confianza,
      regiones: (f.hechos_evidencias ?? [])
        .map((r): RegionHecho | null => {
          const bbox = leerCaja([r.bbox_x, r.bbox_y, r.bbox_ancho, r.bbox_alto]);
          return bbox ? { evidenciaId: r.evidencia_id, descripcion: r.descripcion.slice(0, 200), bbox } : null;
        })
        .filter((r): r is RegionHecho => r !== null),
      clasificaciones: porHecho.get(f.id) ?? [],
    }));
}

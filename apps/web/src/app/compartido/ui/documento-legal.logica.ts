import { anclasDeTitulos, parsearMarkdown, textoPlano } from './markdown-seguro.component';

/**
 * Documento legal publicado (términos, política de privacidad, derechos de autor, declaración de accesibilidad). El
 * texto vive en el código con su versión y su huella fijadas por spec: cambiar el texto sin cambiar la versión y la
 * huella rompe la prueba del documento.
 */
export interface DocumentoLegal {
  /** Identificador estable en minúsculas y guiones (`terminos`, `politica-privacidad`); prefija las anclas. */
  readonly id: string;
  /** Nombre del documento; la página lo usa como `h1`. */
  readonly titulo: string;
  /** Versión publicada (p. ej. `2026-09-v1`). */
  readonly version: string;
  /** Fecha de entrada en vigor, `AAAA-MM-DD`: fecha civil en Colombia, sin hora ni zona. */
  readonly vigenteDesde: string;
  /** «Lo esencial»: frases cortas en lectura fácil, en orden. */
  readonly esencial: readonly string[];
  /**
   * Texto completo en el subconjunto de `qx-markdown` (`##`, `###`, párrafos, listas, `**negrita**` y enlaces
   * `https://`). La huella se calcula sobre este texto exacto.
   */
  readonly contenido: string;
}

/** Entrada del índice: el id del título (el mismo que le pone `qx-markdown`) y su texto. */
export interface EntradaIndice {
  readonly id: string;
  readonly texto: string;
}

/** Estado de la huella en pantalla. */
export type EstadoHuella = 'calculando' | 'lista' | 'no_disponible';

/**
 * Índice navegable: los títulos de nivel 2 del contenido, en orden, con los ids que `qx-markdown` les pone cuando
 * recibe el id del documento como `prefijoAnclas`.
 */
export function indiceDocumento(documento: Pick<DocumentoLegal, 'id' | 'contenido'>): EntradaIndice[] {
  const bloques = parsearMarkdown(documento.contenido);
  const anclas = anclasDeTitulos(bloques, documento.id);
  return bloques.flatMap((bloque, i) => {
    const id = anclas[i];
    return bloque.tipo === 'titulo' && bloque.nivel === 2 && id ? [{ id, texto: textoPlano(bloque.contenido) }] : [];
  });
}

const FECHA_CIVIL = /^(\d{4})-(\d{2})-(\d{2})$/;
const FORMATO_FECHA = new Intl.DateTimeFormat('es-CO', { day: 'numeric', month: 'long', year: 'numeric', timeZone: 'UTC' });

/**
 * `AAAA-MM-DD` → «26 de septiembre de 2026». Es una fecha civil: se arma en UTC y se formatea en UTC para que ninguna
 * zona horaria la corra al día anterior. Un texto que no es una fecha real se devuelve tal cual.
 */
export function fechaVigencia(fecha: string): string {
  const partes = FECHA_CIVIL.exec(fecha.trim());
  if (!partes) return fecha;
  const [anio, mes, dia] = [Number(partes[1]), Number(partes[2]), Number(partes[3])];
  const instante = new Date(Date.UTC(anio, mes - 1, dia));
  const real = instante.getUTCFullYear() === anio && instante.getUTCMonth() === mes - 1 && instante.getUTCDate() === dia;
  return real ? FORMATO_FECHA.format(instante) : fecha;
}

/** Lo que la huella necesita de WebCrypto (inyectable en las pruebas). */
export type ResumenCriptografico = Pick<SubtleCrypto, 'digest'>;

/**
 * Huella SHA-256 en hexadecimal minúsculo de la codificación UTF-8 del texto exacto: la misma que da
 * `createHash('sha256').update(texto, 'utf8')` de `node:crypto`. `null` si el navegador no ofrece WebCrypto (contexto
 * no seguro), que es lo que representa `sutil = null`.
 */
export async function huellaSha256(
  texto: string,
  sutil: ResumenCriptografico | null = globalThis.crypto?.subtle ?? null,
): Promise<string | null> {
  if (!sutil) return null;
  const resumen = await sutil.digest('SHA-256', new TextEncoder().encode(texto));
  return Array.from(new Uint8Array(resumen), (byte) => byte.toString(16).padStart(2, '0')).join('');
}

/**
 * Dirección de un ancla dentro de la página actual: la ruta de la app sin su fragmento, más `#id`. Nunca un `#id`
 * suelto: con `<base href="/">` el navegador lo resolvería contra la raíz del sitio.
 */
export function urlConAncla(rutaActual: string, id: string): string {
  const [sinFragmento = ''] = rutaActual.split('#', 1);
  const ruta = sinFragmento.startsWith('/') ? sinFragmento : `/${sinFragmento}`;
  return `${ruta}#${id}`;
}

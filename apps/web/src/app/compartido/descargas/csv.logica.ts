/**
 * CSV (RFC 4180) para las descargas del backoffice: celdas a salvo de fórmulas, cabecera de metadatos comentada con
 * `#`, CRLF entre líneas y BOM UTF-8 para que las hojas de cálculo lean las tildes. Funciones puras.
 */

/** Valor de una celda: texto, número o vacío. */
export type ValorCsv = string | number | null | undefined;

/** Marca de orden de bytes UTF-8 (U+FEFF) al inicio del archivo: las hojas de cálculo leen así las tildes. */
export const BOM = String.fromCharCode(0xfeff);

/** Inicio de texto que una hoja de cálculo interpretaría como fórmula (inyección CSV). */
const INICIO_FORMULA = /^[=+\-@\t\r]/;

/**
 * Celda CSV (RFC 4180) a salvo de fórmulas: un texto que empieza por `=`, `+`, `-`, `@`, tabulador o retorno de carro
 * se antepone con `'`; con comas, comillas o saltos de línea va entre comillas dobles (las internas se duplican). Un
 * número se escribe tal cual (un número negativo no es una fórmula); vacío, `null`, `undefined` o un número no finito
 * dejan la celda vacía.
 */
export function celdaCsv(valor: ValorCsv): string {
  if (valor === null || valor === undefined) return '';
  if (typeof valor === 'number') return Number.isFinite(valor) ? String(valor) : '';
  const seguro = INICIO_FORMULA.test(valor) ? `'${valor}` : valor;
  return /[",\n\r]/.test(seguro) ? `"${seguro.replace(/"/g, '""')}"` : seguro;
}

/**
 * Línea de metadatos: una sola celda `# texto`, con los saltos de línea del texto convertidos en espacios y pasada por
 * `celdaCsv` (con comas o comillas va entre comillas dobles y no se parte en columnas).
 */
export function lineaMetadatos(texto: string): string {
  return celdaCsv(`# ${texto.replace(/[\r\n]+/g, ' ')}`);
}

/**
 * Documento CSV completo: BOM, las líneas de metadatos (`# …`), la cabecera y una línea por fila, separadas por CRLF y
 * terminado en CRLF. Cada celda pasa por `celdaCsv` (también la cabecera).
 */
export function construirCsv(cabecera: readonly ValorCsv[], filas: readonly (readonly ValorCsv[])[], metadatos: readonly string[] = []): string {
  const linea = (celdas: readonly ValorCsv[]) => celdas.map(celdaCsv).join(',');
  return `${BOM}${[...metadatos.map(lineaMetadatos), linea(cabecera), ...filas.map(linea)].join('\r\n')}\r\n`;
}

/**
 * Nombre de archivo seguro para la descarga: minúsculas sin tildes, solo `[a-z0-9._-]`, sin separadores repetidos y con
 * la extensión `.csv`. Vacío → `datos.csv`.
 */
export function nombreSeguroCsv(nombre: string): string {
  const base = nombre
    .normalize('NFD')
    .replace(/\p{M}/gu, '')
    .toLowerCase()
    .replace(/\.csv$/, '')
    .replace(/[^a-z0-9._-]+/g, '-')
    .replace(/-{2,}/g, '-')
    .replace(/^[-.]+|[-.]+$/g, '');
  return `${base || 'datos'}.csv`;
}

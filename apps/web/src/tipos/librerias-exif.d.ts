/*
 * Declaraciones mínimas de las librerías EXIF de la captura (T10). `piexifjs` no publica tipos y el build `lite` de
 * `exifr` se importa por ruta de archivo (`dist/lite.esm.mjs`), que su `index.d.ts` no cubre. Solo se declara lo que se
 * usa; los módulos se cargan con `import()` dentro de la captura.
 */
declare module 'piexifjs' {
  const piexif: unknown;
  export default piexif;
}

declare module 'exifr/dist/lite.esm.mjs' {
  export function parse(entrada: ArrayBuffer | Uint8Array | Blob, opciones?: Record<string, unknown>): Promise<Record<string, unknown> | undefined>;
  const exifr: { parse: typeof parse };
  export default exifr;
}

# Artefactos generados

`database.types.ts` se generó el 2026-09-10 desde el proyecto real `qtpillo-development`, para los esquemas `public` y `antifraude`, mediante `supabase gen types --linked --lang typescript --schema public --schema antifraude`. No contiene credenciales. Registrar la salida en UTF-8 y comprobar el código de salida antes de reemplazar el archivo.

`ts/` contiene los tipos TypeScript de los JSON Schema que consume el front. Se regeneran desde la raíz del monorepo con `pnpm contracts:ts` (`packages/contracts/scripts/generar_ts.mjs`, json-schema-to-typescript); `pnpm contracts:ts <esquema>` genera cualquier esquema de `schemas/` por nombre y `--todos` los genera todos. El archivo generado no se edita a mano: se cambia el JSON Schema y se regenera; la salida es determinista y se commitea. Tipos publicados: `ts/ingesta_reporte.v1.ts` → `IngestaReporteV1`.

La carpeta `py/` se incorporará con el generador Pydantic (datamodel-code-generator) en el change de la API. No escribir tipos a mano, generar desde stubs ni publicar archivos vacíos.

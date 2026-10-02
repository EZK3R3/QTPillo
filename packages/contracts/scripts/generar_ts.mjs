// Genera packages/contracts/generated/ts/<esquema>.ts desde packages/contracts/schemas/<esquema>.json
// con json-schema-to-typescript. Uso (desde la raiz del monorepo):
//   pnpm contracts:ts                       -> regenera los esquemas publicados en PUBLICADOS
//   pnpm contracts:ts ingesta_reporte.v1    -> regenera solo los nombres indicados (sin .json)
//   pnpm contracts:ts --todos               -> genera todos los esquemas del directorio
// La salida es determinista (sin fechas ni rutas absolutas): ejecutarlo dos veces no cambia el diff.
import { mkdir, readdir, readFile, writeFile } from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { compile } from "json-schema-to-typescript";

const RAIZ = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const SCHEMAS = path.join(RAIZ, "schemas");
const SALIDA = path.join(RAIZ, "generated", "ts");

// Esquemas cuyo tipo TS se commitea (consumidores del front). Anadir aqui cada esquema
// que la PWA o el backoffice importen; el resto se genera bajo demanda por nombre.
const PUBLICADOS = [
  "problema.v1",
  "recibo_original.v1",
  "reporte_creado.v1",
  "url_evidencia.v1",
  "decision_solicitud.v1",
  "decision_registrada.v1",
  "verificacion_expediente.v1",
  "detecciones.v1",
  "evaluacion_corrida.v1",
  "senal_detalle.v1",
  "resultado_antifraude.v1",
  "score_card.v3",
  "pipeline.v1",
  "benchmark_reporte.v1",
  "ingesta_reporte.v1",
  "ingesta_clip.v1",
  "recibo_clip_original.v1",
  "limites_clip.v1",
  "limites_ingesta.v1",
  "mapa_calor.v1",
  "metas_reto.v1",
  "expediente_integracion.v1",
  "listado_reportes.v1",
  "estadisticas_integracion.v1",
  "decision_integracion.v1",
  "aviso_decision.v1",
  "escenario_integracion.v1",
  "integracion_demo.v1",
  "metadatos_captura.v1",
  "metricas_operacion.v1",
  "estadisticas_publicas.v1",
  "eventos_uso.v1",
  "metricas_uso.v1",
  "asistente_consulta.v1",
  "asistente_evento.v1",
  "territorios_geojson.v1",
  "mapa_territorial.v1",
  "detalle_territorial.v1",
  "resumen_territorial.v1",
  "metricas_evaluacion_continua.v1",
  "metricas_impacto.v1",
  "voz_solicitud.v1",
  "voz_estado.v1",
  "retroalimentacion_solicitud.v1",
  "retroalimentacion_expediente.v1",
  "metricas_retroalimentacion.v1",
  "casos_parecidos.v1",
  "neurocnt_casos_referencia.v1",
  "metricas_concordancia_evaluador.v1",
  "preferencia_entrenamiento.v1",
  "oauth_transaccion.v1",
];

const BANNER = [
  "/* eslint-disable */",
  "/**",
  " * Archivo GENERADO por packages/contracts/scripts/generar_ts.mjs (pnpm contracts:ts).",
  " * No editar a mano: cambiar el JSON Schema en packages/contracts/schemas/ y regenerar.",
  " */",
].join("\n");

async function nombresSolicitados(args) {
  if (args.includes("--todos")) {
    const archivos = await readdir(SCHEMAS);
    return archivos.filter((a) => a.endsWith(".json")).map((a) => a.slice(0, -".json".length)).sort();
  }
  const nombres = args.filter((a) => !a.startsWith("--")).map((a) => a.replace(/\.json$/, ""));
  return nombres.length ? nombres : PUBLICADOS;
}

async function generar(nombre) {
  const origen = path.join(SCHEMAS, `${nombre}.json`);
  const schema = JSON.parse(await readFile(origen, "utf8"));
  if (schema.title !== nombre) {
    throw new Error(`${nombre}.json: title '${schema.title}' no coincide con el nombre del archivo`);
  }
  const ts = await compile(schema, nombre, {
    cwd: SCHEMAS,
    bannerComment: BANNER,
    additionalProperties: false,
    // minItems/maxItems se validan en runtime (Pydantic/JSON Schema); en TS un array simple
    // evita tuplas de 1|2|3 elementos que la PWA no puede construir incrementalmente.
    ignoreMinAndMaxItems: true,
    strictIndexSignatures: true,
    unknownAny: true,
    declareExternallyReferenced: true,
    style: { semi: true, singleQuote: false, printWidth: 110 },
  });
  await mkdir(SALIDA, { recursive: true });
  const destino = path.join(SALIDA, `${nombre}.ts`);
  await writeFile(destino, ts, "utf8");
  return path.relative(RAIZ, destino).replaceAll(path.sep, "/");
}

const nombres = await nombresSolicitados(process.argv.slice(2));
for (const nombre of nombres) {
  console.log(`generado ${await generar(nombre)}`);
}

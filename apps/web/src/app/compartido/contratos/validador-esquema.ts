import { Validator, type OutputUnit, type Schema } from '@cfworker/json-schema';

/**
 * Validación de JSON Schema (draft 2020-12) en el navegador con `@cfworker/json-schema`: sin `eval` ni
 * `new Function`, así la CSP sigue sin `unsafe-eval` (DA-29). Los esquemas son los mismos archivos de
 * `packages/contracts/schemas/` (fuente única, DA-26) y cada uno se carga con `import()` solo cuando una
 * pantalla lo necesita. La base sigue siendo quien decide: aquí solo se evita una llamada que fallaría.
 * Las respuestas de la API de custodia (`url_evidencia.v1`, `decision_registrada.v1`): en ejecución la web las comprueba
 * con las guardas síncronas de `compartido/clientes/api-custodia.logica.ts` y no las valida aquí; están disponibles para
 * validarlas contra el JSON Schema completo, y `guardas-contrato.spec.ts` ata esas guardas (y las de
 * `captura/ingesta/ingesta-api.logica.ts`) a los esquemas y ejemplos de `packages/contracts`. Las salidas de
 * `metricas_operacion()`, `metricas_evaluacion_continua()`, `metricas_uso()`, `metricas_impacto()` (pestañas del backoffice),
 * `estadisticas_publicas()` (`/transparencia`) y las cuatro
 * del mapa territorial (`territorios_geojson()`, `mapa_territorial_reportes()`, `detalle_territorial_reportes()`,
 * `resumen_territorial_reportes()`) se validan
 * aquí antes de pintarlas, igual que la retroalimentación del expediente (la solicitud antes de enviarla y la lista al
 * leerla), los casos parecidos, la preferencia de entrenamiento, las métricas de retroalimentación y de concordancia y la
 * ficha integrada del vehículo (`ficha_integrada.v1`, respuesta de la API).
 */
export type NombreEsquema =
  | 'evaluacion_corrida.v1'
  | 'pipeline.v1'
  | 'pesos_senales.v2'
  | 'umbrales_senales.v1'
  | 'umbrales_score.v1'
  | 'limites_captura.v1'
  | 'limites_ingesta.v1'
  | 'mapa_calor.v1'
  | 'metas_reto.v1'
  | 'dataset_limites.v1'
  | 'url_evidencia.v1'
  | 'decision_registrada.v1'
  | 'integracion_demo.v1'
  | 'expediente_integracion.v1'
  | 'listado_reportes.v1'
  | 'decision_integracion.v1'
  | 'verificacion_expediente.v1'
  | 'estadisticas_integracion.v1'
  | 'metricas_operacion.v1'
  | 'metricas_evaluacion_continua.v1'
  | 'metricas_uso.v1'
  | 'metricas_impacto.v1'
  | 'estadisticas_publicas.v1'
  | 'territorios_geojson.v1'
  | 'mapa_territorial.v1'
  | 'detalle_territorial.v1'
  | 'resumen_territorial.v1'
  | 'retroalimentacion_solicitud.v1'
  | 'retroalimentacion_expediente.v1'
  | 'metricas_retroalimentacion.v1'
  | 'casos_parecidos.v1'
  | 'preferencia_entrenamiento.v1'
  | 'metricas_concordancia_evaluador.v1'
  | 'neurocnt_casos_referencia.v1'
  | 'ficha_integrada.v1';

export interface ErrorEsquema {
  /** JSON Pointer de la instancia (`/metas/0/objetivo`); `/` para la raíz. */
  readonly ruta: string;
  readonly mensaje: string;
}

export interface ResultadoEsquema {
  readonly valido: boolean;
  readonly errores: readonly ErrorEsquema[];
}

/** Errores que se conservan como máximo: suficientes para corregir, sin inundar la pantalla. */
export const MAXIMO_ERRORES = 20;

const DRAFT = '2020-12';

type Cargador = () => Promise<Schema>;

const esquemaDe = (modulo: { default: unknown }): Schema => modulo.default as Schema;

const CARGADORES: Readonly<Record<NombreEsquema, Cargador>> = {
  'evaluacion_corrida.v1': () => import('@contratos/schemas/evaluacion_corrida.v1.json').then(esquemaDe),
  'pipeline.v1': () => import('@contratos/schemas/pipeline.v1.json').then(esquemaDe),
  'pesos_senales.v2': () => import('@contratos/schemas/pesos_senales.v2.json').then(esquemaDe),
  'umbrales_senales.v1': () => import('@contratos/schemas/umbrales_senales.v1.json').then(esquemaDe),
  'umbrales_score.v1': () => import('@contratos/schemas/umbrales_score.v1.json').then(esquemaDe),
  'limites_captura.v1': () => import('@contratos/schemas/limites_captura.v1.json').then(esquemaDe),
  'limites_ingesta.v1': () => import('@contratos/schemas/limites_ingesta.v1.json').then(esquemaDe),
  'mapa_calor.v1': () => import('@contratos/schemas/mapa_calor.v1.json').then(esquemaDe),
  'metas_reto.v1': () => import('@contratos/schemas/metas_reto.v1.json').then(esquemaDe),
  'dataset_limites.v1': () => import('@contratos/schemas/dataset_limites.v1.json').then(esquemaDe),
  'url_evidencia.v1': () => import('@contratos/schemas/url_evidencia.v1.json').then(esquemaDe),
  'decision_registrada.v1': () => import('@contratos/schemas/decision_registrada.v1.json').then(esquemaDe),
  'integracion_demo.v1': () => import('@contratos/schemas/integracion_demo.v1.json').then(esquemaDe),
  'expediente_integracion.v1': () => import('@contratos/schemas/expediente_integracion.v1.json').then(esquemaDe),
  'listado_reportes.v1': () => import('@contratos/schemas/listado_reportes.v1.json').then(esquemaDe),
  'decision_integracion.v1': () => import('@contratos/schemas/decision_integracion.v1.json').then(esquemaDe),
  'verificacion_expediente.v1': () => import('@contratos/schemas/verificacion_expediente.v1.json').then(esquemaDe),
  'estadisticas_integracion.v1': () => import('@contratos/schemas/estadisticas_integracion.v1.json').then(esquemaDe),
  'metricas_operacion.v1': () => import('@contratos/schemas/metricas_operacion.v1.json').then(esquemaDe),
  'metricas_evaluacion_continua.v1': () => import('@contratos/schemas/metricas_evaluacion_continua.v1.json').then(esquemaDe),
  'metricas_uso.v1': () => import('@contratos/schemas/metricas_uso.v1.json').then(esquemaDe),
  'metricas_impacto.v1': () => import('@contratos/schemas/metricas_impacto.v1.json').then(esquemaDe),
  'estadisticas_publicas.v1': () => import('@contratos/schemas/estadisticas_publicas.v1.json').then(esquemaDe),
  'territorios_geojson.v1': () => import('@contratos/schemas/territorios_geojson.v1.json').then(esquemaDe),
  'mapa_territorial.v1': () => import('@contratos/schemas/mapa_territorial.v1.json').then(esquemaDe),
  'detalle_territorial.v1': () => import('@contratos/schemas/detalle_territorial.v1.json').then(esquemaDe),
  'resumen_territorial.v1': () => import('@contratos/schemas/resumen_territorial.v1.json').then(esquemaDe),
  'retroalimentacion_solicitud.v1': () => import('@contratos/schemas/retroalimentacion_solicitud.v1.json').then(esquemaDe),
  'retroalimentacion_expediente.v1': () => import('@contratos/schemas/retroalimentacion_expediente.v1.json').then(esquemaDe),
  'metricas_retroalimentacion.v1': () => import('@contratos/schemas/metricas_retroalimentacion.v1.json').then(esquemaDe),
  'casos_parecidos.v1': () => import('@contratos/schemas/casos_parecidos.v1.json').then(esquemaDe),
  'preferencia_entrenamiento.v1': () => import('@contratos/schemas/preferencia_entrenamiento.v1.json').then(esquemaDe),
  'metricas_concordancia_evaluador.v1': () => import('@contratos/schemas/metricas_concordancia_evaluador.v1.json').then(esquemaDe),
  'neurocnt_casos_referencia.v1': () => import('@contratos/schemas/neurocnt_casos_referencia.v1.json').then(esquemaDe),
  'ficha_integrada.v1': () => import('@contratos/schemas/ficha_integrada.v1.json').then(esquemaDe),
};

/**
 * Esquemas que otro referencia con `$ref` relativo; se registran en el validador del que los usa. Es un `Map`, no un
 * objeto literal, para que un nombre heredado de `Object.prototype` (`constructor`, `toString`) no encuentre nada.
 */
const DEPENDENCIAS: ReadonlyMap<NombreEsquema, readonly Cargador[]> = new Map<NombreEsquema, readonly Cargador[]>([
  ['pipeline.v1', [() => import('@contratos/schemas/senal_condicion.v1.json').then(esquemaDe)]],
]);

export const NOMBRES_ESQUEMA = Object.keys(CARGADORES) as readonly NombreEsquema[];

const validadores = new Map<NombreEsquema, Promise<Validator>>();
const esquemas = new Map<NombreEsquema, Promise<Schema>>();

/**
 * Promesa memorizada por esquema en `memoria`, la misma para `cargarEsquema` y `validadorDe`. Solo admite claves propias
 * de `CARGADORES`: cualquier otro nombre, también uno heredado de `Object.prototype` (`toString`, `constructor`), se
 * rechaza como promesa con «Esquema desconocido», sin llamar a `crear` ni tocar la memoria. Las llamadas simultáneas
 * comparten la promesa pendiente; si falla, la entrada se borra y el siguiente intento vuelve a crear.
 */
export function memorizarPorEsquema<T>(
  memoria: Map<NombreEsquema, Promise<T>>,
  nombre: NombreEsquema,
  crear: (nombre: NombreEsquema) => Promise<T>,
): Promise<T> {
  if (!Object.hasOwn(CARGADORES, nombre)) return Promise.reject(new Error(`Esquema desconocido: ${String(nombre)}`));
  let pendiente = memoria.get(nombre);
  if (!pendiente) {
    pendiente = crear(nombre).catch((error: unknown) => {
      memoria.delete(nombre);
      throw error;
    });
    memoria.set(nombre, pendiente);
  }
  return pendiente;
}

/** Carga cruda y memorizada del JSON Schema (sin armar el validador); si falla, el siguiente intento vuelve a cargar. */
export function cargarEsquema(nombre: NombreEsquema): Promise<Schema> {
  return memorizarPorEsquema(esquemas, nombre, (clave) => CARGADORES[clave]());
}

/** Esquema principal y las dependencias directas que su `$ref` relativo necesita. */
export interface EsquemaConDependencias {
  readonly principal: Schema;
  readonly dependencias: readonly Schema[];
}

/** Entrega el schema crudo y sus dependencias directas (`DEPENDENCIAS`) sin construir el validador. */
export async function cargarEsquemaConDependencias(nombre: NombreEsquema): Promise<EsquemaConDependencias> {
  const [principal, ...dependencias] = await Promise.all([
    cargarEsquema(nombre),
    ...(DEPENDENCIAS.get(nombre) ?? []).map((cargar) => cargar()),
  ]);
  return { principal, dependencias };
}

async function construir(nombre: NombreEsquema): Promise<Validator> {
  const { principal, dependencias } = await cargarEsquemaConDependencias(nombre);
  const validador = new Validator(principal, DRAFT, false);
  for (const dependencia of dependencias) validador.addSchema(dependencia);
  return validador;
}

/** Validador memorizado por esquema; si la carga o la construcción fallan, el siguiente intento vuelve a construir. */
export function validadorDe(nombre: NombreEsquema): Promise<Validator> {
  return memorizarPorEsquema(validadores, nombre, construir);
}

/**
 * Palabras clave cuyo error solo envuelve a otro más concreto («Property X does not match schema»,
 * «Items did not match schema», «A subschema had errors», «False boolean schema»): se omiten y se conserva la hoja.
 */
const CONTENEDORES = new Set(['properties', 'items', 'prefixItems', '$ref', 'allOf', 'then', 'else', 'dependentSchemas', 'false']);

const escaparPuntero = (segmento: string): string => segmento.replace(/~/g, '~0').replace(/\//g, '~1');

/**
 * Salida de `@cfworker/json-schema` → `{ ruta, mensaje }` útil para corregir: solo hojas, sin duplicados y con
 * tope `MAXIMO_ERRORES`. Con `additionalProperties: false` la librería también marca como «adicional» toda
 * propiedad declarada que falló su propio esquema; esas se omiten y la propiedad realmente no permitida se
 * reporta en su propia ruta.
 */
export function traducirErrores(errores: readonly OutputUnit[]): ErrorEsquema[] {
  const hojas = errores.filter((e) => !CONTENEDORES.has(e.keyword));
  const conErrorPropio = new Set(hojas.filter((e) => e.keyword !== 'additionalProperties').map((e) => e.instanceLocation));
  const vistos = new Set<string>();
  const salida: ErrorEsquema[] = [];
  for (const error of hojas) {
    let ubicacion = error.instanceLocation;
    if (error.keyword === 'additionalProperties') {
      const propiedad = /Property "([^"]+)"/.exec(error.error)?.[1];
      if (propiedad !== undefined) {
        const hija = `${ubicacion}/${escaparPuntero(propiedad)}`;
        if (conErrorPropio.has(hija)) continue;
        ubicacion = hija;
      }
    }
    const ruta = ubicacion.replace(/^#/, '') || '/';
    const clave = `${ruta}\u0000${error.error}`;
    if (vistos.has(clave)) continue;
    vistos.add(clave);
    salida.push({ ruta, mensaje: error.error });
    if (salida.length >= MAXIMO_ERRORES) break;
  }
  return salida;
}

/** Valida `valor` contra el esquema `nombre`. Nunca lanza por un valor inválido: lo describe. */
export async function validarContraEsquema(nombre: NombreEsquema, valor: unknown): Promise<ResultadoEsquema> {
  const validador = await validadorDe(nombre);
  const resultado = validador.validate(valor);
  return { valido: resultado.valid, errores: resultado.valid ? [] : traducirErrores(resultado.errors) };
}

// ── Fragmentos ───────────────────────────────────────────────────────────────────────────

const desescaparPuntero = (segmento: string): string => segmento.replace(/~1/g, '/').replace(/~0/g, '~');

/**
 * Sub-esquema de `esquema` en el JSON Pointer `puntero` (RFC 6901: `''` es la raíz; `/properties/resultados/…`), listo
 * para validar por separado: copia los `$defs` de la raíz (y los suyos propios encima) para que sus `$ref`
 * `#/$defs/…` sigan resolviendo, y toma `$schema` e `$id` de la raíz para que un `$ref` relativo a otro archivo apunte
 * al mismo sitio (cada validador tiene su propio registro de esquemas). Lanza si el puntero no llega a un objeto.
 */
export function extraerFragmento(esquema: Schema, puntero: string): Schema {
  if (puntero !== '' && !puntero.startsWith('/')) throw new Error(`Puntero inválido: ${puntero}`);
  const destino = puntero
    .split('/')
    .slice(1)
    .map(desescaparPuntero)
    .reduce<unknown>(
      (actual, segmento) =>
        actual !== null && typeof actual === 'object' && Object.hasOwn(actual, segmento) ? (actual as Record<string, unknown>)[segmento] : undefined,
      esquema,
    );
  if (destino === null || typeof destino !== 'object' || Array.isArray(destino)) throw new Error(`Fragmento inexistente: ${puntero}`);
  const raiz = esquema as Record<string, unknown>;
  const propio = destino as Record<string, unknown>;
  const defs = { ...((raiz['$defs'] as Record<string, unknown> | undefined) ?? {}), ...((propio['$defs'] as Record<string, unknown> | undefined) ?? {}) };
  const fragmento: Record<string, unknown> = { ...propio, $defs: defs };
  for (const clave of ['$schema', '$id'] as const) {
    if (raiz[clave] !== undefined) fragmento[clave] = raiz[clave];
  }
  return fragmento as Schema;
}

const validadoresFragmento = new Map<string, Promise<Validator>>();

/**
 * Validador memorizado de un sub-bloque de un esquema (p. ej. `evaluacion_corrida.v1` en
 * `/properties/resultados/properties/recaptura_shadow`): sirve para validar solo el fragmento que se trajo de un JSON
 * grande. Nombre desconocido o puntero sin destino → promesa rechazada; si falla, el siguiente intento vuelve a construir.
 */
export function validadorDeFragmento(nombre: NombreEsquema, puntero: string): Promise<Validator> {
  if (!Object.hasOwn(CARGADORES, nombre)) return Promise.reject(new Error(`Esquema desconocido: ${String(nombre)}`));
  const clave = `${nombre}#${puntero}`;
  let pendiente = validadoresFragmento.get(clave);
  if (!pendiente) {
    pendiente = cargarEsquemaConDependencias(nombre)
      .then(({ principal, dependencias }) => {
        const validador = new Validator(extraerFragmento(principal, puntero), DRAFT, false);
        for (const dependencia of dependencias) validador.addSchema(dependencia);
        return validador;
      })
      .catch((error: unknown) => {
        validadoresFragmento.delete(clave);
        throw error;
      });
    validadoresFragmento.set(clave, pendiente);
  }
  return pendiente;
}

/** Valida `valor` contra el fragmento `puntero` del esquema `nombre`. Nunca lanza por un valor inválido: lo describe. */
export async function validarFragmento(nombre: NombreEsquema, puntero: string, valor: unknown): Promise<ResultadoEsquema> {
  const resultado = (await validadorDeFragmento(nombre, puntero)).validate(valor);
  return { valido: resultado.valid, errores: resultado.valid ? [] : traducirErrores(resultado.errors) };
}

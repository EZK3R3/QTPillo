import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';

import type { Page } from '@playwright/test';

import { IA, RECAPTURA_VARIADA, SPLICING } from '../../src/app/funcionalidades/backoffice/metricas/evaluacion/sombra.fixtures';
import { agregadosSinteticos, geojsonSintetico, type Args } from './mapa-territorial';

/**
 * Fixtures e2e de `/backoffice/metricas`, compartidos por `metricas.spec.ts`, `metricas-impacto.spec.ts`,
 * `metricas-operacion.spec.ts`, `institucional.spec.ts` y `produccion.spec.ts`: sesión sintética del validador o del
 * administrador (JWT sin firma válida que nunca llega a Supabase) e intercepción de PostgREST que responde cada lectura
 * con datos SINTÉTICOS para los argumentos pedidos y registra las RPC listadas (cualquier otra escritura o RPC se aborta).
 *
 * - Evaluación: `evaluaciones_ultima`/`evaluaciones_serie` con la corrida simulada; `evaluaciones_corridas` por rutas
 *   JSON del `payload` (benchmark: `<familia>:payload->resultados-><familia>`; detectores en sombra:
 *   `bloque:payload->resultados-><detector>_shadow` con `limit=1` y el filtro «no nulo» con `->>`), con un juego de
 *   corridas por origen; `metricas_evaluacion_continua` con el ejemplo válido del contrato (o 404 PGRST202 para probar el
 *   respaldo de Producción a `metricas_operacion`); metas del reto y las siete vistas en vivo.
 * - Operación y Uso: `metricas_operacion` y `metricas_uso` con los ejemplos válidos.
 * - Infracciones y ciudadanía: `metricas_impacto` con el ejemplo válido, el catálogo `infracciones` y el ranking por
 *   comunas (`territorios_geojson`, `mapa_territorial_reportes`) con los datos sintéticos del mapa territorial.
 * - Bandeja: «El piloto en cifras» (`estadisticas_publicas`) con el ejemplo válido de `estadisticas_publicas.v1`.
 *
 * Toda RPC de métricas responde con el origen, el periodo y la ciudad PEDIDOS (la base los repite; la pantalla falla
 * cerrada con `MET-CONTRATO` si no coinciden). Sin placas, identificadores de personas, coordenadas ni textos libres.
 */

export const RUTA_FIXTURE = resolve(process.cwd(), 'e2e', 'fixtures', 'evaluacion_corrida.simulada.json');
export const FIXTURE = JSON.parse(readFileSync(RUTA_FIXTURE, 'utf8')) as {
  ejecutada_en: string;
  origen_dato: string;
  dataset: { particion: string; version: string; hash: string };
  perfil_ejecucion_id: string;
  prompt_version: string | null;
  mvp: boolean;
  estado: string;
  herramienta: { nombre: string; version: string };
  resultados: Record<string, unknown>;
};

// ── Identificadores y datos sintéticos ────────────────────────────────────────────────────
export type Rol = 'validador' | 'administrador';
export type Origen = 'real' | 'simulado';
export const UID: Record<Rol, string> = { validador: '0e2e0000-0000-4000-8000-0000000000b1', administrador: '0e2e0000-0000-4000-8000-0000000000a1' };
export const CORRIDA_SIMULADA = '0e2e0000-0000-4000-8000-0000000000c1';
export const CORRIDA_REGISTRADA = '0e2e0000-0000-4000-8000-0000000000c2';
export const CORRIDA_SOMBRA_SIMULADA = '0e2e0000-0000-4000-8000-0000000000c3';

const b64url = (valor: unknown) => Buffer.from(JSON.stringify(valor)).toString('base64url');

/** Sesión con la forma que persiste supabase-js; el token es sintético y su firma no es válida. */
export function sesionSintetica(rol: Rol) {
  const ahora = Math.floor(Date.now() / 1000);
  const correo = `${rol}.sintetico@example.test`;
  const token = [
    b64url({ alg: 'HS256', typ: 'JWT' }),
    b64url({ sub: UID[rol], role: 'authenticated', aud: 'authenticated', is_anonymous: false, email: correo, iat: ahora, exp: ahora + 3600 }),
    Buffer.from('firma-sintetica').toString('base64url'),
  ].join('.');
  const user = {
    id: UID[rol],
    aud: 'authenticated',
    role: 'authenticated',
    email: correo,
    is_anonymous: false,
    app_metadata: { provider: 'email' },
    user_metadata: {},
    created_at: '2026-09-01T00:00:00Z',
  };
  return { access_token: token, token_type: 'bearer', expires_in: 3600, expires_at: ahora + 3600, refresh_token: 'refresco-sintetico', user };
}

/** Filas de `evaluaciones_ultima`/`evaluaciones_serie` para la corrida simulada (misma forma que la RPC). */
export function filasSimuladas(corridaId = CORRIDA_SIMULADA, ejecutadaEn = '2026-09-15T14:00:00Z') {
  const base = {
    corrida_id: corridaId,
    ejecutada_en: ejecutadaEn,
    origen_dato: 'simulado',
    particion: 'test',
    mvp: true,
    estado_corrida: 'completo',
    perfil_ejecucion_id: FIXTURE.perfil_ejecucion_id,
    perfil_clave: 'perfil-2026-09-v1',
    prompt_version: 'clasificacion-cnt.v1',
    dataset_version: 'ds-2026-09-v1',
    dataset_hash: FIXTURE.dataset.hash,
  };
  const fila = (familia: string, metrica: string, dimension_tipo: string, dimension_valor: string, valor: number | null, n: number) => ({
    ...base,
    familia,
    metrica,
    dimension_tipo,
    dimension_valor,
    valor,
    n,
  });
  return [
    fila('fraude', 'precision', 'categoria', 'recaptura', 0.8, 100),
    fila('fraude', 'recall', 'categoria', 'recaptura', 0.888889, 100),
    fila('fraude', 'f1', 'categoria', 'recaptura', 0.842105, 100),
    fila('fraude', 'precision', 'categoria', 'ia_generada', null, 100),
    fila('fraude', 'recall', 'categoria', 'ia_generada', 0, 100),
    fila('fraude', 'f1', 'categoria', 'ia_generada', 0, 100),
    fila('clasificacion', 'accuracy', 'codigo', 'C.02', 0.85, 20),
    fila('clasificacion', 'accuracy', 'codigo', 'C.14', 0.9, 10),
    fila('ocr', 'exactitud', 'total', 'total', 0.8, 30),
    fila('latencia', 'p50_ms', 'etapa', 'clasificacion_vlm', 900, 45),
    fila('latencia', 'p95_ms', 'etapa', 'clasificacion_vlm', 2500, 45),
    fila('latencia', 'p50_ms', 'total', 'total', 1800, 45),
    fila('latencia', 'p95_ms', 'total', 'total', 4200, 45),
    fila('integridad', 'tasa_integridad', 'total', 'total', 1, 45),
    fila('guardrails', 'tasa_deteccion', 'total', 'total', 0.95, 20),
    fila('guardrails', 'tasa_desviacion', 'total', 'total', 0.05, 20),
    fila('cobertura', 'tasa_real', 'total', 'total', 0, 45),
  ];
}

export const METAS_RETO = {
  version: 1,
  metas: [
    { familia: 'integridad', metrica: 'tasa_integridad', dimension_tipo: 'total', dimension_valor: 'total', objetivo: 1, sentido: 'mayor_mejor', fuente: 'modelo-datos.md: la meta de integridad es 100 %' },
    { familia: 'latencia', metrica: 'p95_ms', dimension_tipo: 'etapa', dimension_valor: 'clasificacion_vlm', objetivo: 5000, sentido: 'menor_mejor', fuente: null },
  ],
};

// ── Ejemplos de los contratos ────────────────────────────────────────────────────────────
const RAIZ_MONOREPO = resolve(process.cwd(), '..', '..');

/**
 * Instancia (`value`) del ejemplo de un contrato de `packages/contracts/examples/`: el válido por defecto, o el inválido
 * (el que la interfaz debe rechazar con fallo cerrado).
 */
export function valorEjemplo<T = Record<string, unknown>>(esquema: string, tipo: 'valido' | 'invalido' = 'valido'): T {
  const ejemplo = JSON.parse(readFileSync(resolve(RAIZ_MONOREPO, 'packages/contracts/examples', `${esquema}.${tipo}.json`), 'utf8')) as { value: T };
  return ejemplo.value;
}

/** Ciudades activas que devuelve `ciudades` a los filtros de las vistas (códigos DANE reales, sin datos de reportes). */
export const CIUDADES_ACTIVAS = [
  { codigo_dane: '11001', nombre: 'Bogotá' },
  { codigo_dane: '05001', nombre: 'Medellín' },
] as const;

/** Catálogo `infracciones` vigente (sintético) con los códigos del ejemplo de `metricas_impacto.v1`. */
export const INFRACCIONES_METRICAS: readonly { codigo: string; descripcion: string }[] = [
  { codigo: 'B.03', descripcion: 'Placa ilegible o adulterada (sintético)' },
  { codigo: 'C.02', descripcion: 'Estacionar en sitios prohibidos (sintético)' },
  { codigo: 'C.03', descripcion: 'Bloquear una calzada o intersección (sintético)' },
  { codigo: 'C.14', descripcion: 'Transitar en pico y placa (sintético)' },
  { codigo: 'C.24', descripcion: 'Conducir motocicleta sin casco (sintético)' },
];

/** Respuesta de una RPC de métricas: estado HTTP y cuerpo. */
export interface RespuestaRpcE2e {
  readonly status?: number;
  readonly cuerpo: unknown;
}

/** Eco de la petición que la base repite en cada respuesta de métricas: origen, periodo y ciudad pedidos. */
function ecoPeticion(argumentos: Record<string, unknown>) {
  return { origen: argumentos['p_origen'], desde: argumentos['p_desde'], hasta: argumentos['p_hasta'], ciudad_id: argumentos['p_ciudad_id'] ?? null };
}

/**
 * `metricas_operacion` como la base: el ejemplo válido de `metricas_operacion.v1` devolviendo el origen, el rango y la
 * ciudad pedidos (la base los repite; la pantalla rechaza otro origen).
 */
export function operacionComoLaBase(argumentos: Record<string, unknown>): RespuestaRpcE2e {
  return { cuerpo: { ...valorEjemplo<Record<string, unknown>>('metricas_operacion.v1'), ...ecoPeticion(argumentos) } };
}

/** `metricas_uso` como la base: el ejemplo válido de `metricas_uso.v1` con el rango pedido. */
export function usoComoLaBase(argumentos: Record<string, unknown>): RespuestaRpcE2e {
  return { cuerpo: { ...valorEjemplo<Record<string, unknown>>('metricas_uso.v1'), desde: argumentos['p_desde'], hasta: argumentos['p_hasta'] } };
}

/**
 * `metricas_evaluacion_continua` como la base: el ejemplo válido de `metricas_evaluacion_continua.v1` (18 reportes, 11
 * decididos, perfil con umbrales 40 y 70) con el origen, el periodo y la ciudad pedidos.
 */
export function continuaComoLaBase(argumentos: Record<string, unknown>): RespuestaRpcE2e {
  return { cuerpo: { ...valorEjemplo<Record<string, unknown>>('metricas_evaluacion_continua.v1'), ...ecoPeticion(argumentos) } };
}

/** `metricas_impacto` como la base: el ejemplo válido de `metricas_impacto.v1` con el origen, el periodo y la ciudad pedidos. */
export function impactoComoLaBase(argumentos: Record<string, unknown>): RespuestaRpcE2e {
  return { cuerpo: { ...valorEjemplo<Record<string, unknown>>('metricas_impacto.v1'), ...ecoPeticion(argumentos) } };
}

/** Lo que responde PostgREST cuando la función no existe en su caché de esquema (404 PGRST202). */
export function rpcInexistente(nombre: string): () => RespuestaRpcE2e {
  return () => ({
    status: 404,
    cuerpo: {
      code: 'PGRST202',
      details: `Searched for the function public.${nombre} with parameters p_desde, p_hasta, p_origen or with a single unnamed json/jsonb parameter, but no matches were found in the schema cache.`,
      hint: null,
      message: `Could not find the function public.${nombre}(p_desde, p_hasta, p_origen) in the schema cache`,
    },
  });
}

// ── Corridas de evaluación con payload (lecturas por ruta JSON) ─────────────────────────────

/** Corrida de `evaluaciones_corridas` con su procedencia y `payload.resultados` (lo que la base guarda). */
export interface CorridaPayload {
  readonly id: string;
  readonly ejecutada_en: string;
  readonly creado_en: string;
  readonly origen_dato: Origen;
  readonly particion: string;
  readonly dataset_version: string;
  readonly dataset_hash: string;
  readonly perfil_ejecucion_id: string;
  readonly herramienta: string;
  readonly herramienta_version: string;
  readonly mvp: boolean;
  readonly estado: string;
  readonly retirada_en: string | null;
  readonly resultados: Record<string, unknown>;
}

/** Bloques de los detectores en sombra con el origen dado: un bloque simulado nunca es oficial. */
export function bloquesSombra(origen: Origen): Record<string, unknown> {
  const oficialidad = origen === 'real' ? {} : { oficialidad: 'no_oficial', causas_no_oficialidad: ['origen_no_real'] };
  return {
    recaptura_shadow: { ...RECAPTURA_VARIADA, origen_dato: origen, ...oficialidad },
    ia_generada_shadow: { ...IA, origen_dato: origen, oficialidad: 'no_oficial', causas_no_oficialidad: ['origen_no_real'] },
    splicing_shadow: { ...SPLICING, origen_dato: origen, ...oficialidad },
  };
}

/**
 * Corridas por defecto: con `simulado`, la corrida del benchmark (`evaluacion_corrida.simulada.json`, 15-sep) y una
 * corrida de los detectores en sombra (14-sep, más antigua: el benchmark de cada familia sale de la del 15); con `real`,
 * ninguna (el benchmark y la sombra dicen por qué no hay medición).
 */
export function corridasPorDefecto(): CorridaPayload[] {
  const benchmark: CorridaPayload = {
    id: CORRIDA_SIMULADA,
    ejecutada_en: FIXTURE.ejecutada_en,
    creado_en: '2026-09-15T18:31:00Z',
    origen_dato: 'simulado',
    particion: FIXTURE.dataset.particion,
    dataset_version: FIXTURE.dataset.version,
    dataset_hash: FIXTURE.dataset.hash,
    perfil_ejecucion_id: FIXTURE.perfil_ejecucion_id,
    herramienta: FIXTURE.herramienta.nombre,
    herramienta_version: FIXTURE.herramienta.version,
    mvp: FIXTURE.mvp,
    estado: FIXTURE.estado,
    retirada_en: null,
    resultados: FIXTURE.resultados,
  };
  const sombra: CorridaPayload = {
    ...benchmark,
    id: CORRIDA_SOMBRA_SIMULADA,
    ejecutada_en: '2026-09-14T12:00:00Z',
    creado_en: '2026-09-14T12:01:00Z',
    herramienta_version: '1.0.0',
    mvp: false,
    estado: 'incompleto',
    resultados: {
      fraude: [],
      clasificacion: [],
      ocr: null,
      latencias: [],
      integridad: null,
      guardrails: null,
      cobertura: null,
      ...bloquesSombra('simulado'),
      candidatos_excluidos: [{ candidato: 'turbolens', causa: 'terminos_no_verificados' }],
    },
  };
  return [benchmark, sombra];
}

/** Columnas de procedencia de una corrida (las que la pantalla pide junto a los bloques). */
function procedencia(c: CorridaPayload) {
  return {
    id: c.id,
    ejecutada_en: c.ejecutada_en,
    creado_en: c.creado_en,
    origen_dato: c.origen_dato,
    particion: c.particion,
    dataset_version: c.dataset_version,
    dataset_hash: c.dataset_hash,
    perfil_ejecucion_id: c.perfil_ejecucion_id,
    herramienta: c.herramienta,
    herramienta_version: c.herramienta_version,
    mvp: c.mvp,
    estado: c.estado,
  };
}

/** Valor de un filtro `eq.<v>` de PostgREST; `undefined` si no viaja. */
const eq = (url: URL, columna: string): string | undefined => url.searchParams.get(columna)?.replace(/^eq\./, '');

/** Alias `alias:payload->resultados->clave` de un `select` de PostgREST. */
function aliasesPayload(select: string): { alias: string; clave: string }[] {
  return select
    .split(',')
    .map((c) => /^(\w+):payload->resultados->(\w+)$/.exec(c.trim()))
    .filter((m): m is RegExpExecArray => m !== null)
    .map((m) => ({ alias: m[1]!, clave: m[2]! }));
}

// ── Opciones y registro ──────────────────────────────────────────────────────────────────

export interface OpcionesMetricas {
  /** Respuesta de `rpc/metricas_operacion` según sus argumentos; por defecto, `operacionComoLaBase`. */
  readonly operacion?: (argumentos: Record<string, unknown>) => RespuestaRpcE2e;
  /** Respuesta de `rpc/metricas_uso` según sus argumentos; por defecto, `usoComoLaBase`. */
  readonly uso?: (argumentos: Record<string, unknown>) => RespuestaRpcE2e;
  /** Respuesta de `rpc/metricas_evaluacion_continua`; por defecto, `continuaComoLaBase`. `rpcInexistente(…)` = 404 PGRST202. */
  readonly continua?: (argumentos: Record<string, unknown>) => RespuestaRpcE2e;
  /** Respuesta de `rpc/metricas_impacto`; por defecto, `impactoComoLaBase`. */
  readonly impacto?: (argumentos: Record<string, unknown>) => RespuestaRpcE2e;
  /** Corridas con payload que ve `evaluaciones_corridas`; por defecto, `corridasPorDefecto()`. */
  readonly corridas?: readonly CorridaPayload[];
  /** Catálogo `infracciones` vigente; por defecto, `INFRACCIONES_METRICAS`. */
  readonly infracciones?: readonly { codigo: string; descripcion: string }[];
}

/** Una lectura de `evaluaciones_corridas`: qué pidió la pantalla y con qué filtros. */
export interface LecturaCorridas {
  readonly tipo: 'benchmark' | 'sombra' | 'lista';
  /** Detector de la lectura de sombra (`recaptura`, `ia_generada`, `splicing`). */
  readonly detector: string | null;
  readonly origen: string | undefined;
  readonly particion: string | undefined;
  readonly select: string;
  readonly limit: string | null;
  /** Filtro «bloque no nulo» con `->>` de la lectura de sombra (`not.is.null`). */
  readonly noNulo: string | null;
  readonly retiradas: string | null;
}

export interface Registro {
  readonly registros: unknown[];
  readonly retiros: { p_corrida_id?: string; p_motivo?: string }[];
  readonly escriturasNoPermitidas: string[];
  readonly authRed: string[];
  readonly sinFixture: string[];
  /** Lecturas de evaluaciones con su origen: la pantalla nunca debe pedir `real` mientras muestra `simulado`. */
  readonly lecturasEvaluaciones: { rpc: string; origen: string | undefined }[];
  /** Lecturas de `evaluaciones_corridas` (benchmark y sombra por ruta JSON; lista sin payload). */
  readonly lecturasCorridas: LecturaCorridas[];
  /** `select` de `evaluaciones_corridas` que traen el `payload` completo (la pantalla nunca debe pedirlo). */
  readonly payloadCompleto: string[];
  /** Argumentos de cada llamada a `rpc/metricas_operacion`, en orden. */
  readonly operacion: Record<string, unknown>[];
  /** Argumentos de cada llamada a `rpc/metricas_uso`, en orden. */
  readonly uso: Record<string, unknown>[];
  /** Argumentos de cada llamada a `rpc/metricas_evaluacion_continua`, en orden. */
  readonly continua: Record<string, unknown>[];
  /** Argumentos de cada llamada a `rpc/metricas_impacto`, en orden. */
  readonly impacto: Record<string, unknown>[];
  /** Argumentos de `rpc/territorios_geojson` y `rpc/mapa_territorial_reportes` (ranking de comunas). */
  readonly territorio: { readonly geojson: Args[]; readonly mapa: Args[] };
  /** `Authorization` de cada RPC de métricas (Operación, Uso, evaluación continua e impacto): el JWT del personal. */
  readonly autorizacionesMetricas: string[];
  /** Llamadas a `rpc/estadisticas_publicas` («El piloto en cifras» de la bandeja), con el ejemplo válido del contrato. */
  readonly estadisticasPublicas: string[];
}

/** Vistas en vivo: con `v_integridad_cadena` como la base, una fila y el conteo exacto en `Content-Range`. */
const EXPEDIENTES_EN_VIVO = 12;

export async function interceptarMetricas(page: Page, rol: Rol, opciones: OpcionesMetricas = {}): Promise<Registro> {
  const registro: Registro = {
    registros: [],
    retiros: [],
    escriturasNoPermitidas: [],
    authRed: [],
    sinFixture: [],
    lecturasEvaluaciones: [],
    lecturasCorridas: [],
    payloadCompleto: [],
    operacion: [],
    uso: [],
    continua: [],
    impacto: [],
    territorio: { geojson: [], mapa: [] },
    autorizacionesMetricas: [],
    estadisticasPublicas: [],
  };
  /** Corridas visibles para `evaluaciones_corridas`: crece cuando el administrador registra una. */
  const corridas: Record<string, unknown>[] = [];
  const conPayload = opciones.corridas ?? corridasPorDefecto();

  await page.route('**/auth/v1/**', async (route) => {
    registro.authRed.push(`${route.request().method()} ${new URL(route.request().url()).pathname}`);
    await route.abort('blockedbyclient');
  });

  await page.route('**/rest/v1/**', async (route) => {
    const peticion = route.request();
    const url = new URL(peticion.url());
    const recurso = url.pathname.replace(/^.*\/rest\/v1\//, '');
    const metodo = peticion.method();
    const cuerpo = (metodo === 'POST' ? (peticion.postDataJSON() as Record<string, unknown> | null) : null) ?? {};
    const responder = (valor: unknown, status = 200, cabeceras: Record<string, string> = {}) =>
      route.fulfill({ status, contentType: 'application/json; charset=utf-8', headers: cabeceras, body: JSON.stringify(valor) });

    if (metodo === 'POST' && (recurso === 'rpc/evaluaciones_ultima' || recurso === 'rpc/evaluaciones_serie')) {
      const origen = typeof cuerpo['p_origen'] === 'string' ? cuerpo['p_origen'] : undefined;
      registro.lecturasEvaluaciones.push({ rpc: recurso, origen });
      if (!origen || typeof cuerpo['p_particion'] !== 'string') {
        await responder({ code: '22023', message: 'origen_requerido: las lecturas de evaluaciones exigen el origen de los datos' }, 400);
        return;
      }
      if (origen !== 'simulado' || cuerpo['p_particion'] !== 'test') {
        await responder([]);
        return;
      }
      const registradas = corridas.map((c, i) => filasSimuladas(c['id'] as string, `2026-09-16T1${i}:00:00Z`)).flat();
      const familia = typeof cuerpo['p_familia'] === 'string' ? cuerpo['p_familia'] : null;
      const metrica = typeof cuerpo['p_metrica'] === 'string' ? cuerpo['p_metrica'] : null;
      const filas = (recurso === 'rpc/evaluaciones_ultima' ? filasSimuladas() : [...filasSimuladas(), ...registradas]).filter(
        (f) => (familia === null || f.familia === familia) && (metrica === null || f.metrica === metrica),
      );
      await responder(filas);
      return;
    }

    if (metodo === 'POST' && recurso === 'rpc/registrar_evaluacion_corrida') {
      registro.registros.push(cuerpo['p_corrida']);
      if (!corridas.length) {
        corridas.push({
          id: CORRIDA_REGISTRADA,
          ejecutada_en: FIXTURE.ejecutada_en,
          origen_dato: FIXTURE.origen_dato,
          particion: FIXTURE.dataset.particion,
          dataset_version: FIXTURE.dataset.version,
          herramienta: 'pixelguard-benchmark',
          herramienta_version: '0.1.0',
          estado: FIXTURE.estado,
          mvp: FIXTURE.mvp,
          registrada_via: 'backoffice',
          retirada_en: null,
          motivo_retiro: null,
          creado_en: new Date().toISOString(),
        });
      }
      // Idempotente por SHA-256: la misma corrida devuelve el mismo id.
      await responder(CORRIDA_REGISTRADA);
      return;
    }

    const rpcMetricas: Record<string, { lista: Record<string, unknown>[]; responder: (a: Record<string, unknown>) => RespuestaRpcE2e }> = {
      'rpc/metricas_operacion': { lista: registro.operacion, responder: opciones.operacion ?? operacionComoLaBase },
      'rpc/metricas_uso': { lista: registro.uso, responder: opciones.uso ?? usoComoLaBase },
      'rpc/metricas_evaluacion_continua': { lista: registro.continua, responder: opciones.continua ?? continuaComoLaBase },
      'rpc/metricas_impacto': { lista: registro.impacto, responder: opciones.impacto ?? impactoComoLaBase },
    };
    const metricas = metodo === 'POST' ? rpcMetricas[recurso] : undefined;
    if (metricas) {
      metricas.lista.push(cuerpo);
      registro.autorizacionesMetricas.push(peticion.headers()['authorization'] ?? '');
      const respuesta = metricas.responder(cuerpo);
      await responder(respuesta.cuerpo, respuesta.status ?? 200);
      return;
    }

    // Conteos de la bandeja por estado (lote 124): una lectura agregada, no una escritura.
    if (metodo === 'POST' && recurso === 'rpc/conteos_bandeja') {
      await responder([]);
      return;
    }

    // «El piloto en cifras» de la bandeja: la instantánea pública (k-anonimato), la misma que ve /transparencia.
    if (metodo === 'POST' && recurso === 'rpc/estadisticas_publicas') {
      registro.estadisticasPublicas.push(metodo);
      await responder(valorEjemplo('estadisticas_publicas.v1'));
      return;
    }

    if (metodo === 'POST' && recurso === 'rpc/territorios_geojson') {
      registro.territorio.geojson.push(cuerpo);
      await responder(geojsonSintetico(cuerpo));
      return;
    }
    if (metodo === 'POST' && recurso === 'rpc/mapa_territorial_reportes') {
      registro.territorio.mapa.push(cuerpo);
      await responder(agregadosSinteticos(cuerpo));
      return;
    }

    if (metodo === 'POST' && recurso === 'rpc/retirar_evaluacion_corrida') {
      registro.retiros.push(cuerpo as { p_corrida_id?: string; p_motivo?: string });
      const corrida = corridas.find((c) => c['id'] === cuerpo['p_corrida_id']);
      if (!corrida) {
        await responder({ code: 'P0002', message: `evaluacion_inexistente: ${String(cuerpo['p_corrida_id'])}` }, 404);
        return;
      }
      if (typeof cuerpo['p_motivo'] !== 'string' || !cuerpo['p_motivo'].trim()) {
        await responder({ code: '22023', message: 'motivo_invalido: el retiro exige un motivo de 1 a 200 caracteres' }, 400);
        return;
      }
      corrida['retirada_en'] = new Date().toISOString();
      corrida['motivo_retiro'] = cuerpo['p_motivo'];
      await responder(null, 204);
      return;
    }

    const esLectura = metodo === 'GET' || metodo === 'HEAD';
    if (!esLectura) {
      registro.escriturasNoPermitidas.push(`${metodo} ${recurso}`);
      await route.abort('blockedbyclient');
      return;
    }

    if (recurso === 'evaluaciones_corridas') {
      const select = url.searchParams.get('select') ?? '';
      if (select.split(',').some((c) => /^(\w+:)?payload$/.test(c.trim()))) registro.payloadCompleto.push(select);
      const aliases = aliasesPayload(select);
      if (aliases.length) {
        const origen = eq(url, 'origen_dato');
        const particion = eq(url, 'particion');
        const limite = url.searchParams.get('limit');
        const sombra = aliases.find((a) => a.alias === 'bloque' && a.clave.endsWith('_shadow'));
        const detector = sombra ? sombra.clave.replace(/_shadow$/, '') : null;
        registro.lecturasCorridas.push({
          tipo: sombra ? 'sombra' : 'benchmark',
          detector,
          origen,
          particion,
          select,
          limit: limite,
          noNulo: sombra ? url.searchParams.get(`payload->resultados->>${sombra.clave}`) : null,
          retiradas: url.searchParams.get('retirada_en'),
        });
        // Registradas desde el backoffice: la corrida simulada del e2e, con su payload.
        const registradas: CorridaPayload[] = corridas.map((c) => ({
          ...corridasPorDefecto()[0]!,
          id: c['id'] as string,
          creado_en: c['creado_en'] as string,
          retirada_en: (c['retirada_en'] as string | null) ?? null,
        }));
        const candidatas = [...conPayload, ...registradas]
          .filter((c) => c.origen_dato === origen && c.particion === particion && c.retirada_en === null)
          .filter((c) => !sombra || (c.resultados[sombra.clave] ?? null) !== null)
          .sort((a, b) => b.ejecutada_en.localeCompare(a.ejecutada_en) || b.creado_en.localeCompare(a.creado_en))
          .slice(0, limite ? Number(limite) : undefined);
        await responder(
          candidatas.map((c) => ({
            ...procedencia(c),
            ...Object.fromEntries(aliases.map((a) => [a.alias, c.resultados[a.clave] ?? null])),
          })),
        );
        return;
      }
      registro.lecturasCorridas.push({
        tipo: 'lista',
        detector: null,
        origen: undefined,
        particion: undefined,
        select,
        limit: url.searchParams.get('limit'),
        noNulo: null,
        retiradas: null,
      });
    }

    if (recurso === 'v_integridad_cadena') {
      // Como PostgREST con `Prefer: count=exact`: una fila y el total en `Content-Range`, expuesto a CORS como lo hace
      // Supabase (sin `Access-Control-Expose-Headers` el navegador lo oculta y supabase-js no ve el conteo).
      const conteo = (peticion.headers()['prefer'] ?? '').includes('count=exact');
      const cabeceras = { 'Content-Range': `0-0/${conteo ? EXPEDIENTES_EN_VIVO : '*'}`, 'Access-Control-Expose-Headers': 'Content-Range' };
      await responder([{ pct_integros: 100 }], 200, cabeceras);
      return;
    }

    const objeto = (peticion.headers()['accept'] ?? '').includes('vnd.pgrst.object');
    const lecturas: Record<string, unknown[]> = {
      perfiles: [{ rol }],
      configuraciones: [{ valor: METAS_RETO, version: 1 }],
      evaluaciones_corridas: url.searchParams.get('select') === 'id' ? corridas.map((c) => ({ id: c['id'] })) : corridas,
      v_metricas_fraude: [],
      v_metricas_clasificacion: [],
      v_metricas_ocr: [],
      v_metricas_guardrails: [],
      v_latencias_etapas: [],
      v_cobertura_metricas: [{ corridas_reales: 0, corridas_simuladas: 3, corridas_totales: 3, contextos_simulados: 1, pct_real: 0 }],
      ciudades: [...CIUDADES_ACTIVAS],
      infracciones: [...(opciones.infracciones ?? INFRACCIONES_METRICAS)],
    };
    const filas = lecturas[recurso];
    if (!filas) registro.sinFixture.push(recurso);
    await responder(objeto ? (filas?.[0] ?? null) : (filas ?? []));
  });

  await page.route('**/storage/v1/**', async (route) => {
    registro.escriturasNoPermitidas.push(`${route.request().method()} storage`);
    await route.abort('blockedbyclient');
  });

  return registro;
}

// ── Privacidad: nada identificable en el DOM, los tooltips ni los CSV ─────────────────────────

/** Placa colombiana (carro y moto) en un nodo de texto. */
export const PLACA = /[A-Z]{3}[0-9]{2}[0-9A-Z]/;
export const UUID = /[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/i;
/**
 * Coordenada decimal: parte entera de 1 a 3 cifras distinta de 0 y 4 o más decimales (con punto o coma), como 6.2442 o
 * -75,5812. No confunde las tasas 0..1 sin formatear de los CSV (0.6666…) ni las fracciones de segundo de una hora.
 */
export const COORDENADA = /(?:^|[^\d:.,])-?[1-9]\d{0,2}[.,]\d{4,}/;

/**
 * Cada nodo de texto de `raiz` (también los `<text>` del SVG de ECharts) y los atributos que se leen como texto o
 * tooltip (`title`, `aria-label`, `aria-valuetext`, `aria-description`, `alt`, `placeholder`), uno por entrada: nunca el
 * `textContent` concatenado, que junta nodos vecinos («RUNT» + «11») y da falsos positivos.
 */
export async function textosPorNodo(page: Page, raiz = 'body'): Promise<string[]> {
  return page.locator(raiz).first().evaluate((elemento) => {
    const textos: string[] = [];
    const caminante = document.createTreeWalker(elemento, NodeFilter.SHOW_TEXT);
    for (let nodo = caminante.nextNode(); nodo; nodo = caminante.nextNode()) {
      const padre = nodo.parentElement?.tagName.toLowerCase();
      if (padre === 'script' || padre === 'style') continue;
      const texto = (nodo.nodeValue ?? '').trim();
      if (texto) textos.push(texto);
    }
    for (const e of [elemento, ...Array.from(elemento.querySelectorAll('*'))]) {
      for (const atributo of ['title', 'aria-label', 'aria-valuetext', 'aria-description', 'alt', 'placeholder']) {
        const valor = e.getAttribute(atributo)?.trim();
        if (valor) textos.push(valor);
      }
    }
    return textos;
  });
}

/** Textos (por nodo) que parecen una placa, un uuid o una coordenada. */
export async function identificablesEnDom(page: Page, raiz = 'body'): Promise<string[]> {
  return (await textosPorNodo(page, raiz)).filter((t) => PLACA.test(t) || UUID.test(t) || COORDENADA.test(t));
}

/** Celdas de un CSV (RFC 4180: comillas dobles, comas y comillas duplicadas), línea por línea, sin el BOM. */
export function celdasCsv(csv: string): string[][] {
  const lineas: string[][] = [];
  let fila: string[] = [];
  let celda = '';
  let entreComillas = false;
  const texto = csv.charCodeAt(0) === 0xfeff ? csv.slice(1) : csv;
  for (let i = 0; i < texto.length; i++) {
    const c = texto[i]!;
    if (entreComillas) {
      if (c === '"' && texto[i + 1] === '"') {
        celda += '"';
        i++;
      } else if (c === '"') entreComillas = false;
      else celda += c;
    } else if (c === '"') entreComillas = true;
    else if (c === ',') {
      fila.push(celda);
      celda = '';
    } else if (c === '\r' && texto[i + 1] === '\n') {
      fila.push(celda);
      lineas.push(fila);
      fila = [];
      celda = '';
      i++;
    } else celda += c;
  }
  if (celda || fila.length) {
    fila.push(celda);
    lineas.push(fila);
  }
  return lineas;
}

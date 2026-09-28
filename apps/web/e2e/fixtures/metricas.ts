import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';

import type { Page } from '@playwright/test';

/**
 * Fixtures e2e de `/backoffice/metricas` (E1, E2), compartidos por `metricas.spec.ts`, `metricas-operacion.spec.ts`,
 * `institucional.spec.ts` y `produccion.spec.ts`: sesión sintética del validador o del administrador (JWT sin firma
 * válida que nunca llega a Supabase), filas de la corrida simulada con la forma de las RPC
 * `evaluaciones_ultima`/`evaluaciones_serie`, metas del reto, `metricas_operacion` y `metricas_uso` respondidas con
 * los ejemplos válidos de `packages/contracts/examples/` (con el origen y el rango pedidos), las ciudades activas del
 * filtro e intercepción de PostgREST que responde las lecturas y registra las RPC listadas (cualquier otra escritura o
 * RPC se aborta).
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
};

// ── Identificadores y datos sintéticos ────────────────────────────────────────────────────
export type Rol = 'validador' | 'administrador';
export const UID: Record<Rol, string> = { validador: '0e2e0000-0000-4000-8000-0000000000b1', administrador: '0e2e0000-0000-4000-8000-0000000000a1' };
export const CORRIDA_SIMULADA = '0e2e0000-0000-4000-8000-0000000000c1';
export const CORRIDA_REGISTRADA = '0e2e0000-0000-4000-8000-0000000000c2';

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

// ── Operación y Uso de la app (lote 99) ──────────────────────────────────────────────────
const RAIZ_MONOREPO = resolve(process.cwd(), '..', '..');

/**
 * Instancia (`value`) del ejemplo de un contrato de `packages/contracts/examples/`: el válido por defecto, o el inválido
 * (el que la interfaz debe rechazar con fallo cerrado).
 */
export function valorEjemplo<T = Record<string, unknown>>(esquema: string, tipo: 'valido' | 'invalido' = 'valido'): T {
  const ejemplo = JSON.parse(readFileSync(resolve(RAIZ_MONOREPO, 'packages/contracts/examples', `${esquema}.${tipo}.json`), 'utf8')) as { value: T };
  return ejemplo.value;
}

/** Ciudades activas que devuelve `ciudades` al filtro de la Operación (códigos DANE reales, sin datos de reportes). */
export const CIUDADES_ACTIVAS = [
  { codigo_dane: '11001', nombre: 'Bogotá' },
  { codigo_dane: '05001', nombre: 'Medellín' },
] as const;

/** Respuesta de una RPC de métricas: estado HTTP y cuerpo. */
export interface RespuestaRpcE2e {
  readonly status?: number;
  readonly cuerpo: unknown;
}

/**
 * `metricas_operacion` como la base: el ejemplo válido de `metricas_operacion.v1` devolviendo el origen, el rango y la
 * ciudad pedidos (la base los repite; la pantalla rechaza otro origen).
 */
export function operacionComoLaBase(argumentos: Record<string, unknown>): RespuestaRpcE2e {
  return {
    cuerpo: {
      ...valorEjemplo<Record<string, unknown>>('metricas_operacion.v1'),
      origen: argumentos['p_origen'],
      desde: argumentos['p_desde'],
      hasta: argumentos['p_hasta'],
      ciudad_id: argumentos['p_ciudad_id'] ?? null,
    },
  };
}

/** `metricas_uso` como la base: el ejemplo válido de `metricas_uso.v1` con el rango pedido. */
export function usoComoLaBase(argumentos: Record<string, unknown>): RespuestaRpcE2e {
  return { cuerpo: { ...valorEjemplo<Record<string, unknown>>('metricas_uso.v1'), desde: argumentos['p_desde'], hasta: argumentos['p_hasta'] } };
}

export interface OpcionesMetricas {
  /** Respuesta de `rpc/metricas_operacion` según sus argumentos; por defecto, `operacionComoLaBase`. */
  readonly operacion?: (argumentos: Record<string, unknown>) => RespuestaRpcE2e;
  /** Respuesta de `rpc/metricas_uso` según sus argumentos; por defecto, `usoComoLaBase`. */
  readonly uso?: (argumentos: Record<string, unknown>) => RespuestaRpcE2e;
}

export interface Registro {
  readonly registros: unknown[];
  readonly retiros: { p_corrida_id?: string; p_motivo?: string }[];
  readonly escriturasNoPermitidas: string[];
  readonly authRed: string[];
  readonly sinFixture: string[];
  /** Lecturas de evaluaciones con su origen: la pantalla nunca debe pedir `real` mientras muestra `simulado`. */
  readonly lecturasEvaluaciones: { rpc: string; origen: string | undefined }[];
  /** Argumentos de cada llamada a `rpc/metricas_operacion`, en orden. */
  readonly operacion: Record<string, unknown>[];
  /** Argumentos de cada llamada a `rpc/metricas_uso`, en orden. */
  readonly uso: Record<string, unknown>[];
  /** `Authorization` de cada lectura de métricas de Operación y Uso (el JWT de la sesión del personal). */
  readonly autorizacionesMetricas: string[];
}

export async function interceptarMetricas(page: Page, rol: Rol, opciones: OpcionesMetricas = {}): Promise<Registro> {
  const registro: Registro = {
    registros: [],
    retiros: [],
    escriturasNoPermitidas: [],
    authRed: [],
    sinFixture: [],
    lecturasEvaluaciones: [],
    operacion: [],
    uso: [],
    autorizacionesMetricas: [],
  };
  /** Corridas visibles para `evaluaciones_corridas`: crece cuando el administrador registra una. */
  const corridas: Record<string, unknown>[] = [];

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
    const responder = (valor: unknown, status = 200) =>
      route.fulfill({ status, contentType: 'application/json; charset=utf-8', body: JSON.stringify(valor) });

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

    if (metodo === 'POST' && (recurso === 'rpc/metricas_operacion' || recurso === 'rpc/metricas_uso')) {
      const operacion = recurso === 'rpc/metricas_operacion';
      (operacion ? registro.operacion : registro.uso).push(cuerpo);
      registro.autorizacionesMetricas.push(peticion.headers()['authorization'] ?? '');
      const respuesta = operacion ? (opciones.operacion ?? operacionComoLaBase)(cuerpo) : (opciones.uso ?? usoComoLaBase)(cuerpo);
      await responder(respuesta.cuerpo, respuesta.status ?? 200);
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
      v_integridad_cadena: [],
      v_cobertura_metricas: [{ corridas_reales: 0, corridas_simuladas: 3, corridas_totales: 3, contextos_simulados: 1, pct_real: 0 }],
      ciudades: [...CIUDADES_ACTIVAS],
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

import type { EscenarioIntegracionV1, Espera, Paso } from '@contratos/generated/ts/escenario_integracion.v1';

import type { RespuestaIntegracion, ToolIntegracion, TransporteIntegracion } from '../../../compartido/clientes/integracion-cliente';

/**
 * Escenarios de un clic de la consola: la MISMA definición que ejecuta el simulador
 * (`packages/contracts/examples/escenarios/*.json`, contrato `escenario_integracion.v1`) con la misma
 * semántica que `services/sim-externo/.../escenarios.py`:
 *
 * 1. **Variables** `${…}` de los argumentos, con una semilla que fija los valores aleatorios:
 *    `expediente_inexistente` = `QTP-0000-NNNNNN`; `expediente` = el designado en `integracion_demo`
 *    (o el que la persona escriba para las lecturas); `codigo_expediente` = `clasificacion.codigo` de la
 *    última consulta correcta de `${expediente}`. Una variable sin valor deja el paso `omitido`.
 * 2. **Credencial**: `cliente` (la api key del playground), `restringida` (la de un cliente sin el scope) o
 *    `invalida` (una clave con forma `qtp_<64 hex>` derivada de la semilla que no existe).
 * 3. **Validador**: `sesion` = el JWT del validador que tiene la consola abierta; `ausente` = sin JWT.
 * 4. **Escritura**: `escribe = true` solo corre sobre el expediente designado y tras confirmación explícita.
 * 5. **Repetición**: `repetir` llamadas en paralelo; con `espera.codigo` basta que una traiga el código y el
 *    resto termine bien, con `espera.resultado` deben cumplirlo todas.
 * 6. **Evaluación**: código exacto, o contrato válido y `campos` iguales; `http_estado` solo en REST.
 *
 * Nada de esto toca la red ni Angular: los puertos inyectados hacen las llamadas, piden el JWT, confirman las
 * escrituras y validan los contratos. Ningún resultado contiene la api key, el JWT ni el motivo en claro.
 */

export type NombreEscenario = EscenarioIntegracionV1['nombre'];

/**
 * Orden de ejecución de «todos», el del enum `nombre` del esquema: `rate_limit` va última porque su ráfaga
 * agota el cupo del cliente en el servidor MCP.
 */
export const ORDEN_ESCENARIOS: readonly NombreEscenario[] = [
  'consultar_expediente',
  'listar_por_ciudad_estado',
  'verificar_integridad',
  'decidir_con_validador',
  'estadisticas',
  'error_api_key_invalida',
  'error_scope_faltante',
  'error_expediente_inexistente',
  'decision_repetida_idempotente',
  'rate_limit',
];

const CARGADORES: Readonly<Record<NombreEscenario, () => Promise<unknown>>> = {
  consultar_expediente: () => import('@contratos/examples/escenarios/consultar_expediente.json'),
  listar_por_ciudad_estado: () => import('@contratos/examples/escenarios/listar_por_ciudad_estado.json'),
  verificar_integridad: () => import('@contratos/examples/escenarios/verificar_integridad.json'),
  decidir_con_validador: () => import('@contratos/examples/escenarios/decidir_con_validador.json'),
  estadisticas: () => import('@contratos/examples/escenarios/estadisticas.json'),
  error_api_key_invalida: () => import('@contratos/examples/escenarios/error_api_key_invalida.json'),
  error_scope_faltante: () => import('@contratos/examples/escenarios/error_scope_faltante.json'),
  error_expediente_inexistente: () => import('@contratos/examples/escenarios/error_expediente_inexistente.json'),
  decision_repetida_idempotente: () => import('@contratos/examples/escenarios/decision_repetida_idempotente.json'),
  rate_limit: () => import('@contratos/examples/escenarios/rate_limit.json'),
};

/** Los diez escenarios del contrato, en el orden de ejecución. */
export async function cargarEscenarios(): Promise<EscenarioIntegracionV1[]> {
  const modulos = await Promise.all(ORDEN_ESCENARIOS.map((nombre) => CARGADORES[nombre]()));
  return modulos.map((m) => (m as { default: EscenarioIntegracionV1 }).default);
}

/**
 * Un escenario se esconde cuando el modo demo oculta una herramienta que alguno de sus pasos usa: hoy solo
 * `rechazar` es ocultable. Sin modo demo o sin esa opción, todos se ofrecen.
 */
export function escenarioVisible(escenario: EscenarioIntegracionV1, ocultar: readonly string[] = []): boolean {
  if (!ocultar.includes('rechazar')) return true;
  return !escenario.pasos.some((paso) => paso.tool === 'rechazar');
}

// --------------------------------------------------------------------------- semilla y variables

const VARIABLE = /^\$\{([a-z_]+)\}$/;

/** Generador determinista (mulberry32): la misma semilla da siempre los mismos valores en esta consola. */
export function generador(semilla: number): () => number {
  let estado = semilla >>> 0;
  return () => {
    estado = (estado + 0x6d2b79f5) >>> 0;
    let t = estado;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/** Clave con la forma `qtp_<64 hex>` que ningún cliente tiene; la misma para la misma semilla. */
export function claveInvalida(semilla: number): string {
  const siguiente = generador(semilla ^ 0x51ed270b);
  let hex = '';
  while (hex.length < 64) hex += Math.floor(siguiente() * 0x100000000).toString(16).padStart(8, '0');
  return `qtp_${hex.slice(0, 64)}`;
}

/** Expediente con año 0000: cumple el patrón del contrato y nunca existe. */
export function expedienteInexistente(semilla: number): string {
  return `QTP-0000-${String(Math.floor(generador(semilla)() * 1_000_000)).padStart(6, '0')}`;
}

export interface VariablesEscenario {
  expediente?: string;
  expediente_inexistente: string;
  codigo_expediente?: string;
}

/** Variables iniciales de una corrida: el inexistente sale de la semilla; el designado, del modo demo. */
export function variablesIniciales(semilla: number, expediente: string | null): VariablesEscenario {
  const variables: VariablesEscenario = { expediente_inexistente: expedienteInexistente(semilla) };
  if (expediente) variables.expediente = expediente;
  return variables;
}

export interface ArgumentosResueltos {
  readonly argumentos: Record<string, unknown>;
  /** Primera variable sin valor, o `null` si se resolvieron todas. */
  readonly faltante: string | null;
}

/** Sustituye los `${…}` de los argumentos; deja el nombre entre ángulos cuando falta el valor. */
export function resolverArgumentos(argumentos: Readonly<Record<string, unknown>>, variables: VariablesEscenario): ArgumentosResueltos {
  const resueltos: Record<string, unknown> = {};
  let faltante: string | null = null;
  const tabla = variables as unknown as Record<string, string | undefined>;
  for (const [clave, valor] of Object.entries(argumentos)) {
    const encontrada = typeof valor === 'string' ? VARIABLE.exec(valor) : null;
    if (!encontrada) {
      resueltos[clave] = valor;
      continue;
    }
    const nombre = encontrada[1];
    const sustituto = tabla[nombre];
    if (sustituto === undefined) {
      resueltos[clave] = `<${nombre}>`;
      faltante ??= nombre;
    } else {
      resueltos[clave] = sustituto;
    }
  }
  return { argumentos: resueltos, faltante };
}

// --------------------------------------------------------------------------- evaluación

/** Valor de una ruta con puntos (`cadena.integra`) dentro de la respuesta. */
export function valorEnRuta(datos: Readonly<Record<string, unknown>> | null, ruta: string): { existe: boolean; valor: unknown } {
  let actual: unknown = datos;
  for (const parte of ruta.split('.')) {
    if (typeof actual !== 'object' || actual === null || Array.isArray(actual) || !(parte in actual)) return { existe: false, valor: null };
    actual = (actual as Record<string, unknown>)[parte];
  }
  return { existe: true, valor: actual };
}

/** Valida un contrato de salida contra su JSON Schema; lo inyecta quien ejecuta (el validador del navegador). */
export type ValidarContrato = (contrato: string, datos: Record<string, unknown> | null) => Promise<boolean>;

/** Motivo del incumplimiento de `espera.resultado`, o `null` si la respuesta cumple. */
export async function evaluarResultado(espera: Espera, respuesta: RespuestaIntegracion, validar: ValidarContrato): Promise<string | null> {
  if (respuesta.codigo !== null) return `código ${respuesta.codigo}`;
  const resultado = espera.resultado;
  if (!resultado) return null;
  if (!(await validar(resultado.contrato, respuesta.datos))) return `la respuesta no cumple ${resultado.contrato}`;
  for (const [ruta, esperado] of Object.entries(resultado.campos ?? {})) {
    const { existe, valor } = valorEnRuta(respuesta.datos, ruta);
    if (!existe) return `${ruta} ausente, se esperaba ${JSON.stringify(esperado)}`;
    if (valor !== esperado) return `${ruta}=${JSON.stringify(valor)}, se esperaba ${JSON.stringify(esperado)}`;
  }
  return null;
}

export interface Veredicto {
  readonly cumple: boolean;
  readonly motivo: string | null;
}

/** `cumple` del paso sobre todas sus respuestas, con la misma regla que el simulador. */
export async function evaluar(
  espera: Espera,
  respuestas: readonly RespuestaIntegracion[],
  transporte: TransporteIntegracion,
  validar: ValidarContrato,
): Promise<Veredicto> {
  const http = espera.http_estado;
  if (espera.codigo) {
    const buscado = espera.codigo;
    const coinciden = respuestas.filter((r) => r.codigo === buscado);
    const otras = respuestas.filter((r) => r.codigo !== null && r.codigo !== buscado).map((r) => r.codigo as string);
    if (!coinciden.length) {
      const obtenidos = [...new Set(respuestas.map((r) => r.codigo ?? 'ok'))].sort();
      return { cumple: false, motivo: `se esperaba ${buscado}, llegó ${obtenidos.join(', ')}` };
    }
    if (otras.length) return { cumple: false, motivo: `códigos inesperados: ${[...new Set(otras)].sort().join(', ')}` };
    if (respuestas.length === 1 && transporte === 'rest' && http !== undefined && coinciden[0].httpEstado !== http) {
      return { cumple: false, motivo: `HTTP ${coinciden[0].httpEstado}, se esperaba ${http}` };
    }
    return { cumple: true, motivo: null };
  }
  for (const respuesta of respuestas) {
    const motivo = await evaluarResultado(espera, respuesta, validar);
    if (motivo !== null) return { cumple: false, motivo };
    if (transporte === 'rest' && http !== undefined && respuesta.httpEstado !== http) {
      return { cumple: false, motivo: `HTTP ${respuesta.httpEstado}, se esperaba ${http}` };
    }
  }
  return { cumple: true, motivo: null };
}

// --------------------------------------------------------------------------- ejecución

export type EstadoPaso = 'ok' | 'fallo' | 'omitido' | 'ejecutando';

export interface ResultadoPaso {
  readonly escenario: NombreEscenario;
  readonly paso: string;
  readonly transporte: TransporteIntegracion;
  readonly tool: ToolIntegracion;
  readonly estado: EstadoPaso;
  readonly codigo: string | null;
  readonly esperado: string;
  readonly duracionMs: number;
  readonly httpEstado: number | null;
  readonly auditoriaAccion: string;
  readonly custodiaEvento: string | null;
  readonly motivo: string | null;
  /** Claves de los argumentos enviados; nunca sus valores sensibles. */
  readonly argumentos: readonly string[];
  readonly expediente: string | null;
  readonly repeticiones: number;
  readonly datos: Record<string, unknown> | null;
}

export interface ContextoEscenario {
  readonly transporte: TransporteIntegracion;
  readonly semilla: number;
  /** Expediente designado en `integracion_demo`: el único sobre el que se decide. */
  readonly expedienteDemo: string | null;
  /** Expediente que la persona eligió para las lecturas cuando no hay designado. */
  readonly expedienteLectura?: string | null;
  readonly apiKey: string;
  readonly apiKeyRestringida?: string | null;
}

export interface PuertosEscenario {
  /** Lanza `repetir` llamadas idénticas; devuelve una respuesta por llamada. */
  invocar(peticion: {
    transporte: TransporteIntegracion;
    tool: ToolIntegracion;
    argumentos: Record<string, unknown>;
    apiKey: string;
    jwtValidador: string | null;
    repetir: number;
  }): Promise<RespuestaIntegracion[]>;
  /** JWT del validador con la sesión abierta; `null` si no hay. */
  jwtValidador(): Promise<string | null>;
  /** Confirmación explícita de un paso que escribe; sin ella el paso queda omitido. */
  confirmar(paso: { escenario: NombreEscenario; paso: string; tool: ToolIntegracion; expediente: string }): Promise<boolean>;
  validarContrato: ValidarContrato;
  /** Progreso, para pintar la línea de tiempo mientras corre. */
  alAvanzar?(resultado: ResultadoPaso): void;
}

const omitido = (base: Omit<ResultadoPaso, 'estado' | 'codigo' | 'duracionMs' | 'httpEstado' | 'motivo' | 'datos'>, motivo: string): ResultadoPaso => ({
  ...base,
  estado: 'omitido',
  codigo: null,
  duracionMs: 0,
  httpEstado: null,
  motivo,
  datos: null,
});

/**
 * Ejecuta un escenario paso a paso por un transporte y devuelve un resultado por paso ejecutado. Los pasos
 * que el escenario no declara para ese transporte no se ejecutan.
 */
export async function ejecutarEscenario(
  definicion: EscenarioIntegracionV1,
  contexto: ContextoEscenario,
  puertos: PuertosEscenario,
): Promise<ResultadoPaso[]> {
  const variables = variablesIniciales(contexto.semilla, contexto.expedienteDemo ?? contexto.expedienteLectura ?? null);
  const resultados: ResultadoPaso[] = [];
  for (const paso of definicion.pasos) {
    const espera = paso.espera[contexto.transporte];
    if (!espera) continue;
    const resultado = await ejecutarPaso(definicion.nombre, paso, espera, contexto, puertos, variables);
    resultados.push(resultado);
    puertos.alAvanzar?.(resultado);
  }
  return resultados;
}

async function ejecutarPaso(
  escenario: NombreEscenario,
  paso: Paso,
  espera: Espera,
  contexto: ContextoEscenario,
  puertos: PuertosEscenario,
  variables: VariablesEscenario,
): Promise<ResultadoPaso> {
  const tool = paso.tool as ToolIntegracion;
  const repetir = paso.repetir ?? 1;
  const { argumentos, faltante } = resolverArgumentos(paso.argumentos as Record<string, unknown>, variables);
  const base = {
    escenario,
    paso: paso.id,
    transporte: contexto.transporte,
    tool,
    esperado: espera.codigo ?? espera.resultado?.contrato ?? 'ok',
    auditoriaAccion: espera.auditoria_accion,
    custodiaEvento: espera.custodia_evento ?? null,
    argumentos: Object.keys(argumentos).sort(),
    expediente: typeof argumentos['numero_expediente'] === 'string' ? (argumentos['numero_expediente'] as string) : null,
    repeticiones: repetir,
  };

  if (faltante !== null) return omitido(base, `Falta el valor de \${${faltante}}.`);

  if (paso.escribe) {
    if (!contexto.expedienteDemo) return omitido(base, 'Un paso que decide solo corre sobre el expediente designado en el modo demo.');
    argumentos['numero_expediente'] = contexto.expedienteDemo;
    const confirmado = await puertos.confirmar({ escenario, paso: paso.id, tool, expediente: contexto.expedienteDemo });
    if (!confirmado) return omitido({ ...base, expediente: contexto.expedienteDemo }, 'Sin confirmación: no se envió nada.');
  }

  const credencial = paso.credencial ?? 'cliente';
  const apiKey =
    credencial === 'invalida' ? claveInvalida(contexto.semilla) : credencial === 'restringida' ? (contexto.apiKeyRestringida ?? '') : contexto.apiKey;
  if (!apiKey) {
    return omitido(base, credencial === 'restringida' ? 'Falta la api key del cliente sin scope.' : 'Falta la api key del cliente.');
  }

  let jwtValidador: string | null = null;
  if ((tool === 'aprobar' || tool === 'rechazar') && paso.validador === 'sesion') {
    jwtValidador = await puertos.jwtValidador();
    if (!jwtValidador) return omitido(base, 'No hay sesión de validador para firmar la decisión.');
  }

  const respuestas = await puertos.invocar({
    transporte: contexto.transporte,
    tool,
    argumentos: { ...argumentos },
    apiKey,
    jwtValidador,
    repetir,
  });
  const { cumple, motivo } = await evaluar(espera, respuestas, contexto.transporte, puertos.validarContrato);
  const principal = respuestas.find((r) => r.codigo === (espera.codigo ?? null)) ?? respuestas[0];

  if (tool === 'consultar_expediente' && principal.codigo === null && argumentos['numero_expediente'] === variables.expediente) {
    const clasificacion = principal.datos?.['clasificacion'];
    const codigo = typeof clasificacion === 'object' && clasificacion !== null ? (clasificacion as Record<string, unknown>)['codigo'] : null;
    if (typeof codigo === 'string') variables.codigo_expediente = codigo;
  }

  return {
    ...base,
    expediente: typeof argumentos['numero_expediente'] === 'string' ? (argumentos['numero_expediente'] as string) : null,
    estado: cumple ? 'ok' : 'fallo',
    codigo: principal.codigo,
    duracionMs: Math.max(...respuestas.map((r) => r.duracionMs)),
    httpEstado: principal.httpEstado,
    motivo,
    datos: principal.datos,
  };
}

/** Resumen de una corrida: cuántos pasos pasaron, fallaron o se omitieron. */
export interface ResumenCorrida {
  readonly total: number;
  readonly ok: number;
  readonly fallos: number;
  readonly omitidos: number;
  readonly duracionMs: number;
}

export function resumir(resultados: readonly ResultadoPaso[]): ResumenCorrida {
  return {
    total: resultados.length,
    ok: resultados.filter((r) => r.estado === 'ok').length,
    fallos: resultados.filter((r) => r.estado === 'fallo').length,
    omitidos: resultados.filter((r) => r.estado === 'omitido').length,
    duracionMs: resultados.reduce((suma, r) => suma + r.duracionMs, 0),
  };
}

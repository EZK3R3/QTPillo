/**
 * Cliente de integración del navegador: la consola del backoffice llama a las mismas seis herramientas que
 * un sistema externo (Innti por MCP, SSDD/Dei por el espejo REST) con la api key de integración que la
 * persona escribe en el playground.
 *
 * La api key NUNCA se persiste: llega por parámetro desde un `signal` de la pestaña y sale solo en la
 * cabecera `Authorization`. El JWT del validador es el de la sesión actual y viaja en el argumento
 * `validador_jwt` (MCP) o en la cabecera `Qtpillo-Validador` (REST); tampoco se guarda ni se registra.
 *
 * Transporte MCP (`POST <mcpUrl>/mcp`): JSON-RPC `tools/call` sin `initialize` (el servidor es sin estado),
 * `Accept: application/json, text/event-stream`. La respuesta llega como JSON o como un flujo SSE de un solo
 * `event: message`. Un error de herramienta es un 200 con `result.isError = true` y el código del catálogo en
 * `content[0].text`; sin api key válida el servidor responde 401 con `{ code: 'api_key_invalida' }`.
 *
 * Transporte REST (`/v1/integracion/*`): el error llega como `problema.v1` y su `code` es el mismo código del
 * catálogo. Todo lo que devuelve el servidor es DATO: quien lo pinta lo valida antes contra su contrato.
 */

/** Los dos caminos por los que un sistema externo llega a QTPillo. */
export type TransporteIntegracion = 'mcp' | 'rest';

/** Las seis herramientas del contrato de integración (mismas por MCP y por REST). */
export type ToolIntegracion = 'consultar_expediente' | 'listar_reportes' | 'aprobar' | 'rechazar' | 'verificar_integridad' | 'estadisticas';

export const TOOLS: readonly ToolIntegracion[] = [
  'consultar_expediente',
  'listar_reportes',
  'aprobar',
  'rechazar',
  'verificar_integridad',
  'estadisticas',
];

/** Las dos herramientas que escriben: exigen confirmación y el JWT de un validador humano. */
export const TOOLS_QUE_ESCRIBEN: readonly ToolIntegracion[] = ['aprobar', 'rechazar'];

export const PREFIJO_REST = '/v1/integracion';
export const CABECERA_VALIDADOR = 'Qtpillo-Validador';
export const CABECERA_VALIDADOR_REF = 'Qtpillo-Validador-Ref';
export const RUTA_MCP = '/mcp';

export type ArgumentosTool = Readonly<Record<string, unknown>>;

/** Desenlace de una llamada por cualquier transporte; `codigo` nulo = terminó bien. */
export interface RespuestaIntegracion {
  readonly transporte: TransporteIntegracion;
  readonly codigo: string | null;
  readonly datos: Record<string, unknown> | null;
  readonly duracionMs: number;
  readonly httpEstado: number | null;
}

/** Qué se pidió, para la línea de tiempo: nunca la api key, el JWT ni el motivo en claro. */
export interface PeticionResumen {
  readonly transporte: TransporteIntegracion;
  readonly tool: ToolIntegracion;
  readonly destino: string;
  readonly argumentos: readonly string[];
  readonly conValidador: boolean;
}

export interface PeticionRest {
  readonly metodo: 'GET' | 'POST';
  readonly ruta: string;
  readonly parametros: Readonly<Record<string, string | readonly string[]>>;
  readonly cuerpo: Record<string, unknown> | null;
}

const CLAVES_LISTADO = ['estado', 'ciudad', 'desde', 'hasta', 'codigo_infraccion', 'limite', 'cursor'] as const;
const CLAVES_APROBAR = ['motivo', 'codigo_confirmado', 'literal_confirmado'] as const;
const CLAVES_RECHAZAR = ['motivo', 'categoria_motivo'] as const;

const texto = (valor: unknown): string => (typeof valor === 'string' ? valor : String(valor ?? ''));

/** Método, ruta, parámetros y cuerpo del espejo REST para una herramienta (espejo de `cliente_rest.py`). */
export function peticionRest(tool: ToolIntegracion, argumentos: ArgumentosTool): PeticionRest {
  const numero = encodeURIComponent(texto(argumentos['numero_expediente']));
  const parametros = (claves: readonly string[]): Record<string, string | readonly string[]> => {
    const salida: Record<string, string | readonly string[]> = {};
    for (const clave of claves) {
      const valor = argumentos[clave];
      if (valor === undefined || valor === null || valor === '') continue;
      salida[clave] = Array.isArray(valor) ? valor.map(texto) : texto(valor);
    }
    return salida;
  };
  switch (tool) {
    case 'consultar_expediente':
      return { metodo: 'GET', ruta: `${PREFIJO_REST}/expedientes/${numero}`, parametros: {}, cuerpo: null };
    case 'verificar_integridad':
      return { metodo: 'GET', ruta: `${PREFIJO_REST}/expedientes/${numero}/integridad`, parametros: {}, cuerpo: null };
    case 'listar_reportes':
      return { metodo: 'GET', ruta: `${PREFIJO_REST}/reportes`, parametros: parametros(CLAVES_LISTADO), cuerpo: null };
    case 'estadisticas':
      return { metodo: 'GET', ruta: `${PREFIJO_REST}/estadisticas`, parametros: parametros(['origen']), cuerpo: null };
    default: {
      const claves = tool === 'aprobar' ? CLAVES_APROBAR : CLAVES_RECHAZAR;
      const cuerpo: Record<string, unknown> = { accion: tool };
      for (const clave of claves) if (argumentos[clave] !== undefined && argumentos[clave] !== '') cuerpo[clave] = argumentos[clave];
      return { metodo: 'POST', ruta: `${PREFIJO_REST}/expedientes/${numero}/decisiones`, parametros: {}, cuerpo };
    }
  }
}

/** `?a=1&estado=recibido&estado=aprobado`: los parámetros de lista se repiten, como espera FastAPI. */
export function consulta(parametros: Readonly<Record<string, string | readonly string[]>>): string {
  const busqueda = new URLSearchParams();
  for (const [clave, valor] of Object.entries(parametros)) {
    if (Array.isArray(valor)) for (const v of valor) busqueda.append(clave, v);
    else busqueda.append(clave, valor as string);
  }
  const cadena = busqueda.toString();
  return cadena ? `?${cadena}` : '';
}

/** Longitud máxima de un código venido del servidor que la consola repite en pantalla. */
export const MAX_CODIGO = 40;
const FORMA_CODIGO = /^[\w.-]+$/;

/**
 * Un código del servidor es un identificador corto, no un texto libre: se recorta a 40 caracteres y solo pasa si
 * queda en letras, dígitos, `_`, `.` y `-`. Cualquier otra cosa (una frase, instrucciones, saltos de línea) se
 * sustituye por `porDefecto`: Angular escapa el HTML, pero un servidor hostil no va a escribir en un panel de
 * confianza del backoffice (OWASP LLM02). Misma cota que `leerSaludMcp`.
 */
export function codigoAcotado(valor: unknown, porDefecto: string): string {
  const texto = typeof valor === 'string' ? valor.trim().slice(0, MAX_CODIGO) : '';
  return FORMA_CODIGO.test(texto) ? texto : porDefecto;
}

/** Código del catálogo de un cuerpo de error (`problema.v1` en REST, `{code}` en el 401 del MCP). */
export function codigoDeError(cuerpo: unknown, estado: number): string {
  return codigoAcotado((cuerpo as { code?: unknown } | null)?.code, `http_${estado}`);
}

/**
 * Cuerpo JSON-RPC de una respuesta del MCP: el servidor contesta `application/json` o un flujo SSE con un
 * solo `event: message`. Devuelve `null` si el texto no trae ningún objeto legible.
 */
export function leerCuerpoMcp(texto: string, tipoContenido: string): Record<string, unknown> | null {
  const cuerpo = texto.trim();
  if (!cuerpo) return null;
  if (!/text\/event-stream/i.test(tipoContenido) && !cuerpo.startsWith('event:') && !cuerpo.startsWith('data:')) {
    return interpretar(cuerpo);
  }
  for (const bloque of cuerpo.split(/\r?\n\r?\n/)) {
    const datos = bloque
      .split(/\r?\n/)
      .filter((linea) => linea.startsWith('data:'))
      .map((linea) => linea.slice(5).trim())
      .join('\n');
    const objeto = datos ? interpretar(datos) : null;
    if (objeto) return objeto;
  }
  return null;
}

function interpretar(cadena: string): Record<string, unknown> | null {
  try {
    const valor: unknown = JSON.parse(cadena);
    return typeof valor === 'object' && valor !== null && !Array.isArray(valor) ? (valor as Record<string, unknown>) : null;
  } catch {
    return null;
  }
}

/**
 * Traduce el `result` de un `tools/call` a código y datos: `isError` pone el código del catálogo que el
 * servidor escribió en `content[0].text`; si no, los datos son `structuredContent`. Ni ese texto ni el
 * `error.message` de JSON-RPC se repiten en crudo: pasan por `codigoAcotado`.
 */
export function resultadoMcp(cuerpo: Record<string, unknown> | null): { codigo: string | null; datos: Record<string, unknown> | null } {
  const error = cuerpo?.['error'] as { message?: unknown; code?: unknown } | undefined;
  if (error) return { codigo: codigoAcotado(error.message, 'error_interno'), datos: null };
  const resultado = cuerpo?.['result'] as { isError?: unknown; content?: unknown; structuredContent?: unknown } | undefined;
  if (!resultado) return { codigo: 'respuesta_ilegible', datos: null };
  if (resultado.isError === true) {
    const bloques = Array.isArray(resultado.content) ? (resultado.content as { text?: unknown }[]) : [];
    const primero = bloques.map((b) => (typeof b.text === 'string' ? b.text.trim() : '')).find(Boolean);
    return { codigo: codigoAcotado(primero, 'error_sin_codigo'), datos: null };
  }
  const datos = resultado.structuredContent;
  return { codigo: null, datos: typeof datos === 'object' && datos !== null && !Array.isArray(datos) ? (datos as Record<string, unknown>) : null };
}

export interface ConfiguracionIntegracion {
  /** Origen base de services/api (espejo REST); vacío = transporte REST deshabilitado. */
  readonly apiUrl: string;
  /** Origen base del servidor MCP; vacío = transporte MCP deshabilitado. */
  readonly mcpUrl: string;
  readonly fetch?: typeof fetch;
  /** Milisegundos antes de abandonar una llamada. */
  readonly timeoutMs?: number;
  readonly ahora?: () => number;
}

export interface OpcionesInvocacion {
  readonly transporte: TransporteIntegracion;
  readonly tool: ToolIntegracion;
  readonly argumentos: ArgumentosTool;
  /** `qtp_<64 hex>`; vive solo en memoria de la pestaña. */
  readonly apiKey: string;
  /** JWT del validador humano; solo en `aprobar` y `rechazar`. */
  readonly jwtValidador?: string | null;
  readonly senal?: AbortSignal;
}

const TIMEOUT_POR_DEFECTO = 20_000;

/** Llamadas de integración desde el navegador, con el mismo contrato que usa un sistema externo. */
export class ClienteIntegracionBrowser {
  private readonly apiUrl: string;
  private readonly mcpUrl: string;
  private readonly peticion: typeof fetch;
  private readonly timeoutMs: number;
  private readonly ahora: () => number;

  constructor(configuracion: ConfiguracionIntegracion) {
    this.apiUrl = configuracion.apiUrl.replace(/\/+$/, '');
    this.mcpUrl = configuracion.mcpUrl.replace(/\/+$/, '');
    this.peticion = configuracion.fetch ?? ((entrada, inicio) => fetch(entrada, inicio));
    this.timeoutMs = configuracion.timeoutMs ?? TIMEOUT_POR_DEFECTO;
    this.ahora = configuracion.ahora ?? (() => Date.now());
  }

  disponible(transporte: TransporteIntegracion): boolean {
    return transporte === 'mcp' ? this.mcpUrl !== '' : this.apiUrl !== '';
  }

  /** Resumen de la petición para la línea de tiempo (sin secretos). */
  resumen(opciones: Pick<OpcionesInvocacion, 'transporte' | 'tool' | 'argumentos' | 'jwtValidador'>): PeticionResumen {
    const { transporte, tool, argumentos } = opciones;
    const destino =
      transporte === 'rest'
        ? `${peticionRest(tool, argumentos).metodo} ${peticionRest(tool, argumentos).ruta}`
        : `POST ${RUTA_MCP} · tools/call ${tool}`;
    return {
      transporte,
      tool,
      destino,
      argumentos: Object.keys(argumentos).filter((k) => argumentos[k] !== undefined && argumentos[k] !== '').sort(),
      conValidador: Boolean(opciones.jwtValidador),
    };
  }

  async invocar(opciones: OpcionesInvocacion): Promise<RespuestaIntegracion> {
    const inicio = this.ahora();
    const transcurrido = () => Math.max(0, Math.round(this.ahora() - inicio));
    if (!this.disponible(opciones.transporte)) {
      return { transporte: opciones.transporte, codigo: 'transporte_sin_configurar', datos: null, duracionMs: 0, httpEstado: null };
    }
    try {
      return opciones.transporte === 'mcp' ? await this.porMcp(opciones, transcurrido) : await this.porRest(opciones, transcurrido);
    } catch (e) {
      const abortada = e instanceof DOMException && e.name === 'AbortError';
      return {
        transporte: opciones.transporte,
        codigo: abortada ? 'transporte_tiempo_agotado' : 'transporte_no_disponible',
        datos: null,
        duracionMs: transcurrido(),
        httpEstado: null,
      };
    }
  }

  private async porRest(opciones: OpcionesInvocacion, transcurrido: () => number): Promise<RespuestaIntegracion> {
    const { metodo, ruta, parametros, cuerpo } = peticionRest(opciones.tool, opciones.argumentos);
    const cabeceras: Record<string, string> = { Authorization: `Bearer ${opciones.apiKey}`, Accept: 'application/json' };
    if (cuerpo) cabeceras['Content-Type'] = 'application/json';
    if (opciones.jwtValidador) cabeceras[CABECERA_VALIDADOR] = `Bearer ${opciones.jwtValidador}`;
    const ref = opciones.argumentos['validador_ref'];
    if (typeof ref === 'string' && ref) cabeceras[CABECERA_VALIDADOR_REF] = ref;
    const respuesta = await this.enviar(`${this.apiUrl}${ruta}${consulta(parametros)}`, {
      method: metodo,
      headers: cabeceras,
      body: cuerpo ? JSON.stringify(cuerpo) : undefined,
      senal: opciones.senal,
    });
    const datos = interpretar(await respuesta.text());
    const duracionMs = transcurrido();
    if (!respuesta.ok) return { transporte: 'rest', codigo: codigoDeError(datos, respuesta.status), datos: null, duracionMs, httpEstado: respuesta.status };
    return { transporte: 'rest', codigo: null, datos, duracionMs, httpEstado: respuesta.status };
  }

  private async porMcp(opciones: OpcionesInvocacion, transcurrido: () => number): Promise<RespuestaIntegracion> {
    const argumentos: Record<string, unknown> = { ...opciones.argumentos };
    if (TOOLS_QUE_ESCRIBEN.includes(opciones.tool) && opciones.jwtValidador) argumentos['validador_jwt'] = opciones.jwtValidador;
    const respuesta = await this.enviar(`${this.mcpUrl}${RUTA_MCP}`, {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${opciones.apiKey}`,
        'Content-Type': 'application/json',
        Accept: 'application/json, text/event-stream',
      },
      body: JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'tools/call', params: { name: opciones.tool, arguments: argumentos } }),
      senal: opciones.senal,
    });
    const cuerpo = leerCuerpoMcp(await respuesta.text(), respuesta.headers.get('content-type') ?? '');
    const duracionMs = transcurrido();
    if (!respuesta.ok) return { transporte: 'mcp', codigo: codigoDeError(cuerpo, respuesta.status), datos: null, duracionMs, httpEstado: respuesta.status };
    const { codigo, datos } = resultadoMcp(cuerpo);
    return { transporte: 'mcp', codigo, datos, duracionMs, httpEstado: respuesta.status };
  }

  /** `fetch` con corte por tiempo y sin credenciales del navegador (la api key va en la cabecera). */
  private async enviar(url: string, opciones: { method: string; headers: Record<string, string>; body?: string; senal?: AbortSignal }): Promise<Response> {
    const control = new AbortController();
    const temporizador = setTimeout(() => control.abort(), this.timeoutMs);
    const escuchar = () => control.abort();
    opciones.senal?.addEventListener('abort', escuchar);
    try {
      return await this.peticion(url, {
        method: opciones.method,
        headers: opciones.headers,
        body: opciones.body,
        signal: control.signal,
        credentials: 'omit',
        mode: 'cors',
        cache: 'no-store',
      });
    } finally {
      clearTimeout(temporizador);
      opciones.senal?.removeEventListener('abort', escuchar);
    }
  }
}

/** Salud del servidor MCP (`GET <mcpUrl>/salud`, sin autenticación). */
export interface SaludMcp {
  readonly estado: string;
  readonly version: string;
  readonly transporte: string;
  readonly fastmcp: string;
}

/** Lee la respuesta de `/salud` del MCP tratándola como dato: campos ausentes quedan vacíos. */
export function leerSaludMcp(datos: unknown): SaludMcp | null {
  if (typeof datos !== 'object' || datos === null || Array.isArray(datos)) return null;
  const d = datos as Record<string, unknown>;
  const cadena = (clave: string): string => (typeof d[clave] === 'string' ? (d[clave] as string).slice(0, 40) : '');
  return { estado: cadena('estado'), version: cadena('version'), transporte: cadena('transporte'), fastmcp: cadena('fastmcp') };
}

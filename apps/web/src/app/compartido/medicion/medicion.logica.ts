import type { ContextoVisita, EventoUso, EventosUsoV1 } from '@contratos/generated/ts/eventos_uso.v1';

import type { EventoPantalla } from './puerto-medicion';

/**
 * Lógica pura de la medición de uso anónima (`eventos_uso.v1`, DA-65): patrón de ruta de la lista cerrada, contexto
 * grueso de la visita, armado del lote y guardas síncronas del contrato. Sin Angular, sin red y sin almacenamiento: lo
 * usa el recolector diferido (`recolector-medicion.ts`), nunca el bundle inicial. Las guardas repiten el JSON Schema
 * de `packages/contracts/schemas/eventos_uso.v1.json` y la spec las ata a sus ejemplos válido e inválido.
 */

export type RutaMedida = EventoUso['ruta'];
export type PasoCaptura = Extract<EventoUso, { tipo: 'captura' }>['paso'];
export type MetricaVital = Extract<EventoUso, { tipo: 'vital' }>['metrica'];
export type PreferenciaMedida = Extract<EventoUso, { tipo: 'accesibilidad' }>['preferencia'];
export type ResultadoVerificacionMedido = Extract<EventoUso, { tipo: 'verificacion' }>['resultado'];
export type TipoEvento = EventoUso['tipo'];

/** Patrones de ruta que se miden; cualquier otra ruta ciudadana viaja como `otra` y nunca con identificadores. */
export const RUTAS_MEDIDAS: readonly RutaMedida[] = [
  '/',
  '/reportar',
  '/mis-reportes',
  '/mis-reportes/:id',
  '/mis-reportes/:id/comprobante',
  '/mi-cuenta',
  '/infracciones',
  '/infracciones/pico-y-placa',
  '/infracciones/transparencia',
  '/verificar',
  '/verificar/:expediente',
  '/privacidad',
  '/privacidad/politica',
  '/terminos',
  '/derechos-de-autor',
  '/accesibilidad',
  '/como-funciona',
  '/transparencia',
  '/contacto',
  '/mapa-del-sitio',
  'otra',
];

export const PASOS_CAPTURA: readonly PasoCaptura[] = [
  'abrir',
  'aviso_aceptado',
  'camara_concedida',
  'camara_denegada',
  'foto_tomada',
  'vehiculo_detector',
  'vehiculo_manual',
  'envio_directo',
  'envio_en_cola',
  'envio_confirmado',
];

export const METRICAS_VITALES: readonly MetricaVital[] = ['LCP', 'INP', 'CLS', 'FCP', 'TTFB'];

export const PREFERENCIAS_MEDIDAS: readonly PreferenciaMedida[] = [
  'texto_grande',
  'texto_muy_grande',
  'texto_maximo',
  'contraste_alto',
  'espaciado_amplio',
  'enlaces_subrayados',
  'movimiento_reducido',
  'lectura_facil',
  'lector_voz',
];

export const RESULTADOS_VERIFICACION: readonly ResultadoVerificacionMedido[] = ['integra', 'alterada', 'no_encontrado', 'error'];

/** Eventos por lote (`eventos` de 1 a 50). */
export const MAXIMO_EVENTOS_LOTE = 50;
/** Tope por visita que también aplica la base (`registrar_eventos_uso`): lo que pase de aquí ni se envía. */
export const TOPE_EVENTOS_VISITA = 300;
/** `ms_desde_carga` máximo (24 h): una pestaña abierta más tiempo deja de medir. */
export const MAXIMO_MS_DESDE_CARGA = 86_400_000;
/** `valor` máximo de un vital (10 min en milisegundos). */
export const MAXIMO_VALOR_VITAL = 600_000;

const CODIGO_UI = /^[A-Z]{2,4}(-[A-Z0-9]{2,20}){1,3}$/;
const VISITA_ID = /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/;
const VERSION_CLIENTE = /^qtpillo-pwa\/[0-9A-Za-z.+-]{1,28}$/;

/**
 * Códigos fijos que la interfaz registra como `error`: preparación de la captura (`SES-INI`, `CAP-*` del CAPTCHA,
 * `CON-*` del aviso) y `/verificar` (`VER-*`). Lista cerrada: un código fuera de ella no se mide.
 */
export const CODIGOS_ERROR_FIJOS: ReadonlySet<string> = new Set([
  'SES-INI',
  'CAP-CARGA',
  'CAP-FALLO',
  'CAP-RECHAZADO',
  'CON-RED',
  'CON-SIN-AVISO',
  'CON-HASH',
  'VER-RED',
  'VER-SRV',
  'VER-FORMA',
]);

/** Tipo de `ErrorIngesta` en su código (`ING-<tipo>`): red, sesión, consentimiento, validación, servidor y límite. */
const TIPOS_INGESTA = 'RED|SES|CON|VAL|SRV|LIM';
/** Detalles con nombre que ponen la ingesta y sus adaptadores (`rpc` y `api`). */
const DETALLES_INGESTA = 'METADATOS|CONTRATO|RECIBOS?|RUTA(?:-AJENA)?|ORIGINAL|FOTO|DUP|STORAGE|AUDITORIA|FORMA|SIN-API|VACIO|TOKEN|AVISO|HASH|RPC';
/**
 * Detalle que llega de la base o de la red: SQLSTATE (clase con dígito inicial, `P0` o `XX`), código de PostgREST
 * (`PGRST` + 3 dígitos), estado HTTP o `STO` más el estado HTTP de Storage. Ninguno tiene forma de placa (tres letras
 * y tres cifras), salvo `STO` + estado, que la app arma solo con un estado HTTP.
 */
const DETALLES_TECNICOS = '[0-9][0-9A-Z]{4}|P0[0-9]{3}|XX[0-9]{3}|PGRST[0-9]{3}|[1-5][0-9]{2}|STO(?:[1-5][0-9]{2})?';
const CODIGO_INGESTA = new RegExp(`^ING-(?:${TIPOS_INGESTA})(?:-(?:${DETALLES_INGESTA}|${DETALLES_TECNICOS}))?$`);

/**
 * Lista cerrada de códigos de error medibles, derivada de los que la app emite: los fijos (`CODIGOS_ERROR_FIJOS`) y los
 * de la ingesta (`ING-<tipo>` con un detalle con nombre, un SQLSTATE, un código de PostgREST o un estado HTTP). Con la
 * forma del contrato sola pasaría un código con forma de placa (`CAP-ABC123`); aquí no.
 */
export function esCodigoErrorPermitido(codigo: unknown): codigo is string {
  return (
    typeof codigo === 'string' &&
    codigo.length >= 5 &&
    codigo.length <= 67 &&
    CODIGO_UI.test(codigo) &&
    (CODIGOS_ERROR_FIJOS.has(codigo) || CODIGO_INGESTA.test(codigo))
  );
}

/** Primer segmento de las rutas del personal (backoffice, acceso y OAuth del MCP): la medición nunca las registra. */
export const SEGMENTOS_DEL_PERSONAL: ReadonlySet<string> = new Set(['backoffice', 'entrar', 'autorizar-mcp', 'confirmar-decision']);

const CAMPOS_POR_TIPO: Readonly<Record<TipoEvento, readonly string[]>> = {
  vista: ['tipo', 'ruta', 'ms_desde_carga'],
  captura: ['tipo', 'ruta', 'ms_desde_carga', 'paso'],
  error: ['tipo', 'ruta', 'ms_desde_carga', 'codigo'],
  vital: ['tipo', 'ruta', 'ms_desde_carga', 'metrica', 'valor'],
  accesibilidad: ['tipo', 'ruta', 'ms_desde_carga', 'preferencia'],
  verificacion: ['tipo', 'ruta', 'ms_desde_carga', 'resultado'],
};

const esObjeto = (valor: unknown): valor is Readonly<Record<string, unknown>> =>
  typeof valor === 'object' && valor !== null && !Array.isArray(valor);

const incluye = <T extends string>(lista: readonly T[], valor: unknown): valor is T =>
  typeof valor === 'string' && (lista as readonly string[]).includes(valor);

const clavesExactas = (objeto: Readonly<Record<string, unknown>>, esperadas: readonly string[]): boolean => {
  const claves = Object.keys(objeto);
  return claves.length === esperadas.length && esperadas.every((c) => Object.hasOwn(objeto, c));
};

const enteroEntre = (valor: unknown, minimo: number, maximo: number): boolean =>
  typeof valor === 'number' && Number.isInteger(valor) && valor >= minimo && valor <= maximo;

// ── Ruta ─────────────────────────────────────────────────────────────────────────────────────

/** Lo que la medición lee de `ActivatedRouteSnapshot`: la configuración y el hijo activo. */
export interface NodoRuta {
  readonly routeConfig?: { readonly path?: string } | null;
  readonly firstChild: NodoRuta | null;
}

/** Segmentos de `routeConfig.path` de la raíz a la hoja activa, sin los vacíos (`:id` y `:expediente` quedan tal cual). */
export function segmentosRuta(raiz: NodoRuta | null | undefined): string[] {
  const segmentos: string[] = [];
  for (let nodo = raiz ?? null; nodo; nodo = nodo.firstChild) {
    const camino = nodo.routeConfig?.path ?? '';
    if (camino) segmentos.push(...camino.split('/').filter(Boolean));
  }
  return segmentos;
}

/**
 * Patrón de la ruta activa para el evento: el de la lista cerrada o `otra` (nunca un identificador, porque se une la
 * configuración y no la URL). `null` si todavía no hay ruta activa o si es una ruta del personal: esos eventos se
 * descartan.
 */
export function rutaMedida(raiz: NodoRuta | null | undefined): RutaMedida | null {
  if (!raiz?.firstChild) return null;
  const segmentos = segmentosRuta(raiz);
  if (segmentos.length && SEGMENTOS_DEL_PERSONAL.has(segmentos[0] as string)) return null;
  const patron = `/${segmentos.join('/')}`;
  return incluye(RUTAS_MEDIDAS, patron) ? patron : 'otra';
}

// ── Contexto de la visita ────────────────────────────────────────────────────────────────────

/** Lo que el recolector lee del navegador para el contexto grueso (nunca el User-Agent completo en el lote). */
export interface EntornoVisita {
  readonly superficie: ContextoVisita['superficie'];
  /** `navigator.userAgentData.platform` cuando existe (Chromium). */
  readonly plataformaCliente: string | null;
  readonly userAgent: string;
  /** `navigator.maxTouchPoints`: distingue un iPad que se presenta como Macintosh. */
  readonly puntosTactiles: number;
  /** Ventana instalada (`display-mode` standalone, fullscreen o minimal-ui, o `navigator.standalone` en iOS). */
  readonly instalada: boolean;
  /** `innerWidth` en píxeles CSS. */
  readonly ancho: number;
}

/** Plataforma gruesa: primero `userAgentData.platform`; si no existe, el User-Agent solo para decidir la categoría. */
export function plataformaDe(plataformaCliente: string | null, userAgent: string, puntosTactiles: number): ContextoVisita['plataforma'] {
  const cliente = (plataformaCliente ?? '').trim().toLowerCase();
  if (cliente) {
    if (cliente === 'android') return 'android';
    if (cliente === 'ios' || cliente === 'ipados') return 'ios';
    if (['windows', 'macos', 'linux', 'chrome os', 'chromium os', 'chromeos'].includes(cliente)) return 'escritorio';
    return 'otra';
  }
  if (/android/i.test(userAgent)) return 'android';
  if (/iphone|ipad|ipod/i.test(userAgent) || (/macintosh/i.test(userAgent) && puntosTactiles > 1)) return 'ios';
  if (/windows|macintosh|mac os x|cros|x11|linux/i.test(userAgent)) return 'escritorio';
  return 'otra';
}

/** Pantalla por el ancho de la ventana: móvil hasta 767 px (el corte de la navegación inferior), tableta hasta 1023. */
export function pantallaDe(ancho: number): ContextoVisita['pantalla'] {
  if (!Number.isFinite(ancho) || ancho < 768) return 'movil';
  return ancho < 1024 ? 'tableta' : 'escritorio';
}

export function contextoVisita(entorno: EntornoVisita): ContextoVisita {
  return {
    superficie: entorno.superficie,
    plataforma: plataformaDe(entorno.plataformaCliente, entorno.userAgent, entorno.puntosTactiles),
    modo: entorno.instalada ? 'app' : 'navegador',
    pantalla: pantallaDe(entorno.ancho),
  };
}

// ── Eventos y lote ───────────────────────────────────────────────────────────────────────────

/** Evento completo: el de la pantalla con la ruta y el tiempo desde la carga que pone la medición. */
export function completarEvento(evento: EventoPantalla, ruta: RutaMedida, msDesdeCarga: number): EventoUso {
  return { ...evento, ruta, ms_desde_carga: Math.max(0, Math.round(msDesdeCarga)) } as EventoUso;
}

/**
 * Clave de deduplicación por visita: los pasos de la captura y las preferencias de accesibilidad cuentan visitas, así
 * que repetirlos en la misma visita no añade información. `null` = el evento siempre se registra.
 */
export function claveUnicaPorVisita(evento: EventoPantalla): string | null {
  if (evento.tipo === 'captura') return `captura:${evento.paso}`;
  if (evento.tipo === 'accesibilidad') return `accesibilidad:${evento.preferencia}`;
  return null;
}

export function armarLote(visitaId: string, clienteVersion: string, contexto: ContextoVisita, eventos: readonly EventoUso[]): EventosUsoV1 {
  return {
    version: 1,
    visita_id: visitaId,
    cliente_version: clienteVersion,
    contexto: { ...contexto },
    eventos: eventos.slice(0, MAXIMO_EVENTOS_LOTE),
  };
}

/**
 * Guarda de un evento de `eventos_uso.v1`: exactamente los campos de su tipo y cada valor en su dominio. El `codigo` de
 * un `error`, además de la forma del contrato, debe estar en la lista cerrada de la app (`esCodigoErrorPermitido`).
 */
export function esEventoValido(valor: unknown): valor is EventoUso {
  if (!esObjeto(valor) || !incluye(Object.keys(CAMPOS_POR_TIPO) as TipoEvento[], valor['tipo'])) return false;
  const tipo = valor['tipo'] as TipoEvento;
  if (!clavesExactas(valor, CAMPOS_POR_TIPO[tipo])) return false;
  if (!incluye(RUTAS_MEDIDAS, valor['ruta']) || !enteroEntre(valor['ms_desde_carga'], 0, MAXIMO_MS_DESDE_CARGA)) return false;
  switch (tipo) {
    case 'vista':
      return true;
    case 'captura':
      return incluye(PASOS_CAPTURA, valor['paso']);
    case 'error':
      return esCodigoErrorPermitido(valor['codigo']);
    case 'vital': {
      const numero = valor['valor'];
      return incluye(METRICAS_VITALES, valor['metrica']) && typeof numero === 'number' && Number.isFinite(numero) && numero >= 0 && numero <= MAXIMO_VALOR_VITAL;
    }
    case 'accesibilidad':
      return incluye(PREFERENCIAS_MEDIDAS, valor['preferencia']);
    case 'verificacion':
      return incluye(RESULTADOS_VERIFICACION, valor['resultado']);
  }
}

/** Guarda del contexto de la visita (`contexto_visita`). */
export function esContextoValido(valor: unknown): valor is ContextoVisita {
  return (
    esObjeto(valor) &&
    clavesExactas(valor, ['superficie', 'plataforma', 'modo', 'pantalla']) &&
    incluye(['portal', 'todo'], valor['superficie']) &&
    incluye(['android', 'ios', 'escritorio', 'otra'], valor['plataforma']) &&
    incluye(['app', 'navegador'], valor['modo']) &&
    incluye(['movil', 'tableta', 'escritorio'], valor['pantalla'])
  );
}

export function esVisitaIdValido(valor: unknown): valor is string {
  return typeof valor === 'string' && VISITA_ID.test(valor);
}

export function esVersionClienteValida(valor: unknown): valor is string {
  return typeof valor === 'string' && valor.length >= 13 && valor.length <= 40 && VERSION_CLIENTE.test(valor);
}

/** Guarda del lote completo: lo que la base aceptaría (`json_matches_schema` con el literal de `eventos_uso.v1`). */
export function esLoteValido(valor: unknown): valor is EventosUsoV1 {
  if (!esObjeto(valor) || !clavesExactas(valor, ['version', 'visita_id', 'cliente_version', 'contexto', 'eventos'])) return false;
  const eventos = valor['eventos'];
  return (
    valor['version'] === 1 &&
    esVisitaIdValido(valor['visita_id']) &&
    esVersionClienteValida(valor['cliente_version']) &&
    esContextoValido(valor['contexto']) &&
    Array.isArray(eventos) &&
    eventos.length >= 1 &&
    eventos.length <= MAXIMO_EVENTOS_LOTE &&
    eventos.every(esEventoValido)
  );
}

// ── Eventos que arman el recolector y los servicios ──────────────────────────────────────────

/**
 * Vital de `web-vitals` → evento: milisegundos con un decimal y CLS (sin unidad) con cuatro. `null` si la métrica no se
 * mide o el valor está fuera del dominio del contrato.
 */
export function eventoVital(nombre: string, valor: number): EventoPantalla | null {
  if (!incluye(METRICAS_VITALES, nombre) || !Number.isFinite(valor) || valor < 0 || valor > MAXIMO_VALOR_VITAL) return null;
  const factor = nombre === 'CLS' ? 10_000 : 10;
  return { tipo: 'vital', metrica: nombre, valor: Math.round(valor * factor) / factor };
}

/** Lo que el servicio de `/verificar` sabe de un resultado, sin el número del expediente. */
export interface ResultadoVerificacionResumido {
  readonly estado: string;
  readonly codigo?: string | null;
  /** `cadena.integra` de `verificacion_expediente.v1` cuando el estado es `valido`. */
  readonly integra?: boolean | null;
}

/**
 * Eventos de un resultado de `/verificar`: `integra` o `alterada` según la cadena, `no_encontrado`, o `error` más el
 * código de la interfaz (`VER-*`). Un formato inválido o un entorno sin configurar no consultaron nada: no se miden.
 */
export function eventosVerificacion(resultado: ResultadoVerificacionResumido): EventoPantalla[] {
  switch (resultado.estado) {
    case 'valido':
      return [{ tipo: 'verificacion', resultado: resultado.integra === true ? 'integra' : 'alterada' }];
    case 'no_encontrado':
      return [{ tipo: 'verificacion', resultado: 'no_encontrado' }];
    case 'sin_conexion':
    case 'respuesta_invalida':
    case 'error': {
      const eventos: EventoPantalla[] = [{ tipo: 'verificacion', resultado: 'error' }];
      if (esCodigoErrorPermitido(resultado.codigo)) eventos.push({ tipo: 'error', codigo: resultado.codigo });
      return eventos;
    }
    default:
      return [];
  }
}

// ── Envío ────────────────────────────────────────────────────────────────────────────────────

/** true si la clave es un JWT (clave anon heredada): tres segmentos base64url. */
export function esClaveJwt(clave: string): boolean {
  return /^[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+$/.test(clave);
}

/**
 * Cabeceras del envío con la clave pública y sin el JWT de la persona. Las claves nuevas (`sb_publishable_…`) no son
 * JWT y Supabase solo las acepta en `apikey` (documentación «Migrating to new API keys», limitaciones conocidas:
 * «cannot be passed in the Authorization Bearer header»). Con la clave anon heredada (un JWT con rol `anon`) va
 * también como `Authorization: Bearer`, como hace supabase-js sin sesión.
 */
export function cabecerasMedicion(clave: string): Record<string, string> {
  const cabeceras: Record<string, string> = { apikey: clave, 'Content-Type': 'application/json' };
  if (esClaveJwt(clave)) cabeceras['Authorization'] = `Bearer ${clave}`;
  return cabeceras;
}

/** `https://<ref>.supabase.co/rest/v1/rpc/registrar_eventos_uso`; `null` sin URL. */
export function urlRegistro(supabaseUrl: string): string | null {
  const base = supabaseUrl.trim().replace(/\/+$/, '');
  return base ? `${base}/rest/v1/rpc/registrar_eventos_uso` : null;
}
